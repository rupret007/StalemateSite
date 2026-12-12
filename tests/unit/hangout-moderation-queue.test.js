// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { createLobby, LOBBY, REPORT_ALREADY_QUEUED_NOTICE, REPORT_QUEUED_NOTICE, REPORT_SAFETY_MARKER } from '../../hangout-worker/src/lobby-core.mjs';

const DAY = 24 * 60 * 60 * 1000;
let clock; let engine; let frames; let writes; let seq;
function boot(options = {}) {
    clock = 1_800_000_000_000; frames = new Map(); writes = []; seq = 0;
    engine = createLobby({ now: () => clock, send: (id, frame) => {
        if (!frames.has(id)) frames.set(id, []);
        frames.get(id).push(frame);
    }, persist: (key, value) => writes.push([key, structuredClone(value)]), ...options });
}
function guest(nick, role = 'fan', dev = `dev-${nick}`, ip) {
    const id = `conn-${++seq}`;
    expect(engine.connect({ id, dev, iph: ip || `ip-${id}`, role, admin: role === 'band' }).ok).toBe(true);
    engine.message(id, JSON.stringify({ t: 'hello', nick, age13: true }));
    return { id, nick };
}
const got = (person) => frames.get(person.id) || [];
const cmd = (person, name, args = [], ch = LOBBY) => engine.message(person.id, JSON.stringify({ t: 'cmd', name, args, ch }));
// Explicit nickname-intent fixtures only; generic/selected/malformed commands stay separate.
const namedCmd = (person, name, args = [], ch = LOBBY) => engine.message(person.id, JSON.stringify({ t: 'cmd', name, args, ch, personNamed: true }));
const report = (person, id) => engine.message(person.id, JSON.stringify({ t: 'report', id }));
const say = (person, text, ch = LOBBY) => {
    clock += 4000;
    engine.message(person.id, JSON.stringify({ t: 'say', ch, text }));
    return got(person).filter((frame) => frame.t === 'line').at(-1)?.id;
};
const saved = () => writes.filter(([key]) => key === 'moderation-queue').at(-1)?.[1];
const cam = (person, ch) => engine.message(person.id, JSON.stringify({ t: 'cam', ch, on: true, adult18: true }));

beforeEach(() => boot());

describe('concurrent public report decisions', () => {
    it('keeps the first staff decision when a stale Reports panel dismisses or deletes it again', async () => {
        const author = guest('MessageAuthor'), witness = guest('ReportWitness');
        const first = guest('FirstReviewer', 'band'), second = guest('SecondReviewer', 'band');
        const id = say(author, 'Synthetic message retained after review');
        await report(witness, id);
        await cmd(first, 'dismiss', [id]);
        await cmd(second, 'dismiss', [id]);
        await cmd(second, 'reportdelete', [id]);

        expect(engine._debug.lines.has(id)).toBe(true);
        expect(engine.adminState().reports).toEqual([]);
        expect(engine.adminState().stats.reports.dismissed).toBe(1);
        expect(engine.modlog.filter(entry => entry.action === 'dismiss-report'))
            .toEqual([expect.objectContaining({ by: first.nick })]);
        expect(engine.modlog.some(entry => entry.action === 'delete' && entry.target === id)).toBe(false);
        expect(got(second).filter(frame => frame.kind === 'staff-action' && frame.text.includes('no longer in the queue'))).toHaveLength(2);
    });

    it('independently queues a second witness and rejects a stale staff decision on it', async () => {
        boot({ openGuestDemo: true });
        const author = guest('MessageAuthor'), witness = guest('OriginalWitness'), laterWitness = guest('LaterWitness');
        const first = guest('FirstReviewer', 'band'), second = guest('SecondReviewer', 'band');
        const id = say(author, 'Synthetic message delivered to both witnesses');
        await engine.message(witness.id, JSON.stringify({ t: 'report', id, reason: 'spam', note: 'Original details' }));
        const [previous] = engine.adminState().reports;
        await cmd(first, 'dismiss', [id, previous.reviewRef]);
        await report(witness, id);
        expect(got(witness).findLast(frame => frame.t === 'report-status')).toMatchObject({
            id, submitted: false,
            text: 'This report has already been reviewed. Use the moderation contact in House rules to share new details.'
        });

        await engine.message(laterWitness.id, JSON.stringify({
            t: 'report', id, reason: 'threat', note: 'Independent safety concern'
        }));
        expect(got(laterWitness).findLast(frame => frame.t === 'report-status')).toEqual({ t: 'report-status', id, submitted: true });
        const [current] = engine.adminState().reports;
        expect(current).toMatchObject({ id, count: 1, safetyConcern: true, reviewRef: expect.stringMatching(/^[a-f0-9]{32}$/) });
        expect(current.reviewRef).not.toBe(previous.reviewRef);
        expect(current.context.join(' ')).toContain('Independent safety concern');
        expect(current.context.join(' ')).not.toContain('Original details');
        expect(engine.adminState().stats.reports.made).toBe(2);
        expect(engine._debug.lines.has(id)).toBe(true);

        await cmd(second, 'reportdelete', [id, previous.reviewRef]);
        await cmd(second, 'dismiss', [id, previous.reviewRef]);
        await cmd(second, 'dismiss', [id]);
        expect(engine.adminState().reports).toEqual([current]);
        expect(got(second).filter(frame => frame.kind === 'staff-action' && frame.text.includes('Review the current report'))).toHaveLength(3);

        const queued = saved();
        const recoveredFrames = [];
        const restored = createLobby({ now: () => clock, openGuestDemo: true,
            send: (recipient, frame) => { if (recipient === second.id) recoveredFrames.push(frame); } });
        restored.restoreModerationQueue(queued);
        const [recovered] = restored.adminState().reports;
        expect(recovered).toMatchObject({ id, safetyConcern: true, count: 1, context: current.context });
        expect(recovered.reviewRef).not.toBe(current.reviewRef);
        expect(queued.reports[0]).not.toHaveProperty('reviewRef');
        expect(restored.connect({ id: second.id, dev: 'restored-reviewer', iph: 'restored-ip', role: 'band', admin: true }).ok).toBe(true);
        await restored.message(second.id, JSON.stringify({ t: 'hello', nick: second.nick, age13: true }));
        const reviewRecovered = (name, ref) => restored.message(second.id, JSON.stringify({
            t: 'cmd', name, ch: LOBBY, args: ref ? [id, ref] : [id]
        }));
        await reviewRecovered('dismiss');
        expect(restored.adminState().reports).toEqual([recovered]);
        await reviewRecovered('dismiss', current.reviewRef);
        await reviewRecovered('reportdelete', previous.reviewRef);
        expect(restored.adminState().reports).toEqual([recovered]);
        expect(recoveredFrames.filter(frame => frame.kind === 'staff-action' && frame.text.includes('Review the current report'))).toHaveLength(3);
        await reviewRecovered('dismiss', recovered.reviewRef);
        expect(restored.adminState().reports).toEqual([]);
        await cmd(second, 'reportdelete', [id, current.reviewRef]);
        expect(engine._debug.lines.has(id)).toBe(false);
        expect(engine.adminState().reports).toEqual([]);
    });

    it('deletes a current public message report only from a staff review session', async () => {
        const author = guest('MessageAuthor'), witness = guest('ReportWitness'), reviewer = guest('Reviewer', 'band');
        const id = say(author, 'Synthetic report currently in the queue');
        await report(witness, id);

        await cmd(witness, 'reportdelete', [id]);
        expect(engine._debug.lines.has(id)).toBe(true);
        expect(engine.adminState().reports).toHaveLength(1);

        const [{ reviewRef }] = engine.adminState().reports;
        await cmd(reviewer, 'reportdelete', [id, reviewRef]);
        expect(engine._debug.lines.has(id)).toBe(false);
        expect(engine.adminState().reports).toEqual([]);
        expect(got(author)).toContainEqual({ t: 'delete', ids: [id] });
        expect(got(reviewer)).toContainEqual(expect.objectContaining({
            t: 'notice', kind: 'staff-action', text: 'Message deleted and report closed.'
        }));
    });
});

describe('room reports', () => {
    function reportFrame(witness, room, suffix = 'a') {
        const roomInstance = got(witness).find(frame => frame.t === 'join' && frame.ch.name === room).ch.keepRef;
        return { t: 'report', id: 'm0room' + roomInstance + suffix.repeat(32),
            ch: room, roomInstance, reason: 'spam', note: 'Spam in the room title' };
    }

    it('queues a member report for staff with no message or media and restores it across restart', async () => {
        const witness = guest('Witness'), moderator = guest('Operator', 'band');
        const room = '#jam-room-report';
        cmd(witness, 'join', [room]);
        const frame = reportFrame(witness, room);
        engine.message(witness.id, JSON.stringify(frame));
        engine.message(witness.id, JSON.stringify(reportFrame(witness, room, 'b')));
        await Promise.resolve();
        expect(got(witness).filter(event => event.t === 'report-status').map(event => event.submitted)).toEqual([true, true]);
        expect(got(witness).some(event => event.t === 'admin')).toBe(false);
        expect(got(moderator).filter(event => event.t === 'admin').at(-1).state.reports).toEqual([
            expect.objectContaining({ id: frame.id, ch: room, roomReport: true,
                text: 'Spam or scam · Spam in the room title', hidden: false,
                context: ['Room report. No chat, audio or video was attached.'] })
        ]);
        const stored = saved();
        expect(stored.reports).toHaveLength(1);
        expect(stored.reports[0]).not.toHaveProperty('publicOrigin');
        const timing = { queuedAt: stored.reports[0].at, expiresAt: stored.reports[0].at + 24 * 60 * 60 * 1000 };
        expect(engine.adminState().reportQueueCapacity).toBe(100);
        expect(engine.adminState().reports[0]).toMatchObject(timing);

        boot();
        engine.restoreModerationQueue(stored);
        expect(engine.adminState().reports).toEqual([expect.objectContaining({ id: frame.id, roomReport: true, ...timing })]);
        const staff = guest('Operator', 'band');
        cmd(staff, 'delete', [frame.id]);
        expect(engine.adminState().reports).toHaveLength(1);
        cmd(staff, 'dismiss', [frame.id]);
        expect(engine.adminState().reports).toEqual([]);
    });

    it.each([
        ['chat', '#friends-report'],
        ['watch', '#watch-report'],
        ['bobross', '#bobross-report'],
        ['jam', '#jam-report'],
        ['game', '#game-ae03d2x0f38fb'],
    ])('accepts room reports from a joined %s room without asking AI', (kind, room) => {
        const providerCalls = [];
        boot({ gameNight: true, reviewPublicText: input => providerCalls.push(input) });
        const witness = guest('Witness');
        cmd(witness, kind === 'game' ? 'gameopen' : 'join', [room]);
        expect(got(witness).find(frame => frame.t === 'join' && frame.ch.name === room)?.ch.kind).toBe(kind);
        const frame = reportFrame(witness, room);
        engine.message(witness.id, JSON.stringify(frame));
        expect(engine.adminState().reports).toEqual([
            expect.objectContaining({ id: frame.id, ch: room, roomReport: true, roomInstance: frame.roomInstance })
        ]);
        expect(providerCalls).toEqual([]);
    });

    it('lets a nonmember report a public listing without granting access to a restricted or replaced room', async () => {
        const provider = [];
        boot({ reviewPublicText: request => provider.push(request) });
        const host = guest('Host'), witness = guest('Witness'), staff = guest('ModHelper', 'band');
        const room = '#watch-listing';
        cmd(host, 'join', [room]);
        const listing = () => {
            cmd(witness, 'list');
            return got(witness).findLast(frame => frame.t === 'list').rooms.find(row => row.name === room);
        };
        const publicListing = listing();
        expect(publicListing.reportRef).toEqual(expect.stringMatching(/^[a-f0-9]{32}$/));
        const reference = {
            t: 'report', id: 'm0room' + publicListing.reportRef + 'e'.repeat(32),
            ch: room, roomInstance: publicListing.reportRef, listingTitle: publicListing.title,
            reason: 'spam', note: 'Suspicious room listing'
        };
        const submit = frame => engine.message(witness.id, JSON.stringify(frame));
        const lastStatus = () => got(witness).findLast(frame => frame.t === 'report-status');
        const { listingTitle, ...memberOnly } = reference;
        submit(memberOnly);
        expect(lastStatus()).toMatchObject({ id: reference.id, submitted: false });
        submit({ ...reference, listingTitle: 'Altered listing' });
        expect(lastStatus()).toMatchObject({ id: reference.id, submitted: false });
        cmd(host, 'mode', ['+i'], room);
        expect(listing()).toBeUndefined();
        submit(reference);
        expect(lastStatus()).toMatchObject({ id: reference.id, submitted: false });
        expect(engine.adminState().reports).toEqual([]);

        cmd(host, 'mode', ['-i'], room);
        submit(reference);
        expect(lastStatus()).toMatchObject({ id: reference.id, submitted: true });
        expect(got(witness).some(frame => frame.t === 'join' && frame.ch.name === room)).toBe(false);
        const queued = expect.objectContaining({ id: reference.id, roomReport: true, roomInstance: publicListing.reportRef,
            context: ['Public room listing: ' + publicListing.title], text: 'Spam or scam · Suspicious room listing' });
        expect(engine.adminState().reports).toEqual([queued]);
        expect(provider).toEqual([]);
        const stored = saved();

        await cmd(staff, 'close', [room]);
        cmd(staff, 'join', [room]);
        const fresh = listing();
        expect(fresh.reportRef).toEqual(expect.stringMatching(/^[a-f0-9]{32}$/));
        expect(fresh.reportRef).not.toBe(publicListing.reportRef);
        submit(reference);
        expect(lastStatus()).toMatchObject({ id: reference.id, submitted: false });

        boot();
        engine.restoreModerationQueue(stored);
        expect(engine.adminState().reports).toEqual([queued]);
    });

    it('returns a response for each attempt after the shared report rate limit is reached', () => {
        const witness = guest('Witness');
        const room = '#room-report-limit';
        cmd(witness, 'join', [room]);
        const requests = Array.from({ length: 7 }, (_, index) => reportFrame(witness, room, String(index)));
        for (const frame of requests) engine.message(witness.id, JSON.stringify(frame));
        const statuses = got(witness).filter(event => event.t === 'report-status');
        expect(statuses.map(event => event.id)).toEqual(requests.map(frame => frame.id));
        expect(statuses.map(event => event.submitted)).toEqual([true, true, true, true, true, false, false]);
        expect(statuses.slice(-2).every(event => /^Please wait [1-9][0-9]*s before trying again[.]$/.test(event.text))).toBe(true);
        expect(got(witness).some(event => event.t === 'rate-limit' && event.scope === 'report')).toBe(false);
        expect(engine.adminState().reports).toHaveLength(1);
    });

    it('rejects nonmembers, a mismatched room instance, and submission after leaving', () => {
        const witness = guest('Witness'), outsider = guest('Outsider');
        const room = '#room-report-boundary';
        cmd(witness, 'join', [room]);
        const frame = reportFrame(witness, room);
        engine.message(outsider.id, JSON.stringify(frame));
        engine.message(witness.id, JSON.stringify({ ...frame, roomInstance: '0'.repeat(32) }));
        expect(got(witness).at(-1)).toMatchObject({ t: 'report-status', submitted: false });
        cmd(witness, 'part', [room]);
        engine.message(witness.id, JSON.stringify(frame));
        const statuses = person => got(person).filter(event => event.t === 'report-status').map(event => event.submitted);
        expect(statuses(outsider)).toEqual([false]);
        expect(statuses(witness)).toEqual([false, false]);
        expect(engine.adminState().reports).toEqual([]);
    });
});

describe('participant and open guest report forms', () => {
    it('binds a restricted-room participant report to its original room and retains that reference on restart', () => {
        const provider = [];
        boot({ reviewPublicText: input => provider.push(input) });
        const subject = guest('Subject'), witness = guest('Witness'), outsider = guest('Outsider');
        const room = '#watch-restricted-report';
        cmd(subject, 'join', [room]); cmd(witness, 'join', [room]);
        cmd(subject, 'mode', ['+i'], room);
        const roomState = got(witness).filter(frame => frame.ch?.name === room).at(-1).ch;
        expect(roomState.modes.i).toBe(true);
        expect(got(witness).find(frame => frame.t === 'hello').features).toMatchObject({ participantReportForm: 2 });
        expect(got(witness).find(frame => frame.t === 'hello').features).not.toHaveProperty('guestReportForm');
        const request = { t: 'report', id: 'm0person' + roomState.keepRef + 'd'.repeat(32), ch: room,
            roomInstance: roomState.keepRef, peer: subject.id, reason: 'media', note: 'Synthetic report from a room member' };
        engine.message(outsider.id, JSON.stringify(request));
        expect(got(outsider).at(-1)).toMatchObject({ id: request.id, submitted: false });
        expect(got(outsider).at(-1)).not.toHaveProperty('roomFallback');
        const wrongRoom = { ...request, id: 'm0person' + '0'.repeat(32) + 'd'.repeat(32) };
        engine.message(witness.id, JSON.stringify(wrongRoom));
        expect(got(witness).at(-1)).toMatchObject({ id: wrongRoom.id, submitted: false });
        expect(engine.adminState().reports).toEqual([]);

        engine.message(witness.id, JSON.stringify(request));
        expect(got(witness).at(-1)).toMatchObject({ id: request.id, submitted: true });
        const report = expect.objectContaining({ id: request.id, from: subject.nick, personReport: true, ch: room,
            roomInstance: roomState.keepRef, text: 'Camera or audio behavior · Synthetic report from a room member',
            context: ['Participant report. No chat, audio or video was attached.'] });
        expect(engine.adminState().reports).toEqual([report]);
        expect(provider).toEqual([]);
        const stored = saved();
        boot();
        engine.restoreModerationQueue(stored);
        expect(engine.adminState().reports).toEqual([report]);
    });

    it('saves a camera-only report for staff and preserves it across restart without enforcement', async () => {
        boot({ openGuestDemo: true });
        const subject = guest('CameraUser'), witness = guest('Witness'), moderator = guest('Operator', 'band');
        const room = '#bobross-report';
        cmd(subject, 'join', [room]); cmd(witness, 'join', [room]); cam(subject, room);
        expect(engine._debug.conns.get(subject.id).cams.has(room)).toBe(true);
        const roomInstance = got(witness).find(frame => frame.t === 'join' && frame.ch.name === room).ch.keepRef;
        const send = (suffix, note) => engine.message(witness.id, JSON.stringify({
            t: 'report', id: `m0person${suffix.repeat(32)}`, ch: room, roomInstance, peer: subject.id, reason: 'media', note
        }));
        send('a', 'Camera is pointed at someone without permission.');
        send('a', 'Repeated request');
        send('b', 'Same event, another request');
        await Promise.resolve();
        const stored = saved();
        expect(stored.reports).toHaveLength(1);
        expect(stored.reports[0]).toMatchObject({ from: subject.nick, hidden: false, ch: room,
            text: 'Camera or audio behavior · Camera is pointed at someone without permission.' });
        expect(got(witness).filter(frame => frame.t === 'report-status').map(frame => frame.submitted)).toEqual([true, true, true]);
        expect(got(witness).some(frame => frame.t === 'admin')).toBe(false);
        expect(got(moderator).filter(frame => frame.t === 'admin').at(-1).state.reports).toEqual([
            expect.objectContaining({ id: `m0person${'a'.repeat(32)}`, from: subject.nick, count: 1, personReport: true })
        ]);
        expect(engine._debug.conns.get(subject.id).cams.has(room)).toBe(true);

        boot({ openGuestDemo: true });
        engine.restoreModerationQueue(stored);
        expect(engine.adminState().reports).toEqual([expect.objectContaining({ from: subject.nick, personReport: true })]);
        const staff = guest('Operator', 'band');
        cmd(staff, 'dismiss', [stored.reports[0].id]);
        expect(saved().reports).toEqual([]);
    });

    it('acknowledges throttled participant and message reports individually', () => {
        boot({ openGuestDemo: true });
        const witness = guest('Witness'), subject = guest('Subject');
        const room = '#friends-report-feedback';
        cmd(witness, 'join', [room]); cmd(subject, 'join', [room]);
        const { keepRef } = got(witness).find(frame => frame.t === 'join' && frame.ch.name === room).ch;
        const requestPerson = suffix => engine.message(witness.id, JSON.stringify({
            t: 'report', id: `m0person${suffix.repeat(32)}`, ch: room,
            roomInstance: keepRef, peer: subject.id, reason: 'other', note: ''
        }));
        const lineId = say(subject, 'Message that was delivered to the reporter.', room);
        for (let i = 0; i < 4; i++) report(witness, lineId);
        requestPerson('a');
        requestPerson('b');
        report(witness, lineId);

        const statuses = got(witness).filter(event => event.t === 'report-status');
        expect(statuses.map(({ id, submitted }) => [id, submitted])).toEqual([
            ...Array.from({ length: 4 }, () => [lineId, true]),
            [`m0person${'a'.repeat(32)}`, true],
            [`m0person${'b'.repeat(32)}`, false], [lineId, false]
        ]);
        expect(statuses.slice(-2).every(event => /^Please wait [1-9][0-9]*s before trying again[.]$/.test(event.text))).toBe(true);
        expect(engine.adminState().reports).toHaveLength(2);
    });

    it('refuses guessed room membership and stale room identities', () => {
        boot({ openGuestDemo: true });
        const subject = guest('Subject'), witness = guest('Witness'), outsider = guest('Outsider');
        const room = '#watch-report';
        cmd(subject, 'join', [room]); cmd(witness, 'join', [room]);
        const roomInstance = got(witness).find(frame => frame.t === 'join' && frame.ch.name === room).ch.keepRef;
        const frame = { t: 'report', id: `m0person${'c'.repeat(32)}`, ch: room,
            roomInstance, peer: subject.id, reason: 'other', note: '' };
        engine.message(outsider.id, JSON.stringify(frame));
        engine.message(witness.id, JSON.stringify({ ...frame, roomInstance: '0'.repeat(32) }));
        expect(engine.adminState().reports).toEqual([]);
        expect([got(outsider).at(-1), got(witness).at(-1)]).toEqual([
            expect.objectContaining({ t: 'report-status', submitted: false }),
            expect.objectContaining({ t: 'report-status', submitted: false })
        ]);
    });

    it('offers a room report after the participant leaves only to a current room member', () => {
        boot({ openGuestDemo: true });
        const subject = guest('Subject'), witness = guest('Witness'), outsider = guest('Outsider');
        const room = '#watch-room-fallback';
        cmd(subject, 'join', [room]);
        cmd(witness, 'join', [room]);
        const roomInstance = got(witness).find(frame => frame.t === 'join' && frame.ch.name === room).ch.keepRef;
        const report = { t: 'report', id: 'm0person' + 'a'.repeat(32), ch: room,
            roomInstance, peer: subject.id, reason: 'media', note: 'Concern about the call' };
        cmd(subject, 'part', [room]);
        engine.message(witness.id, JSON.stringify(report));
        engine.message(outsider.id, JSON.stringify(report));
        expect(got(witness).filter(frame => frame.t === 'report-status').at(-1)).toMatchObject({
            id: report.id, submitted: false, roomFallback: true
        });
        const external = got(outsider).filter(frame => frame.t === 'report-status').at(-1);
        expect(external).toMatchObject({ id: report.id, submitted: false });
        expect(external).not.toHaveProperty('roomFallback');
        expect(engine.adminState().reports).toEqual([]);
    });

    it('preserves exact message evidence when a guest adds a reason', () => {
        boot({ openGuestDemo: true });
        const subject = guest('ChatUser'), witness = guest('Witness');
        const id = say(subject, 'A message to review');
        engine.message(witness.id, JSON.stringify({ t: 'report', id, text: 'replaced content', reason: 'other', note: 'Note for staff' }));
        const row = saved().reports[0];
        expect(row).toMatchObject({ id, text: 'A message to review' });
        expect(row.context).toContain('Reporter’s reason · Other · Note for staff');
        expect(row.context).toContain('<ChatUser> A message to review');
    });
});

describe('human moderation evidence and recipient authorization', () => {
    it('rejects private-room ID guesses, late joiners and ignored recipients, while preserving a witness report after part', () => {
        const host = guest('Host'); const witness = guest('Witness'); const ignored = guest('Ignored');
        const outsiders = [guest('OutsideA'), guest('OutsideB'), guest('OutsideC')];
        cmd(host, 'join', ['#sealed']); cmd(host, 'mode', ['+k', 'secret'], '#sealed');
        cmd(witness, 'join', ['#sealed', 'secret']); cmd(ignored, 'join', ['#sealed', 'secret']);
        namedCmd(ignored, 'ignore', ['Host']);
        const id = say(host, 'private room evidence', '#sealed');
        for (const outsider of [...outsiders, ignored]) report(outsider, id);
        expect(engine.adminState().reports).toEqual([]);
        expect(engine._debug.lines.has(id)).toBe(true);
        const late = guest('LateGuest'); cmd(late, 'join', ['#sealed', 'secret']); report(late, id);
        expect(engine.adminState().reports).toEqual([]);
        cmd(witness, 'part', [], '#sealed'); report(witness, id);
        expect(engine.adminState().reports).toEqual([expect.objectContaining({ id, count: 1, text: 'private room evidence' })]);
        engine.disconnect(witness.id);
        const reconnected = guest('Witness', 'fan', 'dev-Witness'); report(reconnected, id);
        expect(engine.adminState().reports[0].count).toBe(1);
        expect(got(reconnected).at(-1).text).toMatch(/delivered to this connection/);
    });

    it('stores only nearby channel messages that reached the reporting connection', () => {
        const host = guest('ContextHost'), hidden = guest('ContextHidden'), witness = guest('ContextWitness');
        const room = '#context-room';
        cmd(host, 'join', [room]);
        cmd(hidden, 'join', [room]);
        say(host, 'Earlier private audience context', room);
        cmd(witness, 'join', [room]);
        namedCmd(witness, 'ignore', [hidden.nick], room);
        say(hidden, 'Ignored sender context', room);
        say(host, 'Visible line before the selected message', room);
        const selected = say(host, 'Selected synthetic evidence', room);
        say(hidden, 'Ignored reply context', room);
        say(host, 'Visible line after the selected message', room);
        cmd(witness, 'part', [], room);
        say(host, 'Other participants only', room);
        const delivered = got(witness).filter(frame => frame.t === 'line' && frame.ch === room).map(frame => frame.text);
        expect(delivered).toEqual([
            'Visible line before the selected message', 'Selected synthetic evidence', 'Visible line after the selected message'
        ]);
        report(witness, selected);
        expect(saved().reports[0].context).toEqual(delivered.map(text => '<ContextHost> ' + text));
    });

    it('binds camera action and report resolution to the author device, despite nickname reuse', () => {
        const author = guest('SameNick'); const one = guest('WitnessA'); const two = guest('WitnessB');
        const band = guest('Drummer', 'band');
        const id = say(author, 'original author words');
        clock += 61_000; cmd(author, 'nick', ['Renamed']);
        const newcomer = guest('SameNick', 'fan', 'new-device');
        cmd(author, 'join', ['#bobross-original']); cam(author, '#bobross-original');
        cmd(newcomer, 'join', ['#bobross-later']); cam(newcomer, '#bobross-later');
        report(one, id); report(two, id);
        expect(engine._debug.conns.get(author.id).cams.size).toBe(0);
        expect(engine._debug.conns.get(author.id).camReports).toBe(2);
        expect(engine._debug.conns.get(newcomer.id).cams.has('#bobross-later')).toBe(true);
        expect(engine._debug.conns.get(newcomer.id).camReports || 0).toBe(0);
        namedCmd(band, 'mute', ['SameNick', '1m']);
        expect(engine.adminState().reports).toHaveLength(1);
        namedCmd(band, 'purge', ['SameNick']);
        expect(engine._debug.lines.has(id)).toBe(true);
        namedCmd(band, 'mute', ['Renamed', '1m']);
        expect(engine.adminState().reports).toEqual([]);
    });

    it.each(['kick', 'ban'])('keeps site reports pending after a room host uses %s', (action) => {
        const host = guest('RoomHost'), subject = guest('RoomSubject'), witness = guest('RoomWitness');
        const reviewer = guest('SiteReviewer', 'band');
        const room = '#local-host-actions';
        for (const visitor of [host, subject, witness]) cmd(visitor, 'join', [room]);
        const lobbyLine = say(subject, 'Synthetic site report evidence');
        const roomLine = say(subject, 'Synthetic room report evidence', room);
        report(witness, lobbyLine);
        report(witness, roomLine);
        expect(saved().reports.map(row => row.id)).toEqual([lobbyLine, roomLine]);

        namedCmd(host, action, [subject.nick, 'Room restriction'], room);
        expect(got(subject)).toContainEqual(expect.objectContaining({ t: 'kicked', ch: room, by: host.nick }));
        expect(engine.adminState().reports.map(row => row.id)).toEqual([lobbyLine, roomLine]);
        expect(saved().reports.map(row => row.id)).toEqual([lobbyLine, roomLine]);
        expect(engine.adminState().stats.reports.actioned).toBe(0);

        namedCmd(reviewer, 'mute', [subject.nick, '1m']);
        expect(engine.adminState().reports).toEqual([]);
        expect(saved().reports).toEqual([]);
        expect(engine.adminState().stats.reports.actioned).toBe(2);
    });

    it('deleting one reported line resolves exactly its report and persists the other', () => {
        const sender = guest('Sender'); const witness = guest('Witness'); const band = guest('Drummer', 'band');
        const first = say(sender, 'first report words'); const second = say(sender, 'second report words');
        report(witness, first); report(witness, second);
        cmd(band, 'delete', [first]);
        expect(engine.adminState().reports.map((entry) => entry.id)).toEqual([second]);
        expect(saved().reports.map((entry) => entry.id)).toEqual([second]);
    });

    it('restores admin evidence without chat, and refuses approval into a recreated room after hibernation', async () => {
        const host = guest('Host'); const witness = guest('Witness');
        cmd(host, 'join', ['#old-room']); cmd(witness, 'join', ['#old-room']);
        const reportId = say(host, 'retained report evidence', '#old-room'); report(witness, reportId);
        say(host, 'you are such a loser', '#old-room');
        const stored = saved(); const heldId = stored.held[0].id;
        expect(stored.reports[0]).toMatchObject({ authorDev: 'dev-Host', devs: ['dev-Witness'] });
        const restartAt = clock;
        boot(); clock = restartAt; engine.restoreModerationQueue(stored);
        expect(engine.adminState().reports).toHaveLength(1); expect(engine.adminState().held).toHaveLength(1);
        expect(engine._debug.channels.has('#old-room')).toBe(false); expect(engine._debug.lines.size).toBe(0);
        const fan = guest('NewGuest'); const band = guest('Drummer', 'band');
        cmd(fan, 'join', ['#old-room']); cmd(band, 'approve', [heldId]); await Promise.resolve();
        expect(JSON.stringify(got(fan))).not.toContain('retained report evidence');
        expect(JSON.stringify(got(fan))).not.toContain('you are such a loser');
        expect(got(band).some((frame) => frame.t === 'notice' && /original room/.test(frame.text))).toBe(true);
        expect(engine.adminState().held).toHaveLength(1);
        cmd(fan, 'dismiss', [heldId]); expect(engine.adminState().held).toHaveLength(1);
        cmd(band, 'dismiss', [heldId]); cmd(band, 'delete', [reportId]);
        expect(saved()).toEqual({ reports: [], held: [] });
    });

    it('rechecks the public link policy before staff release a held message', () => {
        const host = guest('HeldHost'), moderator = guest('Reviewer', 'band'), visitor = guest('LaterGuest');
        const room = '#held-audience';
        cmd(host, 'join', [room, 'fixturekey']);
        say(host, 'you are such a loser https://youtube.com/redirect?q=example', room);
        const original = engine.adminState().held[0];
        expect(original).not.toHaveProperty('releaseBlock');
        cmd(host, 'mode', ['-k'], room);
        cmd(visitor, 'join', [room]);
        expect(engine.adminState().held[0]).toMatchObject({ id: original.id, releaseBlock: 'public-link-policy' });
        cmd(moderator, 'approve', [original.id]);
        expect(got(moderator).findLast(frame => frame.t === 'notice').text).toContain('blocked in public rooms');
        expect(got(visitor).filter(frame => frame.t === 'line')).toEqual([]);
        expect(saved().held).toHaveLength(1);
        cmd(moderator, 'dismiss', [original.id]);
        expect(saved().held).toEqual([]);
    });

    it('refuses a live held approval when the original room closed and its name was reused', () => {
        const host = guest('Host'); const band = guest('Drummer', 'band');
        cmd(host, 'join', ['#old-room']); say(host, 'you are such a loser', '#old-room');
        const id = engine.adminState().held[0].id;
        cmd(band, 'close', ['#old-room']); cmd(band, 'join', ['#old-room']);
        cmd(band, 'approve', [id]);
        expect(engine.adminState().held).toHaveLength(1);
        expect(got(band).filter((frame) => frame.t === 'line')).toEqual([]);
    });

    it('bounds both queues and expires evidence after 24 hours with a persisted deletion', () => {
        const sender = guest('Drummer', 'band'); const witness = guest('Witness'); const heldSender = guest('HeldGuest');
        for (let i = 0; i < 105; i += 1) { clock += 12000; report(witness, say(sender, `report queue words ${i}`)); }
        for (let i = 0; i < 105; i += 1) say(heldSender, `you are such a loser ${i}`);
        expect(engine.adminState().reports).toHaveLength(100); expect(engine.adminState().held).toHaveLength(100);
        // Accepted visitor reports keep their evidence when new intake is full.
        // Filter-held messages retain their existing bounded rolling behavior.
        expect(saved().reports[0].text).toBe('report queue words 0');
        expect(saved().held[0].text).toBe('you are such a loser 5');
        clock += DAY; engine.tick();
        expect(engine.adminState().reports).toEqual([]); expect(engine.adminState().held).toEqual([]);
        expect(saved()).toEqual({ reports: [], held: [] });
    });

    it('preserves accepted evidence at capacity, rejects new intake truthfully and accepts after a human dismissal', async () => {
        const sender = guest('Drummer', 'band'), witness = guest('Witness'), other = guest('OtherWitness');
        const band = guest('Reviewer', 'band'), accepted = [];
        for (let i = 0; i < 100; i += 1) {
            clock += 12000;
            const id = say(sender, `accepted report evidence ${i}`);
            await report(witness, id); accepted.push(id);
        }
        expect(saved().reports.map(entry => entry.id)).toEqual(accepted);
        expect(engine.adminState()).not.toHaveProperty('lastReportCapacityRefusalAt');
        expect(engine.adminState().heldQueueCapacity).toBe(100);
        const rejected = say(sender, 'new evidence after the queue reached its capacity');
        frames.set(witness.id, []);
        await report(witness, rejected);
        expect(got(witness)).toContainEqual(expect.objectContaining({ t: 'notice', kind: 'error',
            text: 'The report queue is full. Try again later or use the moderation contact in House rules.' }));
        expect(got(witness).some(frame => frame.text === REPORT_QUEUED_NOTICE || frame.text === REPORT_ALREADY_QUEUED_NOTICE)).toBe(false);
        expect(got(witness).filter(frame => frame.t === 'report-status' && frame.id === rejected)).toEqual([
            { t: 'report-status', id: rejected, submitted: false,
                text: 'The report queue is full. Try again later or use the moderation contact in House rules.' }
        ]);
        expect(engine.adminState().reports.map(entry => entry.id)).toEqual(accepted);
        expect(saved().reports.map(entry => entry.id)).toEqual(accepted);
        expect(engine._debug.reports.size).toBe(100);
        const refusedAt = clock;
        expect(engine.adminState().lastReportCapacityRefusalAt).toBe(refusedAt);
        clock += 5000;
        await report(other, rejected);
        expect(engine.adminState().lastReportCapacityRefusalAt).toBe(refusedAt);
        expect(saved()).not.toHaveProperty('lastReportCapacityRefusalAt');
        const intakeLogs = writes.filter(([key, entry]) => key === 'modlog' && entry.action === 'report-intake-full').map(([, entry]) => entry);
        expect(intakeLogs).toEqual([{ at: refusedAt, by: 'StaleBot', action: 'report-intake-full', target: '', reason: '', ch: '' }]);
        const restored = createLobby({ now: () => clock });
        restored.restoreLog(intakeLogs);
        expect(restored.adminState().lastReportCapacityRefusalAt).toBe(refusedAt);

        clock += 12000; frames.set(witness.id, []);
        await report(witness, accepted[0]);
        expect(got(witness)).toContainEqual({ t: 'report-status', id: accepted[0], submitted: true });
        expect(got(witness)).toContainEqual(expect.objectContaining({ t: 'notice', kind: 'info', text: REPORT_ALREADY_QUEUED_NOTICE }));
        expect(got(witness).some(frame => frame.text === REPORT_QUEUED_NOTICE)).toBe(false);
        expect(engine.adminState().reports[0].count).toBe(1);
        await report(other, accepted[0]);
        expect(engine.adminState().reports[0].count).toBe(2);
        expect(engine._debug.reports.size).toBe(100);

        await cmd(band, 'dismiss', [accepted[60]]);
        expect(engine.adminState().reports).toHaveLength(99);
        clock += 12000; frames.set(witness.id, []);
        await report(witness, rejected);
        expect(got(witness)).toContainEqual({ t: 'report-status', id: rejected, submitted: true });
        const remaining = accepted.filter(id => id !== accepted[60]);
        expect(saved().reports.map(entry => entry.id)).toEqual([...remaining, rejected]);
        expect(engine._debug.reports.size).toBe(100);
        expect(saved().reports[0]).toMatchObject({ id: accepted[0], text: 'accepted report evidence 0' });
    });

    it('sanitizes restored queues and rejects malformed, expired and unbounded evidence', () => {
        const reportEntry = { id: 'mone', ch: LOBBY, from: 'Sender', text: 'valid evidence', at: clock, hidden: false,
            context: ['<Sender> valid evidence'], devs: ['device-one'], iphs: ['ip_one'], authorDev: 'author-device' };
        const heldEntry = { id: 'mtwo', ch: '#old-room', from: 'Sender', text: 'held evidence', ts: clock,
            prefix: '', band: false, me: false, reason: 'targeted insult', dev: 'author-device' };
        engine.restoreModerationQueue({ reports: [reportEntry, { ...reportEntry, id: 'mold', at: clock - DAY }, { ...reportEntry, id: 'mbad', devs: [{}] }],
            held: [{ ...heldEntry, ignored: 'drop this' }, { ...heldEntry, id: 'mfuture', ts: clock + 1 }, null] });
        expect(engine.adminState().reports.map((entry) => entry.id)).toEqual(['mone']);
        expect(saved()).toEqual({ reports: [reportEntry], held: [heldEntry] });
        const large = { reports: Array.from({ length: 105 }, (_, i) => ({ ...reportEntry, id: `mr${i}` })),
            held: Array.from({ length: 105 }, (_, i) => ({ ...heldEntry, id: `mh${i}` })) };
        engine.restoreModerationQueue(large);
        expect(saved().reports).toHaveLength(100); expect(saved().held).toHaveLength(100);
        expect(() => engine.restoreModerationQueue(null)).not.toThrow();
        expect(saved()).toEqual({ reports: [], held: [] });
    });
});

it('keeps a reporter-selected safety concern after later votes and restoration', () => {
    boot({ openGuestDemo: true, limits: { reportsToHide: 20 } });
    const author = guest('Author');
    const witnesses = Array.from({ length: 12 }, (_, i) => guest('Witness' + i));
    const id = say(author, 'Synthetic report evidence');
    for (const [index, witness] of witnesses.entries()) {
        engine.message(witness.id, JSON.stringify({ t: 'report', id,
            reason: index === 0 ? 'threat' : 'other', note: 'Synthetic report ' + index }));
    }
    const queued = saved();
    expect(queued.reports).toEqual([expect.objectContaining({ id })]);
    expect(queued.reports[0]).not.toHaveProperty('safetyConcern');
    expect(queued.reports[0].context[0]).toBe(REPORT_SAFETY_MARKER);
    expect(queued.reports[0].context).toHaveLength(11);
    expect(queued.reports[0].context.join(' ')).not.toContain('Synthetic report 0');
    expect(engine.adminState().reports[0]).toMatchObject({ safetyConcern: true, count: 12 });
    clock += 5000;
    const restored = createLobby({ now: () => clock, openGuestDemo: true });
    restored.restoreModerationQueue(queued);
    expect(restored.adminState().reports[0]).toMatchObject({ safetyConcern: true, count: 12 });
});

it('recognizes an older room report reason without labeling free-form message text as a safety report', () => {
    const witness = guest('Witness'), author = guest('Author');
    cmd(witness, 'join', ['#report-review']);
    const roomInstance = got(witness).find(frame => frame.t === 'join' && frame.ch.name === '#report-review').ch.keepRef;
    const roomId = 'm0room' + roomInstance + 'a'.repeat(32);
    engine.message(witness.id, JSON.stringify({ t: 'report', id: roomId,
        ch: '#report-review', roomInstance, reason: 'threat', note: 'Synthetic concern' }));
    const messageId = say(author, REPORT_SAFETY_MARKER);
    report(witness, messageId);
    const queued = saved();
    const legacyRoom = queued.reports.find(row => row.id === roomId);
    legacyRoom.context = legacyRoom.context.filter(text => text !== REPORT_SAFETY_MARKER);
    const restored = createLobby({ now: () => clock });
    restored.restoreModerationQueue(queued);
    expect(restored.adminState().reports.find(row => row.id === roomId)).toMatchObject({ safetyConcern: true });
    expect(restored.adminState().reports.find(row => row.id === messageId)).not.toHaveProperty('safetyConcern');
});

it.each(['room', 'person'])('lets the original %s reporter add one safety follow-up without a duplicate row or expiry extension', (target) => {
    const source = guest('ReporterOne', 'fan', 'known-device', 'shared-router');
    const other = guest('ReporterTwo', 'fan', 'other-device', 'shared-router');
    const subject = guest('ReportSubject');
    const room = '#one-report';
    for (const visitor of [source, other, subject]) cmd(visitor, 'join', [room]);
    const roomInstance = got(source).find(frame => frame.t === 'join' && frame.ch.name === room).ch.keepRef;
    const send = (visitor, nonce, reason, note) => {
        const id = 'm0' + target + roomInstance + nonce.repeat(32);
        engine.message(visitor.id, JSON.stringify({ t: 'report', ch: room, id, roomInstance,
            ...(target === 'person' ? { peer: subject.id } : {}), reason, note
        }));
        return got(visitor).findLast(frame => frame.t === 'report-status');
    };
    expect(send(source, 'a', 'other', 'First concern').submitted).toBe(true);
    const original = saved().reports[0];
    clock += 4000;
    expect(send(other, 'b', 'threat', 'Different person on the same router').text).toBe(REPORT_ALREADY_QUEUED_NOTICE);
    expect(saved().reports).toEqual([original]);

    const marked = send(source, 'c', 'threat', 'The same reporter added a safety concern');
    expect(marked).toMatchObject({ id: 'm0' + target + roomInstance + 'c'.repeat(32), submitted: true });
    expect(marked).not.toHaveProperty('text');
    expect(saved().reports).toHaveLength(1);
    expect(saved().reports[0]).toMatchObject({ id: original.id, at: original.at });
    expect(saved().reports[0].context[0]).toBe(REPORT_SAFETY_MARKER);
    expect(saved().reports[0].context[1]).toContain('The same reporter added a safety concern');
    expect(engine.adminState().reports[0]).toMatchObject({ safetyConcern: true });
    expect(engine.adminState().stats.reports.made).toBe(1);
    expect(send(source, 'd', 'threat', 'Another note by the same reporter').text).toBe(REPORT_ALREADY_QUEUED_NOTICE);
    expect(JSON.stringify(saved())).not.toMatch(/Another note|Different person/);
});

it.each(['message', 'room', 'person', 'listing'])('rejects a recognized private invite in a %s report note and keeps valid intake retryable', (kind) => {
    boot({ openGuestDemo: true });
    const host = guest('LinkAuthor'), witness = guest('LinkWitness');
    const room = '#report-notes';
    cmd(host, 'join', [room]);
    const entry = got(witness).findLast(frame => frame.t === 'list').rooms.find(row => row.name === room);
    const { reportRef: roomInstance } = entry;
    if (kind !== 'listing') cmd(witness, 'join', [room]);
    const submit = extra => engine.message(witness.id, JSON.stringify({
        t: 'report', reason: 'threat', ...extra
    }));
    const text = 'Delivered synthetic evidence';
    const id = kind === 'message' ? say(host, text, room)
        : 'm0' + (kind === 'person' ? 'person' : 'room') + roomInstance + 'a'.repeat(32);
    const ref = kind === 'message' ? { id, text }
        : { id, ch: room, roomInstance, ...(kind === 'person' ? { peer: host.id } : {}),
            ...(kind === 'listing' ? { listingTitle: entry.title } : {}) };
    const blocked = 'example.test/%2523invite%253Dsynthetic-secret';
    submit({ ...ref, note: blocked });
    expect(got(witness).findLast(frame => frame.t === 'report-status')).toMatchObject({
        id, submitted: false, text: expect.stringContaining('Remove the access code or private invitation link')
    });
    expect(saved()).toBeUndefined();
    expect(engine.adminState().reports).toEqual([]);
    expect(JSON.stringify(engine.adminState().modlog)).not.toContain('synthetic-secret');
    submit({ ...ref, note: 'The visitor posted a private link in this room.' });
    expect(got(witness).findLast(frame => frame.t === 'report-status')).toMatchObject({ id, submitted: true });
    expect(engine.adminState().reports).toEqual([expect.objectContaining({ id, safetyConcern: true })]);
    expect(JSON.stringify(saved())).not.toContain('synthetic-secret');
});
