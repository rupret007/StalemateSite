import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { JSDOM } from 'jsdom';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const source = readFileSync(path.join(repoRoot, 'js/music-preference.js'), 'utf8');

function loadPref(storage, url = 'https://stalemate.band/') {
    const dom = new JSDOM('<!DOCTYPE html><html><body><button data-music-toggle type="button">Music on</button><audio id="stalemate-site-player" data-stalemate-site-audio></audio><video></video></body></html>', {
        url,
        runScripts: 'outside-only'
    });
    const { window } = dom;
    Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
    window.eval(source);
    return window;
}

describe('music preference', () => {
    let store;

    beforeEach(() => {
        store = new Map();
    });

    afterEach(() => {
        store = null;
    });

    it('defaults to on and persists off', () => {
        const storage = {
            getItem: (k) => store.get(k) ?? null,
            setItem: (k, v) => store.set(k, v)
        };
        const win = loadPref(storage);
        expect(win.StalemateMusicPref.read()).toBe('on');
        win.StalemateMusicPref.write('off');
        expect(win.StalemateMusicPref.read()).toBe('off');
        expect(store.get('stalemate.music')).toBe('off');
    });

    it.each(['/play/', '/StalemateSite/play/turdtris.html'])(
        'keeps %s quiet until explicit opt-in, ignoring an old resume position',
        (pathname) => {
            const storage = {
                getItem: (key) => store.get(key) ?? null,
                setItem: (key, value) => store.set(key, value)
            };
            store.set('turdsuite_music_playback_v1', '{"v":1,"seconds":20}');
            const win = loadPref(storage, 'https://stalemate.band' + pathname);
            expect(win.StalemateMusicPref.read()).toBe('off');
            expect(win.StalemateMusicPref.canPlayOnDemand()).toBe(true);
            expect(store.has('stalemate.music')).toBe(false);
            store.set('stalemate.music', 'invalid');
            expect(win.StalemateMusicPref.read()).toBe('off');
            win.StalemateMusicPref.write('on');
            expect(store.get('stalemate.music')).toBe('on');
            expect(win.StalemateMusicPref.isOn()).toBe(true);
            win.StalemateMusicPref.write('off');
            expect(win.StalemateMusicPref.canPlayOnDemand()).toBe(false);
            win.close();
        }
    );

    it('blocks stalemate site player play when off', async () => {
        const storage = {
            getItem: (k) => store.get(k) ?? null,
            setItem: (k, v) => store.set(k, v)
        };
        const win = loadPref(storage);
        win.StalemateMusicPref.write('off');
        const site = win.document.getElementById('stalemate-site-player');
        await site.play();
        expect(site.paused).toBe(true);
    });

    it('blocks QR landing audio play when off', async () => {
        const storage = {
            getItem: (k) => store.get(k) ?? null,
            setItem: (k, v) => store.set(k, v)
        };
        const dom = new JSDOM('<!DOCTYPE html><html><body><audio data-qr-audio></audio></body></html>', {
            url: 'https://stalemate.band/qr/',
            runScripts: 'outside-only'
        });
        const { window } = dom;
        Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
        window.eval(source);
        window.StalemateMusicPref.write('off');
        const qr = window.document.querySelector('[data-qr-audio]');
        await qr.play();
        expect(qr.paused).toBe(true);
    });

    it('pauseAllMedia pauses QR audio when preference is off', () => {
        const storage = {
            getItem: (k) => store.get(k) ?? null,
            setItem: (k, v) => store.set(k, v)
        };
        const dom = new JSDOM('<!DOCTYPE html><html><body><audio data-qr-audio></audio></body></html>', {
            url: 'https://stalemate.band/qr/',
            runScripts: 'outside-only'
        });
        const { window } = dom;
        Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
        window.eval(source);
        const qr = window.document.querySelector('[data-qr-audio]');
        let paused = false;
        qr.pause = () => { paused = true; };
        window.StalemateMusicPref.write('off');
        window.StalemateMusicPref.pauseAllMedia();
        expect(paused).toBe(true);
    });

    it('allows user-started non-site media when off', async () => {
        const storage = {
            getItem: (k) => store.get(k) ?? null,
            setItem: (k, v) => store.set(k, v)
        };
        const win = loadPref(storage);
        win.StalemateMusicPref.write('off');
        const video = win.document.createElement('video');
        let nativeCalled = false;
        const nativePlay = win.HTMLMediaElement.prototype.play;
        win.HTMLMediaElement.prototype.play = function playStub() {
            nativeCalled = true;
            return Promise.resolve();
        };
        await video.play();
        expect(nativeCalled).toBe(true);
        win.HTMLMediaElement.prototype.play = nativePlay;
    });
});

describe('music toggle markup', () => {
    const sitePages = ['index.html', '404.html', 'qr/index.html', 'play/index.html'];

    it('includes a site music toggle on every public surface page', () => {
        for (const relativePath of sitePages) {
            const html = readFileSync(path.join(repoRoot, relativePath), 'utf8');
            expect(html, relativePath).toMatch(/data-music-toggle/);
            expect(html, relativePath).toMatch(/music-preference\.js/);
        }
    });

    it('loads the shared site player on the homepage and play hub', () => {
        expect(readFileSync(path.join(repoRoot, 'index.html'), 'utf8')).toContain('js/site-player.js');
        expect(readFileSync(path.join(repoRoot, 'play/index.html'), 'utf8')).toContain('js/site-player.js');
    });

    it('loads music preference on every vendored play page', () => {
        const playDir = path.join(repoRoot, 'play');
        expect(readFileSync(path.join(playDir, 'VENDORED.txt'), 'utf8')).toContain('Turdanoid');
        for (const name of readdirSync(playDir).filter((n) => n.endsWith('.html'))) {
            const html = readFileSync(path.join(playDir, name), 'utf8');
            expect(html, name).toContain('music-preference.js');
            expect(html, name).toContain('play-music-pref.js');
            expect(html, name).toMatch(/play-track\.js.*play-music-pref\.js.*<\/body>/s);
        }
    });
});
