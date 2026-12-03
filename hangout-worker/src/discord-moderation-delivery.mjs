// Discord incoming webhooks do not accept an idempotency key. Retry only
// a confirmed rate limit, and treat potentially accepted sends as unknown.
const webhookPath = /^\/api\/webhooks\/[0-9]{17,20}\/[A-Za-z0-9_-]{30,180}$/;
const siteLabel = new Map([
    ['rad-dad', 'Rad Dad'], ['stalemate', 'Stalemate'], ['', 'Hang Out']
]);
const eventLabel = new Map([
    ['safety-report', 'New safety report'], ['ban-issued', 'Ban issued']
]);
const timeoutMs = 5000;

function webhookEndpoint(value) {
    if (typeof value !== 'string' || value.length > 300) return null;
    try {
        const url = new URL(value);
        if (url.origin !== 'https://discord.com' || !webhookPath.test(url.pathname)
            || url.username || url.password || url.search || url.hash) return null;
        url.searchParams.set('wait', 'true');
        return url.href;
    } catch { return null; }
}

function staffQueueLink(value) {
    if (typeof value !== 'string' || value.length > 300) return null;
    try {
        const url = new URL(value);
        if (url.protocol === 'https:' && url.pathname === '/lobby-admin/login'
            && !url.username && !url.password && !url.search && !url.hash) return url.href;
    } catch { /* Missing or malformed administrator configuration. */ }
    return null;
}

function retryDelayMs(headers) {
    const value = headers.get('Retry-After');
    const seconds = value && /^[0-9]+(?:\.[0-9]+)?$/.test(value) ? Number(value) : NaN;
    return Number.isFinite(seconds) ? Math.max(60_000, Math.ceil(seconds * 1000)) : 60_000;
}

export function discordModerationAlertsConfigured(env) {
    return Boolean(webhookEndpoint(env.HANGOUT_DISCORD_WEBHOOK_URL) && staffQueueLink(env.HANGOUT_STAFF_QUEUE_URL));
}

export function createDiscordModerationDelivery({ webhookUrl, staffQueueUrl, fetchImpl = fetch } = {}) {
    const endpoint = webhookEndpoint(webhookUrl);
    const staffLink = staffQueueLink(staffQueueUrl);
    if (!endpoint || !staffLink) return null;

    return async function deliver({ kind, site }) {
        const name = siteLabel.get(site), event = eventLabel.get(kind);
        if (!name || !event) return { status: 'rejected' };
        try {
            const response = await fetchImpl(endpoint, {
                method: 'POST',
                // Workers requires manual redirects to refuse forwarding secrets.
                redirect: 'manual',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    content: `**${name}** · ${event}. [Open staff queue](<${staffLink}>)`,
                    allowed_mentions: { parse: [] },
                    flags: 4 // Suppress link embeds without suppressing notifications.
                }),
                signal: AbortSignal.timeout(timeoutMs)
            });
            // wait=true yields 200 only once Discord has stored the message.
            // The message body contains identifiers we do not need to retain.
            response.body?.cancel().catch(() => {});
            if (response.status === 200) return { status: 'accepted' };
            if (response.status === 429) return { status: 'rate-limited', retryAfterMs: retryDelayMs(response.headers) };
            if (response.status >= 400 && response.status < 500 && response.status !== 408) return { status: 'rejected' };
        } catch { /* Do not store or log transport errors containing the secret URL. */ }
        return { status: 'unconfirmed' };
    };
}
