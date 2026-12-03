// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { betaFetch } from '../src/beta-entry.mjs';
import main, { HangoutQuota } from '../src/index.mjs';
import { HangoutLobby } from '../src/lobby-do.mjs';
import { BetaSessions } from '../src/beta-sessions.mjs';
import { aiHealth, dailyUsage, INTERNAL_HEALTH_PATH } from '../src/beta-ops.mjs';
import { AI_CATEGORIES } from '../src/ai-moderation.mjs';
import { LIMITS as PRIVATE_REPORT_LIMITS } from '../src/private-reports.mjs';

const origin = 'https://beta.example';
const OPS = 'ops-health-test-key-'.repeat(3), INVITE = 'invitation-test-key-'.repeat(3), SECRET = 'signing-test-key-'.repeat(3);
const AI_QUALIFIED = Object.freeze({ HANGOUT_AI_PROVIDER_READINESS: 'qualified', HANGOUT_AI_CHILD_DATA_READINESS: 'qualified' });
const today = () => new Date().toISOString().slice(0, 10);
function state(entries = []) {
    const values = new Map(entries);
    const storage = {
        get: vi.fn(async (key) => structuredClone(values.get(key))), put: vi.fn(async (key, value) => values.set(key, structuredClone(value))),
        delete: vi.fn(async (keys) => { for (const key of Array.isArray(keys) ? keys : [keys]) values.delete(key); }),
        list: async ({ prefix = '', limit = Infinity } = {}) => new Map([...values].filter(([key]) => key.startsWith(prefix)).slice(0, limit)),
        getAlarm: async () => 1, setAlarm: async () => {}, deleteAlarm: async () => {}
    };
    storage.transaction = async (fn) => fn(storage);
    return { values, storage, blockConcurrencyWhile: (fn) => fn(), getWebSockets: () => [], waitUntil: () => {} };
}
function config() {
    const env = {
        HANGOUT_BETA_MODE: 'protected', HANGOUT_BETA_OPS_KEY: OPS, HANGOUT_BETA_INVITE_KEY: INVITE, HANGOUT_HMAC_KEY: SECRET, HANGOUT_PREVIEW_KEY: 'internal-preview-key-'.repeat(2),
        HANGOUT_ACCESS_TEAM: 'ops-test.cloudflareaccess.com', HANGOUT_ACCESS_AUD: 'a'.repeat(64), HANGOUT_OWNER_ACCESS_AUD: 'b'.repeat(64),
        HANGOUT_OWNER_EMAIL: 'staff@example.test',
        HANGOUT_MODERATION_CONTACT: 'moderation@example.test', HANGOUT_AI_MODERATION: 'off', HANGOUT_AI_DAILY_LIMIT: '100', HANGOUT_TURN_ENABLED: '0',
        ASSETS: { fetch: vi.fn(async () => new Response('private asset')) }, ROOMS: { idFromName: (name) => name, get: vi.fn() }
    };
    const calls = [];
    const binding = (data) => ({ idFromName: (name) => name, get: () => ({ fetch: vi.fn(async (request) => { calls.push(request); return Response.json(data); }) }) });
    env.LOBBY = binding({ storage: 'ok', lock: 'off', shield: false, lockAuto: false, evidenceStorage: 'ready', quota: { day: today(), used: 123, limit: 40000 }, ai: aiHealth(env, { day: today(), used: 4 }) });
    env.QUOTA = binding({ storage: 'ok', quota: { day: today(), used: 7, limit: 200 } });
    env.BETA_SESSIONS = binding({ storage: 'ok', quota: { used: 2, limit: 1000 } });
    return { env, calls, binding };
}
const request = ({ method = 'GET', auth = `Bearer ${OPS}`, cookie, query = '' } = {}) => new Request(`${origin}/beta/health${query}`, { method, headers: { ...(auth ? { Authorization: auth } : {}), ...(cookie ? { Cookie: cookie } : {}) } });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('separate read-only beta operations permission', () => {
    it('fails closed with a fixed error when its dedicated ops key or protected mode is absent', async () => {
        for (const missing of ['HANGOUT_BETA_OPS_KEY', 'HANGOUT_BETA_MODE']) {
            const { env, calls } = config(); delete env[missing];
            const response = await betaFetch(request(), env);
            expect(response.status).toBe(503); expect(await response.json()).toEqual({ error: 'ops-not-configured' }); expect(calls).toEqual([]);
        }
    });
    it('accepts neither guest cookies nor invitation/query/forged credentials, and does no storage work on rejection', async () => {
        const { env, calls } = config();
        for (const options of [{ auth: '' }, { auth: '', cookie: '__Host-hangout-beta=guest-cookie' }, { auth: `Bearer ${INVITE}` },
            { auth: '', query: `?key=${OPS}` }, { auth: `Basic ${OPS}` }, { auth: `Bearer ${OPS}extra` }]) {
            const response = await betaFetch(request(options), env);
            expect(response.status).toBe(401); expect(await response.json()).toEqual({ error: 'unauthorized' });
            expect(response.headers.get('Cache-Control')).toBe('no-store'); expect(response.headers.has('Set-Cookie')).toBe(false);
        }
        expect(calls).toEqual([]); expect(env.ASSETS.fetch).not.toHaveBeenCalled();
    });
    it('allows GET only and supplies neither CORS access nor a guest/staff session', async () => {
        const { env, calls } = config();
        for (const method of ['HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS']) {
            const response = await betaFetch(request({ method }), env);
            expect(response.status).toBe(405); expect(response.headers.get('Allow')).toBe('GET'); expect(response.headers.has('Set-Cookie')).toBe(false);
        }
        expect(calls).toEqual([]);
        const good = await betaFetch(request(), env);
        expect(good.headers.has('Access-Control-Allow-Origin')).toBe(false); expect(good.headers.has('Set-Cookie')).toBe(false);
        for (const path of ['/lobby-admin', '/lobby-owner', '/lobby', '/room']) expect((await betaFetch(new Request(origin + path, { headers: { Authorization: `Bearer ${OPS}` } }), env)).status).toBe(401);
    });
    it('never publicly forwards internal health paths, even with forged identity/ops headers', async () => {
        const { env, calls } = config();
        const external = new Request(origin + INTERNAL_HEALTH_PATH, { headers: { Authorization: `Bearer ${OPS}`, 'X-Hangout-Identity': '{"admin":true}' } });
        expect((await betaFetch(external, env)).status).toBe(401); expect((await main.fetch(external, env)).status).toBe(404); expect(calls).toEqual([]);
    });
});

describe('sanitized truthful operational status', () => {
    it('reports known application counters and explicitly leaves provider checks/billing unknown', async () => {
        const { env, calls } = config(), provider = vi.fn(); vi.stubGlobal('fetch', provider);
        const response = await betaFetch(request({ auth: `bearer ${OPS}` }), env), body = await response.json();
        expect(response.status).toBe(200); expect(body).toMatchObject({ version: 1, service: { state: 'ready', reasons: [] }, storageCheck: 'read-only', providerChecks: 'not-performed',
            admission: { state: 'open', lock: 'off', shield: false }, features: { email: { configured: true, provider: 'not-probed' }, ai: { enabled: false, state: 'disabled' }, turn: { enabled: false, providerUsage: 'unknown' } } });
        expect(body.features).toMatchObject({
            email: { purpose: 'sign-in', configured: true },
            moderationContact: { configured: true },
            moderationAlerts: { configured: false, transport: 'off' }
        });
        const serialized = JSON.stringify(body);
        for (const address of [env.HANGOUT_OWNER_EMAIL, env.HANGOUT_MODERATOR_EMAILS, env.HANGOUT_MODERATION_CONTACT]) {
            if (address) expect(serialized).not.toContain(address);
        }
        expect(body.usage).toEqual([
            { name: 'connections', used: 7, limit: 200, unit: 'connections', scope: 'application', period: 'day' },
            { name: 'lobbyRequests', used: 123, limit: 40000, unit: 'requests', scope: 'application', period: 'day' },
            { name: 'aiReviews', used: 4, limit: 100, unit: 'reviews', scope: 'application', period: 'day' },
            { name: 'betaSessions', used: 2, limit: 1000, unit: 'sessions', scope: 'application', period: 'active' }
        ]);
        expect(calls).toHaveLength(3); expect(calls.every((r) => new URL(r.url).pathname === INTERNAL_HEALTH_PATH && r.method === 'GET' && !r.headers.has('Authorization'))).toBe(true);
        expect(provider).not.toHaveBeenCalled();
    });
    it('redacts unrelated or malicious internal fields rather than spreading private state', async () => {
        const { env, binding } = config();
        env.LOBBY = binding({ storage: 'ok', lock: '#private-room', shield: 'private@example.test', lockAuto: true, evidenceStorage: 'ready',
            users: [{ email: 'private@example.test' }], messages: ['private message body'], secret: OPS, ai: { state: 'private message body' }, quota: { day: today(), used: -1, limit: 1 } });
        const response = await betaFetch(request(), env), text = await response.text();
        for (const secret of [OPS, INVITE, SECRET, 'staff@example.test', 'private@example.test', '#private-room', 'private message body']) expect(text).not.toContain(secret);
        const body = JSON.parse(text); expect(body.admission).toMatchObject({ lock: 'unknown', shield: null }); expect(body.service.reasons).toContain('usage-unknown');
        expect(body.usage.some((u) => u.name === 'lobbyRequests')).toBe(false);
    });
    it('marks emergency/pause and provider misconfiguration degraded without pretending providers were checked', async () => {
        const { env, binding } = config();
        Object.assign(env, { HANGOUT_OPEN: '0', HANGOUT_ACCESS_AUD: '', HANGOUT_MODERATION_CONTACT: '', HANGOUT_AI_MODERATION: 'review', HANGOUT_TURN_ENABLED: '1' });
        env.LOBBY = binding({ storage: 'ok', lock: 'readonly', shield: true, lockAuto: true, evidenceStorage: 'degraded', quota: { day: today(), used: 30, limit: 40000 }, ai: aiHealth(env, { day: today(), used: 3 }) });
        const response = await betaFetch(request(), env), body = await response.json();
        expect(response.status).toBe(200); expect(body.service.state).toBe('degraded');
        expect(body.service.reasons).toEqual(expect.arrayContaining(['admission-paused', 'lobby-readonly', 'shield-on', 'storage-degraded', 'identity-unconfigured', 'staff-unconfigured', 'contact-unconfigured', 'ai-misconfigured', 'turn-misconfigured']));
        expect(body.features.turn.providerUsage).toBe('unknown');
    });
    it('keeps owner email configuration distinct from a missing staff allowlist', async () => {
        const { env } = config(); env.HANGOUT_OWNER_EMAIL = '';
        const response = await betaFetch(request(), env), body = await response.json();
        expect(body.features.email.configured).toBe(true); expect(body.features.staffAuth.configured).toBe(false);
        expect(body.service.state).toBe('degraded'); expect(body.service.reasons).toContain('staff-unconfigured');
    });
    it('allows healthy open demo operations with staff access and no owner email login', async () => {
        const { env } = config();
        Object.assign(env, { HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_OPEN_DEMO_STAFF: '1', HANGOUT_OWNER_ACCESS_AUD: undefined });
        const good = await (await betaFetch(request(), env)).json();
        expect(good).toMatchObject({
            service: { state: 'ready', reasons: [] }, providerChecks: 'not-performed',
            features: { email: { configured: false }, staffAuth: { configured: true } }
        });
        env.HANGOUT_OPEN_DEMO_STAFF = '0';
        const disabled = await (await betaFetch(request(), env)).json();
        expect(disabled).toMatchObject({
            service: { state: 'degraded', reasons: ['staff-unconfigured'] },
            features: { email: { configured: false }, staffAuth: { configured: false } }
        });
    });
    it('flags requested moderation alerts with missing delivery wiring without exposing configuration', async () => {
        const { env } = config();
        const provider = vi.fn(), send = vi.fn();
        vi.stubGlobal('fetch', provider);
        Object.assign(env, {
            HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_OPEN_DEMO_STAFF: '1', HANGOUT_MODERATION_ALERTS: '1',
            HANGOUT_MODERATOR_EMAILS: 'moderator@example.test', HANGOUT_MODERATION_ALERT_BAND_EMAIL: 'moderator@example.test',
            HANGOUT_MODERATION_ALERT_FROM: 'sender@example.test', HANGOUT_MODERATION_ALERT_ORIGIN: 'https://private.example.test'
        });
        const missing = await betaFetch(request(), env);
        expect(missing.status).toBe(200);
        expect(await missing.json()).toMatchObject({
            service: { state: 'degraded', reasons: ['moderation-alerts-misconfigured'] },
            features: { moderationAlerts: { configured: false, provider: 'not-probed' } }
        });
        env.MODERATION_ALERT_EMAIL = { send };
        const configured = await betaFetch(request(), env);
        const body = await configured.text();
        expect(JSON.parse(body)).toMatchObject({
            service: { state: 'ready', reasons: [] }, providerChecks: 'not-performed',
            features: { moderationAlerts: { configured: true, provider: 'not-probed' } }
        });
        for (const secret of [env.HANGOUT_OWNER_EMAIL, env.HANGOUT_MODERATION_ALERT_BAND_EMAIL,
            env.HANGOUT_MODERATION_ALERT_FROM, env.HANGOUT_MODERATION_ALERT_ORIGIN]) expect(body).not.toContain(secret);
        expect(provider).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
        env.HANGOUT_MODERATION_ALERTS = '0';
        const disabled = await (await betaFetch(request(), env)).json();
        expect(disabled.service).toEqual({ state: 'ready', reasons: [] });
        expect(disabled.features.moderationAlerts).toEqual({ configured: false, transport: 'off' });
    });
    it('describes Discord wiring without probing the webhook or sharing its URL', async () => {
        const { env } = config();
        const provider = vi.fn();
        vi.stubGlobal('fetch', provider);
        env.HANGOUT_DISCORD_MODERATION_ALERTS = '1';
        const missing = await (await betaFetch(request(), env)).json();
        expect(missing.service.reasons).toContain('moderation-alerts-misconfigured');
        expect(missing.features.moderationAlerts).toEqual({ configured: false, transport: 'discord', provider: 'not-probed' });
        env.HANGOUT_DISCORD_WEBHOOK_URL = 'https://discord.com/api/webhooks/123456789012345678/' + 'x'.repeat(60);
        env.HANGOUT_STAFF_QUEUE_URL = 'https://staff.example.test/lobby-admin/login';
        const body = await (await betaFetch(request(), env)).text();
        const configured = JSON.parse(body);
        expect(configured.features.moderationAlerts).toEqual({ configured: true, transport: 'discord', provider: 'not-probed' });
        expect(configured.service.reasons).not.toContain('moderation-alerts-misconfigured');
        expect(body).not.toContain(env.HANGOUT_DISCORD_WEBHOOK_URL);
        expect(body).not.toContain(env.HANGOUT_STAFF_QUEUE_URL);
        expect(provider).not.toHaveBeenCalled();
    });
    it('does not call an unqualified classifier ready even when stale internal health says ready', async () => {
        const { env, binding } = config(), provider = vi.fn(); vi.stubGlobal('fetch', provider);
        Object.assign(env, { HANGOUT_AI_MODERATION: 'review', OPENAI_API_KEY: 'synthetic-provider-key' });
        env.LOBBY = binding({ storage: 'ok', lock: 'off', shield: false, lockAuto: false, evidenceStorage: 'ready',
            quota: { day: today(), used: 1, limit: 40000 }, ai: { state: 'ready', quota: { day: today(), used: 0, limit: 100 },
                currentInstance: { checked: 0, flagged: 0, failed: 0, skipped: 0, pending: 0 } } });
        const body = await (await betaFetch(request(), env)).json();
        expect(body.features.ai).toMatchObject({ requested: true, enabled: false, configured: true, state: 'not-qualified',
            eligibility: { allowed: false, reasons: ['provider-not-qualified', 'child-data-not-qualified'] } });
        expect(body.service.reasons).toContain('ai-not-qualified');
        expect(JSON.stringify(body)).not.toContain('synthetic-provider-key');
        expect(provider).not.toHaveBeenCalled();
    });
    it('reports exhausted application admission budgets without presenting them as provider billing', async () => {
        const { env, binding } = config();
        env.QUOTA = binding({ storage: 'ok', quota: { day: today(), used: 200, limit: 200 } });
        env.BETA_SESSIONS = binding({ storage: 'ok', quota: { used: 1000, limit: 1000 } });
        env.LOBBY = binding({ storage: 'ok', lock: 'off', shield: false, lockAuto: false, evidenceStorage: 'ready', quota: { day: today(), used: 38000, limit: 40000 }, ai: aiHealth(env) });
        const response = await betaFetch(request(), env), body = await response.json();
        expect(response.status).toBe(200); expect(body.service.state).toBe('degraded');
        expect(body.service.reasons).toEqual(expect.arrayContaining(['connections-capped', 'sessions-capped', 'lobby-budget-closed']));
        expect(body.providerChecks).toBe('not-performed'); expect(body.usage.every((u) => u.scope === 'application')).toBe(true);
    });
    it('returns unavailable with fixed codes for failed/malformed storage and never copies errors or invents counters', async () => {
        const { env } = config();
        env.QUOTA.get = () => ({ fetch: async () => { throw Error('private provider token'); } });
        env.BETA_SESSIONS.get = () => ({ fetch: async () => new Response('not json: private@example.test') });
        const response = await betaFetch(request(), env), body = await response.json();
        expect(response.status).toBe(503); expect(body.service.state).toBe('unavailable'); expect(body.storage).toMatchObject({ quota: 'unavailable', registry: 'unavailable' });
        expect(body.usage.map((u) => u.name)).not.toContain('connections'); expect(JSON.stringify(body)).not.toMatch(/private@example|provider token/);
    });
    it('bounds a stalled internal read instead of leaving the monitor request pending forever', async () => {
        vi.useFakeTimers(); const { env } = config(); env.QUOTA.get = () => ({ fetch: () => new Promise(() => {}) });
        const pending = betaFetch(request(), env); await vi.advanceTimersByTimeAsync(5001);
        const response = await pending; expect(response.status).toBe(503); expect((await response.json()).storage.quota).toBe('unavailable');
    });
    it('cancels oversized internal responses without reflecting their contents', async () => {
        const { env } = config(); let cancelled = false;
        env.QUOTA.get = () => ({ fetch: async () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('private'.repeat(2000))); }, cancel() { cancelled = true; } })) });
        const response = await betaFetch(request(), env), body = await response.json();
        expect(response.status).toBe(503); expect(body.storage.quota).toBe('unavailable'); expect(JSON.stringify(body)).not.toContain('private'); expect(cancelled).toBe(true);
    });
});

describe('actual DO health reads do not spend or reset application state', () => {
    it.each([true, false])('reports actual instance review outcomes (provider success: %s) without health probes sending text', async (success) => {
        const { env } = config();
        Object.assign(env, AI_QUALIFIED, { HANGOUT_AI_MODERATION: 'review', OPENAI_API_KEY: 'synthetic-provider-key' });
        const fixture = { model: 'test-moderation', results: [{ flagged: false,
            categories: Object.fromEntries(AI_CATEGORIES.map((c) => [c, false])),
            category_scores: Object.fromEntries(AI_CATEGORIES.map((c) => [c, 0.01])) }] };
        const provider = vi.fn(async () => success ? Response.json(fixture) : new Response('private provider error', { status: 503 }));
        vi.stubGlobal('fetch', provider);
        const lobbyState = state([['beta-initialized', true], ['net', { lock: 'off' }]]);
        const lobby = new HangoutLobby(lobbyState, env); await lobby.ready;
        env.LOBBY = { idFromName: name => name, get: () => lobby };
        await lobby.aiModerator.review({ text: 'Synthetic public test only' });
        const before = structuredClone(lobbyState.values); lobbyState.storage.put.mockClear();
        for (let i = 0; i < 2; i++) {
            const body = await (await betaFetch(request(), env)).json();
            expect(body.features.ai).toMatchObject({ enabled: true, configured: true, state: success ? 'ready' : 'degraded',
                currentInstance: { checked: success ? 1 : 0, flagged: 0, failed: success ? 0 : 1, skipped: 0, pending: 0 } });
            expect(body.service.reasons.includes('ai-unavailable')).toBe(!success);
            expect(body.providerChecks).toBe('not-performed');
            expect(JSON.stringify(body)).not.toMatch(/Synthetic public test|synthetic-provider-key|private provider error/);
        }
        expect(provider).toHaveBeenCalledTimes(1);
        expect(lobbyState.values).toEqual(before); expect(lobbyState.storage.put).not.toHaveBeenCalled();
    });
    it('allows only bounded numeric runtime outcomes and makes no durable-success claim', async () => {
        const { env, binding } = config();
        env.LOBBY = binding({ storage: 'ok', lock: 'off', shield: false, lockAuto: false, evidenceStorage: 'ready',
            quota: { day: today(), used: 1, limit: 40000 }, ai: { ...aiHealth(env), currentInstance: { checked: 'private message', failed: -1, pending: 0, secret: OPS } } });
        const body = await (await betaFetch(request(), env)).json();
        expect(body.features.ai.currentInstance).toBeNull();
        expect(JSON.stringify(body)).not.toMatch(/private message|ops-health-test-key/);
    });
    it('leaves admitted-session records, connection allowances, reports and abuse unchanged after normal wake', async () => {
        const { env } = config();
        const lobbyState = state([['beta-initialized', true], ['net', { lock: 'off', budget: { day: today(), requests: 17 } }], ['ai-usage', { day: today(), used: 4 }]]);
        const quotaState = state([[`c:${today()}`, 9]]), registryState = state();
        const record = { v: 1, sid: 'session-health-12345678', createdAt: Date.now(), exp: Date.now() + 3600000, version: '1', revoked: false, pending: false, attempt: 0, retryAt: 0, rooms: [] };
        registryState.values.set(`session:${record.sid}`, record);
        const lobby = new HangoutLobby(lobbyState, env), quota = new HangoutQuota(quotaState, env), registry = new BetaSessions(registryState, env);
        await lobby.ready;
        const namespace = (object) => ({ idFromName: (name) => name, get: () => object });
        env.LOBBY = namespace(lobby); env.QUOTA = namespace(quota); env.BETA_SESSIONS = namespace(registry);
        lobbyState.values.set('abuse', { marker: 'existing daily allowance' });
        const stores = [lobbyState, quotaState, registryState], before = stores.map((s) => structuredClone(s.values));
        stores.forEach((s) => { s.storage.put.mockClear(); s.storage.delete.mockClear(); });
        for (let i = 0; i < 3; i++) expect((await betaFetch(request(), env)).status).toBe(200);
        stores.forEach((s, i) => { expect(s.values).toEqual(before[i]); expect(s.storage.put).not.toHaveBeenCalled(); expect(s.storage.delete).not.toHaveBeenCalled(); });
        expect(lobby.engine._debug.conns.size).toBe(0); expect(lobby.engine._debug.channels.size).toBe(1); expect(registryState.values.size).toBe(1); expect(quotaState.values.get(`c:${today()}`)).toBe(9);
    });
    it('reports corrupt quota/registry storage as unavailable without resetting it', async () => {
        const { env } = config(), quotaState = state([[`c:${today()}`, 'broken']]), registryState = state([['session:invalid', { private: 'message' }]]);
        const quota = new HangoutQuota(quotaState, env), registry = new BetaSessions(registryState, env);
        const internal = new Request('https://ops' + INTERNAL_HEALTH_PATH);
        expect((await quota.fetch(internal)).status).toBe(503); expect((await registry.fetch(internal)).status).toBe(503);
        expect(quotaState.values.get(`c:${today()}`)).toBe('broken'); expect(registryState.values.size).toBe(1);
        expect(quotaState.storage.put).not.toHaveBeenCalled(); expect(registryState.storage.put).not.toHaveBeenCalled();
    });
    it('describes old-day allowances as a new period without mutating or resetting the stored record', () => {
        const stored = { day: '2025-01-01', used: 99 }; expect(dailyUsage(stored, 'used')).toEqual({ day: today(), used: 0 }); expect(stored.used).toBe(99);
        expect(aiHealth({ ...AI_QUALIFIED, HANGOUT_AI_MODERATION: 'review', OPENAI_API_KEY: 'configured', HANGOUT_AI_DAILY_LIMIT: '10' }, { day: today(), used: 10 })).toMatchObject({ state: 'capped', quota: { used: 10, limit: 10 } });
        expect(aiHealth({ ...AI_QUALIFIED, HANGOUT_AI_MODERATION: 'review', OPENAI_API_KEY: 'configured' }, { day: '2099-01-01', used: 1 }).quota).toBeNull();
    });
});

describe('mandatory private-report health', () => {
    const selected = { type: 'private-report', v: 1, request: 'N'.repeat(24), kind: 'message',
        target: 'pReportedHealth', claimedName: 'ClaimedHealthName',
        excerpt: 'Selected synthetic allegation health sentinel', reason: 'Selected synthetic reason health sentinel', consent: true };
    // Trusted queue input normally assembled by Room after current membership
    // checks. This fixture does not grant a production visitor or staff role.
    const provenance = { reporterRef: 'S'.repeat(43), roomRef: 'R'.repeat(43), reporterConnection: 'pReporterHealth',
        targetConnection: selected.target, targetSessionRef: 'T'.repeat(43), targetMembership: 'live' };

    async function actualHealth(extra = []) {
        const { env } = config(), provider = vi.fn(); vi.stubGlobal('fetch', provider);
        const lobbyState = state([['beta-initialized', true], ['net', { lock: 'off', budget: { day: today(), requests: 17 } }],
            ['ai-usage', { day: today(), used: 4 }], ...extra]);
        const quotaState = state([[`c:${today()}`, 9]]), registryState = state();
        const lobby = new HangoutLobby(lobbyState, env), quota = new HangoutQuota(quotaState, env), registry = new BetaSessions(registryState, env);
        await lobby.ready;
        const namespace = object => ({ idFromName: name => name, get: () => object });
        env.LOBBY = namespace(lobby); env.QUOTA = namespace(quota); env.BETA_SESSIONS = namespace(registry);
        return { env, lobby, lobbyState, stores: [lobbyState, quotaState, registryState], provider };
    }

    async function readOnlyProbe(h, ids = []) {
        const before = h.stores.map(s => ({ values: structuredClone(s.values), puts: s.storage.put.mock.calls.length,
            deletes: s.storage.delete.mock.calls.length }));
        const network = structuredClone(h.lobby.engine.snapshot());
        const response = await betaFetch(request(), h.env), text = await response.text(), body = JSON.parse(text);
        h.stores.forEach((s, i) => {
            expect(s.values).toEqual(before[i].values);
            expect(s.storage.put).toHaveBeenCalledTimes(before[i].puts);
            expect(s.storage.delete).toHaveBeenCalledTimes(before[i].deletes);
        });
        expect(h.lobby.engine.snapshot()).toEqual(network);
        expect(h.provider).not.toHaveBeenCalled();
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(response.headers.has('Set-Cookie')).toBe(false);
        expect(body.storageCheck).toBe('read-only'); expect(body.providerChecks).toBe('not-performed');
        expect(body.features.ai.enabled).toBe(false); expect(body.features.turn.enabled).toBe(false);
        expect(body.service.reasons).not.toContain('ai-unavailable');
        for (const secret of [selected.excerpt, selected.reason, selected.claimedName, selected.request,
            ...Object.values(provenance), OPS, INVITE, SECRET, 'staff@example.test', ...ids]) expect(text).not.toContain(secret);
        return { response, body };
    }

    function selectivePrivateWriteFailure(h) {
        let failing = true;
        const put = h.lobbyState.storage.put.getMockImplementation();
        h.lobbyState.storage.put.mockImplementation(async (key, value) => {
            if (failing && key === 'private-reports-v1') throw Error('Synthetic private evidence write detail');
            return put(key, value);
        });
        return () => { failing = false; };
    }

    it('reports corrupt private queue restore unavailable without exposing or changing the stored allegation', async () => {
        const corrupt = { v: 1, reports: [{ excerpt: selected.excerpt, roomRef: provenance.roomRef }], receipts: [] };
        const h = await actualHealth([['private-reports-v1', corrupt]]);
        expect(h.lobby.privateReportQueue.status().storage).toBe('unavailable');
        expect(h.lobby.privateReportState.storage).toBe('unavailable'); expect(h.lobby.evidenceStorage).toBe('ready');
        const { response, body } = await readOnlyProbe(h);
        expect(response.status).toBe(503);
        expect(body.service).toMatchObject({ state: 'unavailable', reasons: expect.arrayContaining(['lobby-unavailable']) });
        expect(body.storage.lobby).toBe('unavailable');
        expect(h.lobbyState.values.get('private-reports-v1')).toEqual(corrupt);
    });

    it('reports a selective required private write failure unavailable and becomes ready only after durable retry', async () => {
        const h = await actualHealth();
        expect((await readOnlyProbe(h)).body.service.state).toBe('ready');
        const recoverWrites = selectivePrivateWriteFailure(h);
        const failed = await h.lobby.privateReportQueue.submit(selected, provenance);
        expect(failed).toMatchObject({ ok: false, status: 503 });
        await h.lobby.refreshPrivateReports(false);
        expect(h.lobby.privateReportQueue.status().storage).toBe('unavailable');
        expect(h.lobby.privateReportState.storage).toBe('unavailable'); expect(h.lobby.evidenceStorage).toBe('ready');
        const failedHealth = await readOnlyProbe(h);
        expect(failedHealth.response.status).toBe(503);
        expect(failedHealth.body.service).toMatchObject({ state: 'unavailable', reasons: expect.arrayContaining(['lobby-unavailable']) });
        expect(h.lobbyState.values.has('private-reports-v1')).toBe(false);
        recoverWrites();
        const saved = await h.lobby.privateReportQueue.submit(selected, provenance);
        expect(saved).toMatchObject({ ok: true, duplicate: false, status: 'pending' });
        expect(h.lobbyState.values.get('private-reports-v1').reports[0].excerpt).toBe(selected.excerpt);
        await h.lobby.refreshPrivateReports(false);
        const recovered = await readOnlyProbe(h, [saved.id]);
        expect(recovered.response.status).toBe(200);
        expect(recovered.body.service).toEqual({ state: 'ready', reasons: [] });
        expect(recovered.body.features.ai.state).toBe('disabled');
    });

    it('reports failed private TTL pruning unavailable without health silently retrying or erasing evidence', async () => {
        vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-19T10:00:00Z'));
        const h = await actualHealth(), saved = await h.lobby.privateReportQueue.submit(selected, provenance);
        expect(saved.ok).toBe(true); await h.lobby.refreshPrivateReports(false);
        vi.setSystemTime(Date.now() + PRIVATE_REPORT_LIMITS.ttlMs + 1);
        const recoverWrites = selectivePrivateWriteFailure(h);
        await h.lobby.refreshPrivateReports(false);
        expect(h.lobby.privateReportQueue.status().storage).toBe('unavailable');
        expect(h.lobby.privateReportState.storage).toBe('unavailable'); expect(h.lobby.evidenceStorage).toBe('ready');
        expect(h.lobbyState.values.get('private-reports-v1').reports[0].excerpt).toBe(selected.excerpt);
        const failedHealth = await readOnlyProbe(h, [saved.id]);
        expect(failedHealth.response.status).toBe(503);
        expect(failedHealth.body.service.state).toBe('unavailable');
        recoverWrites();
        await h.lobby.refreshPrivateReports(false);
        expect(h.lobbyState.values.get('private-reports-v1')).toEqual({ v: 1, reports: [], receipts: [] });
        const recovered = await readOnlyProbe(h, [saved.id]);
        expect(recovered.response.status).toBe(200);
        expect(recovered.body.service).toEqual({ state: 'ready', reasons: [] });
    });
});
