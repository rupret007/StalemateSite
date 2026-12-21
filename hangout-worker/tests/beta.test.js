// @vitest-environment node
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { betaFetch, betaAccessConfigured } from '../src/beta-entry.mjs';
import { BETA_COOKIE, BETA_IDENTITY_COOKIE, BETA_TTL, betaSession, makeDemoInvite, readBeta, signBeta } from '../src/beta-auth.mjs';
import { accountId, signDevice } from '../src/auth.mjs';
import { BetaSessions } from '../src/beta-sessions.mjs';
import { previewDirectEntry } from '../../tests/runtime/lobby-session-authority/preview-direct-entry.mjs';
import { createEntrySiteRegistry, entrySourceFromParams, openRoomFragment, openRoomTarget, gameNightEntry, requestsGameNight } from '../../r/45662413410ed051/entry-sites.mjs';

const origin = 'https://beta.example';
const invite = 'private-beta-test-invitation-'.repeat(2);
const secret = 'private-beta-test-signature-'.repeat(2);
const preview = 'private-beta-test-preview-'.repeat(2);
const team = 'beta-test.cloudflareaccess.com';
const ownerAudience = 'a'.repeat(64), staffAudience = 'b'.repeat(64);
let pair, jwk;
beforeAll(async () => {
    pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    jwk = { ...await crypto.subtle.exportKey('jwk', pair.publicKey), kid: 'beta-test' };
});
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
async function jwt(email, aud = ownerAudience, override = {}) {
    const body = `${b64({ alg: 'RS256', kid: jwk.kid })}.${b64({ iss: `https://${team}`, aud: [aud], exp: Date.now() / 1000 + 600, email, ...override })}`;
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(body));
    return `${body}.${Buffer.from(sig).toString('base64url')}`;
}
const deps = { fetchJwks: async () => ({ keys: [jwk] }) };
function env() {
    const config = {
        HANGOUT_BETA_MODE: 'protected', HANGOUT_BETA_INVITE_KEY: invite, HANGOUT_BETA_INVITE_VERSION: '1', HANGOUT_HMAC_KEY: secret, HANGOUT_PREVIEW_KEY: preview,
        HANGOUT_ACCESS_TEAM: team, HANGOUT_ACCESS_AUD: staffAudience, HANGOUT_OWNER_ACCESS_AUD: ownerAudience,
        HANGOUT_OWNER_EMAIL: 'admin@example.test', HANGOUT_MODERATOR_EMAILS: 'mod@example.test',
        ASSETS: { fetch: vi.fn(async () => new Response('<head><meta name="hangout-relay" content=""><meta name="hangout-turn" content=""><meta name="hangout-turnstile" content=""></head><body>Product</body>', { headers: { 'Content-Type': 'text/html' } })) },
        LOBBY: { idFromName: (name) => name, get: () => ({ fetch: vi.fn(async (request) => new Response(request.url.includes('/__beta/disconnect') ? 'disconnected' : request.headers.get('X-Hangout-Identity'))) }) },
        ROOMS: { idFromName: (name) => name, get: () => ({ fetch: async () => new Response('closed') }) },
        QUOTA: { idFromName: (name) => name, get: () => ({ fetch: async () => new Response('ok') }) }
    };
    const values = new Map();
    const storage = {
        get: async (key) => values.get(key), put: async (key, value) => values.set(key, structuredClone(value)),
        list: async ({ prefix, limit }) => new Map([...values].filter(([key]) => key.startsWith(prefix)).slice(0, limit)),
        delete: async (keys) => { for (const key of Array.isArray(keys) ? keys : [keys]) values.delete(key); },
        setAlarm: async () => {}, deleteAlarm: async () => {}
    };
    // Simple successful-auth fixture; rollback/failure behavior has its own suite.
    storage.transaction = async (fn) => fn(storage);
    const registry = new BetaSessions({ blockConcurrencyWhile: (fn) => fn(), storage }, config);
    config.BETA_SESSIONS = { idFromName: (name) => name, get: () => registry };
    return config;
}
function request(path, { method = 'GET', body, cookie, from = origin, token, upgrade } = {}) {
    return new Request(origin + path, { method, headers: { Origin: from, ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { 'Cf-Access-Jwt-Assertion': token } : {}), ...(upgrade ? { Upgrade: 'websocket' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
}
const cookieOf = (response) => response.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
async function unlock(config = env()) {
    const response = await betaFetch(request('/beta/unlock', { method: 'POST', body: { key: invite } }), config, deps);
    expect(response.status).toBe(200);
    return cookieOf(response);
}

describe('isolated open guest demo', () => {
    it('keeps both band and solo exits on the picker without reflecting untrusted destinations', async () => {
        const config = { ...env(), HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_OPEN_GAME_NIGHT: '1' };
        for (const [via, home, band] of [['rad-dad', 'https://raddadband.com/', 'Rad Dad'], ['stalemate', 'https://stalemate.band/', 'Stalemate']]) {
            const page = await (await betaFetch(request('/multiplayer/?via=' + via + '&from=home'), config, deps)).text();
            expect(page).toContain(`href="${home}">Back to ${band}</a>`);
            expect(page).toContain(`href="${home}play/#hub-games"`);
        }
        for (const query of ['via=rad-dad&via=stalemate', 'via=https://unknown.invalid', 'from=home']) {
            const page = await (await betaFetch(request('/multiplayer/?' + query), config, deps)).text();
            expect(page).not.toContain('unknown.invalid');
            expect(page).not.toContain('>Back to ');
        }
    });

    it('serves a direct multiplayer pick list and keeps a valid choice through guest entry', async () => {
        const config = { ...env(), HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_OPEN_GAME_NIGHT: '1' };
        const picker = await betaFetch(request('/multiplayer/?via=rad-dad'), config, deps);
        expect(picker.status).toBe(200);
        const page = await picker.text();
        expect(page).toContain('<h1>Multiplayer Arcade</h1>');
        expect(page).toContain('href="/multiplayer/?table=turdjack&amp;via=rad-dad"');
        expect(page).toContain('https://raddadband.com/play/#hub-games');
        expect([...page.matchAll(/href="\/multiplayer\/\?table=/g)]).toHaveLength(9);
        expect([...page.matchAll(/src="\/multiplayer\/art\/[a-z]+\.svg"/g)]).toHaveLength(9);
        expect(page).not.toContain('/beta/demo.js');

        const shell = await betaFetch(request('/multiplayer/?via=rad-dad&table=turdjack'), config, deps);
        expect(shell.status).toBe(200);
        expect(await shell.text()).toContain('<main data-multiplayer-entry>');
        const script = (await (await betaFetch(request('/beta/demo.js'), config, deps)).text()).replace(/^import .*\n/, '');
        const replace = vi.fn();
        await runInNewContext(script, {
            URL, URLSearchParams, AbortSignal, createEntrySiteRegistry, entrySourceFromParams, openRoomFragment,
            openRoomTarget, gameNightEntry, requestsGameNight,
            location: { origin, search: '?via=rad-dad&table=turdjack', hash: '', replace },
            fetch: vi.fn(async url => Response.json(url === '/beta/state' ? { kind: 'guest' } : { ok: true })),
            document: { querySelector: selector => ({
                '[data-multiplayer-entry]': {}, '#status': {}, '#retry': { hidden: true, addEventListener() {} }
            })[selector] ?? null }
        });
        expect(String(replace.mock.calls[0][0])).toBe(origin + '/r/45662413410ed051/lobby/?via=rad-dad&game-night=1&arcade=1&table=turdjack');
        const recovery = await betaFetch(request('/r/45662413410ed051/lobby/?via=rad-dad&game-night=1&arcade=1&table=turdjack'), config, deps);
        expect(recovery.status).toBe(303);
        expect(recovery.headers.get('Location')).toBe('/multiplayer/?via=rad-dad&table=turdjack');
        const duplicate = await betaFetch(request('/multiplayer/?table=chess&table=turdjack'), config, deps);
        expect(await duplicate.text()).not.toContain('<main data-multiplayer-entry>');
        expect((await betaFetch(request('/multiplayer/'), { ...config, HANGOUT_OPEN_GAME_NIGHT: '0' }, deps)).status).toBe(503);
        expect((await betaFetch(request('/multiplayer/'), env(), deps)).status).toBe(401);
    });

    it('serves only the listed public game covers before guest admission', async () => {
        const config = { ...env(), HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_OPEN_GAME_NIGHT: '1' };
        config.ASSETS.fetch.mockImplementation(async () => new Response('<svg xmlns="http://www.w3.org/2000/svg"/>'));
        const coverPath = '/multiplayer/art/chess.svg';
        const cover = await betaFetch(request(coverPath), config, deps);
        expect(cover.status).toBe(200);
        expect(cover.headers.get('Content-Type')).toBe('image/svg+xml');
        expect(await cover.text()).toContain('<svg');
        const head = await betaFetch(request(coverPath, { method: 'HEAD' }), config, deps);
        expect(head.status).toBe(200);
        expect(await head.text()).toBe('');
        expect((await betaFetch(request('/multiplayer/art/extra.svg'), config, deps)).status).toBe(401);
        expect((await betaFetch(request(coverPath), env(), deps)).status).toBe(401);
        expect(config.ASSETS.fetch).toHaveBeenCalledTimes(2);
    });

    it('enters the branded solo preview only for an explicit supported demo link', async () => {
        const config = { ...env(), HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_OPEN_DEMO_SOLO_PREVIEW: '1' };
        const lobby = origin + '/r/45662413410ed051/lobby/';
        for (const [search, target, enabled = '1'] of [
            ['?via=stalemate&solo-preview=1', '/StalemateSite/play/'],
            ['?via=rad-dad&solo-preview=1', '/RadDadSite/play/'],
            ['?via=unknown&solo-preview=1', lobby],
            ['?via=rad-dad', lobby + '?via=rad-dad'],
            ['?via=rad-dad&game-night=1', lobby + '?via=rad-dad&game-night=1'],
            ['?via=rad-dad&solo-preview=1&game-night=1', '/RadDadSite/play/'],
            ['?via=rad-dad&solo-preview=1&solo-preview=1', lobby + '?via=rad-dad'],
            ['?via=rad-dad&solo-preview=1', lobby + '?via=rad-dad', '0']
        ]) {
            const response = await betaFetch(request('/beta/demo.js'), { ...config, HANGOUT_OPEN_DEMO_SOLO_PREVIEW: enabled }, deps);
            const client = (await response.text()).replace(/^import .*\n/, '');
            const replace = vi.fn(target => String(target));
            const fetch = vi.fn(async url => Response.json(url === '/beta/state' ? { kind: 'guest' } : { ok: true }));
            await runInNewContext(client, {
                URL, URLSearchParams, AbortSignal, createEntrySiteRegistry, entrySourceFromParams, openRoomFragment, openRoomTarget, gameNightEntry, requestsGameNight,
                location: { origin, search, hash: '', replace }, fetch,
                document: { querySelector: selector => ({
                    '#status': {}, '#retry': { hidden: true, addEventListener() {} }
                })[selector] ?? null }
            });
            const signal = fetch.mock.calls[0][1].signal;
            expect(signal).toBeInstanceOf(AbortSignal);
            expect(fetch.mock.calls).toEqual([
                ['/beta/demo/enter', expect.objectContaining({ method: 'POST', signal })],
                ['/beta/state', { signal }]
            ]);
            expect(replace.mock.results.map(result => result.value)).toEqual([target]);
        }
    });

    it('admits a fresh recipient of a branded solo result link, preserving the selected game and mode', async () => {
        const routes = [
            '/StalemateSite/play/chess?mode=computer&level=club',
            '/RadDadSite/play/turdtris.html?mode=ultra'
        ];
        for (const path of routes) {
            const config = { ...env(), HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_OPEN_DEMO_SOLO_PREVIEW: '1' };
            const destination = new URL(path, origin);
            const navigation = (cookie) => new Request(destination, {
                headers: { 'Sec-Fetch-Dest': 'document', ...(cookie ? { Cookie: cookie } : {}) }
            });
            const entry = await betaFetch(navigation(), config, deps);
            expect(entry.status).toBe(200);
            expect(entry.headers.get('Set-Cookie')).toBeNull();
            const markup = await entry.text();
            expect(markup).toContain('<main data-solo-preview-entry>');
            expect(markup).toContain('src="/beta/demo.js"');
            expect(config.ASSETS.fetch).not.toHaveBeenCalled();

            const response = await betaFetch(request('/beta/demo.js'), config, deps);
            const client = (await response.text()).replace(/^import .*\n/, '');
            const reload = vi.fn();
            const replace = vi.fn();
            const status = { textContent: '' };
            const retry = { hidden: true, addEventListener: vi.fn(), setAttribute: vi.fn(), removeAttribute: vi.fn() };
            const elements = { '[data-solo-preview-entry]': {}, '#status': status, '#retry': retry };
            let cookie;
            let keepCookies = !path.includes('/RadDadSite/');
            const fetch = async (endpoint, options = {}) => {
                const response = await betaFetch(request(endpoint, {
                    method: options.method, body: options.body && JSON.parse(options.body), cookie
                }), config, deps);
                if (keepCookies) cookie = cookieOf(response) || cookie;
                return response;
            };
            await runInNewContext(client, {
                URL, URLSearchParams, AbortSignal, createEntrySiteRegistry, entrySourceFromParams, openRoomFragment, openRoomTarget,
                location: { origin, search: destination.search, hash: '', reload, replace }, fetch,
                document: { querySelector: (selector) => elements[selector] }
            });
            if (!keepCookies) {
                expect(reload).not.toHaveBeenCalled();
                expect(status.textContent).toContain('Allow cookies');
                expect(retry.hidden).toBe(false);
                keepCookies = true;
                await retry.addEventListener.mock.calls[0][1]();
            }
            expect(reload).toHaveBeenCalledOnce();
            expect(replace).not.toHaveBeenCalled();
            expect((await betaFetch(navigation(cookie), config, deps)).status).toBe(200);
            expect(config.ASSETS.fetch.mock.calls[0][0].url).toBe(destination.href);
        }
    });

    it('offers solo admission only to known open demo document routes', async () => {
        const config = { ...env(), HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_OPEN_DEMO_SOLO_PREVIEW: '1' };
        const path = '/StalemateSite/play/chess.html';
        expect((await betaFetch(request(path), { ...config, HANGOUT_OPEN: '0' }, deps)).status).toBe(503);
        expect((await betaFetch(request(path), { ...config, HANGOUT_OPEN_GUEST_DEMO: '0' }, deps)).status).toBe(404);
        expect((await betaFetch(request(path), { ...config, HANGOUT_OPEN_DEMO_SOLO_PREVIEW: '0' }, deps)).status).toBe(404);
        expect((await betaFetch(request(path + '?game-guest=1'), config, deps)).status).toBe(404);
        for (const target of [
            '/StalemateSite/play/unknown.html', '/StalemateSite/play/chess.html/',
            '/RadDadSite/play/index.html', '/RadDadSite/play/assets/chess.html',
            '/StalemateSite/play/assets/chess/stockfish-loader.js', '/RadDadSite/RadDad_Logo.jpg'
        ]) {
            const navigation = new Request(origin + target, { headers: { 'Sec-Fetch-Dest': 'document' } });
            expect((await betaFetch(navigation, config, deps)).status).toBe(401);
        }
        for (const destination of ['iframe', 'empty']) {
            const subresource = new Request(origin + path, { headers: { 'Sec-Fetch-Dest': destination } });
            expect((await betaFetch(subresource, config, deps)).status).toBe(401);
        }
        expect(config.ASSETS.fetch).not.toHaveBeenCalled();
    });

    it('admits only an ordinary demo session for solo HTML and supports ranged audio', async () => {
        const config = { ...env(), HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_OPEN_DEMO_SOLO_PREVIEW: '1' };
        const active = await betaFetch(request('/beta/demo/enter', { method: 'POST', body: {} }), config, deps);
        expect(active.status).toBe(200);
        const cookie = cookieOf(active);
        const solo = '/StalemateSite/play/';
        config.ASSETS.fetch.mockImplementation(async assetRequest => new URL(assetRequest.url).pathname.endsWith('.m4a')
            ? new Response(Uint8Array.from([1, 2, 3, 4]), { headers: { 'Content-Type': 'audio/mp4' } })
            : new Response('<meta http-equiv="Content-Security-Policy" content="default-src \'self\'"><script data-goatcounter="counter"></script><script src="../js/track.js"></script><script src="stalemate/play-track.js"></script><script src="assets/game.js"></script>', { headers: { 'Content-Type': 'text/html' } }));
        expect((await betaFetch(request(solo), config, deps)).status).toBe(401);
        expect((await betaFetch(request(solo, { cookie }), { ...config, HANGOUT_OPEN_GUEST_DEMO: '0' }, deps)).status).toBe(404);
        expect((await betaFetch(request(solo, { cookie }), { ...config, HANGOUT_OPEN_DEMO_SOLO_PREVIEW: '0' }, deps)).status).toBe(404);
        expect((await betaFetch(request(solo, { cookie, method: 'POST' }), config, deps)).status).toBe(405);
        expect(config.ASSETS.fetch).not.toHaveBeenCalled();
        for (const mount of [solo, '/RadDadSite/play/']) {
            const page = await betaFetch(request(mount, { cookie }), config, deps);
            expect(page.status).toBe(200);
            expect(page.headers.get('Cache-Control')).toBe('no-store');
            expect(page.headers.get('Permissions-Policy')).toContain('camera=()');
            const html = await page.text();
            expect(html).toContain('Content-Security-Policy');
            expect(html).toContain('assets/game.js');
            expect(html).not.toMatch(/goatcounter|track\.js|bootstrap\.js/);
            const head = await betaFetch(request(mount, { cookie, method: 'HEAD' }), config, deps);
            expect(head.status).toBe(200);
            expect(await head.text()).toBe('');
        }
        for (const [range, status, contentRange, bytes] of [
            ['bytes=0-1', 206, 'bytes 0-1/4', [1, 2]], ['bytes=-2', 206, 'bytes 2-3/4', [3, 4]],
            ['bytes=99-', 416, 'bytes */4', []]
        ]) {
            const audioRequest = new Request(origin + solo + 'manic.m4a', { headers: { Cookie: cookie, Range: range } });
            const audio = await betaFetch(audioRequest, config, deps);
            expect(audio.status).toBe(status);
            expect(audio.headers.get('Content-Range')).toBe(contentRange);
            expect([...new Uint8Array(await audio.arrayBuffer())]).toEqual(bytes);
        }
    });

    it('shows the configured public contact to guests before admission and keeps staff addresses private', async () => {
        const configText = readFileSync(new URL('../wrangler.demo.toml', import.meta.url), 'utf8');
        const contact = /^HANGOUT_MODERATION_CONTACT = "([^"]+)"$/m.exec(configText)?.[1];
        expect(contact).toBe('rad.dad.band@gmail.com');
        const terms = readFileSync(new URL('../../hangout-worker/templates/terms.html', import.meta.url), 'utf8');
        const config = { ...env(), HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_BETA_INVITE_KEY: undefined,
            HANGOUT_MODERATION_CONTACT: contact, HANGOUT_OWNER_EMAIL: 'staff-owner@example.test',
            HANGOUT_MODERATOR_EMAILS: 'staff-reviewer@example.test',
            ASSETS: { fetch: async () => new Response(terms, { headers: { 'Content-Type': 'text/html' } }) } };
        const response = await betaFetch(request('/r/45662413410ed051/terms/'), config, deps);
        expect(response.status).toBe(200);
        expect(response.headers.get('Set-Cookie')).toBeNull();
        const html = await response.text();
        expect(html).toContain('href="mailto:rad.dad.band@gmail.com"');
        expect(html).not.toContain('staff-owner@example.test');
        expect(html).not.toContain('staff-reviewer@example.test');
    });

    it('admits an ordinary guest without a code, and leaves the private beta contract intact', async () => {
        const config = { ...env(), HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_BETA_INVITE_KEY: undefined };
        const shell = await betaFetch(request('/'), config, deps);
        expect(shell.status).toBe(200);
        expect(await shell.text()).toContain('/beta/demo.js');
        expect((await betaFetch(request('/beta/unlock', { method: 'POST', body: { key: invite } }), config, deps)).status).toBe(404);
        const enter = options => request('/beta/demo/enter', { method: 'POST', body: {}, ...options });
        expect((await betaFetch(enter({ from: 'https://cross-origin.test' }), config, deps)).status).toBe(403);
        expect((await betaFetch(enter({}), { ...config, HANGOUT_OPEN: '0' }, deps)).status).toBe(503);
        expect((await betaFetch(enter({}), env(), deps)).status).toBe(401);
        const active = await betaFetch(enter({}), config, deps);
        expect(active.status).toBe(200);
        const cookie = cookieOf(active);
        expect(await betaSession(request('/', { cookie }), config)).toMatchObject({ access: { scope: 'guest' } });
        const lobbyPath = '/r/45662413410ed051/lobby/';
        const direct = await betaFetch(request(lobbyPath), config, deps);
        expect(direct.status).toBe(303);
        expect(direct.headers.get('Location')).toBe('/');
        expect((await betaFetch(request(lobbyPath, { cookie }), config, deps)).status).toBe(200);
        expect((await betaFetch(request('/r/45662413410ed051/', { cookie }), config, deps)).status).toBe(404);
        expect((await betaFetch(request('/lobby-admin/login', { cookie }), config, deps)).status).toBe(404);
        expect((await betaFetch(request('/turn', { cookie }), config, deps)).status).toBe(404);
    });

    it('admits a fresh demo guest when the session registry clock is behind', async () => {
        const config = { ...env(), HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_BETA_INVITE_KEY: undefined };
        const registry = config.BETA_SESSIONS.get();
        const ingressTime = Date.now();
        const clock = vi.spyOn(Date, 'now').mockReturnValue(ingressTime);
        config.BETA_SESSIONS.get = () => ({
            async fetch(registryRequest) {
                clock.mockReturnValue(ingressTime - 500);
                try { return await registry.fetch(registryRequest); }
                finally { clock.mockReturnValue(ingressTime); }
            }
        });
        try {
            const response = await betaFetch(request('/beta/demo/enter', { method: 'POST', body: {} }), config, deps);
            expect(response.status).toBe(200);
            const cookie = cookieOf(response);
            const session = await betaSession(request('/', { cookie }), config);
            expect(session).toMatchObject({ access: { scope: 'guest', exp: ingressTime + BETA_TTL - 5000 } });
        } finally { clock.mockRestore(); }
    });

    it('preserves the recognized band on a fresh direct lobby link', async () => {
        const config = { ...env(), HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_BETA_INVITE_KEY: undefined };
        const lobby = '/r/45662413410ed051/lobby/';
        for (const [query, location] of [
            ['via=rad-dad', '/?via=rad-dad'],
            ['via=stalemate', '/?via=stalemate'],
            ['via=rad-dad&unrelated=1', '/?via=rad-dad'],
            ['via=stalemate&game-night=1', '/?via=stalemate&game-night=1'],
            ['via=stalemate&game-night=1&game-night=1', '/?via=stalemate'],
        ]) {
            const response = await betaFetch(request(lobby + '?' + query), config, deps);
            expect(response.status).toBe(303);
            expect(response.headers.get('Location')).toBe(location);
        }
        for (const query of ['via=unknown', 'via=rad-dad&via=stalemate']) {
            const response = await betaFetch(request(lobby + '?' + query, { method: 'HEAD' }), config, deps);
            expect(response.status).toBe(303);
            expect(response.headers.get('Location')).toBe('/');
        }
    });
});

describe('open demo staff-only moderation access', () => {
    const adminPath = '/r/45662413410ed051/admin';
    const loginPath = '/lobby-admin/login';
    const socketPath = `/lobby-admin?preview=${preview}`;
    const openConfig = (changes = {}) => ({
        ...env(), HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_OPEN_DEMO_STAFF: '1',
        HANGOUT_BETA_INVITE_KEY: undefined, HANGOUT_OWNER_ACCESS_AUD: undefined, ...changes
    });
    async function enterOpenDemo(config, options = {}) {
        const result = await betaFetch(request('/beta/demo/enter', { method: 'POST', body: {}, ...options }), config, deps);
        expect(result.status).toBe(200);
        return cookieOf(result);
    }

    it.each([
        { HANGOUT_OPEN_DEMO_STAFF: undefined }, { HANGOUT_OPEN_DEMO_STAFF: '0' }, { HANGOUT_OPEN_DEMO_STAFF: 'true' },
        { HANGOUT_ACCESS_TEAM: '' }, { HANGOUT_ACCESS_AUD: '' },
        { HANGOUT_OWNER_ACCESS_AUD: staffAudience },
        { HANGOUT_OWNER_EMAIL: '', HANGOUT_MODERATOR_EMAILS: 'invalid' }
    ])('keeps the staff routes unavailable with an inactive or incomplete configuration %j', async changes => {
        const config = openConfig(changes), token = await jwt('mod@example.test', staffAudience);
        const cookie = await enterOpenDemo(config, { token });
        expect(await (await betaFetch(request('/beta/state', { cookie }), config, deps)).json()).toMatchObject({
            kind: 'guest', role: 'fan', emailConfigured: false, staffConfigured: false
        });
        for (const path of [loginPath, socketPath, adminPath, `${adminPath}/admin.js`]) {
            const response = await betaFetch(request(path, { token, cookie, upgrade: path === socketPath }), config, deps);
            expect(response.status).toBe(404);
            expect(response.headers.has('Set-Cookie')).toBe(false);
        }
        expect(config.ASSETS.fetch).not.toHaveBeenCalled();
    });

    it('sends expired public staff bookmarks to the canonical sign-in without leaking protected assets', async () => {
        const config = openConfig(), expired = '__Host-hangout-beta=expired-fixture';
        for (const pathname of [adminPath, adminPath + '/', adminPath + '/index.html']) {
            for (const method of ['GET', 'HEAD']) {
                const response = await betaFetch(request(pathname + '?signed-in=1', { method, cookie: expired }), config, deps);
                expect(response.status).toBe(303);
                expect(response.headers.get('Location')).toBe(loginPath);
                expect(response.headers.get('Cache-Control')).toBe('no-store');
                expect(response.headers.has('Set-Cookie')).toBe(false);
                expect(await response.text()).toBe('');
            }
        }
        for (const [path, options] of [
            [adminPath + '/admin.js', {}], [adminPath + '/admin.css', {}],
            [adminPath + '/', { method: 'POST' }], [socketPath, { upgrade: true }]
        ]) {
            const refused = await betaFetch(request(path, options), config, deps);
            expect(refused.ok).toBe(false);
            expect(refused.headers.has('Location')).toBe(false);
        }
        expect((await betaFetch(request(loginPath), config, deps)).status).toBe(403);
        expect((await betaFetch(request(adminPath + '/'), env(), deps)).status).toBe(401);
        expect(config.ASSETS.fetch).not.toHaveBeenCalled();
    });

    it('starts a direct short-lived staff session during a guest pause with a verified dedicated staff assertion', async () => {
        const config = openConfig({ HANGOUT_OPEN: '0' });
        const exp = Math.floor(Date.now() / 1000) + 600;
        const token = await jwt('mod@example.test', staffAudience, { exp });
        const login = await betaFetch(request(loginPath, { token }), config, deps);
        expect(login.status).toBe(303);
        expect(login.headers.get('Location')).toBe(`${adminPath}/?signed-in=1`);
        expect(login.headers.get('Cache-Control')).toBe('no-store');
        expect(login.headers.getSetCookie()).toHaveLength(2);
        login.headers.getSetCookie().forEach(header => expect(header).toContain('Path=/; HttpOnly; Secure; SameSite=Lax'));
        const cookie = cookieOf(login);
        expect(await betaSession(request('/beta/state', { cookie }), config)).toMatchObject({
            access: { exp: exp * 1000 }, identity: { kind: 'staff', role: 'moderator', exp: exp * 1000 }
        });
        expect(await (await betaFetch(request('/beta/state', { cookie }), config, deps)).json()).toMatchObject({
            kind: 'staff', role: 'moderator', emailConfigured: false, staffConfigured: true
        });
        expect((await betaFetch(request('/beta/demo/enter', { method: 'POST', body: {} }), config, deps)).status).toBe(503);
        for (const path of [adminPath, `${adminPath}/?signed-in=1`, `${adminPath}/index.html`, `${adminPath}/admin.js`, `${adminPath}/admin.css`]) {
            expect((await betaFetch(request(path, { cookie, token }), config, deps)).status).toBe(200);
        }
        const socket = await betaFetch(request(socketPath, { cookie, token, upgrade: true }), config, deps);
        expect(socket.status).toBe(200);
        expect(await socket.json()).toMatchObject({ role: 'moderator', admin: true, expiresAt: exp * 1000 });
    });

    it('requires an active Hang Out session and restricts Jam music to the membership broker', async () => {
        const key = 'B'.repeat(42) + 'A';
        const config = openConfig({ HANGOUT_REHEARSAL_PUBLIC_KEY: key });
        const cookie = await enterOpenDemo(config);
        const token = '';
        const path = '/jam-music';
        const start = data => {
            const req = request(path, { method: 'POST', cookie, token, body: { room: '#jam-one' }, ...data });
            req.headers.set('X-Join-Rehearsal', '1');
            return betaFetch(req, config, deps);
        };
        const original = config.BETA_SESSIONS.get;
        const join = vi.fn(async () => Response.json({ invite: 'synthetic' }));
        config.BETA_SESSIONS.get = name => name === 'rehearsal-v1' ? { fetch: join } : original(name);
        const bootstrap = await (await betaFetch(request('/beta/bootstrap.js', { cookie }), config, deps)).text();
        expect(bootstrap).toContain('"roomMusic":true');
        expect(bootstrap).not.toContain(key);
        expect(bootstrap).not.toContain('admin@example.test');
        for (const body of [{}, { room: null }, { room: '#jam-one', sid: 'forged' }, { room: 'bad room' },
            { room: '#jam-one', scope: 'f'.repeat(64) }, { room: ['#jam-one'] }]) {
            expect((await start({ body })).status).toBe(403);
        }
        for (const identity of ['admin@example.test', 'mod@example.test', 'visitor@example.test']) {
            expect((await start({ token: await jwt(identity, staffAudience), cookie: '' })).status).toBe(401);
        }
        expect((await start({ cookie: '' })).status).toBe(401);
        expect((await start({ from: 'https://other.example.test' })).status).toBe(403);
        expect((await start({ body: { address: 'example.test' } })).status).toBe(403);
        expect((await betaFetch(request(path, { method: 'POST', cookie, token }), config, deps)).status).toBe(403);
        expect((await betaFetch(request(path + '?room=test', { cookie, token }), config, deps)).status).toBe(403);
        expect((await betaFetch(request(path, { cookie }), { ...config, LOBBY: null }, deps)).status).toBe(503);
        for (const changes of [{ HANGOUT_REHEARSAL_PUBLIC_KEY: undefined }, { HANGOUT_OPEN: '0' },
            { HANGOUT_REHEARSAL_PUBLIC_KEY: 'bad key' }]) {
            expect((await betaFetch(request(path, { token, cookie }), { ...config, ...changes }, deps)).status).toBe(404);
        }
        const page = await betaFetch(request(path, { token, cookie }), config, deps);
        expect(page.status).toBe(200);
        expect(page.headers.get('Cache-Control')).toContain('no-store');
        expect(page.headers.get('Referrer-Policy')).toBe('no-referrer');
        expect(page.headers.get('Permissions-Policy')).toContain('microphone=()');
        expect(page.headers.has('Set-Cookie')).toBe(false);
        expect(await page.text()).toContain('Room music');
        expect(join).not.toHaveBeenCalled();
        expect(await (await start()).json()).toEqual({ invite: 'synthetic' });
        expect(join).toHaveBeenCalledExactlyOnceWith('https://bridge/join', { method: 'POST', body: expect.any(String) });
        expect(JSON.parse(join.mock.calls[0][1].body)).toEqual({ room: '#jam-one', sid: expect.stringMatching(/^[a-z0-9-]{16,64}$/) });
        const after = await betaFetch(request('/beta/state', { cookie }), config, deps);
        expect(await after.json()).toMatchObject({ role: 'fan' });
    });

    it('never promotes a guest or serves admin data without a matching unexpired staff session and assertion', async () => {
        const config = openConfig();
        const valid = await jwt('mod@example.test', staffAudience);
        const wrongAccount = await jwt('admin@example.test', staffAudience);
        const invalid = ['', 'forged.payload.signature', await jwt('mod@example.test'),
            await jwt('mod@example.test', staffAudience, { exp: Date.now() / 1000 - 1 }), await jwt('guest@example.test', staffAudience)];
        for (const token of invalid) {
            const response = await betaFetch(request(loginPath, { token }), config, deps);
            expect(response.status).toBe(403);
            expect(response.headers.has('Set-Cookie')).toBe(false);
        }
        const guestCookie = await enterOpenDemo(config, { token: valid });
        expect(await (await betaFetch(request(`/lobby?preview=${preview}`, { cookie: guestCookie, token: valid, upgrade: true }), config, deps)).json()).toMatchObject({
            role: 'fan', admin: false
        });
        const signedIn = cookieOf(await betaFetch(request(loginPath, { cookie: guestCookie, token: valid }), config, deps));
        expect(await betaSession(request('/beta/state', { cookie: guestCookie }), config)).toBeNull();
        const visitor = await enterOpenDemo(config);
        const revoked = { ...config, HANGOUT_MODERATOR_EMAILS: '' };
        for (const [cookie, token, currentEnv] of [[visitor, valid, config], [signedIn, '', config], [signedIn, wrongAccount, config], [signedIn, valid, revoked]]) {
            expect((await betaFetch(request(socketPath, { cookie, token, upgrade: true }), currentEnv, deps)).status).toBe(403);
            expect((await betaFetch(request(`${adminPath}/admin.js`, { cookie, token, method: 'HEAD' }), currentEnv, deps)).status).toBe(403);
        }
        for (const path of [`${adminPath}/unknown.js`, adminPath.replace('/admin', '/%61dmin') + '/admin.js', '/lobby-admin/extra', '/lobby-owner/login']) {
            expect((await betaFetch(request(path, { cookie: signedIn, token: valid }), config, deps)).status).toBe(404);
        }
        expect(config.ASSETS.fetch).not.toHaveBeenCalled();
    });
});

describe('real invitation-only beta boundary', () => {

    it('automatically expires signed demo admission at 72 hours and caps a late session', async () => {
        const config = env();
        const now = Date.now();
        const send = key => betaFetch(request('/beta/unlock', { method: 'POST', body: { key } }), config, deps);
        const ttl = 72 * 60 * 60_000;
        const active = await send(await makeDemoInvite(secret, '1', now - ttl + 60_000));
        expect(active.status).toBe(200);
        const access = await readBeta('access', cookieOf(active).split('=')[1], secret);
        expect(access.exp).toBe(now + 60_000);
        const expired = await send(await makeDemoInvite(secret, '1', now - ttl));
        expect(expired.status).toBe(410);
        expect(expired.headers.has('Set-Cookie')).toBe(false);
        expect((await send(await makeDemoInvite(secret, '2', now))).status).toBe(410);
        expect((await send(await makeDemoInvite(invite, '1', now))).status).toBe(410);
        expect((await send(await makeDemoInvite(secret, '1', now + 60_000))).status).toBe(410);
        await unlock(config);
    });

    it('protects every product page, static asset, room, TURN and socket before lookup, including HEAD', async () => {
        const config = env();
        for (const path of ['/r/45662413410ed051/lobby/', '/r/45662413410ed051/lobby/lobby.js', '/assets/favicon.svg', '/lobby', '/lobby-owner', '/lobby-admin', '/room', '/turn', '/beta/state', '/beta/bootstrap.js']) {
            expect((await betaFetch(request(path), config, deps)).status).toBe(401);
        }
        expect((await betaFetch(request('/assets/favicon.svg', { method: 'HEAD' }), config, deps)).status).toBe(401);
        expect(config.ASSETS.fetch).not.toHaveBeenCalled();
    });
    it.each(['/r/45662413410ed051/lobby', '/r/45662413410ed051/lobby/', '/r/45662413410ed051/lobby/index.html', '/r/45662413410ed051/%6cobby/%69ndex.html'])(
        'offers a same-origin invitation path for a logged-out lobby bookmark: %s', async (path) => {
            const config = env();
            const response = await betaFetch(request(path + '?next=https://attacker.example/&via=untrusted'), config, deps);
            expect(response.status).toBe(401);
            expect(response.headers.get('Content-Type')).toContain('text/html');
            expect(response.headers.get('Cache-Control')).toBe('no-store');
            expect(response.headers.get('X-Robots-Tag')).toContain('noindex');
            expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
            expect(response.headers.get('Content-Security-Policy')).toBe("default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
            expect(response.headers.get('Permissions-Policy')).toBe('camera=(), geolocation=(), microphone=()');
            expect(response.headers.has('Set-Cookie')).toBe(false);
            expect(response.headers.has('Location')).toBe(false);
            const body = await response.text();
            expect(body).toContain('<h1>Enter Hang Out</h1>');
            expect(body).toContain('<a class="button" href="/beta/">Enter invitation</a>');
            expect(body).not.toMatch(/<script|attacker\.example|via=untrusted/);
            for (const value of [invite, secret, preview]) expect(body).not.toContain(value);
            expect(config.ASSETS.fetch).not.toHaveBeenCalled();
            const head = await betaFetch(request(path, { method: 'HEAD' }), config, deps);
            expect(head.status).toBe(401);
            expect(head.headers.get('Content-Type')).toContain('text/html');
            expect(await head.text()).toBe('');
        });
    it('does not replace protected code, API, websocket or write denials with a lobby page', async () => {
        const config = env();
        for (const path of ['/r/45662413410ed051/lobby/lobby.js', '/r/45662413410ed051/lobby/lobby.css', '/beta/state', '/beta/bootstrap.js', '/lobby', '/room', '/turn', '/join/app.js']) {
            const response = await betaFetch(request(path), config, deps);
            expect(response.status).toBe(401);
            expect(response.headers.get('Content-Type')).toContain('text/plain');
            expect(await response.text()).not.toContain('Enter invitation');
        }
        for (const options of [{ upgrade: 'websocket' }, { method: 'POST' }]) {
            const response = await betaFetch(request('/r/45662413410ed051/lobby/', options), config, deps);
            expect(response.status).toBe(401);
            expect(response.headers.get('Content-Type')).toContain('text/plain');
        }
        expect(config.ASSETS.fetch).not.toHaveBeenCalled();
    });
    it('serves the actual lobby after invitation admission and keeps registry outages as failures', async () => {
        const config = env(), cookie = await unlock(config);
        const response = await betaFetch(request('/r/45662413410ed051/lobby/', { cookie }), config, deps);
        expect(response.status).toBe(200);
        expect(await response.text()).toContain('Product');
        expect(config.ASSETS.fetch).toHaveBeenCalledTimes(1);
        config.BETA_SESSIONS.get = () => ({ fetch: async () => new Response('unavailable', { status: 503 }) });
        const outage = await betaFetch(request('/r/45662413410ed051/lobby/', { cookie }), config, deps);
        expect(outage.status).toBe(503);
        expect(await outage.text()).not.toContain('Enter invitation');
        expect(config.ASSETS.fetch).toHaveBeenCalledTimes(1);
    });
    it('fails closed for missing mode, secrets and bindings', async () => {
        for (const name of ['HANGOUT_BETA_MODE', 'HANGOUT_BETA_INVITE_KEY', 'HANGOUT_HMAC_KEY', 'HANGOUT_PREVIEW_KEY', 'ASSETS', 'LOBBY', 'QUOTA', 'ROOMS', 'BETA_SESSIONS']) {
            const config = env(); delete config[name];
            expect((await betaFetch(request('/r/45662413410ed051/lobby/'), config, deps)).status).toBe(503);
        }
    });
    it('protects Web Join assets before lookup and scopes its stricter audio policy to that page', async () => {
        const config = env();
        for (const path of ['/join/', '/join/app.js', '/%6aoin/index.html']) {
            for (const method of ['GET', 'HEAD']) expect((await betaFetch(request(path, { method }), config, deps)).status).toBe(401);
        }
        expect(config.ASSETS.fetch).not.toHaveBeenCalled();
        const entrance = await betaFetch(request('/join/'), config, deps);
        expect(entrance.headers.get('Content-Type')).toContain('text/html');
        expect(entrance.headers.get('Permissions-Policy')).toContain('microphone=()');
        const protectedEntry = await entrance.text();
        expect(protectedEntry).toContain('href="/beta/" target="_blank" rel="noopener noreferrer"');
        expect(protectedEntry).toContain('Open the full Hang Out invitation link your host sent you.');
        expect(protectedEntry).not.toContain('invitation code');
        const openEntry = await betaFetch(request('/join/'), { ...config, HANGOUT_OPEN_GUEST_DEMO: '1' }, deps);
        expect(openEntry.status).toBe(401);
        expect(openEntry.headers.get('Permissions-Policy')).toContain('microphone=()');
        const guestStart = await openEntry.text();
        expect(guestStart).toContain('Open Hang Out in a new tab to connect as a guest.');
        expect(guestStart).not.toMatch(/invitation|code/i);
        expect(await (await betaFetch(request('/join/', { method: 'HEAD' }), config, deps)).text()).toBe('');
        expect((await betaFetch(request('/join/app.js'), config, deps)).headers.get('Content-Type')).toContain('text/plain');
        expect(config.ASSETS.fetch).not.toHaveBeenCalled();
        const cookie = await unlock(config);
        for (const path of ['/join/', '/join/app.js', '/%6aoin/index.html']) {
            const result = await betaFetch(request(path, { cookie }), config, deps);
            expect(result.status).toBe(200);
            expect(result.headers.get('Cache-Control')).toBe('no-store');
            expect(result.headers.get('X-Robots-Tag')).toContain('noindex');
            expect(result.headers.get('Content-Security-Policy')).toContain("default-src 'none'; script-src 'self'; style-src 'self'");
            expect(result.headers.get('Content-Security-Policy')).toContain('https://webjam-turn-credentials.jeffstory007.workers.dev');
            expect(result.headers.get('Content-Security-Policy')).not.toMatch(/youtube|unsafe-inline|wss:/);
            expect(result.headers.get('Permissions-Policy')).toBe('camera=(), geolocation=(), microphone=(self)');
            expect(await result.text()).not.toContain('/beta/bootstrap.js');
        }
        const lobby = await betaFetch(request('/r/45662413410ed051/lobby/', { cookie }), config, deps);
        expect(lobby.headers.get('Content-Security-Policy')).not.toContain('webjam-turn-credentials');
        expect(await lobby.text()).toContain('/beta/bootstrap.js');
    });
    it('keeps private preview invitations separate from protected Web Join files', async () => {
        const key = 'c'.repeat(64);
        const config = { ...env(), HANGOUT_BETA_INVITE_KEY: key };
        const files = new Set([
            ...readdirSync(new URL('../../join/', import.meta.url)),
            ...readdirSync(new URL('../web-join-chess/', import.meta.url))
        ]);
        const paths = ['/join/', ...[...files].filter(file => /\.(?:html|js|css)$/.test(file)).map(file => '/join/' + file)];
        const visit = (path, options) => {
            const incoming = request(path, options);
            return previewDirectEntry(incoming, config, new URL(incoming.url));
        };
        const invitation = '/join/' + key + '?via=rad-dad';
        for (const method of ['GET', 'HEAD']) {
            for (const path of ['/join/incomplete-link', '/join/unlisted.js', '/join/' + 'd'.repeat(64)]) {
                expect((await visit(path, { method })).status).toBe(404);
            }
            const link = await visit(invitation, { method });
            expect(link.status).toBe(200);
            expect(link.headers.has('Set-Cookie')).toBe(false);
            for (const path of paths) expect((await visit(path, { method })).status, path).toBe(401);
        }
        expect(config.ASSETS.fetch).not.toHaveBeenCalled();
        expect((await visit(invitation, { method: 'POST', from: 'https://unrelated.example' })).status).toBe(403);
        const admission = await visit(invitation, { method: 'POST' });
        expect(admission.status).toBe(200);
        expect(await admission.json()).toMatchObject({ next: '/r/45662413410ed051/lobby/?via=rad-dad' });
        const cookie = cookieOf(admission);
        expect(cookie).toContain(BETA_COOKIE);
        expect((await visit('/join/unlisted.js', { cookie })).status).toBe(404);
        expect((await visit('/join/prejoin.js', { cookie, method: 'POST' })).status).toBe(404);
        for (const path of paths) {
            for (const method of ['GET', 'HEAD']) {
                const response = await visit(path, { method, cookie });
                expect(response.status, path).toBe(200);
                expect(response.headers.get('Cache-Control')).toBe('no-store');
                expect(response.headers.get('Permissions-Policy')).toContain('microphone=(self)');
            }
        }
    });
    it('does not accept an operator code, role selection, forged identity or a pilot cookie', async () => {
        const config = env();
        expect((await betaFetch(request('/beta/unlock', { method: 'POST', body: { key: 'wrong', role: 'owner' } }), config, deps)).status).toBe(403);
        expect((await betaFetch(request('/beta/state', { cookie: '__Host-pilot=pretend; __Host-pilot-identity=pretend' }), config, deps)).status).toBe(401);
        const auth = await unlock(config);
        expect((await betaFetch(request('/beta/identity', { method: 'POST', body: { role: 'owner', email: 'admin@example.test' }, cookie: auth }), config, deps)).status).toBe(404);
        expect(await (await betaFetch(request('/beta/state', { cookie: auth }), config, deps)).json()).toMatchObject({ kind: 'guest', role: 'fan' });
        const page = await betaFetch(request('/beta/'), config, deps);
        expect(await page.text()).not.toContain('Your test controls');
    });
    it('requires exact-origin JSON mutations and bounded valid object bodies', async () => {
        const config = env();
        expect((await betaFetch(request('/beta/unlock', { method: 'POST', body: { key: invite }, from: 'https://outsider.example' }), config, deps)).status).toBe(403);
        expect((await betaFetch(request('/beta/unlock', { method: 'POST', body: null }), config, deps)).status).toBe(400);
        expect((await betaFetch(request('/beta/unlock', { method: 'POST', body: [] }), config, deps)).status).toBe(400);
        let cancelled = false;
        const body = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(3000)); }, cancel() { cancelled = true; } });
        const streamed = new Request(origin + '/beta/unlock', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body, duplex: 'half' });
        expect((await betaFetch(streamed, config, deps)).status).toBe(400); expect(cancelled).toBe(true);
    });
    it('uses secure host-only cookies compatible with the Access callback and expires/invalidate versions', async () => {
        const config = env();
        const response = await betaFetch(request('/beta/unlock', { method: 'POST', body: { key: invite } }), config, deps);
        expect(response.headers.get('Set-Cookie')).toContain(`${BETA_COOKIE}=`);
        expect(response.headers.get('Set-Cookie')).toContain('Path=/; HttpOnly; Secure; SameSite=Lax');
        expect(Number(/Max-Age=(\d+)/.exec(response.headers.get('Set-Cookie'))[1])).toBeGreaterThanOrEqual(28790);
        const cookie = cookieOf(response);
        expect(await betaSession(request('/beta/state', { cookie }), config)).toBeTruthy();
        expect(await betaSession(request('/beta/state', { cookie }), { ...config, HANGOUT_BETA_INVITE_VERSION: '2' })).toBeNull();
        expect(await betaSession(request('/beta/state', { cookie }), config, Date.now() + BETA_TTL + 1)).toBeNull();
    });
    it('keeps guest socket admission unprivileged even with owner JWT, forged headers and role parameters', async () => {
        const config = env(), cookie = await unlock(config);
        const r = request(`/lobby?preview=${preview}&role=owner&admin=1`, { cookie, upgrade: true, token: await jwt('admin@example.test', staffAudience) });
        r.headers.set('X-Hangout-Identity', JSON.stringify({ role: 'owner', admin: true }));
        const who = await (await betaFetch(r, config, deps)).json();
        expect(who).toMatchObject({ role: 'fan', admin: false, email: '', account: '', betaInviteVersion: '1' });
        expect(who.betaSid).toMatch(/^[a-z0-9-]+$/); expect(who.expiresAt).toBeGreaterThan(Date.now());
    });
    it('rejects cross-origin sockets, quota failures and the emergency pause', async () => {
        const config = env(), cookie = await unlock(config);
        const socket = (path = '/lobby', from = origin) => request(`${path}?preview=${preview}`, { cookie, upgrade: true, from });
        expect((await betaFetch(socket('/lobby', 'https://outsider.example'), config, deps)).status).toBe(403);
        const unavailable = { ...config, QUOTA: { idFromName: (n) => n, get: () => ({ fetch: async () => { throw Error('offline'); } }) } };
        expect((await betaFetch(socket(), unavailable, deps)).status).toBe(503);
        for (const path of ['/lobby', '/room', '/turn']) expect((await betaFetch(socket(path), { ...config, HANGOUT_OPEN: '0' }, deps)).status).toBe(503);
        const staff = request(`/lobby-admin?preview=${preview}`, { cookie, upgrade: true, token: await jwt('mod@example.test', staffAudience) });
        expect((await betaFetch(staff, { ...config, HANGOUT_OPEN: '0' }, deps)).status).toBe(200);
    });
});

describe('real email and staff authorization', () => {
    it('requires different configured owner and staff audiences', async () => {
        const config = env(), cookie = await unlock(config);
        expect(betaAccessConfigured(config)).toBe(true);
        for (const changed of [{ HANGOUT_OWNER_ACCESS_AUD: staffAudience }, { HANGOUT_OWNER_ACCESS_AUD: '' }, { HANGOUT_ACCESS_AUD: '' }, { HANGOUT_ACCESS_TEAM: '' }]) {
            const incomplete = { ...config, ...changed };
            expect(betaAccessConfigured(incomplete)).toBe(false);
            expect((await betaFetch(request('/lobby-owner/login', { cookie }), incomplete, deps)).status).toBe(503);
        }
    });
    it('verifies real email, recovers the same account on a new guest device, and does not grant staff powers', async () => {
        const config = env(), cookie = await unlock(config), token = await jwt('Visitor@Example.Test');
        const login = await betaFetch(request('/lobby-owner/login', { cookie, token }), config, deps);
        expect(login.status).toBe(303); expect(login.headers.get('Location')).toContain('/lobby/?owner=1');
        const signedIn = cookieOf(login);
        expect((await betaSession(request('/beta/state', { cookie: signedIn }), config)).identity).toMatchObject({ kind: 'owner', role: 'fan', email: 'visitor@example.test' });
        const owners = [];
        for (const auth of [signedIn, await unlock(config)]) {
            const result = await betaFetch(request(`/lobby-owner?preview=${preview}`, { cookie: auth, token, upgrade: true }), config, deps);
            owners.push(await result.json());
        }
        expect(owners[0].account).toBe(await accountId('visitor@example.test', secret)); expect(owners[1].account).toBe(owners[0].account);
        expect(owners[0]).toMatchObject({ role: 'fan', admin: false }); expect(owners[0].dev).not.toBe(owners[1].dev);
        expect((await betaFetch(request(`/lobby-admin?preview=${preview}`, { cookie: signedIn, token, upgrade: true }), config, deps)).status).toBe(403);
    });
    it('rejects missing, forged, expired and wrong-audience JWTs without setting an identity cookie', async () => {
        const config = env(), cookie = await unlock(config);
        for (const token of ['', 'forged.header.signature', await jwt('visitor@example.test', staffAudience), await jwt('visitor@example.test', ownerAudience, { exp: Date.now() / 1000 - 1 })]) {
            const result = await betaFetch(request('/lobby-owner/login', { cookie, token }), config, deps);
            expect(result.status).toBe(403); expect(result.headers.has('Set-Cookie')).toBe(false);
        }
        const valid = await jwt('visitor@example.test');
        expect((await betaFetch(request('/lobby-owner/login', { cookie, token: valid }), config, { fetchJwks: async () => { throw Error('provider offline'); } })).status).toBe(403);
    });
    it('allows only allowlisted staff and keeps moderator permissions distinct from site administrator', async () => {
        const config = env();
        for (const [email, role] of [['mod@example.test', 'moderator'], ['admin@example.test', 'owner']]) {
            const cookie = await unlock(config);
            const token = await jwt(email, staffAudience);
            const login = await betaFetch(request('/lobby-admin/login', { cookie, token }), config, deps);
            expect(login.status).toBe(303);
            const both = cookieOf(login);
            expect((await betaSession(request('/beta/state', { cookie: both }), config)).identity).toMatchObject({ kind: 'staff', role });
            const socket = await betaFetch(request(`/lobby-admin?preview=${preview}`, { cookie: both, token, upgrade: true }), config, deps);
            expect(await socket.json()).toMatchObject({ role, email, admin: true });
            const noStaff = { ...config, HANGOUT_OWNER_EMAIL: '', HANGOUT_MODERATOR_EMAILS: '' };
            expect((await betaSession(request('/beta/state', { cookie: both }), noStaff)).identity).toBeNull();
        }
        expect((await betaFetch(request('/lobby-admin/login', { cookie: await unlock(config), token: await jwt('unknown@example.test', staffAudience) }), config, deps)).status).toBe(403);
    });
    it('continues an accepted staff callback into the panel without putting credentials in its URL', async () => {
        const config = env(), cookie = await unlock(config);
        const login = await betaFetch(request('/lobby-admin/login', { cookie, token: await jwt('admin@example.test', staffAudience) }), config, deps);
        expect(login.status).toBe(303);
        expect(login.headers.get('Location')).toBe('/r/45662413410ed051/admin/?signed-in=1');
        expect(login.headers.get('Cache-Control')).toBe('no-store');
        const signedIn = cookieOf(login);
        expect((await betaFetch(request('/r/45662413410ed051/admin/?signed-in=1', { cookie: signedIn }), config, deps)).status).toBe(200);
        // The hint grants neither the protected page nor the staff socket.
        expect((await betaFetch(request('/r/45662413410ed051/admin/?signed-in=1', { cookie: await unlock(config) }), config, deps)).status).toBe(403);
        expect((await betaFetch(request(`/lobby-admin?preview=${preview}&signed-in=1`, { cookie: signedIn, upgrade: true }), config, deps)).status).toBe(403);
    });
    it('binds identity cookies to their invitation session and rejects wrong-purpose and pilot signatures', async () => {
        const config = env(), cookie = await unlock(config), other = await unlock(config);
        const login = await betaFetch(request('/lobby-admin/login', { cookie, token: await jwt('admin@example.test', staffAudience) }), config, deps);
        const identity = login.headers.getSetCookie().find((value) => value.startsWith(`${BETA_IDENTITY_COOKIE}=`)).split(';')[0];
        expect((await betaSession(request('/beta/state', { cookie: `${other}; ${identity}` }), config)).identity).toBeNull();
        const claims = { v: 1, sid: 'test-session-1234567890', exp: Date.now() + 60000, scope: 'guest', version: '1' };
        const token = await signBeta('identity', claims, secret);
        expect(await readBeta('access', token, secret)).toBeNull();
        expect(await betaSession(request('/beta/state', { cookie: `${BETA_COOKIE}=${token}` }), config)).toBeNull();
        expect((await betaFetch(request('/r/45662413410ed051/admin/', { cookie: `${other}; ${identity}` }), config, deps)).status).toBe(403);
        expect((await betaFetch(request('/r/45662413410ed051/%61dmin/admin.js', { cookie: other }), config, deps)).status).toBe(403);
    });
    it('re-verifies staff JWT even with an authentic identity cookie', async () => {
        const config = env(), cookie = await unlock(config), token = await jwt('mod@example.test', staffAudience);
        const login = await betaFetch(request('/lobby-admin/login', { cookie, token }), config, deps);
        const both = cookieOf(login);
        expect((await betaFetch(request(`/lobby-admin?preview=${preview}`, { cookie: both, upgrade: true }), config, deps)).status).toBe(403);
        expect((await betaFetch(request('/r/45662413410ed051/admin/', { cookie: both }), config, deps)).status).toBe(200);
    });
    it('disconnects live sockets before logout and refuses to claim success when persistence is unavailable', async () => {
        const config = env(), cookie = await unlock(config), fetch = vi.fn(async () => new Response('closed'));
        config.LOBBY.get = () => ({ fetch });
        const result = await betaFetch(request('/beta/logout', { cookie, method: 'POST', body: {} }), config, deps);
        expect(result.status).toBe(200); expect(result.headers.get('Set-Cookie')).toContain('Max-Age=0');
        expect(fetch).toHaveBeenCalledOnce(); expect(fetch.mock.calls[0][0].url).toBe('https://session/__beta/disconnect');
        config.LOBBY.get = () => ({ fetch: async () => new Response('unavailable', { status: 503 }) });
        const failed = await betaFetch(request('/beta/logout', { cookie, method: 'POST', body: {} }), config, deps);
        expect(failed.status).toBe(503); expect(failed.headers.has('Set-Cookie')).toBe(false);
    });
});

describe('beta product bootstrapping', () => {
    it('sets only guest admission UI state, rewrites relay/TURN/Turnstile and suppresses indexing', async () => {
        const config = env(), cookie = await unlock(config);
        const boot = await betaFetch(request('/beta/bootstrap.js', { cookie }), config, deps);
        expect(boot.status).toBe(200);
        const browser = {}, remembered = new Map([['hangout-owner', '1']]);
        const writeHint = vi.fn((key, value) => {
            // Current authenticated hints and the display registry must already
            // be available before any optional browser storage is touched.
            expect(browser.HangoutBootstrap?.preview).toBe(preview);
            expect(browser.HangoutBootstrap?.owner).toBe(false);
            expect(Array.isArray(browser.HangoutEntrySites)).toBe(true);
            remembered.set(key, String(value));
        });
        runInNewContext(await boot.text(), { window: browser, sessionStorage: { setItem: writeHint } }, { timeout: 250 });
        expect(Object.keys(browser.HangoutBootstrap).sort()).toEqual(['owner', 'preview']);
        expect(browser.HangoutBootstrap.preview).toBe(preview);
        expect(browser.HangoutBootstrap.owner).toBe(false);
        expect(Array.from(browser.HangoutEntrySites, site => site.id)).toEqual(expect.arrayContaining(['stalemate', 'rad-dad']));
        expect(writeHint).toHaveBeenCalledTimes(2);
        expect(remembered.get('hangout-preview')).toBe(preview);
        expect(remembered.get('hangout-owner')).toBe('0');
        const page = await betaFetch(request('/r/45662413410ed051/lobby/', { cookie }), { ...config, HANGOUT_TURN_ENABLED: '1', HANGOUT_TURNSTILE_SITEKEY: 'public-site-key' }, deps);
        const html = await page.text();
        expect(html).toContain('wss://beta.example'); expect(html).toContain('https://beta.example/turn'); expect(html).toContain('public-site-key'); expect(html).toContain('/beta/bootstrap.js');
        expect(page.headers.get('Cache-Control')).toBe('no-store'); expect(page.headers.get('X-Robots-Tag')).toContain('noindex');
    });
    it('checks a configured Turnstile proof and its hostname before guest admission', async () => {
        const config = { ...env(), HANGOUT_TURNSTILE_SITEKEY: 'public-site-key', HANGOUT_TURNSTILE_SECRET: 'turnstile-secret' }, cookie = await unlock(config);
        const req = request(`/lobby?preview=${preview}&ts=proof`, { cookie, upgrade: true });
        expect((await betaFetch(req, config, { ...deps, fetch: async () => Response.json({ success: true, hostname: 'outsider.example' }) })).status).toBe(403);
        expect((await betaFetch(req, config, { ...deps, fetch: async () => Response.json({ success: true, hostname: 'beta.example' }) })).status).toBe(200);
        expect((await betaFetch(request(`/lobby?preview=${preview}`, { cookie, upgrade: true }), config, deps)).status).toBe(403);
    });
    it('makes privacy read-only and public while rendering only a validated moderation address', async () => {
        const config = env(), cookie = await unlock(config);
        config.ASSETS.fetch = async () => new Response('<head></head><body><b data-contact>[CONTACT EMAIL]</b></body>', { headers: { 'Content-Type': 'text/html' } });
        expect((await betaFetch(request('/beta/privacy'), config, deps)).status).toBe(303);
        const redirect = await betaFetch(request('/beta/privacy', { cookie }), config, deps);
        expect(redirect.status).toBe(303); expect(redirect.headers.get('Location')).toContain('/terms/');
        const page = await betaFetch(request('/r/45662413410ed051/terms/', { cookie }), { ...config, HANGOUT_MODERATION_CONTACT: 'moderation@example.test', HANGOUT_OWNER_EMAIL: 'staff-only@example.test' }, deps);
        const publicHtml = await page.text();
        expect(publicHtml).toContain('href="mailto:moderation@example.test"');
        expect(publicHtml).not.toContain('/beta/bootstrap.js');
        expect(publicHtml).not.toContain('staff-only@example.test');
        expect(page.headers.get('Set-Cookie')).toBeNull();
        const invalid = await betaFetch(request('/r/45662413410ed051/terms/', { cookie }), { ...config, HANGOUT_MODERATION_CONTACT: 'bad" onclick="alert(1)' }, deps);
        const html = await invalid.text(); expect(html).toContain('Moderation contact is not configured.'); expect(html).not.toContain('onclick=');
    });
    it('ships a separate guarded beta configuration with no provider secrets or synthetic identity controls', () => {
        const config = readFileSync(new URL('../wrangler.beta.toml', import.meta.url), 'utf8');
        expect(config).toContain('name = "stalemate-hangout-beta"'); expect(config).toContain('main = "src/beta-entry.mjs"');
        expect(config).toContain('run_worker_first = true'); expect(config).toContain('HANGOUT_BETA_MODE = "protected"');
        expect(config).toContain('HANGOUT_TURN_ENABLED = "0"'); expect(config).toContain('HANGOUT_AI_MODERATION = "off"');
        expect(config).toMatch(/^HANGOUT_MODERATION_CONTACT = "rad[.]dad[.]band@gmail[.]com"$/m);
        expect(config).toMatch(/^HANGOUT_MODERATOR_EMAILS = "rad[.]dad[.]band@gmail[.]com"$/m);
        expect(config).not.toMatch(/^PILOT_MODE\s*=/m);
        expect(config).not.toMatch(/^\s*(PILOT_OPERATOR_KEY|HANGOUT_BETA_INVITE_KEY|HANGOUT_HMAC_KEY|HANGOUT_PREVIEW_KEY|OPENAI_API_KEY)\s*=/m);
    });
});

// Apply actual gateway response cookies in a fixed-origin host-cookie jar.
// RSA verification and the BetaSessions registry are real application code;
// the existing binding/storage adapters are fixtures, not a browser or SQLite.
describe('verified beta logout removes browser identity data', () => {
    const identities = [
        { path: '/lobby-owner/login', email: 'visitor@example.test', audience: ownerAudience, kind: 'owner', role: 'fan' },
        { path: '/lobby-admin/login', email: 'mod@example.test', audience: staffAudience, kind: 'staff', role: 'moderator' }
    ];
    function hostCookieJar() {
        const values = new Map();
        return {
            apply(response) {
                for (const header of response.headers.getSetCookie()) {
                    const [cookie, ...attributes] = header.split(';');
                    const equals = cookie.indexOf('='), name = cookie.slice(0, equals);
                    if (attributes.some(attribute => /^Max-Age=0$/i.test(attribute.trim()))) values.delete(name);
                    else values.set(name, cookie.slice(equals + 1));
                }
            },
            header: () => [...values].map(([name, value]) => `${name}=${value}`).join('; '),
            names: () => [...values.keys()].sort()
        };
    }
    async function signIn(config, identity) {
        const jar = hostCookieJar();
        const invited = await betaFetch(request('/beta/unlock', { method: 'POST', body: { key: invite } }), config, deps);
        expect(invited.status).toBe(200); jar.apply(invited);
        const login = await betaFetch(request(identity.path, { cookie: jar.header(), token: await jwt(identity.email, identity.audience) }), config, deps);
        expect(login.status).toBe(303); jar.apply(login);
        expect(jar.names()).toEqual([BETA_COOKIE, BETA_IDENTITY_COOKIE].sort());
        expect((await betaSession(request('/beta/state', { cookie: jar.header() }), config)).identity)
            .toMatchObject({ kind: identity.kind, role: identity.role, email: identity.email });
        return jar;
    }
    function expectBothCookieDeletions(response) {
        const cookies = response.headers.getSetCookie();
        expect(cookies).toHaveLength(2);
        expect(cookies.map(cookie => cookie.slice(0, cookie.indexOf('='))).sort()).toEqual([BETA_COOKIE, BETA_IDENTITY_COOKIE].sort());
        for (const cookie of cookies) {
            expect(cookie.split(';')[0]).toMatch(/^[^=]+=$/);
            const attributes = cookie.split(';').slice(1).map(value => value.trim().toLowerCase());
            expect(attributes).toEqual(expect.arrayContaining(['path=/', 'httponly', 'secure', 'samesite=lax', 'max-age=0']));
            expect(attributes.some(attribute => attribute.startsWith('domain='))).toBe(false);
        }
    }
    it.each(identities)('clears both cookies for $kind logout and keeps a new invitation unprivileged', async identity => {
        const config = env(), jar = await signIn(config, identity), signedIn = jar.header();
        const oldIdentity = signedIn.split('; ').find(cookie => cookie.startsWith(`${BETA_IDENTITY_COOKIE}=`));
        const result = await betaFetch(request('/beta/logout', { cookie: signedIn, method: 'POST', body: {} }), config, deps);
        expect(result.status).toBe(200); expectBothCookieDeletions(result); jar.apply(result);
        expect(jar.names()).toEqual([]);
        expect((await betaFetch(request('/beta/state', { cookie: jar.header() }), config, deps)).status).toBe(401);
        expect((await betaFetch(request('/beta/state', { cookie: signedIn }), config, deps)).status).toBe(401);

        const fresh = await betaFetch(request('/beta/unlock', { cookie: jar.header(), method: 'POST', body: { key: invite } }), config, deps);
        expect(fresh.status).toBe(200); jar.apply(fresh); expect(jar.names()).toEqual([BETA_COOKIE]);
        const replay = `${jar.header()}; ${oldIdentity}`;
        expect((await betaSession(request('/beta/state', { cookie: replay }), config)).identity).toBeNull();
        expect(await (await betaFetch(request('/beta/state', { cookie: replay }), config, deps)).json()).toMatchObject({ kind: 'guest', role: 'fan' });
        expect((await betaFetch(request('/r/45662413410ed051/admin/', { cookie: replay }), config, deps)).status).toBe(403);
    });
    it.each(identities)('preserves $kind cookies for closure retry and clears them only after it succeeds', async identity => {
        const config = env(), jar = await signIn(config, identity), signedIn = jar.header();
        config.LOBBY.get = () => ({ fetch: async () => new Response('unavailable', { status: 503 }) });
        const failed = await betaFetch(request('/beta/logout', { cookie: signedIn, method: 'POST', body: {} }), config, deps);
        expect(failed.status).toBe(503); expect(failed.headers.getSetCookie()).toEqual([]); jar.apply(failed);
        expect(jar.header()).toBe(signedIn); expect(jar.names()).toEqual([BETA_COOKIE, BETA_IDENTITY_COOKIE].sort());
        // Revocation was recorded even though closure still needs a retry.
        expect((await betaFetch(request('/beta/state', { cookie: jar.header() }), config, deps)).status).toBe(401);

        config.LOBBY.get = () => ({ fetch: async () => new Response('closed') });
        const retried = await betaFetch(request('/beta/logout', { cookie: jar.header(), method: 'POST', body: {} }), config, deps);
        expect(retried.status).toBe(200); expectBothCookieDeletions(retried); jar.apply(retried);
        expect(jar.names()).toEqual([]);
    });
});

it('limits camera grants to active Jam members and drops a late grant after a room change', async () => {
    const config = { ...env(), HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_OPEN: '1', HANGOUT_TURN_ENABLED: '1',
        HANGOUT_REHEARSAL_PUBLIC_KEY: 'B'.repeat(42) + 'A' };
    const device = 'd'.repeat(22);
    const body = { preview, device: await signDevice(device, secret), room: '#jam-fixture' };
    const entered = await betaFetch(request('/beta/demo/enter', { method: 'POST', body: {} }), config, deps);
    expect(entered.status).toBe(200);
    const cookie = cookieOf(entered);
    const path = '/jam-camera-turn';
    const call = (opts = {}, url = path) => betaFetch(request(url, { method: 'POST', body, cookie, ...opts }), config, deps);
    let scope = '1'.repeat(64);
    const member = vi.fn(async (_url, options) => {
        expect(options.headers['X-Jam-Camera-Device']).toBe(device);
        expect(JSON.parse(options.body).room).toBe(body.room);
        return Response.json({ scope });
    });
    const expectedGrant = { iceServers: [{ urls: 'turn:fixture.invalid' }], ttl: 600, expiresAt: Date.now() + 600000 };
    const grant = vi.fn(async () => Response.json({ ...expectedGrant, diagnostics: 'internal' }));
    config.LOBBY.get = () => ({ fetch: member });
    config.TURN_BUDGET = { idFromName: id => id, get: () => ({ fetch: grant }) };
    expect((await call()).status).toBe(404);
    config.HANGOUT_JAM_CAMERA_TURN = '1';
    expect((await call({}, '/turn')).status).toBe(404);
    expect((await call({ cookie: '' })).status).toBe(401);
    expect((await call({ from: 'https://outside.example' })).status).toBe(403);
    expect((await call({ body: { ...body, room: '#lobby' } })).status).toBe(403);
    expect((await call({ body: { ...body, device: 'invalid' } })).status).toBe(403);
    expect((await call({ body: { ...body, preview: 'invalid' } })).status).toBe(403);
    expect(member).not.toHaveBeenCalled();
    member.mockResolvedValueOnce(new Response(null, { status: 403 }));
    expect((await call()).status).toBe(403);
    expect(grant).not.toHaveBeenCalled();
    const allowed = await call();
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('Cache-Control')).toBe('no-store');
    expect(await allowed.json()).toEqual(expectedGrant);
    expect(grant.mock.calls[0][0]).toBe('https://turn/issue-jam-camera');
    expect(JSON.parse(grant.mock.calls[0][1].body)).toEqual({ room: scope, device });
    grant.mockResolvedValueOnce(Response.json({ reason: 'rate limited' }, { status: 429 }));
    const busy = await call();
    expect(busy.status).toBe(429);
    expect(busy.headers.get('Retry-After')).toBe('600');
    grant.mockResolvedValueOnce(Response.json({ diagnostics: 'internal' }));
    const invalid = await call();
    expect(invalid.status).toBe(503);
    expect(await invalid.json()).toEqual({});
    grant.mockImplementationOnce(async () => {
        scope = '2'.repeat(64);
        return Response.json({ ttl: 600 });
    });
    const late = await call();
    expect(late.status).toBe(403);
    expect(await late.json()).toEqual({});
});
