// Private audio uses an outbound, signed WebJam host, never the public room model.
// Only a short-lived browser capability crosses the bridge. No server address,
// email, media, room ID or guest credentials go to the coordinator.
export const REHEARSAL = '/lobby-admin/rehearsal';
export const HOST = '/_rehearsal/host';
const BROKER = 'rehearsal-v1';
const PUBLIC_KEY = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const utf8 = new TextEncoder();
const decode = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const response = (status, result = {}) => Response.json(result, { status, headers: {
    'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff'
} });

export function rehearsalConfigured(env) {
    return env.HANGOUT_OPEN !== '0' && !!env.BETA_SESSIONS && !env.HANGOUT_PARTICIPATION_AUTHORITY
        && !!env.HANGOUT_OWNER_EMAIL && PUBLIC_KEY.test(env.HANGOUT_REHEARSAL_PUBLIC_KEY || '');
}
function broker(env) {
    return env.BETA_SESSIONS.get(env.BETA_SESSIONS.idFromName(BROKER));
}
export async function hostRequest(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket'
        || url.search || url.protocol !== 'https:' || request.headers.has('Origin')) return response(403);
    const match = /^Rehearsal (\d{13})\.([A-Za-z0-9_-]{86})$/.exec(request.headers.get('Authorization') || '');
    if (!match || Math.abs(Date.now() - Number(match[1])) > 30000) return response(403);
    try {
        const key = await crypto.subtle.importKey('raw', decode(env.HANGOUT_REHEARSAL_PUBLIC_KEY), 'Ed25519', false, ['verify']);
        const message = utf8.encode('webjam-host-v1\n' + url.origin + '\n' + match[1]);
        if (!await crypto.subtle.verify('Ed25519', key, decode(match[2]), message)) return response(403);
    } catch { return response(403); }
    return broker(env).fetch('https://bridge/host', { headers: { Upgrade: 'websocket', 'X-Bridge-Time': match[1] } });
}
export function privateJoin(env) {
    return broker(env).fetch('https://bridge/join', { method: 'POST' });
}
export function brokerObject(state, env) {
    return !!env.BETA_SESSIONS && !!state.id && state.id.toString() === env.BETA_SESSIONS.idFromName(BROKER).toString();
}
export function currentFragment(value, now = Date.now()) {
    // One fixed WebJam generation. The host cannot choose a URL or redirect target.
    if (typeof value !== 'string' || value.length > 150) return false;
    const found = /^#k=([A-Za-z0-9_-]{43})&s=([a-f0-9]{64})&g=1&e=([1-9]\d{9})$/.exec(value);
    return !!found && PUBLIC_KEY.test(found[1]) && !/^A+$/.test(found[1]) && !/^0+$/.test(found[2])
        && Number(found[3]) * 1000 > now && Number(found[3]) * 1000 <= now + 630000;
}

// A dedicated object ID isolates this socket from the session registry. Only
// the signed timestamp survives eviction. Hibernation preserves idle hosts.
export class RehearsalBroker {
    constructor(state) { this.state = state; this.waiting = new Map(); }
    async fetch(request) {
        if (request.url === 'https://bridge/host' && request.headers.get('Upgrade') === 'websocket') {
            const stamp = Number(request.headers.get('X-Bridge-Time'));
            if (!Number.isSafeInteger(stamp) || Math.abs(Date.now() - stamp) > 30000) return response(403);
            return this.state.blockConcurrencyWhile(async () => {
                if (stamp <= (await this.state.storage.get('lastHost') || 0)) return response(403);
                await this.state.storage.put('lastHost', stamp);
                for (const old of this.state.getWebSockets('host')) {
                    this.disconnect(old);
                    old.close(1000, 'Reconnected');
                }
                const [client, server] = Object.values(new WebSocketPair());
                this.state.acceptWebSocket(server, ['host']);
                return new Response(null, { status: 101, webSocket: client });
            });
        }
        if (request.url !== 'https://bridge/join' || request.method !== 'POST') return response(404);
        const host = this.state.getWebSockets('host').find(socket => socket.readyState === 1);
        if (!host) return response(503);
        if (this.waiting.size >= 3) return response(429);
        const id = crypto.randomUUID().replaceAll('-', '');
        return new Promise(resolve => {
            const finish = result => {
                clearTimeout(timer);
                this.waiting.delete(id);
                resolve(result);
            };
            const timer = setTimeout(() => {
                finish(response(504));
                try { host.send(JSON.stringify({ type: 'cancel', id })); } catch { /* already offline */ }
            }, 30000);
            this.waiting.set(id, { host, finish });
            try { host.send(JSON.stringify({ type: 'join', id })); }
            catch { finish(response(503)); }
        });
    }
    receive(socket, message) {
        if (typeof message !== 'string' || message.length > 400) return;
        let item;
        try { item = JSON.parse(message); } catch { return; }
        const pending = this.waiting.get(item?.id);
        if (!pending || pending.host !== socket) return;
        pending.finish(currentFragment(item.invite) ? response(200, { invite: item.invite })
            : response(item.error === 'busy' ? 429 : 503));
    }
    disconnect(socket) {
        for (const pending of this.waiting.values()) if (pending.host === socket) pending.finish(response(503));
    }
}
