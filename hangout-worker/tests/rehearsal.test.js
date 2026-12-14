// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { currentFragment, hostRequest, RehearsalBroker } from '../src/rehearsal.mjs';

const fragment = () => '#k=' + 'B'.repeat(42) + 'A&s=' + 'c'.repeat(64) + '&g=1&e=' + (Math.floor(Date.now() / 1000) + 500);
const join = new Request('https://bridge/join', { method: 'POST' });
describe('Private rehearsal coordination', () => {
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
    it('correlates one reply per owner, rejects other sockets and releases occupied slots on disconnect', async () => {
        const sent = [];
        const socket = { readyState: 1, send: item => sent.push(JSON.parse(item)) };
        const bridge = new RehearsalBroker({ getWebSockets: () => [socket] });
        const results = [bridge.fetch(join), bridge.fetch(join), bridge.fetch(join)];
        expect((await bridge.fetch(join)).status).toBe(429);
        expect(sent).toHaveLength(3);
        expect(Object.keys(sent[0]).sort()).toEqual(['id', 'type']);
        const invite = fragment();
        bridge.receive({}, JSON.stringify({ id: sent[0].id, invite }));
        bridge.receive(socket, JSON.stringify({ id: sent[0].id, invite: 'https://other.example.test/' }));
        bridge.receive(socket, JSON.stringify({ id: sent[1].id, invite, extra: 'never echo' }));
        bridge.disconnect(socket);
        const responses = await Promise.all(results);
        expect(responses.map(r => r.status)).toEqual([503, 200, 503]);
        expect(responses[1].headers.get('Cache-Control')).toContain('no-store');
        expect(await responses[1].json()).toEqual({ invite });
        expect(bridge.waiting.size).toBe(0);
    });
    it('cancels late allocations and fails closed when the host is offline', async () => {
        vi.useFakeTimers();
        try {
            const socket = { readyState: 1, send: vi.fn() };
            const bridge = new RehearsalBroker({ getWebSockets: () => [socket] });
            const response = bridge.fetch(join);
            await vi.advanceTimersByTimeAsync(30001);
            expect((await response).status).toBe(504);
            expect(JSON.parse(socket.send.mock.calls[1][0]).type).toBe('cancel');
            socket.readyState = 3;
            expect((await bridge.fetch(join)).status).toBe(503);
        } finally { vi.useRealTimers(); }
    });
});
