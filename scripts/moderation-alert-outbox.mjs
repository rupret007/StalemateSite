// Local prototype. The public Worker never imports this module. The injected
// adapter must deduplicate acceptance by the durable idempotency key.
import { REPORT_SAFETY_MARKER } from '../hangout-worker/src/lobby-core.mjs';

export const OUTBOX_KEY = 'staff-safety-alert-outbox-v1';
const REPORT_KEY = 'moderation-queue';
const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const MAX_ATTEMPTS = 4;
const MAX_ROWS = 100;
const REPORT_ID = /^m[a-z0-9]{1,80}$/i;
const CHANNEL = /^#[a-z0-9-]{2,30}$/;
const ALERT_ID = /^[a-f0-9]{32}$/;
const statuses = new Set(['leased', 'retry', 'accepted', 'unconfirmed']);
const timestamp = (value) => Number.isSafeInteger(value) && value >= 0;

function readState(raw, now) {
    if (raw === undefined) return { version: 1, nextAttemptAt: 0, entries: [] };
    if (raw?.version !== 1 || !timestamp(raw.nextAttemptAt) || !Array.isArray(raw.entries)
        || raw.entries.length > MAX_ROWS) throw Error('Invalid moderation alert outbox');
    const ids = new Set(), keys = new Set();
    const entries = raw.entries.filter(row => {
        if (!row || typeof row.reportId !== 'string' || !REPORT_ID.test(row.reportId)
            || typeof row.alertId !== 'string' || !ALERT_ID.test(row.alertId)
            || !timestamp(row.queuedAt) || row.queuedAt > now || !timestamp(row.nextAttemptAt)
            || !Number.isInteger(row.attempts) || row.attempts < 1 || row.attempts > MAX_ATTEMPTS
            || !statuses.has(row.status) || ids.has(row.reportId) || keys.has(row.alertId)) {
            throw Error('Invalid moderation alert row');
        }
        ids.add(row.reportId);
        keys.add(row.alertId);
        return now - row.queuedAt < DAY;
    }).map(({ reportId, alertId, queuedAt, nextAttemptAt, attempts, status }) =>
        ({ reportId, alertId, queuedAt, nextAttemptAt, attempts, status }));
    return { version: 1, nextAttemptAt: raw.nextAttemptAt, entries };
}

function eligibleReports(queue, now) {
    if (queue === undefined) return [];
    if (!Array.isArray(queue?.reports) || queue.reports.length > MAX_ROWS) throw Error('Invalid committed report queue');
    return queue.reports.filter(row => Array.isArray(row?.context) && row.context.includes(REPORT_SAFETY_MARKER)
        && typeof row.ch === 'string' && CHANNEL.test(row.ch) && typeof row.id === 'string' && REPORT_ID.test(row.id)
        && timestamp(row.at) && row.at <= now && now - row.at < DAY)
        .map(({ id, at }) => ({ id, at })).sort((a, b) => a.at - b.at);
}

// The caller supplies a transactional store containing the committed ordinary
// report queue and an adapter. No recipients or provider credentials live here.
export function createModerationAlertOutbox({ storage, deliver, now = Date.now }) {
    async function claim() {
        return storage.transaction(async txn => {
            const at = now();
            const raw = await txn.get(OUTBOX_KEY);
            const state = readState(raw, at);
            let dirty = state.entries.length !== (raw?.entries.length || 0);
            for (const row of state.entries) {
                // The final attempt may have died after acceptance and before
                // acknowledgement. Preserve the ambiguity rather than retrying forever.
                if (row.status === 'leased' && row.nextAttemptAt <= at && row.attempts >= MAX_ATTEMPTS) {
                    row.status = 'unconfirmed';
                    dirty = true;
                }
            }
            if (at >= state.nextAttemptAt) {
                const queue = eligibleReports(await txn.get(REPORT_KEY), at);
                const byReport = new Map(state.entries.map(row => [row.reportId, row]));
                for (const report of queue) {
                    let entry = byReport.get(report.id);
                    if (entry) {
                        if (entry.queuedAt !== report.at || !['leased', 'retry'].includes(entry.status)
                            || entry.nextAttemptAt > at || entry.attempts >= MAX_ATTEMPTS) continue;
                    } else {
                        if (state.entries.length >= MAX_ROWS) continue;
                        entry = { reportId: report.id, queuedAt: report.at,
                            alertId: crypto.randomUUID().replaceAll('-', ''), attempts: 0 };
                        state.entries.push(entry);
                    }
                    entry.status = 'leased';
                    entry.attempts += 1;
                    entry.nextAttemptAt = at + MINUTE;
                    state.nextAttemptAt = entry.nextAttemptAt;
                    await txn.put(OUTBOX_KEY, state);
                    return entry;
                }
            }
            if (dirty) await txn.put(OUTBOX_KEY, state);
            return null;
        });
    }

    async function settle(claimed, accepted) {
        return storage.transaction(async txn => {
            const at = now();
            const state = readState(await txn.get(OUTBOX_KEY), at);
            const row = state.entries.find(value => value.reportId === claimed.reportId);
            if (!row || row.alertId !== claimed.alertId || row.attempts !== claimed.attempts || row.status !== 'leased') {
                return 'superseded';
            }
            row.status = accepted ? 'accepted' : row.attempts >= MAX_ATTEMPTS ? 'unconfirmed' : 'retry';
            row.nextAttemptAt = row.status === 'retry' ? at + MINUTE * 2 ** (row.attempts - 1) : 0;
            await txn.put(OUTBOX_KEY, state);
            return row.status;
        });
    }

    async function runNext() {
        const row = await claim();
        if (!row) return 'idle';
        let accepted = false;
        try {
            accepted = await deliver({ kind: 'staff-safety-review', idempotencyKey: row.alertId }) === true;
        } catch { /* A transient or ambiguous delivery receives a bounded retry. */ }
        return settle(row, accepted);
    }

    return { runNext };
}
