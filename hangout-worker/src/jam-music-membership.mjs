import { hmacKeyOk } from './auth.mjs';
import { rehearsalConfigured } from './rehearsal.mjs';

const encoder = new TextEncoder();
export const JAM_MUSIC_PATH = '/internal/jam-music';
const reply = (status, value = {}) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });

// A room name can be reused, and the room instance is visible to members.
// Sign both under a dedicated purpose so the host sees only an opaque scope.
async function musicScope(key, room, instance) {
    const secret = await crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const signature = await crypto.subtle.sign('HMAC', secret, encoder.encode('hangout-jam-music-v1\n' + room + '\n' + instance));
    return Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, '0')).join('');
}

// Only the binding may call this route. Do not accept browser identity headers,
// saved room lists, a Game Night pass or a previously issued scope as proof.
export async function jamMusicMembership(lobby, request, socketIdentityInvalid) {
    const env = lobby.env;
    const enabled = () => env.HANGOUT_BETA_MODE === 'protected' && env.HANGOUT_OPEN_GUEST_DEMO === '1'
        && env.HANGOUT_OPEN === '1' && hmacKeyOk(env.HANGOUT_HMAC_KEY) && rehearsalConfigured(env)
        && !lobby.participationMode && !lobby.authorityUnavailable && lobby.evidenceStorage === 'ready';
    if (request.url !== 'https://lobby' + JAM_MUSIC_PATH || request.method !== 'POST'
        || request.headers.has('Origin') || request.headers.has('Upgrade') || !enabled()) return reply(404);
    if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers.get('Content-Type') || '')
        || Number(request.headers.get('Content-Length')) > 256) return reply(400);
    let body;
    try {
        const text = await request.text();
        if (text.length > 256) return reply(400);
        body = JSON.parse(text);
    } catch { return reply(400); }
    if (typeof body?.sid !== 'string' || !/^[a-z0-9-]{16,64}$/.test(body.sid)
        || typeof body.room !== 'string' || !/^#jam(?:-[a-z0-9-]{1,26})?$/.test(body.room)
        || Object.keys(body).length !== 2) return reply(400);
    const { sid, room } = body;
    const cameraDevice = request.headers.get('X-Jam-Camera-Device') ?? undefined;
    if (cameraDevice !== undefined && !/^[A-Za-z0-9_-]{22}$/.test(cameraDevice)) return reply(403);
    try {
        for (const socket of lobby.lobbySockets()) {
            const attached = socket.deserializeAttachment();
            if (!attached?.id || attached.betaSid !== sid) continue;
            const actor = attached.id;
            const currentRef = () => {
                const a = socket.deserializeAttachment();
                if (!enabled() || socket.readyState !== 1 || lobby.closedSockets.has(socket)
                    || lobby.pendingClosed.has(actor) || lobby.byId(actor) !== socket
                    || a?.id !== actor || a.betaSid !== sid || a.gameGuest || socketIdentityInvalid(a, env)
                    || lobby.authorityMode && !lobby.bindingLive(a)) return null;
                return lobby.engine.jamMusicRef({ actor, room, sid, cameraDevice });
            };
            const ref = currentRef();
            if (!ref) continue;
            // Never hold the whole lobby behind a cross-object registry lookup.
            // Recheck the actual socket and room after every asynchronous step.
            const scope = await musicScope(env.HANGOUT_HMAC_KEY, room, ref);
            if (currentRef() !== ref || !await lobby.sessionActive(attached) || currentRef() !== ref) return reply(403);
            return reply(200, { scope });
        }
        return reply(403);
    } catch { return reply(503); }
}
