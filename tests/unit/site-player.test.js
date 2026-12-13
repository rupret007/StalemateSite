import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, beforeEach } from 'vitest';
import { JSDOM } from 'jsdom';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const playerSource = readFileSync(path.join(repoRoot, 'js/site-player.js'), 'utf8');
const baseSource = readFileSync(path.join(repoRoot, 'site-base.js'), 'utf8');
const prefSource = readFileSync(path.join(repoRoot, 'js/music-preference.js'), 'utf8');

function loadPlayer(storage, bodyHtml) {
    const dom = new JSDOM(`<!DOCTYPE html><html><body>${bodyHtml || '<button data-site-play="manic" type="button">Play</button>'}</body></html>`, {
        url: 'https://stalemate.band/',
        runScripts: 'outside-only'
    });
    const { window } = dom;
    Object.defineProperty(window, 'localStorage', {
        value: {
            getItem: (k) => storage.get(k) ?? null,
            setItem: (k, v) => storage.set(k, v)
        },
        configurable: true
    });
    window.eval(baseSource);
    window.eval(prefSource);
    window.eval(playerSource);
    window.document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));
    return window;
}

describe('site player', () => {
    let storage;

    beforeEach(() => {
        storage = new Map();
    });

    it('resolves manic under play/stalemate on the homepage', () => {
        const win = loadPlayer(storage);
        expect(win.StalemateSitePlayer.trackSrc('manic')).toBe('/play/stalemate/manic.m4a');
    });

    it('does not play when site music is off', async () => {
        const win = loadPlayer(storage);
        win.StalemateMusicPref.write('off');
        await win.StalemateSitePlayer.play('manic');
        const el = win.document.getElementById('stalemate-site-player');
        expect(el).toBeNull();
    });

    it('shows status when play is blocked because site music is off', async () => {
        const win = loadPlayer(storage);
        win.StalemateMusicPref.write('off');
        const button = win.document.querySelector('[data-site-play="manic"]');
        // jsdom has no scrolling implementation. Verify the real player asks
        // to reveal its own status without moving the whole page.
        const scrolls = [];
        win.HTMLElement.prototype.scrollIntoView = function (options) {
            scrolls.push({ element: this, options });
        };
        button.click();
        const status = win.document.getElementById('stalemate-site-play-status');
        expect(status).not.toBeNull();
        expect(status.hidden).toBe(false);
        expect(status.textContent).toMatch(/Site music is off/i);
        expect(scrolls).toHaveLength(1);
        expect(scrolls[0].element).toBe(status);
        expect(scrolls[0].options).toEqual({ block: 'nearest', behavior: 'instant' });
    });

    it('pauses when another media element starts playing', async () => {
        const win = loadPlayer(storage);
        win.HTMLMediaElement.prototype.play = function playStub() {
            return Promise.resolve();
        };
        await win.StalemateSitePlayer.play('manic');
        const el = win.document.getElementById('stalemate-site-player');
        let pausedCalled = false;
        el.pause = () => { pausedCalled = true; };

        const other = win.document.createElement('video');
        win.document.body.appendChild(other);
        other.dispatchEvent(new win.Event('play'));

        expect(pausedCalled).toBe(true);
    });

    it('restores the original accessible name after a track opens', async () => {
        const win = loadPlayer(storage, '<button data-site-play="andrea" type="button" data-site-play-label="Play here" aria-label="Play Andrea here">Play here</button>');
        try {
            let resolvePlay;
            win.HTMLMediaElement.prototype.play = () => new Promise(resolve => { resolvePlay = resolve; });
            const button = win.document.querySelector('[data-site-play="andrea"]');
            button.click();
            expect(button.getAttribute('aria-label')).toBe('Opening Andrea');
            resolvePlay();
            await Promise.resolve();
            expect(button.textContent).toBe('Play here');
            expect(button.getAttribute('aria-label')).toBe('Play Andrea here');
            expect(button.hasAttribute('aria-disabled')).toBe(false);
        } finally {
            win.close();
        }
    });

    it('makes pause available when native playback advances without resolving play', async () => {
        const win = loadPlayer(storage, '<button data-site-play="manic" type="button" data-site-play-label="Play Manic" data-site-pause-label="Pause Manic">Play Manic</button>');
        try {
            let rejectPlay;
            win.HTMLMediaElement.prototype.play = () => new Promise((resolve, reject) => { rejectPlay = reject; });
            const button = win.document.querySelector('button');
            button.click();
            const el = win.document.getElementById('stalemate-site-player');
            let seconds = 0.04;
            let seeking = false;
            let currentSrc = el.src;
            Object.defineProperties(el, {
                paused: { get: () => false },
                seeking: { get: () => seeking },
                currentTime: { get: () => seconds },
                currentSrc: { get: () => currentSrc },
            });

            const progress = () => el.dispatchEvent(new win.Event('timeupdate'));
            progress();
            expect(button.getAttribute('aria-disabled')).toBe('true');

            seconds = 0.25;
            seeking = true;
            progress();
            expect(button.getAttribute('aria-disabled')).toBe('true');

            seeking = false;
            currentSrc = 'https://stalemate.band/play/stalemate/andrea.m4a';
            progress();
            expect(button.getAttribute('aria-disabled')).toBe('true');

            currentSrc = el.src;
            progress();
            expect(button.textContent).toBe('Pause Manic');
            expect(button.getAttribute('aria-disabled')).toBeNull();
            expect(button.getAttribute('aria-pressed')).toBe('true');

            rejectPlay(new Error('Late playback promise'));
            await new Promise(resolve => setImmediate(resolve));
            expect(button.hasAttribute('data-site-play-reload')).toBe(false);
            expect(button.getAttribute('aria-pressed')).toBe('true');
        } finally {
            win.close();
        }
    });

    it('keeps both controls usable when a track is replaced and an old request rejects', async () => {
        const win = loadPlayer(storage, '<button data-site-play="manic" type="button" data-site-play-label="Play Manic">Play Manic</button><button data-site-play="andrea" type="button" data-site-play-label="Play Andrea" aria-label="Play Andrea here">Play Andrea</button>');
        try {
            const attempts = [];
            win.HTMLMediaElement.prototype.play = () => new Promise((resolve, reject) => attempts.push({ resolve, reject }));
            const [manic, andrea] = win.document.querySelectorAll('[data-site-play]');
            manic.click();
            andrea.click();
            expect(manic.hasAttribute('aria-disabled')).toBe(false);
            expect(manic.hasAttribute('aria-label')).toBe(false);
            expect(manic.textContent).toBe('Play Manic');
            manic.click();
            expect(andrea.getAttribute('aria-label')).toBe('Play Andrea here');
            expect(andrea.hasAttribute('aria-disabled')).toBe(false);
            attempts[0].reject(new Error('Superseded playback'));
            await new Promise(resolve => setImmediate(resolve));
            expect(manic.getAttribute('aria-disabled')).toBe('true');
            expect(manic.getAttribute('aria-label')).toBe('Opening Manic');
            attempts[1].resolve();
            attempts[2].resolve();
            await new Promise(resolve => setImmediate(resolve));
            expect(manic.hasAttribute('aria-disabled')).toBe(false);
            expect(manic.hasAttribute('aria-label')).toBe(false);
        } finally {
            win.close();
        }
    });

    it.each(['mute', 'video'])('does not report a failed track after %s interrupts a pending load', async (interrupt) => {
        const win = loadPlayer(storage, '<button type="button" data-music-toggle>Music on</button><button data-site-play="manic" type="button" data-site-play-label="Play here" aria-label="Play Manic here">Play here</button>');
        try {
            let rejectPlay;
            win.HTMLMediaElement.prototype.play = () => new Promise((resolve, reject) => { rejectPlay = reject; });
            win.HTMLMediaElement.prototype.pause = () => rejectPlay?.(new win.DOMException('Paused', 'AbortError'));
            win.HTMLMediaElement.prototype.load = () => {};
            const button = win.document.querySelector('[data-site-play]');
            button.click();
            expect(button.getAttribute('aria-label')).toBe('Opening Manic');
            if (interrupt === 'mute') {
                win.document.querySelector('[data-music-toggle]').click();
            } else {
                const video = win.document.createElement('video');
                win.document.body.appendChild(video);
                video.dispatchEvent(new win.Event('play'));
            }
            await new Promise(resolve => setImmediate(resolve));
            expect(button.hasAttribute('aria-disabled')).toBe(false);
            expect(button.getAttribute('aria-label')).toBe('Play Manic here');
            expect(button.hasAttribute('data-site-play-reload')).toBe(false);
            expect(win.document.querySelector('audio').hasAttribute('src')).toBe(false);
        } finally {
            win.close();
        }
    });

    it('enters reload state after a load error', () => {
        const win = loadPlayer(storage, '<li data-listen-track><button data-site-play="andrea" type="button" data-site-play-label="▶ PLAY HERE" aria-label="Play Andrea here">▶ PLAY HERE</button></li>');
        win.HTMLMediaElement.prototype.play = function playStub() {
            return Promise.resolve();
        };
        const button = win.document.querySelector('[data-site-play="andrea"]');
        button.click();
        const el = win.document.getElementById('stalemate-site-player');
        el.dispatchEvent(new win.Event('error'));
        expect(button.textContent).toBe('Reload player');
        expect(button.getAttribute('aria-label')).toBe('Reload Andrea here');
        const status = win.document.querySelector('[data-site-play-status]');
        expect(status.hidden).toBe(false);
        expect(status.textContent).toMatch(/could not be opened/);
    });

    it('resets load UI on pagehide', () => {
        const win = loadPlayer(storage, '<li data-listen-track><button data-site-play="andrea" type="button" data-site-play-label="▶ PLAY HERE" aria-label="Play Andrea here">▶ PLAY HERE</button></li>');
        win.HTMLMediaElement.prototype.play = function playStub() {
            return Promise.resolve();
        };
        const button = win.document.querySelector('[data-site-play="andrea"]');
        button.click();
        const el = win.document.getElementById('stalemate-site-player');
        el.dispatchEvent(new win.Event('error'));
        expect(button.textContent).toBe('Reload player');
        win.dispatchEvent(new win.Event('pagehide'));
        expect(button.textContent).toBe('▶ PLAY HERE');
        expect(button.getAttribute('aria-label')).toBe('Play Andrea here');
        expect(win.document.querySelector('[data-site-play-status]').textContent).toBe('');
    });
});
