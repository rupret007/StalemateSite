// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createDiscordModerationDelivery } from '../../hangout-worker/src/discord-moderation-delivery.mjs';
import { appendModerationAlerts, createModerationAlertQueue } from '../../hangout-worker/src/moderation-alert-queue.mjs';

const webhookUrl = 'https://discord.com/api/webhooks/123456789012345678/' + 'x'.repeat(60);
const staffQueueUrl = 'https://hangout.example.test/lobby-admin/login';
const event = { id: 'a'.repeat(32), kind: 'safety-report', site: 'rad-dad' };
const minute = 60_000;

function fixture() {
    let clock = 1_800_000_000_000;
    let state = new Map(), pending = Promise.resolve(), commitFailure = false;
    const storage = {
        transaction(callback) {
            const next = pending.then(async () => {
                const staged = structuredClone(state);
                const result = await callback({
                    get: key => staged.get(key),
                    put: (key, value) => staged.set(key, structuredClone(value))
                });
                if (commitFailure) { commitFailure = false; throw Error('fixture commit failure'); }
                state = staged;
                return result;
            });
            pending = next.catch(() => {});
            return next;
        }
    };
    return {
        queue: deliver => createModerationAlertQueue({ storage, deliver, now: () => clock }),
        enqueue: (value = event) => storage.transaction(tx => appendModerationAlerts(tx, [value], clock)),
        read: () => JSON.stringify([...state.values()]),
        corrupt: () => state.set('discord-staff-alerts:v1', { invalid: true }),
        advance: duration => { clock += duration; },
        failCommit: () => { commitFailure = true; }
    };
}

describe('Discord moderation delivery', () => {
    it('sends fixed labels and the staff URL, with no mentions or redirects', async () => {
        const fetchImpl = vi.fn().mockResolvedValue(new Response('{}'));
        const deliver = createDiscordModerationDelivery({ webhookUrl, staffQueueUrl, fetchImpl });
        expect(await deliver({ ...event, text: 'do not send @everyone', reporter: 'fixture' })).toEqual({ status: 'accepted' });
        expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(webhookUrl + '?wait=true', expect.objectContaining({
            method: 'POST', redirect: 'manual', signal: expect.any(AbortSignal)
        }));
        expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
            content: '**Rad Dad** · New safety report. [Open staff queue](<' + staffQueueUrl + '>)',
            allowed_mentions: { parse: [] }, flags: 4
        });
    });

    it('leaves missing or unsafe configuration disabled', () => {
        expect(createDiscordModerationDelivery()).toBeNull();
        for (const bad of [webhookUrl.replace('discord.com', 'discord.com.example.test'), webhookUrl + '?wait=true']) {
            expect(createDiscordModerationDelivery({ webhookUrl: bad, staffQueueUrl })).toBeNull();
        }
        expect(createDiscordModerationDelivery({ webhookUrl, staffQueueUrl: staffQueueUrl + '?invite=fixture' })).toBeNull();
    });

    it('separates explicit refusals, rate limits and ambiguous failures', async () => {
        const fetchImpl = vi.fn()
            .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '120.5' } }))
            .mockResolvedValueOnce(new Response(null, { status: 404 }))
            .mockResolvedValueOnce(new Response(null, { status: 503 }))
            .mockRejectedValueOnce(new DOMException('fixture timeout', 'TimeoutError'));
        const deliver = createDiscordModerationDelivery({ webhookUrl, staffQueueUrl, fetchImpl });
        expect(await deliver(event)).toEqual({ status: 'rate-limited', retryAfterMs: 120_500 });
        expect(await deliver(event)).toEqual({ status: 'rejected' });
        expect(await deliver(event)).toEqual({ status: 'unconfirmed' });
        expect(await deliver(event)).toEqual({ status: 'unconfirmed' });
    });
});

describe('durable Discord alert queue', () => {
    it('commits before sending and ignores duplicate events across restarts', async () => {
        const f = fixture(), deliver = vi.fn(async () => ({ status: 'accepted' }));
        f.failCommit();
        await expect(f.enqueue()).rejects.toThrow('fixture commit failure');
        expect(await f.queue(deliver).runNext()).toBe('idle');
        await f.enqueue({ ...event, text: 'fixture report text' });
        await f.enqueue(event);
        expect(await f.queue(deliver).runNext()).toBe('accepted');
        f.advance(minute);
        expect(await f.queue(deliver).runNext()).toBe('idle');
        expect(deliver).toHaveBeenCalledExactlyOnceWith({ kind: event.kind, site: event.site });
        expect(f.read()).not.toMatch(/fixture report text/);
    });

    it('preserves a rate-limited event across restarts and pauses all rows', async () => {
        const f = fixture(), deliver = vi.fn()
            .mockResolvedValueOnce({ status: 'rate-limited', retryAfterMs: 2 * minute })
            .mockResolvedValue({ status: 'accepted' });
        await f.enqueue();
        await f.enqueue({ id: 'b'.repeat(32), site: 'stalemate', kind: 'ban-issued' });
        expect(await f.queue(deliver).runNext()).toBe('pending');
        f.advance(2 * minute - 1);
        expect(await f.queue(deliver).runNext()).toBe('idle');
        f.advance(1);
        expect(await f.queue(deliver).runNext()).toBe('accepted');
        f.advance(minute);
        expect(await f.queue(deliver).runNext()).toBe('accepted');
        expect(deliver.mock.calls.map(([payload]) => payload.site)).toEqual(['rad-dad', 'rad-dad', 'stalemate']);
    });

    it('does not replay when Discord accepted the send and the local write failed', async () => {
        const f = fixture(), deliver = vi.fn(async () => {
            f.failCommit();
            return { status: 'accepted' };
        });
        await f.enqueue();
        await expect(f.queue(deliver).runNext()).rejects.toThrow('fixture commit failure');
        f.advance(minute - 1);
        expect(await f.queue(deliver).runNext()).toBe('idle');
        f.advance(1);
        const restarted = f.queue(deliver);
        expect(await restarted.runNext()).toBe('idle');
        expect(await restarted.health()).toMatchObject({ pending: 0, unconfirmed: 1 });
        expect(deliver).toHaveBeenCalledTimes(1);
    });

    it('removes expired event metadata durably without another report arriving', async () => {
        const f = fixture(), queue = f.queue(async () => ({ status: 'accepted' }));
        await f.enqueue();
        expect(await queue.runNext()).toBe('accepted');
        expect(f.read()).toContain(event.id);
        f.advance(24 * 60 * minute);
        expect(await queue.runNext()).toBe('idle');
        expect(f.read()).not.toContain(event.id);
    });

    it('isolates corrupt alert storage without overwriting delivery history', async () => {
        const f = fixture(), deliver = vi.fn();
        f.corrupt();
        await f.enqueue();
        expect(f.read()).toContain('invalid');
        await expect(f.queue(deliver).health()).rejects.toThrow('Invalid moderation alert queue');
        expect(deliver).not.toHaveBeenCalled();
    });
});
