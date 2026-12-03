// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { ARCADE_TAG, WATCH_ACTIVITY_INTERVAL, arcadeEnabled, createArcadeTransport } from '../../hangout-worker/src/arcade-transport.mjs';
import { DEMO_INVITE_TTL } from '../../hangout-worker/src/beta-auth.mjs';
import { CrapeightsMatch } from '../../hangout-worker/arcade/games/crapeights-match.js';
import { readGameNightPass } from '../../hangout-worker/src/game-night-pass.mjs';
import { GAME_NIGHT_IDLE, GAME_NIGHT_LENGTH, nextGameNightIdle, nightIdleExpired } from '../../hangout-worker/src/game-night-lifetime.mjs';
import { gameGuestEnabled, gameNightEnabled } from '../../hangout-worker/src/game-night-invitations.mjs';

it('requires an explicit Game Night opt-in for an open guest Worker', () => {
    const settings = {
        HANGOUT_BETA_MODE: 'protected', HANGOUT_OPEN_GUEST_DEMO: '1',
        HANGOUT_GAME_NIGHT_GUESTS: '1', HANGOUT_ARCADE_CHESS: '1'
    };
    expect(gameNightEnabled(settings)).toBe(false);
    expect(gameGuestEnabled(settings)).toBe(false);
    expect(arcadeEnabled(settings, 'chess')).toBe(false);

    const launch = { ...settings, HANGOUT_OPEN_GAME_NIGHT: '1' };
    expect(gameNightEnabled(launch)).toBe(true);
    expect(gameGuestEnabled(launch)).toBe(true);
    expect(arcadeEnabled(launch, 'chess')).toBe(true);
    expect(arcadeEnabled(launch, 'turdrummy')).toBe(false);
    expect(gameGuestEnabled({ ...launch, HANGOUT_OPEN: '0' })).toBe(false);
    expect(arcadeEnabled({ ...launch, HANGOUT_OPEN: '0' }, 'chess')).toBe(false);
});

const room = '#game-2ca9e1x1be34a';
const ref = '0'.repeat(32);
const sid = 'seat-white';
const actor = 'c' + '1'.repeat(32);
const guest = 'c' + '2'.repeat(32);

function fixture(name = 'chess') {
    const records = new Map(), actors = new Map(), connections = [];
    let now = 1000, matchCount = 0, alarm = null;
    const storage = {
        getAlarm: async () => alarm,
        setAlarm: async at => { alarm = at; },
        get: vi.fn(async key => structuredClone(records.get(key))),
        put: vi.fn(async (key, value) => {
            for (const [name, record] of typeof key === 'string' ? [[key, value]] : Object.entries(key)) {
                records.set(name, structuredClone(record));
            }
        }),
        delete: vi.fn(async key => { records.delete(key); }),
        list: vi.fn(async ({ prefix = '' } = {}) => new Map([...records].filter(([key]) => key.startsWith(prefix))))
    };
    function player(id, betaSid, canOpen) {
        const binding = { betaSid, betaInviteVersion: 1, canPlay: true, canOpen,
            canJoin: subject => subject !== betaSid, canSee: () => true };
        actors.set(id, binding);
        let attachment = { actor: id, betaSid, betaInviteVersion: 1, room, ref, kind: name === 'chess' ? ARCADE_TAG : ARCADE_TAG + ':' + name };
        const socket = { frames: [], readyState: 1, serializeAttachment: data => { attachment = data; },
            deserializeAttachment: () => attachment, send(value) { this.frames.push(JSON.parse(value)); },
            close: vi.fn() };
        connections.push(socket);
        return socket;
    }
    const a = player(actor, sid, true), b = player(guest, 'seat-black', false);
    const guestActivity = vi.fn(async () => {});
    const transport = createArcadeTransport({ state: { storage, getWebSockets: () => connections }, name, guestActivity,
        now: () => now, uuid: () => 'c8eb7f10-e113-418f-9900-' + String(++matchCount).padStart(12, '0'),
        current: scope => actors.get(scope.actor), active: async () => true, approve: async () => true,
        charge: async () => true, allowed: () => true });
    const send = (socket, action, fields = {}) => transport.receive(socket, JSON.stringify({ version: 1, action, ...fields }));
    const board = socket => socket.frames.findLast(frame => frame.t === 'match-state' || frame.t === 'snapshot')?.state;
    const start = async () => {
        await send(a, 'open');
        const { id } = board(b);
        await send(b, 'join', { id });
        return { id, revision: 0, move: 'e2e4' };
    };
    const connect = (id, betaSid, canOpen = false) => player(id, betaSid, canOpen);
    return { a, b, board, send, start, storage, actors, transport, guestActivity, connect, advance: ms => { now += ms; } };
}

describe('Game Night match transport', () => {
    it('commits a human and computer move together and keeps the human seat on reconnect and rematch', async () => {
        const f = fixture();
        await f.send(f.a, 'open', { mode: 'computer' });
        const { id, tableId } = f.board(f.a);
        expect(f.a.frames.at(-1)).toMatchObject({ computer: true });
        expect(f.board(f.a)).toMatchObject({ mode: 'computer', seat: 'w', waiting: false, hasOpenSeat: false });
        expect(f.board(f.b)).toMatchObject({ mode: 'computer', seat: null, hasOpenSeat: false });
        expect(f.board(f.b)).not.toHaveProperty('upNext');
        await f.send(f.b, 'join', { id });
        expect(f.b.frames.at(-1)).toMatchObject({ t: 'match-error', reason: 'seat-unavailable' });

        f.storage.put.mockRejectedValueOnce(new Error('write failed'));
        await f.send(f.a, 'move', { id, revision: 0, move: 'e2e4' });
        expect(f.a.frames.at(-1)).toMatchObject({ t: 'match-error', reason: 'storage-unavailable' });
        await f.send(f.a, 'sync');
        expect(f.board(f.a).match.moves).toEqual([]);
        await f.send(f.a, 'move', { id, revision: 0, move: 'e2e4' });
        const match = f.board(f.a).match;
        expect(match).toMatchObject({ turn: 'w', revision: 2, moves: ['e2e4', expect.any(String)] });
        expect(f.board(f.b).match.fen).toBe(match.fen);
        const record = await f.storage.get(ARCADE_TAG + ':' + ref);
        expect(record.chess).toMatchObject({ mode: 'computer', seats: { w: sid, b: '@cpu:black' }, match: { moves: match.moves } });
        expect(f.a.deserializeAttachment().subjects).toEqual([sid]);

        f.a.readyState = 3;
        const returned = f.connect(actor, sid, true);
        await f.send(returned, 'sync');
        expect(f.board(returned)).toMatchObject({ id, seat: 'w', match: { fen: match.fen } });
        await f.send(returned, 'resign', { id, revision: 2 });
        await f.send(returned, 'rematch', { id });
        expect(f.board(returned)).toMatchObject({ mode: 'computer', tableId, seat: 'w', match: { turn: 'w', moves: [] } });
        expect(f.board(returned).id).not.toBe(id);
    });

    it.each([['computer', 'computer'], ['flex', 'flexible']])('keeps %s mode out of WebJam Chess', async (mode, flag) => {
        const f = fixture();
        f.a.serializeAttachment({ ...f.a.deserializeAttachment(), room: '#jam-rehearsal' });
        await f.send(f.a, 'sync');
        expect(f.a.frames.at(-1)).not.toHaveProperty(flag);
        await f.send(f.a, 'open', { mode });
        expect(f.a.frames.at(-1)).toMatchObject({ t: 'match-error', reason: 'unavailable' });
        expect(f.storage.put).not.toHaveBeenCalled();
    });

    it.each([
        [[]], [['east']], [['north']], [['west', 'east']], [['west', 'north', 'east']]
    ])('starts flexible Spades with the selected seats %j and fills other seats with computers', async seats => {
        const f = fixture('turdspades');
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id } = f.board(f.a);
        for (const [index, seat] of seats.entries()) {
            const player = index === 0 ? f.b : f.connect('c' + String(index + 2).repeat(32), seat);
            await f.send(player, 'join', { id, seat });
            expect(f.board(player).seat).toBe(seat);
        }
        await f.send(f.a, 'start', { id });
        const view = f.board(f.a);
        expect(view).toMatchObject({ mode: 'flex', occupied: expect.arrayContaining(['south', ...seats]), waiting: false });
        expect(view.occupied).toHaveLength(seats.length + 1);
        expect(view.match.computerSeats).toEqual(['west', 'north', 'east'].filter(seat => !seats.includes(seat)));
    });

    it('advances an absent Spades seat, preserves its cards and returns control on reconnect', async () => {
        const f = fixture('turdspades');
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id } = f.board(f.a);
        await f.send(f.b, 'join', { id, seat: 'west' });
        await f.send(f.a, 'start', { id });
        expect(f.board(f.a).match).toMatchObject({ turn: 'west', bids: { west: null } });
        f.b.readyState = 3;
        await f.transport.presenceChanged(f.b.deserializeAttachment());
        const match = f.board(f.a).match;
        expect(match).toMatchObject({ turn: 'south', bids: { west: expect.any(Number) } });
        expect(f.board(f.a)).toMatchObject({ occupied: ['south', 'west'], disconnectedSeats: ['west'] });
        await f.send(f.a, 'bid', { id, revision: match.revision, bid: 2 });
        const played = f.board(f.a).match;
        expect(played).toMatchObject({ turn: 'south', phase: 'play' });
        expect(played.trick.map(card => card.seat)).toEqual(['west', 'north', 'east']);
        const returned = f.connect(guest, 'seat-black');
        await f.send(returned, 'sync');
        expect(f.board(returned)).toMatchObject({ seat: 'west', disconnectedSeats: [], match: { revision: played.revision } });
        expect(f.board(returned).match.hand).toHaveLength(12);
        expect(f.board(returned).match.computerSeats).toEqual(['north', 'east']);
    });

    it('covers two disconnected Spades seats once and rejects a returning player’s stale move', async () => {
        const f = fixture('turdspades');
        const north = f.connect('c' + '3'.repeat(32), 'seat-north');
        const east = f.connect('c' + '4'.repeat(32), 'seat-east');
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id } = f.board(f.a);
        await f.send(f.b, 'join', { id, seat: 'west' });
        await f.send(north, 'join', { id, seat: 'north' });
        await f.send(east, 'join', { id, seat: 'east' });
        await f.send(f.a, 'start', { id });
        const revision = f.board(f.b).match.revision;
        f.b.readyState = north.readyState = 3;
        await f.transport.presenceChanged(f.b.deserializeAttachment());
        await f.transport.presenceChanged(north.deserializeAttachment());
        const covered = f.board(f.a);
        expect(covered).toMatchObject({ id, disconnectedSeats: ['west', 'north'],
            match: { revision: revision + 2, turn: 'east', bids: { west: expect.any(Number), north: expect.any(Number) } } });

        const returned = f.connect('c' + '5'.repeat(32), 'seat-black');
        await f.send(returned, 'bid', { id, revision, bid: 5 });
        expect(returned.frames.at(-1)).toMatchObject({ t: 'match-error', reason: 'stale' });
        await f.send(returned, 'sync');
        expect(f.board(returned)).toMatchObject({ id, seat: 'west', disconnectedSeats: ['north'],
            match: { revision: covered.match.revision, bids: covered.match.bids } });
        expect(f.board(returned).match.hand).toHaveLength(13);
        expect(f.board(returned).match.hand.map(card => card.id)).not.toEqual(f.board(f.a).match.hand.map(card => card.id));
        await f.send(east, 'bid', { id, revision: covered.match.revision, bid: 2 });
        await f.send(f.a, 'bid', { id, revision: f.board(f.a).match.revision, bid: 2 });
        expect(f.board(f.a).match).toMatchObject({ phase: 'play', turn: 'west', trick: [] });
    });

    it('hands a departing Spades host’s seat to a computer and keeps the remaining player in the same match', async () => {
        const f = fixture('turdspades');
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id, tableId } = f.board(f.a);
        await f.send(f.b, 'join', { id, seat: 'west' });
        await f.send(f.a, 'start', { id });
        await f.send(f.b, 'bid', { id, revision: 0, bid: 2 });
        expect(f.board(f.b).match.turn).toBe('south');

        await f.send(f.a, 'leave', { id });
        const west = f.board(f.b);
        expect(west).toMatchObject({ id, tableId, seat: 'west', occupied: ['west'], match: {
            phase: 'play', turn: 'west', computerSeats: ['south', 'north', 'east'], bids: { south: expect.any(Number), west: 2 }
        } });
        expect(f.board(f.a)).toMatchObject({ seat: null, match: { hand: [] } });
        expect(f.board(f.a)).not.toHaveProperty('upNext');
        await f.send(f.b, 'sync');
        expect(f.board(f.b)).toMatchObject({ seat: 'west', match: { revision: west.match.revision } });
        await f.send(f.b, 'resign', { id, revision: west.match.revision });
        await f.send(f.b, 'rematch', { id });
        expect(f.board(f.b)).toMatchObject({ tableId, seat: 'west', occupied: ['west'], match: { round: 1 } });
        expect(f.board(f.b).id).not.toBe(id);
    });

    it('keeps a departed Spades player out of every rematch until they request the next seat', async () => {
        const f = fixture('turdspades');
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id } = f.board(f.a);
        await f.send(f.b, 'join', { id, seat: 'west' });
        await f.send(f.a, 'start', { id });
        await f.send(f.b, 'leave', { id });
        const finishAndRematch = async () => {
            const current = f.board(f.a);
            await f.send(f.a, 'resign', { id: current.id, revision: current.match.revision });
            await f.send(f.a, 'rematch', { id: current.id });
            expect(f.board(f.a).id).not.toBe(current.id);
        };

        await finishAndRematch();
        await f.send(f.b, 'sync');
        await finishAndRematch();
        expect(f.board(f.b)).toMatchObject({ seat: null, match: { hand: [] }, canQueue: true });
        await f.send(f.b, 'queue-next', { id: f.board(f.b).id });
        expect(f.board(f.b)).toMatchObject({ seat: null, upNext: true, match: { hand: [] } });
        await finishAndRematch();
        expect(f.board(f.b).seat).toBe('west');
        expect(f.board(f.b).match.hand).toHaveLength(13);
    });

    it('rechecks a requested Spades seat against room permissions before admitting the next game', async () => {
        const f = fixture('turdspades');
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id } = f.board(f.a);
        await f.send(f.a, 'start', { id });
        await f.send(f.b, 'queue-next', { id });
        expect(f.board(f.b)).toMatchObject({ seat: null, upNext: true });
        const candidate = f.actors.get(guest);
        candidate.canJoin = () => false;
        candidate.canSee = () => false;
        await f.send(f.a, 'resign', { id, revision: f.board(f.a).match.revision });
        await f.send(f.a, 'rematch', { id });
        const next = (await f.storage.get('game-night-turdspades:' + ref)).turdspades;
        expect(next.id).not.toBe(id);
        expect(next.seats).toEqual({ south: sid, west: null, north: null, east: null });
        expect(f.board(f.a)).toMatchObject({ id: next.id, seat: 'south' });
    });

    it.each([false, true])('keeps an opted-in Spades spectator through a full seated disconnect and early rematch (%s)', async earlyRematch => {
        const f = fixture('turdspades');
        const waiterId = 'c' + '8'.repeat(32), waiterSid = 'queued-watcher';
        const waiter = f.connect(waiterId, waiterSid);
        const inRoom = new Set([sid, 'seat-black', waiterSid]);
        const useLobbyPresence = binding => {
            binding.canSee = subject => inRoom.has(subject);
            binding.isPresent = subject => inRoom.has(subject);
            binding.canJoin = subject => subject !== binding.betaSid && inRoom.has(subject);
        };
        for (const binding of f.actors.values()) useLobbyPresence(binding);

        await f.send(f.a, 'open', { mode: 'flex' });
        const { id } = f.board(f.a);
        await f.send(f.b, 'join', { id, seat: 'west' });
        await f.send(f.a, 'start', { id });
        await f.send(waiter, 'queue-next', { id });
        expect(f.board(waiter)).toMatchObject({ upNext: true, seat: null, match: { hand: [] } });

        inRoom.delete('seat-black');
        f.b.readyState = 3;
        await f.transport.presenceChanged(f.b.deserializeAttachment());
        expect(f.board(f.a)).toMatchObject({ disconnectedSeats: ['west'] });
        expect(f.board(waiter)).toBeNull();
        const stored = () => f.storage.get('game-night-turdspades:' + ref);
        expect((await stored()).turdspades.nextGameOptIn).toEqual([waiterSid]);

        if (earlyRematch) {
            await f.send(f.a, 'resign', { id, revision: f.board(f.a).match.revision });
            await f.send(f.a, 'rematch', { id });
            expect(f.board(f.a).id).not.toBe(id);
            expect((await stored()).turdspades).toMatchObject({ nextGameOptIn: [waiterSid], seats: { north: null } });
            expect(f.board(waiter)).toBeNull();
        }

        inRoom.add('seat-black');
        const returned = f.connect(guest, 'seat-black');
        useLobbyPresence(f.actors.get(guest));
        await f.send(returned, 'sync');
        await f.send(waiter, 'sync');
        expect(f.board(returned)).toMatchObject({ seat: 'west' });
        expect(f.board(waiter)).toMatchObject({ upNext: true, seat: null, match: { hand: [] } });
        const current = f.board(f.a);
        await f.send(f.a, 'resign', { id: current.id, revision: current.match.revision });
        await f.send(f.a, 'rematch', { id: current.id });
        await f.send(returned, 'rematch', { id: current.id });
        expect(f.board(waiter).seat).toBe('north');
        expect(f.board(waiter).match.hand).toHaveLength(13);
        expect((await stored()).turdspades.nextGameOptIn).toBeUndefined();
    });

    it('cancels one waitlist request without disturbing order or a later rematch', async () => {
        const f = fixture('turdspades');
        const canceled = f.connect('c' + '3'.repeat(32), 'middle-watcher');
        const last = f.connect('c' + '4'.repeat(32), 'last-watcher');
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id } = f.board(f.a);
        await f.send(f.a, 'start', { id });
        for (const watcher of [f.b, canceled, last]) await f.send(watcher, 'queue-next', { id });
        expect(f.board(canceled)).toMatchObject({ seat: null, upNext: true, canCancelQueue: true });

        await f.send(f.a, 'resign', { id, revision: f.board(f.a).match.revision });
        await f.send(canceled, 'cancel-next', { id });
        expect(f.board(canceled)).toMatchObject({ seat: null, canQueue: true });
        expect(f.board(canceled)).not.toHaveProperty('upNext');
        await f.send(canceled, 'cancel-next', { id });
        expect(canceled.frames.at(-1).t).toBe('match-state');

        await f.send(f.a, 'rematch', { id });
        const next = f.board(f.a).id;
        expect(next).not.toBe(id);
        expect(f.board(f.b)).toMatchObject({ id: next, seat: 'west' });
        expect(f.board(last)).toMatchObject({ id: next, seat: 'north' });
        expect(f.board(canceled)).toMatchObject({ id: next, seat: null, canQueue: true, match: { hand: [] } });

        await f.send(canceled, 'queue-next', { id: next });
        await f.send(canceled, 'cancel-next', { id });
        expect(canceled.frames.at(-1)).toMatchObject({ t: 'match-error', reason: 'match-changed' });
        expect(f.board(canceled)).toMatchObject({ id: next, seat: null, upNext: true, canCancelQueue: true });
    });

    it.each([true, false])('keeps Spades playing only for voluntary room departures (%s)', async voluntary => {
        const f = fixture('turdspades');
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id } = f.board(f.a);
        await f.send(f.b, 'join', { id, seat: 'west' });
        await f.send(f.a, 'start', { id });
        f.b.readyState = 3;
        expect(await f.transport.revoke({ room, ref }, 'seat-black', { voluntary })).toBe(true);
        if (voluntary) {
            expect(f.board(f.a)).toMatchObject({ id, occupied: ['south'], match: {
                turn: 'south', computerSeats: ['west', 'north', 'east'], bids: { west: expect.any(Number) }
            } });
        } else expect(f.board(f.a)).toBeNull();
    });

    it('uses legal Chess replies for the absent player and returns the same colour', async () => {
        const f = fixture();
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id } = f.board(f.a);
        await f.send(f.b, 'join', { id });
        await f.send(f.a, 'move', { id, revision: 0, move: 'e2e4' });
        f.b.readyState = 3;
        await f.transport.presenceChanged(f.b.deserializeAttachment());
        expect(f.board(f.a)).toMatchObject({ id, disconnectedSeats: ['b'], match: { turn: 'w', revision: 2 } });
        expect(f.board(f.a).match.moves[0]).toBe('e2e4');
        expect(f.board(f.a).match.moves).toHaveLength(2);

        const returned = f.connect('c' + '3'.repeat(32), 'seat-black');
        await f.send(returned, 'sync');
        expect(f.board(returned)).toMatchObject({ id, seat: 'b', match: { turn: 'w', revision: 2 } });
        await f.send(f.a, 'move', { id, revision: 2, move: 'g1f3' });
        expect(f.board(returned).match).toMatchObject({ turn: 'b', revision: 3 });
        await f.send(f.a, 'leave', { id });
        expect(f.board(returned)).toMatchObject({ id, seat: 'b', match: { computerSeats: ['w'], revision: 3 } });
        const saved = (await f.storage.get('game-night-match:' + ref)).chess;
        expect(saved.match.humanSeats).toEqual(['b']);
        await f.send(returned, 'resign', { id, revision: 3 });
        await f.send(returned, 'rematch', { id });
        expect(f.board(returned)).toMatchObject({ mode: 'flex', seat: 'b', match: { turn: 'b', computerSeats: ['w'], revision: 1 } });
        expect(f.board(returned).id).not.toBe(id);
    });

    it('keeps a signed flexible seat after the invitation host parts and rejects unrelated guests', async () => {
        const f = fixture();
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id, tableId } = f.board(f.a);
        const invitation = { room, ref, game: 'chess', match: id, host: sid, tableId };
        f.actors.get(guest).gameGuest = invitation;
        expect(await f.transport.resumeGuest(invitation, 'seat-black')).toBe(false);
        await f.send(f.b, 'join', { id });
        f.a.readyState = 3;
        await f.transport.revoke({ room, ref }, sid, { voluntary: true });
        expect(f.board(f.b)).toMatchObject({ id, seat: 'b', match: { computerSeats: ['w'] } });
        expect(await f.transport.resumeGuest(invitation, 'seat-black')).toBe(true);
        expect(await f.transport.resumeGuest(invitation, 'some-other-guest')).toBe(false);
        for (const wrong of [{ host: 'wrong' }, { room: '#game-different' }, { tableId: 'another-table' }, { watch: true }]) {
            expect(await f.transport.resumeGuest({ ...invitation, ...wrong }, 'seat-black')).toBe(false);
        }
        const returningActor = 'c' + '3'.repeat(32), returned = f.connect(returningActor, 'seat-black');
        f.actors.get(returningActor).gameGuest = invitation;
        await f.send(returned, 'sync');
        expect(f.board(returned)).toMatchObject({ id, seat: 'b', match: { computerSeats: ['w'] } });
        f.advance(GAME_NIGHT_LENGTH);
        expect(await f.transport.resumeGuest(invitation, 'seat-black')).toBe(false);
    });

    it('takes over the same Turdanoid paddle and returns it with the human’s input sequence', async () => {
        const f = fixture('turdanoid');
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id } = f.board(f.a);
        await f.send(f.b, 'join', { id });
        await f.send(f.a, 'start', { id });
        f.advance(4000);
        f.b.readyState = 3;
        await f.transport.presenceChanged(f.b.deserializeAttachment());
        f.advance(8500);
        await f.send(f.a, 'sync');
        expect(f.board(f.a)).toMatchObject({ id, disconnectedSeats: ['b'] });
        const state = (await f.storage.get('game-night-turdanoid:' + ref)).turdanoid;
        expect(state.match.racers.b.run.serves).toBeGreaterThan(0);
        expect(state.match.racers.b.run.score).toBeGreaterThan(0);

        const returned = f.connect('c' + '3'.repeat(32), 'seat-black');
        await f.send(returned, 'sync');
        const { runner, tick } = f.board(returned).match;
        expect(f.board(returned)).toMatchObject({ id, seat: 'b' });
        expect(runner.run).toMatchObject({ aim: null, axis: 0 });
        await f.send(returned, 'input', { id, sequence: 1, inputs: [[tick + 1, 'aim', 720]] });
        expect(f.board(returned).match.runner.sequence).toBe(1);
        await f.send(f.a, 'leave', { id });
        expect(f.board(returned)).toMatchObject({ id, match: { computerSeats: ['a'] } });
        f.advance(120000);
        await f.send(returned, 'sync');
        expect(f.board(returned).match.result).not.toBeNull();
        await f.send(returned, 'rematch', { id });
        expect(f.board(returned)).toMatchObject({ mode: 'flex', seat: 'b', match: { phase: 'countdown', computerSeats: ['a'] } });
        expect(f.board(returned).id).not.toBe(id);
    });

    it('opens a Turdanoid computer race without offering a human second seat', async () => {
        const f = fixture('turdanoid');
        await f.send(f.a, 'open', { mode: 'computer' });
        const { id } = f.board(f.a);
        expect(f.board(f.a)).toMatchObject({ seat: 'a', mode: 'computer', hasOpenSeat: false });
        expect(f.board(f.b)).toMatchObject({ seat: null, hasOpenSeat: false });
        await f.send(f.b, 'join', { id });
        expect(f.b.frames.at(-1)).toMatchObject({ t: 'match-error', reason: 'seat-unavailable' });
        f.advance(15_000);
        await f.send(f.a, 'sync');
        const stored = await f.storage.get('game-night-turdanoid:' + ref);
        expect(stored.turdanoid.seats).toEqual({ a: sid, b: '@cpu:rival' });
        expect(stored.turdanoid.match.racers.b.run.serves).toBeGreaterThan(0);
        expect(f.board(f.a).match.players.a.score).toBe(0);
        expect(f.board(f.a).match.players.b.score).toBeGreaterThan(0);
    });

    it('runs the same Turd Rush course with computer cover, restores input, and can rematch', async () => {
        const f = fixture('turdrush');
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id } = f.board(f.a);
        await f.send(f.b, 'join', { id });
        await f.send(f.a, 'start', { id });
        f.advance(4000);
        f.b.readyState = 3;
        await f.transport.presenceChanged(f.b.deserializeAttachment());
        f.advance(14000);
        await f.send(f.a, 'sync');
        expect(f.board(f.a)).toMatchObject({ id, disconnectedSeats: ['b'], match: { players: { b: { status: 'running' } } } });
        expect(f.board(f.a).match.players.b.distance).toBeGreaterThan(145);

        const returned = f.connect('c' + '3'.repeat(32), 'seat-black');
        await f.send(returned, 'sync');
        const { match } = f.board(returned);
        expect(f.board(returned)).toMatchObject({ id, seat: 'b' });
        expect(match.runner.run.distance).toBeGreaterThan(145);
        await f.send(returned, 'input', { id, sequence: 1, inputs: [[match.tick + 1, 'jump']] });
        expect(f.board(returned).match.runner.sequence).toBe(1);
        await f.send(f.a, 'leave', { id });
        expect(f.board(returned)).toMatchObject({ id, match: { computerSeats: ['a'] } });

        f.advance(45000);
        await f.send(returned, 'sync');
        expect(f.board(returned).match.result).not.toBeNull();
        await f.send(returned, 'rematch', { id });
        expect(f.board(returned)).toMatchObject({ mode: 'flex', seat: 'b', match: { phase: 'countdown', computerSeats: ['a'] } });
        const rematch = f.board(returned).id;
        f.advance(46000);
        await f.send(returned, 'sync');
        expect(f.board(returned)).toMatchObject({ id: rematch, match: { players: { a: { status: 'finished' } } } });
    });

    it('continues a Turdomania puzzle as a computer, gives back the same board, and rematches', async () => {
        const f = fixture('turdomania');
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id } = f.board(f.a);
        await f.send(f.b, 'join', { id });
        await f.send(f.a, 'start', { id });

        f.b.readyState = 3;
        await f.transport.presenceChanged(f.b.deserializeAttachment());
        f.advance(7300);
        await f.send(f.a, 'sync');
        expect(f.board(f.a)).toMatchObject({ id, disconnectedSeats: ['b'], match: { players: { b: { moves: 1 } } } });
        const stored = (await f.storage.get('game-night-turdomania:' + ref)).turdomania.match;
        expect(stored.picks.b).toHaveLength(1);

        const returned = f.connect('c' + '3'.repeat(32), 'seat-black');
        await f.send(returned, 'sync');
        expect(f.board(returned)).toMatchObject({ id, seat: 'b', match: { players: { b: { moves: 1 } } } });
        expect(f.board(returned).match.self.board.flat().some(tile => tile.id === stored.picks.b[0])).toBe(false);
        f.advance(4500);
        await f.send(f.a, 'sync');
        expect(f.board(f.a).match.players.b.moves).toBe(1);
        await f.send(f.a, 'leave', { id });
        expect(f.board(returned)).toMatchObject({ id, match: { computerSeats: ['a'] } });

        f.advance(90000);
        await f.send(returned, 'sync');
        expect(f.board(returned).match).toMatchObject({ result: { reason: 'time' }, players: { a: { cleared: true } } });
        await f.send(returned, 'rematch', { id });
        expect(f.board(returned)).toMatchObject({ mode: 'flex', seat: 'b', match: { phase: 'countdown', computerSeats: ['a'] } });
        expect(f.board(returned).id).not.toBe(id);
    });

    it('starts a flexible Turdtris race against a computer and keeps the mode on rematch', async () => {
        const f = fixture('turdtris');
        f.b.readyState = 3;
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id } = f.board(f.a);
        await f.send(f.a, 'start', { id });
        f.advance(8000);
        await f.send(f.a, 'sync');
        expect(f.board(f.a).match.computerSeats).toEqual(['b']);
        expect(f.board(f.a).match.boards.b.score).toBeGreaterThan(0);
        f.advance(120000);
        await f.send(f.a, 'sync');
        expect(f.board(f.a).match.result).not.toBeNull();
        await f.send(f.a, 'rematch', { id });
        expect(f.board(f.a)).toMatchObject({ mode: 'flex', match: { phase: 'countdown', computerSeats: ['b'] } });
        expect(f.board(f.a).id).not.toBe(id);
    });

    it('moves a disconnected Turdtris board and stops at the persisted board when the player returns', async () => {
        const f = fixture('turdtris');
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id } = f.board(f.a);
        await f.send(f.b, 'join', { id });
        await f.send(f.a, 'start', { id });
        f.advance(3000);
        await f.send(f.b, 'input', { id, sequence: 1, inputs: ['drop'] });
        const originalScore = f.board(f.b).match.self.board.score;
        f.b.readyState = 3;
        await f.transport.presenceChanged(f.b.deserializeAttachment());
        f.advance(5000);
        await f.send(f.a, 'sync');
        expect(f.board(f.a)).toMatchObject({ id, disconnectedSeats: ['b'] });
        const scoreOnReturn = f.board(f.a).match.boards.b.score;
        expect(scoreOnReturn).toBeGreaterThan(originalScore);

        const returned = f.connect('c' + '3'.repeat(32), 'seat-black');
        await f.send(returned, 'sync');
        expect(f.board(returned)).toMatchObject({ id, seat: 'b', match: { self: { sequence: 1, board: { score: scoreOnReturn } } } });
        f.advance(2000);
        await f.send(f.a, 'sync');
        expect(f.board(f.a).match.boards.b.score).toBe(scoreOnReturn);
        await f.send(returned, 'input', { id, sequence: 2, inputs: ['drop'] });
        expect(f.board(returned).match.self.sequence).toBe(2);
        await f.send(f.a, 'leave', { id });
        expect(f.board(returned)).toMatchObject({ id, seat: 'b', match: { computerSeats: ['a'] } });
        f.advance(2000);
        await f.send(returned, 'sync');
        expect(f.board(returned).match.boards.a.score).toBeGreaterThan(0);
    });

    it.each([
        ['J', 'c', 1, 2],
        ['2', 'c', 1, 4],
        ['Q', 'd', -1, 2]
    ])('uses the proper next seat for a four-player %s', (rank, turn, direction, count) => {
        const id = 'eights-rule-fixture';
        const { suits, ranks } = globalThis.CrapeightsRules;
        const card = name => suits.indexOf('S') * ranks.length + ranks.indexOf(name);
        const match = new CrapeightsMatch(id, null, true);
        const saved = match.checkpoint();
        saved.hands = { a: [card(rank), card('7')], b: [card('5'), card('6')], c: [card('9')], d: [card('10')] };
        saved.discard = [card('K')];
        saved.activeSuit = 'S';
        const allocated = new Set([...saved.discard, ...Object.values(saved.hands).flat()]);
        saved.deck = Array.from({ length: 52 }, (_, index) => index).filter(index => !allocated.has(index));
        const live = CrapeightsMatch.restore(saved);
        expect(live.command('a', { id, version: 1, revision: 0, action: 'play', card: card(rank) })).toEqual({ ok: true });
        expect(live.view(null)).toMatchObject({ turn, direction, counts: { b: count }, hand: [] });
    });

    it.each([[[]], [['d']], [['b', 'd']], [['b', 'c', 'd']]])(
        'starts flexible Eights with humans in %j and computers in the other seats', async seats => {
            const f = fixture('crapeights');
            await f.send(f.a, 'open', { mode: 'flex' });
            const { id } = f.board(f.a);
            for (const [index, seat] of seats.entries()) {
                const player = index === 0 ? f.b : f.connect('c' + String(index + 2).repeat(32), seat);
                await f.send(player, 'join', { id, seat });
                expect(f.board(player).seat).toBe(seat);
            }
            await f.send(f.a, 'start', { id });
            const view = f.board(f.a);
            expect(view).toMatchObject({ mode: 'flex', occupied: ['a', ...seats], seat: 'a', waiting: false });
            expect(view.match.computerSeats).toEqual(['b', 'c', 'd'].filter(seat => !seats.includes(seat)));
            expect(Object.keys(view.match.score)).toEqual(['a', 'b', 'c', 'd']);
            expect(view.match.hand).toHaveLength(7);
            await f.send(f.a, 'sync');
            expect(f.board(f.a).match).toEqual(view.match);
            if (!seats.length) expect(f.board(f.b).match.hand).toEqual([]);
        }
    );

    it('ends and rematches four-seat Eights without moving the remaining humans', async () => {
        const f = fixture('crapeights');
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id, tableId } = f.board(f.a);
        await f.send(f.b, 'join', { id, seat: 'd' });
        await f.send(f.a, 'start', { id });

        const key = 'game-night-crapeights:' + ref;
        const record = await f.storage.get(key);
        const match = record.crapeights.match;
        const { suits, ranks, target } = globalThis.CrapeightsRules;
        const card = name => suits.indexOf('S') * ranks.length + ranks.indexOf(name);
        match.hands = { a: [card('7')], b: [card('2')], c: [card('3')], d: [card('4')] };
        match.discard = [card('K')];
        match.activeSuit = 'S';
        match.score.a = target - 1;
        const allocated = new Set([...match.discard, ...Object.values(match.hands).flat()]);
        match.deck = Array.from({ length: 52 }, (_, index) => index).filter(index => !allocated.has(index));
        await f.storage.put(key, record);
        await f.send(f.a, 'play', { id, revision: match.revision, card: card('7') });
        expect(f.board(f.b).match).toMatchObject({ result: { winner: 'a', reason: 'score' }, roundResult: { points: 9 } });
        await f.send(f.a, 'rematch', { id });
        expect(f.board(f.a).id).toBe(id);
        await f.send(f.b, 'rematch', { id });
        expect(f.board(f.a).id).not.toBe(id);
        expect(f.board(f.b)).toMatchObject({ tableId, seat: 'd', occupied: ['a', 'd'], match: { round: 1, computerSeats: ['b', 'c'] } });
    });

    it('starts Rummy against the computer and keeps card identities private', async () => {
        const f = fixture('turdrummy');
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id } = f.board(f.a);
        await f.send(f.a, 'start', { id });
        const host = f.board(f.a);
        expect(host).toMatchObject({ seat: 'a', waiting: false, occupied: ['a'], match: {
            computerSeats: ['b'], revision: 2, phase: 'draw', turn: 'a'
        } });
        expect(host.match.hand).toHaveLength(10);
        expect(f.board(f.b).match.hand).toEqual([]);
        await f.send(f.a, 'sync');
        expect(f.board(f.a)).toEqual(host);
    });

    it('covers an interrupted Rummy discard without returning the card taken from discard', async () => {
        const f = fixture('turdrummy');
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id, tableId } = f.board(f.a);
        await f.send(f.b, 'join', { id });
        await f.send(f.b, 'leave', { id });
        expect(f.board(f.b)).toMatchObject({ seat: null, waiting: true, hasOpenSeat: true });
        await f.send(f.b, 'join', { id });
        await f.send(f.a, 'start', { id });
        await f.send(f.b, 'draw-discard', { id, revision: 0 });
        const held = f.board(f.b).match.blocked;
        expect(held).not.toBeNull();
        f.b.readyState = 3;
        await f.transport.presenceChanged(f.b.deserializeAttachment());
        expect(f.board(f.a)).toMatchObject({ id, disconnectedSeats: ['b'], match: { revision: 2, turn: 'a' } });
        const returned = f.connect(guest, 'seat-black');
        await f.send(returned, 'sync');
        expect(f.board(returned)).toMatchObject({ id, tableId, seat: 'b', disconnectedSeats: [] });
        expect(f.board(returned).match.hand.map(card => card.id)).toContain(held);
        await f.send(returned, 'leave', { id });
        expect(f.board(f.a)).toMatchObject({ id, tableId, occupied: ['a'], match: { computerSeats: ['b'] } });
        expect(f.board(returned)).toMatchObject({ seat: null, match: { hand: [] } });
        expect(f.board(returned)).not.toHaveProperty('upNext');

        await f.send(f.a, 'resign', { id, revision: 2 });
        await f.send(f.a, 'rematch', { id });
        expect(f.board(f.a)).toMatchObject({ tableId, occupied: ['a'], match: { round: 1, computerSeats: ['b'] } });
        expect(f.board(f.a).id).not.toBe(id);
    });

    it.each([[[]], [['four']], [['two', 'four']], [['two', 'three', 'four']]])(
        'fills open Crapjack seats with computers for %j', async seats => {
            const f = fixture('turdjack');
            await f.send(f.a, 'open', { mode: 'flex' });
            const { id } = f.board(f.a);
            for (const [index, seat] of seats.entries()) {
                const player = index === 0 ? f.b : f.connect('c' + String(index + 2).repeat(32), seat);
                await f.send(player, 'join', { id, seat });
                expect(f.board(player).seat).toBe(seat);
            }
            await f.send(f.a, 'start', { id });
            const view = f.board(f.a);
            expect(view).toMatchObject({ mode: 'flex', occupied: ['one', ...seats], seat: 'one', waiting: false });
            const computers = ['two', 'three', 'four'].filter(seat => !seats.includes(seat));
            expect(view.match.computerSeats).toEqual(computers);
            expect(view.match.players).toEqual(['one', 'two', 'three', 'four']);
            for (const seat of computers) expect(view.match.table[seat]).toMatchObject({ wager: 10, ready: true });
            await f.send(f.a, 'sync');
            expect(f.board(f.a).match).toEqual(view.match);
        }
    );

    it('settles the same Crapjack hand with an absent guest and transfers host controls on departure', async () => {
        const f = fixture('turdjack');
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id, tableId } = f.board(f.a);
        await f.send(f.b, 'join', { id, seat: 'two' });
        await f.send(f.a, 'start', { id });
        const key = 'game-night-turdjack:' + ref;
        const record = await f.storage.get(key);
        const order = [8, 9, 22, 21, 35, 6, 7, 19, 20, 32];
        record.turdjack.match.shoe = [...record.turdjack.match.shoe.filter(card => !order.includes(card)), ...order.slice().reverse()];
        await f.storage.put(key, record);

        await f.send(f.a, 'wager', { id, revision: f.board(f.a).match.revision, chips: 10 });
        f.b.readyState = 3;
        await f.transport.presenceChanged(f.b.deserializeAttachment());
        expect(f.board(f.a)).toMatchObject({ disconnectedSeats: ['two'], match: { phase: 'play', active: 'one' } });
        await f.send(f.a, 'stand', { id, revision: f.board(f.a).match.revision });
        expect(f.board(f.a).match).toMatchObject({ phase: 'settled', table: { two: { wager: 10, hands: [{ count: 2, outcome: 'win' }] } } });

        const returned = f.connect(guest, 'seat-black');
        await f.send(returned, 'sync');
        expect(f.board(returned)).toMatchObject({ id, seat: 'two', match: { self: { chips: 1010 } } });
        expect(f.board(returned).match.actions).not.toContain('finish');
        await f.send(f.a, 'leave', { id });
        expect(f.board(returned)).toMatchObject({ id, tableId, seat: 'two', occupied: ['two'], match: { computerSeats: ['one', 'three', 'four'] } });
        expect(f.board(returned).match.actions).toContain('finish');
        await f.send(returned, 'finish', { id, revision: f.board(returned).match.revision });
        expect(f.board(returned).match.result).toEqual({ reason: 'table-ended' });
        await f.send(returned, 'rematch', { id });
        expect(f.board(returned)).toMatchObject({ tableId, seat: 'two', match: { round: 1, self: { chips: 1000 } } });
        expect(f.board(returned).id).not.toBe(id);
    });

    it('negotiates snapshots per socket and includes the confirmed seat and turn', async () => {
        const f = fixture(), move = await f.start();
        await f.send(f.b, undefined, { t: 'hello', lastSeq: 0 });
        const initial = f.b.frames.at(-1);
        expect(initial).toMatchObject({
            t: 'snapshot', seq: expect.any(Number), phase: 'playing',
            currentMatchId: move.id, yourSeat: 'b', turn: 'w'
        });
        expect(f.b.deserializeAttachment()).toMatchObject({ playerId: 'seat-black', seat: 'b' });
        await f.send(f.a, 'move', move);
        expect(f.a.frames.at(-1).t).toBe('match-state');
        const moved = f.b.frames.at(-1);
        expect(moved).toMatchObject({ t: 'snapshot', currentMatchId: move.id, yourSeat: 'b', turn: 'b' });
        expect(moved.seq).toBe(initial.seq + 1);
    });

    it('reports a hidden match as open, never as a lobby, when a block clears a seated view', async () => {
        const f = fixture();
        const { id } = await f.start();
        await f.send(f.a, undefined, { t: 'hello', lastSeq: 0 });
        const { seq } = f.a.frames.at(-1);
        f.actors.get(actor).canSee = subject => subject === sid;
        f.transport.reconcile();
        // The board stays hidden, but the open match is not described as "no table yet".
        expect(f.a.frames.at(-1)).toMatchObject({
            t: 'snapshot', seq, phase: 'playing', currentMatchId: id, yourSeat: null, turn: null, state: null
        });
        expect(f.a.deserializeAttachment()).toMatchObject({ seat: null, subjects: [] });
        const before = f.a.frames.length;
        await f.send(f.a, undefined, { t: 'hello', lastSeq: seq });
        expect(f.a.frames.slice(before)).toEqual([f.a.frames[before - 1]]);
        // A change published while the view is hidden keeps saying so.
        await f.send(f.b, 'resign', { id, revision: 0 });
        expect(f.a.frames.at(-1)).toMatchObject({
            t: 'snapshot', phase: 'finished', currentMatchId: id, yourSeat: null, state: null
        });
    });

    it('keeps a blocked spectator hidden so reconcile cannot send a lobby snapshot', async () => {
        const f = fixture();
        const watch = 'c' + '3'.repeat(32);
        const spectator = f.connect(watch, 'seat-watch');
        const move = await f.start();
        await f.send(spectator, undefined, { t: 'hello', lastSeq: 0 });
        f.actors.get(watch).canSee = () => false;
        await f.send(f.a, 'move', move);
        expect(spectator.frames.at(-1)).toMatchObject({
            t: 'snapshot', phase: 'playing', currentMatchId: move.id, yourSeat: null, turn: null, state: null
        });
        const blocked = spectator.deserializeAttachment();
        // A privacy block must leave the redacted match on the socket. reconcile()
        // does not load the table and replays only this summary.
        expect(blocked.hidden).toEqual({ phase: 'playing', id: move.id });
        spectator.serializeAttachment({ ...blocked, subjects: [sid, 'seat-black'] });
        f.transport.reconcile();
        expect(spectator.frames.at(-1)).toMatchObject({
            t: 'snapshot', phase: 'playing', currentMatchId: move.id, yourSeat: null, turn: null, state: null
        });
        expect(spectator.deserializeAttachment().hidden).toEqual({ phase: 'playing', id: move.id });
        const lateId = 'c' + '4'.repeat(32);
        const late = f.connect(lateId, 'seat-late');
        f.actors.get(lateId).canSee = () => false;
        await f.send(late, undefined, { t: 'hello', lastSeq: 0 });
        expect(late.deserializeAttachment().hidden).toEqual({ phase: 'playing', id: move.id });
        late.serializeAttachment({ ...late.deserializeAttachment(), subjects: [sid] });
        f.transport.reconcile();
        expect(late.frames.at(-1)).toMatchObject({
            t: 'snapshot', phase: 'playing', currentMatchId: move.id, state: null, yourSeat: null
        });
    });

    it('keeps the table, its tableId and the roster when a guest leaves mid-match', async () => {
        const f = fixture();
        const { id } = await f.start();
        const saved = () => f.storage.get(ARCADE_TAG + ':' + ref);
        await f.send(f.b, 'leave', { id });
        expect(f.b.frames.at(-1)).toEqual({ t: 'match-error', reason: 'seat-held' });
        expect((await saved()).chess).toMatchObject({ id, tableId: id, seats: { w: sid, b: 'seat-black' } });
        expect(f.board(f.a)).toMatchObject({ id, tableId: id, seat: 'w', waiting: false });
        expect(f.board(f.b)).toMatchObject({ id, seat: 'b' });
        expect(f.storage.delete).not.toHaveBeenCalled();
    });

    it('frees a guest seat after the match ends without deleting the table', async () => {
        const f = fixture();
        const { id } = await f.start();
        await f.send(f.b, 'resign', { id, revision: 0 });
        await f.send(f.b, 'leave', { id });
        expect(f.storage.delete).not.toHaveBeenCalled();
        const record = (await f.storage.get(ARCADE_TAG + ':' + ref)).chess;
        expect(record).toMatchObject({ tableId: id, host: sid, seats: { w: sid, b: null }, match: null });
        expect(record.id).not.toBe(id);
        // The host keeps the same table with an open seat, and the same guest can sit down again.
        expect(f.board(f.a)).toMatchObject({ id: record.id, tableId: id, seat: 'w', waiting: true, hasOpenSeat: true });
        expect(f.board(f.b)).toMatchObject({ id: record.id, tableId: id, seat: null });
        await f.send(f.b, 'join', { id: record.id });
        expect(f.board(f.b)).toMatchObject({ tableId: id, seat: 'b', waiting: false });
    });

    it('still says lobby when the host has closed the table', async () => {
        const f = fixture();
        const { id } = await f.start();
        await f.send(f.b, undefined, { t: 'hello', lastSeq: 0 });
        await f.send(f.a, 'leave', { id });
        expect(f.b.frames.at(-1)).toMatchObject({ t: 'snapshot', phase: 'lobby', currentMatchId: null, state: null });
    });

    it('answers a seated player’s foreground probe without changing the match', async () => {
        const f = fixture();
        await f.start();
        const writes = f.storage.put.mock.calls.length, reads = f.storage.get.mock.calls.length;
        const hostFrames = f.a.frames.length;
        await f.send(f.b, 'ping', { nonce: 7 });
        expect(f.b.frames.at(-1)).toEqual({ t: 'pong', nonce: 7 });
        expect(f.storage.put).toHaveBeenCalledTimes(writes);
        expect(f.storage.get).toHaveBeenCalledTimes(reads);
        expect(f.a.frames).toHaveLength(hostFrames);
        f.actors.delete(guest);
        await f.send(f.b, 'ping', { nonce: 8 });
        expect(f.b.close).toHaveBeenCalledWith(4403, 'room membership ended');
        expect(f.b.frames.at(-1)).toEqual({ t: 'pong', nonce: 7 });
    });

    it('withholds an uncommitted move and permits a retry against the durable revision', async () => {
        const f = fixture(), move = await f.start();
        const before = f.b.frames.length;
        f.storage.put.mockRejectedValueOnce(Error('fixture failure'));
        await f.send(f.a, 'move', move);
        expect(f.a.frames.at(-1)).toEqual({ t: 'match-error', reason: 'storage-unavailable' });
        expect(f.b.frames).toHaveLength(before);
        expect(f.board(f.b).match.moves).toEqual([]);
        await f.send(f.a, 'move', move);
        expect(f.board(f.b).match.moves).toEqual(['e2e4']);
    });

    it('removes the view after a block and fences queued commands after membership ends', async () => {
        const f = fixture(), move = await f.start();
        f.actors.get(actor).canSee = subject => subject === sid;
        f.transport.reconcile();
        expect(f.board(f.a)).toBeNull();
        await f.send(f.a, 'move', move);
        expect(f.a.frames.at(-1)).toEqual({ t: 'match-error', reason: 'unavailable' });
        f.actors.delete(actor);
        f.transport.reconcile();
        const writes = f.storage.put.mock.calls.length;
        await f.send(f.a, 'move', move);
        expect(f.storage.put.mock.calls).toHaveLength(writes);
        expect(f.a.close).toHaveBeenCalledWith(4403, 'room membership ended');
    });

    it('commits the accepted invitation with the reserved capacity and admits its guest', async () => {
        const f = fixture();
        await f.send(f.a, 'open');
        const { id } = f.board(f.b);
        const scope = { room, ref, host: sid, match: id };
        const acceptance = { sid: 'invited-guest' };
        f.storage.put.mockRejectedValueOnce(Error('fixture failure'));
        await expect(f.transport.reserveGuestSeat(scope, acceptance.sid, 61000, 'invite', acceptance)).rejects.toThrow('fixture failure');
        expect(await f.storage.get('invite')).toBeUndefined();
        expect(await f.transport.hasGuestSeat(scope, id, sid)).toBe(true);
        expect(await f.transport.reserveGuestSeat(scope, acceptance.sid, 61000, 'invite', acceptance)).toBe(true);
        expect(await f.storage.get('invite')).toEqual(acceptance);
        expect(await f.transport.hasGuestSeat(scope, id, sid)).toBe(false);
        await f.send(f.b, 'join', { id });
        expect(f.b.frames.at(-1)).toEqual({ t: 'match-error', reason: 'seat-unavailable' });
        f.actors.get(guest).betaSid = acceptance.sid;
        f.b.serializeAttachment({ ...f.b.deserializeAttachment(), betaSid: acceptance.sid });
        await f.send(f.b, 'join', { id });
        expect(f.board(f.b)).toMatchObject({ seat: 'b', waiting: false });
        expect((await f.storage.get(ARCADE_TAG + ':' + ref)).claims).toBeUndefined();
    });

    it.each([
        ['turdspades', 'west', 'north', 'east'],
        ['crapeights', 'b', 'c', 'd'],
        ['turdjack', 'two', 'three', 'four']
    ])('projects playable seats to each %s visitor while a room grant is pending', async (game, held, open, last) => {
        const f = fixture(game);
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id } = f.board(f.a);
        const scope = { room, ref, host: sid, match: id };
        const holder = 'reserved-grant-holder';
        const subject = 'reserved-seat-recipient';
        const invited = f.connect('c' + '3'.repeat(32), subject);

        expect(await f.transport.roomGrants.hold(scope, { holder, until: 61000, write: {} })).toBe(true);
        await f.send(f.b, undefined, { t: 'hello', lastSeq: 0 });
        expect(f.b.frames.at(-1)).toMatchObject({
            t: 'snapshot', phase: 'lobby', state: { hasOpenSeat: true, joinableSeats: [open, last] }
        });
        expect(JSON.stringify(f.b.frames.at(-1))).not.toContain(holder);
        await f.send(f.b, 'join', { id, seat: held });
        expect(f.b.frames.at(-1)).toMatchObject({ t: 'match-error', reason: 'seat-unavailable' });
        await f.send(f.b, 'join', { id, seat: open });
        expect(f.board(f.b).seat).toBe(open);

        expect(await f.transport.roomGrants.seat(scope, { subject, holder, until: 61000, write: {} })).toBe(held);
        expect(f.board(invited)).toMatchObject({ seat: null, hasOpenSeat: true, joinableSeats: [held] });
        expect(JSON.stringify(f.board(invited))).not.toContain(subject);
        const visitor = f.connect('c' + '4'.repeat(32), 'ordinary-visitor');
        await f.send(visitor, 'sync');
        expect(f.board(visitor)).toMatchObject({ hasOpenSeat: true, joinableSeats: [last] });
        await f.send(invited, 'join', { id, seat: 'next' });
        expect(f.board(invited).seat).toBe(held);
    });

    it('commits only the table-scoped hash with the seat and binds hello to its guest', async () => {
        const f = fixture();
        await f.send(f.a, 'open');
        const { id } = f.board(f.a);
        const scope = { room, ref, host: sid, match: id, tableId: id, game: 'chess' };
        const pass = '7'.repeat(64);
        const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pass))).toString('hex');
        const accepted = { scope, sid: 'seat-black', exp: 60000, version: '1' };
        expect(await f.transport.reserveGuestSeat(scope, accepted.sid, 59000, 'invite', accepted, hash)).toBe(true);
        const [write] = f.storage.put.mock.calls.at(-1);
        expect(JSON.stringify(write)).not.toContain(pass);
        expect(await readGameNightPass(f.storage, id, pass)).toEqual(accepted);
        expect(await readGameNightPass(f.storage, '14111111-1111-4111-8111-111111111111', pass)).toBeUndefined();
        f.actors.get(guest).gameGuest = scope;
        await f.send(f.b, undefined, { t: 'hello', lastSeq: 0, pass });
        expect(f.b.frames.at(-1)).toMatchObject({ t: 'snapshot', phase: 'lobby' });
        await f.send(f.a, undefined, { t: 'hello', lastSeq: 0, pass });
        expect(f.a.close).toHaveBeenCalledWith(4403, 'table pass unavailable');
    });

    it('extends an accepted seat once when the invited guest reaches the exact match', async () => {
        const f = fixture();
        await f.send(f.a, 'open');
        const { id } = f.board(f.b);
        const scope = { room, ref, host: sid, match: id };
        const guestBinding = f.actors.get(guest);
        guestBinding.gameGuest = { ...scope, game: 'chess' };
        await f.transport.reserveGuestSeat(scope, guestBinding.betaSid, 61000, 'invite', {});
        const saved = () => f.storage.get(ARCADE_TAG + ':' + ref);
        f.advance(59000);
        await f.send(f.b, 'sync');
        expect((await saved()).claims).toEqual([{ sid: guestBinding.betaSid, until: 120000, connected: true }]);
        f.advance(59000);
        f.b.serializeAttachment({ ...f.b.deserializeAttachment(), synced: false });
        await f.send(f.b, 'sync');
        expect((await saved()).claims[0].until).toBe(120000);
        await f.send(f.b, 'join', { id });
        expect(f.board(f.b)).toMatchObject({ id, seat: 'b' });
        expect((await saved()).claims).toBeUndefined();
    });

    it('releases an unused seat after its deadline while keeping the host table', async () => {
        const f = fixture();
        await f.send(f.a, 'open');
        const { id } = f.board(f.b);
        const scope = { room, ref, host: sid, match: id };
        expect(await f.transport.reserveGuestSeat(scope, 'invited-guest', 61000, 'invite', {})).toBe(true);
        expect(await f.storage.getAlarm()).toBe(61000);
        f.advance(60000);
        await f.transport.maintain();
        expect(await f.storage.getAlarm()).toBe(1000 + GAME_NIGHT_LENGTH);
        expect(f.board(f.a)).toMatchObject({ id, waiting: true, hasOpenSeat: true });
        await f.send(f.b, 'join', { id });
        expect(f.board(f.b)).toMatchObject({ id, seat: 'b' });
    });

    it('keeps the original night deadline through a rematch and host reopen', async () => {
        const f = fixture(), { id } = await f.start();
        const scope = { room, ref, tableId: id, host: sid };
        const end = 1000 + GAME_NIGHT_LENGTH;
        expect(await f.transport.guestNightEndsAt(scope)).toBe(end);
        expect(await f.transport.guestNightEndsAt({ ...scope, host: 'different-host' })).toBe(0);
        f.advance(2000);
        await f.send(f.b, 'resign', { id, revision: 0 });
        await f.send(f.a, 'start-rematch', { id });
        const next = f.board(f.a).id;
        expect(next).not.toBe(id);
        expect(await f.transport.guestNightEndsAt(scope)).toBe(end);
        await f.send(f.a, 'leave', { id: next });
        await f.send(f.a, 'open');
        expect(f.board(f.a)).toMatchObject({ tableId: id, seat: 'w' });
        expect(await f.storage.getAlarm()).toBe(end);
        expect(await f.transport.guestNightEndsAt(scope)).toBe(end);
        f.advance(GAME_NIGHT_LENGTH - 2000);
        await f.transport.maintain();
        expect(f.board(f.a)).toBeNull();
        expect(f.board(f.b)).toBeNull();
    });

    it.each([
        ['chess', 'w', 'b'],
        ['crapeights', 'a', 'b'],
        ['turdrummy', 'a', 'b'],
        ['turdspades', 'south', 'west'],
        ['turdjack', 'one', 'two'],
        ['turdtris', 'a', 'b'],
        ['turdomania', 'a', 'b'],
        ['turdrush', 'a', 'b'],
        ['turdanoid', 'a', 'b']
    ])('lets the %s room host replace a closed table after handing off the last seat', async (game, roomHostSeat, guestSeat) => {
        const f = fixture(game);
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id, tableId } = f.board(f.a);
        await f.send(f.b, 'join', { id, seat: guestSeat });
        if (f.board(f.a).waiting) await f.send(f.a, 'start', { id });
        expect(f.board(f.b)).toMatchObject({ id, tableId, seat: guestSeat, waiting: false });
        const invitation = { room, ref, host: sid, match: id, tableId, game };
        f.actors.get(guest).gameGuest = invitation;

        await f.send(f.a, 'leave', { id });
        expect(f.board(f.b)).toMatchObject({ id, tableId, occupied: [guestSeat] });
        expect(await f.transport.resumeGuest(invitation, f.actors.get(guest).betaSid)).toBe(true);
        await f.send(f.a, 'open');
        expect(f.a.frames.at(-1)).toMatchObject({ t: 'match-error', reason: 'unavailable' });
        expect(f.board(f.b).tableId).toBe(tableId);

        await f.send(f.b, 'leave', { id });
        expect(f.board(f.a)).toBeNull();
        const visitor = f.connect('c' + '3'.repeat(32), 'room-visitor');
        await f.send(visitor, 'open');
        expect(visitor.frames.at(-1)).toMatchObject({ t: 'match-error', reason: 'unavailable' });
        // The player can close the table and navigate away before the room host
        // returns to the picker. Visibility of the retired seat cannot block it.
        f.actors.get(actor).canSee = subject => subject !== f.actors.get(guest).betaSid;
        f.advance(2000);
        await f.send(f.a, 'open');
        const replacement = f.board(f.a);
        expect(replacement).toMatchObject({ seat: roomHostSeat, waiting: true, match: null });
        expect(replacement.id).not.toBe(id);
        expect(replacement.tableId).not.toBe(tableId);
        expect(await f.transport.guestNightEndsAt(invitation)).toBe(0);
        expect(await f.transport.guestNightEndsAt({ ...invitation, tableId: replacement.tableId })).toBe(1000 + GAME_NIGHT_LENGTH);
        expect(await f.transport.resumeGuest(invitation, f.actors.get(guest).betaSid)).toBe(false);
        await f.send(f.b, 'join', { id: replacement.id, seat: guestSeat });
        expect(f.b.frames.at(-1)).toMatchObject({ t: 'match-error', reason: 'unavailable' });
        expect(f.board(f.b)).toBeNull();

        const legacyActor = 'c' + '4'.repeat(32);
        const legacy = f.connect(legacyActor, 'legacy-invite-guest');
        const { tableId: _unbound, ...legacyInvitation } = invitation;
        f.actors.get(legacyActor).gameGuest = legacyInvitation;
        await f.send(legacy, undefined, { t: 'hello', lastSeq: 0 });
        expect(legacy.frames.at(-1)).toMatchObject({ t: 'snapshot', canOpen: false, yourSeat: null, state: null });
        await f.send(legacy, 'join', { id: replacement.id, seat: guestSeat });
        expect(legacy.frames.at(-1)).toMatchObject({ t: 'match-error', reason: 'unavailable' });

        const freshActor = 'c' + '5'.repeat(32), freshSubject = 'replacement-invite-guest';
        const fresh = f.connect(freshActor, freshSubject);
        const freshInvitation = { ...invitation, match: replacement.id, tableId: replacement.tableId };
        f.actors.get(freshActor).gameGuest = freshInvitation;
        expect(await f.transport.reserveGuestSeat(freshInvitation, freshSubject, 60_000, 'replacement-invitation', {})).toBe(true);
        await f.send(fresh, 'join', { id: replacement.id, seat: guestSeat });
        expect(f.board(fresh)).toMatchObject({ id: replacement.id, tableId: replacement.tableId, seat: guestSeat });
    });

    it('counts confirmed guest play toward idle, while sync and refused moves leave it alone', async () => {
        const f = fixture(), { id } = await f.start();
        const binding = f.actors.get(guest);
        binding.gameGuest = { room, ref, host: sid, match: id, tableId: id, game: 'chess' };
        await f.send(f.b, 'sync');
        await f.send(f.b, 'move', { id, revision: 0, move: 'e7e5' });
        expect(f.guestActivity).not.toHaveBeenCalled();
        await f.send(f.a, 'move', { id, revision: 0, move: 'e2e4' });
        const move = { id, revision: 1, move: 'e7e5' };
        f.storage.put.mockRejectedValueOnce(Error('match write failed'));
        await f.send(f.b, 'move', move);
        expect(f.b.frames.at(-1)).toMatchObject({ t: 'match-error', reason: 'storage-unavailable' });
        expect(f.guestActivity).not.toHaveBeenCalled();

        f.guestActivity.mockRejectedValueOnce(Error('registry unavailable'));
        await f.send(f.b, 'move', move);
        expect(f.guestActivity).toHaveBeenCalledExactlyOnceWith(binding);
        expect(f.board(f.a).match.moves).toEqual(['e2e4', 'e7e5']);
        expect(f.b.frames.at(-1).t).toBe('match-state');
    });

    it('renews a watcher on the first visible match sync without counting repeats or keepalives', async () => {
        const f = fixture('turdspades');
        const north = f.connect('c' + '3'.repeat(32), 'seat-north');
        const east = f.connect('c' + '4'.repeat(32), 'seat-east');
        const watchActor = 'c' + '5'.repeat(32);
        const watcher = f.connect(watchActor, 'seat-watch');
        await f.send(f.a, 'open');
        const { id, tableId } = f.board(f.a);
        await f.send(f.b, 'join', { id, seat: 'west' });
        await f.send(north, 'join', { id, seat: 'north' });
        await f.send(east, 'join', { id, seat: 'east' });
        const binding = f.actors.get(watchActor);
        binding.gameGuest = { room, ref, host: sid, match: id, tableId, game: 'turdspades', watch: true };
        await f.send(watcher, 'ping', { nonce: 1 });
        expect(f.guestActivity).not.toHaveBeenCalled();
        await f.send(watcher, undefined, { t: 'hello', lastSeq: 0 });
        expect(f.board(watcher)).toMatchObject({ tableId, watchOnly: true, seat: null, match: { hand: [] } });
        expect(f.guestActivity).toHaveBeenCalledExactlyOnceWith(binding);
        await f.send(watcher, 'sync');
        await f.send(watcher, 'ping', { nonce: 2 });
        expect(f.guestActivity).toHaveBeenCalledTimes(1);

        const hidden = f.connect(watchActor, 'seat-watch');
        const hiddenBinding = f.actors.get(watchActor);
        hiddenBinding.gameGuest = binding.gameGuest;
        hiddenBinding.canSee = () => false;
        await f.send(hidden, undefined, { t: 'hello', lastSeq: 0 });
        expect(f.board(hidden)).toBeNull();
        expect(f.guestActivity).toHaveBeenCalledTimes(1);
    });

    async function watchedSpades() {
        const f = fixture('turdspades');
        const north = f.connect('c' + '3'.repeat(32), 'seat-north');
        const east = f.connect('c' + '4'.repeat(32), 'seat-east');
        const watchActor = 'c' + '5'.repeat(32);
        const watcher = f.connect(watchActor, 'seat-watch');
        await f.send(f.a, 'open');
        const { id, tableId } = f.board(f.a);
        await f.send(f.b, 'join', { id, seat: 'west' });
        await f.send(north, 'join', { id, seat: 'north' });
        await f.send(east, 'join', { id, seat: 'east' });
        const binding = f.actors.get(watchActor);
        binding.gameGuest = { room, ref, host: sid, match: id, tableId, game: 'turdspades', watch: true };
        await f.send(watcher, undefined, { t: 'hello', lastSeq: 0 });
        return { f, id, tableId, watcher, binding, watchActor };
    }

    it('keeps a watch-only guest read-only and every player in the same seat after a full-table rematch', async () => {
        const f = fixture('turdspades');
        const north = f.connect('c' + '3'.repeat(32), 'seat-north');
        const east = f.connect('c' + '4'.repeat(32), 'seat-east');
        const watchActor = 'c' + '5'.repeat(32);
        const watcher = f.connect(watchActor, 'seat-watch');
        await f.send(f.a, 'open');
        const { id, tableId } = f.board(f.a);
        await f.send(f.b, 'join', { id, seat: 'west' });
        await f.send(north, 'join', { id, seat: 'north' });
        f.actors.get(watchActor).gameGuest = { room, ref, host: sid, match: id, tableId, game: 'turdspades', watch: true };
        await f.send(east, 'join', { id, seat: 'east' });
        await f.send(watcher, undefined, { t: 'hello', lastSeq: 0 });
        const players = [f.a, f.b, north, east];
        const seats = players.map(socket => f.board(socket).seat);
        expect(f.board(watcher)).toMatchObject({ watchOnly: true, seat: null, match: { hand: [] } });

        await f.send(f.a, 'resign', { id, revision: f.board(f.a).match.revision ?? 0 });
        for (const socket of players) await f.send(socket, 'rematch', { id });
        const next = f.board(f.a).id;
        expect(next).not.toBe(id);
        expect(players.map(socket => f.board(socket).seat)).toEqual(seats);
        // Privacy ruling #557/#560: an explicit watch invite never becomes a seat or receives a hand.
        await f.send(watcher, 'sync');
        expect(f.board(watcher)).toMatchObject({ id: next, watchOnly: true, seat: null, match: { hand: [] } });
        expect(f.board(watcher).upNext).toBeUndefined();
    });

    it('projects a watch-only invitation with no seat and no hand even when the table has it seated', async () => {
        const f = fixture('turdspades');
        const north = f.connect('c' + '3'.repeat(32), 'seat-north');
        const eastActor = 'c' + '4'.repeat(32);
        const east = f.connect(eastActor, 'seat-east');
        await f.send(f.a, 'open');
        const { id, tableId } = f.board(f.a);
        await f.send(f.b, 'join', { id, seat: 'west' });
        await f.send(north, 'join', { id, seat: 'north' });
        await f.send(east, 'join', { id, seat: 'east' });
        expect(f.board(east).match.hand).toHaveLength(13);
        // The table still lists this person in a seat, but the invitation is watch-only.
        const returned = f.connect(eastActor, 'seat-east');
        f.actors.get(eastActor).gameGuest = { room, ref, host: sid, match: id, tableId, game: 'turdspades', watch: true };
        await f.send(returned, undefined, { t: 'hello', lastSeq: 0 });
        expect(returned.frames.at(-1)).toMatchObject({ t: 'snapshot', yourSeat: null, canOpen: false });
        expect(f.board(returned)).toMatchObject({ watchOnly: true, seat: null, match: { hand: [] } });
        expect(returned.deserializeAttachment().seat).toBeNull();
        expect(JSON.stringify(returned.frames)).not.toMatch(/"playable":/);

        await f.send(f.a, 'resign', { id, revision: f.board(f.a).match.revision ?? 0 });
        await f.send(f.a, 'start-rematch', { id });
        const next = f.board(f.a).id;
        expect(next).not.toBe(id);
        expect(returned.frames.at(-1)).toMatchObject({ t: 'snapshot', currentMatchId: next, yourSeat: null });
        expect(f.board(returned)).toMatchObject({ id: next, watchOnly: true, seat: null, match: { hand: [] } });
        expect(JSON.stringify(returned.frames)).not.toMatch(/"playable":/);
    });

    it('never seats a watch-only guest from a stale next-game line when the host reopens', async () => {
        const f = fixture('turdspades');
        const north = f.connect('c' + '3'.repeat(32), 'seat-north');
        const east = f.connect('c' + '4'.repeat(32), 'seat-east');
        const watchActor = 'c' + '5'.repeat(32);
        const watcher = f.connect(watchActor, 'seat-watch');
        await f.send(f.a, 'open');
        const { id, tableId } = f.board(f.a);
        await f.send(f.b, 'join', { id, seat: 'west' });
        await f.send(north, 'join', { id, seat: 'north' });
        await f.send(east, 'join', { id, seat: 'east' });
        // Lined up before the invitation was known to be watch-only; the checkpoint keeps the line.
        await f.send(watcher, undefined, { t: 'hello', lastSeq: 0 });
        const saved = () => f.storage.put.mock.calls.at(-1)[1].turdspades;
        expect(saved().nextGame).toEqual(['seat-watch']);
        f.actors.get(watchActor).gameGuest = { room, ref, host: sid, match: id, tableId, game: 'turdspades', watch: true };

        await f.send(f.a, 'resign', { id, revision: f.board(f.a).match.revision ?? 0 });
        await f.send(east, 'leave', { id });
        await f.send(f.a, 'leave', { id: f.board(f.a).id });
        await f.send(f.a, 'open');
        expect(saved().seats).toMatchObject({ east: null });
        expect(saved().nextGame).toBeUndefined();
        expect(f.board(f.a)).toMatchObject({ waiting: true, match: null });
        await f.send(watcher, 'sync');
        expect(f.board(watcher)).toMatchObject({ watchOnly: true, seat: null, match: null });
        expect(f.board(watcher)).not.toHaveProperty('joinableSeats');
        expect(f.board(watcher).upNext).toBeUndefined();
        expect(JSON.stringify(watcher.frames)).not.toMatch(/"playable":/);
    });

    it('keeps the watcher redacted while a blocked player is offline and resumes when visibility returns', async () => {
        const { f, id, watcher, binding } = await watchedSpades();
        const canSee = binding.canSee;
        binding.canSee = subject => subject !== 'seat-east';
        binding.isPresent = () => true;
        f.transport.reconcile();
        expect(watcher.frames.at(-1)).toMatchObject({ t: 'snapshot', phase: 'playing',
            currentMatchId: id, yourSeat: null, state: null });

        binding.isPresent = subject => subject !== 'seat-east';
        f.advance(WATCH_ACTIVITY_INTERVAL);
        await f.send(watcher, 'sync');
        expect(f.board(watcher)).toBeNull();
        expect(f.guestActivity).toHaveBeenCalledTimes(1);

        binding.isPresent = () => true;
        binding.canSee = canSee;
        await f.send(watcher, 'sync');
        expect(f.board(watcher)).toMatchObject({ watchOnly: true, seat: null, match: { hand: [] } });
        expect(f.guestActivity).toHaveBeenCalledTimes(2);
    });

    it('lets a connected watcher renew idle by syncing, at most once per interval and never past the deadlines', async () => {
        const { f, tableId, watcher, binding } = await watchedSpades();
        expect(f.guestActivity).toHaveBeenCalledExactlyOnceWith(binding);
        f.advance(WATCH_ACTIVITY_INTERVAL - 1);
        await f.send(watcher, 'sync');
        await f.send(watcher, 'ping', { nonce: 1 });
        expect(f.guestActivity).toHaveBeenCalledTimes(1);
        f.advance(1);
        await f.send(watcher, 'sync');
        await f.send(watcher, 'sync');
        expect(f.guestActivity).toHaveBeenCalledTimes(2);
        // A watch-only command is refused and is not activity.
        f.advance(WATCH_ACTIVITY_INTERVAL);
        await f.send(watcher, 'join', { id: f.board(watcher).id, seat: 'next' });
        expect(watcher.frames.at(-1)).toMatchObject({ t: 'match-error', reason: 'unavailable' });
        expect(f.guestActivity).toHaveBeenCalledTimes(2);
        // A failed renewal is retried on the next sync instead of waiting out the interval.
        f.guestActivity.mockRejectedValueOnce(Error('registry unavailable'));
        await f.send(watcher, 'sync');
        await f.send(watcher, 'sync');
        expect(f.guestActivity).toHaveBeenCalledTimes(4);

        // Renew the way the session registry does, for each deadline that can come first.
        const nightEnd = await f.transport.guestNightEndsAt({ room, ref, host: sid, tableId });
        let at = nightEnd - GAME_NIGHT_LENGTH + WATCH_ACTIVITY_INTERVAL * 2;
        const inviteEnd = at + GAME_NIGHT_IDLE + GAME_NIGHT_IDLE / 2;
        const sessions = [nightEnd, inviteEnd].map(end => ({ createdAt: at, exp: Math.min(end, at + DEMO_INVITE_TTL), idleUntil: at + GAME_NIGHT_IDLE }));
        expect(sessions.map(session => session.exp)).toEqual([nightEnd, inviteEnd]);
        f.guestActivity.mockImplementation(async () => {
            for (const session of sessions) session.idleUntil = nextGameNightIdle(session, at) ?? session.idleUntil;
        });
        const step = GAME_NIGHT_IDLE / 2;
        while (at + step < nightEnd) {
            f.advance(step);
            at += step;
            await f.send(watcher, 'sync');
            for (const session of sessions) {
                expect(session.idleUntil).toBe(Math.min(session.exp, at + GAME_NIGHT_IDLE));
            }
            expect(nightIdleExpired(sessions[0], at)).toBe(false);
        }
        expect(sessions.map(session => session.idleUntil)).toEqual([nightEnd, inviteEnd]);
    });

    it('clears the host and guest match views when a read reaches the deadline before the alarm', async () => {
        const f = fixture();
        const { id } = await f.start();
        const checkpoint = await f.storage.get(ARCADE_TAG + ':' + ref);
        f.advance(checkpoint.expiresAt - 1000);

        expect(await f.transport.hasGuestSeat({ room, ref }, id, sid)).toBe(false);
        for (const socket of [f.a, f.b]) {
            expect(f.board(socket)).toBeNull();
            expect(socket.deserializeAttachment().subjects).toEqual([]);
        }
        const count = f.a.frames.length;
        await f.transport.maintain();
        expect(f.a.frames).toHaveLength(count);
    });

    it('sends one cleared match view when a guest sync reaches the deadline', async () => {
        const f = fixture();
        await f.start();
        const checkpoint = await f.storage.get(ARCADE_TAG + ':' + ref);
        f.advance(checkpoint.expiresAt - 1000);
        const count = f.b.frames.length;
        await f.send(f.b, 'sync');
        expect(f.board(f.a)).toBeNull();
        expect(f.b.frames.slice(count)).toEqual([expect.objectContaining({ t: 'match-state', state: null })]);
    });

    it('transfers a WebJam hold atomically and only admits its scoped session to the reserved match', async () => {
        const f = fixture();
        await f.send(f.a, 'open');
        const { id } = f.board(f.a);
        const scope = { room, ref, host: sid, match: id };
        const held = { holder: 'grant-hash', until: 61000, write: { grant: { kind: 'grant' } } };
        const move = { subject: f.actors.get(guest).betaSid, holder: held.holder, until: 61000, write: { grant: { kind: 'redeemed' } } };
        const bridge = f.transport.roomGrants;

        f.storage.put.mockRejectedValueOnce(Error('fixture failure'));
        await expect(bridge.hold(scope, held)).rejects.toThrow('fixture failure');
        expect(await f.storage.get('grant')).toBeUndefined();
        expect(f.board(f.a).hasOpenSeat).toBe(true);
        expect(await bridge.hold(scope, held)).toBe(true);
        await f.send(f.b, 'join', { id });
        expect(f.b.frames.at(-1)).toEqual({ t: 'match-error', reason: 'seat-unavailable' });

        f.storage.put.mockRejectedValueOnce(Error('fixture failure'));
        await expect(bridge.seat(scope, move)).rejects.toThrow('fixture failure');
        expect(await f.storage.get('grant')).toEqual(held.write.grant);
        expect(await bridge.seat(scope, move)).toBe('b');
        expect(await f.storage.get('grant')).toEqual(move.write.grant);
        f.actors.get(guest).gameGuest = { ...scope, match: 'other-match', game: 'chess' };
        await f.send(f.b, 'join', { id, seat: 'next' });
        expect(f.b.frames.at(-1)).toEqual({ t: 'match-error', reason: 'seat-unavailable' });
        f.actors.get(guest).gameGuest.match = id;
        await f.send(f.b, 'join', { id, seat: 'next' });
        expect(f.board(f.b)).toMatchObject({ id, seat: 'b', waiting: false });
    });

    it('offers a replacement to an unseated guest only if the same host has room', async () => {
        const f = fixture();
        await f.send(f.a, 'open');
        const { id } = f.board(f.a);
        const binding = f.actors.get(guest);
        binding.gameGuest = { room, ref, host: sid, match: id, game: 'chess' };
        await f.send(f.a, 'leave', { id });
        await f.send(f.a, 'open');
        const replacement = f.board(f.a).id;
        expect(f.board(f.b)).toMatchObject({ id: replacement, replacementAvailable: true, hasOpenSeat: true });
        const scope = { room, ref, host: sid, match: replacement };
        expect(await f.transport.reserveGuestSeat(scope, 'another-guest', 61000, 'invite', {})).toBe(true);
        expect(f.board(f.b)).toMatchObject({ id: replacement, hasOpenSeat: false });
        expect(f.board(f.b)).not.toHaveProperty('replacementAvailable');
        await f.transport.releaseGuestClaim(scope, 'another-guest');
        expect(f.board(f.b)).toMatchObject({ id: replacement, replacementAvailable: true, hasOpenSeat: true });
        await f.send(f.b, 'join', { id: replacement, seat: 'next' });
        expect(f.board(f.b)).toMatchObject({ id: replacement, seat: 'b', waiting: false });
    });

    it.each([['partners', 'partners'], ['three', 'three'], [undefined, 'four']])('offers only the saved Spades mode with a roster (%s)', async (mode, reopenMode) => {
        const f = fixture('turdspades');
        await f.send(f.a, 'open', mode ? { mode } : {});
        const { id, tableId } = f.board(f.a);
        await f.send(f.b, 'join', { id, seat: 'west' });
        expect(f.board(f.b)).toMatchObject({ seat: 'west' });
        await f.send(f.a, 'leave', { id });
        expect(f.a.frames.at(-1)).toMatchObject({ state: null, reopenMode });
        expect(f.b.frames.at(-1)).not.toHaveProperty('reopenMode');
        await f.send(f.a, 'open', mode ? {} : { mode: 'partners' });
        expect(f.a.frames.at(-1)).toMatchObject({ t: 'match-error', reason: 'unavailable' });
        await f.send(f.a, 'open', mode ? { mode } : {});
        expect(f.board(f.b)).toMatchObject({ tableId, seat: 'west' });
        expect(f.board(f.b).id).not.toBe(id);
    });

    it('preserves the table identity and roster when the host reopens, and makes a duplicate join idempotent', async () => {
        const f = fixture();
        const { id } = await f.start();
        const invitation = { room, ref, host: sid, match: id, tableId: id, game: 'chess' };
        f.actors.get(guest).gameGuest = invitation;
        await f.send(f.b, undefined, { t: 'hello', lastSeq: 0 });
        await f.send(f.a, 'leave', { id });
        expect(f.b.frames.at(-1)).toMatchObject({
            t: 'snapshot', phase: 'lobby', currentMatchId: null, yourSeat: 'b', turn: null, state: null
        });
        const writes = f.storage.put.mock.calls.length;
        await f.send(f.b, 'join', { id, seat: 'next' });
        expect(f.b.frames.at(-1)).toMatchObject({ t: 'snapshot', phase: 'lobby', yourSeat: 'b', currentMatchId: null });
        expect(f.storage.put.mock.calls).toHaveLength(writes);
        await f.send(f.a, 'open');
        const replacement = f.board(f.a).id;
        expect(replacement).not.toBe(id);
        expect(f.b.frames.at(-1)).toMatchObject({
            t: 'snapshot', currentMatchId: replacement, yourSeat: 'b', state: { tableId: id, seat: 'b', waiting: false }
        });
        expect(f.b.deserializeAttachment()).toMatchObject({ playerId: 'seat-black', seat: 'b' });
        const before = f.storage.put.mock.calls.length;
        await f.send(f.b, 'join', { id, seat: 'next' });
        expect(f.b.frames.at(-1).t).toBe('snapshot');
        expect(f.storage.put.mock.calls).toHaveLength(before);

    });

    it.each([
        { host: 'different-host' },
        { game: 'turdspades' },
        { room: '#game-dead00xdead00' },
        { ref: '1'.repeat(32) },
        { tableId: 'c8eb7f10-e113-418f-9900-000000000999' }
    ])('does not expose a live table to a mismatched guest scope (%j)', async override => {
        const f = fixture();
        const { id } = await f.start();
        const before = f.storage.put.mock.calls.length;
        f.actors.get(guest).gameGuest = { room, ref, host: sid, match: id, tableId: id, game: 'chess', ...override };
        await f.send(f.b, undefined, { t: 'hello', lastSeq: 0 });
        expect(f.b.frames.at(-1)).toMatchObject({ t: 'snapshot', phase: 'unavailable', state: null, yourSeat: null, currentMatchId: null });
        expect(f.b.deserializeAttachment()).toMatchObject({ seat: null, subjects: [] });
        await f.send(f.b, 'move', { id, revision: 0, move: 'e7e5' });
        expect(f.b.frames.at(-1)).toMatchObject({ t: 'match-error', reason: 'unavailable' });
        expect(f.storage.put.mock.calls).toHaveLength(before);
    });

    it('returns an authoritative snapshot and starts a rematch with a closed phone on the roster', async () => {
        const f = fixture();
        const { id } = await f.start();
        await f.send(f.b, 'resign', { id, revision: 0 });
        f.b.readyState = 3;
        const host = f.actors.get(actor);
        host.canSee = subject => subject === sid;
        host.isPresent = subject => subject === sid;
        f.transport.reconcile();
        await f.send(f.a, 'rematch', { id });
        const rematch = f.a.frames.findLast(frame => frame.t === 'rematch');
        expect(rematch?.matchId).toBeTruthy();
        expect(rematch.matchId).not.toBe(id);
        expect(f.board(f.a)).toMatchObject({ tableId: id, seat: 'w', disconnectedSeats: ['b'] });

        f.b.readyState = 1;
        await f.send(f.b, undefined, { t: 'hello', lastSeq: 1 });
        expect(f.b.frames.at(-1)).toMatchObject({
            t: 'snapshot', seq: expect.any(Number), phase: 'playing', currentMatchId: rematch.matchId,
            yourSeat: 'b', turn: 'w', state: { tableId: id, disconnectedSeats: [] }
        });
    });

    it('starts a requested rematch when the unready phone disconnects', async () => {
        const f = fixture();
        const { id } = await f.start();
        await f.send(f.b, 'resign', { id, revision: 0 });
        await f.send(f.a, 'rematch', { id });
        expect(f.board(f.a)).toMatchObject({ id, rematch: 'w' });
        const closed = f.b.deserializeAttachment();
        f.b.readyState = 3;
        await f.transport.presenceChanged(closed);
        const rematch = f.a.frames.findLast(frame => frame.t === 'rematch');
        expect(rematch?.matchId).not.toBe(id);
        expect(f.board(f.a)).toMatchObject({ id: rematch.matchId, tableId: id, seat: 'w', disconnectedSeats: ['b'] });
    });

    it.each([
        ['table', 'host'],
        ['table', 'guest'],
        ['room', 'host'],
        ['room', 'guest']
    ])('starts a requested flexible rematch when the unready %s participant is the %s', async (departure, role) => {
        const f = fixture();
        await f.send(f.a, 'open', { mode: 'flex' });
        const { id, tableId } = f.board(f.a);
        await f.send(f.b, 'join', { id });
        await f.send(f.b, 'resign', { id, revision: 0 });
        const leaving = role === 'host' ? f.a : f.b;
        const ready = leaving === f.a ? f.b : f.a;
        const seat = f.board(ready).seat;
        const openSeat = f.board(leaving).seat;
        await f.send(ready, 'rematch', { id });
        expect(f.board(ready)).toMatchObject({ id, rematch: seat });

        const queuedActor = 'c' + '3'.repeat(32);
        const queued = f.connect(queuedActor, 'next-player');
        await f.send(queued, 'queue-next', { id });
        expect(f.board(queued)).toMatchObject({ id, seat: null, upNext: true });
        f.actors.get(queuedActor).canJoin = () => false;

        if (departure === 'table') {
            await f.send(leaving, 'leave', { id });
        } else {
            const subject = leaving.deserializeAttachment().betaSid;
            f.actors.delete(leaving.deserializeAttachment().actor);
            expect(await f.transport.revoke({ room, ref }, subject, { voluntary: true })).toBe(true);
        }

        const rematch = ready.frames.findLast(frame => frame.t === 'rematch');
        expect(rematch?.matchId).toBeTruthy();
        expect(rematch.matchId).not.toBe(id);
        expect(f.board(ready)).toMatchObject({
            id: rematch.matchId, tableId, seat, occupied: [seat], rematch: null,
            match: { turn: seat, result: null, computerSeats: [openSeat] }
        });
        expect(f.board(ready).match.moves).toHaveLength(seat === 'b' ? 1 : 0);
        if (departure === 'table') expect(f.board(leaving).seat).toBeNull();
        expect(f.board(queued)).toMatchObject({ id: rematch.matchId, seat: null });
        await f.send(ready, 'sync');
        expect(f.board(ready)).toMatchObject({ id: rematch.matchId, tableId, seat });
    });

    it('starts a ready rematch if a replacement phone socket closes before its first snapshot', async () => {
        const f = fixture();
        const { id } = await f.start();
        await f.send(f.b, 'resign', { id, revision: 0 });
        await f.send(f.a, 'rematch', { id });

        const oldSocket = f.b.deserializeAttachment();
        const { seat: _seat, subjects: _subjects, ...attachment } = oldSocket;
        f.b.serializeAttachment(attachment);
        await f.transport.presenceChanged({ ...oldSocket, retired: true });
        expect(f.board(f.a)).toMatchObject({ id, rematch: 'w', disconnectedSeats: [] });

        f.b.readyState = 3;
        await f.transport.presenceChanged(attachment);
        const rematch = f.a.frames.findLast(frame => frame.t === 'rematch');
        expect(rematch?.matchId).toBeTruthy();
        expect(f.board(f.a)).toMatchObject({ id: rematch.matchId, seat: 'w', disconnectedSeats: ['b'] });

        f.b.readyState = 1;
        await f.send(f.b, undefined, { t: 'hello', lastSeq: 0 });
        expect(f.b.frames.at(-1)).toMatchObject({ t: 'snapshot', currentMatchId: rematch.matchId, yourSeat: 'b' });
    });

    it('only lets the table host start a rematch before the other seat is ready', async () => {
        const f = fixture();
        const { id } = await f.start();
        await f.send(f.b, 'resign', { id, revision: 0 });
        await f.send(f.b, 'start-rematch', { id });
        expect(f.b.frames.at(-1)).toMatchObject({ t: 'match-error', reason: 'rematch-unavailable' });
        expect(f.board(f.a).id).toBe(id);
        await f.send(f.a, 'start-rematch', { id });
        const rematch = f.b.frames.findLast(frame => frame.t === 'rematch');
        expect(rematch?.matchId).toBeTruthy();
        expect(f.board(f.b)).toMatchObject({ id: rematch.matchId, tableId: id, seat: 'b' });
    });

    it('expires a room grant before opening a socket', async () => {
        const f = fixture(), session = { betaSid: sid, betaInviteVersion: 1 };
        const response = await f.transport.issue({ actor, room, ref }, session);
        const { ticket, protocol, expiresInMs } = await response.json();
        expect(response.status).toBe(200);
        f.advance(expiresInMs);
        expect((await f.transport.upgrade(`${protocol}, ${ticket}`, session)).status).toBe(403);
    });
});
