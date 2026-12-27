// @vitest-environment node

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { boardCanvasCssWidth } from '../../play/games/turdtris-layout.js';
import { layoutPhoneHand, phoneHandIndexRegionsClear } from '../../play/games/turdspades-phone-hand.js';

const repoRoot = join(fileURLToPath(new URL('../..', import.meta.url)));
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

describe('Turdtris landscape well', () => {
    it('keeps a playable well beside the D-pad after a phone rotates', () => {
        const landscape = boardCanvasCssWidth(667, 375);
        expect(landscape.mobile).toBe(true);
        expect(landscape.landscape).toBe(true);
        expect(landscape.boardWidth).toBeGreaterThan(120);
        expect(landscape.boardHeight).toBeLessThanOrEqual(375);
        expect(landscape.horizontalReservation).toBe(262);
    });

    it('does not shrink the portrait phone well', () => {
        const portrait = boardCanvasCssWidth(390, 844);
        expect(portrait.landscape).toBe(false);
        expect(portrait.boardWidth).toBeGreaterThan(180);
        expect(portrait.boardHeight).toBeCloseTo(portrait.boardWidth * 2, 5);
    });
});

describe('Spades phone hand', () => {
    it.each([320, 348, 375, 390])('lays out 13 cards with clear indexes at %ipx', (width) => {
        const layout = layoutPhoneHand({ count: 13, width });
        expect(layout.positions).toHaveLength(13);
        expect(layout.cardWidth).toBeGreaterThanOrEqual(44);
        expect(layout.cardHeight).toBeGreaterThanOrEqual(44);
        expect(phoneHandIndexRegionsClear(layout)).toBe(true);
    });

    it('does not let the shared hand pager own Spades taps', () => {
        const fit = read('play/assets/mobile-fit.js');
        expect(fit).toContain("if (['crapeights', 'turdrummy'].includes(game)) handPager(document.querySelector('#playerHand'))");
        expect(fit).not.toMatch(/handPager\(document\.querySelector\('#youCards'\)\)/);
    });
});

describe('Crapjack phone difficulty', () => {
    it('parks Easy, Normal, and Hard in the Crapjack menu', () => {
        const fit = read('play/assets/mobile-fit.js');
        const css = read('play/assets/mobile-fit.css');
        expect(fit).toContain("game === 'turdjack' ? ['.mobile-pit-extra', '#suite-difficulty-mount']");
        expect(css).toContain('html[data-mobile-game="turdjack"] .shell>.jack-difficulty-bar { display:none!important; }');
        expect(css).toContain('html[data-mobile-game="turdjack"] .mobile-menu-actions>#suite-difficulty-mount { display:flex!important; grid-column:1/-1; justify-self:stretch; }');
        expect(css).not.toContain('html[data-mobile-game="turdjack"] .jack-difficulty-bar { display:none!important; }');
    });

    it('retunes only an unused Crapjack bank and resets to the difficulty default', () => {
        const html = read('play/turdjack.html');
        expect(html).toContain('function suiteBankrollFromTuning(tuning)');
        expect(html).toContain('return [1, 0, -1].some((lives) => amount === suiteBankrollFromTuning({ lives: lives }));');
        expect(html).toContain('if (roundActive || (stats.hands || 0) !== 0) return;');
        expect(html).toContain('if (bankroll === next || !unusedDifficultyBankroll(bankroll)) return;');
        expect(html).toContain("freshTable(suiteDefaultBankroll(), 'Bankroll and stats reset. Start a fresh stink streak.');");
        expect(html).toContain('applyFreshDifficultyBankroll();');
        expect(html).not.toContain('amount === 800 || amount === 1000 || amount === 1200');
    });
});

describe('action games pause when the screen turns', () => {
    it('Turdtris and Turdanoid reuse their existing pause overlays', () => {
        const tris = read('play/turdtris.html').replace(/\r\n/g, '\n');
        expect(tris).toContain("matchMedia('(orientation: landscape)')");
        expect(tris).toMatch(/function pauseOnOrientationChange\(\) \{\s*handleWindowBlur\(\);\s*restoreAutoPauseFocus\(\);\s*\}/);
        const rotationListeners = tris.match(/^if \(rotationQuery\?\.addEventListener\) \{[\s\S]*?^\}$/m)?.[0];
        expect(rotationListeners).toBe([
            'if (rotationQuery?.addEventListener) {',
            "  rotationQuery.addEventListener('change', pauseOnOrientationChange);",
            '} else if (rotationQuery?.addListener) {',
            '  rotationQuery.addListener(pauseOnOrientationChange);',
            '} else {',
            "  window.addEventListener('orientationchange', pauseOnOrientationChange);",
            '}'
        ].join('\n'));
        expect(tris).not.toMatch(/addEventListener\('(?:orientationchange|change)', handleWindowBlur\)/);
        const pause = tris.match(/function handleWindowBlur\(\) \{[\s\S]*?\n\}/)?.[0];
        expect(pause).toContain("document.getElementById('pauseOverlay')");
        const anoid = read('play/TurdAnoid.html');
        expect(anoid).toContain('doPause()');
        expect(anoid).toContain("matchMedia('(orientation: landscape)')");
    });
});
