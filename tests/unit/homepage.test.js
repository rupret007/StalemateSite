import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const htmlPath = path.join(repoRoot, 'index.html');
const scriptPath = path.join(repoRoot, 'script.js');
const rawHtml = fs.readFileSync(htmlPath, 'utf8')
    .replace(/<script\b[^>]*\bsrc=["']script\.js["'][^>]*><\/script>/i, '')
    .replace(/<script\b[^>]*\bsrc=["']show-state\.js["'][^>]*><\/script>/i, '')
    .replace(/<script\b[^>]*\bsrc=["']countdown\.js["'][^>]*><\/script>/i, '')
    .replace(/<script\b[^>]*\bsrc=["']site-base\.js["'][^>]*><\/script>/i, '');
const scriptSource = fs.readFileSync(scriptPath, 'utf8');
const siteBaseSource = fs.readFileSync(path.join(repoRoot, 'site-base.js'), 'utf8');

function loadHomepage({ share, writeText } = {}) {
    const dom = new JSDOM(rawHtml, {
        pretendToBeVisual: true,
        runScripts: 'dangerously',
        url: 'http://127.0.0.1:4320/'
    });
    const { window } = dom;

    if (share !== undefined) {
        Object.defineProperty(window.navigator, 'share', { configurable: true, value: share });
    }
    if (writeText !== undefined) {
        Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText } });
    }

    window.eval(siteBaseSource);
    window.eval(scriptSource);
    window.document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));

    return { document: window.document, window };
}

async function settle() {
    for (let tick = 0; tick < 12; tick += 1) await Promise.resolve();
}

function deferred() {
    let resolve;
    const promise = new Promise((yes) => { resolve = yes; });
    return { promise, resolve };
}

describe('homepage script behavior', () => {
    it('names the daily arcade task and badge once without repeating them in the description', () => {
        const { document, window } = loadHomepage();
        window.eval(fs.readFileSync(path.join(repoRoot, 'play/games/suite-progress-core.js'), 'utf8'));
        document.querySelector('[data-arcade-catalog]').dispatchEvent(new window.Event('load'));

        const pick = document.querySelector('[data-arcade-pick]');
        expect(pick.hidden).toBe(false);
        const nameIds = pick.getAttribute('aria-labelledby').split(/\s+/);
        const descriptionIds = (pick.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
        expect(nameIds).toEqual(['pick-label', 'pick-game', 'pick-task', 'pick-badge', 'pick-action']);
        // A word named twice is announced twice by a screen reader.
        expect(descriptionIds.filter(id => nameIds.includes(id))).toEqual([]);
        window.close();
    });

    it('hides a failed logo and creates exactly one fallback across repeated errors', () => {
        const { document, window } = loadHomepage();
        const brand = document.querySelector('.brand');
        const logo = document.getElementById('logo');

        logo.dispatchEvent(new window.Event('error'));
        logo.dispatchEvent(new window.Event('error'));

        const fallbacks = document.querySelectorAll('.logo-fallback');
        expect(logo.hidden).toBe(true);
        expect(fallbacks).toHaveLength(1);
        expect(fallbacks[0].textContent).toBe('STALEMATE');
        expect(brand.contains(fallbacks[0])).toBe(true);
    });

    it('has no dummy preview embeds and ships a real contact form', () => {
        const { document } = loadHomepage();
        expect(document.querySelector('[data-embed]')).toBeNull();
        expect(document.querySelector('[data-load-preview]')).toBeNull();
        expect(document.querySelector('iframe')).toBeNull();
        const form = document.querySelector('[data-contact-form]');
        expect(form).toBeTruthy();
        expect(form.getAttribute('method')).toBe('dialog');
        expect(form.hasAttribute('action')).toBe(false);
        expect(document.querySelector('#music')).toBeNull();
        expect(document.querySelector('#merch')).toBeNull();
        expect(document.querySelector('meta[name="viewport"]').getAttribute('content')).toMatch(/viewport-fit=cover/);
        const video = document.querySelector('.hero-video__player');
        expect(video).toBeTruthy();
        expect(video.hasAttribute('autoplay')).toBe(false);
        expect(video.getAttribute('preload')).toBe('none');
        expect(video.hasAttribute('playsinline')).toBe(true);
        expect(video.querySelector('source').getAttribute('src')).toBe('assets/manic.mp4');
    });
});

describe('share and copy single-flight behavior', () => {
    it('re-enables Copy after a Share click interleaves while Copy is still pending', async () => {
        const pendingCopy = deferred();
        let shareCalls = 0;
        const share = () => { shareCalls++; return Promise.resolve(); };
        const writeText = () => pendingCopy.promise;
        const { document } = loadHomepage({ share, writeText });
        const shareButton = document.querySelector('[data-share-band]');
        const copyButton = document.querySelector('[data-copy-band]');
        const status = document.querySelector('[data-share-status]');

        copyButton.focus();
        copyButton.click();
        expect(document.activeElement).toBe(copyButton);
        expect(copyButton.getAttribute('aria-disabled')).toBe('true');
        shareButton.click();
        await settle();
        expect(shareCalls).toBe(0);
        expect(shareButton.getAttribute('aria-disabled')).toBe('true');
        pendingCopy.resolve();
        await settle();
        expect(copyButton.getAttribute('aria-disabled')).toBe('false');
        expect(shareButton.getAttribute('aria-disabled')).toBe('false');
        expect(status.textContent).toBe('Band website copied.');
    });

    it('does not copy automatically when the native share sheet is canceled', async () => {
        const share = () => Promise.reject(Object.assign(new Error('Cancelled'), { name: 'AbortError' }));
        const writeTextSpy = (...args) => { writeTextSpy.calls.push(args); return Promise.resolve(); };
        writeTextSpy.calls = [];
        const { document } = loadHomepage({ share, writeText: writeTextSpy });
        const shareButton = document.querySelector('[data-share-band]');
        const status = document.querySelector('[data-share-status]');

        shareButton.click();
        await settle();
        expect(writeTextSpy.calls).toHaveLength(0);
        expect(status.textContent).toMatch(/cancel/i);
        expect(shareButton.getAttribute('aria-disabled')).toBe('false');
    });
});
