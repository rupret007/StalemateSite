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
    it.each(['watch', 'bobross'])('%s shares a paused jump while the host provider still reports the old time', async kind => {
        const host = await fixture({ sharedPlaying: false, kind });
        const guest = await fixture({ sharedPlaying: false, kind, host: false });
        const jump = (fixture, value) => {
            const input = fixture.w.document.querySelector('[data-act-jump-time]');
            input.value = value;
            input.dispatchEvent(new fixture.w.Event('input'));
            input.form.dispatchEvent(new fixture.w.Event('submit', { cancelable: true }));
            return input;
        };
        const localSeek = host.player.seekTo;
        const requested = [];
        host.player.seekTo = value => { requested.push(value); };

        expect(jump(host, '1:99').validationMessage).toContain('1:05');
        host.player.getDuration = () => 300;
        expect(jump(host, '1:01:05').validationMessage).toContain('before the end');
        jump(guest, '1:05');
        expect(guest.sent).toEqual([]);
        expect(host.sent).toEqual([]);
        expect(jump(host, '1:05').validationMessage).toBe('');
        expect(host.sent).toEqual([{ t: 'act', ch: host.app.active, kind: 'video',
            source: { kind: 'yt', id: 'BtnyqIHTDMM' }, playing: false, pos: 65 }]);
        expect(host.player.getCurrentTime()).toBe(0);

        const echo = (request, t) => {
            for (const client of [host, guest]) {
                client.setTime(t);
                client.room.onAct({ ch: client.app.active, kind: 'video', by: 'Host', ts: t,
                    video: { source: request.source, playing: request.playing, pos: request.pos, t } });
            }
        };
        echo(host.sent[0], 2500);
        expect(requested).toEqual([65]);
        expect(guest.player.getCurrentTime()).toBe(65);
        expect(guest.player.getPlayerState()).toBe(2);
        for (const time of [5000, 7000, 15000]) {
            host.setTime(time);
            for (const tick of host.intervals) tick();
        }
        expect(host.sent).toHaveLength(1);

        host.play();
        host.flush();
        expect(host.sent.at(-1)).toMatchObject({ playing: true, pos: 65 });
        echo(host.sent.at(-1), 15100);
        host.setTime(17500);
        localSeek(67.4);
        for (const tick of host.intervals) tick();
        expect(host.sent).toHaveLength(2);
        localSeek(90);
        host.player.pauseVideo();
        host.flush();
        expect(host.sent.at(-1)).toMatchObject({ playing: false, pos: 90 });
    });
    it.each(['watch', 'bobross'])('%s catches a host up locally after a confirmed jump buffers', async kind => {
        const f = await fixture({ kind });
        const input = f.w.document.querySelector('[data-act-jump-time]');
        const seek = f.player.seekTo, seeks = [];
        f.player.seekTo = value => { seeks.push(value); seek(value); };
        const tick = time => { f.advance(time); for (const fn of f.intervals) fn(); };
        input.value = '1:05';
        input.form.dispatchEvent(new f.w.Event('submit', { cancelable: true }));
        expect(f.sent).toHaveLength(1);
        expect(f.sent[0]).toMatchObject({ kind: 'video', pos: 65, playing: true });
        f.setTime(2000);
        f.room.onAct({ ch: f.app.active, kind: 'video', by: f.app.me, ts: 2000,
            video: { source: f.sent[0].source, playing: true, pos: 65, t: 2000 } });
        const anchor = f.state.room.video;
        f.buffer();
        tick(12000);
        expect(f.w.document.querySelector('[data-act-watch-link]').hidden).toBe(false);
        f.play();
        tick(12100);
        expect(f.w.document.querySelector('[data-act-watch-link]').hidden).toBe(true);
        expect(seeks).toEqual([65]);
        // The provider resumes at the old target and advances normally, ten seconds late.
        seek(67);
        tick(14000);
        expect(seeks).toEqual([65, 77]);
        expect(f.state.room.video).toBe(anchor);
        expect(f.sent).toHaveLength(1);
        // Once caught up a deliberate host scrub must still reach guests.
        seek(79);
        tick(16000);
        seek(91);
        tick(18000);
        expect(f.sent).toHaveLength(2);
        expect(f.sent[1]).toMatchObject({ kind: 'video', pos: 91, playing: true });
    });
    it.each([['watch', true], ['watch', false], ['bobross', true], ['bobross', false]])(
        '%s redirects a stalled seek only on a fresh jump (host %s)', async (kind, host) => {
            const f = await fixture({ kind, host });
            const input = f.w.document.querySelector('[data-act-jump-time]');
            const fallback = f.w.document.querySelector('[data-act-watch-link]');
            const source = f.state.room.video.source;
            const seek = f.player.seekTo, seeks = [];
            f.player.seekTo = value => { seeks.push(value); seek(value); };
            const tick = time => { f.advance(time); for (const fn of f.intervals) fn(); };
            const echo = (pos, t) => {
                f.setTime(t);
                f.room.onAct({ ch: f.app.active, kind: 'video', by: host ? f.app.me : 'RemoteHost',
                    ts: t, video: { source, playing: true, pos, t } });
            };
            const jump = (time, pos, t) => {
                if (host) {
                    input.value = time;
                    input.form.dispatchEvent(new f.w.Event('submit', { cancelable: true }));
                    expect(f.sent.at(-1)).toMatchObject({ kind: 'video', playing: true, pos });
                }
                echo(pos, t);
            };

            jump('1:05', 65, 2000);
            f.buffer();
            tick(12000);
            expect(fallback.hidden).toBe(false);
            expect(seeks).toEqual([65]);
            jump('0:05', 5, 12500);
            expect(seeks).toEqual([65, 5]);
            expect(fallback.href).toContain('&t=5');
            expect(fallback.hidden).toBe(false);
            // A repeated confirmation, a stale frame and a normal sync tick must not restart buffering.
            echo(5, 12500);
            echo(65, 2000);
            tick(14500);
            expect(seeks).toEqual([65, 5]);
            expect(f.player.getCurrentTime()).toBe(5);
            expect(f.state.room.video.pos).toBe(5);
            f.play();
            expect(fallback.hidden).toBe(true);
            expect(f.selections()).toBe(1);
            expect(f.sent.map(frame => frame.pos)).toEqual(host ? [65, 5] : []);
        });
    it('waits for first playback when a new position arrives during startup buffering', async () => {
        const f = await fixture({ startsPlaying: false, host: false });
        const source = f.state.room.video.source;
        const seeks = [];
        f.player.seekTo = value => { seeks.push(value); };
        f.buffer();
        f.setTime(2000);
        f.room.onAct({ ch: f.app.active, kind: 'video', by: 'RemoteHost', ts: 2000,
            video: { source, playing: true, pos: 65, t: 2000 } });
        expect(seeks).toEqual([]);
        f.play();
        expect(seeks).toEqual([65]);
        expect(f.sent).toEqual([]);
    });
    it.each(['watch', 'bobross'])('%s opens a failed embed at the current shared position', async kind => {
        const f = await fixture({ host: false, kind });
        const doc = f.w.document;
        const link = doc.querySelector('[data-act-watch-link]');
        const retry = doc.querySelector('[data-act-tap]');
        const id = f.state.room.video.source.id;
        const url = 'https://www.youtube.com/watch?v=' + id;
        const publish = (pos, t, { playing = true, sourceId = id } = {}) => {
            f.setTime(t);
            f.room.onAct({ ch: f.app.active, kind: 'video', by: 'RemoteHost', ts: t,
                video: { source: { kind: 'yt', id: sourceId }, playing, pos, t } });
        };

        publish(65, 2500);
        f.setTime(8000);
        f.callbacks.onError({ videoReason: 'unavailable' }, true);
        expect(link.hidden).toBe(false);
        expect(link.href).toBe(url + '&t=70');
        expect(doc.activeElement).toBe(retry);

        link.focus();
        publish(91.75, 8500, { playing: false });
        expect(link.href).toBe(url + '&t=91');
        expect(doc.activeElement).toBe(link);
        expect(f.selections()).toBe(1);

        publish(0, 9000);
        expect(link.href).toBe(url);

        publish(115, 9500);
        publish(0, 10000, { sourceId: 'sS-hNYgDUak' });
        expect(link.hidden).toBe(true);
        expect(link.hasAttribute('href')).toBe(false);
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
        const link = f.w.document.querySelector('[data-act-watch-link]');
        const anchor = f.state.room.video;
        f.w.document.querySelector('[data-follow-room]').focus();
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
        expect(f.w.document.activeElement).toBe(retry);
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
        expect(link.hidden).toBe(true);
        expect(link.hasAttribute('href')).toBe(false);
        expect(status.classList.contains('sr-only')).toBe(true);
        expect(status.textContent).toBe('');
        expect(f.state.room.video).toBe(anchor);
        expect(f.sent).toEqual([]);
    });
    it('identifies startup buffering separately from autoplay and clears retry on the host pause', async () => {
        const f = await fixture({ startsPlaying: false, host: false });
        const retry = f.w.document.querySelector('[data-act-tap]');
        const status = f.w.document.querySelector('[data-act-video-status]');
        const link = f.w.document.querySelector('[data-act-watch-link]');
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
        expect(link.hidden).toBe(true);
        expect(link.hasAttribute('href')).toBe(false);
        expect(status.classList.contains('sr-only')).toBe(true);
        expect(status.textContent).toBe('');
        expect(f.selections()).toBe(1);
        expect(f.sent).toEqual([]);
    });
    it.each([['host', true], ['guest', false]])('offers the %s separate playback at the latest shared position during Paint Along buffering', async (_role, host) => {
        const f = await fixture({ host, kind: 'bobross' });
        const doc = f.w.document;
        const player = doc.querySelector('[data-act-yt]');
        const link = doc.querySelector('[data-act-watch-link]');
        const retry = doc.querySelector('[data-act-tap]');
        const id = f.state.room.video.source.id;
        const url = 'https://www.youtube.com/watch?v=' + id;
        const publish = (pos, t, sourceId = id) => {
            f.setTime(t);
            f.room.onAct({ ch: f.app.active, kind: 'video', by: 'RemoteHost', ts: t,
                video: { source: { kind: 'yt', id: sourceId }, playing: true, pos, t } });
        };
        const tick = () => { for (const interval of f.intervals) interval(); };

        publish(65, 2000);
        f.buffer();
        f.setTime(11999);
        tick();
        expect(link.hidden).toBe(true);
        player.tabIndex = 0;
        player.focus();
        f.setTime(12000);
        tick();
        expect(retry.textContent).toBe('Retry video');
        expect(doc.activeElement).toBe(retry);
        expect(link.hidden).toBe(false);
        expect(link.href).toBe(url + '&t=75');
        expect(link.target).toBe('_blank');
        expect(link.rel).toContain('noreferrer');
        expect(link.textContent).toContain('separate playback');
        expect(link.hasAttribute('data-buffering')).toBe(true);
        expect(doc.querySelector('[data-act-yt]')).toBe(player);
        expect(f.selections()).toBe(1);
        expect(f.sent).toEqual([]);

        link.focus();
        publish(91.75, 12500);
        expect(link.href).toBe(url + '&t=91');
        expect(doc.activeElement).toBe(link);
        f.play();
        expect(link.hidden).toBe(true);
        expect(link.hasAttribute('href')).toBe(false);
        expect(link.hasAttribute('data-buffering')).toBe(false);
        expect(doc.activeElement).toBe(player);

        f.buffer();
        f.setTime(22500);
        tick();
        expect(link.hidden).toBe(false);
        publish(0, 23000, 'sS-hNYgDUak');
        expect(link.hidden).toBe(true);
        expect(link.hasAttribute('href')).toBe(false);
        for (let i = 0; i < 6; i++) await Promise.resolve();

        f.buffer();
        f.setTime(33000);
        tick();
        expect(link.hidden).toBe(false);
        f.room.onLeave();
        expect(link.hidden).toBe(true);
        expect(link.hasAttribute('href')).toBe(false);
    });
    it.each([['a host provider error', true], ['guest buffering', false]])('refreshes a playing timestamp without a new room message after %s', async (_reason, hardFailure) => {
        const f = await fixture({ host: hardFailure, kind: 'bobross' });
        const doc = f.w.document;
        const link = doc.querySelector('[data-act-watch-link]');
        const source = f.state.room.video.source;
        const url = 'https://www.youtube.com/watch?v=' + source.id;
        const publish = (pos, t, playing) => {
            f.setTime(t);
            f.room.onAct({ ch: f.app.active, kind: 'video', by: 'RemoteHost', ts: t,
                video: { source, playing, pos, t } });
        };
        const tick = () => { for (const interval of f.intervals) interval(); };

        publish(65.75, 2500, true);
        // The accepted relay timestamp stays authoritative if the local clock estimate drifts.
        const relayNow = f.state.clock.relayNow.bind(f.state.clock);
        f.state.clock.relayNow = () => relayNow() + (hardFailure ? 60000 : -60000);
        const anchor = f.state.room.video;
        if (!hardFailure) f.buffer();
        f.setTime(125500);
        if (hardFailure) f.callbacks.onError({ videoReason: 'unavailable' });
        else tick();
        expect(link.hidden).toBe(false);
        expect(link.href).toBe(url + '&t=188');

        link.focus();
        f.setTime(127000);
        tick();
        expect(link.href).toBe(url + '&t=190');
        f.setTime(132250);
        let activatedHref;
        doc.addEventListener('click', event => {
            event.preventDefault();
            activatedHref = link.href;
        }, { once: true });
        // Enter on an anchor generates a click without a mouse-click count.
        link.dispatchEvent(new f.w.MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
        expect(activatedHref).toBe(url + '&t=195');
        expect(doc.activeElement).toBe(link);
        expect(f.state.room.video).toBe(anchor);
        expect(f.sent).toEqual([]);

        if (hardFailure) {
            publish(41.75, 133000, false);
            f.setTime(500000);
            tick();
            expect(link.href).toBe(url + '&t=41');
        }
    });
    it.each(['watch', 'bobross'])('%s lets the host pause and resume a failed player without a local retry', async kind => {
        const f = await fixture({ kind });
        const doc = f.w.document;
        const source = f.state.room.video.source;
        const control = doc.querySelector('[data-act-room-playback]');
        const echo = (playing, pos, ts) => {
            f.setTime(ts);
            f.room.onAct({ ch: f.app.active, kind: 'video', by: f.app.me, ts, video: { source, playing, pos, t: ts } });
        };
        echo(true, 41.25, 2500);
        f.state.clock.relayNow = () => 99000;
        f.callbacks.onError({ videoReason: 'unavailable' });
        expect(f.sent).toEqual([]);
        expect(doc.querySelector('[data-act-watch-link]').textContent).toContain('separate playback');
        expect(control.hidden).toBe(false);
        expect(control.textContent).toBe('Pause for everyone');
        f.setTime(5000);
        control.focus();
        control.click();
        control.click();
        expect(f.sent).toEqual([{ t: 'act', ch: f.app.active, kind: 'video', source, playing: false, pos: 43.75 }]);
        expect(f.state.room.video.playing).toBe(true);
        echo(false, 43.75, 5100);
        expect(doc.activeElement).toBe(control);
        expect(control.textContent).toBe('Resume for everyone');
        f.setTime(21000);
        control.click();
        expect(f.sent[1]).toMatchObject({ source, playing: true, pos: 43.75 });
        echo(true, 43.75, 21200);
        expect(control.textContent).toBe('Pause for everyone');
        expect(f.selections()).toBe(1);
        expect(f.sent).toHaveLength(2);
        doc.querySelector('[data-act-tap]').click();
        expect(control.hidden).toBe(true);
        expect(f.selections()).toBe(2);
        expect(f.sent).toHaveLength(2);
    });
    it('rechecks the host and active room before controlling a failed player', async () => {
        const f = await fixture({ host: false });
        f.callbacks.onError({ videoReason: 'unavailable' });
        const control = f.w.document.querySelector('[data-act-room-playback]');
        const chan = f.app.chans.get(f.app.active);
        expect(control.hidden).toBe(true);
        control.click();
        chan.names[0].prefix = '@';
        f.room.onChan(chan);
        expect(control.hidden).toBe(false);
        chan.names[0].prefix = '';
        control.click();
        f.room.onChan(chan);
        expect(control.hidden).toBe(true);
        chan.names[0].prefix = '@';
        f.room.onChan(chan);
        f.app.active = '#elsewhere';
        control.click();
        f.room.onLeave();
        expect(control.hidden).toBe(true);
        expect(f.sent).toEqual([]);
    });
    it('ignores a failed player during a source change and allows another attempt after a missing echo', async () => {
        const f = await fixture();
        f.callbacks.onError({ videoReason: 'unavailable' });
        const control = f.w.document.querySelector('[data-act-room-playback]');
        control.click();
        f.advance(12000);
        for (const tick of f.intervals) tick();
        control.click();
        expect(f.sent.map(m => m.playing)).toEqual([false, false]);
        f.select('sS-hNYgDUak');
        f.advance(23000);
        control.click();
        expect(f.sent.at(-1)).toMatchObject({ playing: false, source: { id: 'BtnyqIHTDMM' } });
        f.select('sS-hNYgDUak');
        control.click();
        expect(f.sent.at(-1)).toMatchObject({ playing: true, source: { id: 'sS-hNYgDUak' } });
        f.acknowledge('sS-hNYgDUak');
        expect(control.hidden).toBe(true);
    });
    it('does not duplicate a pending pause if local retry fails again before confirmation', async () => {
        const f = await fixture({ kind: 'bobross' });
        const control = f.w.document.querySelector('[data-act-room-playback]');
        f.callbacks.onError({ videoReason: 'unavailable' });
        f.setTime(2600);
        control.click();
        expect(f.sent).toHaveLength(1);
        f.w.document.querySelector('[data-act-tap]').click();
        for (let i = 0; i < 6; i++) await Promise.resolve();
        expect(f.selections()).toBe(2);
        f.setTime(3200);
        f.callbacks.onError({ videoReason: 'unavailable' });
        expect(control.hidden).toBe(false);
        control.click();
        expect(f.sent).toHaveLength(1);
        expect(control.getAttribute('aria-disabled')).toBe('true');
        f.room.onAct({ ch: f.app.active, kind: 'video', by: f.app.me, ts: 3300,
            video: { source: f.sent[0].source, playing: false, pos: f.sent[0].pos, t: 3300 } });
        expect(control.getAttribute('aria-disabled')).toBe('false');
        control.click();
        expect(f.sent[1]).toMatchObject({ playing: true, pos: f.sent[0].pos });
    });
    for (const change of ['none', 'own echo', 'seek', 'replace']) {
        it(`checks the shared timeline before sending a queued player pause after ${change}`, async () => {
            const f = await fixture();
            const id = f.state.room.video.source.id;
            for (let i = 0; i < 8; i++) {
                f.select(id);
                f.acknowledge(id);
            }
            f.player.pauseVideo();
            f.flush();
            expect(f.sent).toHaveLength(8);
            if (change === 'own echo') f.acknowledge(id);
            else if (change !== 'none') {
                const source = { kind: 'yt', id: change === 'seek' ? id : 'sS-hNYgDUak' };
                f.room.onAct({ ch: f.app.active, kind: 'video', by: 'Other', ts: 1020,
                    video: { source, playing: true, pos: 30, t: 1020 } });
            }
            f.advance(1500);
            const retained = change === 'none' || change === 'own echo';
            expect(f.sent).toHaveLength(retained ? 9 : 8);
            if (retained) expect(f.sent.at(-1)).toMatchObject({ kind: 'video', playing: false });
            if (change === 'seek') expect(f.player.getCurrentTime()).toBeCloseTo(30, 0);
        });
    }
    it('drops a queued pause when another host has already replaced the video', async () => {
        const f = await fixture();
        const id = f.state.room.video.source.id;
        for (let i = 0; i < 8; i++) {
            f.select(id);
            f.acknowledge(id);
        }
        expect(f.sent).toHaveLength(8);
        f.callbacks.onError({ videoReason: 'unavailable' });
        const control = f.w.document.querySelector('[data-act-room-playback]');
        control.click();
        expect(control.getAttribute('aria-disabled')).toBe('true');
        expect(f.sent).toHaveLength(8);
        f.room.onAct({ ch: f.app.active, kind: 'video', by: 'Other', ts: 1020,
            video: { source: { kind: 'yt', id: 'sS-hNYgDUak' }, playing: true, pos: 0, t: 1020 } });
        f.advance(1500);
        expect(f.sent).toHaveLength(8);
        expect(control.hidden).toBe(true);
    });
    it('keeps the pause action usable after a send fails and does not control an unconfirmed jump', async () => {
        let online = true;
        const f = await fixture({ send: () => online });
        const input = f.w.document.querySelector('[data-act-jump-time]');
        input.value = '1:05';
        input.form.dispatchEvent(new f.w.Event('submit', { cancelable: true }));
        f.callbacks.onError({ videoReason: 'unavailable' });
        const control = f.w.document.querySelector('[data-act-room-playback]');
        control.click();
        expect(f.sent).toHaveLength(1);
        f.advance(13000);
        online = false;
        control.click();
        expect(f.sent).toHaveLength(2);
        expect(f.state.room.video.playing).toBe(true);
        online = true;
        control.click();
        expect(f.sent.map(m => m.playing)).toEqual([true, false, false]);
        expect(f.selections()).toBe(1);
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

describe('shared playback recovery and lesson controls', () => {
    it.each(['watch', 'bobross'])('%s does not wind everyone back after a second stall on a corrective seek', async kind => {
        const f = await fixture({ kind });
        f.flush();
        f.buffer();
        f.setTime(5000);
        f.play();
        expect(f.player.getCurrentTime()).toBe(4);
        f.buffer();
        f.setTime(8000);
        f.play();
        f.advance(8100);
        expect(f.sent).toEqual([]);
        f.player.seekTo(6);
        f.setTime(10000);
        for (const fn of f.intervals) fn();
        expect(f.player.getCurrentTime()).toBe(9);
        expect(f.sent).toEqual([]);
    });
    it('rewinds a paused lesson for everyone, clamps at zero and waits for confirmation', async () => {
        const f = await fixture({ kind: 'bobross', sharedPlaying: false });
        const doc = f.w.document;
        const back = doc.querySelector('[data-lesson-back]');
        const toggle = doc.querySelector('[data-lesson-toggle]');
        expect(toggle.textContent).toBe('Resume all');
        back.click();
        toggle.click();
        expect(f.sent).toHaveLength(1);
        expect(f.sent[0]).toMatchObject({ kind: 'video', playing: false, pos: 0 });
        f.room.onAct({ ch: f.app.active, kind: 'video', by: f.app.me,
            video: { source: f.sent[0].source, playing: false, pos: 0, t: 1001 }, ts: 1001 });
        toggle.click();
        expect(f.sent[1]).toMatchObject({ playing: true, pos: 0 });
    });
    it.each(['watch', 'bobross'])('%s guests resync locally and never send a playback command', async kind => {
        const f = await fixture({ kind, host: false });
        const doc = f.w.document;
        f.setTime(18000);
        expect(doc.querySelector('[data-lesson-toggle]').hidden).toBe(true);
        const sync = doc.querySelector('[data-follow-room]');
        expect(sync.hidden).toBe(false);
        sync.click();
        expect(f.player.getCurrentTime()).toBe(17);
        doc.querySelector('[data-lesson-back]').click();
        doc.querySelector('[data-lesson-toggle]').click();
        expect(f.sent).toEqual([]);
    });
    for (const kind of ['bobross', 'watch']) {
        it(`unlocks ${kind} controls when a co-host supersedes a queued rewind on the same video`, async () => {
            const f = await fixture({ kind });
            const id = f.state.room.video.source.id;
            const back = f.w.document.querySelector('[data-lesson-back]');
            const toggle = f.w.document.querySelector('[data-lesson-toggle]');
            for (let i = 0; i < 8; i++) {
                back.click();
                f.acknowledge(id);
            }
            back.click();
            expect(toggle.getAttribute('aria-disabled')).toBe('true');
            f.room.onAct({ ch: f.app.active, kind: 'video', by: 'Other', ts: 1020,
                video: { source: { kind: 'yt', id }, playing: false, pos: 45, t: 1020 } });
            expect(toggle.textContent).toBe('Resume all');
            expect(toggle.getAttribute('aria-disabled')).toBe('false');
            toggle.click();
            f.advance(1500);
            expect(f.sent).toHaveLength(9);
            expect(f.sent.at(-1)).toMatchObject({ kind: 'video', playing: true, pos: 45 });
        });
    }
    it('still waits for a sent rewind when a co-host pauses the same lesson before the echo', async () => {
        const f = await fixture({ kind: 'bobross' });
        const id = f.state.room.video.source.id;
        const toggle = f.w.document.querySelector('[data-lesson-toggle]');
        f.w.document.querySelector('[data-lesson-back]').click();
        expect(f.sent).toHaveLength(1);
        f.room.onAct({ ch: f.app.active, kind: 'video', by: 'Other', ts: 1001,
            video: { source: { kind: 'yt', id }, playing: false, pos: 45, t: 1001 } });
        toggle.click();
        expect(f.sent).toHaveLength(1);
        f.setTime(1010);
        f.acknowledge(id);
        expect(toggle.getAttribute('aria-disabled')).toBe('false');
    });
    it('discards queued step controls after another host changes lessons', async () => {
        const f = await fixture({ kind: 'bobross' });
        const id = f.state.room.video.source.id;
        const back = f.w.document.querySelector('[data-lesson-back]');
        for (let i = 0; i < 8; i++) {
            back.click();
            f.acknowledge(id);
        }
        expect(f.sent).toHaveLength(8);
        back.click();
        expect(back.getAttribute('aria-disabled')).toBe('true');
        f.room.onAct({ ch: f.app.active, kind: 'video', by: 'Other', ts: 1020,
            video: { source: { kind: 'yt', id: 'sS-hNYgDUak' }, playing: true, pos: 0, t: 1020 } });
        f.advance(1500);
        expect(f.sent).toHaveLength(8);
    });
    it('moves focus to the local control when the host becomes a viewer', async () => {
        const f = await fixture({ kind: 'bobross' });
        const doc = f.w.document;
        doc.querySelector('[data-lesson-toggle]').focus();
        f.app.chans.get(f.app.active).names[0].prefix = '';
        for (const tick of f.intervals) tick();
        expect(doc.activeElement).toBe(doc.querySelector('[data-follow-room]'));
        doc.querySelector('[data-lesson-back]').click();
        expect(f.sent).toEqual([]);
    });
    it('checks the room time when a guest returns from another tab', async () => {
        const f = await fixture({ kind: 'bobross', host: false });
        const doc = f.w.document;
        f.setTime(33000);
        Object.defineProperty(doc, 'hidden', { value: false });
        doc.dispatchEvent(new f.w.Event('visibilitychange'));
        expect(f.player.getCurrentTime()).toBe(32);
        expect(f.sent).toEqual([]);
    });
});

describe('Watch Together host experience', () => {
    it('shows shared controls and keeps a paused room paused on rewind', async () => {
        const f = await fixture({ sharedPlaying: false });
        const doc = f.w.document;
        expect(doc.querySelector('[data-lesson-bar]').hidden).toBe(false);
        doc.querySelector('[data-lesson-back]').click();
        expect(f.sent).toMatchObject([{ playing: false, pos: 0 }]);
    });
    it.each(['watch', 'bobross'])('%s keeps background pauses local', async kind => {
        const f = await fixture({ kind });
        const doc = f.w.document;
        const visibility = value => {
            Object.defineProperty(doc, 'visibilityState', { configurable: true, value });
            doc.dispatchEvent(new f.w.Event('visibilitychange'));
        };
        f.flush();
        f.advance(3500);
        visibility('hidden');
        f.player.pauseVideo();
        f.flush();
        f.intervals.forEach(fn => fn());
        expect(f.sent).toEqual([]);
        f.advance(9000);
        visibility('visible');
        expect(f.player.getPlayerState()).toBe(1);
        f.flush();
        expect(f.sent).toEqual([]);
        f.player.pauseVideo();
        f.flush();
        expect(f.sent.at(-1)).toMatchObject({ playing: false });
    });
});

it.each([['?t=75', 75], ['?t=1h2m3s', 3723], ['?start=22', 22], ['#t=90s', 90],
    ['?t=-2', 0], ['?t=86401', 0], ['?t=5x', 0]])('starts at a valid link time %s', async (suffix, pos) => {
    const f = await fixture();
    f.select('oh5p5f5_-7A' + suffix);
    expect(f.sent[0]).toMatchObject({ source: { kind: 'yt', id: 'oh5p5f5_-7A' }, pos });
});
