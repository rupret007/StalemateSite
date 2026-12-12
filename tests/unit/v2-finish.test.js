// @vitest-environment node

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = join(fileURLToPath(new URL('../..', import.meta.url)));

describe('v2 signed-band finish', () => {
    it('uses the professional type pairing and a photo hero on the homepage', async () => {
        const home = await readFile(join(repoRoot, 'index.html'), 'utf8');
        const css = await readFile(join(repoRoot, 'styles.css'), 'utf8');
        const lost = await readFile(join(repoRoot, '404.html'), 'utf8');

        expect(home).toMatch(/<link rel="stylesheet" href="styles\.css(?:\?[^"]+)?">/);
        expect(home).not.toMatch(/fonts\.(?:googleapis|gstatic)\.com/);
        expect(home).toContain('assets/hero-stage.svg');
        expect(home).toContain('class="hero__media"');
        expect(css).toMatch(/--display:\s*"Barlow Condensed"/);
        expect(css).toMatch(/--body:\s*"Source Sans 3"/);
        const fontFaces = css.match(/@font-face\s*\{[^}]+\}/g) || [];
        const expectedFonts = [
            ['Barlow Condensed', '600', 'play/assets/fonts/barlow-condensed-600.woff2'],
            ['Barlow Condensed', '800', 'play/assets/fonts/barlow-condensed-800.woff2'],
            ['Source Sans 3', '200 900', 'play/assets/fonts/source-sans-3.woff2']
        ];
        expect(fontFaces).toHaveLength(expectedFonts.length);
        for (const [family, weight, file] of expectedFonts) {
            const face = fontFaces.find((rule) => rule.includes(`font-family: "${family}";`)
                && rule.includes(`font-weight: ${weight};`));
            expect(face, `${family} weight ${weight}`).toContain('font-style: normal;');
            expect(face).toContain('font-display: swap;');
            expect(face).toContain(`src: url("${file}") format("woff2");`);
            const font = await readFile(join(repoRoot, file));
            expect(font.subarray(0, 4).toString('ascii'), file).toBe('wOF2');
        }
        expect(lost).toContain('Wrong song.');
        expect(lost).not.toContain('This page is not on the set.');
    });
});
