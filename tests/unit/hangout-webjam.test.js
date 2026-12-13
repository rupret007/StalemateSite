import { describe, expect, it } from 'vitest';
import { createLobby, validJamulusAddress, validWebjamInvitation } from '../../hangout-worker/src/lobby-core.mjs';

const LINK = 'webjam://join?v=3&r=direct-stun&i=opaque-fixture-only';
const INVITATION = `Join beta rehearsal on WebJam:\nKeep this room open.\nOpen WebJam, choose Join, then paste this full invitation.\n${LINK}\nwebjam-signal:V0pTRQ${'x'.repeat(3000)}`;
const NATIVE_ADDRESS = 'rehearsal.example.test:22124';

function harness({ openGuestDemo = false, now, webJoinOrigins = [], bandJamulusServer } = {}) {
    const messages = [], writes = [], ai = [];
    const lobby = createLobby({ openGuestDemo, bandJamulusServer, now, limits: { webJoinOrigins }, send: (id, message) => messages.push({ id, message }), persist: (kind, value) => writes.push({ kind, value }), reviewPublicText: (value) => ai.push(value) });
    const command = (id, name, args, ch = '#jam-fixture') => lobby.message(id, JSON.stringify({ t: 'cmd', ch, name, args }));
    for (const [id, nick] of [['host', 'JamHost'], ['guest', 'JamGuest']]) {
        lobby.connect({ id, dev: `dev-${id}`, iph: `ip-${id}`, betaSid: `local-${id}`, role: 'fan' });
        lobby.message(id, JSON.stringify({ t: 'hello', nick, age13: true }));
    }
    command('host', 'join', ['#jam-fixture']); lobby.message('host', JSON.stringify({ t: 'cmd', name: 'invite', args: ['JamGuest'], ch: '#jam-fixture', personNamed: true })); command('guest', 'join', ['#jam-fixture']);
    return { lobby, command, messages, writes, ai };
}

describe('native Jamulus handoff', () => {
    it.each([
        ['[2001:db8::a]:22124', '[2001:0db8:0:0:0:0:0:A]:22124', true],
        ['[2001:db8::a]:22124', '[2001:db8::a]:22125', false],
        ['[2001:db8::a]:22124', '[2001:db8::b]:22124', false],
        ['music.example.test:22124', 'MUSIC.example.test', true],
        ['music.example.test', 'music.example.test:22124', true],
        ['music.example.test', 'music.example.test:80', false],
        ['music.example.test:80', 'music.example.test:00080', true],
    ])('marks the shared mixer %s when offered manually as %s (shared: %s)', (configured, address, shared) => {
        const { lobby, messages } = harness({ bandJamulusServer: configured });
        const ch = '#jam-fixture', roomInstance = lobby._debug.channels.get(ch).keepRef;
        lobby.message('host', JSON.stringify({ t: 'cmd', ch, name: 'jamlink', args: ['jamulus', address], roomInstance }));
        const jam = messages.filter(row => row.id === 'guest' && row.message.t === 'chan' && row.message.ch.name === ch).at(-1).message.ch.jam;
        expect(jam.nativeAddress).toBe(address);
        expect(jam.bandServer).toBe(shared ? true : undefined);
        expect(jam.bandServerAvailable).toBeUndefined();
    });
    it('lets a host offer the shared band mixer explicitly without changing room talk', () => {
        const server = 'music.example.test:22124', room = '#jam-fixture';
        const { lobby, messages, writes } = harness({ bandJamulusServer: server });
        const ref = lobby._debug.channels.get(room).keepRef;
        const jam = id => messages.filter(row => row.id === id && row.message.t === 'chan' && row.message.ch.name === room).at(-1).message.ch.jam;
        const select = (id, args, roomInstance = ref) => lobby.message(id, JSON.stringify({ t: 'cmd', ch: room, name: 'jamlink', args, roomInstance }));
        expect(jam('host').bandServerAvailable).toBe(true);
        expect(jam('guest').bandServerAvailable).toBeUndefined();
        expect(JSON.stringify(messages)).not.toContain(server);
        select('guest', ['band']);
        select('host', ['band'], 'old-room-instance');
        select('host', ['band', 'substitute.example.test']);
        expect(jam('guest').nativeAddress).toBeUndefined();
        select('host', ['band']);
        expect(jam('guest')).toMatchObject({ nativeAddress: server, bandServer: true });
        expect(jam('guest').audioMode).toBeUndefined();
        expect(JSON.stringify({ writes, log: lobby.modlog, snapshot: lobby.roomSnapshot() })).not.toContain(server);
        select('host', ['jamulus', 'other.example.test:22125']);
        expect(jam('guest').bandServer).toBeUndefined();
        select('host', ['jamulus', server]);
        expect(jam('guest').bandServer).toBe(true);
        select('host', ['jamulus', '']);
        expect(jam('guest').nativeAddress).toBeUndefined();
    });
    it.each([undefined, 'https://music.example.test/token'])('leaves the manual handoff working when the band mixer configuration is absent or invalid', configured => {
        const { lobby, messages } = harness({ bandJamulusServer: configured });
        const room = '#jam-fixture', roomInstance = lobby._debug.channels.get(room).keepRef;
        const select = args => lobby.message('host', JSON.stringify({ t: 'cmd', ch: room, name: 'jamlink', args, roomInstance }));
        const jam = () => messages.filter(row => row.id === 'host' && row.message.t === 'chan' && row.message.ch.name === room).at(-1).message.ch.jam;
        expect(jam().bandServerAvailable).toBeUndefined();
        select(['jamulus', 'my-mixer.example.test']);
        select(['band']);
        expect(messages.at(-1).message).toMatchObject({ t: 'jamulus-result', status: 'unavailable' });
        expect(jam().nativeAddress).toBe('my-mixer.example.test');
    });

    it.each(['music.example.test', 'music.example.test:22124', '192.0.2.10:22124', '[2001:db8::a]:22124'])(
        'accepts the plain server address %s', (address) => {
            expect(validJamulusAddress(' ' + address + ' ')).toBe(address);
        }
    );

    it.each(['https://music.example.test', 'host/path', 'name@host', 'host?token=abc', 'host:0', 'host:65536', '[abcd:::ef]:22124', 'host\nother'])(
        'rejects a malformed or credential-bearing address %s', (address) => {
            expect(validJamulusAddress(address)).toBe('');
        }
    );

    it('shares only to room members, leaves snapshots clean, and retires the address when its host leaves', () => {
        const { lobby, command, messages, writes } = harness();
        lobby.connect({ id: 'visitor', dev: 'dev-visitor', iph: 'ip-visitor', role: 'fan' });
        lobby.message('visitor', JSON.stringify({ t: 'hello', nick: 'OtherGuest', age13: true }));
        const room = '#jam-fixture';
        const ref = lobby._debug.channels.get(room).keepRef;
        const address = NATIVE_ADDRESS;
        const update = (id, value, roomInstance = ref) => lobby.message(id, JSON.stringify({
            t: 'cmd', ch: room, name: 'jamlink', args: ['jamulus', value], roomInstance
        }));
        const addressFor = id => messages.filter(row => row.id === id && row.message.t === 'chan'
            && row.message.ch.name === room).at(-1)?.message.ch.jam?.nativeAddress;
        update('host', address, '01'.repeat(16));
        expect(addressFor('guest')).toBeUndefined();
        update('guest', address);
        expect(addressFor('guest')).toBeUndefined();
        update('host', address);
        expect(addressFor('guest')).toBe(address);
        expect(addressFor('visitor')).toBeUndefined();
        expect(JSON.stringify({ rooms: lobby.roomSnapshot(), sessions: lobby.sessionSnapshot(), writes, log: lobby.modlog })).not.toContain(address);
        update('host', 'https://music.example.test');
        expect(messages.at(-1)).toMatchObject({ id: 'host', message: { t: 'jamulus-result', status: 'invalid' } });
        expect(addressFor('guest')).toBe(address);
        update('host', '');
        expect(addressFor('guest')).toBeUndefined();
        update('host', address);
        // Native rehearsal audio and in-room conversation still switch independently.
        lobby.message('host', JSON.stringify({ t: 'cmd', ch: room, name: 'jamlink', args: ['audio', 'music'], roomInstance: ref }));
        expect(messages.filter(row => row.id === 'guest' && row.message.t === 'chan').at(-1).message.ch.jam.audioMode).toBe('music');
        command('host', 'part', []);
        expect(addressFor('guest')).toBeUndefined();
    });
});

describe.each([false, true])('Jam audio after a handoff changes (open demo: %s)', openGuestDemo => {
    function setupAudio() {
        const { lobby, command, messages } = harness({ openGuestDemo });
        const room = '#jam-fixture';
        const ref = lobby._debug.channels.get(room).keepRef;
        const update = (kind, value) => lobby.message('host', JSON.stringify({
            t: 'cmd', ch: room, name: 'jamlink', args: [kind, value], roomInstance: ref
        }));
        const state = () => messages.filter(({ id, message }) =>
            id === 'guest' && message.t === 'chan' && message.ch.name === room).at(-1).message.ch.jam;
        const voice = () => lobby.mediaActor({ actor: 'guest', room, ref });
        return { lobby, command, room, ref, update, state, voice };
    }

    it.each(['remove', 'leave', 'disconnect'])('makes talk available when the only native address is removed by %s', action => {
        const { lobby, command, room, ref, update, state, voice } = setupAudio();
        lobby.message('guest', JSON.stringify({ t: 'cam', ch: room, on: true, adult18: true, roomInstance: ref }));
        const guestCamera = () => lobby._debug.conns.get('guest').cams.has(room);
        expect(guestCamera()).toBe(true);
        update('jamulus', NATIVE_ADDRESS);
        update('audio', 'music');
        expect(state()).toMatchObject({ nativeAddress: NATIVE_ADDRESS, audioMode: 'music' });
        expect(voice()).toBeNull();

        if (action === 'remove') update('jamulus', '');
        if (action === 'leave') command('host', 'part', []);
        if (action === 'disconnect') lobby.disconnect('host');

        expect(state().nativeAddress).toBeUndefined();
        expect(state().audioMode).toBeUndefined();
        expect(voice()).toMatchObject({ audioOnly: true });
        expect(guestCamera()).toBe(true);

        if (action === 'disconnect') {
            lobby.connect({ id: 'host-returned', dev: 'dev-host', iph: 'ip-host', role: 'fan' });
            lobby.message('host-returned', JSON.stringify({ t: 'hello', nick: 'JamHost', age13: true }));
            command('host-returned', 'join', [room]);
            expect(state().nativeAddress).toBeUndefined();
            lobby.message('host-returned', JSON.stringify({
                t: 'cmd', ch: room, name: 'jamlink', args: ['jamulus', NATIVE_ADDRESS], roomInstance: ref
            }));
            expect(state().nativeAddress).toBe(NATIVE_ADDRESS);
            expect(voice()).toMatchObject({ audioOnly: true });
        }
    });

    it('keeps music selected while a native address remains, then makes talk available after removing it', () => {
        const { command, update, state, voice } = setupAudio();
        update('jamulus', NATIVE_ADDRESS);
        command('host', 'jamlink', ['invitation', INVITATION]);
        update('audio', 'music');
        command('host', 'jamlink', ['clear']);

        expect(state()).toMatchObject({ nativeAddress: NATIVE_ADDRESS, invitation: '', audioMode: 'music' });
        expect(voice()).toBeNull();
        update('jamulus', '');
        expect(voice()).toMatchObject({ audioOnly: true });
    });

    it('keeps music selected while a WebJam invitation remains, then makes talk available after clearing it', () => {
        const { command, update, state, voice } = setupAudio();
        update('jamulus', NATIVE_ADDRESS);
        command('host', 'jamlink', ['invitation', INVITATION]);
        update('audio', 'music');
        update('jamulus', '');

        expect(state().nativeAddress).toBeUndefined();
        expect(state()).toMatchObject({ invitation: INVITATION, audioMode: 'music' });
        expect(voice()).toBeNull();
        command('host', 'jamlink', ['clear']);
        expect(state().invitation).toBe('');
        expect(voice()).toMatchObject({ audioOnly: true });
    });

    it('stays in talk mode after shielding even if a pending host audio change arrives', () => {
        const { lobby, command, update, state, voice } = setupAudio();
        lobby.connect({ id: 'operator', dev: 'operator-device', iph: 'operator-ip', role: 'owner', admin: true });
        lobby.message('operator', JSON.stringify({ t: 'hello', nick: 'Reviewer', age13: true }));
        update('jamulus', NATIVE_ADDRESS);
        command('host', 'jamlink', ['invitation', INVITATION]);
        update('audio', 'music');

        command('operator', 'shield', [], '#stalemate');
        expect(state()).toMatchObject({ invitation: '' });
        expect(state().nativeAddress).toBeUndefined();
        expect(state().audioMode).toBeUndefined();
        expect(voice()).toBeNull();

        update('audio', 'music');
        command('operator', 'shieldoff', [], '#stalemate');
        expect(state().audioMode).toBeUndefined();
        expect(voice()).toMatchObject({ audioOnly: true });
    });

    it('restores a saved room with fresh audio state and no live invitations', () => {
        const { lobby, command, room, ref, update } = setupAudio();
        update('jamulus', NATIVE_ADDRESS);
        command('host', 'jamlink', ['invitation', INVITATION]);
        update('audio', 'music');
        const saved = lobby.roomSnapshot();
        expect(saved.rooms.find(record => record.name === room)).not.toHaveProperty('jam');

        const messages = [];
        const restored = createLobby({ openGuestDemo, send: (_id, message) => messages.push(message) });
        restored.restoreRooms(saved);
        restored.connect({ id: 'new-guest', dev: 'dev-guest', iph: 'ip-guest', betaSid: 'local-new-guest', role: 'fan' });
        restored.message('new-guest', JSON.stringify({ t: 'hello', nick: 'JamGuest', age13: true }));
        restored.message('new-guest', JSON.stringify({ t: 'cmd', ch: room, name: 'join', args: [room] }));

        const joined = messages.find(message => message.t === 'join' && message.ch.name === room).ch;
        expect(joined.keepRef).toBe(ref);
        expect(joined.jam).toEqual({ desktop: '', invitation: '', web: '', webReady: false, cameras: true });
        expect(restored.mediaActor({ actor: 'new-guest', room, ref })).toMatchObject({ audioOnly: true });
    });

    if (openGuestDemo) it('preserves music deliberately selected without a shared address or invitation', () => {
        const { command, update, state, voice } = setupAudio();
        update('audio', 'music');
        update('jamulus', '');
        command('host', 'jamlink', ['clear']);
        expect(state().audioMode).toBe('music');
        expect(voice()).toBeNull();
    });
});

describe('complete WebJam clipboard invitation handoff', () => {
    it('relays a complete invitation larger than ordinary chat frames without truncating its sealed line', () => {
        const { lobby, command, messages } = harness();
        command('host', 'jamlink', ['invitation', INVITATION]);
        const received = messages.filter(({ id, message }) => id === 'guest' && message.t === 'chan').at(-1).message.ch.jam;
        expect(received.invitation).toBe(INVITATION);
        expect(received.desktop).toBe(''); // the full message must be pasted
        expect(lobby._debug.channels.get('#jam-fixture').jam.invitation).toBe(INVITATION);
    });
    it('keeps app invitation material out of every durable snapshot and moderation log', () => {
        const { lobby, command, writes, ai } = harness();
        command('host', 'jamlink', ['invitation', INVITATION]);
        const durable = JSON.stringify({ rooms: lobby.roomSnapshot(), sessions: lobby.sessionSnapshot(), writes });
        expect(durable).not.toContain(LINK); expect(durable).not.toContain('webjam-signal:');
        expect(ai).toEqual([]);
    });
    it('permits only the host to replace or clear the shared invitation', () => {
        const { lobby, command } = harness();
        command('host', 'jamlink', ['invitation', INVITATION]);
        command('guest', 'jamlink', ['invitation', INVITATION.replace('beta rehearsal', 'replacement')]);
        command('guest', 'jamlink', ['clear']);
        expect(lobby._debug.channels.get('#jam-fixture').jam.invitation).toBe(INVITATION);
        command('host', 'jamlink', ['clear']);
        expect(lobby._debug.channels.get('#jam-fixture').jam.invitation).toBeUndefined();
    });

    it('rejects delayed WebJam updates after the operator leaves and accepts a returning legacy host', () => {
        const origin = 'https://webjam.example';
        const room = '#jam-fixture';
        const request = '1d'.repeat(16);
        const updated = INVITATION.replace('beta rehearsal', 'the next rehearsal');
        const { lobby, command, messages } = harness({ webJoinOrigins: [origin] });
        const state = lobby._debug.channels.get(room);
        const scopedShare = (args, roomInstance) => lobby.message('host', JSON.stringify({
            t: 'cmd', ch: room, name: 'jamlink', args, roomInstance, jamRequestId: request
        }));

        command('host', 'jamlink', ['invitation', INVITATION]);
        expect(state.jam.invitation).toBe(INVITATION);
        scopedShare(['invitation', updated], '2d'.repeat(16));
        expect(state.jam.invitation).toBe(INVITATION);

        command('host', 'part', []);
        expect(state.members.has('host')).toBe(false);
        expect(state.jam.invitation).toBe(INVITATION);
        scopedShare(['web', origin + '/join/#opaque-fixture'], state.keepRef);
        expect(messages.at(-1)).toMatchObject({ id: 'host', message: {
            t: 'jam-share-result', id: request, status: 'rejected'
        } });
        expect(state.jam.web).toBe('');
        command('host', 'jamlink', ['clear']);
        expect(state.jam.invitation).toBe(INVITATION);

        command('host', 'join', [room]);
        command('host', 'jamlink', ['invitation', updated]);
        expect(state.jam.invitation).toBe(updated);
    });

    it('keeps the existing ability for a site moderator to clear a WebJam handoff from outside the room', () => {
        const { lobby, command } = harness();
        const state = lobby._debug.channels.get('#jam-fixture');
        command('host', 'jamlink', ['invitation', INVITATION]);
        lobby.connect({ id: 'staff', dev: 'dev-staff', iph: 'ip-staff', role: 'moderator', admin: true });
        lobby.message('staff', JSON.stringify({ t: 'hello', nick: 'JamReviewer', age13: true }));
        expect(state.members.has('staff')).toBe(false);
        command('staff', 'jamlink', ['clear']);
        expect(state.jam).toMatchObject({ desktop: '', web: '' });
        expect(state.jam.invitation).toBeUndefined();
    });

    it('clears shared invitations under the shield and requires a fresh share after recovery', async () => {
        const { lobby, command, messages, ai } = harness();
        lobby.connect({ id: 'operator', dev: 'operator-device', iph: 'operator-ip', role: 'owner', admin: true });
        await lobby.message('operator', JSON.stringify({ t: 'hello', nick: 'Reviewer', age13: true }));
        await command('host', 'jamlink', ['invitation', INVITATION]);
        const room = () => lobby._debug.channels.get('#jam-fixture').jam;
        expect(room().invitation).toBe(INVITATION);
        await command('operator', 'shield', [], '#stalemate');
        expect(room()).toEqual({ desktop: '', web: '' });
        expect(messages.filter(({ id, message }) => id === 'guest' && message.t === 'chan').at(-1).message.ch.jam.invitation).toBe('');
        await command('host', 'jamlink', ['invitation', INVITATION]);
        expect(messages.at(-1).message).toMatchObject({ kind: 'error', text: 'WebJam invitation sharing is paused while the shield is on.' });
        expect(room().invitation).toBeUndefined();
        await command('operator', 'shieldoff', [], '#stalemate');
        expect(room().invitation).toBeUndefined();
        await command('host', 'jamlink', ['invitation', INVITATION]);
        expect(room().invitation).toBe(INVITATION);
        expect(ai).toEqual([]);
    });

    it('rejects ambiguous, oversized and control-bearing clipboard messages without rewriting them', () => {
        expect(validWebjamInvitation(INVITATION)).toBe(INVITATION);
        expect(validWebjamInvitation(`${LINK}\n${LINK}`)).toBe('');
        expect(validWebjamInvitation(INVITATION+'x'.repeat(8192))).toBe('');
        expect(validWebjamInvitation(`${LINK}\u0000`)).toBe('');
        expect(validWebjamInvitation('https://example.com/join')).toBe('');
    });
});

describe('request-correlated WebJam share feedback', () => {
    const A = '1a'.repeat(16), B = '2b'.repeat(16);
    const share = (lobby, id, token, args = ['invitation', INVITATION]) => lobby.message(id, JSON.stringify({
        t: 'cmd', ch: '#jam-fixture', name: 'jamlink', args, jamRequestId: token,
        roomInstance: lobby._debug.channels.get('#jam-fixture').keepRef
    }));
    const results = messages => messages.filter(row => row.message.t === 'jam-share-result');

    it('advertises feedback and sends only the caller a bounded result after its room state', () => {
        const { lobby, messages, writes } = harness();
        expect(messages.find(row => row.id === 'host' && row.message.t === 'hello').message.features.jamShareResults).toBe(1);
        share(lobby, 'host', A);
        expect(results(messages)).toEqual([{ id: 'host', message: { t: 'jam-share-result', id: A, status: 'published' } }]);
        const response = messages.findIndex(row => row.message.t === 'jam-share-result');
        expect(messages.slice(0, response).some(row => row.id === 'host' && row.message.t === 'chan'
            && row.message.ch.name === '#jam-fixture' && row.message.ch.jam.invitation === INVITATION)).toBe(true);
        expect(JSON.stringify({ rooms: lobby.roomSnapshot(), sessions: lobby.sessionSnapshot(), writes, log: lobby.modlog })).not.toContain(A);
    });
    it('rejects an unconfigured origin without replacing the existing invitation or reflecting capabilities', () => {
        const { lobby, messages } = harness();
        share(lobby, 'host', A); share(lobby, 'host', B, ['web', 'https://unapproved.example/join/#fixture']);
        expect(results(messages).at(-1)).toEqual({ id: 'host', message: { t: 'jam-share-result', id: B, status: 'rejected' } });
        expect(lobby._debug.channels.get('#jam-fixture').jam.invitation).toBe(INVITATION);
    });
    it('never treats an echoed request ID as host permission', () => {
        const { lobby, messages } = harness();
        share(lobby, 'guest', A);
        expect(results(messages)).toEqual([{ id: 'guest', message: { t: 'jam-share-result', id: A, status: 'rejected' } }]);
        expect(lobby._debug.channels.get('#jam-fixture').jam.invitation).toBeUndefined();
    });
    it.each(['x'.repeat(32), 'A'.repeat(32), 'a'.repeat(33), { nested: A }, null])('does not reflect a malformed request ID: %j', token => {
        const { lobby, messages } = harness(); share(lobby, 'host', token);
        expect(results(messages)).toEqual([]);
    });
    it('does not attach invitation feedback to another command', () => {
        const { lobby, messages } = harness();
        lobby.message('host', JSON.stringify({ t: 'cmd', name: 'topic', ch: '#jam-fixture', args: ['Rehearsal'], jamRequestId: A }));
        expect(results(messages)).toEqual([]);
    });
    it('reports refusal under the unchanged command limit without bypassing it', () => {
        const { lobby, messages } = harness();
        for (let i = 0; i < 12; i++) share(lobby, 'host', i.toString(16).padStart(32, '0'));
        expect(results(messages)).toHaveLength(12);
        expect(results(messages).some(row => row.message.status === 'published')).toBe(true);
        expect(results(messages).at(-1).message.status).toBe('rejected');
    });
    it('withholds feedback with controlled output and discards it when the commit fails', async () => {
        // The real engine/output transaction uses a held/refusing commit
        // adapter here; this is not a native SQLite or provider execution test.
        const messages = []; let armed = false, refuse = false, release, entered;
        const reached = new Promise(resolve => { entered = resolve; });
        const lobby = createLobby({ send: (id, message) => messages.push({ id, message }), effectCommit: {
            prepare: () => ({}),
            commit: async (_context, _effects, { costsOnly }) => {
                if (armed && !costsOnly) { entered(); await new Promise(resolve => { release = resolve; }); }
                return { ok: costsOnly || !refuse };
            }
        } });
        await lobby.connect({ id: 'host', dev: 'device', iph: 'ip', role: 'fan' });
        await lobby.message('host', JSON.stringify({ t: 'hello', nick: 'CommitHost', age13: true }));
        await lobby.message('host', JSON.stringify({ t: 'cmd', name: 'join', args: ['#jam-fixture'] }));
        messages.length = 0; armed = true; refuse = true;
        const pending = share(lobby, 'host', A); await reached;
        expect(results(messages)).toEqual([]);
        expect(messages.some(row => row.message.t === 'chan')).toBe(false);
        release(); await pending;
        expect(results(messages)).toEqual([]);
        expect(messages.some(row => row.message.t === 'chan')).toBe(false);
        expect(lobby._debug.channels.get('#jam-fixture').jam.invitation).toBeUndefined();
        armed = false; refuse = false; await share(lobby, 'host', B);
        expect(results(messages)).toEqual([{ id: 'host', message: { t: 'jam-share-result', id: B, status: 'published' } }]);
    });
});

describe('recognized Web Join invite deadlines', () => {
    const origin = 'https://webjam.example';
    const room = '#jam-fixture';
    const start = Date.UTC(2026, 11, 11, 18);
    const deadline = start + 60_000;
    const invite = (expires = deadline) => {
        const capability = Buffer.alloc(32, 33).toString('base64url');
        return `${origin}/join/#k=${capability}&s=${'56'.repeat(32)}&g=1&e=${expires / 1000}`;
    };

    function setupInvite() {
        let now = start;
        const { lobby, command, messages } = harness({ now: () => now, webJoinOrigins: [origin] });
        const ref = lobby._debug.channels.get(room).keepRef;
        const update = (kind, value) => lobby.message('host', JSON.stringify({
            t: 'cmd', ch: room, name: 'jamlink', args: [kind, value], roomInstance: ref
        }));
        const guestUpdates = () => messages.filter(({ id, message }) => id === 'guest'
            && message.t === 'chan' && message.ch.name === room);
        const state = () => guestUpdates().at(-1).message.ch.jam;
        const voice = () => lobby.mediaActor({ actor: 'guest', room, ref });
        return { lobby, command, messages, guestUpdates, state, voice, update, advanceTo: at => { now = at; } };
    }

    it('removes the expired link by broadcast once without interrupting existing music', () => {
        const { lobby, guestUpdates, state, voice, update, advanceTo } = setupInvite();
        update('web', invite());
        expect(state()).toMatchObject({ web: invite(), webReady: true });
        update('audio', 'music');
        expect(voice()).toBeNull();

        advanceTo(deadline - 1);
        lobby.tick();
        expect(state()).toMatchObject({ web: invite(), webReady: true, audioMode: 'music' });

        advanceTo(deadline);
        const before = guestUpdates().length;
        lobby.tick();
        expect(guestUpdates()).toHaveLength(before + 1);
        expect(state()).toMatchObject({ web: '', webReady: false, audioMode: 'music' });
        expect(voice()).toBeNull();
        lobby.tick();
        expect(guestUpdates()).toHaveLength(before + 1);

        update('audio', 'talk');
        expect(voice()).toMatchObject({ audioOnly: true });
    });

    it('rejects a new music handoff at the deadline even before maintenance runs', () => {
        const { messages, state, voice, update, advanceTo } = setupInvite();
        update('web', invite());
        advanceTo(deadline);
        update('audio', 'music');
        expect(messages.at(-1)).toMatchObject({ id: 'host', message: {
            kind: 'error', text: 'Share a music connection before switching to music.'
        } });
        expect(voice()).toMatchObject({ audioOnly: true });

        update('jamulus', NATIVE_ADDRESS);
        expect(state()).toMatchObject({ web: '', webReady: false, nativeAddress: NATIVE_ADDRESS });
        update('audio', 'music');
        expect(state()).toMatchObject({ audioMode: 'music' });
        expect(voice()).toBeNull();
    });

    it('keeps a desktop invitation available after the browser link expires', () => {
        const { lobby, command, state, voice, update, advanceTo } = setupInvite();
        command('host', 'jamlink', ['invitation', INVITATION]);
        update('web', invite());
        advanceTo(deadline);
        lobby.tick();
        expect(state()).toMatchObject({ invitation: INVITATION, web: '', webReady: false });
        update('audio', 'music');
        expect(voice()).toBeNull();
    });

    it('keeps opaque allowlisted links compatible and rejects an already expired recognized link', () => {
        const { lobby, messages, state, voice, update, advanceTo } = setupInvite();
        const opaque = origin + '/join/#e=' + deadline / 1000;
        update('web', opaque);
        advanceTo(deadline);
        lobby.tick();
        expect(state()).toMatchObject({ web: opaque, webReady: true });
        update('web', invite());
        expect(messages.at(-1)).toMatchObject({ id: 'host', message: {
            kind: 'error', text: 'This Web Join invite is invalid or expired. Ask the host for a new link.'
        } });
        expect(state()).toMatchObject({ web: opaque, webReady: true });
        update('audio', 'music');
        expect(voice()).toBeNull();
    });
});
