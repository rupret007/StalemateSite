// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { currentFragment, hostRequest, RehearsalBroker } from '../src/rehearsal.mjs';

const fragment = () => '#k=' + 'B'.repeat(42) + 'A&s=' + 'c'.repeat(64) + '&g=1&e=' + (Math.floor(Date.now() / 1000) + 500);
const join = (n = 0) => new Request('https://bridge/join', { method: 'POST',
    body: JSON.stringify({ sid: 'test-musician-1234-' + n, room: '#jam-one' }) });
const membership = scope => ({ LOBBY: { idFromName: name => name, get: () => ({
    fetch: async () => Response.json({ scope: scope() })
}) } });
describe('Isolated Jam room coordination', () => {
    it('requires an exact audience, fresh timestamp, non-browser signed upgrade and no query', async () => {
        const keys = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
        const fetch = vi.fn(() => new Response('ok'));
        const env = { BETA_SESSIONS: { get: () => ({ fetch }), idFromName: x => x },
            HANGOUT_REHEARSAL_PUBLIC_KEY: Buffer.from(await crypto.subtle.exportKey('raw', keys.publicKey)).toString('base64url') };
        const origin = 'https://music.example.test';
        const request = async (where, stamp, headers) => {
            const data = new TextEncoder().encode('webjam-host-v1\n' + origin + '\n' + stamp);
            const sig = Buffer.from(await crypto.subtle.sign('Ed25519', keys.privateKey, data)).toString('base64url');
            return hostRequest(new Request(where, { headers: { Authorization: 'Rehearsal ' + stamp + '.' + sig,
                Upgrade: 'websocket', ...headers } }), env);
        };
        const url = origin + '/_rehearsal/host';
        const now = Date.now();
        for (const invalid of [[url, now - 40000], [url, now + 40000], [url, now, { Origin: origin }],
            [url, now, { Upgrade: 'other' }], [url, now, { Authorization: 'forged' }],
            [url + '?edit', now], ['https://other.example.test/_rehearsal/host', now]]) {
            expect((await request(...invalid)).status).toBe(403);
        }
        expect(fetch).not.toHaveBeenCalled();
        expect((await request(url, now)).status).toBe(200);
        expect(fetch).toHaveBeenCalledWith('https://bridge/host', { headers: { Upgrade: 'websocket', 'X-Bridge-Time': String(now) } });
    });
    it('accepts only a fresh, canonical private fragment', () => {
        const f = fragment();
        expect(currentFragment(f)).toBe(true);
        for (const value of [undefined, {}, 'http://wrong.test/' + f, f + '&user=1', f.replace('g=1','g=2'),
            f.replace(/&s=.+&g=/, '&s=' + '0'.repeat(64) + '&g='), f.replace(/\d{10}$/, '1000000000'),
            f.replace(/\d{10}$/, '9000000000')]) expect(currentFragment(value)).toBe(false);
    });
    it('correlates one reply per seat, rejects other sockets and releases occupied slots on disconnect', async () => {
        const sent = [];
        const socket = { readyState: 1, send: item => sent.push(JSON.parse(item)) };
        const bridge = new RehearsalBroker({ getWebSockets: () => [socket] }, membership(() => 'a'.repeat(64)));
        const results = Array.from({ length: 8 }, (_, index) => bridge.fetch(join(index)));
        await vi.waitFor(() => expect(sent).toHaveLength(8));
        expect((await bridge.fetch(join(9))).status).toBe(429);
        expect(Object.keys(sent[0]).sort()).toEqual(['id', 'room', 'type']);
        const invite = fragment();
        await bridge.receive({}, JSON.stringify({ id: sent[0].id, invite }));
        await bridge.receive(socket, JSON.stringify({ id: sent[0].id, invite: 'https://other.example.test/' }));
        await bridge.receive(socket, JSON.stringify({ id: sent[1].id, invite, extra: 'never echo' }));
        bridge.disconnect(socket);
        const responses = await Promise.all(results);
        expect(responses.map(r => r.status)).toEqual([503, 200, 503, 503, 503, 503, 503, 503]);
        expect(responses[1].headers.get('Cache-Control')).toContain('no-store');
        expect(await responses[1].json()).toEqual({ invite });
        expect(bridge.seats.size).toBe(0);
    });
    it('denies before allocating, rechecks before disclosure and cancels leases on room or membership change', async () => {
        vi.useFakeTimers();
        try {
            let scope = null;
            const sent = [];
            const socket = { readyState: 1, send: raw => sent.push(JSON.parse(raw)) };
            const bridge = new RehearsalBroker({ getWebSockets: () => [socket] }, membership(() => scope));
            expect((await bridge.fetch(join())).status).toBe(403);
            expect(sent).toHaveLength(0);
            scope = 'a'.repeat(64);
            const denied = bridge.fetch(join());
            await vi.advanceTimersByTimeAsync(1);
            scope = 'b'.repeat(64);
            await bridge.receive(socket, JSON.stringify({ id: sent[0].id, invite: fragment() }));
            expect((await denied).status).toBe(403);
            expect(sent[1]).toEqual({ type: 'cancel', id: sent[0].id });
            expect((await bridge.fetch(join())).status).toBe(429);
            const valid = bridge.fetch(join(1));
            await vi.advanceTimersByTimeAsync(1);
            await bridge.receive(socket, JSON.stringify({ id: sent[2].id, invite: fragment() }));
            expect((await valid).status).toBe(200);
            await vi.advanceTimersByTimeAsync(20001);
            expect(sent[3]).toEqual({ type: 'renew', id: sent[2].id });
            scope = null;
            await vi.advanceTimersByTimeAsync(20001);
            expect(sent[4]).toEqual({ type: 'cancel', id: sent[2].id });
            expect(bridge.seats.size).toBe(0);
        } finally { vi.useRealTimers(); }
    });
    it('cancels late allocations and fails closed when the host is offline', async () => {
        vi.useFakeTimers();
        try {
            const socket = { readyState: 1, send: vi.fn() };
            const bridge = new RehearsalBroker({ getWebSockets: () => [socket] }, membership(() => 'b'.repeat(64)));
            const response = bridge.fetch(join());
            await vi.advanceTimersByTimeAsync(30001);
            expect((await response).status).toBe(504);
            expect(JSON.parse(socket.send.mock.calls[1][0]).type).toBe('cancel');
            socket.readyState = 3;
            expect((await bridge.fetch(join())).status).toBe(503);
        } finally { vi.useRealTimers(); }
    });
});
