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
    vi.unstubAllGlobals();
});

function call() {
    const dom = new JSDOM(html, { url: 'https://fixture.test/' });
    const { window } = dom;
    const { document } = window;
    const frames = [];
    let connection;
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
    Object.defineProperty(window, 'RTCPeerConnection', { value: class {} });
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
    vi.stubGlobal('WebSocket', Socket);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ protocol: 'game-night-media.v1', ticket: 'm' + 'a'.repeat(32) })));
    const entryNotice = vi.fn();
    const mount = mountGameNightCall(document.querySelector('#game-night-call'), document.querySelector('[data-call-toggle]'), { entryNotice });
    mount.setRoom({ room: '#room-fixture', ref: 'b'.repeat(32), actor: 'synthetic-peer', hangOut: true });
    const roster = (tracks = {}) => connection.dispatchEvent(new window.MessageEvent('message', {
        data: JSON.stringify({ t: 'media-room', version: 1, peers: [], cameraAllowed: true, canManageCamera: true, tracks })
    }));
    const track = kind => new class extends window.EventTarget {
        kind = kind;
        readyState = 'live';
        stop = vi.fn(() => { this.readyState = 'ended'; });
    }();
    fixture = { dom, mount, frames, entryNotice, track, roster, opened: () => !!connection };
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
