// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { REPORT_SAFETY_MARKER } from '../../hangout-worker/src/lobby-core.mjs';
import { createModerationAlertOutbox, OUTBOX_KEY } from '../../scripts/moderation-alert-outbox.mjs';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const start = 1_800_000_000_000;
function fixture() {
    let clock = start;
    let chain = Promise.resolve();
    let state = new Map();
    let fail = false;
    const storage = {
        transaction(callback) {
            const operation = chain.then(async () => {
                const next = structuredClone(state);
                const result = await callback({
                    get: key => structuredClone(next.get(key)),
                    put: (key, value) => next.set(key, structuredClone(value))
                });
                if (fail) { fail = false; throw Error('synthetic commit loss'); }
                state = next;
                return result;
            });
            chain = operation.catch(() => {});
            return operation;
        }
    };
    return {
        durableReport: (overrides = {}) => ({
            id: 'mroomfixture', at: clock, context: [REPORT_SAFETY_MARKER],
            from: 'FixtureGuest', ch: '#fixture-room', text: 'Synthetic report text', ...overrides
        }),
        publish: (...reports) => state.set('moderation-queue', { reports }),
        restore: value => state.set(OUTBOX_KEY, structuredClone(value)),
        failNextCommit: () => { fail = true; },
        inspect: () => structuredClone(state.get(OUTBOX_KEY)),
        advance: ms => { clock += ms; },
        outbox: deliver => createModerationAlertOutbox({ storage, deliver, now: () => clock })
    };
}

describe('local moderation alert outbox', () => {
    it('takes work only from committed safety flags and sends metadata only', async () => {
        const f = fixture(), deliver = vi.fn(() => true), outbox = f.outbox(deliver);
        expect(await outbox.runNext()).toBe('idle');
        f.publish(f.durableReport({ context: ['Ordinary report'] }));
        expect(await outbox.runNext()).toBe('idle');
        expect(deliver).not.toHaveBeenCalled();

        f.publish(f.durableReport());
        expect(await outbox.runNext()).toBe('accepted');
        expect(deliver).toHaveBeenCalledExactlyOnceWith({
            kind: 'staff-safety-review', idempotencyKey: expect.stringMatching(/^[a-f0-9]{32}$/)
        });
        expect(JSON.stringify(f.inspect())).not.toMatch(/FixtureGuest|#fixture-room|Synthetic report text/);
        f.advance(MINUTE);
        expect(await f.outbox(deliver).runNext()).toBe('idle');
        expect(deliver).toHaveBeenCalledTimes(1);
    });

    it('keeps the notification identity when a transient failure is retried', async () => {
        const f = fixture(), deliver = vi.fn().mockRejectedValueOnce(Error('synthetic adapter unavailable')).mockResolvedValue(true);
        f.publish(f.durableReport());
        expect(await f.outbox(deliver).runNext()).toBe('retry');
        f.advance(MINUTE - 1);
        expect(await f.outbox(deliver).runNext()).toBe('idle');
        f.advance(1);
        expect(await f.outbox(deliver).runNext()).toBe('accepted');
        expect(deliver.mock.calls[0]).toEqual(deliver.mock.calls[1]);
        expect(f.inspect().entries).toEqual([expect.objectContaining({ status: 'accepted', attempts: 2 })]);
    });

    it('uses an idempotent retry after provider acceptance and local commit loss', async () => {
        const f = fixture(), providerReceipts = new Set();
        f.publish(f.durableReport());
        const adapter = vi.fn(({ idempotencyKey }) => {
            if (!providerReceipts.size) f.failNextCommit();
            providerReceipts.add(idempotencyKey);
            return true;
        });
        await expect(f.outbox(adapter).runNext()).rejects.toThrow('synthetic commit loss');
        expect(f.inspect().entries[0]).toMatchObject({ status: 'leased', attempts: 1 });
        expect(await f.outbox(adapter).runNext()).toBe('idle');
        f.advance(MINUTE);
        expect(await f.outbox(adapter).runNext()).toBe('accepted');
        expect(adapter).toHaveBeenCalledTimes(2);
        expect(providerReceipts.size).toBe(1);
    });

    it('keeps private-message and private-relay records outside prototype delivery', async () => {
        const f = fixture(), deliver = vi.fn(() => true);
        f.publish(f.durableReport({ id: 'pprivatefixture', ch: 'pm:FixtureGuest>AnotherGuest' }),
            f.durableReport({ id: 'mprivateclaim', ch: 'encrypted-room' }));
        expect(await f.outbox(deliver).runNext()).toBe('idle');
        expect(deliver).not.toHaveBeenCalled();
        expect(f.inspect()).toBeUndefined();
    });

    it('serializes simultaneous claims and meters later sends across reports', async () => {
        const f = fixture();
        f.publish(f.durableReport(), f.durableReport({ id: 'msecondfixture' }));
        let release;
        const deliver = vi.fn(() => new Promise(resolve => { release = resolve; }));
        const outbox = f.outbox(deliver);
        const first = outbox.runNext();
        await vi.waitFor(() => expect(deliver).toHaveBeenCalledTimes(1));
        expect(await outbox.runNext()).toBe('idle');
        release(true);
        expect(await first).toBe('accepted');
        f.advance(MINUTE);
        const other = vi.fn(() => true);
        expect(await f.outbox(other).runNext()).toBe('accepted');
        expect(other.mock.calls[0][0].idempotencyKey).not.toBe(deliver.mock.calls[0][0].idempotencyKey);
    });

    it('caps retries, keeps ambiguous outcomes visible, and expires state with the report', async () => {
        const f = fixture(), deliver = vi.fn(() => false), outbox = f.outbox(deliver);
        f.publish(f.durableReport());
        for (const delay of [MINUTE, 2 * MINUTE, 4 * MINUTE]) {
            expect(await outbox.runNext()).toBe('retry');
            f.advance(delay);
        }
        expect(await outbox.runNext()).toBe('unconfirmed');
        expect(f.inspect().entries[0]).toMatchObject({ status: 'unconfirmed', attempts: 4 });
        f.advance(MINUTE);
        expect(await outbox.runNext()).toBe('idle');
        expect(deliver).toHaveBeenCalledTimes(4);
        expect(new Set(deliver.mock.calls.map(([payload]) => payload.idempotencyKey)).size).toBe(1);
        f.advance(DAY);
        expect(await outbox.runNext()).toBe('idle');
        expect(f.inspect().entries).toEqual([]);
    });

    it('stops pending retries on dismissal and fails closed on corrupted durable state', async () => {
        const f = fixture(), deliver = vi.fn(() => false);
        f.publish(f.durableReport());
        expect(await f.outbox(deliver).runNext()).toBe('retry');
        f.publish();
        f.advance(MINUTE);
        expect(await f.outbox(deliver).runNext()).toBe('idle');
        expect(deliver).toHaveBeenCalledTimes(1);
        f.publish(f.durableReport());
        f.restore({ version: 1, nextAttemptAt: 0, entries: [{ status: 'leased', alertId: 'malformed' }] });
        await expect(f.outbox(deliver).runNext()).rejects.toThrow('Invalid moderation alert row');
        expect(deliver).toHaveBeenCalledTimes(1);
    });
});

it('ignores a stale attempt result after a replacement lease confirmed the same delivery', async () => {
    const f = fixture();
    f.publish(f.durableReport());
    let release;
    const first = vi.fn(() => new Promise(resolve => { release = resolve; }));
    const running = f.outbox(first).runNext();
    await vi.waitFor(() => expect(first).toHaveBeenCalledTimes(1));
    f.advance(MINUTE);
    const recovered = vi.fn(() => true);
    expect(await f.outbox(recovered).runNext()).toBe('accepted');
    expect(recovered.mock.calls[0]).toEqual(first.mock.calls[0]);
    release(false);
    expect(await running).toBe('superseded');
    expect(f.inspect().entries[0]).toMatchObject({ status: 'accepted', attempts: 2 });
});

it('keeps deduplication records at capacity instead of erasing accepted delivery identities', async () => {
    const f = fixture(), deliver = vi.fn(() => true);
    const previous = Array.from({ length: 100 }, (_, index) => ({
        reportId: 'mold' + index, alertId: index.toString(16).padStart(32, '0'),
        queuedAt: start - DAY + 1, attempts: 1, nextAttemptAt: 0, status: 'accepted'
    }));
    f.restore({ version: 1, nextAttemptAt: 0, entries: previous });
    f.publish(f.durableReport());
    expect(await f.outbox(deliver).runNext()).toBe('idle');
    expect(deliver).not.toHaveBeenCalled();
    expect(f.inspect().entries).toEqual(previous);
    f.advance(1);
    expect(await f.outbox(deliver).runNext()).toBe('accepted');
    expect(f.inspect().entries).toEqual([expect.objectContaining({ reportId: 'mroomfixture' })]);
});
