// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { mountGameNightCall } from '../../r/45662413410ed051/lobby/game-night-call.mjs';

const html = readFileSync(new URL('../../r/45662413410ed051/lobby/index.html', import.meta.url), 'utf8');
let fixture;
afterEach(() => {
    fixture?.mount.setRoom(null);
    fixture?.dom.window.close();
    fixture = null;
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

function call() {
    const dom = new JSDOM(html, { url: 'https://fixture.test/' });
    const { window } = dom;
    const { document } = window;
    const frames = [];
    let connection, peer;
    class Peer {
        constructor() { peer = this; }
        transceivers = [];
        getTransceivers() { return this.transceivers; }
        close() {}
    }
    class Socket extends window.EventTarget {
        static OPEN = 1;
        static CLOSING = 2;
        readyState = Socket.OPEN;
        constructor() { super(); connection = this; }
        send(text) { frames.push(JSON.parse(text)); }
        close() { this.readyState = Socket.CLOSING; }
    }
    vi.stubGlobal('window', window);
    vi.stubGlobal('location', window.location);
    Object.defineProperty(window, 'RTCPeerConnection', { value: Peer });
    vi.stubGlobal('RTCPeerConnection', Peer);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
    vi.stubGlobal('WebSocket', Socket);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ protocol: 'game-night-media.v1', ticket: 'm' + 'a'.repeat(32) })));
    const entryNotice = vi.fn();
    const mount = mountGameNightCall(document.querySelector('#game-night-call'), document.querySelector('[data-call-toggle]'), { entryNotice });
    mount.setRoom({ room: '#room-fixture', ref: 'b'.repeat(32), actor: 'synthetic-peer', hangOut: true });
    const deliver = frame => connection.dispatchEvent(new window.MessageEvent('message', { data: JSON.stringify(frame) }));
    const roster = (tracks = {}, peers = []) =>
        deliver({ t: 'media-room', version: 1, peers, cameraAllowed: true, canManageCamera: true, tracks });
    const track = kind => new class extends window.EventTarget {
        kind = kind;
        readyState = 'live';
        stop = vi.fn(() => { this.readyState = 'ended'; });
    }();
    fixture = { dom, mount, frames, entryNotice, track, roster, deliver, peer: () => peer, opened: () => !!connection };
    return fixture;
}

describe('call device entry carries an explicit camera age declaration', () => {
    it('stops an unexpected video track and keeps the selected microphone available', async () => {
        const f = call();
        const microphone = f.track('audio'), camera = f.track('video');
        const selection = f.mount.joinWithDevices(Promise.resolve([microphone, camera]), { manageCamera: true });
        expect(selection).toEqual({ isCurrent: expect.any(Function) });
        expect(selection.isCurrent('audio')).toBe(true);
        await vi.waitFor(() => expect(f.opened()).toBe(true));
        f.roster();
        expect(camera.stop).toHaveBeenCalledOnce();
        expect(microphone.stop).not.toHaveBeenCalled();
        expect(f.entryNotice).toHaveBeenCalledWith(expect.stringContaining('Camera stayed off'));
        expect(f.frames).toEqual([{ version: 1, action: 'tracks', audio: true, video: false, adult18: false }]);
    });

    it('discards a late camera track when the user leaves the confirmed room', async () => {
        const f = call();
        const camera = f.track('video');
        let completeCapture;
        const pendingCapture = new Promise(resolve => { completeCapture = resolve; });
        const selection = f.mount.joinWithDevices(pendingCapture, { adult18: true });
        expect(selection).toEqual({ isCurrent: expect.any(Function) });
        expect(selection.isCurrent('video')).toBe(true);
        await vi.waitFor(() => expect(f.opened()).toBe(true));
        f.roster();
        f.mount.setRoom({ room: '#different-room', ref: 'c'.repeat(32), actor: 'synthetic-peer', hangOut: true });
        expect(selection.isCurrent('video')).toBe(false);
        completeCapture([camera]);
        await vi.waitFor(() => expect(camera.stop).toHaveBeenCalledOnce());
        expect(f.frames).toEqual([]);
    });

    it('passes a checked camera declaration with the selected video track', async () => {
        const f = call();
        const camera = f.track('video');
        const selection = f.mount.joinWithDevices(Promise.resolve([camera]), { adult18: true });
        expect(selection).toEqual({ isCurrent: expect.any(Function) });
        expect(selection.isCurrent('video')).toBe(true);
        await vi.waitFor(() => expect(f.opened()).toBe(true));
        f.roster();
        expect(camera.stop).not.toHaveBeenCalled();
        expect(f.frames).toEqual([{ version: 1, action: 'tracks', audio: false, video: true, adult18: true }]);
    });
});

describe('an interrupted call preserves call controls for the same room', () => {
    it('stops capture and offers a deliberate rejoin only for the original room instance', async () => {
        const f = call();
        const microphone = f.track('audio');
        const toggle = f.dom.window.document.querySelector('[data-call-toggle]');
        const room = { room: '#room-fixture', ref: 'b'.repeat(32), actor: 'returning-peer', hangOut: true };
        f.mount.joinWithDevices(Promise.resolve([microphone]));
        await vi.waitFor(() => expect(f.opened()).toBe(true));
        f.roster();
        expect(toggle.textContent).toBe('Call joined');

        f.mount.markInterrupted();
        f.mount.setRoom(null);
        expect(microphone.stop).toHaveBeenCalledOnce();

        f.mount.setRoom(room);
        expect(toggle.textContent).toBe('Rejoin call');
        expect(f.frames.filter(frame => frame.action === 'tracks')).toHaveLength(1);

        f.mount.setRoom({ ...room, ref: 'c'.repeat(32) });
        expect(toggle.textContent).not.toBe('Rejoin call');
        f.mount.setRoom(room);
        expect(toggle.textContent).not.toBe('Rejoin call');
    });
});

describe('remote camera attachment', () => {
    const participant = { id: 'fixture-peer', nick: 'Camera peer', audio: false };
    const cameraOn = { ...participant, video: true };
    const cameraOff = { ...participant, video: false };

    async function joinedCall() {
        const f = call();
        vi.stubGlobal('MediaStream', class {
            constructor(tracks) { this.tracks = tracks; }
            getVideoTracks() { return this.tracks.filter(track => track.kind === 'video'); }
        });
        f.mount.joinWithDevices(Promise.resolve([]));
        await vi.waitFor(() => expect(f.opened()).toBe(true));
        f.roster({}, [cameraOff]);
        const video = f.dom.window.document.querySelector('[data-call-peers] video');
        video.play = vi.fn().mockResolvedValue(undefined);
        const track = f.track('video');
        track.muted = true;
        f.peer().transceivers = [{ currentDirection: 'recvonly', receiver: { track } }];
        vi.useFakeTimers();
        return { f, video, track };
    }

    it('attaches a negotiated receiver when the browser never delivers its track event', async () => {
        const { f, video, track } = await joinedCall();
        f.roster({}, [cameraOn]);
        await vi.advanceTimersByTimeAsync(1799);
        expect(video.srcObject).toBeUndefined();
        await vi.advanceTimersByTimeAsync(1);
        expect(video.srcObject.getVideoTracks()).toEqual([track]);
        expect(video.play).toHaveBeenCalledOnce();
    });

    it('still renders the first unmuted frame without waiting for the recovery timer', async () => {
        const { f, video, track } = await joinedCall();
        f.peer().ontrack({ track });
        f.roster({}, [cameraOn]);
        expect(video.srcObject).toBeUndefined();
        track.muted = false;
        track.dispatchEvent(new f.dom.window.Event('unmute'));
        expect(video.srcObject.getVideoTracks()).toEqual([track]);
        expect(video.play).toHaveBeenCalledOnce();
    });

    it('rechecks a visible camera after the peer connects later than the first check', async () => {
        const { f, video, track } = await joinedCall();
        const peer = f.peer(), transceivers = peer.transceivers;
        peer.transceivers = [];
        f.roster({}, [cameraOn]);
        await vi.advanceTimersByTimeAsync(1800);
        expect(video.srcObject).toBeUndefined();
        peer.transceivers = transceivers;
        peer.connectionState = 'connected';
        peer.onconnectionstatechange();
        await vi.advanceTimersByTimeAsync(1800);
        expect(video.srcObject.getVideoTracks()).toEqual([track]);
    });

    it('checks again when a muted track arrives after an already-connected peer’s first check', async () => {
        const { f, video, track } = await joinedCall();
        const peer = f.peer(), transceivers = peer.transceivers;
        peer.connectionState = 'connected';
        peer.transceivers = [];
        f.roster({}, [cameraOn]);
        await vi.advanceTimersByTimeAsync(1800);
        expect(video.srcObject).toBeUndefined();
        peer.transceivers = transceivers;
        peer.ontrack({ track });
        await vi.advanceTimersByTimeAsync(1800);
        expect(video.srcObject.getVideoTracks()).toEqual([track]);
    });

    it('checks again after a late video answer without a track or connection-state event', async () => {
        const { f, video, track } = await joinedCall();
        const peer = f.peer(), transceivers = peer.transceivers;
        peer.connectionState = 'connected';
        peer.signalingState = 'have-local-offer';
        peer.transceivers = [];
        let finishDescription;
        const descriptionPending = new Promise(resolve => { finishDescription = resolve; });
        peer.setRemoteDescription = vi.fn(async () => {
            await descriptionPending;
            peer.transceivers = transceivers;
            peer.signalingState = 'stable';
        });
        f.roster({}, [cameraOn]);
        f.deliver({ t: 'media-signal', version: 1, from: participant.id, sdp: { type: 'answer' } });
        await vi.advanceTimersByTimeAsync(1800);
        expect(peer.setRemoteDescription).toHaveBeenCalledOnce();
        expect(video.srcObject).toBeUndefined();
        finishDescription();
        await vi.advanceTimersByTimeAsync(1800);
        expect(video.srcObject.getVideoTracks()).toEqual([track]);
    });

    it('cancels receiver recovery when the roster turns the remote camera off', async () => {
        const { f, video } = await joinedCall();
        f.roster({}, [cameraOn]);
        await vi.advanceTimersByTimeAsync(900);
        f.roster({}, [cameraOff]);
        await vi.advanceTimersByTimeAsync(1800);
        expect(video.hidden).toBe(true);
        expect(video.srcObject).toBeUndefined();
        expect(video.play).not.toHaveBeenCalled();
    });
});
