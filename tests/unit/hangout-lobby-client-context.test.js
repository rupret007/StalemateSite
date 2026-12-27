// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { checkText } from '../../hangout-worker/src/filter.mjs';
import { createHangoutClientTestModules } from './hangout-lobby-client-stub.mjs';

const html = readFileSync(new URL('../../r/45662413410ed051/lobby/index.html', import.meta.url), 'utf8');
const client = readFileSync(new URL('../../r/45662413410ed051/lobby/lobby.js', import.meta.url), 'utf8');
const discovery = readFileSync(new URL('../../r/45662413410ed051/lobby/discovery-core.js', import.meta.url), 'utf8');
const windows = [];
afterEach(() => { for (const dom of windows.splice(0)) dom.window.close(); });

async function visitor(via = 'stalemate', features = { entrySources: 1 }, options = {}) {
    const query = options.cleanUrl ? '' : `?preview=local-preview-key-0001&relay=ws%3A%2F%2F127.0.0.1%3A4320%2Frelay&via=${encodeURIComponent(via)}${options.gameNight ? '&game-night=1' : ''}`;
    const dom = new JSDOM(options.html ?? html, { url: `http://127.0.0.1:4320/r/45662413410ed051/lobby/${query}${options.hash || ''}`, runScripts: 'outside-only' });
    windows.push(dom);
    const { window } = dom, timers = new Map(), sockets = []; let timerId = 0, elapsed = 0;
    if (options.historyState) window.history.replaceState(options.historyState, '');
    if (options.cleanUrl) window.sessionStorage.setItem('hangout-relay', 'ws://127.0.0.1:4320/relay');
    Object.defineProperty(window.performance, 'now', { value: () => elapsed });
    window.setTimeout = (fn, delay) => { timers.set(++timerId, { fn, delay }); return timerId; };
    window.clearTimeout = (id) => timers.delete(id);
    if (options.beta) {
        const bootstrap = window.document.createElement('script');
        bootstrap.src = '/beta/bootstrap.js'; window.document.head.append(bootstrap);
        window.HangoutBootstrap = { preview: 'local-preview-key-0001', owner: options.owner === true, openDemo: options.openDemo === true };
    }
    window.fetch = options.fetch || vi.fn();
    const paint = () => { for (const [id, task] of [...timers]) if (task.delay === 16) { timers.delete(id); task.fn(); } };
    const flush = (delay) => { for (const [id, task] of [...timers]) if (task.delay === delay) { timers.delete(id); task.fn(); } };
    window.WebSocket = class {
        readyState = 0; sent = [];
        constructor(url) { this.url = url; sockets.push(this); }
        send(text) { this.sent.push(JSON.parse(text)); }
        open() { this.readyState = 1; this.onopen?.(); }
        receive(frame) { this.onmessage?.({ data: JSON.stringify(frame) }); }
        close(code = 1000) { this.readyState = 3; return this.onclose?.({ code }); }
    };
    window.HangoutClientTestModules = createHangoutClientTestModules(window);
    window.eval(discovery);
    // Execute the actual browser client, replacing only module loading, which
    // jsdom cannot perform. Real Chromium journeys cover native ESM loading.
    const imports = [...client.matchAll(/^import \{([^}]+)\} from '[^']+';/gm)].map((match) => match[1]).join(',');
    window.eval(`const entrance = window.HangoutClientTestModules; const {${imports}} = entrance;\n${client.replace(/^import .*$/gm, '')}`);
    window.document.querySelector('[data-nick]').value = 'Viewer';
    window.document.querySelector('[data-enter]').click();
    await vi.waitFor(() => expect(sockets.length).toBe(1));
    const ws = sockets[0];
    if (options.open !== false) {
        ws.open();
        ws.receive({ t: 'hello', role: 'fan', lock: 'off', budget: 'ok', features });
    }
    const welcome = (socket = ws, seq = 1) => socket.receive({ t: 'welcome', nick: 'Viewer', role: 'fan', band: false, verified: false, capabilities: {}, transportSeq: seq });
    const join = (name = '#stalemate') => ws.receive({ t: 'join', ch: { name, kind: name === '#stalemate' ? 'lobby' : 'chat', title: 'Shared chat', topic: '', count: 1, modes: {}, names: [{ nick: 'Viewer', prefix: '', entrySource: via }] } });
    return { dom, window, ws, sockets, welcome, join, timers, paint, flush, advance: (ms) => { elapsed += ms; } };
}

describe('Jam camera capability changes', () => {
    const room = {
        name: '#jam-mixed-version', kind: 'jam', keepRef: 'b'.repeat(32), title: 'Jam', count: 1,
        modes: { C: true, l: 8 }, names: [{ nick: 'Viewer', prefix: '@' }], jam: { cameras: true }
    };

    it('opens Jam safely with older lobby markup that has no camera slot', async () => {
        const oldHtml = html.replace('<div data-jam-cameras></div>', '');
        expect(oldHtml).not.toContain('data-jam-cameras');
        const { window, ws, welcome, join } = await visitor('stalemate', {}, { html: oldHtml });
        welcome(); join();
        ws.receive({ t: 'join', ch: room });
        expect(window.document.querySelector('[data-chat-context]').textContent).toBe(room.name);
        expect(window.document.querySelector('[data-jam]').hidden).toBe(false);
        expect(window.document.querySelector('[data-cam]').hidden).toBe(true);
    });

    it('stops an active Jam camera when the worker no longer advertises it and requires new consent when it returns', async () => {
        const { window, ws, welcome, join } = await visitor();
        window.RTCPeerConnection = vi.fn();
        Object.defineProperty(window.navigator, 'mediaDevices', { value: { getUserMedia: vi.fn() } });
        const renderer = { onJoin: vi.fn(), onCam: vi.fn(), onLeave: vi.fn(), onChan: vi.fn(), hasCameraIntent: vi.fn(() => false) };
        window.LobbyRoom = { attach: () => renderer };
        welcome(); join();
        ws.receive({ t: 'join', ch: room });
        ws.receive({ t: 'cam', ch: room.name, on: true });
        const control = window.document.querySelector('[data-cam]');
        expect(control.textContent).toBe('Turn off camera');
        expect(renderer.onCam).toHaveBeenLastCalledWith(room.name, true);
        renderer.onLeave.mockClear();

        ws.receive({ t: 'chan', ch: { ...room, jam: {} } });
        expect(control.hidden).toBe(true);
        expect(renderer.onCam).toHaveBeenLastCalledWith(room.name, false);
        expect(renderer.onLeave).toHaveBeenCalledOnce();
        expect(ws.sent).toContainEqual({ t: 'cam', ch: room.name, on: false });
        ws.receive({ t: 'cam', ch: room.name, on: true });
        expect(renderer.onCam).toHaveBeenLastCalledWith(room.name, false);

        ws.receive({ t: 'cam', ch: room.name, on: false });
        ws.receive({ t: 'chan', ch: room });
        expect(renderer.onJoin).toHaveBeenCalledTimes(2);
        expect(control.hidden).toBe(false);
        expect(control.textContent).toBe('Turn on camera');
        expect(renderer.onCam).toHaveBeenLastCalledWith(room.name, false);
    });
});

describe('open-demo room links', () => {
    const room = '#band-rehearsal';
    const ref = 'a'.repeat(32);
    const hash = '#' + new URLSearchParams({ room, ref });
    const features = { openRooms: 1, openRoomInviteResult: 1 };
    const joinCommand = { t: 'cmd', name: 'join', args: [room], ch: '#stalemate', roomInstance: ref, roomInvite: true };
    const linkRequest = socket => socket.sent.find(frame => frame.roomInvite)?.roomLinkRetry;

    it('retries the original room on a fresh socket if the join was interrupted', async () => {
        const { window, ws, welcome, join, sockets, timers, flush } = await visitor('rad-dad', features, { beta: true, openDemo: true, hash });
        welcome(); join();
        expect(window.location.hash).toBe(hash);
        const firstAttempt = linkRequest(ws);
        expect(firstAttempt).toMatch(/^[a-f0-9]{32}$/);
        expect(ws.sent).toContainEqual({ ...joinCommand, roomLinkRetry: firstAttempt });
        await ws.close(1006);
        const reconnect = [...timers.values()].find(task => task.delay >= 750 && task.delay <= 1000);
        expect(reconnect).toBeDefined();
        flush(reconnect.delay);
        await vi.waitFor(() => expect(sockets).toHaveLength(2));
        const replacement = sockets[1];
        replacement.open();
        replacement.receive({ t: 'hello', role: 'fan', lock: 'off', budget: 'ok', features });
        welcome(replacement);
        const secondAttempt = linkRequest(replacement);
        expect(secondAttempt).toMatch(/^[a-f0-9]{32}$/);
        expect(secondAttempt).not.toBe(firstAttempt);
        expect(replacement.sent).toContainEqual({ ...joinCommand, roomLinkRetry: secondAttempt });
        replacement.receive({ t: 'join', roomLinkRetry: secondAttempt, ch: { name: room, kind: 'chat', keepRef: ref, count: 1, modes: {}, names: [] } });
        expect(window.location.hash).toBe('');
        expect(window.document.querySelector('[data-chat-context]').textContent).toBe(room);
        expect(window.history.state.openDemoEntry.source).toBe('rad-dad');
    });

    it('consumes a rejected exact link without mistaking unrelated replies for its result', async () => {
        const { window, ws, welcome, join } = await visitor('stalemate', features, { beta: true, openDemo: true, hash });
        welcome(); join();
        const result = { t: 'room-invite-result', room, ref, roomLinkRetry: linkRequest(ws), accepted: false };
        ws.receive({ ...result, ref: 'b'.repeat(32) });
        ws.receive({ ...result, room: '#different' });
        ws.receive({ ...result, roomLinkRetry: 'b'.repeat(32) });
        ws.receive({ ...result, accepted: 'false' });
        expect(window.location.hash).toBe(hash);
        ws.receive(result);
        expect(window.location.hash).toBe('');
        expect(window.document.querySelector('[data-chat-context]').textContent).toBe('#lobby');
    });

    it('accepts an untagged initial link result from an older open-room relay', async () => {
        const { window, ws, welcome, join } = await visitor('stalemate', features, { beta: true, openDemo: true, hash });
        welcome(); join();
        expect(linkRequest(ws)).toMatch(/^[a-f0-9]{32}$/);
        ws.receive({ t: 'room-invite-result', room, ref, accepted: false });
        expect(window.location.hash).toBe('');
        expect(window.document.querySelector('[data-chat-context]').textContent).toBe('#lobby');
    });

    it('continues sending exact room links to older open-demo servers', async () => {
        const { window, ws, welcome } = await visitor('stalemate', { openRooms: 1 }, { beta: true, openDemo: true, hash });
        welcome();
        expect(ws.sent).toContainEqual({ t: 'cmd', name: 'join', args: [room], ch: '#stalemate', roomInstance: ref });
        expect(window.location.hash).toBe('');
    });

    it('offers the code-free band entrance with the original room after an expired first connection', async () => {
        const fetch = vi.fn(async () => ({ status: 401 }));
        const { window, ws } = await visitor('rad-dad', features, { beta: true, openDemo: true, open: false, hash, fetch });
        await ws.close(1006);
        const link = window.document.querySelector('[data-gate-private-entry]');
        expect(link.hidden).toBe(false);
        expect(link.textContent).toBe('Open Hang Out');
        expect(link.getAttribute('href')).toBe(`/?via=rad-dad${hash}`);
        expect(window.document.querySelector('[data-gate-status]').textContent).toContain('guest session expired');
    });

    it('reopens an ended public session without asking for a private invitation', async () => {
        const { window, ws, welcome, join } = await visitor('rad-dad', features, { beta: true, openDemo: true });
        welcome(); join();
        window.document.querySelector('[data-text]').value = 'Unsent rehearsal note';
        await ws.close(4401);
        const link = window.document.querySelector('[data-session-reentry]');
        expect(link.hidden).toBe(false);
        expect(link.textContent).toBe('Open Hang Out');
        expect(link.getAttribute('href')).toBe('/?via=rad-dad');
        expect(window.document.querySelector('[data-session-reason]').textContent).toContain('start a fresh session');
        expect(window.document.querySelector('[data-text]').value).toBe('Unsent rehearsal note');
    });
});

it('generates a valid Jam room name from a UUID that used to hit the word filter', async () => {
    const { window, ws, welcome, join } = await visitor();
    welcome();
    join();
    Object.defineProperty(window.crypto, 'randomUUID', { value: () => 'f4a60edb-205b-49f5-8ba6-026fa18cfa43' });
    window.document.querySelector('[data-start="jam"]').click();
    const name = ws.sent.find(frame => frame.t === 'cmd' && frame.name === 'join')?.args[0];
    expect(name).toMatch(/^#jam-[a-z0-9-]{1,26}$/);
    expect(checkText(name.slice(1).replace(/-/g, ' '), undefined, { handles: false }).verdict).toBe('ok');
});

describe('private entry recovery after a rejected socket admission', () => {
    async function interruptedGuest(fetch, { features, seat } = {}) {
        const view = await visitor('rad-dad', features, { beta: true, fetch });
        const { window, ws, welcome, join } = view;
        window.Math.random = () => 0.5;
        welcome(); join();
        if (seat) window.sessionStorage.setItem('hangout-game-return', JSON.stringify(seat));
        const draft = window.document.querySelector('[data-text]');
        draft.value = 'Unsent room note';
        draft.dispatchEvent(new window.Event('input'));
        await ws.close(1006);
        return { ...view, draft, connection: window.document.querySelector('[data-connection]') };
    }

    async function nextRetry(view, delay) {
        const count = view.sockets.length;
        expect([...view.timers.values()].some(task => task.delay === delay)).toBe(true);
        view.flush(delay);
        // The no-site-key fixture only awaits a resolved challenge. Flush
        // its microtasks and require a new socket on the very next turn.
        await new Promise(resolve => setImmediate(resolve));
        expect(view.sockets).toHaveLength(count + 1);
        return view.sockets.at(-1);
    }

    async function expectRetriesStopped(view) {
        const count = view.sockets.length;
        for (const { delay } of [...view.timers.values()]) view.flush(delay);
        await new Promise(resolve => setImmediate(resolve));
        expect(view.sockets).toHaveLength(count);
    }

    it('keeps an established session through repeated failed upgrades and reconnects with its draft', async () => {
        const fetch = vi.fn()
            .mockRejectedValueOnce(new Error('Still offline'))
            .mockResolvedValueOnce({ status: 200 });
        const view = await interruptedGuest(fetch);
        for (const delay of [875, 1750]) {
            await (await nextRetry(view, delay)).close(1006);
            expect(view.connection.textContent).toBe('Reconnecting…');
            expect(view.window.document.querySelector('[data-session-ended]').hidden).toBe(true);
            expect(view.draft.value).toBe('Unsent room note');
        }
        const recovered = await nextRetry(view, 3500);
        recovered.open();
        view.welcome(recovered);
        expect(view.connection.textContent).toBe('Connected');
        expect(view.draft.value).toBe('Unsent room note');
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('limits upgrades that open but drop before welcome, then reconnects on manual retry', async () => {
        const fetch = vi.fn(async () => ({ status: 200 }));
        const view = await interruptedGuest(fetch);
        const { window, draft, connection, sockets } = view;
        const changes = [];
        const observer = new window.MutationObserver(records => changes.push(...records));
        observer.observe(connection, { childList: true });
        for (const delay of [875, 1750, 3500, 7000, 8750]) {
            const socket = await nextRetry(view, delay);
            socket.open();
            await socket.close(1012);
        }
        changes.push(...observer.takeRecords());
        observer.disconnect();
        // Five empty automatic attempts are the same outage. Only the
        // transition to Offline should replace the accessible status.
        expect(changes).toHaveLength(1);
        const retry = window.document.querySelector('[data-reconnect]');
        expect(connection.textContent).toBe('Offline');
        expect(retry.hidden).toBe(false);
        expect(window.document.querySelector('[data-session-ended]').hidden).toBe(true);
        expect(draft.value).toBe('Unsent room note');
        expect(fetch).not.toHaveBeenCalled();
        await expectRetriesStopped(view);

        const count = sockets.length;
        retry.click();
        await new Promise(resolve => setImmediate(resolve));
        expect(sockets).toHaveLength(count + 1);
        const recovered = sockets.at(-1);
        recovered.open();
        recovered.receive({ t: 'hello', role: 'fan', lock: 'off', budget: 'ok' });
        view.welcome(recovered);
        expect(connection.textContent).toBe('Connected');
        expect(retry.hidden).toBe(true);
        expect(draft.value).toBe('Unsent room note');
    });

    it.each([false, true])('renders one reconnect status between a network drop and the next socket (welcomed: %s)', async welcomed => {
        const view = await visitor('rad-dad', undefined, { beta: true });
        const { window, ws, welcome, join } = view;
        window.Math.random = () => 0.5;
        if (welcomed) { welcome(); join(); }
        const state = window.document.querySelector('[data-connection]');
        const changes = [];
        const observer = new window.MutationObserver(records => changes.push(...records));
        observer.observe(state, { childList: true });
        try {
            await ws.close(1012);
            expect(state.textContent).toBe('Reconnecting…');
            const retry = await nextRetry(view, 875);
            changes.push(...observer.takeRecords());
            expect(changes).toHaveLength(1);
            expect(state.textContent).toBe('Reconnecting…');
            expect(window.document.querySelector('[data-send]').disabled).toBe(true);
            retry.open();
            retry.receive({ t: 'hello', role: 'fan', lock: 'off', budget: 'ok' });
            welcome(retry);
            expect(state.textContent).toBe('Connected');
            expect(window.document.querySelector('[data-send]').disabled).toBe(false);
        } finally {
            observer.disconnect();
        }
    });

    it('lets a first-time guest start a new retry cycle after pre-welcome disconnects', async () => {
        const view = await visitor('rad-dad', undefined, { beta: true });
        const { window, ws, sockets } = view;
        window.Math.random = () => 0.5;
        await ws.close(1012);
        for (const delay of [875, 1750, 3500, 7000, 8750]) {
            const socket = await nextRetry(view, delay);
            socket.open();
            await socket.close(1012);
        }
        const enter = window.document.querySelector('[data-enter]');
        expect(enter.disabled).toBe(false);
        expect(window.document.querySelector('[data-gate-status]').textContent).toContain('Try joining again.');
        await expectRetriesStopped(view);

        const count = sockets.length;
        enter.click();
        await vi.waitFor(() => expect(sockets).toHaveLength(count + 1));
        sockets.at(-1).open();
        await sockets.at(-1).close(1012);
        const recovered = await nextRetry(view, 875);
        recovered.open();
        recovered.receive({ t: 'hello', role: 'fan', lock: 'off', budget: 'ok' });
        view.welcome(recovered);
        expect(window.document.querySelector('[data-connection]').textContent).toBe('Connected');
    });

    it('continues its established retry when Back restores the page after a pending access check', async () => {
        const fetch = vi.fn(() => new Promise(() => {}));
        const view = await interruptedGuest(fetch);
        const { window, draft, connection } = view;
        const failed = await nextRetry(view, 875);
        const closing = failed.close(1006);
        expect(fetch).toHaveBeenCalledTimes(1);

        window.dispatchEvent(new window.PageTransitionEvent('pagehide', { persisted: true }));
        await closing;
        expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
        expect([...view.timers.values()].some(task => task.delay === 1750)).toBe(false);
        expect(connection.textContent).toBe('Reconnecting…');

        window.dispatchEvent(new window.PageTransitionEvent('pageshow', { persisted: true }));
        const recovered = await nextRetry(view, 1750);
        recovered.open();
        recovered.receive({ t: 'hello', role: 'fan', lock: 'off', budget: 'ok', features: { entrySources: 1 } });
        view.welcome(recovered);
        expect(connection.textContent).toBe('Connected');
        expect(draft.value).toBe('Unsent room note');
    });

    it('continues its established retry when pagehide precedes a failed upgrade and Back restores the page', async () => {
        const fetch = vi.fn(async () => ({ status: 200 }));
        const view = await interruptedGuest(fetch);
        const { window, draft, connection } = view;
        const failed = await nextRetry(view, 875);

        window.dispatchEvent(new window.PageTransitionEvent('pagehide', { persisted: true }));
        await failed.close(1006);
        expect(fetch).not.toHaveBeenCalled();
        expect(connection.textContent).toBe('Reconnecting…');
        expect(window.document.querySelector('[data-session-ended]').hidden).toBe(true);
        expect([...view.timers.values()].some(task => task.delay === 1750)).toBe(false);

        window.dispatchEvent(new window.PageTransitionEvent('pageshow', { persisted: true }));
        const recovered = await nextRetry(view, 1750);
        recovered.open();
        recovered.receive({ t: 'hello', role: 'fan', lock: 'off', budget: 'ok', features: { entrySources: 1 } });
        view.welcome(recovered);
        expect(connection.textContent).toBe('Connected');
        expect(draft.value).toBe('Unsent room note');
    });

    it('stops automatic retries after a confirmed private access rejection', async () => {
        const view = await interruptedGuest(vi.fn(async () => ({ status: 401 })));
        await (await nextRetry(view, 875)).close(1006);
        expect(view.connection.textContent).toBe('Session ended');
        expect(view.window.document.querySelector('[data-session-reason]').textContent).toContain('private community access needs renewal');
        expect(view.draft.value).toBe('Unsent room note');
        await expectRetriesStopped(view);
    });

    it('offers manual recovery and retains the draft when automatic retries run out', async () => {
        const features = { entrySources: 1, gameNight: 1, arcadeChess: 1 };
        const seat = { room: '#game-1acbefx23acbe', ref: 'a'.repeat(32), game: 'chess', until: Date.now() + 60_000 };
        const view = await interruptedGuest(vi.fn(async () => { throw new Error('Still offline'); }), { features, seat });
        const { window, draft, connection, sockets } = view;
        const retry = window.document.querySelector('[data-reconnect]');
        const sessionEnded = window.document.querySelector('[data-session-ended]');
        const savedSeat = () => JSON.parse(window.sessionStorage.getItem('hangout-game-return'));
        for (const delay of [875, 1750, 3500, 7000, 8750]) await (await nextRetry(view, delay)).close(1006);
        expect(connection.textContent).toBe('Offline');
        expect(retry.hidden).toBe(false);
        expect(sessionEnded.hidden).toBe(true);
        expect(draft.value).toBe('Unsent room note');
        expect(savedSeat()).toEqual(seat);
        await expectRetriesStopped(view);

        const count = sockets.length;
        retry.click();
        await vi.waitFor(() => expect(sockets).toHaveLength(count + 1));
        await sockets.at(-1).close(1006);
        expect(connection.textContent).toBe('Reconnecting…');
        expect(sessionEnded.hidden).toBe(true);
        expect(draft.value).toBe('Unsent room note');
        expect(savedSeat()).toEqual(seat);

        const recovered = await nextRetry(view, 875);
        recovered.open();
        recovered.receive({ t: 'hello', role: 'fan', lock: 'off', budget: 'ok', features });
        view.welcome(recovered);
        expect(connection.textContent).toBe('Connected');
        expect(draft.value).toBe('Unsent room note');
        expect(recovered.sent).toContainEqual({
            t: 'cmd', name: 'join', args: [seat.room], ch: '#stalemate', roomInstance: seat.ref
        });
    });

    it('offers normal private entry only after the same-origin access check returns 401', async () => {
        const fetch = vi.fn(async () => ({ status: 401 }));
        const { window, ws, sockets } = await visitor('rad-dad', undefined, { beta: true, open: false, fetch });
        await ws.close(1006);
        const link = window.document.querySelector('[data-gate-private-entry]');
        expect(link?.hidden).toBe(false);
        expect(link.getAttribute('href')).toBe('/beta/');
        const status = window.document.querySelector('[data-gate-status]');
        expect(status.textContent).toContain('private access');
        expect(link.previousElementSibling).toBe(status);
        expect(link.getAttribute('aria-describedby')).toBe(status.id);
        expect(window.document.querySelector('[data-nick]').value).toBe('Viewer');
        expect(window.document.querySelector('[data-gate]').hidden).toBe(false);
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(fetch.mock.calls[0][0]).toBe('/beta/state');
        expect(fetch.mock.calls[0][1]).toMatchObject({ credentials: 'same-origin', cache: 'no-store' });
        expect(sockets).toHaveLength(1);
    });
    it.each([200, 403, 429, 503])('does not diagnose missing access from status %s', async status => {
        const { window, ws } = await visitor('', undefined, { beta: true, open: false, fetch: vi.fn(async () => ({ status })) });
        await ws.close(1006);
        expect(window.document.querySelector('[data-gate-private-entry]')?.hidden).toBe(true);
        const message = window.document.querySelector('[data-gate-status]').textContent;
        expect(message).toContain('Couldn’t connect');
        expect(message).not.toMatch(/private access|got the boot|locked|full/i);
    });
    it('keeps public admission failures independent of the private access service', async () => {
        const fetch = vi.fn();
        const { window, ws } = await visitor('', undefined, { open: false, fetch });
        await ws.close(1006);
        expect(fetch).not.toHaveBeenCalled();
        expect(window.document.querySelector('[data-gate-private-entry]')?.hidden).toBe(true);
    });
    it('keeps network errors truthful and bounds an unresponsive check', async () => {
        const failed = await visitor('', undefined, { beta: true, open: false, fetch: vi.fn(async () => { throw Error('synthetic network failure'); }) });
        await failed.ws.close(1006);
        expect(failed.window.document.querySelector('[data-gate-private-entry]')?.hidden).toBe(true);
        const fetch = vi.fn(() => new Promise(() => {}));
        const stalled = await visitor('', undefined, { beta: true, open: false, fetch });
        const closing = stalled.ws.close(1006);
        expect(fetch).toHaveBeenCalledTimes(1);
        stalled.flush(3000); await closing;
        expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
        expect(stalled.window.document.querySelector('[data-gate-private-entry]')?.hidden).toBe(true);
        expect(stalled.sockets).toHaveLength(1);
    });
    it('cancels the old check and ignores its late denial after a newer successful join', async () => {
        let complete;
        const fetch = vi.fn(() => new Promise(resolve => { complete = resolve; }));
        const { window, ws, sockets, welcome } = await visitor('', undefined, { beta: true, open: false, fetch });
        const closing = ws.close(1006);
        window.document.querySelector('[data-enter]').click();
        await vi.waitFor(() => expect(sockets).toHaveLength(2));
        const current = sockets[1]; current.open(); welcome(current);
        complete({ status: 401 }); await closing;
        expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
        expect(window.document.querySelector('[data-connection]').textContent).toBe('Connected');
        expect(window.document.querySelector('[data-gate-private-entry]')?.hidden).toBe(true);
    });
    it('cancels on page departure and never probes an ordinary successful connection', async () => {
        const fetch = vi.fn(() => new Promise(() => {}));
        const { window, ws } = await visitor('', undefined, { beta: true, open: false, fetch });
        const closing = ws.close(1006);
        window.dispatchEvent(new window.Event('pagehide')); await closing;
        expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
        expect(window.document.querySelector('[data-gate-private-entry]')?.hidden).toBe(true);
        const healthyFetch = vi.fn();
        const healthy = await visitor('', undefined, { beta: true, fetch: healthyFetch });
        healthy.welcome(); healthy.join(); await healthy.ws.close(4401);
        expect(healthyFetch).not.toHaveBeenCalled();
    });
    it('distinguishes private access renewal from verified-email recovery', async () => {
        const missing = await visitor('', undefined, { beta: true, owner: true, open: false, fetch: vi.fn(async () => ({ status: 401 })) });
        await missing.ws.close(1006);
        expect(missing.window.document.querySelector('[data-gate-status]').textContent).toContain('private access');
        const email = await visitor('', undefined, { beta: true, owner: true, open: false, fetch: vi.fn(async () => ({ status: 200 })) });
        await email.ws.close(1006);
        expect(email.window.document.querySelector('[data-gate-status]').textContent).toContain('Email sign-in');
        expect(email.window.document.querySelector('[data-gate-guest]').hidden).toBe(false);
    });
    it('ends an expired private reconnect without losing its unsent draft', async () => {
        const fetch = vi.fn(async () => ({ status: 401 }));
        const { window, ws, sockets, welcome, join } = await visitor('', undefined, { beta: true, fetch });
        welcome(); join();
        window.document.querySelector('[data-text]').value = 'Keep this unsent rehearsal note';
        await ws.close(4429);
        window.document.querySelector('[data-reconnect]').click();
        await vi.waitFor(() => expect(sockets).toHaveLength(2));
        await sockets[1].close(1006);
        expect(window.document.querySelector('[data-session-ended]').hidden).toBe(false);
        expect(window.document.querySelector('[data-session-reason]').textContent).toContain('private community access needs renewal');
        expect(window.document.querySelector('[data-session-reentry]').hidden).toBe(false);
        expect(window.document.querySelector('[data-session-draft]').hidden).toBe(false);
        expect(window.document.querySelector('[data-network-note]').hidden).toBe(false);
        expect(window.document.querySelector('[data-text]').value).toBe('Keep this unsent rehearsal note');
        expect(window.document.querySelector('[data-text]').readOnly).toBe(true);
        expect(fetch).toHaveBeenCalledTimes(1);
    });
});

describe('browser client privacy and bounded delivery wiring', () => {
    async function ownerPalette(cohosts = []) {
        const view = await visitor('stalemate', { entrySources: 1, personTargets: 1 });
        const { window, ws, welcome } = view;
        // Only the dialog surface is substituted; the real client receives
        // ordered socket frames and builds/sends its own Host tools commands.
        window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
        window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new window.Event('close')); };
        window.confirm = vi.fn(() => true);
        welcome();
        const channel = { name: '#owned', kind: 'chat', persistent: true, keepRef: 'a'.repeat(32), modes: {}, count: 1, cohosts,
            names: [{ nick: 'Viewer', prefix: '@', owner: true }] };
        ws.receive({ t: 'join', ch: channel });
        window.document.querySelector('[data-roomtools]').click();
        const palette = window.document.querySelector('[data-palette]');
        return { ...view, channel, palette, buttons: () => [...palette.querySelectorAll('button')],
            ownership: cohosts => ws.receive({ t: 'ownership', ch: channel.name, cohosts }) };
    }
    it('reconciles named co-host actions without replacing focused controls or leaking them into slash commands', async () => {
        const { window, ws, palette, buttons, ownership } = await ownerPalette();
        const invite = buttons().find(button => button.textContent === 'Invite guest'); invite.focus();
        ownership([{ id: 'account-one', label: 'FirstCoHost' }]);
        const remove = buttons().find(button => button.textContent === 'Remove verified co-host: FirstCoHost');
        expect(remove).toBeDefined(); expect(window.document.activeElement).toBe(invite);
        remove.focus();
        ownership([{ id: 'account-one', label: 'RenamedCoHost' }]);
        expect(buttons().find(button => button.textContent === 'Remove verified co-host: RenamedCoHost')).toBe(remove);
        expect(window.document.activeElement).toBe(remove);
        ownership([]);
        expect(remove.isConnected).toBe(false); expect(window.document.activeElement).toBe(invite);
        const sent = ws.sent.length; remove.click(); expect(ws.sent).toHaveLength(sent);
        palette.close();
        window.document.querySelector('[data-palette-open]').click();
        ownership([{ id: 'account-two', label: 'OtherCoHost' }]);
        expect(buttons().some(button => button.textContent.startsWith('Remove verified co-host'))).toBe(false);
    });
    it.each(['owner revoked', 'room replaced', 'disconnected'])('retires open named co-host controls when %s', async reason => {
        const { ws, channel, buttons } = await ownerPalette([{ id: 'account-one', label: 'FirstCoHost' }]);
        const remove = buttons().find(button => button.textContent === 'Remove verified co-host: FirstCoHost');
        expect(remove).toBeDefined();
        if (reason === 'disconnected') ws.close(1000);
        else ws.receive({ t: 'chan', ch: { ...channel, ...(reason === 'room replaced' ? { keepRef: 'b'.repeat(32) }
            : { names: [{ nick: 'Viewer', prefix: '', owner: false }] }) } });
        expect(remove.isConnected).toBe(false);
        const sent = ws.sent.length; remove.click(); expect(ws.sent).toHaveLength(sent);
    });
    it('waits for confirmation of the latest privacy choice before any post-welcome user message', async () => {
        const { window, ws, welcome, join } = await visitor('rad-dad');
        expect(ws.sent[0]).toMatchObject({ t: 'hello', entrySource: 'rad-dad', transport: 1 });
        window.document.querySelector('[data-entry-share]').click();
        expect(ws.sent).toHaveLength(1);
        welcome(); join();
        window.document.querySelector('[data-text]').value = 'A new message';
        window.document.querySelector('[data-say]').dispatchEvent(new window.Event('submit', { cancelable: true }));
        expect(ws.sent.slice(1)).toEqual([{ t: 'entry-source', source: '' }]);
        expect(window.document.querySelector('[data-text]').value).toBe('A new message');
        expect(window.document.querySelector('[data-entry-status]').textContent).toContain('confirmation');
        ws.receive({ t: 'entry-source', source: '', accepted: true });
        window.document.querySelector('[data-say]').dispatchEvent(new window.Event('submit', { cancelable: true }));
        expect(ws.sent.slice(1, 3)).toEqual([{ t: 'entry-source', source: '' }, { t: 'say', ch: '#stalemate', text: 'A new message' }]);
        expect([...window.document.querySelectorAll('[data-entry-share]')].every((input) => !input.checked)).toBe(true);
    });
    it('keeps messages and quick actions unsent after a rejected hide while reports remain usable', async () => {
        const { window, ws, welcome, join } = await visitor(); welcome(); join();
        window.document.querySelector('[data-entry-share]').click();
        ws.receive({ t: 'entry-source', source: 'stalemate', accepted: false });
        expect(window.document.querySelector('[data-entry-status]').textContent).toContain('still shared');
        const input = window.document.querySelector('[data-text]'); input.value = 'Keep this private choice';
        window.document.querySelector('[data-say]').dispatchEvent(new window.Event('submit', { cancelable: true }));
        window.document.querySelector('[data-quick-line]').click();
        window.document.querySelector('[data-quick-me]').click();
        expect(ws.sent.some(frame => frame.t === 'say' || frame.t === 'cmd' && frame.name === 'me')).toBe(false);
        expect(input.value).toBe('Keep this private choice');
        window.__lobby.cmd('report', ['Troublemaker']);
        expect(ws.sent.at(-1)).toMatchObject({ t: 'cmd', name: 'report' });
        const choice = window.document.querySelector('[data-entry-share]');
        choice.checked = false; choice.dispatchEvent(new window.Event('change'));
        expect(ws.sent.at(-1)).toEqual({ t: 'entry-source', source: '' });
        ws.receive({ t: 'entry-source', source: '', accepted: true });
        expect(window.document.querySelector('[data-entry-status]').textContent).toContain('Entrance hidden');
        window.document.querySelector('[data-say]').dispatchEvent(new window.Event('submit', { cancelable: true }));
        expect(ws.sent.at(-1)).toMatchObject({ t: 'say', text: 'Keep this private choice' });
    });
    it('waits for a later clear when sharing is enabled and then hidden before the first update returns', async () => {
        const { window, ws, welcome, join } = await visitor(); welcome(); join();
        const choice = window.document.querySelector('[data-entry-share]');
        choice.click(); ws.receive({ t: 'entry-source', source: '', accepted: true });
        choice.click(); choice.click();
        const input = window.document.querySelector('[data-text]'); input.value = 'Wait for my hidden badge';
        const submit = () => window.document.querySelector('[data-say]').dispatchEvent(new window.Event('submit', { cancelable: true }));
        submit();
        expect(ws.sent.filter(frame => frame.t === 'say')).toEqual([]);
        expect(ws.sent.filter(frame => frame.t === 'entry-source')).toEqual([
            { t: 'entry-source', source: '' }, { t: 'entry-source', source: 'stalemate' }
        ]);
        ws.receive({ t: 'entry-source', source: 'stalemate', accepted: true });
        expect(ws.sent.at(-1)).toEqual({ t: 'entry-source', source: '' });
        submit(); expect(ws.sent.filter(frame => frame.t === 'say')).toEqual([]);
        expect(input.value).toBe('Wait for my hidden badge');
        ws.receive({ t: 'entry-source', source: '', accepted: true }); submit();
        expect(ws.sent.at(-1)).toMatchObject({ t: 'say', text: 'Wait for my hidden badge' });
    });
    it('keeps both branded private lobby entrances inside the beta', async () => {
        for (const [brand, label] of [['stalemate', 'via Stalemate'], ['rad-dad', 'via Rad Dad']]) {
            const { window, welcome, join } = await visitor(brand, { entrySources: 1 }, { beta: true });
            welcome();
            join();
            const badges = [...window.document.querySelectorAll('[data-entry-label]')];
            expect(badges.length).toBeGreaterThan(0);
            expect(badges.map(badge => badge.textContent)).toEqual(badges.map(() => label));
            for (const link of window.document.querySelectorAll('[data-entry-return]')) {
                expect(link.hidden).toBe(true);
                expect(link.hasAttribute('href')).toBe(false);
            }
        }
    });

    it.each([
        ['stalemate', 'Back to Stalemate', 'https://stalemate.band/'],
        ['rad-dad', 'Back to Rad Dad', 'https://raddadband.com/']
    ])('gives an open-demo guest a return link for %s', async (brand, label, href) => {
        const { window, welcome, join } = await visitor(brand, undefined, { beta: true, openDemo: true });
        welcome();
        join();
        const link = window.document.querySelector('[data-entry-return]');
        expect(link.hidden).toBe(false);
        expect(link.textContent).toBe(label);
        expect(link.getAttribute('href')).toBe(href);
    });

    it('keeps the open-demo return link hidden for an unknown source', async () => {
        const { window, welcome, join } = await visitor('unknown-site', undefined, { beta: true, openDemo: true });
        welcome();
        join();
        const link = window.document.querySelector('[data-entry-return]');
        expect(link.hidden).toBe(true);
        expect(link.hasAttribute('href')).toBe(false);
    });

    it('moves focus to the visible room search when an open-demo room disappears', async () => {
        const { window, ws, welcome, join } = await visitor('', undefined, { beta: true, openDemo: true });
        welcome();
        join();
        ws.receive({ t: 'list', rooms: [{ name: '#rehearsal', kind: 'chat', count: 1, max: 8, locked: false, key: false }] });
        const row = window.document.querySelector('[data-roomlist] button');
        row.focus();
        expect(window.document.activeElement).toBe(row);
        const search = window.document.querySelector('[data-room-search]');
        search.getClientRects = () => [search.getBoundingClientRect()];
        ws.receive({ t: 'list', rooms: [] });
        expect(window.document.activeElement).toBe(search);
    });

    it.each([
        ['stalemate', 'https://stalemate.band/'],
        ['rad-dad', 'https://raddadband.com/']
    ])('keeps the %s brand after a direct Multiplayer entrance is reloaded', async (source, home) => {
        const original = await visitor(source, undefined, { beta: true, openDemo: true, gameNight: true });
        expect(original.window.location.search).toBe('');
        const historyState = original.window.history.state;
        expect(historyState?.openDemoEntry).toEqual({ source, share: true });

        const reloaded = await visitor('', undefined, { beta: true, openDemo: true, cleanUrl: true, historyState });
        expect(reloaded.window.document.querySelector('[data-entry-return]').getAttribute('href')).toBe(home);
        const { document } = reloaded.window;
        const arcade = document.querySelector('[data-arcade-solo]');
        arcade.click();
        const picks = [...document.querySelectorAll('[data-solo-games] a')];
        expect(picks).toHaveLength(9);
        expect(picks.map(({ href }) => href)).toEqual([
            'chess', 'turdspades', 'TurdAnoid', 'crapeights', 'turdrummy', 'turdjack',
            'turdtris', 'turdomania', 'turdrush'
        ].map(game => home + 'play/' + game + '.html'));
        expect(picks.every(link => link.target === '_blank')).toBe(true);
        expect(document.activeElement.id).toBe('solo-arcade-title');
    });

    it('keeps the original band and a hidden badge after an open-demo reload', async () => {
        const original = await visitor('rad-dad', undefined, { beta: true, openDemo: true });
        original.welcome();
        original.join();
        original.window.document.querySelector('[data-entry-share]').click();
        expect(original.window.location.search).toBe('');
        const historyState = original.window.history.state;
        expect(historyState.openDemoEntry).toEqual({ source: 'rad-dad', share: false });

        const reloaded = await visitor('', undefined, { beta: true, openDemo: true, cleanUrl: true, historyState });
        reloaded.welcome();
        reloaded.join();
        expect(reloaded.window.document.querySelector('[data-entry-return]').getAttribute('href')).toBe('https://raddadband.com/');
        const solo = reloaded.window.document.querySelector('[data-arcade-solo]');
        expect(solo.hidden).toBe(false);
        solo.click();
        expect(reloaded.window.document.querySelector('[aria-labelledby="solo-game-turdjack"]').href)
            .toBe('https://raddadband.com/play/turdjack.html');
        expect(reloaded.window.document.querySelector('[data-entry-share]').checked).toBe(false);
        expect(reloaded.ws.sent.find(frame => frame.t === 'hello')).toMatchObject({ entrySource: '' });
    });

    it('updates Game Night guidance when the room host goes offline', async () => {
        const { window, ws } = await visitor('stalemate', { gameNight: 1 }, { beta: true });
        const player = { id: 'c' + 'a'.repeat(32), nick: 'Viewer', prefix: '' };
        const host = { id: 'c' + 'b'.repeat(32), nick: 'Host', prefix: '@' };
        const room = { name: '#game-1acbefx23acbe', kind: 'game', keepRef: 'c'.repeat(32),
            title: 'Game Night', topic: '', count: 2, modes: { i: true }, names: [player, host] };
        ws.receive({ t: 'welcome', nick: player.nick, id: player.id, role: 'fan', band: false });
        ws.receive({ t: 'join', ch: room });
        const status = window.document.querySelector('[data-game-waiting]');
        expect(status.hidden).toBe(false);
        expect(status.textContent).toBe('Choose a game to see whether a table is open.');
        ws.receive({ t: 'chan', ch: { ...room, names: [player], count: 1 } });
        expect(status.textContent).toBe('No room host is online. You can check the games or wait here.');
    });

    it('drops unsupported saved games when the lobby offers to reopen a private room', async () => {
        const { window, welcome, join } = await visitor('stalemate', { entrySources: 1, gameNight: 1 }, { beta: true });
        const key = 'hangout-game-return';
        const hint = { room: '#game-1acbefx23acbe', ref: 'a'.repeat(32), until: Date.now() + 60_000 };
        window.sessionStorage.setItem(key, JSON.stringify({ ...hint, game: 'unsupported-game', session: 'unrelated' }));
        welcome();
        join();
        expect(JSON.parse(window.sessionStorage.getItem(key))).toEqual(hint);
        const offer = window.document.querySelector('[data-game-offer]');
        expect(offer.hidden).toBe(false);
        expect(offer.querySelector('[data-game-offer-join]').textContent).toBe('Return to room');
    });

    it('keeps a rollback server usable without unsupported sharing frames or a false badge promise', async () => {
        const { window, ws, welcome, flush, join } = await visitor('rad-dad', null);
        const choice = window.document.querySelector('[data-entry-share]');
        expect(choice.disabled).toBe(true);
        expect([...window.document.querySelectorAll('[data-entry-context]')].every((element) => element.hidden)).toBe(true);
        expect(window.document.querySelector('[data-entry-unavailable]').hidden).toBe(false);
        expect(window.document.querySelector('[data-entry-return]').href).toBe('https://raddadband.com/');
        // A pending/programmatic change must remain harmless even if a legacy
        // server is selected between the initial form choice and welcome.
        choice.checked = false; choice.dispatchEvent(new window.Event('change'));
        welcome(ws, null); join(); flush(50);
        window.document.querySelector('[data-text]').value = 'Still connected';
        window.document.querySelector('[data-say]').dispatchEvent(new window.Event('submit', { cancelable: true }));
        expect(ws.sent.filter((frame) => frame.t === 'entry-source' || frame.t === 'transport-ack')).toEqual([]);
        expect(ws.sent.at(-1)).toMatchObject({ t: 'say', text: 'Still connected' });
    });
    it('requires exact numeric capability version one before enabling sharing controls', async () => {
        for (const feature of [{ entrySources: true }, { entrySources: '1' }, { entrySources: 2 }, {}]) {
            const { window, ws, welcome } = await visitor('stalemate', feature);
            expect(window.document.querySelector('[data-entry-share]').disabled).toBe(true);
            welcome(ws, null);
            expect(ws.sent.filter((frame) => frame.t === 'entry-source')).toEqual([]);
        }
    });
    it('batches handled-frame acknowledgements and cancels a pending acknowledgement on disconnect', async () => {
        const { ws, welcome, flush } = await visitor(); welcome();
        for (let seq = 2; seq <= 8; seq++) ws.receive({ t: 'entry-source', source: 'stalemate', transportSeq: seq });
        expect(ws.sent.filter((frame) => frame.t === 'transport-ack')).toEqual([{ t: 'transport-ack', seq: 8 }]);
        ws.receive({ t: 'entry-source', source: 'stalemate', transportSeq: 9 });
        ws.close(1000); flush(50);
        expect(ws.sent.filter((frame) => frame.t === 'transport-ack')).toHaveLength(1);
    });
    it('never acknowledges an old socket from a replacement connection', async () => {
        const { window, ws, sockets, welcome, flush } = await visitor(); welcome();
        const staleMessage = ws.onmessage;
        window.document.querySelector('[data-reconnect]').click();
        await vi.waitFor(() => expect(sockets.length).toBe(2));
        const replacement = sockets[1]; replacement.open(); replacement.receive({ t: 'hello', role: 'fan', lock: 'off', budget: 'ok' }); welcome(replacement);
        staleMessage({ data: JSON.stringify({ t: 'entry-source', transportSeq: 100 }) }); flush(50);
        expect(ws.sent.filter((frame) => frame.t === 'transport-ack')).toEqual([]);
        expect(replacement.sent.filter((frame) => frame.t === 'transport-ack')).toEqual([{ t: 'transport-ack', seq: 1 }]);
    });
    it('coalesces join bursts into at most one acknowledgement per 50ms', async () => {
        const { ws, welcome, flush, advance } = await visitor(); welcome();
        for (let seq = 2; seq <= 32; seq++) ws.receive({ t: 'entry-source', transportSeq: seq });
        expect(ws.sent.filter((frame) => frame.t === 'transport-ack')).toEqual([{ t: 'transport-ack', seq: 8 }]);
        advance(50); flush(50);
        expect(ws.sent.filter((frame) => frame.t === 'transport-ack')).toEqual([{ t: 'transport-ack', seq: 8 }, { t: 'transport-ack', seq: 32 }]);
        for (let seq = 33; seq <= 48; seq++) ws.receive({ t: 'entry-source', transportSeq: seq });
        expect(ws.sent.filter((frame) => frame.t === 'transport-ack')).toHaveLength(2);
        advance(50); flush(50);
        expect(ws.sent.filter((frame) => frame.t === 'transport-ack').at(-1)).toEqual({ t: 'transport-ack', seq: 48 });
    });
    it('keeps unknown sources neutral and renders allowlisted badges as text', async () => {
        const { window, ws, welcome, join } = await visitor('constructor'); welcome(); join();
        expect(ws.sent[0].entrySource).toBe('');
        expect(window.document.querySelector('[data-entry-context]').hidden).toBe(true);
        ws.receive({ t: 'line', id: 'm1', ch: '#stalemate', from: 'Friend', text: 'Hello', entrySource: '<img onerror=alert(1)>' });
        expect(window.document.querySelector('[data-buffer] .entry-badge')).toBeNull();
        ws.receive({ t: 'line', id: 'm2', ch: '#stalemate', from: 'Friend', text: 'Again', entrySource: 'rad-dad' });
        expect(window.document.querySelector('[data-buffer] .entry-badge').textContent).toBe('via Rad Dad');
        expect(window.document.querySelector('[data-buffer] img')).toBeNull();
    });
    it.each([1009, 4400, 4413, 4429])('pauses resource/protocol close %s instead of spending repeated admission attempts', async (code) => {
        const { window, ws, welcome, join, timers, sockets } = await visitor(); welcome(); join();
        ws.close(code);
        expect(window.document.querySelector('[data-connection]').textContent).toBe('Offline');
        expect(window.document.querySelector('[data-reconnect]').hidden).toBe(false);
        expect(window.document.querySelector('[data-buffer]').textContent).toContain('Connection paused');
        expect([...timers.values()].some((timer) => timer.delay >= 750)).toBe(false);
        expect(sockets).toHaveLength(1);
    });
    it('shows Session ended after a beta revocation close instead of a reconnectable offline state', async () => {
        const { window, ws, welcome, join } = await visitor(); welcome(); join();
        ws.close(4401);
        expect(window.document.querySelector('[data-connection]').textContent).toBe('Session ended');
        expect(window.document.querySelector('[data-connection]').getAttribute('data-state')).toBe('ended');
        expect(window.document.querySelector('[data-session-ended]').hidden).toBe(false);
    });
    it('retains an unsent draft when the actual browser send buffer is full', async () => {
        const { window, ws, welcome, join } = await visitor(); welcome(); join();
        ws.bufferedAmount = 2 * 1024 * 1024;
        const input = window.document.querySelector('[data-text]'); input.value = 'Keep this unsent draft';
        window.document.querySelector('[data-say]').dispatchEvent(new window.Event('submit', { cancelable: true }));
        expect(ws.sent.some((frame) => frame.t === 'say')).toBe(false);
        expect(input.value).toBe('Keep this unsent draft');
        expect(window.document.querySelector('[data-connection]').textContent).toBe('Offline');
    });
    it('starts with polite announcements and preserves an accessible pause across channel repaint', async () => {
        const { window, welcome, join, paint } = await visitor(); welcome(); join();
        const log = window.document.querySelector('[data-buffer]');
        expect(log.getAttribute('aria-live')).toBe('off'); paint(); paint(); expect(log.getAttribute('aria-live')).toBe('polite');
        const choice = window.document.querySelector('[data-chat-announcements]');
        expect(choice.checked).toBe(true); expect(choice.closest('label').textContent).toContain('Announce new chat messages');
        choice.click(); join('#our-room'); paint(); paint(); expect(log.getAttribute('aria-live')).toBe('off');
        expect(log.getAttribute('role')).toBe('log'); expect(log.getAttribute('aria-label')).toBe('Conversation');
    });
    it('bounds and clears messages without removing their list or the live-region preference', async () => {
        const { window, ws, welcome, join, paint } = await visitor(); welcome(); join(); paint(); paint();
        const log = window.document.querySelector('[data-buffer]');
        const messages = log.querySelector('[role="list"][aria-label="Messages"]');
        expect(messages).not.toBeNull();
        for (let index = 0; index < 305; index++)
            ws.receive({ t: 'line', id: `bounded-${index}`, ch: '#stalemate', from: 'Friend', text: `Bounded line ${index}` });
        expect(messages.children).toHaveLength(300);
        expect(messages.firstElementChild.textContent).toContain('Bounded line 5');
        expect(messages.lastElementChild.textContent).toContain('Bounded line 304');
        expect([...messages.children].every(item => item.tagName === 'LI')).toBe(true);
        window.document.querySelector('[data-chat-announcements]').click();
        join('#another-room'); paint(); paint();
        expect(log.querySelector('[role="list"]')).toBe(messages);
        expect(messages.children).toHaveLength(0);
        expect(log.getAttribute('aria-live')).toBe('off');
        ws.close(4401);
        expect(log.querySelector('[role="list"]')).toBe(messages);
        expect(messages.children).toHaveLength(0);
        expect(log.getAttribute('aria-live')).toBe('off');
    });
});

describe('shared lobby discovery', () => {
    it('announces filtered results and live count changes only while searching', async () => {
        const { window, ws, welcome, join } = await visitor();
        welcome(); join();
        const doc = window.document;
        const search = doc.querySelector('[data-room-search]');
        const status = doc.querySelector('[data-room-search-status]');
        const room = { name: '#night', title: 'Chat', kind: 'chat', count: 1, max: 8, locked: false, key: false };
        const rooms = [room, { ...room, name: '#night-owls' }];
        ws.receive({ t: 'list', rooms });
        expect(status.textContent).toBe('');
        search.focus();
        search.value = 'night';
        search.dispatchEvent(new window.Event('input'));
        expect(status.textContent).toBe('2 rooms shown.');
        ws.receive({ t: 'list', rooms: [room] });
        expect(status.textContent).toBe('1 room shown.');
        doc.querySelector('[data-text]').focus();
        ws.receive({ t: 'list', rooms });
        expect(status.textContent).toBe('');
    });

    it('keeps the active count independent of typed filters and clears it for an empty directory', async () => {
        const { window, ws, welcome, join } = await visitor('', undefined, { beta: true, openDemo: true });
        welcome();
        join();
        const doc = window.document;
        const shortcut = doc.querySelector('[data-lobby-rooms]');
        const input = doc.querySelector('[data-room-search]');
        const room = { name: '#night-owls', title: 'Chat', kind: 'chat', count: 1, max: 8, locked: false, key: false };
        ws.receive({ t: 'list', rooms: [room, { ...room, name: '#movie', kind: 'watch', title: 'Tonight' },
            { ...room, name: '#saved', count: 0, persistent: true }] });
        expect(shortcut.textContent).toBe('2 active rooms');
        input.value = 'YouTube';
        input.dispatchEvent(new window.Event('input'));
        expect(doc.querySelector('[data-roomlist] button').dataset.room).toBe('#movie');
        expect(doc.querySelectorAll('[data-roomlist] button.room')).toHaveLength(1);
        expect(shortcut.textContent).toBe('2 active rooms');
        shortcut.click();
        expect(input.value).toBe('');
        expect(doc.querySelectorAll('[data-roomlist] button.room')).toHaveLength(2);
        ws.receive({ t: 'list', rooms: [] });
        expect(shortcut.hidden).toBe(true);
    });

    it('discards the typed key if a listing fills up during entry', async () => {
        const { window, ws, welcome, join } = await visitor();
        welcome();
        join();
        const doc = window.document;
        const dialog = doc.querySelector('[data-key-dialog]');
        dialog.showModal = () => { dialog.open = true; };
        dialog.close = () => { dialog.open = false; };
        const room = { name: '#keys', kind: 'chat', count: 1, max: 2, locked: false, key: true };
        ws.receive({ t: 'list', rooms: [room] });
        doc.querySelector('[data-room="#keys"]').click();
        expect(dialog.open).toBe(true);
        doc.querySelector('[data-key-input]').value = 'TestKey';
        ws.receive({ t: 'list', rooms: [{ ...room, count: 2 }] });
        expect(dialog.open).toBe(false);
        expect(doc.querySelector('[data-key-input]').value).toBe('');
        expect(doc.querySelector('[data-room="#keys"]').disabled).toBe(true);
    });
});

it('admits guests with cached markup missing the directory shortcut and key dialog', async () => {
    const previous = html.replace(/<dialog [^>]*data-key-dialog[\s\S]*?<\/dialog>/, '')
        .replace(/<button [^>]*data-lobby-rooms[^>]*><\/button>/, '');
    expect(previous).not.toContain('data-key-dialog');
    expect(previous).not.toContain('data-lobby-rooms');
    const { window, welcome, join, ws } = await visitor('rad-dad', undefined, { beta: true, openDemo: true, html: previous });
    welcome();
    join();
    ws.receive({ t: 'list', rooms: [{ name: '#rehearsal', kind: 'chat', count: 1, max: 8, locked: false, key: false }] });
    expect(window.document.querySelector('[data-chat-context]').textContent).toBe('#lobby');
    expect(window.document.querySelector('[data-lobby-rooms]').textContent).toBe('1 active room');
    expect(window.document.querySelectorAll('[data-lobby-rooms]')).toHaveLength(1);
});

describe('chat recovery', () => {
    it('hides both copy hints when a closed session has no draft', async () => {
        const { window, ws, welcome, join } = await visitor('', undefined, { beta: true });
        welcome(); join();
        await ws.close(4401);
        expect(window.document.querySelector('[data-session-ended]').hidden).toBe(false);
        expect(window.document.querySelector('[data-session-draft]').hidden).toBe(true);
        expect(window.document.querySelector('[data-network-note]').hidden).toBe(true);
    });

    it('starts the shortcut row at the first action on a room switch', async () => {
        const { window, welcome, join } = await visitor();
        welcome(); join();
        const row = window.document.querySelector('[data-quick]');
        row.scrollLeft = 120;
        join('#other');
        expect(row.scrollLeft).toBe(0);
    });

    it.each([
        ['[data-say]', 'Couldn’t send your message.', { t: 'say', text: 'Draft' }],
        ['[data-quick-line]', 'Couldn’t send that shortcut.', { t: 'say', text: '🤘 SHRED' }],
        ['[data-quick-cmd="away"]', 'Couldn’t change your away status.', { t: 'cmd', name: 'away', args: ['grabbing', 'a', 'snack'] }]
    ])('keeps the intended action after a failed send from %s', async (selector, error, expected) => {
        const { window, ws, welcome, join } = await visitor();
        welcome(); join();
        const doc = window.document;
        const input = doc.querySelector('[data-text]');
        const status = doc.querySelector('[data-toast]');
        const control = doc.querySelector(selector);
        const submit = () => control === input.form ? control.requestSubmit() : control.click();
        input.value = 'Draft';
        const send = ws.send;
        ws.send = () => { throw Error('Synthetic socket failure'); };
        submit();
        expect(input.value).toBe('Draft');
        expect(status.textContent).toContain(error);
        expect(status.hidden).toBe(false);
        ws.send = send;
        submit();
        expect(ws.sent.at(-1)).toMatchObject(expected);
        expect(status.hidden).toBe(true);
        expect(input.value).toBe(control === input.form ? '' : 'Draft');
    });
});
