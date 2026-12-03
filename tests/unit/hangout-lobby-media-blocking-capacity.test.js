// @vitest-environment node
// Real engine admission/actions and its existing controlled-output ceiling.
// Synthetic trusted identities are explicit; this is not hosted capacity or
// actual Access/profile issuance qualification. No engine limit is increased.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { createLobby, LOBBY_LIMITS } from '../../hangout-worker/src/lobby-core.mjs';
import { createEntrySiteRegistry } from '../../r/45662413410ed051/entry-sites.mjs';
import { accountId } from '../../hangout-worker/src/auth.mjs';

const SOURCE = 'capacity-community-entry-fixture'.padEnd(32, 'x');
const ROOMS = Array.from({ length: LOBBY_LIMITS.roomsListed }, (_, n) => `#bobross-capacity-${String(n).padStart(2, '0')}`);
let f;
beforeAll(async () => {
    let at = 1800000000000;
    const ownerAccount = await accountId('owner@example.invalid', 'synthetic-capacity-account-key-not-a-secret');
    const make = (prefix, n, staff) => ({ id: randomUUID(), dev: randomBytes(16).toString('base64url'),
        iph: `capacity-ip-${prefix}-${n}`, nick: `${prefix}${String(n).padStart(3, '0')}abcdefghijkl`,
        role: staff ? 'owner' : 'fan', account: staff ? ownerAccount : '', admin: staff });
    const guests = Array.from({ length: LOBBY_LIMITS.roomMax }, (_, n) => make('Guest', n, false));
    // Fifty synthetic trusted staff connections exercise the existing staff
    // room-admission exception; 50 is a fixture size, not a claimed profile cap.
    // Eight ordinary visitors are admitted before staff. No limit is raised.
    const staff = Array.from({ length: 50 }, (_, n) => make('Staff', n, true));
    const views = new Map(), published = [], commits = { prepared: 0, semantic: 0, costs: 0 };
    const setup = { actions: 0, refusals: [], maxElapsedMs: 0 };
    f = { guests, staff, views, published, commits, setup, monitoring: false };
    const engine = createLobby({ now: () => at,
        limits: { entrySites: createEntrySiteRegistry([{ id: SOURCE, label: 'Capacity fixture only' }]) },
        send: (id, frame) => {
            if (id === guests[0].id && frame.t === 'chan' && frame.ch.kind !== 'lobby') views.set(frame.ch.name, frame.ch);
            if (f.monitoring) published.push({ recipient: id, ...structuredClone(frame) });
        },
        effectCommit: { prepare: operation => { commits.prepared += 1; return operation; }, commit: async (_context, _effects, { costsOnly }) => {
            commits[costsOnly ? 'costs' : 'semantic'] += 1; return { ok: true };
        } } });
    const setupAction = async (who, frame, invoke) => {
        const room = frame.t === 'cmd' && frame.name === 'join' ? frame.args[0] : frame.ch;
        const state = () => ({ ...commits, roomIndex: ROOMS.indexOf(room),
            memberCount: engine._debug.channels.get(room)?.members.size ?? 0,
            memberPresent: engine._debug.channels.get(room)?.members.has(who.id) ?? false });
        const before = state(), started = performance.now();
        const result = await invoke();
        const elapsedMs = performance.now() - started, after = state();
        setup.actions += 1; setup.maxElapsedMs = Math.max(setup.maxElapsedMs, elapsedMs);
        const diagnostic = { scope: 'capacity-fixture-setup-only', action: `${frame.t}/${frame.name || ''}`,
            nick: who.nick, room: room ?? null, reason: typeof result?.reason === 'string' ? result.reason.slice(0, 128) : null,
            elapsedMs: Math.round(elapsedMs * 1000) / 1000, before, after };
        if (result?.ok === false) {
            // Retain bounded evidence and fail. Never retry the Block under test,
            // suppress an admission failure or change the real monotonic clock.
            if (setup.refusals.length < 8) setup.refusals.push(diagnostic);
            console.warn(JSON.stringify(diagnostic));
        }
        expect(result?.ok, JSON.stringify(diagnostic)).not.toBe(false);
        return result;
    };
    const message = (who, frame) => setupAction(who, frame, () => engine.message(who.id, JSON.stringify(frame)));
    const cmd = (who, name, args, ch = '#stalemate') => message(who, { t: 'cmd', ch, name, args });
    Object.assign(f, { engine, message, cmd, advance: ms => { at += ms; } });
    for (const person of [...guests, ...staff]) {
        expect(await setupAction(person, { t: 'connect' }, () => engine.connect(person))).toMatchObject({ ok: true });
        await message(person, { t: 'hello', nick: person.nick, age13: true, entrySource: SOURCE });
        expect(engine._debug.conns.get(person.id).nick).toBe(person.nick);
    }
});

// Keep setup phases within existing individual hook limits. These phases do
// not establish a whole-fixture latency or production throughput guarantee.
for (const [index, room] of ROOMS.entries()) beforeAll(async () => {
    // Eight founders rotate; creation is 24 minutes apart per device, within the
    // existing 10-minute/device and 3/hour/IP rules, with no synthetic mutation.
    f.advance(3 * 60000);
    const founder = f.guests[index % f.guests.length];
    await f.cmd(founder, 'join', [room]);
    for (const guest of f.guests) if (guest !== founder) await f.cmd(guest, 'join', [room]);
    expect(f.engine._debug.channels.get(room).members.size).toBe(LOBBY_LIMITS.roomMax);
    for (const person of f.staff) await f.cmd(person, 'join', [room]);
    expect(f.engine._debug.channels.get(room).members.size).toBe(LOBBY_LIMITS.roomMax + f.staff.length);
});

describe('Block remains available at accepted shared-room membership', () => {
    it('commits one device block across 30 accepted rooms without exceeding the existing staged-output budget', async () => {
        const blocker = f.guests[0], target = f.staff[0];
        console.log(JSON.stringify({ scope: 'capacity-fixture-setup-summary', actions: f.setup.actions,
            refusals: f.setup.refusals, maxElapsedMs: Math.round(f.setup.maxElapsedMs * 1000) / 1000 }));
        expect(f.views.size).toBe(LOBBY_LIMITS.roomsListed);
        const baselineRefreshBytes = [...f.views.values()].reduce((total, view) =>
            total + Buffer.byteLength(JSON.stringify({ t: 'chan', ch: view })) * view.count, 0);
        const semanticBefore = f.commits.semantic;
        f.monitoring = true;
        const selectedRoom = f.views.get(ROOMS[0]);
        expect(selectedRoom.keepRef).toMatch(/^[a-f0-9]{32}$/);
        expect(selectedRoom.names.find(person => person.id === target.id)?.nick).toBe(target.nick);
        const result = await f.engine.message(blocker.id, JSON.stringify({ t: 'cmd', ch: selectedRoom.name, name: 'block', args: [target.nick],
            personContext: 1, personPeer: target.id, roomInstance: selectedRoom.keepRef }));
        const policyFrames = f.published.filter(frame => frame.t === 'media-policy');
        const publishedBytes = f.published.reduce((total, { recipient: _recipient, ...frame }) =>
            total + Buffer.byteLength(JSON.stringify(frame)), 0);
        console.log(JSON.stringify({ rooms: ROOMS.length, ordinaryVisitors: f.guests.length, staff: f.staff.length,
            membersPerRoom: f.views.get(ROOMS[0]).count, baselineFullRefreshBytes: baselineRefreshBytes,
            unchangedStageByteCeiling: 16 * 1024 * 1024, result: result ?? null,
            blockRecorded: f.engine._debug.conns.get(blocker.id).blocks.has(target.dev),
            semanticCommits: f.commits.semantic - semanticBefore, publishedFrames: f.published.length, publishedBytes,
            policyFrames: policyFrames.length }));
        expect(baselineRefreshBytes).toBeGreaterThan(16 * 1024 * 1024);
        expect(result?.ok).not.toBe(false);
        expect(f.engine._debug.conns.get(blocker.id).blocks.has(target.dev)).toBe(true);
        expect(f.commits.semantic).toBe(semanticBefore + 1);
        expect(f.published.some(frame => frame.text?.startsWith('Blocked '))).toBe(true);
        // The new preference ACK is additional to the original Block outputs;
        // raw output byte/frame budgets below continue to include every frame.
        expect(f.published.filter(frame => frame.t === 'person-preferences'))
            .toEqual([{ recipient: blocker.id, t: 'person-preferences', names: [], peers: [] }]);
        expect(f.published.filter(frame => frame.t !== 'person-preferences')).toHaveLength(2 * ROOMS.length + 3);
        expect(f.published).toHaveLength(2 * ROOMS.length + 4);
        expect(f.published.length).toBeLessThanOrEqual(8192);
        expect(publishedBytes).toBeLessThanOrEqual(16 * 1024 * 1024);
        expect(policyFrames).toHaveLength(2 * ROOMS.length);
        for (const frame of policyFrames) {
            expect(ROOMS).toContain(frame.ch);
            expect([blocker.id, target.id]).toContain(frame.recipient);
            expect(frame.changes).toEqual([{ id: frame.recipient === blocker.id ? target.id : blocker.id, blocked: true }]);
            expect(frame).not.toHaveProperty('names');
            expect(JSON.stringify(frame)).not.toContain(target.dev);
        }
    });

    it('still commits a block when the rollback checkpoint exceeds its 50ms capture budget', async () => {
        const blocker = f.guests[0], target = f.staff[1];
        const before = { ...f.commits };
        const origin = performance.now();
        const spy = vi.spyOn(performance, 'now').mockReturnValue(origin + 51).mockReturnValueOnce(origin);
        let result;
        try {
            const selectedRoom = f.views.get(ROOMS[0]);
            result = await f.engine.message(blocker.id, JSON.stringify({ t: 'cmd', ch: selectedRoom.name, name: 'block', args: [target.nick],
                personContext: 1, personPeer: target.id, roomInstance: selectedRoom.keepRef }));
            expect(spy.mock.results.map(call => call.value)).toEqual([origin, origin + 51]);
        } finally {
            spy.mockRestore();
        }
        expect(result?.ok, JSON.stringify(result ?? null)).not.toBe(false);
        expect(f.engine._debug.conns.get(blocker.id).blocks.has(target.dev)).toBe(true);
        expect(f.commits).toEqual({ prepared: before.prepared + 1, semantic: before.semantic + 1, costs: before.costs });
    });

    it('fails closed for oversized UTF-8 activity when the checkpoint budget is exceeded', async () => {
        const actor = f.guests[0], room = f.engine._debug.channels.get(ROOMS[0]);
        const raw = JSON.stringify({ t: 'act', kind: 'stroke', ch: room.name,
            stroke: { id: 'oversized', color: '#009ee8', size: 8, pts: [[0, 0], [1, 1]] }, padding: '界'.repeat(6000) });
        expect(raw.length).toBeLessThan(LOBBY_LIMITS.actFrameBytes);
        expect(Buffer.byteLength(raw)).toBeGreaterThan(LOBBY_LIMITS.actFrameBytes);
        const before = { ...f.commits }, strokes = structuredClone(room.act.strokes);
        const origin = performance.now();
        const spy = vi.spyOn(performance, 'now').mockReturnValue(origin + 51).mockReturnValueOnce(origin);
        try {
            await expect(f.engine.message(actor.id, raw)).resolves.toEqual({ ok: false, reason: 'participation-capacity' });
        } finally {
            spy.mockRestore();
        }
        expect(f.commits).toEqual(before);
        expect(room.act.strokes).toEqual(strokes);
    });

    it('propagates an unsupported checkpoint graph before preparing a safety action', async () => {
        const blocker = f.guests[0], target = f.staff[2], conn = f.engine._debug.conns.get(blocker.id);
        const before = { ...f.commits };
        conn.unsupportedCheckpointValue = new Date();
        const origin = performance.now();
        const clock = vi.spyOn(performance, 'now').mockReturnValue(origin);
        try {
            await expect(f.engine.message(blocker.id, JSON.stringify({ t: 'cmd', ch: '#stalemate', name: 'block',
                args: [target.nick], personNamed: true }))).rejects.toThrow('Unsupported participation checkpoint graph');
        } finally {
            clock.mockRestore();
            delete conn.unsupportedCheckpointValue;
        }
        expect(f.commits).toEqual(before);
        expect(conn.blocks.has(target.dev)).toBe(false);
    });
});

it('restores receipts, report votes and room membership when fallback report and quit commits are denied', async () => {
    let at = 1800000000000, deny = false;
    const frames = [], attempts = [], close = vi.fn();
    const engine = createLobby({ now: () => at, close, send: (_id, frame) => frames.push(frame),
        effectCommit: { prepare: operation => operation, async commit(_context, effects, { costsOnly }) {
            if (!deny) return { ok: true };
            attempts.push({ costsOnly, effects });
            return costsOnly ? { ok: true } : { ok: false, reason: 'session-denied' };
        } } });
    const message = (id, frame) => engine.message(id, JSON.stringify({ ch: '#stalemate', ...frame }));
    for (const nick of ['Alice', 'Bravo', 'Charlie', 'Delta']) {
        expect(await engine.connect({ id: nick, dev: `dev-${nick}`, iph: `ip-${nick}`, role: nick === 'Bravo' ? 'owner' : 'fan' }))
            .toEqual({ ok: true });
        await message(nick, { t: 'hello', nick, age13: true });
    }
    await message('Bravo', { t: 'say', text: '/join #art-report' });
    await message('Bravo', { t: 'say', text: 'A line with delivery receipts' });
    const id = frames.find(frame => frame.t === 'line').id;
    for (const reporter of ['Charlie', 'Delta']) await message(reporter, { t: 'report', id });
    expect(engine.adminState().reports).toMatchObject([{ id, count: 2, hidden: false }]);
    const room = engine._debug.channels.get('#art-report');
    expect([...room.members]).toEqual(['Bravo']);
    expect(engine.sessionSnapshot().receipts.map(receipt => receipt.id)).toEqual([id]);
    deny = true;

    const denyAfterCaptureMiss = async (actor, frame) => {
        const sessions = structuredClone(engine.sessionSnapshot());
        const net = structuredClone(engine.snapshot());
        const roomContext = structuredClone(room.moderationContext);
        const attemptIndex = attempts.length;
        frames.length = 0;
        const origin = performance.now();
        const clock = vi.spyOn(performance, 'now').mockReturnValue(origin + 51).mockReturnValueOnce(origin);
        try {
            await expect(message(actor, frame)).resolves.toEqual({ ok: false, reason: 'session-denied' });
        } finally {
            clock.mockRestore();
        }
        sessions.connections.find(person => person.id === actor).frames += 1;
        net.budget.requests += 1 / 20;
        expect(engine.sessionSnapshot()).toEqual(sessions);
        expect(engine.snapshot()).toEqual(net);
        expect(room.moderationContext).toEqual(roomContext);
        expect(attempts.slice(attemptIndex).map(attempt => attempt.costsOnly)).toEqual([false]);
        return new Map(attempts[attemptIndex].effects);
    };
    const report = await denyAfterCaptureMiss('Alice', { t: 'report', id });
    expect(report.get('moderation-queue').reports).toMatchObject([{ id, hidden: true }]);
    expect(report.get('sessions').receipts).toEqual([]);
    expect(engine.adminState().reports).toMatchObject([{ id, count: 2, hidden: false }]);
    expect(engine._debug.lines.has(id)).toBe(true);
    expect(engine.modlog.some(entry => entry.action === 'auto-hide')).toBe(false);
    expect(frames.some(frame => frame.t === 'delete' || frame.t === 'report-status')).toBe(false);

    at += 1000;
    const quit = await denyAfterCaptureMiss('Bravo', { t: 'say', text: '/quit' });
    expect(quit.get('net').lastBand).toBe(at);
    expect(quit.get('sessions').connections.some(person => person.id === 'Bravo')).toBe(false);
    expect([...room.members]).toEqual(['Bravo']);
    expect(room.emptySince).toBeNull();
    expect(close).not.toHaveBeenCalled();
});
