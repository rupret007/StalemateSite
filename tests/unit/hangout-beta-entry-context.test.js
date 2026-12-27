// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { signBeta } from '../../hangout-worker/src/beta-auth.mjs';
import { betaFetch } from '../../hangout-worker/src/beta-entry.mjs';
import { GAME_INVITE_UNAVAILABLE, gameNightReturnHint } from '../../r/45662413410ed051/lobby/game-night.mjs';
import { BetaSessions } from '../../hangout-worker/src/beta-sessions.mjs';
import { createChatAnnouncements } from '../../r/45662413410ed051/lobby/chat-announcements.mjs';
import { createHangoutClientTestModules, entryFunctions } from './hangout-lobby-client-stub.mjs';
import * as entrySites from '../../r/45662413410ed051/entry-sites.mjs';

const root = '/r/45662413410ed051/';
function env(extra = {}) {
    return { HANGOUT_BETA_MODE: 'protected', HANGOUT_HMAC_KEY: 'h'.repeat(40), HANGOUT_BETA_INVITE_KEY: 'i'.repeat(40), HANGOUT_PREVIEW_KEY: 'p'.repeat(40),
        ASSETS: { fetch: vi.fn(async () => new Response(readFileSync(new URL('../../r/45662413410ed051/entry-sites.mjs', import.meta.url), 'utf8'))) },
        LOBBY: {}, QUOTA: {}, ROOMS: {}, BETA_SESSIONS: {}, ...extra };
}

describe('public guest admission on shared networks', () => {
    function guestRegistry(open) {
        const config = env(open ? { HANGOUT_OPEN_GUEST_DEMO: '1' } : {});
        const values = new Map();
        const storage = {
            get: async key => structuredClone(values.get(key)),
            put: async (key, value) => values.set(key, structuredClone(value)),
            delete: async keys => { for (const key of [keys].flat()) values.delete(key); },
            list: async ({ prefix, limit }) => new Map([...values].filter(([key]) => key.startsWith(prefix)).slice(0, limit)),
            setAlarm: async () => {}, deleteAlarm: async () => {}, transaction: callback => callback(storage)
        };
        config.BETA_SESSIONS = { idFromName: name => name, get: () => new BetaSessions({ storage, blockConcurrencyWhile: fn => fn() }, config) };
        const origin = 'https://beta.example';
        const enter = ({ ip = '192.0.2.44', cookie, via = 'stalemate', body } = {}) => betaFetch(new Request(
            origin + (open ? '/beta/demo/enter' : '/beta/unlock'), {
                method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': ip,
                    Referer: origin + '/?via=' + via, ...(cookie ? { Cookie: cookie } : {}) },
                body: JSON.stringify(body ?? (open ? {} : { key: config.HANGOUT_BETA_INVITE_KEY }))
            }), config);
        return { values, enter };
    }

    it('shares 100 new guest sessions across both entrances and reuses a valid cookie at the cap', async () => {
        const { values, enter } = guestRegistry(true);
        const first = await enter();
        expect(first.status).toBe(200);
        const cookie = first.headers.get('Set-Cookie').split(';')[0];
        const firstRate = Object.values(values.get('mint-rates'))[0];
        for (let i = 2; i <= 100; i++) {
            expect((await enter({ via: i % 2 ? 'stalemate' : 'rad-dad' })).status, 'guest ' + i).toBe(200);
        }
        const before = structuredClone(values);
        for (const via of ['stalemate', 'rad-dad']) expect((await enter({ via })).status).toBe(429);
        const reused = await enter({ cookie, via: 'rad-dad' });
        expect(reused.status).toBe(200);
        expect(reused.headers.has('Set-Cookie')).toBe(false);
        expect(values).toEqual(before);
        expect([...values.keys()].filter(key => key.startsWith('session:'))).toHaveLength(100);
        expect(JSON.stringify(values.get('mint-rates'))).not.toContain('192.0.2.44');
        for (const rate of Object.values(values.get('mint-rates'))) expect(rate).toEqual({ count: 20, until: firstRate.until });
        expect((await enter({ ip: '192.0.2.45' })).status).toBe(200);
        expect((await enter({ body: { publicGuest: true } })).status).toBe(400);
    });

    it('keeps the invitation-only beta at 20 sessions per IP', async () => {
        const { enter } = guestRegistry(false);
        for (let i = 0; i < 20; i++) expect((await enter()).status).toBe(200);
        expect((await enter()).status).toBe(429);
    });
});

it.each([
    ['?via=rad-dad', '', '?via=rad-dad'],
    ['?via=stalemate&game-night=1', '', '?via=stalemate&game-night=1'],
    ['?via=rad-dad&game-night=1&game-night=1', '', '?via=rad-dad'],
    ['?via=rad-dad&game-night=1', '#room=%23watch-fixture&ref=' + 'a'.repeat(32), '?via=rad-dad#room=%23watch-fixture&ref=' + 'a'.repeat(32)]
])('carries only valid public entry intent through guest admission (%s %s)', async (search, hash, expected) => {
    const origin = 'https://beta.example';
    const config = env({ HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_BETA_INVITE_KEY: undefined });
    const reply = await betaFetch(new Request(origin + '/beta/demo.js'), config);
    expect(reply.status).toBe(200);
    const script = (await reply.text()).replace(/^import [^\n]+\n/, '');
    const location = { origin, search, hash, replace: vi.fn() };
    const retry = { hidden: true, addEventListener: vi.fn() };
    const elements = { '#status': {}, '#retry': retry };
    const document = { querySelector: selector => elements[selector] ?? null };
    const fetch = vi.fn(async () => Response.json({ kind: 'guest' }));
    const imports = ['createEntrySiteRegistry', 'entrySourceFromParams', 'openRoomFragment', 'openRoomTarget', 'requestsGameNight'];
    const bootstrap = new Function('location', 'fetch', 'document', ...imports, script);
    bootstrap(location, fetch, document, ...imports.map(name => entrySites[name]));
    await vi.waitFor(() => expect(location.replace).toHaveBeenCalledExactlyOnceWith(new URL(root + 'lobby/' + expected, origin)));
    expect(fetch.mock.calls).toEqual([
        ['/beta/demo/enter', expect.objectContaining({ method: 'POST', body: '{}' })],
        ['/beta/state', { signal: fetch.mock.calls[0][1].signal }]
    ]);
});

it.each([
    ['/', '/beta/privacy', 'Read the house rules'],
    ['/beta/?via=rad-dad', 'https://raddadband.com/#hang-out', 'Back to Rad Dad'],
    ['/beta/?via=stalemate', 'https://stalemate.band/#hang-out', 'Back to Stalemate'],
    ['/beta/?via=rad-dad&via=stalemate', '/beta/privacy', 'Read the house rules'],
    ['/beta/?via=https%3A%2F%2Fother.test&return=https%3A%2F%2Fother.test', '/beta/privacy', 'Read the house rules'],
    ['/multiplayer/?table=chess&via=rad-dad', '/multiplayer/?via=rad-dad', 'Back to game picker'],
    ['/multiplayer/?table=chess&via=unknown', '/multiplayer/', 'Back to game picker']
])('offers a validated return and no-script explanation at %s', async (path, href, label) => {
    const config = env({ HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_OPEN_GAME_NIGHT: '1' });
    const response = await betaFetch(new Request('https://beta.example' + path), config);
    expect(response.status).toBe(200);
    const html = await response.text();
    const document = new JSDOM(html).window.document;
    expect(document.querySelector('body noscript').textContent).toContain('needs JavaScript');
    expect(document.querySelector('main a').getAttribute('href')).toBe(href);
    expect(document.querySelector('main a').textContent).toBe(label);
    expect(document.querySelector('[data-startup-help]').textContent).toContain('reload this page');
    expect(document.querySelector('#retry').hidden).toBe(true);
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(response.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    expect(config.ASSETS.fetch).not.toHaveBeenCalled();
});

it('escapes configured public return labels and keeps the protected entry unchanged', async () => {
    const extra = { HANGOUT_ENTRY_SITES: JSON.stringify([{ id: 'makers', label: 'Makers & "Friends"', home: 'https://makers.example/' }]) };
    const request = new Request('https://beta.example/beta/?via=makers');
    const open = await betaFetch(request, env({ ...extra, HANGOUT_OPEN_GUEST_DEMO: '1' }));
    const openHtml = await open.text();
    expect(openHtml).toContain('href="https://makers.example/">Back to Makers &amp; &quot;Friends&quot;');
    const protectedReply = await betaFetch(request, env(extra));
    const protectedHtml = await protectedReply.text();
    expect(protectedHtml).toContain('Your private invitation');
    expect(protectedHtml).not.toContain('data-startup-help');
    expect(protectedHtml).not.toContain('Back to Makers');
});

it.each([
    ['/beta/demo/enter', 'native'],
    ['/beta/state', 'native'],
    ['/beta/demo/enter', 'fallback'],
    ['/beta/state', 'fallback'],
])('offers a fresh retry when %s times out with the %s deadline', async (stalled, timing) => {
    const origin = 'https://beta.example';
    const config = env({ HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_BETA_INVITE_KEY: undefined });
    const reply = await betaFetch(new Request(origin + '/beta/demo.js'), config);
    const script = (await reply.text()).replace(/^import [^\n]+\n/, '');
    const location = { origin, search: '?via=rad-dad', hash: '', replace: vi.fn() };
    const retry = { hidden: true, addEventListener: vi.fn(), setAttribute: vi.fn(), removeAttribute: vi.fn() };
    const status = {};
    const document = { querySelector: selector => ({ '#status': status, '#retry': retry })[selector] ?? null };
    const first = new AbortController();
    const second = new AbortController();
    const timeout = vi.fn().mockReturnValueOnce(first.signal).mockReturnValueOnce(second.signal);
    const schedule = vi.fn((callback, milliseconds) => schedule.mock.calls.length);
    const cancel = vi.fn();
    let stalledOnce = false;
    const fetch = vi.fn(async (url, { signal } = {}) => {
        if (url !== stalled || stalledOnce) return Response.json({ kind: 'guest' });
        stalledOnce = true;
        return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    });
    const imports = ['createEntrySiteRegistry', 'entrySourceFromParams', 'openRoomFragment', 'openRoomTarget', 'requestsGameNight'];
    const bootstrap = new Function('location', 'fetch', 'document', 'AbortSignal', 'AbortController', 'setTimeout', 'clearTimeout', ...imports, script);
    bootstrap(location, fetch, document, timing === 'native' ? { timeout } : {},
        AbortController, schedule, cancel, ...imports.map(name => entrySites[name]));
    await vi.waitFor(() => expect(fetch.mock.calls.some(([url]) => url === stalled)).toBe(true));
    if (timing === 'native') first.abort(new DOMException('Timed out', 'TimeoutError'));
    else schedule.mock.calls[0][0]();
    await vi.waitFor(() => expect(retry.hidden).toBe(false));
    expect(status.textContent).toBe('The connection timed out.');
    expect(location.replace).not.toHaveBeenCalled();
    const onRetry = retry.addEventListener.mock.calls.find(([event]) => event === 'click')[1];
    await onRetry();
    if (timing === 'native') {
        expect(timeout.mock.calls).toEqual([[15000], [15000]]);
        expect(schedule).not.toHaveBeenCalled();
    } else {
        expect(schedule.mock.calls.map(([, milliseconds]) => milliseconds)).toEqual([15000, 15000]);
        expect(cancel.mock.calls).toEqual([[1], [2]]);
    }
    const signals = fetch.mock.calls.map(([, request]) => request.signal);
    expect(signals[0].aborted).toBe(true);
    expect(signals.at(-2)).toBe(signals.at(-1));
    expect(signals.at(-1).aborted).toBe(false);
    expect(location.replace).toHaveBeenCalledExactlyOnceWith(new URL(root + 'lobby/?via=rad-dad', origin));
});

it('keeps keyboard focus on public retry and starts at most one admission at a time', async () => {
    const origin = 'https://beta.example';
    const config = env({ HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_BETA_INVITE_KEY: undefined });
    const reply = await betaFetch(new Request(origin + '/beta/demo.js'), config);
    const script = (await reply.text()).replace(/^import [^\n]+\n/, '');
    const { window } = new JSDOM('<p id="status"></p><button id="retry" hidden>Try again</button>');
    try {
        const { document } = window;
        const location = { origin, search: '', hash: '', replace: vi.fn() };
        const retry = document.querySelector('#retry');
        let finishRetry;
        const fetch = vi.fn()
            .mockResolvedValueOnce(Response.json({ error: 'Network busy' }, { status: 503 }))
            .mockImplementationOnce(() => new Promise(resolve => { finishRetry = resolve; }))
            .mockResolvedValue(Response.json({ kind: 'guest' }));
        const imports = ['createEntrySiteRegistry', 'entrySourceFromParams', 'openRoomFragment', 'openRoomTarget', 'requestsGameNight'];
        const bootstrap = new Function('location', 'fetch', 'document', ...imports, script);
        bootstrap(location, fetch, document, ...imports.map(name => entrySites[name]));
        await vi.waitFor(() => expect(retry.hidden).toBe(false));
        retry.focus();
        retry.click();
        retry.click();
        expect(retry.getAttribute('aria-disabled')).toBe('true');
        expect(retry.hidden).toBe(false);
        expect(document.activeElement).toBe(retry);
        expect(fetch).toHaveBeenCalledTimes(2);
        finishRetry(Response.json({ error: 'Try later' }, { status: 503 }));
        await vi.waitFor(() => expect(retry.getAttribute('aria-disabled')).toBeNull());
        expect(document.activeElement).toBe(retry);
        expect(document.querySelector('#status').textContent).toBe('Try later');
        retry.click();
        await vi.waitFor(() => expect(location.replace).toHaveBeenCalledExactlyOnceWith(new URL(root + 'lobby/', origin)));
        expect(fetch.mock.calls.map(([request]) => request)).toEqual([
            '/beta/demo/enter', '/beta/demo/enter', '/beta/demo/enter', '/beta/state'
        ]);
    } finally { window.close(); }
});

it('explains an invalid Game Night link before loading the lobby', async () => {
    const config = env({ HANGOUT_GAME_NIGHT_GUESTS: '1' });
    const response = await betaFetch(new Request('https://beta.example' + root + 'lobby/?game-guest=1&table=invalid'), config);
    expect(response.status).toBe(400);
    expect(await response.text()).toBe('This Game Night link is not valid.');
    expect(config.ASSETS.fetch).not.toHaveBeenCalled();
});

it('returns unavailable for an invitation replay after its guest session was revoked', async () => {
    const config = env({ HANGOUT_GAME_NIGHT_GUESTS: '1' });
    const exp = Date.now() + 60_000;
    const grant = { sid: 'guest-fixture-session', exp, scope: {
        game: 'chess', match: '11111111-1111-4111-8111-111111111111',
        room: '#game-1acbefx23acbe', ref: 'c'.repeat(32), host: 'host-fixture-session', nameSeed: 1,
        tableId: '11111111-1111-4111-8111-111111111111'
    } };
    config.LOBBY = { idFromName: name => name, get: () => ({ fetch: async () => Response.json(grant) }) };
    const values = new Map();
    const storage = {
        get: async key => structuredClone(values.get(key)),
        put: async (key, value) => values.set(key, structuredClone(value)),
        delete: async keys => { for (const key of Array.isArray(keys) ? keys : [keys]) values.delete(key); },
        list: async ({ prefix = '', limit = 1000 } = {}) => new Map([...values]
            .filter(([key]) => key.startsWith(prefix)).slice(0, limit)),
        setAlarm: async () => {}, deleteAlarm: async () => {},
        transaction: callback => callback(storage)
    };
    const registry = new BetaSessions({ storage, blockConcurrencyWhile: callback => callback() }, config);
    config.BETA_SESSIONS = { idFromName: name => name, get: () => registry };
    const origin = 'https://beta.example';
    const headers = { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.22' };
    const code = await signBeta('game-invitation', { v: 1, sid: 'a'.repeat(32), exp }, config.HANGOUT_HMAC_KEY);
    const accept = () => betaFetch(new Request(origin + '/beta/game-night/invitation/accept', {
        method: 'POST', headers, body: JSON.stringify({ code, age13: true, attempt: 'b'.repeat(32) })
    }), config);
    const admitted = await accept();
    expect(admitted.status).toBe(200);
    const retry = await accept();
    expect(retry.status).toBe(200);
    expect(retry.headers.has('Set-Cookie')).toBe(true);
    const scopedPath = '/beta/state?game-guest=1&table=' + grant.scope.tableId;
    const otherPath = '/beta/state?game-guest=1&table=22222222-2222-4222-8222-222222222222';
    const cookieHeader = response => response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    const state = (path, cookie) => betaFetch(new Request(origin + path, { headers: cookie ? { Cookie: cookie } : {} }), config);
    const scopedCookie = cookieHeader(admitted);
    expect(scopedCookie).toBeTruthy();
    expect((await state(scopedPath, scopedCookie)).status).toBe(200);
    expect((await state(otherPath, scopedCookie)).status).toBe(401);
    expect((await state(scopedPath)).status).toBe(401);
    const ordinary = await betaFetch(new Request(origin + '/beta/unlock', {
        method: 'POST', headers, body: JSON.stringify({ key: config.HANGOUT_BETA_INVITE_KEY })
    }), config);
    expect(ordinary.status).toBe(200);
    expect((await state('/beta/state', cookieHeader(ordinary))).status).toBe(200);
    expect((await state(scopedPath, cookieHeader(ordinary))).status).toBe(401);
    const resume = () => betaFetch(new Request(origin + '/beta/game-night/invitation/resume', {
        method: 'POST', headers, body: JSON.stringify({ tableId: grant.scope.tableId, pass: 'c'.repeat(64) })
    }), config);
    const restored = await resume();
    expect(restored.status).toBe(200);
    expect(restored.headers.getSetCookie()).toHaveLength(2);
    const retired = await registry.fetch(new Request('https://beta-sessions/revoke', {
        method: 'POST', headers, body: JSON.stringify({ sid: grant.sid, exp, version: '1' })
    }));
    expect(retired.status).toBe(200);
    expect((await state(scopedPath, scopedCookie)).status).toBe(401);
    const replay = await accept();
    expect(replay.status).toBe(410);
    expect((await replay.json()).error).toBe('This invite is no longer available. Ask your host for a new one.');
    expect(replay.headers.has('Set-Cookie')).toBe(false);
    const revokedPass = await resume();
    expect(revokedPass.status).toBe(410);
    expect(revokedPass.headers.has('Set-Cookie')).toBe(false);
});

it.each(['game-night.mjs', 'game-night-audio.mjs'])('serves %s before admission only when guest invites are enabled', async name => {
    const modulePath = root + 'lobby/' + name;
    const config = env({ HANGOUT_GAME_NIGHT_GUESTS: '1', ASSETS: {
        fetch: vi.fn(async () => new Response('export const GAME_INVITE_UNAVAILABLE = "Invite unavailable.";'))
    } });
    const request = path => new Request('https://beta.example.test' + path);
    const response = await betaFetch(request(modulePath), config);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('export const GAME_INVITE_UNAVAILABLE');
    expect(config.ASSETS.fetch).toHaveBeenCalledTimes(1);
    expect((await betaFetch(request(root + 'lobby/lobby.js'), config)).status).toBe(401);
    expect((await betaFetch(request('/play/assets/suite-sound.js'), config)).status).toBe(401);
    expect((await betaFetch(request(modulePath), { ...config, HANGOUT_GAME_NIGHT_GUESTS: '0' })).status).toBe(401);
    expect(config.ASSETS.fetch).toHaveBeenCalledTimes(1);
});

it.each(['details', 'accept'])('uses the shared copy on a guest %s 410', async operation => {
    const pagePath = '/beta/game-night/guest';
    const config = env({
        HANGOUT_GAME_NIGHT_GUESTS: '1',
        ASSETS: { fetch: vi.fn(request => new Response(readFileSync(new URL('../..' + new URL(request.url).pathname, import.meta.url), 'utf8'))) }
    });
    const request = path => new Request('https://beta.example.test' + path);
    const html = await (await betaFetch(request(pagePath), config)).text();
    const client = await (await betaFetch(request(pagePath + '.js'), config)).text();
    const dom = new JSDOM(html, { url: request(pagePath).url + '#invite=fixture', runScripts: 'outside-only' });
    const { window } = dom;
    const copy = GAME_INVITE_UNAVAILABLE + ' (updated for this test)';
    try {
        window.sharedGameNight = { GAME_INVITE_UNAVAILABLE: copy, unlockGameNightAudio: vi.fn() };
        window.TextEncoder = TextEncoder;
        Object.defineProperty(window.crypto, 'subtle', { value: crypto.subtle });
        window.fetch = vi.fn(async path => path.endsWith('/' + operation)
            ? Response.json({ error: 'Fixture server says the invitation expired.' }, { status: 410 })
            : Response.json({ game: 'Royal Flush Chess', host: 'Fixture host' }));
        // Supply a changed module export. An old literal in either client path must fail this check.
        window.eval(client.replace(/^import \{ ([A-Za-z_]+) \} from '[^']+';/gm,
            'const { $1 } = sharedGameNight;'));
        const join = window.document.querySelector('[data-guest-join]');
        if (operation === 'accept') {
            await vi.waitFor(() => expect(join.closest('section').hidden).toBe(false));
            join.click();
        }
        const status = window.document.querySelector('[data-guest-status]');
        await vi.waitFor(() => expect(status.textContent).toBe(copy));
        expect(window.fetch).toHaveBeenLastCalledWith('/beta/game-night/invitation/' + operation, expect.any(Object));
        expect(window.document.activeElement).toBe(status);
        expect(window.history.state).toBeNull();
    } finally {
        window.close();
    }
});

it('offers a shareable fresh link when a guest invite has expired', async () => {
    const pagePath = '/beta/game-night/guest';
    const config = env({
        HANGOUT_GAME_NIGHT_GUESTS: '1',
        ASSETS: { fetch: vi.fn(request => new Response(readFileSync(new URL('../..' + new URL(request.url).pathname, import.meta.url), 'utf8'))) }
    });
    const request = path => new Request('https://example.com' + path);
    const html = await (await betaFetch(request(pagePath), config)).text();
    const client = await (await betaFetch(request(pagePath + '.js'), config)).text();
    const dom = new JSDOM(html, { url: request(pagePath).url + '#invite=fixture-link', runScripts: 'outside-only' });
    const { window } = dom;
    const share = vi.fn().mockResolvedValue(undefined);
    try {
        window.sharedGameNight = { GAME_INVITE_UNAVAILABLE, unlockGameNightAudio: vi.fn() };
        window.TextEncoder = TextEncoder;
        Object.defineProperty(window.crypto, 'subtle', { configurable: true, value: crypto.subtle });
        Object.defineProperty(window.navigator, 'share', { configurable: true, value: share });
        window.fetch = vi.fn(async () => Response.json({ error: 'expired' }, { status: 410 }));
        window.eval(client.replace(/^import \{ ([A-Za-z_]+) \} from '[^']+';/gm,
            'const { $1 } = sharedGameNight;'));
        const status = window.document.querySelector('[data-guest-status]');
        const ask = window.document.querySelector('[data-guest-fresh]');
        const retry = window.document.querySelector('[data-guest-retry]');
        await vi.waitFor(() => expect(status.textContent).toBe(GAME_INVITE_UNAVAILABLE));
        expect(retry.hidden).toBe(true);
        expect(ask.hidden).toBe(false);
        expect(ask.textContent).toBe('Ask the host for a fresh link.');
        ask.click();
        await vi.waitFor(() => expect(share).toHaveBeenCalledTimes(1));
        expect(share).toHaveBeenCalledWith({ title: 'Game Night', text: 'Ask the host for a fresh link.' });
        expect(JSON.stringify(share.mock.calls)).not.toContain('fixture-link');
    } finally {
        window.close();
    }
});

async function shell(address, config = env(), prepare) {
    const request = (path) => new Request(new URL(path, address));
    const html = await (await betaFetch(request('/'), config)).text();
    const client = await (await betaFetch(request('/beta/client.js'), config)).text();
    const dom = new JSDOM(html, { url: address, runScripts: 'outside-only' });
    dom.window.entryFunctions = entryFunctions;
    dom.window.fetch = vi.fn(async (path, options = {}) => new Response(JSON.stringify(options.method === 'POST' ? { ok: true } : { kind: 'guest', emailConfigured: true, staffConfigured: true }), { headers: { 'Content-Type': 'application/json' } }));
    if (prepare) prepare(dom.window);
    // jsdom does not execute ES modules. Supply the actual shared module exports
    // while executing the served shell client unchanged below its import line.
    dom.window.eval(client.replace(/^import \* as (\w+) from '[^']+';/, 'const $1 = entryFunctions;'));
    await vi.waitFor(() => expect(dom.window.document.querySelector('#inside').hidden).toBe(false));
    return dom;
}
function click(dom, selector) {
    const link = dom.window.document.querySelector(selector);
    link.addEventListener('click', (event) => event.preventDefault());
    link.click(); return link;
}

describe('entry context through the private beta shell', () => {
    it('only serves the WebJam guest handoff when both private flags are enabled', async () => {
        const path = '/beta/game-night/webjam-guest';
        const request = () => new Request('https://beta.example' + path);
        for (const settings of [{}, { HANGOUT_GAME_NIGHT_GUESTS: '1' }, { HANGOUT_GAME_NIGHT_ROOM_GRANTS: '1' }]) {
            expect((await betaFetch(request(), env(settings))).status).toBe(404);
        }
        const response = await betaFetch(request(), env({ HANGOUT_GAME_NIGHT_GUESTS: '1', HANGOUT_GAME_NIGHT_ROOM_GRANTS: '1' }));
        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
        expect(await response.text()).toContain('data-webjam-guest');
    });

    it('carries the selected entrance through invitation unlock and a deliberate join without keeping it in the address', async () => {
        const dom = await shell('https://beta.example/?via=rad-dad#invite=private-fixture');
        try {
            expect(dom.window.location.href).toBe('https://beta.example/');
            expect(dom.window.fetch.mock.calls[0][0]).toBe('/beta/unlock');
            const link = click(dom, '#inside .button');
            expect(link.href).toBe(`https://beta.example${root}lobby/?entry-return=1`);
            const handoff = entryFunctions.readEntryHandoff(dom.window.sessionStorage.getItem(entryFunctions.ENTRY_HANDOFF_KEY));
            expect(handoff).toEqual({ source: 'rad-dad', share: true });
        } finally { dom.window.close(); }
    });
    it('carries the Game Night locator to the lobby and accepts an older entrance module', async () => {
        const hash = '#game=game-abc123x456def&instance=' + 'a'.repeat(32);
        const address = 'https://beta.example/beta/?game-night=1&via=rad-dad' + hash;
        const current = await shell(address);
        try {
            const link = click(current, '#inside .button');
            expect(link.textContent).toContain('Enter Game Night');
            const fieldGuide = current.window.document.querySelector('aside');
            expect(fieldGuide.textContent).toContain('paint along with a lesson');
            expect(fieldGuide.textContent).not.toContain('shared canvas');
            expect(link.href).toBe(`https://beta.example${root}lobby/?entry-return=1&game-night=1${hash}`);
            expect(current.window.location.href).toBe('https://beta.example/beta/');
        } finally { current.window.close(); }
        const older = await shell(address, env(), window => {
            const { GAME_NIGHT_QUERY, gameNightEntry, gameNightFragment, ...priorExports } = entryFunctions;
            window.entryFunctions = priorExports;
        });
        try {
            const link = click(older, '#inside .button');
            expect(link.textContent).toContain('Choose a nickname and join');
            expect(link.href).toBe(`https://beta.example${root}lobby/?entry-return=1`);
        } finally { older.window.close(); }
    });
    it('carries one private host share intent beside a selected table', async () => {
        const base = 'https://beta.example/beta/?game-night=1';
        const room = '#game=game-abc123x456def&instance=' + 'a'.repeat(32);
        for (const [suffix, shouldPrepare] of [
            ['&table=chess&deliver=share', true],
            ['&table=chess&deliver=share&deliver=share', false],
            ['&deliver=share', false],
            ['&table=chess&deliver=share' + room, false]
        ]) {
            const dom = await shell(base + suffix);
            try {
                const href = new URL(click(dom, '#inside .button').href);
                expect(href.searchParams.has('deliver')).toBe(shouldPrepare);
                if (shouldPrepare) expect(href.searchParams.get('table')).toBe('chess');
            } finally { dom.window.close(); }
        }
    });
    it.each(['rad-dad', 'stalemate'])('offers Game Night from the private arcade handoff for %s', async source => {
        const address = `https://beta.example/beta/?via=${source}`;
        const config = env({ HANGOUT_GAME_NIGHT_GUESTS: '1' });
        const enabled = await shell(address, config);
        const disabled = await shell(address);
        const explicit = await shell(address + '&game-night=1', config);
        try {
            expect(enabled.window.document.querySelector('#band-games').hidden).toBe(false);
            expect(click(enabled, '#band-game-night').href).toBe(`https://beta.example${root}lobby/?entry-return=1&game-night=1`);
            expect(entryFunctions.readEntryHandoff(enabled.window.sessionStorage.getItem(entryFunctions.ENTRY_HANDOFF_KEY)))
                .toEqual({ source, share: true });
            expect(click(enabled, '#inside .button').href).toBe(`https://beta.example${root}lobby/?entry-return=1`);
            expect(disabled.window.document.querySelector('#band-games').hidden).toBe(true);
            expect(explicit.window.document.querySelector('#band-games').hidden).toBe(true);
        } finally {
            for (const dom of [enabled, disabled, explicit]) dom.window.close();
        }
    });
    it('uses the same bounded handoff for owner sign-in while a direct visit erases stale attribution', async () => {
        const dom = await shell('https://beta.example/?via=stalemate');
        try {
            expect(click(dom, '#owner').href).toBe('https://beta.example/lobby-owner/login?entry-return=1');
            expect(entryFunctions.readEntryHandoff(dom.window.sessionStorage.getItem(entryFunctions.ENTRY_HANDOFF_KEY)).source).toBe('stalemate');
        } finally { dom.window.close(); }
        const direct = await shell('https://beta.example/');
        try {
            direct.window.sessionStorage.setItem(entryFunctions.ENTRY_HANDOFF_KEY, entryFunctions.entryHandoff('rad-dad', true));
            click(direct, '#inside .button');
            expect(entryFunctions.readEntryHandoff(direct.window.sessionStorage.getItem(entryFunctions.ENTRY_HANDOFF_KEY))).toBeNull();
        } finally { direct.window.close(); }
    });
    it('accepts only reviewed future partners and preserves literal dollar characters in their public labels', async () => {
        const config = env({ HANGOUT_ENTRY_SITES: JSON.stringify([{ id: 'community-demo', label: 'Demo $& club' }]) });
        const dom = await shell('https://beta.example/?via=community-demo', config);
        try {
            click(dom, '#inside .button');
            const registry = entryFunctions.entrySitesFromConfig(config.HANGOUT_ENTRY_SITES);
            expect(entryFunctions.readEntryHandoff(dom.window.sessionStorage.getItem(entryFunctions.ENTRY_HANDOFF_KEY), Date.now(), registry)).toEqual({ source: 'community-demo', share: true });
        } finally { dom.window.close(); }
    });
    it('exposes only the fixed public entry module before invitation, keeping application pages protected', async () => {
        const config = env();
        const response = await betaFetch(new Request('https://beta.example/beta/entry-sites.mjs?path=/admin'), config);
        expect(response.status).toBe(200); expect(response.headers.get('Content-Type')).toBe('text/javascript');
        expect(config.ASSETS.fetch.mock.calls[0][0].url).toBe(`https://beta.example${root}entry-sites.mjs`);
        expect((await response.text())).not.toContain(config.HANGOUT_PREVIEW_KEY);
        const shellResponse = await betaFetch(new Request('https://beta.example/'), config);
        expect(await shellResponse.text()).toContain('<script type="module" src="/beta/client.js">');
        expect((await betaFetch(new Request(`https://beta.example${root}lobby/`), config)).status).toBe(401);
    });
});

describe('optional storage in the actual private beta client', () => {
    for (const failure of ['getter', 'setItem', 'removeItem']) {
        it(`keeps entry and successful server logout usable with sessionStorage ${failure} failure`, async () => {
            const errors = [], attempts = [];
            const dom = await shell('https://beta.example/?via=rad-dad', env(), window => {
                window.addEventListener('error', event => errors.push(event.error?.message || event.message));
                const fail = () => { attempts.push(failure); throw new window.DOMException('Optional tab storage unavailable', 'SecurityError'); };
                if (failure === 'getter') Object.defineProperty(window, 'sessionStorage', { get: fail });
                else {
                    const store = window.sessionStorage, original = window.Storage.prototype[failure];
                    window.Storage.prototype[failure] = function (...args) { return this === store ? fail() : original.apply(this, args); };
                }
            });
            try {
                expect(click(dom, '#inside .button').href).toBe(`https://beta.example${root}lobby/?entry-return=1`);
                click(dom, '#owner');
                expect(dom.window.document.querySelector('#status').textContent).toBe('Invitation accepted.');
                dom.window.fetch.mockClear();
                dom.window.fetch.mockImplementation(async path => path === '/beta/logout'
                    ? new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } })
                    : new Response('{"error":"Private invitation required."}', { status: 401, headers: { 'Content-Type': 'application/json' } }));
                dom.window.document.querySelector('#logout').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
                await vi.waitFor(() => expect(dom.window.document.querySelector('#status').textContent).toBe('A private invitation is required.'));
                expect(dom.window.document.querySelector('#inside').hidden).toBe(true);
                expect(dom.window.fetch.mock.calls.map(call => call[0])).toEqual(['/beta/logout', '/beta/state']);
                expect(dom.window.document.querySelector('#status').textContent).toBe('A private invitation is required.');
                expect(attempts.length).toBeGreaterThan(0); expect(errors).toEqual([]);
            } finally { dom.window.close(); }
        });
    }

    for (const failure of ['getter', 'setItem']) {
        it(`consumes an authenticated gateway bootstrap and joins without browser storage (${failure})`, async () => {
            const page = readFileSync(new URL('../../r/45662413410ed051/lobby/index.html', import.meta.url), 'utf8');
            const client = readFileSync(new URL('../../r/45662413410ed051/lobby/lobby.js', import.meta.url), 'utf8');
            const discovery = readFileSync(new URL('../../r/45662413410ed051/lobby/discovery-core.js', import.meta.url), 'utf8');
            const config = env({ HANGOUT_ENTRY_SITES: JSON.stringify([{ id: 'makers', label: 'Makers' }]),
                ASSETS: { fetch: async () => new Response(page, { headers: { 'Content-Type': 'text/html' } }) } });
            const values = new Map();
            const storage = {
                get: async key => structuredClone(values.get(key)), put: async (key, value) => values.set(key, structuredClone(value)),
                delete: async keys => { for (const key of Array.isArray(keys) ? keys : [keys]) values.delete(key); },
                list: async ({ prefix = '', limit = 1000 } = {}) => new Map([...values].filter(([key]) => key.startsWith(prefix)).sort(([a], [b]) => a.localeCompare(b)).slice(0, limit)),
                setAlarm: async () => {}, deleteAlarm: async () => {}
            };
            // Actual production invitation/signature/registry path. This success-only
            // memory adapter does not claim native SQLite or socket admission proof.
            storage.transaction = callback => callback(storage);
            const registry = new BetaSessions({ storage, blockConcurrencyWhile: callback => callback() }, config);
            config.BETA_SESSIONS = { idFromName: name => name, get: () => registry };
            const request = (path, cookie) => new Request(`https://beta.example${path}`, { headers: { ...(cookie ? { Cookie: cookie } : {}) } });
            expect((await betaFetch(request('/beta/bootstrap.js'), config)).status).toBe(401);
            const unlocked = await betaFetch(new Request('https://beta.example/beta/unlock', { method: 'POST',
                headers: { Origin: 'https://beta.example', 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.5' },
                body: JSON.stringify({ key: config.HANGOUT_BETA_INVITE_KEY }) }), config);
            expect(unlocked.status).toBe(200);
            const cookie = unlocked.headers.get('Set-Cookie').split(';')[0];
            const bootstrap = await betaFetch(request('/beta/bootstrap.js', cookie), config);
            const shell = await betaFetch(request(`${root}lobby/`, cookie), config);
            expect(bootstrap.status).toBe(200); expect(shell.status).toBe(200);
            const dom = new JSDOM(await shell.text(), { url: `https://beta.example${root}lobby/`, runScripts: 'outside-only', pretendToBeVisual: true });
            try {
                const { window } = dom, sockets = [], failures = [], errors = [];
                window.addEventListener('error', event => errors.push(event.error?.message || event.message));
                for (const name of ['localStorage', 'sessionStorage']) {
                    if (failure === 'getter') Object.defineProperty(window, name, { get() { failures.push(name); throw new window.DOMException('Browser storage blocked', 'SecurityError'); } });
                }
                if (failure === 'setItem') {
                    window.sessionStorage.setItem('hangout-owner', '1'); // A failed write must not reuse this stale hint.
                    window.Storage.prototype.setItem = function () { failures.push('setItem'); throw new window.DOMException('Browser storage full', 'QuotaExceededError'); };
                }
                window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
                window.HTMLDialogElement.prototype.close = function () { this.open = false; };
                window.WebSocket = class {
                    readyState = 0; sent = [];
                    constructor(url) { this.url = url; sockets.push(this); }
                    send(value) { this.sent.push(JSON.parse(value)); }
                    close() { this.readyState = 3; }
                    receive(frame) { this.onmessage?.({ data: JSON.stringify(frame) }); }
                };
                window.eval(await bootstrap.text());
                expect(window.HangoutEntrySites).toContainEqual({ id: 'makers', label: 'Makers' });
                window.HangoutClientTestModules = createHangoutClientTestModules(window, { createChatAnnouncements });
                window.eval(discovery);
                const imports = [...client.matchAll(/^import \{([^}]+)\} from '[^']+';/gm)].map(match => match[1]).join(',');
                window.eval(`const entrance = window.HangoutClientTestModules; const {${imports}} = entrance;\n${client.replace(/^import .*$/gm, '')}`);
                const $ = selector => window.document.querySelector(selector);
                expect($('[data-enter]').hidden).toBe(false);
                $('[data-nick]').value = 'BootstrapGuest'; $('[data-enter]').click();
                await vi.waitFor(() => expect(sockets).toHaveLength(1));
                const ws = sockets[0], target = new URL(ws.url);
                expect(target.pathname).toBe('/lobby'); expect(target.searchParams.get('preview')).toBe(config.HANGOUT_PREVIEW_KEY);
                expect(window.location.search).toBe('');
                ws.readyState = 1; ws.onopen?.(); ws.receive({ t: 'device', token: 'unit-device-token' });
                ws.receive({ t: 'hello', role: 'fan', lock: 'off', budget: 'ok', features: { entrySources: 1 } });
                expect(ws.sent).toContainEqual(expect.objectContaining({ t: 'hello', nick: 'BootstrapGuest', age13: true }));
                ws.receive({ t: 'welcome', nick: 'BootstrapGuest', band: false, capabilities: {} });
                ws.receive({ t: 'join', ch: { name: '#stalemate', kind: 'lobby', title: 'Lobby', topic: '', count: 1, modes: {}, names: [{ id: 'unit-peer', nick: 'BootstrapGuest', prefix: '' }] } });
                expect($('[data-connection]').textContent).toBe('Connected'); expect($('[data-app]').hidden).toBe(false);
                expect($('[data-self-role]').textContent).toBe('Guest access');
                $('[data-text]').value = 'Not stored anywhere by the optional hints';
                $('[data-say]').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
                expect(ws.sent).toContainEqual(expect.objectContaining({ t: 'say', text: 'Not stored anywhere by the optional hints' }));
                // Deliver the last MutationObserver callbacks while the document
                // and the error listener are still alive.
                await new Promise(resolve => setImmediate(resolve));
                expect(failures.length).toBeGreaterThan(0); expect(errors).toEqual([]);
            } finally { dom.window.close(); }
        });
    }
});


describe('truthful invitation and service state in the actual private beta shell', () => {
    it('distinguishes a real registry service failure from a genuinely missing invitation without posting or minting', async () => {
        const config = env(), values = new Map();
        const storage = {
            get: async key => structuredClone(values.get(key)),
            put: async (key, value) => values.set(key, structuredClone(value)),
            delete: async keys => { for (const key of Array.isArray(keys) ? keys : [keys]) values.delete(key); },
            list: async ({ prefix = '', limit = 1000 } = {}) => new Map([...values]
                .filter(([key]) => key.startsWith(prefix)).sort(([a], [b]) => a.localeCompare(b)).slice(0, limit)),
            setAlarm: async () => {}, deleteAlarm: async () => {}
        };
        // Real production signature/registry requests over a success-only memory
        // adapter; this is neither native storage nor hosted browser-cookie proof.
        storage.transaction = callback => callback(storage);
        const registry = new BetaSessions({ storage, blockConcurrencyWhile: callback => callback() }, config);
        config.BETA_SESSIONS = { idFromName: name => name, get: () => registry };
        const unlocked = await betaFetch(new Request('https://beta.example/beta/unlock', {
            method: 'POST', headers: { Origin: 'https://beta.example', 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.44' },
            body: JSON.stringify({ key: config.HANGOUT_BETA_INVITE_KEY })
        }), config);
        expect(unlocked.status).toBe(200);
        const cookie = unlocked.headers.get('Set-Cookie').split(';')[0];
        const html = await (await betaFetch(new Request('https://beta.example/'), config)).text();
        const client = await (await betaFetch(new Request('https://beta.example/beta/client.js'), config)).text();
        const createPortal = async cookieHeader => {
            const dom = new JSDOM(html, { url: 'https://beta.example/', runScripts: 'outside-only' });
            const calls = [];
            dom.window.entryFunctions = entryFunctions;
            dom.window.fetch = vi.fn(async (path, options = {}) => {
                const method = options.method || 'GET';
                const response = await betaFetch(new Request(new URL(path, 'https://beta.example'), {
                    method, headers: { Origin: 'https://beta.example', ...(cookieHeader ? { Cookie: cookieHeader } : {}),
                        ...(options.headers || {}) }, ...(options.body ? { body: options.body } : {})
                }), config);
                calls.push({ path, method, status: response.status, setsCookie: response.headers.has('Set-Cookie') });
                return response;
            });
            dom.window.eval(client.replace(/^import \* as (\w+) from '[^']+';/, 'const $1 = entryFunctions;'));
            await vi.waitFor(() => expect(dom.window.document.querySelector('#code').disabled).toBe(false));
            return { dom, calls };
        };
        const missing = await createPortal('');
        try {
            expect(missing.calls).toEqual([{ path: '/beta/state', method: 'GET', status: 401, setsCookie: false }]);
            expect(missing.dom.window.document.querySelector('#status').textContent).toBe('A private invitation is required.');
            expect(missing.dom.window.document.querySelector('#login').hidden).toBe(false);
            expect(missing.dom.window.document.querySelector('#inside').hidden).toBe(true);
        } finally { missing.dom.window.close(); }
        const beforeFailure = structuredClone([...values]);
        config.BETA_SESSIONS.get = () => { throw Error('private synthetic registry detail must not reach portal'); };
        const unavailable = await createPortal(cookie);
        try {
            // Establish actual gateway503 and lack of mutation BEFORE the UI
            // oracle; no test-selected503Response substitutes for the gateway.
            expect(unavailable.calls).toEqual([{ path: '/beta/state', method: 'GET', status: 503, setsCookie: false }]);
            expect([...values]).toEqual(beforeFailure);
            const doc = unavailable.dom.window.document;
            expect(doc.querySelector('#inside').hidden).toBe(true);
            expect(doc.querySelector('a[href="/beta/privacy"]')).not.toBeNull();
            expect(doc.querySelector('#status').textContent).not.toContain('private synthetic registry detail');
            expect(doc.querySelector('#status').textContent).not.toBe('A private invitation is required.');
            expect(doc.querySelector('#status').textContent).toMatch(/temporarily unavailable/i);
            expect(doc.querySelector('#login').hidden).toBe(true);
            expect(unavailable.calls.every(call => call.method === 'GET')).toBe(true);
            config.BETA_SESSIONS.get = () => registry;
            const retry = doc.querySelector('#retry');
            expect(retry.hidden).toBe(false);
            retry.click(); retry.click(); // The second native click is disabled.
            expect(retry.disabled).toBe(true);
            await vi.waitFor(() => expect(doc.querySelector('#inside').hidden).toBe(false));
            expect(doc.querySelector('#status').textContent).toBe('Invitation accepted.');
            expect(unavailable.calls).toEqual([
                { path: '/beta/state', method: 'GET', status: 503, setsCookie: false },
                { path: '/beta/state', method: 'GET', status: 200, setsCookie: false }
            ]);
            expect([...values]).toEqual(beforeFailure); // Same actual SID/expiry; no mint.
        } finally { unavailable.dom.window.close(); }
    });
});


describe('explicit recovery and lifecycle fencing in the served invitation portal', () => {
    async function portal(responder, prepare) {
        const config = env();
        const html = await (await betaFetch(new Request('https://beta.example/'), config)).text();
        const client = await (await betaFetch(new Request('https://beta.example/beta/client.js'), config)).text();
        const dom = new JSDOM(html, { url: 'https://beta.example/', runScripts: 'outside-only' });
        dom.window.entryFunctions = entryFunctions;
        const calls = [];
        // Explicit HTTP/network seams around the actual served client. These
        // cases do not claim a real browser cookie jar or actual server revoke.
        dom.window.fetch = vi.fn(async (path, options = {}) => {
            calls.push({ path, method: options.method || 'GET' });
            return responder(path, options, calls.length);
        });
        if (prepare) prepare(dom.window);
        dom.window.eval(client.replace(/^import \* as (\w+) from '[^']+';/, 'const $1 = entryFunctions;'));
        return { dom, calls };
    }
    const state = () => Response.json({ kind: 'guest', role: 'fan', emailConfigured: true, staffConfigured: true });

    for (const operation of ['state', 'unlock', 'logout']) for (const stalledAt of ['headers', 'body']) {
        it(`recovers explicitly from stalled ${operation} ${stalledAt} and ignores its late result`, async () => {
            let release, bodyRead = false, recovering = false, nextTimer = 0;
            const pending = new Promise(resolve => { release = resolve; });
            const timers = new Map(), target = '/beta/' + operation;
            const h = await portal((path, options) => {
                if (path === target && !recovering) {
                    expect(options.signal.aborted).toBe(false);
                    if (stalledAt === 'headers') return pending;
                    const response = Response.json({});
                    response.json = () => { bodyRead = true; return pending; };
                    return response;
                }
                if (path === '/beta/state') return (operation === 'unlock' && !recovering) || (operation === 'logout' && recovering)
                    ? Response.json({ error: 'Private invitation required.' }, { status: 401 }) : state();
                expect(path).toBe('/beta/logout');
                return Response.json({ ok: true });
            }, window => {
                window.sessionStorage.setItem('hangout-owner', 'existing optional hint');
                // Deterministic request-deadline seam around the actual served
                // client, not a browser/network or actual server-revoke proof.
                window.setTimeout = (callback, delay) => {
                    expect(delay).toBe(10000);
                    timers.set(++nextTimer, callback); return nextTimer;
                };
                window.clearTimeout = timer => timers.delete(timer);
            });
            try {
                const { window } = h.dom, doc = window.document;
                if (operation !== 'state') {
                    await vi.waitFor(() => expect(doc.querySelector(operation === 'unlock' ? '#login' : '#inside').hidden).toBe(false));
                    doc.querySelector('#code').value = 'unsent invitation draft';
                    doc.querySelector(operation === 'unlock' ? '#unlock' : '#logout')
                        .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
                }
                if (stalledAt === 'body') await vi.waitFor(() => expect(bodyRead).toBe(true));
                expect(timers.size).toBe(1);
                const request = window.fetch.mock.calls.find(call => call[0] === target);
                const [, fire] = [...timers][0];
                fire();
                const retry = doc.querySelector(operation === 'logout' ? '#retry-leave' : '#retry');
                await vi.waitFor(() => expect(retry.hidden).toBe(false));
                expect(retry.disabled).toBe(false);
                expect(request[1].signal.aborted).toBe(true);
                expect(doc.querySelector('#inside').hidden).toBe(true);
                expect(doc.querySelector('#status').textContent).toMatch(operation === 'logout' ? /Leaving was not confirmed/ : /temporarily unavailable/i);
                expect(window.sessionStorage.getItem('hangout-owner')).toBe('existing optional hint');
                if (operation === 'unlock') expect(doc.querySelector('#code').value).toBe('unsent invitation draft');
                const beforeRetry = h.calls.length;
                await new Promise(resolve => setTimeout(resolve, 0));
                expect(h.calls).toHaveLength(beforeRetry); // No automatic POST replay.
                recovering = true;
                retry.click(); retry.click();
                await vi.waitFor(() => expect(doc.querySelector('#status').textContent).toBe(operation === 'logout'
                    ? 'A private invitation is required.' : 'Invitation accepted.'));
                expect(h.calls.slice(beforeRetry)).toEqual(operation === 'logout'
                    ? [{ path: '/beta/logout', method: 'POST' }, { path: '/beta/state', method: 'GET' }]
                    : [{ path: '/beta/state', method: 'GET' }]);
                expect(window.sessionStorage.getItem('hangout-owner')).toBe(operation === 'logout' ? null : 'existing optional hint');
                const settledStatus = doc.querySelector('#status').textContent, settledCalls = h.calls.length;
                const late = { ok: true, kind: 'staff', role: 'owner', emailConfigured: true, staffConfigured: true };
                release(stalledAt === 'headers' ? Response.json(late) : late);
                await new Promise(resolve => setTimeout(resolve, 0));
                expect(doc.querySelector('#status').textContent).toBe(settledStatus);
                expect(doc.querySelector('#moderation').hidden).toBe(true);
                expect(h.calls).toHaveLength(settledCalls);
                expect(timers.size).toBe(0);
            } finally { release(Response.json({ ok: true })); h.dom.window.close(); }
        });
    }

    function modelBrowserFocusLoss(doc) {
        // JSDOM leaves focus on a disabled and hidden button until focus is moved explicitly.
        doc.body.tabIndex = -1;
        doc.body.focus();
        expect(doc.activeElement).toBe(doc.body);
    }

    it('keeps a rejected invitation error by the field and clears it during correction', async () => {
        const h = await portal(() => Response.json({}, { status: 401 }));
        try {
            const { document: doc, Event } = h.dom.window;
            const code = doc.querySelector('#code');
            await vi.waitFor(() => expect(doc.querySelector('#login').hidden).toBe(false));
            code.value = 'rejected';
            code.focus();
            doc.querySelector('#unlock button').click();
            await vi.waitFor(() => expect(code.getAttribute('aria-invalid')).toBe('true'));
            expect(doc.activeElement).toBe(code);
            const error = doc.querySelector('#unlock #code-error');
            expect(error.textContent).toContain('not accepted');
            expect(code.getAttribute('aria-describedby')).toBe(error.id);
            code.dispatchEvent(new Event('input'));
            expect(code.hasAttribute('aria-invalid')).toBe(false);
            expect(code.hasAttribute('aria-describedby')).toBe(false);
            expect(error.textContent).toBe('');
        } finally { h.dom.window.close(); }
    });

    it('returns from an unlock outage to the saved code without automatically resending it', async () => {
        const h = await portal(path => Response.json({}, { status: path === '/beta/state' ? 401 : 503 }));
        try {
            const doc = h.dom.window.document;
            const code = doc.querySelector('#code'), retry = doc.querySelector('#retry');
            await vi.waitFor(() => expect(doc.querySelector('#login').hidden).toBe(false));
            code.value = 'typed draft';
            code.focus();
            doc.querySelector('#unlock button').click();
            await vi.waitFor(() => expect(retry.hidden).toBe(false));
            expect(doc.activeElement).toBe(retry);
            retry.click();
            await vi.waitFor(() => expect(doc.querySelector('#login').hidden).toBe(false));
            expect(doc.activeElement).toBe(code);
            expect(code.value).toBe('typed draft');
            expect(doc.querySelector('#status').textContent).toContain('Submit it again');
            expect(h.calls.map(call => call.method)).toEqual(['GET', 'POST', 'GET']);
        } finally { h.dom.window.close(); }
    });

    it.each(['#retry', '#retry-leave'])('recovers keyboard focus on %s only if the page lost it', async selector => {
        const leaving = selector === '#retry-leave';
        const failure = () => Response.json({}, { status: 503 });
        let operationCalls = 0;
        let finishRetry;
        const h = await portal(path => {
            if (leaving && path === '/beta/state') return state();
            expect(path).toBe(leaving ? '/beta/logout' : '/beta/state');
            if (++operationCalls === 1) return failure();
            return new Promise(resolve => { finishRetry = resolve; });
        });
        try {
            const { document: doc } = h.dom.window;
            if (leaving) {
                await vi.waitFor(() => expect(doc.querySelector('#inside').hidden).toBe(false));
                doc.querySelector('#logout button').click();
            }
            const retry = doc.querySelector(selector);
            await vi.waitFor(() => expect(retry.hidden).toBe(false));
            expect(doc.activeElement).toBe(doc.body);

            retry.focus();
            retry.click();
            expect(retry.hidden).toBe(true);
            expect(retry.disabled).toBe(true);
            modelBrowserFocusLoss(doc);
            finishRetry(failure());
            await vi.waitFor(() => expect(retry.hidden).toBe(false));
            expect(retry.disabled).toBe(false);
            expect(doc.activeElement).toBe(retry);

            retry.click();
            expect(retry.disabled).toBe(true);
            const rules = doc.querySelector('a[href="/beta/privacy"]');
            rules.focus();
            finishRetry(failure());
            await vi.waitFor(() => expect(retry.hidden).toBe(false));
            expect(doc.activeElement).toBe(rules);
            expect(operationCalls).toBe(3);
        } finally { h.dom.window.close(); }
    });

    it('restores the link retry button when the follow-up access check fails', async () => {
        const failure = () => Response.json({}, { status: 503 });
        let finishCheck;
        const h = await portal((path, options, attempt) => {
            if (path === '/beta/unlock') return attempt === 1 ? failure() : Response.json({ ok: true });
            expect(path).toBe('/beta/state');
            return new Promise(resolve => { finishCheck = resolve; });
        }, window => { window.location.hash = 'invite=synthetic-preview-invite'; });
        try {
            const { document: doc } = h.dom.window;
            const retry = doc.querySelector('#retry');
            await vi.waitFor(() => expect(retry.hidden).toBe(false));
            retry.focus();
            retry.click();
            expect(retry.hidden).toBe(true);
            expect(retry.disabled).toBe(true);
            modelBrowserFocusLoss(doc);
            await vi.waitFor(() => expect(finishCheck).toBeTypeOf('function'));
            finishCheck(failure());
            await vi.waitFor(() => expect(retry.hidden).toBe(false));
            expect(retry.disabled).toBe(false);
            expect(doc.activeElement).toBe(retry);
            expect(h.calls).toEqual([
                { path: '/beta/unlock', method: 'POST' },
                { path: '/beta/unlock', method: 'POST' },
                { path: '/beta/state', method: 'GET' }
            ]);
        } finally { h.dom.window.close(); }
    });

    it('retries a link invitation after a temporary refusal without asking for the invite again', async () => {
        const h = await portal((path, options, attempt) => {
            if (attempt === 3) {
                expect(path).toBe('/beta/state');
                return state();
            }
            expect(path).toBe('/beta/unlock');
            expect(JSON.parse(options.body)).toEqual({ key: 'synthetic-preview-invite' });
            return attempt === 1 ? Response.json({ error: 'Private budget detail' }, { status: 429 })
                : Response.json({ ok: true });
        }, window => { window.location.hash = 'invite=synthetic-preview-invite'; });
        try {
            const { document: doc, location, sessionStorage } = h.dom.window;
            const retry = doc.querySelector('#retry');
            await vi.waitFor(() => expect(retry.hidden).toBe(false));
            expect(location.hash).toBe('');
            expect(sessionStorage.length).toBe(0);
            expect(doc.body.textContent).not.toContain('synthetic-preview-invite');
            expect(doc.querySelector('#login').hidden).toBe(true);
            retry.click();
            retry.click();
            await vi.waitFor(() => expect(doc.querySelector('#inside').hidden).toBe(false));
            expect(h.calls).toEqual([
                { path: '/beta/unlock', method: 'POST' },
                { path: '/beta/unlock', method: 'POST' },
                { path: '/beta/state', method: 'GET' }
            ]);
        } finally { h.dom.window.close(); }
    });

    it('recovers only on explicit GET after network or malformed state without discarding an invitation draft', async () => {
        const replies = [
            () => { throw Error('private network fixture detail'); },
            () => new Response('private non-json fixture detail', { headers: { 'Content-Type': 'application/json' } }),
            () => Response.json({ kind: 'staff', role: 'private-invalid-role', emailConfigured: true, staffConfigured: true }),
            () => Response.json({ error: 'Private invitation required.' }, { status: 401 })
        ];
        const h = await portal((path, options) => {
            expect(path).toBe('/beta/state'); expect(options.method || 'GET').toBe('GET');
            return replies.shift()();
        }, window => { window.document.querySelector('#code').value = 'unsent invitation draft'; });
        try {
            const doc = h.dom.window.document, retry = doc.querySelector('#retry');
            for (let failedReads = 1; failedReads <= 3; failedReads += 1) {
                await vi.waitFor(() => expect(doc.querySelector('#status').textContent).toMatch(/temporarily unavailable/i));
                expect(h.calls).toHaveLength(failedReads);
                expect(doc.querySelector('#login').hidden).toBe(true);
                expect(doc.querySelector('#inside').hidden).toBe(true);
                expect(doc.querySelector('#code').value).toBe('unsent invitation draft');
                expect(doc.body.textContent).not.toMatch(/private network fixture detail|private non-json fixture detail|private-invalid-role/);
                expect(doc.querySelector('a[href="/beta/privacy"]')).not.toBeNull();
                expect(retry.hidden).toBe(false); expect(retry.disabled).toBe(false);
                retry.click(); retry.click();
                expect(retry.disabled).toBe(true);
            }
            await vi.waitFor(() => expect(doc.querySelector('#login').hidden).toBe(false));
            expect(doc.querySelector('#status').textContent).toBe('A private invitation is required.');
            expect(doc.querySelector('#code').value).toBe('unsent invitation draft');
            expect(retry.hidden).toBe(true);
            expect(h.calls).toEqual(Array.from({ length: 4 }, () => ({ path: '/beta/state', method: 'GET' })));
        } finally { h.dom.window.close(); }
    });

    it('presents a refusal as denied access rather than missing credentials and retries only when chosen', async () => {
        let release;
        const later = new Promise(resolve => { release = resolve; });
        const h = await portal((path, options, count) => count === 1
            ? Response.json({ error: 'private refusal fixture detail' }, { status: 403 }) : later);
        try {
            const doc = h.dom.window.document, retry = doc.querySelector('#retry');
            await vi.waitFor(() => expect(doc.querySelector('#status').textContent).toMatch(/Access was denied/));
            expect(doc.querySelector('#status').textContent).not.toContain('invitation is required');
            expect(doc.querySelector('#status').textContent).not.toContain('private refusal fixture detail');
            expect(doc.querySelector('#login').hidden).toBe(true);
            expect(doc.querySelector('#inside').hidden).toBe(true);
            expect(doc.querySelector('a[href="/beta/privacy"]')).not.toBeNull();
            expect(h.calls).toEqual([{ path: '/beta/state', method: 'GET' }]);
            retry.click(); retry.click();
            expect(retry.disabled).toBe(true);
            expect(doc.querySelector('#code').disabled).toBe(true);
            expect(h.calls).toHaveLength(2);
            release(state());
            await vi.waitFor(() => expect(doc.querySelector('#inside').hidden).toBe(false));
            expect(doc.querySelector('#status').textContent).toBe('Invitation accepted.');
            expect(h.calls.every(call => call.method === 'GET')).toBe(true);
        } finally { release(state()); h.dom.window.close(); }
    });

    it('keeps failed leaving unconfirmed and ignores a held older identity read after confirmed retry', async () => {
        let releaseRead, releaseLeave, posts = 0, reads = 0;
        const olderRead = new Promise(resolve => { releaseRead = resolve; });
        const confirmedLeave = new Promise(resolve => { releaseLeave = resolve; });
        const hintKeys = ['hangout-owner', 'hangout-preview', entryFunctions.ENTRY_HANDOFF_KEY];
        const h = await portal((path, options) => {
            if (path === '/beta/state') return ++reads === 1 ? olderRead : Response.json({ error: 'Private invitation required.' }, { status: 401 });
            expect(path).toBe('/beta/logout'); expect(options.method).toBe('POST');
            return ++posts === 1 ? Response.json({ error: 'private closing fixture detail' }, { status: 503 }) : confirmedLeave;
        }, window => { for (const key of hintKeys) window.sessionStorage.setItem(key, 'existing optional hint'); });
        try {
            const { window } = h.dom, doc = window.document;
            expect(doc.querySelector('#code').disabled).toBe(true);
            // Model a queued form activation while the preceding read is held.
            // The served client must fence it even if aborting fetch is ineffective.
            doc.querySelector('#logout').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
            await vi.waitFor(() => expect(doc.querySelector('#retry-leave').hidden).toBe(false));
            expect(doc.querySelector('#status').textContent).toMatch(/Leaving was not confirmed/);
            expect(doc.querySelector('#status').textContent).not.toContain('private closing fixture detail');
            expect(doc.querySelector('#login').hidden).toBe(true);
            expect(doc.querySelector('#inside').hidden).toBe(true);
            expect(doc.querySelector('#retry').hidden).toBe(true);
            for (const key of hintKeys) expect(window.sessionStorage.getItem(key)).toBe('existing optional hint');
            expect(h.calls).toEqual([{ path: '/beta/state', method: 'GET' }, { path: '/beta/logout', method: 'POST' }]);
            doc.querySelector('#retry-leave').click(); doc.querySelector('#retry-leave').click();
            doc.querySelector('#logout').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
            expect(posts).toBe(2); expect(doc.querySelector('#retry-leave').disabled).toBe(true);
            for (const key of hintKeys) expect(window.sessionStorage.getItem(key)).toBe('existing optional hint');
            releaseLeave(Response.json({ ok: true }));
            await vi.waitFor(() => expect(doc.querySelector('#status').textContent).toBe('A private invitation is required.'));
            for (const key of hintKeys) expect(window.sessionStorage.getItem(key)).toBeNull();
            releaseRead(Response.json({ kind: 'staff', role: 'owner', emailConfigured: true, staffConfigured: true }));
            await window.fetch.mock.results[0].value;
            await new Promise(resolve => window.setTimeout(resolve, 0)); // One event turn, no fake clock or wait-cap change.
            expect(doc.querySelector('#status').textContent).toBe('A private invitation is required.');
            expect(doc.querySelector('#inside').hidden).toBe(true);
            expect(doc.querySelector('#moderation').hidden).toBe(true);
            expect(h.calls).toEqual([
                { path: '/beta/state', method: 'GET' }, { path: '/beta/logout', method: 'POST' },
                { path: '/beta/logout', method: 'POST' }, { path: '/beta/state', method: 'GET' }
            ]);
        } finally {
            releaseRead(Response.json({ error: 'Private invitation required.' }, { status: 401 }));
            releaseLeave(Response.json({ ok: true }));
            h.dom.window.close();
        }
    });
});

it.each(['valid', 'invalid', 'timeout'])('waits for the guest state body before navigation (%s)', async mode => {
    const origin = 'https://beta.example';
    const config = env({ HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_BETA_INVITE_KEY: undefined });
    const reply = await betaFetch(new Request(origin + '/beta/demo.js'), config);
    const script = (await reply.text()).replace(/^import [^\n]+\n/, '');
    const location = { origin, search: '?via=rad-dad', hash: '', replace: vi.fn() };
    const retry = { hidden: true, addEventListener: vi.fn(), setAttribute: vi.fn(), removeAttribute: vi.fn() };
    const status = {};
    const document = { querySelector: selector => ({ '#status': status, '#retry': retry })[selector] ?? null };
    const deadline = new AbortController();
    let finish;
    const json = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    const fetch = vi.fn(async url => url === '/beta/state' ? { ok: true, json } : Response.json({ ok: true }));
    const imports = ['createEntrySiteRegistry', 'entrySourceFromParams', 'openRoomFragment', 'openRoomTarget', 'requestsGameNight'];
    const bootstrap = new Function('location', 'fetch', 'document', 'AbortSignal', ...imports, script);
    bootstrap(location, fetch, document, { timeout: () => deadline.signal }, ...imports.map(name => entrySites[name]));
    await vi.waitFor(() => expect(json).toHaveBeenCalledOnce());
    expect(location.replace).not.toHaveBeenCalled();
    if (mode === 'timeout') deadline.abort();
    finish(mode === 'invalid' ? {} : { kind: 'guest' });
    if (mode === 'valid') {
        await vi.waitFor(() => expect(location.replace).toHaveBeenCalledExactlyOnceWith(new URL(root + 'lobby/?via=rad-dad', origin)));
    } else {
        await vi.waitFor(() => expect(retry.hidden).toBe(false));
        expect(location.replace).not.toHaveBeenCalled();
        if (mode === 'timeout') expect(status.textContent).toBe('The connection timed out.');
    }
});
