// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { betaFetch } from '../src/beta-entry.mjs';
import { betaSession, BETA_TTL } from '../src/beta-auth.mjs';
import { BetaSessions, BETA_SESSION_LIMIT, BETA_SESSION_ROOM_LIMIT, BETA_RETRY_BATCH, BETA_MINT_PER_IP_HOUR } from '../src/beta-sessions.mjs';
import { registryRequest } from '../src/beta-session-client.mjs';
import { HangoutRoom } from '../src/index.mjs';
import { HangoutLobby } from '../src/lobby-do.mjs';
import { createLobby } from '../src/lobby-core.mjs';
import { initializeLobbySessionAuthority } from '../src/lobby-session-authority.mjs';
import { createBucket, limitsFrom } from '../src/core.mjs';

const ORIGIN = 'https://beta.example';
const INVITE = 'beta-lifecycle-private-invite-'.repeat(2);
const PREVIEW = 'beta-lifecycle-compatibility-'.repeat(2);
const ROOM = 'a'.repeat(64), OTHER_ROOM = 'b'.repeat(64);
const FRAME = JSON.stringify({ iv: 'A'.repeat(16), c: 'ciphertext_only' });
class Socket {
    readyState = 1; frames = [];
    close(code, reason) { this.closed = { code, reason }; this.readyState = 3; }
    send(raw) { if (this.readyState !== 1) throw Error('closed'); this.frames.push(JSON.parse(raw)); }
    serializeAttachment(value) { this.attachment = structuredClone(value); }
    deserializeAttachment() { return structuredClone(this.attachment); }
}
function state() {
    const values = new Map(), sockets = new Map(), background = [];
    let queue = Promise.resolve(), alarm;
    const storage = {
        get: async (key) => structuredClone(values.get(key)), put: async (key, value) => values.set(key, structuredClone(value)),
        delete: async (keys) => { for (const key of Array.isArray(keys) ? keys : [keys]) values.delete(key); },
        list: async ({ prefix = '', limit = Infinity, reverse = false, end, startAfter } = {}) => new Map([...values]
            .filter(([key]) => key.startsWith(prefix) && (!end || key < end) && (!startAfter || key > startAfter))
            .sort(([a], [b]) => reverse ? b.localeCompare(a) : a.localeCompare(b))
            .slice(0, limit).map(([key, value]) => [key, structuredClone(value)])),
        getAlarm: async () => alarm, setAlarm: async (value) => { alarm = value; }, deleteAlarm: async () => { alarm = undefined; }
    };
    storage.transaction = async (fn) => fn(storage);
    return { values, sockets, background, storage,
        blockConcurrencyWhile(fn) { const result = queue.then(fn); queue = result.catch(() => {}); return result; },
        getWebSockets: (tag) => [...sockets].filter(([ws, tags]) => ws.readyState !== 3 && (!tag || tags.includes(tag))).map(([ws]) => ws),
        getTags: (ws) => sockets.get(ws) || [], acceptWebSocket: (ws, tags) => sockets.set(ws, tags),
        waitUntil: (promise) => background.push(promise)
    };
}
function runtime() {
    vi.stubGlobal('WebSocketPair', class { constructor() { this[0] = new Socket(); this[1] = new Socket(); } });
    const NativeResponse = globalThis.Response;
    vi.stubGlobal('Response', class extends NativeResponse {
        constructor(body, init) { super(body, init?.status === 101 ? { status: 200 } : init); if (init?.status === 101) Object.defineProperty(this, 'status', { value: 101 }); this.webSocket = init?.webSocket; }
    });
}
function harness() {
    const registryState = state(), lobbyState = state(), roomStates = new Map(), rooms = new Map();
    const env = {
        HANGOUT_BETA_MODE: 'protected', HANGOUT_BETA_INVITE_VERSION: '1', HANGOUT_BETA_INVITE_KEY: INVITE,
        HANGOUT_HMAC_KEY: 'beta-lifecycle-signing-key-'.repeat(2), HANGOUT_PREVIEW_KEY: PREVIEW,
        ASSETS: { fetch: async () => new Response('<head></head><body>private product</body>', { headers: { 'Content-Type': 'text/html' } }) },
        QUOTA: { idFromName: (n) => n, get: () => ({ fetch: async () => new Response('ok') }) }
    };
    let lobby;
    const room = (id) => {
        if (!rooms.has(id)) { roomStates.set(id, state()); rooms.set(id, new HangoutRoom(roomStates.get(id), env)); }
        return rooms.get(id);
    };
    env.LOBBY = { idFromName: (n) => n, get: () => ({ fetch: (r) => { lobby ||= new HangoutLobby(lobbyState, env); return lobby.fetch(r); } }) };
    env.ROOMS = { idFromName: (n) => n, get: (id) => ({ fetch: (r) => room(id).fetch(r) }) };
    const registry = new BetaSessions(registryState, env);
    env.BETA_SESSIONS = { idFromName: (n) => n, get: () => registry };
    return { env, registry, registryState, roomStates, rooms, lobbyState, room,
        lobby: () => { lobby ||= new HangoutLobby(lobbyState, env); return lobby; },
        async wakeLobby() { lobby = new HangoutLobby(lobbyState, env); await lobby.ready; return lobby; },
        async wake(id) { const next = new HangoutRoom(roomStates.get(id), env); rooms.set(id, next); await next.ready; return next; }
    };
}
function request(path, { cookie, body, upgrade = false, confirmAge = true, method = body === undefined ? 'GET' : 'POST', headers = {} } = {}) {
    let url = ORIGIN + path;
    const hdrs = { Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(upgrade ? { Upgrade: 'websocket' } : {}), ...headers };
    if (upgrade && path.startsWith('/room?')) {
        const parsed = new URL(url);
        const preview = parsed.searchParams.get('preview');
        if (preview) {
            parsed.searchParams.delete('preview');
            url = parsed.toString();
            hdrs['Sec-WebSocket-Protocol'] = confirmAge ? `${preview}, hangout-age13` : preview;
        }
    }
    return new Request(url, { method, headers: hdrs, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
}
async function guest(h) {
    const response = await betaFetch(request('/beta/unlock', { body: { key: INVITE } }), h.env);
    expect(response.status).toBe(200);
    const cookie = response.headers.get('Set-Cookie').split(';')[0];
    return { cookie, ...(await betaSession(request('/beta/state', { cookie }), h.env)) };
}
async function join(h, who, id = ROOM, headers = {}) {
    const response = await betaFetch(request(`/room?room=${id}&preview=${PREVIEW}`, { cookie: who.cookie, upgrade: true, headers }), h.env);
    expect(response.status).toBe(101);
    const ws = h.roomStates.get(id).getWebSockets().at(-1);
    return ws;
}
const logout = (h, who) => betaFetch(request('/beta/logout', { cookie: who.cookie, body: {} }), h.env);
const record = (who, rooms = []) => ({ v: 1, sid: who.access.sid, version: '1', createdAt: Date.now(), exp: who.access.exp, revoked: false, pending: false, attempt: 0, retryAt: 0, rooms });

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-19T03:00:00Z')); runtime(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('open demo public report review', () => {
    it.each([false, true, 'discord', 'discord-authority'])('restores guest reports, restricts staff access, and handles configured alerts (enabled: %s)', async alerts => {
        const h = harness();
        const collocated = alerts === 'discord-authority';
        const discordAlerts = alerts === 'discord' || collocated;
        const emailAlerts = alerts === true;
        const send = vi.fn(async () => ({ messageId: 'synthetic receipt' }));
        const webhookUrl = new URL(['api', 'webhooks', '123456789012345678', 'x'.repeat(60)].join('/'), 'https://discord.com').href;
        const staffQueueUrl = ORIGIN + '/lobby-admin/login';
        const postDiscord = vi.fn()
            .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '120' } }))
            .mockResolvedValueOnce(new Response('{}'))
            .mockResolvedValueOnce(new Response('{}'))
            .mockResolvedValueOnce(new Response(null, { status: 503 }));
        if (discordAlerts) vi.stubGlobal('fetch', postDiscord);
        const ownerEmail = 'owner@example.test', bandEmail = 'band@example.test';
        const team = 'operator-fixture.cloudflareaccess.com';
        const aud = 'a'.repeat(64);
        const email = 'moderator@example.test';
        Object.assign(h.env, {
            HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_OPEN_DEMO_STAFF: '1', HANGOUT_BETA_INVITE_KEY: undefined,
            HANGOUT_ACCESS_TEAM: team, HANGOUT_ACCESS_AUD: aud, HANGOUT_MODERATOR_EMAILS: email,
            HANGOUT_MODERATION_ALERTS: emailAlerts ? '1' : '0', MODERATION_ALERT_EMAIL: { send },
            HANGOUT_DISCORD_MODERATION_ALERTS: discordAlerts ? '1' : '0',
            HANGOUT_DISCORD_WEBHOOK_URL: webhookUrl, HANGOUT_STAFF_QUEUE_URL: staffQueueUrl,
            HANGOUT_OWNER_EMAIL: ownerEmail, HANGOUT_BAND_EMAILS: bandEmail,
            HANGOUT_MODERATION_ALERT_BAND_EMAIL: bandEmail, HANGOUT_MODERATION_ALERT_FROM: 'sender@example.test',
            HANGOUT_MODERATION_ALERT_ORIGIN: ORIGIN
        });
        if (collocated) {
            h.env.HANGOUT_SESSION_AUTHORITY = 'lobby-v1';
            const empty = createLobby();
            await initializeLobbySessionAuthority({ storage: h.lobbyState.storage, env: h.env, state: {
                net: empty.snapshot(), rooms: empty.roomSnapshot(), abuse: empty.abuseSnapshot(), sessions: empty.sessionSnapshot(),
                moderationQueue: { reports: [], held: [] }, aiReviews: [], modlog: []
            } });
        }
        const { privateKey, publicKey } = await crypto.subtle.generateKey({
            name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'
        }, true, ['sign', 'verify']);
        const jwk = { ...await crypto.subtle.exportKey('jwk', publicKey), kid: 'operator-fixture' };
        const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
        async function accessHeaders(staffEmail) {
            const claims = { iss: `https://${team}`, aud: [aud], email: staffEmail, exp: Date.now() / 1000 + 600 };
            const input = `${b64({ alg: 'RS256', kid: jwk.kid })}.${b64(claims)}`;
            const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(input));
            return { 'Cf-Access-Jwt-Assertion': `${input}.${Buffer.from(signature).toString('base64url')}` };
        }
        const headers = await accessHeaders(email);
        const deps = { fetchJwks: async () => ({ keys: [jwk] }) };
        const cookies = response => response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
        const message = (socket, frame) => h.lobby().webSocketMessage(socket, JSON.stringify(frame));
        async function settleLobby() {
            while (h.lobbyState.background.length) await Promise.all(h.lobbyState.background.splice(0));
        }
        async function connect(endpoint, cookie, nick, requestHeaders = {}) {
            const upgraded = await betaFetch(request(`${endpoint}?preview=${PREVIEW}`, { cookie, headers: requestHeaders, upgrade: true }), h.env, deps);
            expect(upgraded.status).toBe(101);
            const socket = h.lobbyState.getWebSockets().at(-1);
            await message(socket, { t: 'hello', nick, age13: true });
            expect(socket.frames.some(frame => frame.t === 'welcome' && frame.nick === nick)).toBe(true);
            return socket;
        }
        async function visitor(nick) {
            const response = await betaFetch(request('/beta/demo/enter', { body: {} }), h.env, deps);
            expect(response.status).toBe(200);
            return connect('/lobby', cookies(response), nick);
        }

        const author = await visitor('ReportAuthor'), witness = await visitor('ReportWitness');
        if (discordAlerts) {
            await message(author, { t: 'entry-source', source: 'stalemate' });
            await message(witness, { t: 'entry-source', source: 'rad-dad' });
        }
        const reportedText = 'Public demo moderation fixture';
        await message(author, { t: 'say', ch: '#stalemate', text: reportedText });
        const line = witness.frames.find(frame => frame.t === 'line' && frame.text === reportedText);
        expect(line).toBeTruthy();
        await message(witness, { t: 'report', id: line.id, text: line.text,
            ...(discordAlerts ? { reason: 'threat', note: 'Synthetic report description' } : {}) });
        expect(witness.frames).toContainEqual({ t: 'report-status', id: line.id, submitted: true });
        const room = '#bobross-report-review';
        for (const guest of [author, witness]) await message(guest, { t: 'cmd', name: 'join', ch: '#stalemate', args: [room] });
        const roomInstance = witness.frames.find(frame => frame.t === 'join' && frame.ch.name === room)?.ch.keepRef;
        const peer = author.frames.find(frame => frame.t === 'welcome')?.id;
        const personReportId = `m0person${'b'.repeat(32)}`;
        await message(author, { t: 'cam', ch: room, on: true, adult18: true });
        expect(h.lobby().engine._debug.conns.get(peer).cams.has(room)).toBe(true);
        await message(witness, { t: 'report', id: personReportId, ch: room, peer, roomInstance, reason: 'media', note: '' });
        expect(witness.frames).toContainEqual({ t: 'report-status', id: personReportId, submitted: true });
        await message(witness, { t: 'admin-refresh' });
        expect(witness.frames.some(frame => frame.t === 'admin')).toBe(false);

        expect(send).not.toHaveBeenCalled();
        expect(postDiscord).not.toHaveBeenCalled();
        const alertState = () => h.lobby().engine.adminState().staffAlerts;
        if (discordAlerts) expect(alertState()).toMatchObject({ state: 'ready', pending: 1 });
        await h.wakeLobby();
        await h.lobby().alarm();
        if (discordAlerts) {
            expect(postDiscord).toHaveBeenCalledTimes(1);
            expect(alertState()).toMatchObject({ state: 'ready', pending: 1 });
            await h.wakeLobby();
            vi.setSystemTime(Date.now() + 119_999);
            await h.lobby().alarm();
            expect(postDiscord).toHaveBeenCalledTimes(1);
            vi.setSystemTime(Date.now() + 1);
            await h.lobby().alarm();
            expect(postDiscord).toHaveBeenCalledTimes(2);
            expect(alertState()).toMatchObject({ state: 'ready', pending: 0 });
        }
        if (emailAlerts) {
            expect(send.mock.calls.map(([email]) => email.to)).toEqual([ownerEmail, bandEmail, ownerEmail, bandEmail]);
            for (const [email] of send.mock.calls) {
                expect(email.text).toContain('/lobby-admin/login');
                expect(email.text).not.toContain(reportedText);
                expect(email.text).not.toContain('ReportAuthor');
            }
        } else expect(send).not.toHaveBeenCalled();
        h.env.HANGOUT_OPEN = '0';
        const login = await betaFetch(request('/lobby-admin/login', { headers }), h.env, deps);
        expect(login.status).toBe(303);
        const staff = await connect('/lobby-admin', cookies(login), 'ReportOperator', headers);
        await settleLobby();
        const reports = () => staff.frames.filter(frame => frame.t === 'admin').at(-1)?.state.reports;
        expect(reports()).toEqual([
            expect.objectContaining({ id: line.id, text: reportedText }),
            expect.objectContaining({ id: personReportId, personReport: true, text: 'Camera or audio behavior' })
        ]);
        if (!alerts) {
            const secondOwnerEmail = 'second-owner@example.test';
            h.env.HANGOUT_OWNER_EMAIL = `${ownerEmail}, ${secondOwnerEmail}`;
            for (const [address, nick] of [[ownerEmail, 'FirstOwner'], [secondOwnerEmail, 'SecondOwner']]) {
                const ownerHeaders = await accessHeaders(address);
                const ownerLogin = await betaFetch(request('/lobby-admin/login', { headers: ownerHeaders }), h.env, deps);
                expect(ownerLogin.status).toBe(303);
                const owner = await connect('/lobby-admin', cookies(ownerLogin), nick, ownerHeaders);
                await settleLobby();
                expect(owner.frames.find(frame => frame.t === 'hello')).toMatchObject({
                    role: 'owner', capabilities: { moderate: true, configure: true }
                });
                expect(owner.frames.filter(frame => frame.t === 'admin').at(-1)?.state.reports).toEqual(reports());
            }
            const outsideHeaders = await accessHeaders('unlisted@example.test');
            const denied = await betaFetch(request('/lobby-admin/login', { headers: outsideHeaders }), h.env, deps);
            expect(denied.status).toBe(403);
        }
        await message(staff, { t: 'cmd', ch: '#stalemate', name: 'dismiss', args: [line.id] });
        await settleLobby();
        expect(reports().map(report => report.id)).toEqual([line.id, personReportId]);
        expect(staff.frames.findLast(frame => frame.kind === 'staff-action')?.text)
            .toBe('This report changed. Review the current report before taking action.');
        for (const id of [line.id, personReportId]) {
            const { reviewRef } = reports().find(report => report.id === id);
            expect(reviewRef).toMatch(/^[a-f0-9]{32}$/);
            await message(staff, { t: 'cmd', ch: '#stalemate', name: 'dismiss', args: [id, reviewRef] });
        }
        await settleLobby();
        expect(reports()).toEqual([]);
        await h.wakeLobby();
        expect(h.lobby().engine.adminState().reports).toEqual([]);

        if (alerts) {
            send.mockClear();
            const witnessId = witness.frames.find(frame => frame.t === 'welcome')?.id;
            await message(author, { t: 'cmd', name: 'ban', ch: room, roomInstance,
                args: ['ReportWitness', 'Synthetic room ban'], personContext: 1, personPeer: witnessId });
            expect(h.lobby().engine.adminState().rooms.find(entry => entry.name === room)?.banCount).toBe(1);
            const lobbyInstance = h.lobby().engine.adminState().rooms.find(entry => entry.name === '#stalemate')?.keepRef;
            await message(staff, { t: 'cmd', name: 'gban', ch: '#stalemate', roomInstance: lobbyInstance,
                args: ['ReportAuthor', 'Synthetic site ban'], personContext: 1, personPeer: peer });
            expect(author.closed?.code).toBe(4003);
            expect(send).not.toHaveBeenCalled();

            if (discordAlerts) {
                await settleLobby();
                expect(alertState()).toMatchObject({ state: 'ready', pending: 2 });
                expect(staff.frames.filter(frame => frame.t === 'admin').at(-1)?.state.staffAlerts)
                    .toMatchObject({ state: 'ready', pending: 2 });
                expect(postDiscord).toHaveBeenCalledTimes(2);
                for (let i = 0; i < 2; i++) {
                    vi.setSystemTime(Date.now() + 60_000);
                    await h.wakeLobby();
                    await h.lobby().alarm();
                }
                expect(alertState()).toMatchObject({ state: 'ready', pending: 0, unconfirmed: 1 });
                vi.setSystemTime(Date.now() + 60_000);
                await h.wakeLobby();
                await h.lobby().alarm();
                const labels = ['**Rad Dad** · New safety report', '**Rad Dad** · New safety report',
                    '**Rad Dad** · Ban issued', '**Stalemate** · Ban issued'];
                expect(postDiscord.mock.calls).toHaveLength(labels.length);
                for (const [index, [url, options]] of postDiscord.mock.calls.entries()) {
                    expect(url).toBe(webhookUrl + '?wait=true');
                    expect(JSON.parse(options.body)).toEqual({
                        content: labels[index] + '. [Open staff queue](<' + staffQueueUrl + '>)',
                        allowed_mentions: { parse: [] }, flags: 4
                    });
                }
                expect(send).not.toHaveBeenCalled();
            } else {
                await h.wakeLobby();
                await h.lobby().alarm();
                expect(send.mock.calls.map(([email]) => [email.to, email.text.split('\n')[0]])).toEqual([
                    [ownerEmail, 'A room ban was applied.'], [bandEmail, 'A room ban was applied.'],
                    [ownerEmail, 'A site ban was applied.'], [bandEmail, 'A site ban was applied.']
                ]);
                expect(JSON.stringify(send.mock.calls)).not.toContain('Synthetic site ban');
            }
            expect(await h.lobbyState.storage.getAlarm()).toBeGreaterThan(Date.now());
        }

        h.env.HANGOUT_OPEN_DEMO_STAFF = '0';
        await message(staff, { t: 'admin-refresh' });
        expect(staff.closed?.code).toBe(4401);
        expect(witness.frames.some(frame => frame.t === 'admin')).toBe(false);
    });
});

describe('beta session revocation across private rooms and lobby', () => {
    it.each([false, true])('delivers a fresh device token and preserves its identity on reconnect (inline: %s)', async (inline) => {
        const h = harness(), visitor = await guest(h);
        const path = `/lobby?preview=${PREVIEW}${inline ? '&device-in-hello=1' : ''}`;
        const connect = async (url) => {
            const response = await betaFetch(request(url, { cookie: visitor.cookie, upgrade: true }), h.env);
            expect(response.status).toBe(101);
            return h.lobbyState.getWebSockets().at(-1);
        };
        const fresh = await connect(path);
        expect(fresh.frames.map(({ t }) => t)).toEqual(inline ? ['hello'] : ['device', 'hello']);
        const token = inline ? fresh.frames[0].deviceToken : fresh.frames[0].token;
        expect(typeof token).toBe('string');
        const remembered = await connect(`${path}&dev=${encodeURIComponent(token)}`);
        expect(remembered.frames.map(({ t }) => t)).toEqual(['hello']);
        expect(remembered.frames[0]).not.toHaveProperty('deviceToken');
        expect(remembered.deserializeAttachment().dev).toBe(fresh.deserializeAttachment().dev);
    });
    it('refuses an invited visitor who omits the private room age confirmation', async () => {
        const h = harness();
        const visitor = await guest(h);
        const response = await betaFetch(request(`/room?room=${ROOM}&preview=${PREVIEW}`, {
            cookie: visitor.cookie, upgrade: true, confirmAge: false
        }), h.env);
        expect(response.status).toBe(403);
        expect(await response.text()).toBe('age-confirmation');
        expect(h.roomStates.has(ROOM)).toBe(false);
        expect(await join(h, visitor)).toBeTruthy();
    });

    it('closes every registered room and lobby socket, preserves another visitor, and rejects copied cookies', async () => {
        const h = harness(), a = await guest(h), b = await guest(h);
        const lobby = await betaFetch(request(`/lobby?preview=${PREVIEW}`, { cookie: a.cookie, upgrade: true }), h.env);
        expect(lobby.status).toBe(101);
        const lobbySocket = h.lobbyState.getWebSockets()[0];
        const a1 = await join(h, a), a2 = await join(h, a, OTHER_ROOM), b1 = await join(h, b);
        const response = await logout(h, a);
        expect(response.status).toBe(200); expect(response.headers.get('Set-Cookie')).toContain('Max-Age=0');
        for (const ws of [lobbySocket, a1, a2]) expect(ws.closed.code).toBe(4401);
        expect(b1.readyState).toBe(1);
        expect((await betaFetch(request('/beta/state', { cookie: a.cookie }), h.env)).status).toBe(401);
        expect((await betaFetch(request(`/room?room=${ROOM}&preview=${PREVIEW}`, { cookie: a.cookie, upgrade: true }), h.env)).status).toBe(401);
        const saved = h.registryState.values.get(`session:${a.access.sid}`);
        expect(saved).toMatchObject({ revoked: true, pending: false, rooms: [ROOM, OTHER_ROOM] });
        const before = b1.frames.length; await h.room(ROOM).webSocketMessage(a1, FRAME); expect(b1.frames).toHaveLength(before);
        expect(JSON.stringify([...h.registryState.values])).not.toContain('ciphertext_only');
    });
    it('durably revokes before fanout, reports failed closure honestly, and retries even when socket metadata is ended', async () => {
        const h = harness(), a = await guest(h), ws = await join(h, a);
        vi.spyOn(ws, 'close').mockImplementationOnce(() => { throw Error('transport close failed'); });
        const failed = await logout(h, a);
        expect(failed.status).toBe(503); expect(failed.headers.has('Set-Cookie')).toBe(false);
        expect(h.registryState.values.get(`session:${a.access.sid}`)).toMatchObject({ revoked: true, pending: true });
        expect((await betaFetch(request('/beta/state', { cookie: a.cookie }), h.env)).status).toBe(401);
        expect(ws.readyState).toBe(1); expect(ws.deserializeAttachment().ended).toBe(true);
        vi.setSystemTime(Date.now() + 60000); await h.registry.alarm();
        expect(ws.closed.code).toBe(4401); expect(h.registryState.values.get(`session:${a.access.sid}`).pending).toBe(false);
        expect((await logout(h, a)).status).toBe(200);
    });
    it('bounds a stalled logout without clearing the cookie or durable retry and consumes a late rejection', async () => {
        const h = harness(), a = await guest(h), ws = await join(h, a);
        let observed, reject, signal, settled = false;
        const reached = new Promise((resolve) => { observed = resolve; });
        h.env.ROOMS.get = () => ({ fetch: (r) => { signal = r.signal; observed(); return new Promise((_, fail) => { reject = fail; }); } });
        const ending = logout(h, a).then((response) => { settled = true; return response; });
        await reached;
        expect(signal.aborted).toBe(false);
        expect(h.registryState.values.get(`session:${a.access.sid}`)).toMatchObject({ revoked: true, pending: true, attempt: 1 });
        await vi.advanceTimersByTimeAsync(7999); expect(settled).toBe(false);
        await vi.advanceTimersByTimeAsync(1); expect(settled).toBe(true);
        const response = await ending;
        expect(response.status).toBe(503); expect(response.headers.has('Set-Cookie')).toBe(false);
        expect(signal.aborted).toBe(true); expect(ws.readyState).toBe(1);
        expect((await betaFetch(request('/beta/state', { cookie: a.cookie }), h.env)).status).toBe(401);
        reject(Error('late target failure after deadline'));
        await vi.advanceTimersByTimeAsync(0);
        expect(h.registryState.values.get(`session:${a.access.sid}`).pending).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });
    it('ignores an old timed-out success after a newer pending retry and recovers the outbox in a fresh registry instance', async () => {
        const h = harness(), a = await guest(h), ws = await join(h, a), nativeRooms = h.env.ROOMS.get;
        let observed, release, settled = false;
        const reached = new Promise((resolve) => { observed = resolve; });
        h.env.ROOMS.get = () => ({ fetch: () => { observed(); return new Promise((resolve) => { release = resolve; }); } });
        const ending = logout(h, a).then((response) => { settled = true; return response; });
        await reached; await vi.advanceTimersByTimeAsync(8000);
        expect(settled).toBe(true); expect((await ending).status).toBe(503);
        h.env.ROOMS.get = () => ({ fetch: async () => new Response('unavailable', { status: 503 }) });
        expect((await logout(h, a)).status).toBe(503);
        const saved = structuredClone(h.registryState.values.get(`session:${a.access.sid}`));
        expect(saved).toMatchObject({ revoked: true, pending: true, attempt: 2 });
        release(new Response('late success')); await vi.advanceTimersByTimeAsync(0);
        expect(h.registryState.values.get(`session:${a.access.sid}`)).toEqual(saved);
        const reopened = new BetaSessions(h.registryState, h.env);
        expect((await reopened.records()).get(`session:${a.access.sid}`)).toEqual(saved);
        h.env.ROOMS.get = nativeRooms;
        vi.setSystemTime(saved.retryAt); await reopened.alarm();
        expect(ws.closed.code).toBe(4401);
        expect(h.registryState.values.get(`session:${a.access.sid}`)).toMatchObject({ revoked: true, pending: false, attempt: 3 });
        expect(vi.getTimerCount()).toBe(0);
    });
    it('handles a binding that honors the deadline abort without clearing the durable retry', async () => {
        const h = harness(), a = await guest(h);
        let observed, aborted = false, settled = false;
        const reached = new Promise((resolve) => { observed = resolve; });
        h.env.LOBBY.get = () => ({ fetch: (r) => new Promise((_, reject) => {
            r.signal.addEventListener('abort', () => { aborted = true; reject(Error('cancelled')); }, { once: true });
            observed();
        }) });
        const ending = logout(h, a).then((response) => { settled = true; return response; });
        await reached; await vi.advanceTimersByTimeAsync(8000);
        expect(settled).toBe(true); expect((await ending).status).toBe(503); expect(aborted).toBe(true);
        expect(h.registryState.values.get(`session:${a.access.sid}`)).toMatchObject({ revoked: true, pending: true });
        expect(vi.getTimerCount()).toBe(0);
    });
    it('keeps the retry when storing successful closure confirmation fails', async () => {
        const h = harness(), a = await guest(h), ws = await join(h, a), nativePut = h.registryState.storage.put;
        const put = vi.spyOn(h.registryState.storage, 'put').mockImplementation(async (key, value) => {
            if (value?.revoked && value.pending === false) throw Error('confirmation storage unavailable');
            return nativePut(key, value);
        });
        const response = await logout(h, a);
        expect(response.status).toBe(503); expect(response.headers.has('Set-Cookie')).toBe(false);
        expect(ws.closed.code).toBe(4401);
        const saved = h.registryState.values.get(`session:${a.access.sid}`);
        expect(saved).toMatchObject({ revoked: true, pending: true });
        expect(vi.getTimerCount()).toBe(0);
        put.mockRestore(); vi.setSystemTime(saved.retryAt);
        await new BetaSessions(h.registryState, h.env).alarm();
        expect(h.registryState.values.get(`session:${a.access.sid}`)).toMatchObject({ revoked: true, pending: false });
    });
    it('clears its deadline immediately when every target closes successfully', async () => {
        const h = harness(), a = await guest(h); await join(h, a);
        const response = await logout(h, a);
        expect(response.status).toBe(200);
        expect(h.registryState.values.get(`session:${a.access.sid}`).pending).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
    });
    it('registers before upgrade and closes an admission that races logout', async () => {
        const h = harness(), a = await guest(h);
        let release, observed, revoked, checkCount = 0;
        const paused = new Promise((resolve) => { release = resolve; });
        const reached = new Promise((resolve) => { observed = resolve; });
        const committed = new Promise((resolve) => { revoked = resolve; });
        const put = h.registryState.storage.put;
        vi.spyOn(h.registryState.storage, 'put').mockImplementation(async (key, value) => { const result = await put(key, value); if (value.revoked) revoked(); return result; });
        const nativeFetch = h.registry.fetch.bind(h.registry);
        vi.spyOn(h.registry, 'fetch').mockImplementation(async (r) => {
            const response = await nativeFetch(r);
            if (new URL(r.url).pathname === '/check' && ++checkCount === 2) { observed(); await paused; }
            return response;
        });
        const admission = betaFetch(request(`/room?room=${ROOM}&preview=${PREVIEW}`, { cookie: a.cookie, upgrade: true }), h.env);
        await reached;
        const ending = logout(h, a);
        await committed;
        expect(h.registryState.values.get(`session:${a.access.sid}`).revoked).toBe(true);
        release();
        expect((await admission).status).toBe(101); expect((await ending).status).toBe(200);
        expect([...h.roomStates.get(ROOM).sockets.keys()][0].closed.code).toBe(4401);
    });
    it('fails closed and returns a service error when the registry cannot be read', async () => {
        const h = harness(), a = await guest(h);
        h.env.BETA_SESSIONS.get = () => { throw Error('registry down'); };
        const response = await betaFetch(request('/beta/state', { cookie: a.cookie }), h.env);
        expect(response.status).toBe(503); expect(await response.text()).toContain('unavailable');
    });
    it('never forwards browser requests to internal revocation endpoints or trusts their supplied session header', async () => {
        const h = harness(), a = await guest(h);
        const headers = { 'X-Hangout-Beta-Session': JSON.stringify({ betaSid: 'attacker-session-123456', betaInviteVersion: '1', expiresAt: a.access.exp }) };
        const ws = await join(h, a, ROOM, headers);
        expect(ws.deserializeAttachment().betaSid).toBe(a.access.sid);
        expect((await betaFetch(request('/__beta/disconnect', { cookie: a.cookie, body: {}, headers: { 'X-Hangout-Identity': JSON.stringify({ betaSid: a.access.sid }) } }), h.env)).status).toBe(405);
        expect(ws.readyState).toBe(1);
    });
});

describe('private socket expiry, hibernation and cost caps', () => {
    it('schedules idle lobby maintenance no later than the existing guest deadline', async () => {
        const h = harness(), a = await guest(h);
        expect((await betaFetch(request(`/lobby?preview=${PREVIEW}`, { cookie: a.cookie, upgrade: true }), h.env)).status).toBe(101);
        vi.setSystemTime(a.access.exp - 10000);
        await h.lobby().alarm();
        expect(await h.lobbyState.storage.getAlarm()).toBeLessThanOrEqual(a.access.exp);
    });
    it('brings a late lobby alarm forward when the same guest reconnects near expiry', async () => {
        const h = harness(), a = await guest(h);
        const connect = () => betaFetch(request(`/lobby?preview=${PREVIEW}`, { cookie: a.cookie, upgrade: true }), h.env);
        expect((await connect()).status).toBe(101);
        await h.lobby().webSocketClose(h.lobbyState.getWebSockets()[0], 1000);
        vi.setSystemTime(a.access.exp - 10000);
        await h.lobbyState.storage.setAlarm(a.access.exp + 50000);
        expect((await connect()).status).toBe(101);
        expect(h.lobbyState.getWebSockets()[0].deserializeAttachment().expiresAt).toBe(a.access.exp);
        expect(await h.lobbyState.storage.getAlarm()).toBeLessThanOrEqual(a.access.exp);
    });
    it('brings a late lobby alarm forward when a live binding is restored near expiry', async () => {
        const h = harness(), a = await guest(h);
        expect((await betaFetch(request(`/lobby?preview=${PREVIEW}`, { cookie: a.cookie, upgrade: true }), h.env)).status).toBe(101);
        await h.lobby().webSocketMessage(h.lobbyState.getWebSockets()[0], JSON.stringify({ t: 'hello', nick: 'AlarmRestore', age13: true, transport: 1 }));
        expect(h.lobbyState.values.get('sessions').connections).toEqual(expect.arrayContaining([expect.objectContaining({ nick: 'AlarmRestore' })]));
        vi.setSystemTime(a.access.exp - 10000);
        await h.lobbyState.storage.setAlarm(a.access.exp + 50000);
        const reopened = new HangoutLobby(h.lobbyState, h.env);
        await reopened.ready;
        expect(h.lobbyState.getWebSockets()[0].readyState).toBe(1);
        expect(await h.lobbyState.storage.getAlarm()).toBeLessThanOrEqual(a.access.exp);
    });
    it('keeps an earlier lobby alarm and schedules future maintenance after expiry', async () => {
        const h = harness(), a = await guest(h);
        expect((await betaFetch(request(`/lobby?preview=${PREVIEW}`, { cookie: a.cookie, upgrade: true }), h.env)).status).toBe(101);
        const first = h.lobbyState.getWebSockets()[0];
        vi.setSystemTime(a.access.exp - 10000);
        const earlier = Date.now() + 1000;
        await h.lobbyState.storage.setAlarm(earlier);
        expect((await betaFetch(request(`/lobby?preview=${PREVIEW}`, { cookie: a.cookie, upgrade: true }), h.env)).status).toBe(101);
        expect(await h.lobbyState.storage.getAlarm()).toBe(earlier);
        vi.setSystemTime(a.access.exp + 1);
        await h.lobby().alarm();
        expect(first.closed.code).toBe(4401);
        expect(h.lobbyState.getWebSockets()).toHaveLength(0);
        expect(await h.lobbyState.storage.getAlarm()).toBeGreaterThan(Date.now());
    });
    it('does not complete lobby admission if recording its earlier expiry alarm fails', async () => {
        const h = harness(), a = await guest(h);
        await h.lobby().ready;
        vi.setSystemTime(a.access.exp - 10000);
        await h.lobbyState.storage.setAlarm(a.access.exp + 50000);
        vi.spyOn(h.lobbyState.storage, 'setAlarm').mockRejectedValueOnce(Error('alarm unavailable'));
        const response = await betaFetch(request(`/lobby?preview=${PREVIEW}`, { cookie: a.cookie, upgrade: true }), h.env);
        expect(response.status).toBe(503);
        expect(h.lobbyState.sockets.size).toBe(0);
    });
    it('expires an idle socket by alarm and refuses old cookie admission', async () => {
        const h = harness(), a = await guest(h), ws = await join(h, a);
        vi.setSystemTime(a.access.exp + 1);
        await h.room(ROOM).alarm();
        expect(ws.closed.code).toBe(4401);
        expect((await betaFetch(request('/beta/state', { cookie: a.cookie }), h.env)).status).toBe(401);
    });
    it('rejects expired or changed-version frames locally without a registry RPC', async () => {
        for (const kind of ['expiry', 'version']) {
            const h = harness(), a = await guest(h), ws = await join(h, a), spy = vi.spyOn(h.registry, 'fetch');
            if (kind === 'expiry') vi.setSystemTime(a.access.exp + 1); else h.env.HANGOUT_BETA_INVITE_VERSION = '2';
            await h.room(ROOM).webSocketMessage(ws, FRAME);
            expect(ws.closed.code).toBe(4401); expect(spy).not.toHaveBeenCalled();
        }
    });
    it('checks revocation on wake and rejects orphaned or corrupt attachments', async () => {
        const h = harness(), a = await guest(h), ws = await join(h, a);
        const saved = h.registryState.values.get(`session:${a.access.sid}`);
        h.registryState.values.set(`session:${a.access.sid}`, { ...saved, revoked: true, pending: true });
        await h.wake(ROOM); expect(ws.closed.code).toBe(4401);
        const b = await guest(h), second = await join(h, b, OTHER_ROOM);
        second.serializeAttachment({ ...second.deserializeAttachment(), bucket: { v: 1, tokens: -1, total: 0, last: Date.now() } });
        await h.wake(OTHER_ROOM); expect(second.closed.code).toBe(4401);
    });
    it('deduplicates registry checks per SID on wake/alarm and avoids adding regular RPCs per frame', async () => {
        const h = harness(), a = await guest(h), first = await join(h, a), second = await join(h, a), spy = vi.spyOn(h.registry, 'fetch');
        const room = await h.wake(ROOM);
        expect(spy.mock.calls.filter(([r]) => new URL(r.url).pathname === '/check')).toHaveLength(1);
        spy.mockClear(); await room.alarm(); expect(spy).toHaveBeenCalledOnce();
        spy.mockClear(); await room.webSocketMessage(first, FRAME); await room.webSocketMessage(second, FRAME);
        expect(spy).not.toHaveBeenCalled();
    });
    it('preserves the absolute frame cap through hibernation without storing ciphertext', async () => {
        const h = harness(), a = await guest(h), ws = await join(h, a);
        const saved = ws.deserializeAttachment(); saved.bucket.total = 7999; ws.serializeAttachment(saved);
        const room = await h.wake(ROOM);
        await room.webSocketMessage(ws, FRAME); expect(ws.closed).toBeUndefined();
        await room.webSocketMessage(ws, FRAME); expect(ws.closed).toMatchObject({ code: 4429, reason: 'message cap' });
        expect(ws.deserializeAttachment().bucket.total).toBe(8001);
        expect(JSON.stringify(ws.deserializeAttachment())).not.toContain('ciphertext_only');
        expect(h.roomStates.get(ROOM).values.size).toBe(0);
    });
    it('preserves burst exhaustion through wake, then refills with elapsed time', async () => {
        const h = harness(), a = await guest(h), ws = await join(h, a);
        ws.serializeAttachment({ ...ws.deserializeAttachment(), bucket: { v: 1, tokens: 0, last: Date.now(), total: 30 } });
        const room = await h.wake(ROOM);
        await room.webSocketMessage(ws, FRAME); expect(ws.frames.at(-1)).toEqual({ slow: true });
        expect(ws.deserializeAttachment().bucket).toMatchObject({ tokens: 0, total: 31 });
        vi.setSystemTime(Date.now() + 1000); await room.webSocketMessage(ws, FRAME);
        expect(ws.deserializeAttachment().bucket).toMatchObject({ tokens: 7, total: 32 }); expect(ws.closed).toBeUndefined();
    });
    it('keeps IDs distinct across a wake at the same timestamp and enforces peer capacity', async () => {
        const h = harness(), a = await guest(h), first = await join(h, a);
        await h.wake(ROOM); const second = await join(h, a);
        expect(first.deserializeAttachment().id).not.toBe(second.deserializeAttachment().id);
        h.room(ROOM).limits.maxPeers = 2;
        expect((await betaFetch(request(`/room?room=${ROOM}&preview=${PREVIEW}`, { cookie: a.cookie, upgrade: true }), h.env)).status).toBe(429);
    });
    it('validates bucket snapshots and never refills by moving the clock backward', () => {
        const limits = limitsFrom({}); let time = 1000;
        const bucket = createBucket(limits, () => time); bucket.take();
        const copy = createBucket(limits, () => time, bucket.snapshot());
        time = 0; copy.take(); expect(copy.snapshot()).toMatchObject({ tokens: 28, last: 1000, total: 2 });
        expect(() => createBucket(limits, () => time, { ...copy.snapshot(), total: -1 })).toThrow('invalid bucket');
    });
});

describe('bounded beta registry retention', () => {
    it('bounds room registrations before allocating more relay objects', async () => {
        const h = harness(), a = await guest(h);
        for (let i = 0; i < BETA_SESSION_ROOM_LIMIT; i++) await join(h, a, i.toString(16).padStart(64, '0'));
        const response = await betaFetch(request(`/room?room=${'f'.repeat(64)}&preview=${PREVIEW}`, { cookie: a.cookie, upgrade: true }), h.env);
        expect(response.status).toBe(429); expect(h.rooms.size).toBe(BETA_SESSION_ROOM_LIMIT);
        expect(h.registryState.values.get(`session:${a.access.sid}`).rooms).toHaveLength(BETA_SESSION_ROOM_LIMIT);
    });
    it('keeps tombstones until cookie expiry and prunes them on alarm', async () => {
        const h = harness(), a = await guest(h);
        expect((await logout(h, a)).status).toBe(200);
        vi.setSystemTime(a.access.exp - 1); await h.registry.alarm(); expect(h.registryState.values.size).toBe(1);
        vi.setSystemTime(a.access.exp + 1); await h.registry.alarm(); expect(h.registryState.values.size).toBe(0); expect(await h.registryState.storage.getAlarm()).toBeUndefined();
    });
    it('caps session records, reuses capacity only after pruning, and issues no untracked cookie', async () => {
        const h = harness();
        for (let i = 0; i < BETA_SESSION_LIMIT; i++) {
            const sid = `session-${String(i).padStart(16, '0')}`;
            h.registryState.values.set(`session:${sid}`, record({ access: { sid, exp: Date.now() + BETA_TTL } }));
        }
        const full = await betaFetch(request('/beta/unlock', { body: { key: INVITE } }), h.env);
        expect(full.status).toBe(429); expect(full.headers.has('Set-Cookie')).toBe(false); expect(h.registryState.values.size).toBe(BETA_SESSION_LIMIT);
        vi.setSystemTime(Date.now() + BETA_TTL + 1);
        await guest(h); expect([...h.registryState.values.keys()].filter((key) => key.startsWith('session:'))).toHaveLength(1);
    });
    it('fails closed on corrupt registry state rather than silently discarding revocation', async () => {
        const h = harness(), a = await guest(h);
        h.registryState.values.set(`session:${a.access.sid}`, { sid: a.access.sid, revoked: 'broken' });
        expect((await registryRequest(h.env, 'check', { sid: a.access.sid, exp: a.access.exp, version: '1' })).status).toBe(503);
        expect((await betaFetch(request('/beta/state', { cookie: a.cookie }), h.env)).status).toBe(503);
    });
    it('bounds alarm retries and backs off failed fanouts while preserving pending tombstones', async () => {
        const h = harness(), close = vi.fn(async () => new Response('unavailable', { status: 503 }));
        h.env.LOBBY.get = () => ({ fetch: close });
        for (let i = 0; i < BETA_RETRY_BATCH + 4; i++) {
            const sid = `session-${String(i).padStart(16, '0')}`;
            h.registryState.values.set(`session:${sid}`, { ...record({ access: { sid, exp: Date.now() + BETA_TTL } }), revoked: true, pending: true, attempt: 1, retryAt: Date.now() });
        }
        await h.registry.alarm(); expect(close).toHaveBeenCalledTimes(BETA_RETRY_BATCH);
        await h.registry.alarm(); expect(close).toHaveBeenCalledTimes(BETA_RETRY_BATCH + 4);
        await h.registry.alarm(); expect(close).toHaveBeenCalledTimes(BETA_RETRY_BATCH + 4);
        expect([...h.registryState.values.values()].every((value) => value.pending && value.attempt === 2 && value.retryAt === Date.now() + 120000)).toBe(true);
    });
    it('bounds the first stalled alarm fanout so later due sessions and alarm rescheduling still run', async () => {
        const h = harness(), first = 'session-0000000000000000', second = 'session-0000000000000001', called = [];
        let observed, stalledSignal, settled = false;
        const reached = new Promise((resolve) => { observed = resolve; });
        h.env.LOBBY.get = () => ({ fetch: (r) => {
            const sid = JSON.parse(r.headers.get('X-Hangout-Identity')).betaSid; called.push(sid);
            if (sid === first) { stalledSignal = r.signal; observed(); return new Promise(() => {}); }
            return Promise.resolve(new Response('closed'));
        } });
        for (const sid of [first, second]) h.registryState.values.set(`session:${sid}`, { ...record({ access: { sid, exp: Date.now() + BETA_TTL } }), revoked: true, pending: true, attempt: 1, retryAt: Date.now() });
        const alarm = h.registry.alarm().then(() => { settled = true; });
        await reached; await vi.advanceTimersByTimeAsync(7999);
        expect(called).toEqual([first]); expect(settled).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(settled).toBe(true); await alarm;
        expect(called).toEqual([first, second]); expect(stalledSignal.aborted).toBe(true);
        expect(h.registryState.values.get(`session:${first}`)).toMatchObject({ revoked: true, pending: true, attempt: 2 });
        expect(h.registryState.values.get(`session:${second}`)).toMatchObject({ revoked: true, pending: false, attempt: 2 });
        expect(await h.registryState.storage.getAlarm()).toBe(Date.now() + 60000);
        expect(vi.getTimerCount()).toBe(0);
    });
    it('reuses a valid invitation session instead of exhausting the registry on repeat unlocks', async () => {
        const h = harness(), a = await guest(h), ws = await join(h, a);
        for (let i = 0; i < 50; i++) {
            const response = await betaFetch(request('/beta/unlock', { cookie: a.cookie, body: { key: INVITE } }), h.env);
            expect(response.status).toBe(200); expect(response.headers.has('Set-Cookie')).toBe(false);
        }
        expect([...h.registryState.values.keys()].filter((key) => key.startsWith('session:'))).toHaveLength(1);
        expect(Object.values(h.registryState.values.get('mint-rates'))[0].count).toBe(1);
        expect((await betaSession(request('/beta/state', { cookie: a.cookie }), h.env)).access).toEqual(a.access);
        expect(ws.readyState).toBe(1);
    });
    it('limits fresh cookie minting per daily IP code, isolates other visitors, and prunes the budget window', async () => {
        const h = harness();
        for (let i = 0; i < BETA_MINT_PER_IP_HOUR; i++) await guest(h);
        const blocked = await betaFetch(request('/beta/unlock', { body: { key: INVITE } }), h.env);
        expect(blocked.status).toBe(429); expect(blocked.headers.has('Set-Cookie')).toBe(false);
        const other = await betaFetch(request('/beta/unlock', { body: { key: INVITE }, headers: { 'CF-Connecting-IP': '198.51.100.23' } }), h.env);
        expect(other.status).toBe(200); expect(JSON.stringify([...h.registryState.values])).not.toContain('198.51.100.23');
        vi.setSystemTime(Date.now() + 3600001); await h.registry.alarm();
        expect(h.registryState.values.has('mint-rates')).toBe(false);
        await guest(h);
        expect(Object.values(h.registryState.values.get('mint-rates'))[0].count).toBe(1);
    });
});
