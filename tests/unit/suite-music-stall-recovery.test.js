import { describe, expect, it } from 'vitest';
import { createSuiteMusic } from '../../play/assets/suite-music.js';

function memStorage() {
    const map = new Map();
    return {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => { map.set(k, v); }
    };
}

/** An audio element whose play() stays pending until the test delivers data. */
class StallingAudio {
    constructor() {
        this.paused = true;
        this.loop = false;
        this.preload = 'none';
        this.volume = 0.45;
        this.currentTime = 0;
        this.duration = 120;
        this.readyState = 0;
        this.error = null;
        this.src = '';
        this.seeking = false;
        this.plays = 0;
        this.loads = 0;
        this._listeners = new Map();
        this._pending = null;
    }

    setAttribute() {}

    addEventListener(type, fn) {
        if (!this._listeners.has(type)) this._listeners.set(type, []);
        this._listeners.get(type).push(fn);
    }

    pause() {
        this.paused = true;
        this._emit('pause');
    }

    play() {
        this.plays += 1;
        this.paused = false;
        const pending = { resolve: null, reject: null };
        const promise = new Promise((resolve, reject) => { pending.resolve = resolve; pending.reject = reject; });
        this._pending = pending;
        return promise;
    }

    load() {
        this.loads += 1;
        this.readyState = 0;
    }

    /** The fetch completes and playback starts. */
    deliver() {
        this.readyState = 4;
        this.paused = false;
        this._emit('playing');
        const pending = this._pending;
        this._pending = null;
        if (pending) pending.resolve();
    }

    _emit(type) {
        for (const fn of this._listeners.get(type) || []) fn();
    }
}

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function makePlayer() {
    const states = [];
    const player = createSuiteMusic({
        isSuiteMuted: () => false,
        resolveSrc: (relPath) => relPath,
        storage: memStorage(),
        AudioCtor: StallingAudio,
        onStateChange: (state) => states.push(state),
        stallRestartMs: 10,
        stallGiveUpMs: 40
    });
    return { player, states, audio: player.audioElement };
}

describe('suite music recovers from a play request that receives no media data', () => {
    it('restarts the load once and reports playing when the restarted request delivers', async () => {
        const { player, states, audio } = makePlayer();
        player.armFromGesture();
        expect(states.at(-1)).toMatchObject({ status: 'loading', title: 'Manic' });
        expect(audio.plays).toBe(1);

        await wait(30); // Past the restart deadline, before the give-up deadline.
        expect(audio.loads).toBe(1);
        expect(audio.plays).toBe(2);
        expect(states.at(-1)).toMatchObject({ status: 'loading' });

        audio.deliver();
        await wait(0);
        expect(states.at(-1)).toMatchObject({ status: 'playing', paused: false, title: 'Manic' });

        await wait(60); // A delivered request must never be failed by the watchdog.
        expect(states.at(-1)).toMatchObject({ status: 'playing', paused: false });
        expect(audio.plays).toBe(2);
    });

    it('reports a retryable error instead of loading forever when the restarted request also stalls', async () => {
        const { player, states, audio } = makePlayer();
        player.armFromGesture();

        await wait(90);
        expect(audio.loads).toBe(1);
        expect(audio.plays).toBe(2); // Bounded: exactly one restart.
        expect(states.at(-1)).toMatchObject({ status: 'error', canRetry: true, title: 'Manic' });

        player.retryTrack();
        expect(audio.plays).toBe(3);
        audio.deliver();
        await wait(0);
        expect(states.at(-1)).toMatchObject({ status: 'playing', paused: false });
    });

    it('leaves a slow but progressing request alone', async () => {
        const { player, states, audio } = makePlayer();
        player.armFromGesture();
        audio.readyState = 1; // Metadata has arrived; the fetch is slow, not hung.
        await wait(30);
        expect(audio.loads).toBe(0);
        expect(audio.plays).toBe(1);
        expect(states.at(-1)).toMatchObject({ status: 'loading' });
    });
});
