// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../js/count.js', import.meta.url), 'utf8');
const windows = [];
function boot({ denied = false, toggle = false, optOut = false } = {}) {
    const dom = new JSDOM('<script data-goatcounter="https://stalemate.goatcounter.com/count"></script>', {
        url: 'https://stalemate.band/' + (toggle ? '#toggle-goatcounter' : ''), runScripts: 'outside-only', pretendToBeVisual: true
    });
    const w = dom.window; windows.push(w);
    if (optOut) w.localStorage.setItem('skipgc', 't');
    if (denied === 'write') {
        const storage = w.localStorage;
        Object.defineProperty(w, 'localStorage', { value: {
            getItem: storage.getItem.bind(storage), removeItem: storage.removeItem.bind(storage),
            setItem() { throw new w.DOMException('Storage full', 'QuotaExceededError'); }
        } });
    } else if (denied) Object.defineProperty(w, 'localStorage', { get() { throw new w.DOMException('Storage denied', 'SecurityError'); } });
    const send = vi.fn(() => true); Object.defineProperty(w.navigator, 'sendBeacon', { value: send });
    w.alert = vi.fn(); w.console.warn = vi.fn(); w.goatcounter = { no_onload: true };
    return { w, send, run: () => w.eval(source) };
}
afterEach(() => windows.splice(0).forEach(w => w.close()));

describe('analytics storage failure', () => {
    it('keeps counting disabled if browser storage is missing', () => {
        const page = boot();
        Object.defineProperty(page.w, 'localStorage', { value: null });
        page.run();
        page.w.goatcounter.count();
        expect(page.send).not.toHaveBeenCalled();
        expect(page.w.document.querySelector('img')).toBeNull();
    });

    it('stops safely if the browser blocks a beacon with an exception', () => {
        const page = boot();
        page.send.mockImplementation(() => { throw new Error('Blocked'); });
        page.run();
        expect(() => page.w.goatcounter.count()).not.toThrow();
        expect(page.w.document.querySelector('img')).toBeNull();
    });

    it.each(['load', 'error'])('removes the fallback pixel on %s', type => {
        const page = boot();
        page.send.mockReturnValue(false);
        page.run();
        page.w.goatcounter.count();
        const pixel = page.w.document.querySelector('img');
        expect(pixel.referrerPolicy).toBe('no-referrer');
        pixel.dispatchEvent(new page.w.Event(type));
        expect(page.w.document.querySelector('img')).toBeNull();
    });

    it('matches the recorded checksum for the shipped analytics client', () => {
        const record = JSON.parse(readFileSync(new URL('../../js/count.PROVENANCE.json', import.meta.url), 'utf8'));
        expect(createHash('sha256').update(source).digest('hex')).toBe(record.sha256);
    });

    it('keeps public referral attribution and omits IPs and local device names', () => {
        const page = boot();
        page.run();
        const referral = referrer => page.w.goatcounter.get_data({ referrer }).r;
        expect(referral('https://example.org/gigs?invite=private')).toBe('https://example.org');
        for (const origin of ['https://ts.net', 'https://ts.net.example.org']) {
            expect(referral(origin + '/shows')).toBe(origin);
        }
        for (const address of [
            'http://192.0.2.10:8080/rehearsal', 'https://[2001:db8::1]/show',
            'http://localhost:4173/', 'http://rehearsal/', 'https://stage.local./',
            'http://mixer.home.arpa/', 'http://band.internal/', 'http://preview.lan/',
            'https://piano.fixtureband.ts.net:8443/room', 'https://DESK.FixtureBand.TS.NET./'
        ]) expect(referral(address)).toBe('');
    });

    it.each([['globalPrivacyControl', true], ['doNotTrack', '1']])(
        'honors the browser privacy preference %s before sending or falling back to an image',
        (preference, value) => {
            const page = boot();
            Object.defineProperty(page.w.navigator, preference, { value });
            page.run();
            page.w.goatcounter.count({ path: 'hub-open', event: true });
            expect(page.send).not.toHaveBeenCalled();
            expect(page.w.document.querySelector('img')).toBeNull();
        }
    );

    it.each([false, true])('skips counting without throwing when storage is denied (toggle=%s)', toggle => {
        const page = boot({ denied: true, toggle });
        expect(page.run).not.toThrow();
        expect(() => page.w.goatcounter.count({ path: 'test', event: true })).not.toThrow();
        expect(page.send).not.toHaveBeenCalled();
        expect(page.w.document.querySelector('img')).toBeNull();
    });

    it('continues honoring a stored opt-out and permits normal counting otherwise', () => {
        for (const optOut of [true, false]) {
            const page = boot({ optOut }); page.run(); page.w.goatcounter.count({ path: 'test', event: true });
            expect(page.send).toHaveBeenCalledTimes(optOut ? 0 : 1);
        }
    });

    it('still toggles and persists the existing opt-out when storage is available', () => {
        const page = boot({ toggle: true }); page.run();
        expect(page.w.localStorage.getItem('skipgc')).toBe('t');
        page.run(); expect(page.w.localStorage.getItem('skipgc')).toBeNull();
    });

    it('keeps a requested opt-out for this page when its storage write fails', () => {
        const page = boot({ denied: 'write', toggle: true }); page.run();
        page.w.goatcounter.count({ path: 'test', event: true });
        expect(page.send).not.toHaveBeenCalled();
    });
});
