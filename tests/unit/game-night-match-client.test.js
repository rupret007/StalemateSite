import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canReplayWithComputers, createGameNightMatchClient, matchConnectionErrors, matchUnavailableText } from '../../r/45662413410ed051/lobby/game-night-match-client.mjs';

it('offers immediate flexible replay only when the viewer is the sole human seat', () => {
    const model = { mode: 'flex', seat: 'a', occupied: ['a'] };
    expect(canReplayWithComputers(model)).toBe(true);
    expect(canReplayWithComputers({ ...model, seat: null })).toBe(false);
    expect(canReplayWithComputers({ ...model, occupied: undefined })).toBe(false);
    expect(canReplayWithComputers({ ...model, occupied: ['a', 'b'], disconnectedSeats: ['b'] })).toBe(false);
    expect(canReplayWithComputers({ ...model, mode: 'computer' })).toBe(false);
});

describe('Game Night phone wake and history recovery', () => {
    let client, sockets, issue, hidden, events;
    const restored = () => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    const visibility = value => {
        hidden = value;
        document.dispatchEvent(new Event('visibilitychange'));
    };
    function ready(socket, features = {}) {
        socket.readyState = WebSocket.OPEN;
        socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ t: 'match-ready', version: 1, ping: true, ...features }) }));
    }

    beforeEach(async () => {
        vi.useFakeTimers();
        vi.setSystemTime(1000);
        hidden = false;
        vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
        sockets = [];
        class MatchSocket extends EventTarget {
            static OPEN = 1;
            static CLOSING = 2;
            static CLOSED = 3;
            readyState = 0;
            send = vi.fn();
            close = vi.fn(() => { this.readyState = MatchSocket.CLOSED; });
            constructor() {
                super();
                sockets.push(this);
            }
        }
        vi.stubGlobal('WebSocket', MatchSocket);
        issue = vi.fn(async () => new Response(JSON.stringify({ ticket: 'm' + '1'.repeat(32), protocol: 'game-night.v1' })));
        vi.stubGlobal('fetch', issue);
        events = [];
        const spies = [window, document].map(target => {
            const add = target.addEventListener.bind(target);
            return vi.spyOn(target, 'addEventListener').mockImplementation((type, listener, options) => {
                events.push([target, type, listener, options]);
                add(type, listener, options);
            });
        });
        client = createGameNightMatchClient({ prefix: '/beta/arcade', onStatus: vi.fn(), onState: vi.fn(), onError: vi.fn() });
        for (const spy of spies) spy.mockRestore();
        client.start({ room: '#game-fixture', ref: 'fixture' });
        await vi.advanceTimersByTimeAsync(0);
        expect(sockets).toHaveLength(1);
        ready(sockets[0]);
    });

    afterEach(() => {
        client?.stop();
        for (const [target, type, listener, options] of events) target.removeEventListener(type, listener, options);
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it.each(['visibility first', 'history first'])('uses one ticket with an already closed ping-capable socket (%s)', async order => {
        visibility(true);
        vi.setSystemTime(1000 + 120_000);
        // The browser marks the socket closed before delivering its queued close event.
        sockets[0].readyState = WebSocket.CLOSED;
        if (order === 'visibility first') {
            visibility(false);
            restored();
        } else {
            restored();
            visibility(false);
        }
        expect(issue).toHaveBeenCalledTimes(2);
        expect(sockets[0].send).toHaveBeenCalledTimes(1); // Initial sync only.
        await vi.advanceTimersByTimeAsync(0);
        expect(sockets).toHaveLength(2);
    });

    it('uses one ticket on history restore and repeats hello with the confirmed snapshot sequence', async () => {
        client.start({ room: '#game-fixture', ref: 'fixture' });
        await vi.advanceTimersByTimeAsync(0);
        const current = sockets.at(-1);
        ready(current, { snapshots: true });
        expect(current.send.mock.calls.map(([data]) => JSON.parse(data))).toEqual([{ version: 1, t: 'hello', lastSeq: 0 }]);
        current.dispatchEvent(new MessageEvent('message', {
            data: JSON.stringify({ t: 'snapshot', version: 1, room: '#game-fixture', seq: 7, state: null })
        }));
        visibility(true);
        vi.setSystemTime(121_000);
        restored();
        visibility(false);
        expect(issue).toHaveBeenCalledTimes(3); // Original setup, new scope, single restore.
        await vi.advanceTimersByTimeAsync(0);
        const replacement = sockets.at(-1);
        ready(replacement, { snapshots: true });
        expect(replacement.send.mock.calls.map(([data]) => JSON.parse(data))).toEqual([{ version: 1, t: 'hello', lastSeq: 7 }]);
    });

    it.each(['visible again', 'restored from history'])('resumes when network returned while the phone was away (%s)', async trigger => {
        const network = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        window.dispatchEvent(new Event('offline'));
        expect(sockets[0].close).toHaveBeenCalledOnce();
        const resume = trigger === 'visible again' ? () => visibility(false) : restored;

        visibility(true);
        resume();
        expect(issue).toHaveBeenCalledOnce();

        visibility(true);
        network.mockReturnValue(true); // Connectivity recovered while the page could not observe an online event.
        resume();
        expect(issue).toHaveBeenCalledTimes(2);
        window.dispatchEvent(new Event('online'));
        expect(issue).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(0);
        expect(sockets).toHaveLength(2);
    });

    function snapshot(fields) {
        sockets.at(-1).dispatchEvent(new MessageEvent('message', {
            data: JSON.stringify({ t: 'snapshot', version: 1, room: '#game-fixture', seq: 1, state: null, ...fields })
        }));
    }

    it('tries a fresh table while the browser reports offline and permits one retry after a confirmed snapshot', async () => {
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        vi.spyOn(Math, 'random').mockReturnValue(0);
        const scope = { room: '#game-new', ref: 'room-new', actor: 'actor-new' };
        client.start(scope);
        await vi.advanceTimersByTimeAsync(0);
        expect(issue).toHaveBeenCalledTimes(2);
        const prior = sockets.at(-1);
        ready(prior, { snapshots: true });
        snapshot({ phase: 'lobby', room: scope.room });

        issue.mockRejectedValueOnce(new TypeError('Network unavailable'));
        prior.readyState = WebSocket.CLOSED;
        prior.dispatchEvent(new CloseEvent('close', { code: 1006 }));
        await vi.advanceTimersByTimeAsync(300);
        expect(issue).toHaveBeenCalledTimes(3);

        // The old socket cannot replenish the attempt after its generation ended.
        snapshot({ phase: 'lobby', room: scope.room });
        client.start({ ...scope });
        await vi.advanceTimersByTimeAsync(20_000);
        expect(issue).toHaveBeenCalledTimes(3);
    });

    it('waits for online if a retry opens but never confirms the board while offline', async () => {
        sockets[0].dispatchEvent(new MessageEvent('message', {
            data: JSON.stringify({ t: 'match-state', version: 1, room: '#game-fixture', phase: 'lobby', state: null })
        }));
        const network = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        sockets[0].readyState = WebSocket.CLOSED;
        sockets[0].dispatchEvent(new CloseEvent('close', { code: 1006 }));
        await vi.advanceTimersByTimeAsync(550);
        expect(sockets).toHaveLength(2);
        ready(sockets[1]);
        await vi.advanceTimersByTimeAsync(20_000);
        expect(sockets[1].close).toHaveBeenCalledOnce();
        expect(issue).toHaveBeenCalledTimes(2);
        network.mockReturnValue(true);
        window.dispatchEvent(new Event('online'));
        await vi.advanceTimersByTimeAsync(0);
        expect(sockets).toHaveLength(3);
        expect(issue).toHaveBeenCalledTimes(3);
    });

    it('pauses even a synced table on an actual offline event, including automatic starts for the same scope', async () => {
        sockets[0].dispatchEvent(new MessageEvent('message', {
            data: JSON.stringify({ t: 'match-state', version: 1, room: '#game-fixture', phase: 'lobby', state: null })
        }));
        const network = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        window.dispatchEvent(new Event('offline'));
        expect(sockets[0].close).toHaveBeenCalledOnce();

        client.start({ room: '#game-fixture', ref: 'fixture' });
        restored();
        await vi.advanceTimersByTimeAsync(20_000);
        expect(issue).toHaveBeenCalledOnce();

        network.mockReturnValue(true);
        window.dispatchEvent(new Event('online'));
        await vi.advanceTimersByTimeAsync(0);
        expect(issue).toHaveBeenCalledTimes(2);
        expect(sockets).toHaveLength(2);
    });

    it.each(['admitted', 'denied', 'disconnected'])('retries an invalid cached table pass once despite a false offline hint (%s)', async outcome => {
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        vi.stubGlobal('HangoutBootstrap', { gameGuest: { tableId: 'fixture-table' } });
        const status = vi.fn();
        const onState = vi.fn();
        const key = 'gn:pass:fixture-table';
        localStorage.setItem(key, 'rejected-pass');
        try {
            client.stop();
            client = createGameNightMatchClient({ prefix: '/beta/arcade', onStatus: status, onState, onError: vi.fn() });
            client.start({ room: '#game-fixture', ref: 'fixture', actor: 'invited-guest' });
            await vi.advanceTimersByTimeAsync(0);
            const first = sockets.at(-1);
            ready(first, { snapshots: true });
            expect(JSON.parse(first.send.mock.calls[0][0])).toEqual({ t: 'hello', version: 1, lastSeq: 0, pass: 'rejected-pass' });

            if (outcome === 'admitted') localStorage.setItem(key, 'newer-pass-from-another-tab');
            first.dispatchEvent(new CloseEvent('close', { code: 4403, reason: 'table pass unavailable' }));
            expect(localStorage.getItem(key)).toBe(outcome === 'admitted' ? 'newer-pass-from-another-tab' : null);
            await vi.advanceTimersByTimeAsync(500);

            expect(issue).toHaveBeenCalledTimes(3); // Initial setup, invited guest, one fallback.
            const fallback = sockets.at(-1);
            expect(fallback).not.toBe(first);
            ready(fallback, { snapshots: true });
            expect(JSON.parse(fallback.send.mock.calls[0][0])).toEqual({ t: 'hello', version: 1, lastSeq: 0 });
            if (outcome === 'admitted') {
                snapshot({ phase: 'lobby', canOpen: true });
                expect(onState).toHaveBeenCalledOnce();
                expect(localStorage.getItem(key)).toBe('newer-pass-from-another-tab');
            } else if (outcome === 'denied') {
                fallback.dispatchEvent(new CloseEvent('close', { code: 4403, reason: 'room membership ended' }));
                expect(status).toHaveBeenLastCalledWith('unavailable', 'room');
            } else {
                fallback.dispatchEvent(new CloseEvent('close', { code: 1006 }));
                expect(status).toHaveBeenLastCalledWith('reconnecting');
            }
            await vi.advanceTimersByTimeAsync(30_000);
            expect(issue).toHaveBeenCalledTimes(3);
        } finally {
            localStorage.removeItem(key);
        }
    });

    it('reconnects an open but silent match socket without postponing the first sync deadline', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0);
        client.start({ room: '#game-fixture', ref: 'fixture' });
        await vi.advanceTimersByTimeAsync(0);
        const prior = sockets.at(-1);
        ready(prior, { snapshots: true });
        const state = { id: 'match-fixture', seat: 'b', match: {} };
        snapshot({ phase: 'playing', seq: 7, state });
        const tickets = issue.mock.calls.length;

        expect(client.send({ action: 'sync' })).toBe(true);
        await vi.advanceTimersByTimeAsync(7_500);
        expect(client.send({ action: 'sync' })).toBe(true); // Periodic polls must not restart the deadline.
        await vi.advanceTimersByTimeAsync(499);
        expect(prior.close).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(prior.close).toHaveBeenCalledOnce();
        expect(issue).toHaveBeenCalledTimes(tickets);

        await vi.advanceTimersByTimeAsync(300);
        expect(issue).toHaveBeenCalledTimes(tickets + 1);
        const replacement = sockets.at(-1);
        expect(replacement).not.toBe(prior);
        ready(replacement, { snapshots: true });
        expect(replacement.send.mock.calls.map(([data]) => JSON.parse(data))).toEqual([
            { version: 1, t: 'hello', lastSeq: 7 }
        ]);
    });

    it.each(['snapshot', 'match-error'])('keeps the current socket when a sync gets a %s reply', async reply => {
        client.start({ room: '#game-fixture', ref: 'fixture' });
        await vi.advanceTimersByTimeAsync(0);
        const socket = sockets.at(-1);
        ready(socket, { snapshots: true });
        snapshot({ phase: 'lobby', seq: 7 });
        const tickets = issue.mock.calls.length;
        expect(client.send({ action: 'sync' })).toBe(true);
        await vi.advanceTimersByTimeAsync(7_999);
        if (reply === 'snapshot') snapshot({ phase: 'lobby', seq: 7 });
        else socket.dispatchEvent(new MessageEvent('message', {
            data: JSON.stringify({ t: reply, reason: 'unavailable' })
        }));
        await vi.advanceTimersByTimeAsync(10_000);
        expect(socket.close).not.toHaveBeenCalled();
        expect(issue).toHaveBeenCalledTimes(tickets);
    });

    it.each([
        ['open', 'reused trigger', undefined, true],
        ['open', 'another control', undefined, false],
        ['join', 'hidden trigger', 'b', true],
        ['join', 'another control', 'b', false],
        ['join', 'hidden trigger', 'next', false]
    ])('recovers keyboard focus after %s with %s and seat %s', async (action, focusAfterSetup, seat, moveFocus) => {
        const stage = document.createElement('section');
        stage.id = 'chat-pane';
        stage.dataset.activityView = 'stage';
        stage.innerHTML = '<details open><summary>Chess</summary><button>Open Chess match</button><p role="status"></p></details><button>Room call</button>';
        document.body.append(stage);
        const panel = stage.querySelector('details');
        const trigger = panel.querySelector('button');
        const status = panel.querySelector('[role="status"]');
        const other = stage.lastElementChild;
        vi.spyOn(trigger, 'getClientRects').mockReturnValue([{}]);
        vi.spyOn(status, 'getClientRects').mockReturnValue([{}]);
        try {
            client.stop();
            client = createGameNightMatchClient({
                panel, resultStatus: status, prefix: '/beta/arcade', onStatus: vi.fn(), onError: vi.fn(),
                onState() {
                    if (action === 'open') {
                        // WebKit can retain focus on a briefly disabled, reused button.
                        trigger.textContent = 'Close waiting match';
                    } else {
                        trigger.hidden = true;
                        trigger.blur();
                    }
                    status.textContent = 'Your seat is confirmed.';
                }
            });
            client.start({ room: '#game-fixture', ref: 'fixture' });
            await vi.advanceTimersByTimeAsync(0);
            ready(sockets.at(-1), { snapshots: true });
            trigger.focus();
            expect(trigger.matches('button:focus-visible')).toBe(true);
            expect(client.send({ action, seat })).toBe(true);
            if (focusAfterSetup === 'another control') other.focus();

            const waiting = action === 'open';
            snapshot({ phase: waiting ? 'waiting' : 'playing',
                state: { id: 'match-fixture', seat: waiting ? 'w' : 'b', waiting } });
            const expectedFocus = moveFocus ? status : focusAfterSetup === 'another control' ? other : document.body;
            expect(document.activeElement).toBe(expectedFocus);
        } finally {
            stage.remove();
        }
    });

    it('tells a table view when a game is open but hidden, so it never says to wait for the host', async () => {
        client.start({ room: '#game-fixture', ref: 'fixture' });
        await vi.advanceTimersByTimeAsync(0);
        ready(sockets.at(-1), { snapshots: true });
        expect(client.matchOpen()).toBe(false);
        expect(client.matchUnavailable()).toBe(false);
        snapshot({ phase: 'lobby', currentMatchId: null });
        expect(client.matchOpen()).toBe(false);
        expect(client.matchUnavailable()).toBe(false);
        for (const phase of ['playing', 'finished']) {
            snapshot({ phase, currentMatchId: 'match-fixture' });
            expect(client.matchOpen()).toBe(true);
            expect(client.matchUnavailable()).toBe(false);
        }
        snapshot({ phase: 'unavailable', currentMatchId: null });
        expect(client.matchOpen()).toBe(false);
        expect(client.matchUnavailable()).toBe(true);
        expect(matchUnavailableText).toBe('This table isn\'t available from this invite. Ask the host for a fresh link.');
        snapshot({ phase: 'playing', currentMatchId: 'match-fixture', state: { seat: null, match: {} } });
        expect(client.matchOpen()).toBe(false);
        expect(client.matchUnavailable()).toBe(false);
    });

    it.each(['arcade-chess', 'arcade-crapeights', 'arcade-turdrummy', 'arcade-turdspades', 'arcade-turdjack'])(
        'checks for a hidden game before the waiting-for-host copy in %s', async view => {
            const { readFileSync } = await import('node:fs');
            const source = readFileSync(`r/45662413410ed051/lobby/${view}.mjs`, 'utf8');
            const unavailable = source.indexOf('!model && client.matchUnavailable()');
            const hidden = source.indexOf('} else if (!model && client.matchOpen()) {');
            const waiting = source.indexOf('Waiting for the host to open');
            expect(unavailable).toBeGreaterThan(-1);
            expect(hidden).toBeGreaterThan(unavailable);
            expect(waiting).toBeGreaterThan(hidden);
            expect(source.slice(unavailable, hidden)).toContain('matchUnavailableText');
            expect(source.slice(hidden, waiting)).toContain('matchHiddenText');
        });

    it.each([
        ['open Hang Out', { openDemo: true }, 'Your Hang Out session ended. Reload this page to rejoin.'],
        ['an invited player', { gameGuest: { tableId: 'fixture-table' } }, 'Your Game Night session ended. Reopen the invitation that brought you here.'],
        ['the private beta', {}, 'Sign in to the private beta again, then return to this room.']
    ])('shows the appropriate session recovery for %s', async (_entry, bootstrap, instruction) => {
        vi.stubGlobal('HangoutBootstrap', bootstrap);
        const status = vi.fn();
        client.stop();
        client = createGameNightMatchClient({ prefix: '/beta/arcade', onStatus: status, onState: vi.fn(), onError: vi.fn() });
        issue.mockResolvedValueOnce(new Response(null, { status: 401 }));
        client.start({ room: '#game-fixture', ref: 'fixture' });
        await vi.advanceTimersByTimeAsync(0);
        const [state, reason] = status.mock.calls.at(-1);
        expect(state).toBe('unavailable');
        expect(matchConnectionErrors[reason]).toBe(instruction);
        expect(sockets).toHaveLength(1); // Only the initial setup reached the match socket.
    });

    it('waits for room membership before refreshing a match ticket, even on page restore', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0);
        let admitted = true;
        const identity = { actor: 'phone', room: '#game-fixture', ref: 'fixture' };
        client.start({ ...identity, isCurrent: () => admitted });
        await vi.advanceTimersByTimeAsync(0);
        const current = sockets.at(-1);
        ready(current, { snapshots: true });
        snapshot({ phase: 'lobby' });
        const requests = issue.mock.calls.length;
        const opened = sockets.length;
        admitted = false;
        current.dispatchEvent(new CloseEvent('close', { code: 4403, reason: 'room membership ended' }));
        await vi.advanceTimersByTimeAsync(500);
        restored();
        await vi.advanceTimersByTimeAsync(1200);
        expect(issue).toHaveBeenCalledTimes(requests);
        expect(sockets).toHaveLength(opened);

        admitted = true;
        await vi.advanceTimersByTimeAsync(2500);
        expect(issue).toHaveBeenCalledTimes(requests + 1);
        expect(JSON.parse(issue.mock.calls.at(-1)[1].body)).toEqual(identity);
        expect(sockets).toHaveLength(opened + 1);
    });

    it('discards a pending grant after lobby loss and cancels its retry on a seat change', async () => {
        let admitted = true;
        const identity = { actor: 'phone', room: '#game-fixture', ref: 'fixture' };
        const opened = sockets.length;
        client.start({ ...identity, isCurrent: () => admitted });
        const requests = issue.mock.calls.length;
        admitted = false;
        await vi.advanceTimersByTimeAsync(0);
        expect(sockets).toHaveLength(opened);
        client.start({ ...identity, actor: 'new-phone', isCurrent: () => true });
        await vi.advanceTimersByTimeAsync(0);
        ready(sockets.at(-1), { snapshots: true });
        snapshot({ phase: 'lobby' });
        await vi.advanceTimersByTimeAsync(12000);
        expect(issue).toHaveBeenCalledTimes(requests + 1);
        expect(JSON.parse(issue.mock.calls.at(-1)[1].body).actor).toBe('new-phone');
        expect(sockets).toHaveLength(opened + 1);
    });

    it.each([0, 0.999])('retries a room refusal during recovery at jitter %s', async jitter => {
        vi.spyOn(Math, 'random').mockReturnValue(jitter);
        const status = vi.fn();
        client.stop();
        client = createGameNightMatchClient({ prefix: '/beta/arcade', onStatus: status, onState: vi.fn(), onError: vi.fn() });
        client.start({ room: '#game-fixture', ref: 'fixture' });
        await vi.advanceTimersByTimeAsync(0);
        const current = sockets.at(-1);
        ready(current);
        current.dispatchEvent(new MessageEvent('message', {
            data: JSON.stringify({ t: 'match-state', version: 1, room: '#game-fixture', state: { id: 'match-1', seat: 'b', match: {} } })
        }));
        const before = sockets.length;
        issue.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Room membership required.' }), { status: 403 }));
        current.dispatchEvent(new CloseEvent('close', { code: 4403, reason: 'room membership ended' }));
        expect(status).toHaveBeenLastCalledWith('reconnecting');
        expect(status).not.toHaveBeenCalledWith('unavailable', 'room');
        const tickets = issue.mock.calls.length;
        // The first retry fires at 300–500 ms. The second cannot fire before 900 ms.
        await vi.advanceTimersByTimeAsync(500);
        expect(issue).toHaveBeenCalledTimes(tickets + 1);
        expect(sockets).toHaveLength(before);
        expect(status).toHaveBeenLastCalledWith('reconnecting');
        expect(status).not.toHaveBeenCalledWith('unavailable', 'room');

        await vi.advanceTimersByTimeAsync(1_000);
        expect(issue).toHaveBeenCalledTimes(tickets + 2);
        expect(sockets).toHaveLength(before + 1);
    });

    it('cancels a pending match retry when the lobby stops a seated match', async () => {
        const socket = sockets[0];
        socket.dispatchEvent(new MessageEvent('message', {
            data: JSON.stringify({
                t: 'match-state', version: 1, room: '#game-fixture',
                state: { id: 'match-1', seat: 'b', match: {} }
            })
        }));
        socket.dispatchEvent(new CloseEvent('close', { code: 4403, reason: 'room membership ended' }));
        const tickets = issue.mock.calls.length;
        client.stop();
        await vi.advanceTimersByTimeAsync(20_000);
        expect(issue).toHaveBeenCalledTimes(tickets);
        expect(sockets).toHaveLength(1);
    });

    it.each(['playing', 'finished', 'unavailable'])(
        'ends a room refusal when the only snapshot was %s with no board access', async phase => {
            const status = vi.fn();
            client.stop();
            client = createGameNightMatchClient({ prefix: '/beta/arcade', onStatus: status, onState: vi.fn(), onError: vi.fn() });
            client.start({ room: '#game-fixture', ref: 'fixture' });
            await vi.advanceTimersByTimeAsync(0);
            const current = sockets.at(-1);
            ready(current, { snapshots: true });
            snapshot({ phase, currentMatchId: phase === 'unavailable' ? null : 'match-fixture' });
            const tickets = issue.mock.calls.length;
            current.dispatchEvent(new CloseEvent('close', { code: 4403, reason: 'room membership ended' }));
            expect(status).toHaveBeenLastCalledWith('unavailable', 'room');
            await vi.advanceTimersByTimeAsync(10_000);
            expect(issue).toHaveBeenCalledTimes(tickets);
        }
    );

    it('still retries a room refusal after a confirmed lobby followed by a hidden board', async () => {
        const status = vi.fn();
        client.stop();
        client = createGameNightMatchClient({ prefix: '/beta/arcade', onStatus: status, onState: vi.fn(), onError: vi.fn() });
        client.start({ room: '#game-fixture', ref: 'fixture' });
        await vi.advanceTimersByTimeAsync(0);
        const current = sockets.at(-1);
        ready(current, { snapshots: true });
        snapshot({ phase: 'lobby', currentMatchId: null });
        snapshot({ phase: 'playing', currentMatchId: 'match-fixture' });
        const tickets = issue.mock.calls.length;
        current.dispatchEvent(new CloseEvent('close', { code: 4403, reason: 'room membership ended' }));
        expect(status).toHaveBeenLastCalledWith('reconnecting');
        await vi.advanceTimersByTimeAsync(600);
        expect(issue).toHaveBeenCalledTimes(tickets + 1);
    });

    it('still ends a 4403 that arrives before any table view', async () => {
        const status = vi.fn();
        client.stop();
        client = createGameNightMatchClient({ prefix: '/beta/arcade', onStatus: status, onState: vi.fn(), onError: vi.fn() });
        client.start({ room: '#game-fixture', ref: 'fixture' });
        await vi.advanceTimersByTimeAsync(0);
        const before = sockets.length;
        ready(sockets.at(-1));
        sockets.at(-1).dispatchEvent(new CloseEvent('close', { code: 4403, reason: 'table pass unavailable' }));
        expect(status).toHaveBeenCalledWith('unavailable', 'room');
        await vi.advanceTimersByTimeAsync(10_000);
        expect(sockets).toHaveLength(before);
    });

    it('keeps trying to reconnect with a capped wait while the page is visible', async () => {
        const status = vi.fn();
        client.stop();
        client = createGameNightMatchClient({ prefix: '/beta/arcade', onStatus: status, onState: vi.fn(), onError: vi.fn() });
        client.start({ room: '#game-fixture', ref: 'fixture' });
        await vi.advanceTimersByTimeAsync(0);
        const delays = [];
        const timeout = vi.spyOn(globalThis, 'setTimeout');
        for (let attempt = 0; attempt < 12; attempt++) {
            const before = sockets.length;
            timeout.mockClear();
            sockets.at(-1).dispatchEvent(new CloseEvent('close', { code: 1006 }));
            expect(status).toHaveBeenLastCalledWith('reconnecting');
            delays.push(timeout.mock.calls.at(-1)[1]);
            await vi.advanceTimersByTimeAsync(delays.at(-1));
            expect(sockets).toHaveLength(before + 1);
        }
        expect(status).not.toHaveBeenCalledWith('unavailable', undefined);
        expect(Math.max(...delays)).toBeLessThanOrEqual(10_000);
        expect(delays.at(-1)).toBeGreaterThanOrEqual(7_500);
        expect(delays[0]).toBeLessThan(1_000);
    });

    it('waits while the page is hidden and reconnects when it is shown again', async () => {
        visibility(true);
        sockets[0].dispatchEvent(new CloseEvent('close', { code: 1006 }));
        await vi.advanceTimersByTimeAsync(3_000);
        expect(sockets).toHaveLength(1);
        expect(issue).toHaveBeenCalledTimes(1);
        visibility(false);
        await vi.advanceTimersByTimeAsync(0);
        expect(sockets).toHaveLength(2);
    });

    describe('rematch frame', () => {
        let onRematch, current;
        const sent = () => current.send.mock.calls.map(([data]) => JSON.parse(data));
        const frame = data => current.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) }));
        beforeEach(async () => {
            onRematch = vi.fn();
            client.stop();
            client = createGameNightMatchClient({ prefix: '/beta/arcade', onStatus: vi.fn(), onState: vi.fn(), onError: vi.fn(), onRematch });
            client.start({ room: '#game-fixture', ref: 'fixture' });
            await vi.advanceTimersByTimeAsync(0);
            current = sockets.at(-1);
            ready(current, { snapshots: true });
            frame({ t: 'snapshot', version: 1, room: '#game-fixture', seq: 4, phase: 'finished', currentMatchId: 'match-one',
                state: { id: 'match-one', seat: 'w', match: { result: { winner: 'w' } } } });
            current.send.mockClear();
        });

        it('follows the new match when its snapshot arrives', async () => {
            frame({ t: 'rematch', matchId: 'match-two' });
            expect(onRematch).toHaveBeenCalledExactlyOnceWith('match-two');
            frame({ t: 'snapshot', version: 1, room: '#game-fixture', seq: 5, phase: 'playing', currentMatchId: 'match-two',
                state: { id: 'match-two', seat: 'b', match: {} } });
            await vi.advanceTimersByTimeAsync(5_000);
            expect(sent()).toEqual([]);
        });

        it('asks for the new match when its snapshot does not arrive', async () => {
            frame({ t: 'rematch', matchId: 'match-two' });
            await vi.advanceTimersByTimeAsync(1_500);
            expect(sent()).toEqual([{ version: 1, action: 'sync' }]);
        });

        it('ignores a malformed rematch frame and one for the match already shown', async () => {
            frame({ t: 'rematch', matchId: 7 });
            frame({ t: 'rematch', matchId: 'match-one' });
            await vi.advanceTimersByTimeAsync(5_000);
            expect(onRematch).not.toHaveBeenCalled();
            expect(sent()).toEqual([]);
        });
    });

    function matchState(state) {
        sockets.at(-1).dispatchEvent(new MessageEvent('message', {
            data: JSON.stringify({ t: 'match-state', version: 1, room: '#game-fixture', state })
        }));
    }

    function fakeWakeLock() {
        const locks = [];
        const request = vi.fn(async () => {
            const lock = new EventTarget();
            lock.release = vi.fn(async () => lock.dispatchEvent(new Event('release')));
            locks.push(lock);
            return lock;
        });
        Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
        return { request, locks };
    }

    it('keeps the screen awake only for a seated match', async () => {
        const { request, locks } = fakeWakeLock();
        try {
            matchState({ seat: 'w', match: null });
            matchState({ seat: null, match: {} });
            expect(request).not.toHaveBeenCalled();

            matchState({ seat: 'w', match: {} });
            await vi.advanceTimersByTimeAsync(0);
            expect(request).toHaveBeenCalledExactlyOnceWith('screen');

            visibility(true);
            expect(locks[0].release).toHaveBeenCalledTimes(1);
            visibility(false);
            await vi.advanceTimersByTimeAsync(0);
            expect(request).toHaveBeenCalledTimes(2);

            matchState({ seat: 'w', match: { result: { winner: 'w' } } });
            expect(locks[1].release).toHaveBeenCalledTimes(1);
            matchState({ seat: 'w', match: {} });
            await vi.advanceTimersByTimeAsync(0);
            client.stop();
            expect(locks[2].release).toHaveBeenCalledTimes(1);
        } finally { delete navigator.wakeLock; }
    });

    it('retries a pending wake lock denied during a hide and return', async () => {
        const { request, locks } = fakeWakeLock();
        let reject;
        request.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
        try {
            matchState({ seat: 'w', match: {} });
            visibility(true);
            visibility(false);
            expect(request).toHaveBeenCalledTimes(1);
            reject(new DOMException('Document became hidden', 'NotAllowedError'));
            await vi.advanceTimersByTimeAsync(0);
            expect(request).toHaveBeenCalledTimes(2);
            expect(locks).toHaveLength(1);
            client.stop();
            expect(locks[0].release).toHaveBeenCalledOnce();
        } finally { delete navigator.wakeLock; }
    });

    it('releases a wake lock that arrives after leaving', async () => {
        const { request } = fakeWakeLock();
        const lock = new EventTarget();
        lock.release = vi.fn(async () => {});
        let resolve;
        request.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
        try {
            matchState({ seat: 'w', match: {} });
            client.stop();
            expect(request).toHaveBeenCalledTimes(1);
            resolve(lock);
            await vi.advanceTimersByTimeAsync(0);
            expect(lock.release).toHaveBeenCalledTimes(1);
        } finally { delete navigator.wakeLock; }
    });

    it('keeps the returned ticket through an upgrade that has not sent match-ready', async () => {
        restored();
        await vi.advanceTimersByTimeAsync(0);
        expect(sockets).toHaveLength(2);
        expect(sockets[1].readyState).toBe(0);
        restored();
        expect(issue).toHaveBeenCalledTimes(2);
        expect(sockets[1].close).not.toHaveBeenCalled();
        ready(sockets[1]);
        expect(sockets[1].send).toHaveBeenCalledTimes(1);
    });
});
