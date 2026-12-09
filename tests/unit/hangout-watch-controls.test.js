// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';

const read = name => readFileSync(new URL('../../r/45662413410ed051/' + name, import.meta.url), 'utf8');
const windows = [];
afterEach(() => { for (const dom of windows.splice(0)) dom.window.close(); });
async function fixture({ startsPlaying = true, sharedPlaying = true, host = true, kind = 'watch', send = () => true } = {}) {
    const dom = new JSDOM(read('lobby/index.html'), { url: 'http://127.0.0.1:4527/', runScripts: 'outside-only' }); windows.push(dom);
    const w = dom.window, timers = new Map(), intervals = [], sent = [];
    let at = 1000, serial = 0, phase = 2, pos = 0, callbacks, selections = 0, cancellations = 0;
    w.Date.now = () => at;
    Object.defineProperty(w.performance, 'timeOrigin', { value: 0 });
    w.performance.now = () => at;
    w.setTimeout = (fn, delay) => { timers.set(++serial, { fn, delay, due: at + delay }); return serial; }; w.clearTimeout = id => timers.delete(id);
    w.setInterval = fn => { intervals.push(fn); return intervals.length; }; w.clearInterval = () => {};
    w.HangoutVideo = { isPhoneDevice: () => false };
    w.eval(read('bob-ross.js'));
    w.HTMLCanvasElement.prototype.getContext = () => ({ clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} });
    const transition = next => {
        phase = next;
        callbacks.onStateChange({ target: player, data: phase });
    };
    const player = {
        getCurrentTime: () => pos,
        getPlayerState: () => phase,
        seekTo(value) { pos = value; },
        playVideo() { if (startsPlaying) transition(1); },
        pauseVideo() { transition(2); }
    };
    w.eval(read('youtube-player.js'));
    w.HangoutYouTube.create = options => {
        callbacks = options;
        return { select: async () => { selections++; return player; }, cancel() { cancellations++; } };
    };
    w.eval(read('sync-core.js')); w.eval(read('lobby/lobby-room.js'));
    const app = { me: 'Host', active: '#watch-controls', band: false, chans: new Map() };
    const room = w.LobbyRoom.attach({ app, send: message => { sent.push(structuredClone(message)); return send(message); }, $: selector => w.document.querySelector(selector), turnUrl: '' });
    const join = () => {
        const channel = { name: app.active, kind, names: [{ nick: 'Host', id: 'host', prefix: host ? '@' : '' }] }; app.chans.set(channel.name, channel);
        room.onJoin(channel, { video: { source: { kind: 'yt', id: 'BtnyqIHTDMM' }, playing: sharedPlaying, pos: 0, t: at } });
    };
    join(); for (let i = 0; i < 6; i++) await Promise.resolve();
    const flush = () => { for (const [id, timer] of [...timers]) if (timer.delay === 100) { timers.delete(id); timer.fn(); } };
    const advance = (time) => { at = time; for (const [id, timer] of [...timers]) if (timer.due <= time) { timers.delete(id); timer.fn(); } };
    const select = (id) => {
        if (kind === 'bobross') w.document.querySelector(`[data-lesson="${id}"]`).click();
        else {
            w.document.querySelector('[data-act-url]').value = `https://youtu.be/${id}`;
            w.document.querySelector('[data-act-load]').dispatchEvent(new w.Event('submit', { cancelable: true }));
        }
    };
    const acknowledge = (source) => room.onAct({ ch: app.active, kind: 'video', by: app.me,
        video: { source: { kind: 'yt', id: source }, playing: true, pos: 0, t: ++at }, ts: at });
    sent.length = 0;
    return { w, room, app, player, callbacks, sent, timers, intervals, join, flush, state: w.__lobbyRoom.state,
        select, acknowledge, advance, setTime: value => at = value,
        play: () => transition(1), buffer: () => transition(3), selections: () => selections,
        cancellations: () => cancellations };
}

describe('host YouTube control intent and initialization echoes', () => {
    it('suppresses its matching programmatic PLAYING echo during synchronization', async () => {
        const f = await fixture(); f.flush(); expect(f.sent).toEqual([]); expect(f.w.__lobbyRoom.player.seenPlaying).toBe(true);
    });
    it('publishes a host scrub of an initially paused source without requiring prior playback', async () => {
        const f = await fixture({ sharedPlaying: false }); expect(f.w.__lobbyRoom.player.seenPlaying).toBe(false);
        f.player.seekTo(42); f.setTime(4000); for (const tick of f.intervals) tick();
        expect(f.sent).toHaveLength(1); expect(f.sent[0]).toMatchObject({ kind: 'video', playing: false, pos: 42 });
        expect(f.w.__lobbyRoom.player.seenPlaying).toBe(false);
    });
    it('publishes host pause and play within the initial 900ms synchronization window', async () => {
        const f = await fixture(); expect(f.w.__lobbyRoom.player.applying).toBeGreaterThan(f.w.performance.now());
        f.player.pauseVideo(); f.flush(); expect(f.sent).toHaveLength(1); expect(f.sent[0]).toMatchObject({ kind: 'video', playing: false });
        f.state.room.video.playing = false; f.sent.length = 0; f.play(); f.flush();
        expect(f.sent).toHaveLength(1); expect(f.sent[0]).toMatchObject({ kind: 'video', playing: true });
    });
    it('does not turn an initial paused player into shared pause before a delayed autoplay denial', async () => {
        const f = await fixture({ startsPlaying: false }); f.player.pauseVideo(); f.flush(); f.setTime(4000);
        for (const tick of f.intervals) tick(); expect(f.sent).toEqual([]);
        f.callbacks.onAutoplayBlocked({ target: f.player }); expect(f.w.__lobbyRoom.player.autoplayBlocked).toBe(true);
        expect(f.w.document.querySelector('[data-act-tap]').hidden).toBe(false);
    });
    it('offers a local retry when a play request never reports success or denial', async () => {
        const f = await fixture({ startsPlaying: false });
        const tap = f.w.document.querySelector('[data-act-tap]');
        expect(tap.hidden).toBe(true);
        f.setTime(11000);
        for (const tick of f.intervals) tick();
        expect(tap.hidden).toBe(false);
        expect(f.sent).toEqual([]);
        f.play();
        expect(tap.hidden).toBe(true);
        expect(f.state.room.video.playing).toBe(true);
    });
    it.each(['watch', 'bobross'])('%s offers a deliberate local retry when an active guest stream stalls', async kind => {
        const f = await fixture({ host: false, kind });
        const retry = f.w.document.querySelector('[data-act-tap]');
        const status = f.w.document.querySelector('[data-act-video-status]');
        const anchor = f.state.room.video;
        expect(f.player.getPlayerState()).toBe(1);
        f.buffer();
        f.setTime(10999);
        for (const tick of f.intervals) tick();
        expect(retry.hidden).toBe(true);
        f.setTime(11000);
        for (const tick of f.intervals) tick();
        expect(retry.hidden).toBe(false);
        expect(retry.textContent).toBe('Retry video');
        expect(status.classList.contains('sr-only')).toBe(false);
        expect(status.textContent).toContain('still buffering');
        expect(f.selections()).toBe(1);
        expect(f.state.room.video).toBe(anchor);
        expect(f.sent).toEqual([]);
        const cancellations = f.cancellations();
        retry.click();
        for (let i = 0; i < 6; i++) await Promise.resolve();
        expect(f.cancellations()).toBe(cancellations + 1);
        expect(f.selections()).toBe(2);
        expect(f.player.getPlayerState()).toBe(1);
        expect(f.player.getCurrentTime()).toBe(10);
        expect(retry.hidden).toBe(true);
        expect(status.classList.contains('sr-only')).toBe(true);
        expect(status.textContent).toBe('');
        expect(f.state.room.video).toBe(anchor);
        expect(f.sent).toEqual([]);
    });
    it('identifies startup buffering separately from autoplay and clears retry on the host pause', async () => {
        const f = await fixture({ startsPlaying: false, host: false });
        const retry = f.w.document.querySelector('[data-act-tap]');
        const status = f.w.document.querySelector('[data-act-video-status]');
        f.buffer();
        f.setTime(11000);
        for (const tick of f.intervals) tick();
        expect(retry.hidden).toBe(false);
        expect(retry.textContent).toBe('Retry video');
        expect(f.w.__lobbyRoom.player.autoplayBlocked).toBe(false);
        f.room.onAct({ ch: f.app.active, kind: 'video', by: 'RemoteHost', ts: 11000,
            video: { ...f.state.room.video, playing: false, pos: 4, t: 11000 } });
        expect(f.player.getPlayerState()).toBe(2);
        expect(f.player.getCurrentTime()).toBe(4);
        expect(retry.hidden).toBe(true);
        expect(status.classList.contains('sr-only')).toBe(true);
        expect(status.textContent).toBe('');
        expect(f.selections()).toBe(1);
        expect(f.sent).toEqual([]);
    });
    it('ignores stale blocked callbacks after actual playback and keeps the host pause publishable', async () => {
        const f = await fixture(); f.player.pauseVideo(); f.callbacks.onAutoplayBlocked({ target: f.player }); f.flush();
        expect(f.w.__lobbyRoom.player.autoplayBlocked).toBe(false); expect(f.sent).toHaveLength(1); expect(f.sent[0].playing).toBe(false);
    });
    it('does not treat a stale PLAYING callback as current playback evidence', async () => {
        const f = await fixture({ startsPlaying: false }); f.callbacks.onAutoplayBlocked({ target: f.player });
        f.callbacks.onStateChange({ target: f.player, data: 1 }); f.flush();
        expect(f.w.__lobbyRoom.player.seenPlaying).toBe(false); expect(f.w.__lobbyRoom.player.autoplayBlocked).toBe(true); expect(f.sent).toEqual([]);
    });
    it('rechecks current host authority before publishing a delayed control', async () => {
        const f = await fixture(); f.player.pauseVideo(); f.app.chans.get(f.app.active).names[0].prefix = ''; f.flush(); expect(f.sent).toEqual([]);
    });
    it('does not let a queued old playback event publish into a rejoined room lifetime', async () => {
        const f = await fixture(); f.setTime(2500); f.player.pauseVideo(); const timer = [...f.timers.values()].find(t => t.delay === 100)?.fn;
        expect(timer).toBeTypeOf('function'); f.join(); for (let i = 0; i < 6; i++) await Promise.resolve(); f.sent.length = 0; f.setTime(5000);
        timer(); expect(f.sent).toEqual([]);
    });

    for (const kind of ['watch', 'bobross']) {
        it(`${kind} keeps a scrub or pause of the old video from replacing a new selection before its echo`, async () => {
            const f = await fixture({ kind });
            const replacement = 'sS-hNYgDUak';
            f.setTime(4000);
            f.player.seekTo(120);
            f.select(replacement);
            for (const tick of f.intervals) tick();
            f.player.pauseVideo();
            f.flush();
            expect(f.sent.map(frame => frame.source.id)).toEqual([replacement]);
            f.acknowledge(replacement);
            expect(f.state.room.video.source.id).toBe(replacement);
        });
    }

    it('keeps the final repeated selection pending after an earlier copy and an intervening choice echo', async () => {
        const f = await fixture();
        const first = 'BtnyqIHTDMM', second = 'sS-hNYgDUak';
        for (const id of [first, second, first]) f.select(id);
        f.acknowledge(first);
        f.acknowledge(second);
        for (let i = 0; i < 6; i++) await Promise.resolve();
        f.play();
        f.setTime(4000);
        f.player.seekTo(120);
        for (const tick of f.intervals) tick();
        expect(f.sent.map(frame => frame.source.id)).toEqual([first, second, first]);
        f.acknowledge(first);
        for (let i = 0; i < 6; i++) await Promise.resolve();
        f.play();
        f.player.pauseVideo();
        f.flush();
        expect(f.sent.at(-1)).toMatchObject({ kind: 'video', source: { id: first }, playing: false });
    });

    it('resumes old video controls if the relay never confirms the selection', async () => {
        const f = await fixture({ sharedPlaying: false });
        const replacement = 'sS-hNYgDUak';
        f.select(replacement);
        f.setTime(4000);
        f.player.seekTo(42);
        for (const tick of f.intervals) tick();
        expect(f.sent.map(frame => frame.source.id)).toEqual([replacement]);
        f.advance(20000);
        for (const tick of f.intervals) tick();
        expect(f.sent.at(-1)).toMatchObject({ source: { id: 'BtnyqIHTDMM' }, playing: false, pos: 42 });
    });

    it('keeps video controls responsive when the selection could not be sent', async () => {
        const replacement = 'sS-hNYgDUak';
        const f = await fixture({ sharedPlaying: false, send: frame => frame.source.id !== replacement });
        f.select(replacement);
        f.setTime(4000);
        f.player.seekTo(42);
        for (const tick of f.intervals) tick();
        expect(f.sent.map(frame => frame.source.id)).toEqual([replacement, 'BtnyqIHTDMM']);
        expect(f.sent.at(-1)).toMatchObject({ playing: false, pos: 42 });
    });
});
