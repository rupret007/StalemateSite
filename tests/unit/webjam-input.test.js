import { afterEach, expect, it, vi } from 'vitest';
import { WebJoinSession } from '../../join/session.js';
import { RELAY_IPS } from '../../join/policy.js';

// The fixture delivers its own offer and authorization. Test the actual
// session's track, permission and teardown behavior without using a device.
vi.mock('../../join/crypto.js', () => ({
    open: (_invite, offer) => offer,
    validateOffer: (_invite, offer) => offer,
    seal: (_invite, answer) => answer,
    sdpFingerprint: () => 'fixture-pin',
    enrollmentProof: () => 'fixture-proof'
}));

const sdp = `v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\na=candidate:1 1 UDP 1 ${RELAY_IPS[0]} 22124 typ relay\r\n`;

class TestPeer extends EventTarget {
    static async generateCertificate() { return {}; }
    iceGatheringState = 'complete';
    close = vi.fn();
    async setRemoteDescription() {}
    addTrack() {}
    async createAnswer() { return { sdp }; }
    async setLocalDescription(description) { this.localDescription = description; }
}

class TestInput extends EventTarget {
    kind = 'audio';
    readyState = 'live';
    enabled = true;
    stop() { this.readyState = 'ended'; }
    disconnect() {
        this.stop();
        this.dispatchEvent(new Event('ended'));
    }
}

const sessions = [];
afterEach(() => {
    for (const session of sessions.splice(0)) session.close();
    vi.unstubAllGlobals();
});

function guest({ ended = false, autoAuthorize = false, offerSdp = sdp } = {}) {
    vi.stubGlobal('RTCPeerConnection', TestPeer);
    const getUserMedia = vi.fn(() => { throw new Error('A new capture needs the guest to choose Join again.'); });
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    const input = new TestInput();
    if (ended) input.stop();
    const onStatus = vi.fn(), onError = vi.fn();
    const session = new WebJoinSession({
        origin: 'https://fixture.example.test', invite: {}, onError, onStatus,
        stream: { getAudioTracks: () => [input], getTracks: () => [input] }
    });
    sessions.push(session);
    session.mailbox.receive = async () => ({ sdp: offerSdp });
    session.mailbox.credentials = async () => ({ iceServers: [], expiresAt: Date.now() + 60000, quotaBytes: 65536 });
    let proofSent;
    const awaitingHost = new Promise(resolve => { proofSent = resolve; });
    const channel = new EventTarget();
    const authorize = () => channel.dispatchEvent(Object.assign(new Event('message'), { data: 'authorized' }));
    Object.assign(channel, {
        label: 'webjoin-enrollment', ordered: true, maxRetransmits: null, maxPacketLifeTime: null,
        readyState: 'open', close: vi.fn(),
        send() {
            proofSent();
            if (autoAuthorize) queueMicrotask(authorize);
        }
    });
    const fixture = { session, input, onStatus, onError, getUserMedia, awaitingHost, authorize };
    session.mailbox.send = async (kind, answer) => {
        if (kind === 'answer') fixture.answer = answer;
        fixture.peer = session.pc;
        fixture.peer.dispatchEvent(Object.assign(new Event('datachannel'), { channel }));
    };
    return fixture;
}

function expectInputFailure(fixture, rejected) {
    const feedback = [rejected?.message, ...fixture.onError.mock.calls.map(([error]) => error.message)].join(' ');
    expect(feedback).toMatch(/microphone/i);
    expect(feedback).toMatch(/reconnect|join again|rejoin/i);
    expect(fixture.session.authorized).toBe(false);
    expect(fixture.session.controller.signal.aborted).toBe(true);
    expect(fixture.getUserMedia).not.toHaveBeenCalled();
}

it('declines a checked microphone that already ended before the guest handed it to Web Join', async () => {
    const fixture = guest({ ended: true, autoAuthorize: true });
    const rejected = await fixture.session.join().then(() => null, error => error);
    expectInputFailure(fixture, rejected);
    expect(fixture.onStatus).not.toHaveBeenCalledWith(expect.stringMatching(/^Connected/));
});

it('ends pending enrollment when the guest input disconnects before the host grants access', async () => {
    const fixture = guest();
    const joined = fixture.session.join().then(() => null, error => error);
    await fixture.awaitingHost;
    expect(fixture.input.enabled).toBe(false);
    fixture.input.disconnect();
    // The host response may already be queued when input capture ends.
    fixture.authorize();
    expectInputFailure(fixture, await joined);
    expect(fixture.onError).toHaveBeenCalledTimes(1);
    expect(fixture.peer.close).toHaveBeenCalledTimes(1);
    expect(fixture.onStatus).not.toHaveBeenCalledWith(expect.stringMatching(/^Connected/));
});

it('does not enable an ended microphone when authorization beats the queued ended event', async () => {
    const fixture = guest();
    const joined = fixture.session.join().then(() => null, error => error);
    await fixture.awaitingHost;
    fixture.input.stop();
    fixture.authorize();
    expectInputFailure(fixture, await joined);
    expect(fixture.input.enabled).toBe(false);
    expect(fixture.onStatus).not.toHaveBeenCalledWith(expect.stringMatching(/^Connected/));
});

it('ends an authorized call once when the local microphone disappears', async () => {
    const fixture = guest({ autoAuthorize: true });
    await fixture.session.join();
    expect(fixture.session.authorized).toBe(true);
    expect(fixture.input.enabled).toBe(true);
    fixture.input.disconnect();
    fixture.input.dispatchEvent(new Event('ended'));
    expectInputFailure(fixture);
    expect(fixture.onError).toHaveBeenCalledTimes(1);
    expect(fixture.peer.close).toHaveBeenCalledTimes(1);
});

it('ordinary leave releases the microphone without an unplug error or another permission request', async () => {
    const fixture = guest({ autoAuthorize: true });
    await fixture.session.join();
    fixture.session.close();
    fixture.input.dispatchEvent(new Event('ended'));
    expect(fixture.input.readyState).toBe('ended');
    expect(fixture.peer.close).toHaveBeenCalledTimes(1);
    expect(fixture.onError).not.toHaveBeenCalled();
    expect(fixture.getUserMedia).not.toHaveBeenCalled();
});

it.each([false, true])('matches relay support in the validated host offer (reviewed allocation: %s)', async supportsAllocation => {
    const relay = 'a=candidate:2 1 UDP 2 104.30.148.28 42000 typ relay\r\n';
    const offerSdp = supportsAllocation ? sdp + relay : sdp;
    const fixture = guest({ autoAuthorize: true, offerSdp });
    class AllocatedPeer extends TestPeer {
        async createAnswer() { return { sdp: sdp + relay }; }
    }
    vi.stubGlobal('RTCPeerConnection', AllocatedPeer);
    await fixture.session.join();
    expect(fixture.answer.sdp).toContain(RELAY_IPS[0]);
    expect(fixture.answer.sdp.includes(relay)).toBe(supportsAllocation);
    expect(fixture.session.authorized).toBe(true);
});

it('holds outbound music silent after a transient disconnect until an explicit resume', async () => {
 const f=guest({autoAuthorize:true});
 await f.session.join();
 expect(f.input.enabled).toBe(true);
 for (const state of ['disconnected','connected']) {
   f.peer.connectionState=state;
   f.peer.dispatchEvent(new Event('connectionstatechange'));
 }
 expect(f.session.authorized).toBe(true);
 expect(f.input.enabled).toBe(false);
});

it('leaves an interrupted music input silent when its source comes back', async () => {
 const f=guest({autoAuthorize:true});
 await f.session.join();
 expect(f.input.enabled).toBe(true);
 f.input.muted=true;
 f.input.dispatchEvent(new Event('mute'));
 f.input.muted=false;
 f.input.dispatchEvent(new Event('unmute'));
 expect(f.session.authorized).toBe(true);
 expect(f.input.enabled).toBe(false);
});

it('blocks premature unmute and preserves user mute across recovery', async () => {
 const f=guest();
 const joining=f.session.join();
 await f.awaitingHost;
 expect(f.session.setMusicMuted(false)).toBe(false);
 expect(f.input.enabled).toBe(false);
 f.authorize(); await joining;
 expect(f.input.enabled).toBe(true);
 expect(f.session.setMusicMuted(true)).toBe(true);
 expect(f.input.enabled).toBe(false);
 for (const state of ['disconnected','connected']) {
   f.peer.connectionState=state;
   f.peer.dispatchEvent(new Event('connectionstatechange'));
   expect(f.input.enabled).toBe(false);
 }
 expect(f.session.setMusicMuted(false)).toBe(true);
 expect(f.input.enabled).toBe(true);
 f.session.close();
 expect(f.session.setMusicMuted(false)).toBe(false);
 expect(f.input.readyState).toBe('ended');
});
it('never enables while disconnected and allows deliberate resume afterwards', async () => {
 const f=guest({autoAuthorize:true});
 await f.session.join();
 f.peer.connectionState='disconnected';
 f.peer.dispatchEvent(new Event('connectionstatechange'));
 expect(f.session.setMusicMuted(false)).toBe(false);
 expect(f.input.enabled).toBe(false);
 f.peer.connectionState='connected';
 f.peer.dispatchEvent(new Event('connectionstatechange'));
 expect(f.input.enabled).toBe(false);
 expect(f.session.setMusicMuted(false)).toBe(true);
 expect(f.input.enabled).toBe(true);
});

it('keeps an interruption latched through late host authorization', async () => {
    const f = guest();
    const joining = f.session.join();
    await f.awaitingHost;
    for (const state of ['disconnected', 'connected']) {
        f.peer.connectionState = state;
        f.peer.dispatchEvent(new Event('connectionstatechange'));
    }
    f.authorize();
    await joining;
    expect(f.session.musicState()).toBe('interrupted');
    expect(f.input.enabled).toBe(false);
});

it('wakes an idle source only on request and times out safely', async () => {
    const f = guest({ autoAuthorize: true });
    await f.session.join();
    vi.useFakeTimers();
    try {
        f.session.setMusicMuted(true);
        f.input.muted = true;
        f.input.dispatchEvent(new Event('mute'));
        expect(f.input.enabled).toBe(false);
        expect(f.session.setMusicMuted(false)).toBe(true);
        expect(f.session.musicState()).toBe('waking');
        expect(f.input.enabled).toBe(true);
        vi.advanceTimersByTime(4001);
        expect(f.input.enabled).toBe(false);
        f.input.muted = false;
        f.input.dispatchEvent(new Event('unmute'));
        expect(f.input.enabled).toBe(false);
        expect(f.session.setMusicMuted(false)).toBe(true);
        expect(f.input.enabled).toBe(true);
    } finally { vi.useRealTimers(); }
});

it('shows interval energy independently and discards stale audio samples on mute', async () => {
    const f = guest({ autoAuthorize: true });
    await f.session.join();
    const readings = [];
    f.session.onSignal = levels => readings.push(levels);
    const stats = (t, energy) => f.session._signals([
        { type: 'media-source', kind: 'audio', totalSamplesDuration: t, totalAudioEnergy: energy },
        { type: 'inbound-rtp', kind: 'audio', audioLevel: 0.02 }
    ]);
    stats(1, 2);
    stats(2, 3);
    stats(3, 3);
    f.session.setMusicMuted(true);
    stats(4, 4);
    f.session.setMusicMuted(false);
    stats(5, 5);
    expect(readings.map(v => v.input)).toEqual([null, true, false, null, null]);
    expect(readings.every(v => v.mix)).toBe(true);
});
