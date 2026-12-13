// @vitest-environment node

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = join(fileURLToPath(new URL('../..', import.meta.url)));

const CONTACT_NAV_PAGES = [
    { file: 'index.html', contactHref: '#contact' },
    { file: '404.html', contactHref: 'https://stalemate.band/#contact' },
    { file: 'qr/index.html', contactHref: '../#contact' },
    { file: 'play/index.html', contactHref: '../#contact' },
    { file: 'tap/index.html', contactHref: '../#contact' }
];

function navBlocks(html) {
    const blocks = [];
    const navRe = /<nav\b[^>]*>[\s\S]*?<\/nav>/gi;
    let match;
    while ((match = navRe.exec(html)) !== null) {
        blocks.push(match[0]);
    }
    return blocks;
}

function hasContactLink(html, href) {
    const needle = `href="${href}"`;
    const alt = `href='${href}'`;
    return navBlocks(html).some((block) => block.includes(needle) || block.includes(alt));
}

describe('contact section', () => {
    it('homepage booking is a local draft, with independent mail and social options', () => {
        const html = readFileSync(join(repoRoot, 'index.html'), 'utf8');
        expect(html).toContain('id="contact"');
        const form = html.match(/<form[^>]*data-contact-form[^>]*>[\s\S]*?<\/form>/)[0];
        expect(form).toContain('method="dialog"');
        expect(form).toMatch(/<form[^>]* hidden>/);
        expect(form).not.toMatch(/\b(?:name|action|formaction)=/);
        expect(form).toContain('Open email draft');
        expect(form).toContain('Copy draft');
        expect(html).not.toMatch(/formsubmit\.co|contact-sent|contact-thanks/);
        expect(html.match(/href="mailto:[^"]+"/g)).toEqual(['href="mailto:stalemate&#46;punk&#64;gmail&#46;com"']);
        expect(html).not.toMatch(/<script[^>]*contact-mail\.js/);
        expect(html).toContain('https://www.facebook.com/stalemate.band/');
    });

    it('packages the draft script and retains the email script for cached Pages', () => {
        const script = readFileSync(join(repoRoot, 'scripts/package-pages.cjs'), 'utf8');
        expect(script).toContain('js/contact-mail.js');
        expect(script).toContain('js/contact-form.js');
    });

    for (const { file, contactHref } of CONTACT_NAV_PAGES) {
        it(`${file} links Contact from header and footer navigation`, () => {
            const html = readFileSync(join(repoRoot, file), 'utf8');
            expect(html, file).toMatch(/>\s*Contact\s*</);
            expect(hasContactLink(html, contactHref), file).toBe(true);
            const footerMatch = html.match(/<footer[\s\S]*?<\/footer>/i);
            expect(footerMatch, file).toBeTruthy();
            expect(footerMatch[0], file).toContain('Contact');
            expect(footerMatch[0], file).toMatch(new RegExp(`href=["']${contactHref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`));
        });
    }
});
