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

function call({ hangOut = true, lobbyPageHide = false } = {}) {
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
    const toggle = document.querySelector('[data-call-toggle]');
    const quickMic = document.querySelector('[data-call-quick-mic]');
    // The lobby registers its pagehide teardown before dynamically importing the call controller.
    if (lobbyPageHide) window.addEventListener('pagehide', () => mount.setRoom(null));
    const mount = mountGameNightCall(document.querySelector('#game-night-call'), toggle, { entryNotice, quickMic, jamTalk: document.querySelector('[data-jam-talk]'),
        jamPlay: document.querySelector('[data-jam-play-talk]'),
        jamSendOnly: document.querySelector('[data-jam-send-only]'), dismissMediaJoin: vi.fn() });
    mount.setRoom({ room: '#room-fixture', ref: 'b'.repeat(32), actor: 'synthetic-peer', hangOut });
    const deliver = frame => connection.dispatchEvent(new window.MessageEvent('message', { data: JSON.stringify(frame) }));
    const roster = (tracks = {}, peers = []) =>
        deliver({ t: 'media-room', version: 1, peers, cameraAllowed: true, canManageCamera: true, tracks });
    const track = kind => new class extends window.EventTarget {
        kind = kind;
        readyState = 'live';
        stop = vi.fn(() => { this.readyState = 'ended'; });
    }();
    const interrupt = () => connection.dispatchEvent(new window.Event('close'));
    fixture = { dom, mount, socket: () => connection, frames, entryNotice, track, roster, deliver, interrupt, peer: () => peer, opened: () => !!connection };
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

    it.each(['permission', 'microphone admission'])('cancels the entry camera while waiting for %s without losing room talk', async phase => {
        const f = call({ hangOut: false });
        const mic = f.track('audio'), video = f.track('video');
        let resolve;
        const capture = new Promise(done => { resolve = done; });
        const selection = f.mount.joinWithDevices(capture, { adult18: true });
        await vi.waitFor(() => expect(f.opened()).toBe(true));
        f.roster();
        if (phase === 'microphone admission') {
            resolve([mic, video]);
            await vi.waitFor(() => expect(f.frames).toHaveLength(1));
        }
        const adult = f.dom.window.document.querySelector('[data-call-adult]');
        expect(adult.checked).toBe(true);
        adult.click();
        expect(selection.isCurrent('video')).toBe(false);
        expect(selection.isCurrent('audio')).toBe(true);
        if (phase === 'permission') resolve([mic, video]);
        await vi.waitFor(() => expect(video.stop).toHaveBeenCalledOnce());
        f.roster({ audio: true });
        expect(mic.stop).not.toHaveBeenCalled();
        expect(adult.checked).toBe(false);
        expect(f.frames).toEqual([{ version: 1, action: 'tracks', audio: true, video: false, adult18: false }]);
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

describe('withdrawing camera confirmation while the microphone is live', () => {
    async function withMicrophone() {
        const f = call({ hangOut: false });
        const document = f.dom.window.document;
        const mic = f.track('audio');
        f.mount.joinWithDevices(Promise.resolve([mic]));
        await vi.waitFor(() => expect(f.opened()).toBe(true));
        f.roster();
        f.roster({ audio: true });
        document.querySelector('#game-night-call').scrollIntoView = vi.fn();
        document.querySelector('[data-call-toggle]').click();
        const adult = document.querySelector('[data-call-adult]');
        const camera = document.querySelector('[data-call-camera]');
        adult.click();
        expect(camera.disabled).toBe(false);
        return { f, mic, adult, camera };
    }

    it('discards late permission even if the box was checked again', async () => {
        const { f, mic, adult, camera } = await withMicrophone();
        const video = f.track('video');
        let allow;
        navigator.mediaDevices.getUserMedia.mockReturnValueOnce(new Promise(resolve => { allow = resolve; }));
        camera.click();
        expect(camera.textContent).toBe('Starting…');
        adult.click();
        expect(camera.textContent).toBe('Turn camera on');
        expect(camera.disabled).toBe(true);
        adult.click();
        allow({ getTracks: () => [video] });
        await vi.waitFor(() => expect(video.stop).toHaveBeenCalledOnce());
        expect(f.frames).toHaveLength(1);
        expect(mic.stop).not.toHaveBeenCalled();
        expect(camera.disabled).toBe(false);
    });

    async function cancelSentRequest() {
        const controls = await withMicrophone();
        const { f, adult, camera } = controls;
        const video = f.track('video');
        navigator.mediaDevices.getUserMedia.mockResolvedValueOnce({ getTracks: () => [video] });
        camera.click();
        await vi.waitFor(() => expect(f.frames.at(-1)).toMatchObject({ audio: true, video: true, adult18: true }));
        adult.click();
        expect(video.stop).toHaveBeenCalledOnce();
        expect(f.frames.at(-1)).toMatchObject({ action: 'tracks', audio: true, video: false, adult18: false });
        return { ...controls, video };
    }

    it('stops capture at once and ignores the delayed approval without muting the mic', async () => {
        const { f, mic, camera, video } = await cancelSentRequest();
        f.roster({ audio: true, video: true });
        expect(camera.getAttribute('aria-pressed')).toBe('false');
        f.roster({ audio: true });
        expect(camera.textContent).toBe('Turn camera on');
        expect(camera.disabled).toBe(true);
        expect(video.stop).toHaveBeenCalledOnce();
        expect(mic.stop).not.toHaveBeenCalled();
        expect(f.frames).toHaveLength(3);
    });

    it.each(['approved', 'refused'])('keeps a fresh request separate when the cancelled start is %s', async result => {
        const { f, mic, adult, camera } = await cancelSentRequest();
        const retry = f.track('video');
        const getTracks = vi.fn(() => [retry]);
        navigator.mediaDevices.getUserMedia.mockResolvedValueOnce({ getTracks });
        adult.click();
        camera.click();
        await vi.waitFor(() => expect(getTracks).toHaveBeenCalled());
        f.roster({ audio: true }, [{ id: 'fixture-peer', nick: 'Listener', audio: false, video: false }]);
        expect(f.frames).toHaveLength(3);
        if (result === 'approved') {
            f.roster({ audio: true, video: true });
            expect(camera.getAttribute('aria-pressed')).toBe('false');
            expect(f.frames).toHaveLength(3);
            f.roster({ audio: true });
        } else {
            f.deliver({ t: 'media-error', reason: 'tracks-unavailable' });
        }
        expect(f.frames).toHaveLength(4);
        expect(f.frames.at(-1)).toMatchObject({ audio: true, video: true, adult18: true });
        f.roster({ audio: true, video: true });
        expect(camera.textContent).toBe('Turn camera off');
        expect(retry.stop).not.toHaveBeenCalled();
        expect(mic.stop).not.toHaveBeenCalled();
    });
});

describe('an interrupted call preserves call controls for the same room', () => {
    it.each(['toolbar mic', 'panel mic', 'chat composer'])('handles focus on the %s when only the call drops', async control => {
        const f = call({ hangOut: control === 'panel mic' });
        const document = f.dom.window.document;
        const toggle = document.querySelector('[data-call-toggle]');
        const microphone = f.track('audio');
        f.mount.joinWithDevices(Promise.resolve([microphone]));
        await vi.waitFor(() => expect(f.opened()).toBe(true));
        f.roster();
        f.roster({ audio: true });

        const selectors = { 'toolbar mic': '[data-call-quick-mic]', 'panel mic': '[data-call-mic]', 'chat composer': '[data-text]' };
        const focused = document.querySelector(selectors[control]);
        if (control === 'chat composer') focused.value = 'Unsent room message';
        expect(focused.hidden).toBe(false);
        if (control !== 'chat composer') expect(focused.textContent).toBe('Mute mic');
        focused.focus();
        expect(document.activeElement === focused).toBe(true);

        f.interrupt();
        expect(microphone.stop).toHaveBeenCalledOnce();
        expect(toggle.textContent).toBe('Rejoin call');
        if (control === 'chat composer') {
            expect(document.activeElement === focused).toBe(true);
            expect(focused.value).toBe('Unsent room message');
        } else {
            expect(focused.hidden).toBe(true);
            expect(document.activeElement === toggle).toBe(true);
        }
    });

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

it('releases the live room microphone when the musician opens music', async () => {
    const f = call({ hangOut: false });
    const scope = { room: '#jam-test', actor: 'synthetic-peer', ref: 'b'.repeat(32), audioOnly: true, jamTalk: true };
    f.mount.setRoom({ ...scope, listenOnly: false });
    const mic = f.track('audio');
    f.mount.joinWithDevices(Promise.resolve([mic]));
    await vi.waitFor(() => expect(f.opened()).toBe(true));
    f.roster();
    f.roster({ audio: true });
    expect(mic.stop).not.toHaveBeenCalled();
    f.mount.setRoom(null);
    expect(mic.stop).toHaveBeenCalledOnce();
    f.mount.setRoom({ ...scope, listenOnly: true });
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
});

it('switches from a pending talk mic to listen-only and never restores capture implicitly', async () => {
    const f = call({ hangOut: false });
    const scope = { room: '#jam-test', actor: 'synthetic-peer', ref: 'b'.repeat(32), audioOnly: true, jamTalk: true };
    const find = name => f.dom.window.document.querySelector('[data-' + name + ']');
    f.mount.setRoom({ ...scope, listenOnly: false });
    let finish;
    const mic = f.track('audio');
    f.mount.joinWithDevices(new Promise(resolve => { finish = resolve; }));
    f.mount.setRoom({ ...scope, listenOnly: true });
    finish([mic]);
    await vi.waitFor(() => expect(mic.stop).toHaveBeenCalledOnce());
    expect(f.mount.joinWithDevices(Promise.resolve([]))).toBe(false);
    find('jam-talk').click();
    await vi.waitFor(() => expect(f.opened()).toBe(true));
    f.roster();
    expect(find('jam-talk').textContent).toBe('Stop hearing talk');
    for (const key of ['call-mic', 'call-camera', 'call-quick-mic']) {
        expect(find(key).hidden).toBe(true);
        find(key).click();
    }
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
    f.mount.setRoom({ ...scope, listenOnly: false });
    expect(find('jam-talk').textContent).toBe('Join talk muted');
    f.mount.setRoom(null);
    expect(find('jam-talk').hidden).toBe(true);
});

it('remembers a locally muted peer during a rejoin but never carries it to the next call', async () => {
    const f = call();
    const find = key => f.dom.window.document.querySelector('[data-' + key + ']');
    const member = { id: 'same-peer', nick: 'Phone', audio: true };
    f.mount.joinWithDevices(Promise.resolve([]));
    await vi.waitFor(() => expect(f.opened()).toBe(true));
    f.roster({}, [member]);
    const audio = () => find('call-peers').querySelector('audio');
    find('call-peers').querySelector('[aria-label="Mute for me · Phone"]').click();
    expect(audio().muted).toBe(true);
    f.roster({}, []);
    f.roster({}, [{ ...member, nick: 'NewName' }]);
    expect(audio().muted).toBe(true);
    expect(find('call-peers').querySelector('[aria-label="Unmute for me · NewName"]')).not.toBeNull();
    f.mount.setRoom({ room: '#another', ref: 'c'.repeat(32), actor: 'synthetic-peer', hangOut: true });
    f.mount.joinWithDevices(Promise.resolve([]));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => {
        f.roster({}, [member]);
        expect(audio()?.muted).toBe(false);
    });
});

it('keeps Stop hearing talk available when autoplay stays blocked after retry', async () => {
    const f = call({ hangOut: false });
    const find = key => f.dom.window.document.querySelector('[data-' + key + ']');
    vi.stubGlobal('HTMLMediaElement', f.dom.window.HTMLMediaElement);
    vi.stubGlobal('MediaStream', class {});
    f.mount.setRoom({ room: '#jam-fixture', actor: 'synthetic-peer', ref: 'a'.repeat(32),
        audioOnly: true, jamTalk: true, listenOnly: true });
    const talk = find('jam-talk'), retry = find('jam-play-talk');
    talk.click();
    await vi.waitFor(() => expect(f.opened()).toBe(true));
    f.roster({}, [{ id: 'fixture-peer', nick: 'Musician', audio: true }]);
    const player = find('call-peers').querySelector('audio');
    player.play = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    f.peer().ontrack({ track: f.track('audio') });
    await vi.waitFor(() => expect(retry.hidden).toBe(false));
    retry.click();
    expect(player.play).toHaveBeenCalledTimes(2);
    expect(talk.textContent).toBe('Stop hearing talk');
    talk.click();
    expect(player.srcObject).toBeNull();
    expect(retry.hidden).toBe(true);
    expect(talk.textContent).toBe('Hear room talk');
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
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

    it('rewraps a live receiver once when WebKit has metadata but no current frame', async () => {
        const { f, video, track } = await joinedCall();
        track.muted = false;
        Object.defineProperties(video, { videoWidth: { value: 640 }, readyState: { value: 1 } });
        f.roster({}, [cameraOn]);
        f.peer().ontrack({ track });
        const original = video.srcObject;
        await vi.advanceTimersByTimeAsync(1800);
        const replacement = video.srcObject;
        expect(replacement).not.toBe(original);
        expect(replacement.getVideoTracks()).toEqual([track]);
        await vi.advanceTimersByTimeAsync(6000);
        expect(video.srcObject).toBe(replacement);
        expect(track.stop).not.toHaveBeenCalled();
    });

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

it.each(['lobby reconnect', 'back navigation', 'ordinary navigation', 'new room instance', 'other room', 'leave room', 'end session'])(
    'scopes Mute for me on a monitoring computer after %s', async reason => {
        const f = call({ hangOut: false, lobbyPageHide: true });
        const find = key => f.dom.window.document.querySelector('[data-' + key + ']');
        const scope = { room: '#jam-test', actor: 'computer', ref: 'a'.repeat(32), audioOnly: true, jamTalk: true, listenOnly: true };
        const phone = { id: 'a-phone', nick: 'Phone', audio: true };
        f.mount.setRoom(scope);
        find('jam-talk').click();
        await vi.waitFor(() => expect(f.opened()).toBe(true));
        const first = f.socket();
        f.roster({}, [phone]);
        const peers = find('call-peers');
        peers.querySelector('[aria-label="Mute for me · Phone"]').click();
        expect(peers.querySelector('audio').muted).toBe(true);
        if (reason.endsWith('navigation')) {
            f.dom.window.dispatchEvent(new f.dom.window.PageTransitionEvent('pagehide', { persisted: reason === 'back navigation' }));
        } else {
            f.mount.markInterrupted();
            f.mount.setRoom(null);
        }
        expect(first.readyState).toBe(WebSocket.CLOSING);
        if (reason === 'leave room') f.mount.forgetInterruption(scope.room);
        else if (reason === 'end session') f.mount.forgetInterruption();
        else f.mount.forgetInterruption('#unrelated');
        // Room membership returns before the player resumes headphone monitoring.
        const next = { ...scope, actor: 'returning-computer' };
        if (reason === 'other room') next.room = '#another';
        if (reason === 'new room instance') next.ref = 'b'.repeat(32);
        f.mount.setRoom({ ...next, listenOnly: false });
        const sameCall = reason === 'lobby reconnect' || reason === 'back navigation';
        expect(find('call-toggle').textContent).toBe(sameCall ? 'Rejoin call' : 'Room call');
        f.mount.setRoom(next);
        expect(fetch).toHaveBeenCalledTimes(1);
        find('jam-talk').click();
        await vi.waitFor(() => expect(f.socket()).not.toBe(first));
        f.roster({}, [{ ...phone, nick: 'Renamed' }, { ...phone, id: 'different-member' }]);
        const [nearby, replacement] = peers.querySelectorAll('audio');
        expect(nearby.muted).toBe(sameCall);
        expect(replacement.muted).toBe(false);
        expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
        if (sameCall) {
            peers.querySelector('[aria-label="Unmute for me · Renamed"]').click();
            expect(nearby.muted).toBe(false);
        }
    });

it.each(['socket close', 'mute during disconnect', 'lobby reconnect', 'back navigation'])('keeps the companion phone silent after %s until explicit leave', async reason => {
    const f = call({ hangOut: false, lobbyPageHide: true });
    const find = key => f.dom.window.document.querySelector('[data-' + key + ']');
    f.dom.window.HTMLElement.prototype.scrollIntoView = vi.fn();
    const scope = { room: '#jam-fixture', actor: 'phone', ref: 'a'.repeat(32), audioOnly: true, jamTalk: true };
    const peer = { id: 'other', nick: 'Musician', audio: true };
    f.mount.setRoom(scope);
    find('jam-send-only').click();
    await vi.waitFor(() => expect(f.opened()).toBe(true));
    const first = f.socket();
    f.roster({}, [peer]);
    expect(find('call-peers').querySelector('audio').muted).toBe(true);
    if (reason === 'mute during disconnect') {
        const mic = f.track('audio');
        navigator.mediaDevices.getUserMedia.mockResolvedValue({ getTracks: () => [mic], getAudioTracks: () => [mic] });
        find('call-mic').click();
        await vi.waitFor(() => expect(f.frames.some(frame => frame.action === 'tracks' && frame.audio)).toBe(true));
        f.roster({ audio: true }, [peer]);
        first.close();
        find('call-mic').click();
        expect(mic.stop).toHaveBeenCalledOnce();
    } else if (reason === 'back navigation') {
        f.dom.window.dispatchEvent(new f.dom.window.PageTransitionEvent('pagehide', { persisted: true }));
        f.mount.setRoom(scope);
    } else if (reason === 'lobby reconnect') {
        f.mount.markInterrupted();
        f.mount.setRoom(null);
        f.mount.setRoom({ ...scope, actor: 'returning-phone' });
    } else f.interrupt();
    expect.soft(find('call-toggle').textContent).toBe('Rejoin mic only');
    const captures = navigator.mediaDevices.getUserMedia.mock.calls.length;
    if (reason === 'socket close') find('call-join').click();
    else if (reason === 'lobby reconnect' || reason === 'back navigation') find('jam-talk').click();
    else find('call-toggle').click();
    await vi.waitFor(() => expect(f.socket() !== first).toBe(true));
    f.roster({}, [peer]);
    expect(find('call-peers').querySelector('audio').muted).toBe(true);
    expect(find('call-mic').textContent).toBe('Unmute mic');
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(captures);
    const previous = f.socket();
    find('call-leave').click();
    expect(find('jam-talk').textContent).toBe('Join talk muted');
    find('jam-talk').click();
    await vi.waitFor(() => expect(f.socket() !== previous).toBe(true));
    f.roster({}, [peer]);
    expect(find('call-peers').querySelector('audio').muted).toBe(false);
});
