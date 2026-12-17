// Run after package:beta. Exercise the real packaged Worker without public traffic.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium, webkit, expect } from '@playwright/test';
import { openDemoFixture } from './support/open-demo-fixture.mjs';
import { GAME_NIGHT_LOBBY_ORDER, gameNightLabels } from '../../r/45662413410ed051/lobby/game-night.mjs';

const app = fileURLToPath(new URL('../../', import.meta.url));
const fixture = await openDemoFixture(app, true);
try {
    const origin = (await fixture.ready).origin;
    for (const [engine, width, via] of [[chromium, 1366, 'rad-dad'], [webkit, 390, 'stalemate']]) {
        const browser = await engine.launch();
        let release;
        const slow = new Promise(resolve => { release = resolve; });
        try {
            const page = await browser.newPage({ viewport: { width, height: 844 }, ignoreHTTPSErrors: true, hasTouch: width === 390, isMobile: width === 390 });
            const errors = [];
            page.on('pageerror', error => errors.push(error.message));
            let requests = 0;
            await page.route('**/*', route => {
                const url = new URL(route.request().url());
                if (url.origin !== origin) return route.abort();
                if (url.pathname.endsWith('/arcade-chess.mjs')) return slow.then(() => route.continue());
                if (url.pathname.endsWith('/arcade-turdrush.mjs') && ++requests === 1) return route.abort();
                if (url.pathname === '/multiplayer/art/crapeights.svg') return route.abort();
                return route.continue();
            });
            await page.goto(origin + '/?via=' + via);
            await page.getByLabel('Your nickname').fill('CatalogHost');
            await page.locator('[data-enter]').click();
            await expect(page.locator('[data-connection]')).toHaveText('Connected', { timeout: 15000 });
            if (width === 390) await page.locator('.phonetabs [data-show="rooms"]').tap();
            await page.locator('[data-start="game"]').click();
            const stage = page.locator('[data-game-night]');
            const eights = stage.locator('.arcade-eights > summary');
            await expect(eights).toBeAttached();
            await expect(eights).toBeVisible({ timeout: 8000 });
            await expect(stage.locator('[data-game-waiting]')).toContainText('Royal Flush Chess');
            await expect(eights.locator('.game-choice-description')).toBeVisible();
            await eights.focus();
            release();
            const cards = stage.locator('summary[aria-label]:has(.game-choice-name)');
            await expect(cards).toHaveCount(9);
            await expect(eights).toBeFocused();
            assert.equal(requests, 2);
            assert.deepEqual(await cards.evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-label'))), GAME_NIGHT_LOBBY_ORDER.map(game => gameNightLabels[game]));
            assert(await cards.evaluateAll(nodes => nodes.every(n => n.getBoundingClientRect().height >= 44)));
            assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
            await eights.press('Enter');
            await expect(page.getByRole('button', { name: 'Set up four seats' })).toBeInViewport();
            assert.deepEqual(errors, []);
            console.log('PASS', via, browser.version(), width, 'slow, interrupted and missing art, ordered choices and keyboard setup');
        } finally {
            release();
            await browser.close();
        }
    }
} finally {
    await fixture.dispose();
}
