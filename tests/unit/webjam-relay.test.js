// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { gatherAnswerSDP } from '../../join/session.js';
import { candidateAllowed, policySdp, RELAY_IPS, validateCredentials } from '../../join/policy.js';

const relay = ip => 'a=candidate:1 1 udp 12 ' + ip + ' 50000 typ relay';
const privateHost = 'a=candidate:2 1 udp 11 192.168.2.55 7000 typ host';
const direct = 'a=candidate:3 1 udp 10 1.1.1.1 42000 typ srflx raddr 192.168.2.55 rport 7000';

function gathering(...lines) {
    return Object.assign(new EventTarget(), {
        iceGatheringState: 'gathering',
        localDescription: { sdp: ['v=0', ...lines, ''].join('\r\n') }
    });
}

afterEach(() => vi.useRealTimers());

it('accepts only reviewed allocations, preserving remote rejection and candidate limits', () => {
    for (const third of [136, 137, 144, 145, 146, 147, 148, 149, 150, 151]) {
        const line = relay('104.30.' + third + '.29');
        expect(candidateAllowed(line)).toBe(true);
        expect(candidateAllowed(line, [])).toBe(false);
        expect(candidateAllowed(line, RELAY_IPS, false)).toBe(false);
    }
    for (const ip of ['104.30.135.1', '104.30.138.1', '104.30.143.1', '104.30.152.1', '104.31.144.1', '104.30.148.256', '100.64.0.1', '127.0.0.1']) {
        expect(() => policySdp(direct + '\r\n' + relay(ip), { remote: true })).toThrow(/disallowed/);
    }
    expect(() => policySdp(direct + '\r\n' + privateHost, { remote: true })).toThrow(/disallowed/);
    expect(() => policySdp((relay(RELAY_IPS[0]) + '\r\n').repeat(33))).toThrow(/Too many/);
});

it('accepts the current STUN bundle while rejecting lookalikes and untrusted relay lists', () => {
    const bundle = url => ({
        client: 'web', ttl: 600, quota_bytes: 65536,
        iceServers: [
            { urls: ['stun:stun.cloudflare.com:3478', url] },
            { urls: 'turn:turn.cloudflare.com:3478?transport=udp', username: 'fixture', credential: 'fixture' }
        ]
    });
    const current = bundle('stun:stun.cloudflare.com:443');
    expect(validateCredentials(current, 0)).toEqual({ iceServers: current.iceServers, expiresAt: 600000, quotaBytes: 65536 });
    for (const url of ['stun:stun.cloudflare.com.example:443', 'stun:turn.cloudflare.com:443', 'stun:stun.cloudflare.com:444']) {
        expect(() => validateCredentials(bundle(url))).toThrow(/Untrusted/);
    }
    expect(() => validateCredentials({ ...current, allowed_relay_ips: ['104.30.144.1'] })).toThrow(/Untrusted/);
});

it('keeps gathering through the grace period, then signals a usable route without leaking local addresses', async () => {
    vi.useFakeTimers();
    const pc = gathering(privateHost);
    const result = gatherAnswerSDP(pc, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(3500);
    pc.localDescription.sdp += direct + '\r\n';
    pc.dispatchEvent(new Event('icecandidate'));
    const answer = await result;
    expect(answer).toContain('typ srflx raddr 0.0.0.0 rport 0');
    expect(answer).not.toMatch(/192\.168\.2\.55|typ host/);
    expect(vi.getTimerCount()).toBe(0);
});

it('never answers without a vetted path or after cancellation', async () => {
    const controller = new AbortController();
    await expect(gatherAnswerSDP(gathering(privateHost), controller.signal, { timeout: 0 })).rejects.toThrow(/No permitted/);
    const result = gatherAnswerSDP(gathering(direct), controller.signal);
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
});
