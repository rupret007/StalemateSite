// Run against the packaged open Worker after npm run package:beta.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium, devices, expect, webkit } from '@playwright/test';
import { openDemoFixture } from './support/open-demo-fixture.mjs';

const app = fileURLToPath(new URL('../../', import.meta.url));
const fixture = await openDemoFixture(app, true);
const phone = process.argv.includes('--webkit');
const engine = phone ? webkit : chromium;
let browser;

try {
    const origin = (await fixture.ready).origin;
    browser = await engine.launch();
    for (const brand of ['rad-dad', 'stalemate']) {
        const context = await browser.newContext({
            ...(phone ? devices['iPhone SE (3rd gen)'] : {}),
            viewport: { width: 320, height: 568 },
            ignoreHTTPSErrors: true
        });
        try {
            await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
            await context.addInitScript(() => {
                for (const name of ['sessionStorage', 'localStorage']) {
                    Object.defineProperty(window, name, { get() { throw new DOMException('Storage disabled', 'SecurityError'); } });
                }
            });
            const page = await context.newPage();
            const catalog = new URL(`/multiplayer/?via=${brand}`, origin).href;
            const previousPage = new URL(`/beta/privacy?via=${brand}`, origin).href;
            await page.goto(previousPage);
            await page.goto(catalog);
            await page.getByRole('link', { name: 'Royal Flush Chess', exact: true }).click();
            await expect(page.getByRole('heading', { name: 'Royal Flush Chess', exact: true })).toBeVisible();
            const returnLink = page.getByRole('link', { name: 'All multiplayer games' });
            await expect(returnLink).toHaveAttribute('href', catalog);
            if (phone) await returnLink.tap();
            else await returnLink.press('Enter');
            await expect(page).toHaveURL(catalog);
            const [band, home] = brand === 'rad-dad' ? ['Rad Dad', 'https://raddadband.com/'] : ['Stalemate', 'https://stalemate.band/'];
            for (const [name, href] of [[`Back to ${band}`, home], ['Single-player games', home + 'play/#hub-games']]) {
                const link = page.getByRole('link', { name, exact: true });
                await expect(link).toHaveAttribute('href', href);
                await expect(link).toBeInViewport({ ratio: 1 });
                assert((await link.boundingBox()).height >= 44);
            }
            assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
            await expect(page.getByRole('heading', { name: 'Multiplayer Arcade', exact: true })).toBeVisible();

            await page.goBack({ waitUntil: 'domcontentloaded' });
            await expect.poll(() => [catalog, previousPage].includes(page.url()), {
                message: `${brand} browser Back leaves the abandoned guest gate behind`
            }).toBe(true);
            assert.equal(await page.getByRole('button', { name: /Start game/ }).count(), 0);
            console.log(`PASS ${brand}: the branded catalog return keeps the abandoned player-name prompt out of browser Back.`);
        } finally { await context.close(); }
    }
} finally {
    try { await browser?.close(); }
    finally { await fixture.dispose(); }
}
