import { openDemoStaffConfigured, roleForEmail } from './auth.mjs';

const OUTBOX = 'moderation-alert-outbox:v1';
const DAY = 24 * 60 * 60_000;
const MAX_PENDING = 256;
const KINDS = {
    report: 'A new moderation report was filed.',
    'site-ban': 'A site ban was applied.',
    'room-ban': 'A room ban was applied.',
    backlog: 'More moderation actions are waiting for review.'
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EMAIL = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,63}$/;

const address = value => String(value || '').trim().toLowerCase();
const reports = value => Array.isArray(value?.reports) ? value.reports : [];
const bans = value => Array.isArray(value?.bans) ? value.bans : [];

function newReportCount(previous, current) {
    const seen = new Set(reports(previous).map(report => report?.id));
    return reports(current).filter(report => typeof report?.id === 'string' && !seen.has(report.id)).length;
}

function newBanCount(previous, current) {
    // Each supported room or site ban adds one device row and optional
    // account, nickname and address rows. Count the action once.
    const key = row => typeof row?.mask === 'string' && row.mask.startsWith('dev:')
        && Number.isFinite(row.at) ? JSON.stringify([row.mask, row.at]) : null;
    const seen = new Map();
    for (const row of bans(previous)) {
        const id = key(row);
        if (id) seen.set(id, (seen.get(id) || 0) + 1);
    }
    let added = 0;
    for (const row of bans(current)) {
        const id = key(row);
        if (!id) continue;
        if (seen.get(id) > 0) seen.set(id, seen.get(id) - 1);
        else added += 1;
    }
    return added;
}

function newEvents(kind, previous, current) {
    if (kind === 'report') return newReportCount(previous, current);
    // A missing record can be a legacy room moving to indexed storage.
    if (!previous || (kind === 'room-ban' && previous.keepRef !== current.keepRef)) return 0;
    return newBanCount(previous, current);
}

function messageConfig(env) {
    if (env.HANGOUT_MODERATION_ALERTS !== '1' || env.HANGOUT_BETA_MODE !== 'protected'
        || env.HANGOUT_OPEN_GUEST_DEMO !== '1' || env.HANGOUT_SESSION_AUTHORITY
        || !openDemoStaffConfigured(env) || typeof env.MODERATION_ALERT_EMAIL?.send !== 'function') return null;

    const from = address(env.HANGOUT_MODERATION_ALERT_FROM);
    const owner = address(env.HANGOUT_OWNER_EMAIL);
    const band = address(env.HANGOUT_MODERATION_ALERT_BAND_EMAIL);
    if (![from, owner, band].every(value => value.length <= 254 && EMAIL.test(value))
        || owner === band || roleForEmail(owner, env) !== 'owner'
        || !['band', 'moderator'].includes(roleForEmail(band, env))) return null;
    try {
        const origin = new URL(env.HANGOUT_MODERATION_ALERT_ORIGIN);
        if (origin.protocol !== 'https:' || origin.origin !== env.HANGOUT_MODERATION_ALERT_ORIGIN) return null;
        return { from, recipients: [owner, band], url: new URL('/lobby-admin/login', origin).href };
    } catch { return null; }
}

export const moderationAlertsConfigured = env => Boolean(messageConfig(env));

function pending(value, time) {
    if (!Array.isArray(value)) return [];
    return value.filter(row => UUID.test(row?.id) && Object.hasOwn(KINDS, row.kind)
        && Number.isFinite(row.at) && row.at <= time && time - row.at < DAY
        && Array.isArray(row.retry) && row.retry.length === 2
        && row.retry.every(next => next === null || Number.isFinite(next))
        && Array.isArray(row.failures) && row.failures.length === 2
        && row.failures.every(attempts => Number.isInteger(attempts) && attempts >= 0 && attempts <= 6)
        && row.retry.some(next => next !== null));
}

export function createModerationAlerts(storage, env, now = Date.now) {
    const config = messageConfig(env);
    if (!config) return null;

    async function record(transaction, kind, previous, current) {
        const added = newEvents(kind, previous, current);
        if (!added) return;
        const time = now();
        const rows = pending(await transaction.get(OUTBOX), time);
        const remaining = Math.max(0, MAX_PENDING - 1 - rows.length);
        const append = event => rows.push({ id: crypto.randomUUID(), kind: event, at: time, retry: [time, time], failures: [0, 0] });
        for (let index = 0; index < Math.min(added, remaining); index += 1) append(kind);
        if (added > remaining && !rows.some(row => row.kind === 'backlog')) append('backlog');
        await transaction.put(OUTBOX, rows);
    }

    const privateReports = {
        get: key => storage.get(key),
        put: (key, value) => storage.transaction(async tx => {
            await record(tx, 'report', await tx.get(key), value);
            await tx.put(key, value);
        })
    };

    // Called by the existing serial Durable Object alarm, outside the lobby
    // operation gate. Store per-recipient outcomes so one failure does not
    // resend the other copy. A provider receipt can still be lost on a crash.
    async function deliver() {
        const time = now();
        const raw = await storage.get(OUTBOX);
        const rows = pending(raw, time);
        if (Array.isArray(raw) && raw.length !== rows.length) {
            await storage.transaction(async tx => tx.put(OUTBOX, pending(await tx.get(OUTBOX), now())));
        }
        const due = rows.flatMap(row => row.retry.flatMap((next, index) =>
            next !== null && next <= time ? [{ row, index, next }] : []))
            .sort((first, second) => first.next - second.next);
        for (const { row, index } of due.slice(0, 4)) {
            let sent = false, timer;
            try {
                const request = env.MODERATION_ALERT_EMAIL.send({
                    from: config.from, to: config.recipients[index], subject: 'Hang Out moderation',
                    text: `${KINDS[row.kind]}\n\nReview in the signed-in moderation panel\n${config.url}\n\nNotification ${row.id}`
                });
                sent = await Promise.race([
                    Promise.resolve(request).then(() => true, () => false),
                    new Promise(resolve => { timer = setTimeout(() => resolve(null), 10_000); })
                ]);
            } catch { /* A transient refusal can be retried without exposing provider details. */ }
            finally { clearTimeout(timer); }
            await storage.transaction(async tx => {
                const time = now();
                const current = pending(await tx.get(OUTBOX), time);
                const target = current.find(entry => entry.id === row.id);
                if (!target) return;
                if (sent) target.retry[index] = null;
                else {
                    target.failures[index] = Math.min(6, target.failures[index] + 1);
                    target.retry[index] = time + 60_000 * 2 ** (target.failures[index] - 1);
                }
                await tx.put(OUTBOX, current.filter(entry => entry.retry.some(next => next !== null)));
            });
            // The provider API has no cancellation signal. Leave the remaining
            // messages for the next alarm after one attempt exceeds the deadline.
            if (sent === null) break;
        }
    }

    return { record, privateReports, deliver };
}