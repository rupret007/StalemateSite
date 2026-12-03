// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createModerationAlerts } from '../src/moderation-alerts.mjs';

const OUTBOX = 'moderation-alert-outbox:v1';
const RECEIPTS = 'private-reports-v1';
const ORIGIN = 'https://hangout.example.test';
const OWNER = 'owner@example.test', BAND = 'band@example.test';
const report = { id: 'message-id', text: 'Private evidence', from: 'Private nickname' };
const net = { bans: [{ mask: 'dev:private-device', at: 10 }, { mask: 'iph:private-address', at: 10 }] };

function fixture() {
    let time = 1_000, fail = false;
    let data = new Map();
    const send = vi.fn(async () => ({ messageId: 'mock' }));
    const env = {
        HANGOUT_MODERATION_ALERTS: '1', HANGOUT_BETA_MODE: 'protected',
        HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_OPEN_DEMO_STAFF: '1',
        HANGOUT_ACCESS_TEAM: 'staff-fixture.cloudflareaccess.com', HANGOUT_ACCESS_AUD: 'a'.repeat(64),
        HANGOUT_OWNER_EMAIL: OWNER, HANGOUT_BAND_EMAILS: BAND,
        HANGOUT_MODERATION_ALERT_BAND_EMAIL: BAND, HANGOUT_MODERATION_ALERT_FROM: 'sender@example.test',
        HANGOUT_MODERATION_ALERT_ORIGIN: ORIGIN, MODERATION_ALERT_EMAIL: { send }
    };
    const storage = {
        get: async key => structuredClone(data.get(key)),
        async transaction(operation) {
            const draft = structuredClone(data);
            await operation({
                get: async key => structuredClone(draft.get(key)),
                put: async (key, value) => draft.set(key, structuredClone(value))
            });
            if (fail) throw Error('synthetic transaction failure');
            data = draft;
        }
    };
    const fresh = () => createModerationAlerts(storage, env, () => time);
    const alerts = fresh();
    return { send, storage, env, alerts, fresh, advance: ms => { time += ms; }, fail: () => { fail = true; },
        save: (kind, key, value) => storage.transaction(async tx => {
            await alerts.record(tx, kind, await tx.get(key), value);
            await tx.put(key, value);
        })
    };
}

describe('moderation alerts', () => {
    it.each([
        ['HANGOUT_MODERATION_ALERTS', '0'], ['HANGOUT_OPEN_GUEST_DEMO', '0'],
        ['HANGOUT_OPEN_DEMO_STAFF', '0'], ['HANGOUT_SESSION_AUTHORITY', 'lobby-v1'],
        ['MODERATION_ALERT_EMAIL', undefined], ['HANGOUT_MODERATION_ALERT_BAND_EMAIL', 'outsider@example.test'],
        ['HANGOUT_MODERATION_ALERT_ORIGIN', 'https://hangout.example.test/example/'],
        ['HANGOUT_MODERATION_ALERT_FROM', '']
    ])('does not enable delivery with unsupported %s configuration', (field, value) => {
        const f = fixture();
        f.env[field] = value;
        expect(f.fresh()).toBeNull();
        expect(f.send).not.toHaveBeenCalled();
    });

    it('sends separately to the two staff accounts after restart with no report evidence in email or outbox', async () => {
        const f = fixture();
        const reportQueue = { reports: [report] };
        await f.save('report', 'moderation-queue', reportQueue);
        await f.save('report', 'moderation-queue', reportQueue);
        expect(f.send).not.toHaveBeenCalled();
        const recorded = await f.storage.get(OUTBOX);
        expect(recorded).toHaveLength(1);
        expect(JSON.stringify(recorded)).not.toContain(report.id);
        expect(JSON.stringify(recorded)).not.toContain(OWNER);
        await f.fresh().deliver();
        expect(f.send.mock.calls.map(([message]) => message.to)).toEqual([OWNER, BAND]);
        for (const [message] of f.send.mock.calls) {
            expect(message.text).toContain(`${ORIGIN}/lobby-admin/login`);
            expect(message.text).not.toContain(report.text);
            expect(message.text).not.toContain(report.from);
            expect(message.text).toContain(recorded[0].id);
        }
        await f.fresh().deliver();
        expect(f.send).toHaveBeenCalledTimes(2);
    });

    it('retries the failed recipient after restart without resending the accepted delivery', async () => {
        const f = fixture();
        f.send.mockRejectedValueOnce(Error('synthetic provider failure'));
        await f.save('report', 'moderation-queue', { reports: [report] });
        await f.alerts.deliver();
        await f.fresh().deliver();
        expect(f.send.mock.calls.map(([message]) => message.to)).toEqual([OWNER, BAND]);
        f.advance(60_000);
        await f.fresh().deliver();
        expect(f.send.mock.calls.map(([message]) => message.to)).toEqual([OWNER, BAND, OWNER]);
        expect(await f.storage.get(OUTBOX)).toEqual([]);
    });

    it('does not let a delayed provider receipt mark an attempt and lets the other recipient go next', async () => {
        vi.useFakeTimers();
        try {
            const f = fixture();
            let finish;
            f.send.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
            await f.save('report', 'moderation-queue', { reports: [report] });
            const drain = f.alerts.deliver();
            await vi.advanceTimersByTimeAsync(10_000);
            await drain;
            expect(f.send.mock.calls.map(([message]) => message.to)).toEqual([OWNER]);

            finish({ messageId: 'late receipt' });
            f.advance(60_000);
            await f.fresh().deliver();
            expect(f.send.mock.calls.map(([message]) => message.to)).toEqual([OWNER, BAND, OWNER]);
            expect(await f.storage.get(OUTBOX)).toEqual([]);
        } finally { vi.useRealTimers(); }
    });

    it('queues neither a required write nor an alert after rollback and queues a private report only once', async () => {
        const failed = fixture();
        failed.fail();
        await expect(failed.alerts.privateReports.put(RECEIPTS, { reports: [report] })).rejects.toThrow('synthetic transaction failure');
        expect(await failed.storage.get(RECEIPTS)).toBeUndefined();
        expect(await failed.storage.get(OUTBOX)).toBeUndefined();
        await failed.fresh().deliver();
        expect(failed.send).not.toHaveBeenCalled();

        const f = fixture();
        await f.alerts.privateReports.put(RECEIPTS, { reports: [report] });
        await f.fresh().privateReports.put(RECEIPTS, { reports: [report] });
        await f.fresh().privateReports.put(RECEIPTS, { reports: [] });
        expect(await f.storage.get(OUTBOX)).toHaveLength(1);
        await f.fresh().deliver();
        expect(f.send).toHaveBeenCalledTimes(2);
    });

    it('counts room and site bans once and skips unbans and restored historical bans', async () => {
        const f = fixture();
        const room = { keepRef: 'synthetic-room', ...net };
        await f.save('room-ban', 'legacy-room', room);
        await f.save('room-ban', 'room', { ...room, bans: [] });
        await f.save('site-ban', 'net', { bans: [] });
        await f.save('room-ban', 'room', room);
        await f.save('site-ban', 'net', net);
        await f.save('room-ban', 'room', room);
        await f.save('site-ban', 'net', { bans: [] });
        expect((await f.storage.get(OUTBOX)).map(row => row.kind)).toEqual(['room-ban', 'site-ban']);
        await f.fresh().deliver();
        expect(f.send.mock.calls.map(([message]) => message.text.split('\n')[0]))
            .toEqual(['A room ban was applied.', 'A room ban was applied.', 'A site ban was applied.', 'A site ban was applied.']);
        expect(JSON.stringify(f.send.mock.calls)).not.toContain('private-device');
        expect(JSON.stringify(f.send.mock.calls)).not.toContain('private-address');
    });

    it('keeps a bounded backlog under burst and prunes expired alerts without sending them', async () => {
        const f = fixture();
        await f.save('report', 'moderation-queue', { reports: Array.from({ length: 300 }, (_, id) => ({ id: String(id) })) });
        const rows = await f.storage.get(OUTBOX);
        expect(rows).toHaveLength(256);
        expect(rows.filter(row => row.kind === 'backlog')).toHaveLength(1);
        f.advance(24 * 60 * 60_000);
        await f.fresh().deliver();
        expect(f.send).not.toHaveBeenCalled();
        expect(await f.storage.get(OUTBOX)).toEqual([]);
    });
});