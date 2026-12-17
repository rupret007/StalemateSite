// @vitest-environment node
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../js/count.js', import.meta.url), 'utf8');
const windows = [];

function boot(url, canonical = 'https://stalemate.band/') {
    const dom = new JSDOM(
        `<link rel="canonical" href="${canonical}"><script data-goatcounter="https://stalemate.goatcounter.com/count"></script>`,
        { url, runScripts: 'outside-only', pretendToBeVisual: true }
    );
    const w = dom.window;
    windows.push(w);
    const send = vi.fn(() => true);
    Object.defineProperty(w.navigator, 'sendBeacon', { value: send });
    w.goatcounter = { no_onload: true };
    w.eval(source);
    return { w, send };
}

function hit(endpoint) {
    const params = new URL(endpoint).searchParams;
    return { path: params.get('p'), query: params.get('q'), raw: endpoint };
}

afterEach(() => windows.splice(0).forEach(w => w.close()));

describe('GoatCounter UTM campaigns', () => {
    it.each([
        'fan@example.org', 'https://example.org/?key=secret', '  //example.org/',
        'promo\n', 'promo\u007f', 'a'.repeat(129)
    ])('drops unsafe values from pageviews and events and keeps the next valid value (%s)', bad => {
        const encoded = encodeURIComponent(bad);
        const page = boot(`https://stalemate.band/?utm_source=${encoded}&utm_campaign=${encoded}&utm_campaign=sm_bio_linktree`);
        for (const args of [{}, { event: true, path: 'manic-video-play' }]) {
            expect(hit(page.w.goatcounter.url(args)).query).toBe('?utm_campaign=sm_bio_linktree');
        }
    });

    it('preserves a 128-character label and strips internal referrals', () => {
        const label = 'a'.repeat(128);
        const page = boot(`https://stalemate.band/?utm_content=${label}`);
        expect(hit(page.w.goatcounter.url()).query).toBe('?utm_content=' + label);
        for (const referrer of ['https://stalemate.band/play/', 'https://www.stalemate.band/']) {
            expect(page.w.goatcounter.get_data({ referrer }).r).toBe('');
        }
        expect(page.w.goatcounter.get_data({ referrer: 'https://www.stalemate.band.example.org/' }).r)
            .toBe('https://www.stalemate.band.example.org');
    });

    it('forwards an approved Manic campaign on the pageview query without renaming the path', () => {
        const page = boot('https://stalemate.band/?utm_source=fb&utm_medium=paid&utm_campaign=sm_manic_a_t1_fb_paid&fbclid=click-secret&email=fan%40example.com');
        const beacon = hit(page.w.goatcounter.url());
        expect(beacon.path).toBe('/');
        expect(beacon.query).toBe('?utm_source=fb&utm_medium=paid&utm_campaign=sm_manic_a_t1_fb_paid');
        expect(beacon.raw).not.toMatch(/fbclid|email|fan@|manic-15s/);
    });

    it('passes allowlisted UTM parameters on q and leaves the canonical path clean', () => {
        const page = boot('https://stalemate.band/?utm_content=hero+spot&email=fan%40example.com&utm_source=ig&fbclid=abc&utm_campaign=rockin%26roll&utm_medium=social&utm_term=secret#private=fan@example.com');
        page.w.goatcounter.count();
        const beacon = hit(page.send.mock.calls[0][0]);
        expect(beacon.path).toBe('/');
        expect(beacon.query).toBe('?utm_source=ig&utm_medium=social&utm_campaign=rockin%26roll&utm_content=hero%20spot');
        const campaign = new URLSearchParams(beacon.query);
        expect(campaign.get('utm_source')).toBe('ig');
        expect(campaign.get('utm_medium')).toBe('social');
        expect(campaign.get('utm_campaign')).toBe('rockin&roll');
        expect(campaign.get('utm_content')).toBe('hero spot');
        expect(beacon.raw).not.toMatch(/email|fbclid|utm_term|fan@|private=/);
        expect(page.w.goatcounter.get_data({ referrer: 'https://example.org/gigs?invite=private&utm_source=ig' }).r)
            .toBe('https://example.org');
    });

    it('reads the visitor query when the canonical URL has no parameters', () => {
        const page = boot(
            'https://stalemate.band/play/chess.html?utm_source=poster&token=session-secret&utm_medium=print',
            'https://stalemate.band/play/'
        );
        const beacon = hit(page.w.goatcounter.url());
        expect(beacon.path).toBe('/play/');
        expect(beacon.query).toBe('?utm_source=poster&utm_medium=print');
        expect(beacon.raw).not.toContain('session-secret');
        expect(beacon.raw).not.toContain('token');
    });

    it('omits q when every parameter is outside the allowlist', () => {
        const page = boot('https://stalemate.band/?fbclid=abc&email=fan%40example.com&utm_term=punk&gclid=1&ref=friend');
        const beacon = hit(page.w.goatcounter.url());
        expect(beacon.path).toBe('/');
        expect(beacon.query).toBeNull();
        expect(beacon.raw).not.toMatch(/fbclid|email|utm_term|gclid|ref=|fan@|friend/);
    });

    it('keeps the first non-empty value and ignores blank or broken parameters', () => {
        const page = boot('https://stalemate.band/?utm_source=&utm_source=first&utm_source=second&utm_medium=%&utm_campaign=%20%20&utm_content=bio');
        expect(hit(page.w.goatcounter.url()).query).toBe('?utm_source=first&utm_content=bio');
    });

    it('normalizes names and still withholds non-allowlisted parameters from events', () => {
        const page = boot('https://stalemate.band/listen?UTM_Source=IG&Utm_Medium=Social&utm_campaign=Rockin&utm_content=Hero&email=fan%40example.com');
        const beacon = hit(page.w.goatcounter.url({ path: 'show-directions', event: true }));
        expect(beacon.path).toBe('show-directions');
        expect(new URL(beacon.raw).searchParams.get('e')).toBe('true');
        expect(beacon.query).toBe('?utm_source=IG&utm_medium=Social&utm_campaign=Rockin&utm_content=Hero');
        expect(beacon.raw).not.toMatch(/email|fan@/);
    });
});
