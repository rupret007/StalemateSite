// @vitest-environment node

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { disallowedEmbedAttributes } from './streaming-allowlist.js';
import { describe, expect, it } from 'vitest';

const repoRoot = join(fileURLToPath(new URL('../..', import.meta.url)));

const PUBLIC_COPY = [
    'index.html',
    '404.html',
    'qr/index.html',
    'tap/index.html',
    'script.js',
    'show-state.js',
    'countdown.js',
    'site-base.js',
    'assets/og.svg',
    'assets/hero-stage.svg',
    'assets/mark.svg'
];

describe('content boundaries', () => {
    it('keeps confirmed facts and finished CTAs without template slots', async () => {
        const home = await readFile(join(repoRoot, 'index.html'), 'utf8');
        const readme = await readFile(join(repoRoot, 'README.md'), 'utf8');
        expect(home).not.toMatch(/Better Than Now|named cut|on this page|A lyric video\. A Saturday set\.|Originals\. Punk rock\. Live\./);
        expect(home).toContain('Manic');
        expect(home).toMatch(/punk rock/i);
        expect(home).toContain('All originals. All too loud.');
        expect(home).toContain('We wrote these. Sorry in advance.');
        expect(home).toContain('Original punk rock, played loud and a little sloppy.');
        expect(home).not.toContain('Stalemate writes the songs');
        expect(home).toContain('Dallas-area punk rock. Loud on purpose.');
        expect(home).not.toMatch(/Lewisville|Flower Mound/);
        expect((home.match(/Dallas-area/g) || []).length).toBe(1);
        expect(home).not.toContain('foundingLocation');
        expect(home).not.toMatch(/Two-tone|two-tone/i);
        expect(home).not.toMatch(/SoCal|Southern California|do not link|other act|Head2Wall/i);
        expect(home).not.toMatch(/Ska \/ punk/i);
        expect(home).not.toMatch(/ska\/punk/i);
        expect(home).toContain('https://studio801.ticketspice.com/rockin-october');
        expect(home).toContain('Choose October 24, then select Stalemate at checkout.');
        expect(home).toContain('Full festival lineup');
        expect(home).toContain('href="#top">Home');
        expect(home).toContain('href="#about">About');
        expect(home).not.toMatch(/href=["'][^"']*(epk|qr)[^"']*["']/i);
        expect(home).not.toMatch(/Press kit|QR landing|>Press</);
        expect(home).toContain('https://rockinoctober.com');
        expect(home).toContain('class="button button--listen"');
        expect(home).toContain('2026-10-24T16:45:00-05:00');
        expect(home).toContain('Rockin’ October');
        expect(home).toContain('Los Amigo’s');
        expect(home).toContain('Get Saturday tickets');
        expect(home).toContain('assets/manic.mp4');
        expect(home).toContain('Hear it loud Oct 24');
        expect(home).toContain('at Los Amigo’s, Plano');
        expect(home).toContain('https://www.instagram.com/stalemate.punk/');
        expect(home).toContain('https://www.youtube.com/@stalemate.punkband');
        expect(home).toContain('https://www.facebook.com/stalemate.band/');
        expect(home).toContain('class="hero-video__player"');
        expect(home).not.toMatch(/\bautoplay\b/);
        expect(home).not.toMatch(/id="(music|video|follow|merch)"/);
        expect(disallowedEmbedAttributes(home)).toEqual([]);
        expect(home).toContain('data-contact-form');
        expect(home).toContain('Open email draft');
        expect(home).not.toContain('formsubmit.co');
        expect(home).not.toMatch(/\[(DATE\/VENUE|MAILING LIST TOOL|MERCH|BOOKING EMAIL|HANDLE|STREAM LINK|CITY) NEEDED\]/);
        expect(home).not.toMatch(/\bTBA\b|coming soon|\blorem\b|\bplaceholder\b/i);
        expect(home).not.toMatch(/\b(?:your|enter (?:a|an|your)) (?:band name|city|email(?: address)?|handle|link|name) here\b/i);
        expect(home).not.toMatch(/A1\s*·/);
        expect(home).not.toMatch(/E4\s*·/);
        expect(readme).toContain('original songs');
        expect(readme).not.toMatch(/Lewisville|Flower Mound/);
        expect(readme).toContain('Member names and roles');
        expect(readme).toContain('show-ticket-rockin-october');
        expect(readme).toContain('This dated fallback cannot expire without JavaScript');
        expect(readme).not.toMatch(/\[(MAILING LIST TOOL|MERCH|BOOKING EMAIL|HANDLE) NEEDED\]/);
    });

    it('gives social links a 46px floor so tap targets stay at or above 44px', async () => {
        const css = await readFile(join(repoRoot, 'styles.css'), 'utf8');
        expect(css).toMatch(/\.social-link\s*\{[^}]*min-height:\s*46px/);
        expect(css).toMatch(/\.social-link\s*\{[^}]*min-width:\s*46px/);
    });

    it('confines member names to the approved About list', async () => {
        for (const relativePath of PUBLIC_COPY) {
            const original = await readFile(join(repoRoot, relativePath), 'utf8');
            const source = relativePath === 'index.html'
                ? original.replace(/<ul class="band-members"[^>]*>[\s\S]*?<\/ul>/, '')
                : original;
            expect(source, relativePath).not.toMatch(/\bJeff\b/);
            expect(source, relativePath).not.toMatch(/\bChe\b/);
            expect(source, relativePath).not.toMatch(/\bSean\b/);
            expect(source, relativePath).not.toMatch(/JEFF\s*[·•]\s*CHE\s*[·•]\s*SEAN/i);
        }
    });

    it('does not publish press or EPK pages (the QR keychain landing is intentional)', async () => {
        const { access } = await import('node:fs/promises');
        for (const relativePath of ['epk/index.html', 'embed-placeholder.html']) {
            await expect(access(join(repoRoot, relativePath))).rejects.toMatchObject({ code: 'ENOENT' });
        }
    });

    it('keeps Lewisville and Flower Mound off every public surface', async () => {
        for (const relativePath of [...PUBLIC_COPY, 'README.md']) {
            const source = await readFile(join(repoRoot, relativePath), 'utf8');
            expect(source, relativePath).not.toMatch(/Lewisville|Flower Mound/);
        }
    });
});
