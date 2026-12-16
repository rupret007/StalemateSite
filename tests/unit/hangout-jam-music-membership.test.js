// @vitest-environment node
import { expect, it } from 'vitest';
import { createLobby } from '../../hangout-worker/src/lobby-core.mjs';
import { HangoutLobby } from '../../hangout-worker/src/lobby-do.mjs';

const room = '#jam-fixture';
const endpoint = 'https://lobby/internal/jam-music';
const sid = id => 'test-session-0000-' + id;
const request = (value, headers = {}, url = endpoint) => new Request(url, {
    method: 'POST', body: JSON.stringify(value), headers: { 'Content-Type': 'application/json', ...headers }
});

// Drive the real core and DO handler. Only the WS transport and the remote
// session registry are fakes, so revocation can race a membership renewal.
async function setup() {
    const sockets = new Map(), events = [], writes = [];
    const registry = { fetch: async () => new Response(null, { status: 200 }) };
    const env = {
        HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_BETA_MODE: 'protected', HANGOUT_OPEN: '1',
        HANGOUT_HMAC_KEY: 'fixture-'.repeat(5), HANGOUT_REHEARSAL_PUBLIC_KEY: 'B'.repeat(42) + 'A',
        LOBBY: {}, BETA_SESSIONS: { idFromName: id => id, get: () => registry }
    };
    const engine = createLobby({
        openGuestDemo: true, send: (actor, frame) => events.push([actor, frame]),
        persist: (key, value) => writes.push([key, value])
    });
    const lobby = Object.assign(Object.create(HangoutLobby.prototype), {
        env, engine, closedSockets: new WeakSet(), pendingClosed: new Map(), evidenceStorage: 'ready',
        state: { getWebSockets: id => id ? [sockets.get(id)] : [...sockets.values()] }
    });
    const cmd = (id, name, args = [], ch = room) => engine.message(id, JSON.stringify({
        t: 'cmd', name, args, ch, ...(name === 'kick' ? { personNamed: true } : {})
    }));
    for (const id of ['host', 'guest', 'other']) {
        const identity = {
            id, dev: 'dev-' + id, iph: 'iph-' + id, betaSid: sid(id), role: 'fan',
            betaInviteVersion: '1', expiresAt: Date.now() + 600000
        };
        sockets.set(id, { identity, readyState: 1, deserializeAttachment: () => identity });
        await engine.connect(identity);
        await engine.message(id, JSON.stringify({ t: 'hello', nick: 'Test' + id, age13: true }));
        if (id !== 'other') await cmd(id, 'join', [room]);
    }
    const check = (id, name = room) => lobby.fetch(request({ sid: sid(id), room: name }));
    return { lobby, engine, sockets, cmd, check, registry, env, events, writes };
}

it('scopes music to one current Jam incarnation, including when room talk is paused', async () => {
    const { check, cmd, engine, events, writes } = await setup();
    const first = await check('host');
    expect(first.status).toBe(200);
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    const value = await first.json();
    expect(value).toEqual({ scope: expect.stringMatching(/^[0-9a-f]{64}$/) });
    const ref = engine._debug.channels.get(room).keepRef;
    await engine.message('host', JSON.stringify({ t: 'cmd', name: 'jamlink', ch: room, args: ['audio', 'music'], roomInstance: ref }));
    expect(engine._debug.channels.get(room).jam.audioMode).toBe('music');
    expect(await (await check('guest')).json()).toEqual(value);
    expect((await check('other')).status).toBe(403);
    await cmd('host', 'join', ['#jam-second']);
    const other = await check('host', '#jam-second');
    expect(other.status).toBe(200);
    expect(await other.json()).not.toEqual(value);
    await cmd('host', 'close');
    expect((await check('host')).status).toBe(403);
    await cmd('host', 'join', [room]);
    const recreated = await check('host');
    expect(recreated.status).toBe(200);
    expect(await recreated.json()).not.toEqual(value);
    expect((await check('guest')).status).toBe(403);
    expect(JSON.stringify({ events, writes })).not.toContain(value.scope);
});

it('rejects a kicked musician before renewing the lease', async () => {
    const { check, cmd } = await setup();
    expect((await check('guest')).status).toBe(200);
    await cmd('host', 'kick', ['Testguest']);
    expect((await check('guest')).status).toBe(403);
    expect((await check('host')).status).toBe(200);
});

it('rejects mismatched socket identity and checks the session before every renewal', async () => {
    const { lobby, registry, check, sockets } = await setup();
    expect((await check('guest')).status).toBe(200);
    const socket = sockets.get('guest');
    socket.readyState = 2;
    expect((await check('guest')).status).toBe(403);
    socket.readyState = 1;
    socket.identity.gameGuest = {};
    expect((await check('guest')).status).toBe(403);
    delete socket.identity.gameGuest;
    socket.identity.betaInviteVersion = '2';
    expect((await check('guest')).status).toBe(403);
    socket.identity.betaInviteVersion = '1';
    registry.fetch = async () => new Response(null, { status: 403 });
    expect((await check('guest')).status).toBe(403);
    registry.fetch = async () => { throw Error('Registry offline'); };
    expect((await check('guest')).status).toBe(403);
    registry.fetch = async () => new Response(null, { status: 200 });
    lobby.closedSockets.add(socket);
    expect((await check('guest')).status).toBe(403);
});

it('does not return a stale scope if the room changes during session revalidation', async () => {
    const { check, registry, cmd } = await setup();
    registry.fetch = async () => {
        await cmd('host', 'close');
        await cmd('host', 'join', [room]);
        return new Response(null, { status: 200 });
    };
    expect((await check('host')).status).toBe(403);
});

it('requires live strict-authority bindings and respects the current room safety state', async () => {
    const { lobby, sockets, check, engine } = await setup();
    lobby.authorityMode = true;
    lobby.authority = { validate: async () => true };
    lobby.liveBindings = new Map();
    expect((await check('host')).status).toBe(403);
    lobby.liveBindings.set('host', { ...sockets.get('host').identity });
    expect((await check('host')).status).toBe(200);
    const { conns, net } = engine._debug;
    net.shield = true;
    expect((await check('host')).status).toBe(403);
    net.shield = false;
    net.mutes['dev-host'] = Date.now() + 60000;
    expect((await check('host')).status).toBe(403);
    delete net.mutes['dev-host'];
    conns.get('guest').blocks.add('dev-host');
    expect((await check('host')).status).toBe(403);
    conns.get('guest').blocks.clear();
    lobby.authority.validate = async () => false;
    expect((await check('host')).status).toBe(403);
});

it('refuses non-internal, malformed, disabled and non-Jam requests', async () => {
    const { lobby, check, env, engine } = await setup();
    const value = { sid: sid('host'), room };
    for (const req of [
        new Request(endpoint), request(value, { Origin: 'https://example.test' }),
        request(value, {}, 'https://example.test/internal/jam-music'),
        request(value, {}, endpoint + '?sid=fake'), request(value, { 'Content-Type': 'text/plain' }),
        request({ ...value, scope: 'spoofed' }), request({ ...value, room: '#Jam-fixture' }),
        request({ ...value, room: '#lobby' }), request({ ...value, sid: ['not-a-session'] })
    ]) expect((await lobby.fetch(req)).ok).toBe(false);
    for (const [key, disabled] of [['HANGOUT_OPEN', '0'], ['HANGOUT_OPEN_GUEST_DEMO', '0'],
        ['HANGOUT_BETA_MODE', ''], ['HANGOUT_REHEARSAL_PUBLIC_KEY', ''], ['HANGOUT_PARTICIPATION_AUTHORITY', 'c3-v1']]) {
        const original = env[key];
        env[key] = disabled;
        expect((await check('host')).status).toBe(404);
        env[key] = original;
    }
    engine._debug.channels.get(room).kind = 'chat';
    expect((await check('host')).status).toBe(403);
});

it('ties Jam camera eligibility to the current device and camera mode', async () => {
    const { lobby, engine } = await setup();
    const device = 'a'.repeat(22);
    const channel = engine._debug.channels.get(room);
    const check = () => lobby.fetch(request({ sid: sid('host'), room }, { 'X-Jam-Camera-Device': device }));
    expect((await check()).status).toBe(403);
    engine._debug.conns.get('host').dev = device;
    expect((await check()).status).toBe(200);
    channel.modes.C = false;
    expect((await check()).status).toBe(403);
    expect((await lobby.fetch(request({ sid: sid('host'), room }))).status).toBe(200);
});
