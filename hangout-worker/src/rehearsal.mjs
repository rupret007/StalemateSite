export const REHEARSAL = '/jam-music';
export const HOST = '/_rehearsal/host';
const BROKER = 'rehearsal-v1';
const ALLOCATION_MS = 30000;
const MEMBERSHIP_MS = 5000;
const PUBLIC_KEY = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const utf8 = new TextEncoder();
const decode = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const response = (status, result = {}) => Response.json(result, { status, headers: {
    'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff'
} });

export function rehearsalConfigured(env) {
    return env.HANGOUT_OPEN !== '0' && !!env.BETA_SESSIONS && !env.HANGOUT_PARTICIPATION_AUTHORITY
        && !!env.LOBBY && !!env.HANGOUT_HMAC_KEY && PUBLIC_KEY.test(env.HANGOUT_REHEARSAL_PUBLIC_KEY || '');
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
export function roomJoin(env, sid, room) {
    return broker(env).fetch('https://bridge/join', { method: 'POST', body: JSON.stringify({ sid, room }) });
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
    constructor(state, env) {
        this.state = state;
        this.env = env;
        this.seats = new Map();
        this.recent = new Map();
    }
    activeHost() {
        return this.state.getWebSockets('host').find(socket => socket.readyState === 1);
    }
    async membership({ sid, room }) {
        try {
            const lobby = this.env.LOBBY;
            const deadline = Date.now() + MEMBERSHIP_MS;
            const res = await lobby.get(lobby.idFromName('stalemate')).fetch('https://lobby/internal/jam-music', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sid, room }),
                signal: AbortSignal.timeout(MEMBERSHIP_MS)
            });
            if (!res.ok) return null;
            const { scope } = await res.json();
            // A delayed response can arrive before its abort timer runs.
            return Date.now() < deadline && typeof scope === 'string' && /^[a-f0-9]{64}$/.test(scope) ? scope : null;
        } catch { return null; }
    }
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
        const { sid, room } = await request.json().catch(() => null) || {};
        if (typeof sid !== 'string' || !/^[a-z0-9-]{16,64}$/.test(sid)
            || typeof room !== 'string' || !/^#[a-z0-9-]{2,30}$/.test(room)) return response(403);
        const scope = await this.membership({ sid, room });
        if (!scope) return response(403);
        const host = this.activeHost();
        if (!host) return response(503);
        const now = Date.now();
        for (const [key, at] of this.recent) if (at <= now - 6000) this.recent.delete(key);
        if (this.recent.has(sid) || this.recent.size >= 16) return response(429);
        // One live music seat per guest. A deliberate restart releases a lost tab.
        for (const seat of this.seats.values()) if (seat.sid === sid) this.stop(seat, 409);
        if (this.seats.size >= 8) return response(429);
        this.recent.set(sid, now);
        const id = crypto.randomUUID().replaceAll('-', '');
        return new Promise(resolve => {
            const seat = { host, id, sid, room, scope, resolve, deadline: now + ALLOCATION_MS };
            seat.timer = setTimeout(() => this.stop(seat, 504), ALLOCATION_MS);
            this.seats.set(id, seat);
            try { host.send(JSON.stringify({ type: 'join', id, room: scope })); }
            catch { this.stop(seat, 503); }
        });
    }
    stop(seat, status, cancel = true) {
        if (this.seats.get(seat.id) !== seat) return;
        this.seats.delete(seat.id);
        clearTimeout(seat.timer);
        seat.resolve?.(response(status));
        if (cancel) {
            try { seat.host.send(JSON.stringify({ type: 'cancel', id: seat.id })); } catch { /* transport closed */ }
        }
    }
    // The host also expires seats locally if this object is evicted or loses
    // its control socket. No stored room directory or persistent music grants.
    async renew(seat) {
        const current = await this.membership(seat);
        if (this.seats.get(seat.id) !== seat) return;
        if (current !== seat.scope) return this.stop(seat, 403);
        if (this.activeHost() !== seat.host) return this.stop(seat, 503);
        try { seat.host.send(JSON.stringify({ type: 'renew', id: seat.id })); }
        catch { return this.stop(seat, 503); }
        seat.timer = setTimeout(() => this.renew(seat), 20000);
    }
    async receive(socket, message) {
        if (typeof message !== 'string' || message.length > 400) return;
        let item;
        try { item = JSON.parse(message); } catch { return; }
        const seat = this.seats.get(item?.id);
        if (!seat || seat.host !== socket) return;
        if (item.type === 'ended') return this.stop(seat, 503, false);
        if (!seat.resolve) return;
        if (item.error) return this.stop(seat, item.error === 'busy' ? 429 : 503);
        if (seat.checking) return;
        if (!currentFragment(item.invite)) return this.stop(seat, 503);
        seat.checking = true;
        const current = await this.membership(seat);
        // An async membership check can outlive a replacement, a disconnect,
        // the allocation timeout or the invitation itself. Check at disclosure.
        if (this.seats.get(seat.id) !== seat) return;
        if (current !== seat.scope) return this.stop(seat, 403);
        const now = Date.now();
        if (now >= seat.deadline) return this.stop(seat, 504);
        if (this.activeHost() !== socket || !currentFragment(item.invite, now)) return this.stop(seat, 503);
        clearTimeout(seat.timer);
        seat.resolve(response(200, { invite: item.invite }));
        seat.resolve = null;
        seat.timer = setTimeout(() => this.renew(seat), 20000);
    }
    disconnect(socket) {
        for (const seat of this.seats.values()) if (seat.host === socket) this.stop(seat, 503, false);
    }
}
