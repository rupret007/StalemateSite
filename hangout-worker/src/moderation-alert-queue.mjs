// Small, metadata-only queue. Store an event in the same transaction as
// the report or ban, then let the lobby alarm perform external delivery.
const KEY = 'discord-staff-alerts:v1';
const minute = 60_000;
const retention = 24 * 60 * minute;
const maxRows = 100;
const maxAttempts = 4;
const leaseMs = minute;
const statuses = new Set(['pending', 'sending', 'accepted', 'rejected', 'unconfirmed']);
const time = value => Number.isSafeInteger(value) && value >= 0;
class InvalidAlertQueue extends Error {}

export function validModerationAlert(event) {
    return event != null && ['safety-report', 'ban-issued'].includes(event.kind)
        && ['', 'rad-dad', 'stalemate'].includes(event.site)
        && typeof event.id === 'string' && /^[a-f0-9]{32}$/.test(event.id);
}

async function read(tx, now, prune = false) {
    const raw = await tx.get(KEY);
    if (raw === undefined) return { rows: [], nextSendAt: 0, overflowAt: 0 };
    if (!Array.isArray(raw?.rows) || raw.rows.length > maxRows || !time(raw.nextSendAt) || !time(raw.overflowAt)
        || raw.rows.some(row => !validModerationAlert(row) || !time(row.at) || !time(row.due)
            || !statuses.has(row.status) || !Number.isInteger(row.attempts) || row.attempts < 0 || row.attempts > maxAttempts)
        || new Set(raw.rows.map(row => row.id)).size !== raw.rows.length) throw new InvalidAlertQueue('Invalid moderation alert queue');
    const queue = {
        rows: raw.rows.filter(row => now - row.at < retention),
        nextSendAt: raw.nextSendAt,
        overflowAt: raw.overflowAt && now - raw.overflowAt < retention ? raw.overflowAt : 0
    };
    if (prune && (queue.rows.length !== raw.rows.length || queue.overflowAt !== raw.overflowAt)) await tx.put(KEY, queue);
    return queue;
}

export async function appendModerationAlerts(tx, events, now = Date.now()) {
    if (!Array.isArray(events) || events.length > maxRows || !events.every(validModerationAlert)) throw Error('Invalid moderation alert events');
    let queue;
    try { queue = await read(tx, now); }
    catch (error) {
        // Losing notification state must not block evidence or erase the
        // only record of attempted sends. The next health check warns staff.
        if (error instanceof InvalidAlertQueue) return;
        throw error;
    }
    const present = new Set(queue.rows.map(row => row.id));
    let changed = false;
    for (const { id, site, kind } of events) {
        if (present.has(id)) continue;
        if (queue.rows.length === maxRows) {
            if (!queue.overflowAt || now - queue.overflowAt >= minute) {
                queue.overflowAt = now;
                changed = true;
            }
            break;
        }
        queue.rows.push({ id, site, kind, at: now, due: now, status: 'pending', attempts: 0 });
        present.add(id);
        changed = true;
    }
    if (changed) await tx.put(KEY, queue);
}

export function createModerationAlertQueue({ storage, deliver, now = Date.now }) {
    async function claim() {
        return storage.transaction(async tx => {
            const at = now(), queue = await read(tx, at, true);
            let expiredLease = false;
            for (const row of queue.rows) {
                if (row.status !== 'sending' || row.due > at) continue;
                // A restart or storage failure may have happened after Discord
                // accepted this attempt. Discord offers no safe replay key.
                row.status = 'unconfirmed';
                expiredLease = true;
            }
            const row = at >= queue.nextSendAt && queue.rows.find(item => item.status === 'pending' && item.due <= at);
            if (row) {
                row.status = 'sending';
                row.attempts++;
                row.due = at + leaseMs;
                queue.nextSendAt = row.due;
            }
            if (row || expiredLease) await tx.put(KEY, queue);
            return row || null;
        });
    }

    async function runNext() {
        const claimRow = await claim();
        if (!claimRow) return 'idle';
        const { kind, site } = claimRow;
        let result;
        try { result = await deliver({ kind, site }); }
        catch { result = { status: 'unconfirmed' }; }

        return storage.transaction(async tx => {
            const at = now(), queue = await read(tx, at);
            const row = queue.rows.find(item => item.id === claimRow.id);
            if (!row || row.status !== 'sending' || row.attempts !== claimRow.attempts) return 'unconfirmed';
            if (result?.status === 'rate-limited' && time(result.retryAfterMs)) {
                const delay = Math.max(result.retryAfterMs, minute * 2 ** (row.attempts - 1));
                // Discord can set a global rate limit. Pause subsequent rows too.
                queue.nextSendAt = Math.max(queue.nextSendAt, at + Math.min(delay, retention));
                row.due = queue.nextSendAt;
                row.status = row.attempts < maxAttempts && row.due - row.at < retention ? 'pending' : 'rejected';
            } else {
                row.status = ['accepted', 'rejected'].includes(result?.status) ? result.status : 'unconfirmed';
            }
            await tx.put(KEY, queue);
            return row.status;
        });
    }

    async function health() {
        return storage.transaction(async tx => {
            const queue = await read(tx, now());
            return {
                pending: queue.rows.filter(row => row.status === 'pending' || row.status === 'sending').length,
                unconfirmed: queue.rows.filter(row => row.status === 'unconfirmed').length,
                rejected: queue.rows.filter(row => row.status === 'rejected').length,
                overflow: Boolean(queue.overflowAt)
            };
        });
    }

    return { runNext, health };
}
