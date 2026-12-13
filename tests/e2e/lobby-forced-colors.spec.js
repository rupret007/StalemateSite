const { randomUUID } = require('node:crypto');
const { test, expect } = require('@playwright/test');
const { hangoutRelayWsBase } = require('../../scripts/lib/e2e-test-server.cjs');

for (const colorScheme of ['light', 'dark']) {
    test('forced colors marks the current room and section in the ' + colorScheme + ' palette', async ({ browser, baseURL }) => {
        const context = await browser.newContext({
            viewport: { width: 320, height: 568 }, forcedColors: 'active', colorScheme, reducedMotion: 'reduce'
        });
        try {
            const page = await context.newPage();
            const origin = new URL(baseURL).origin;
            await page.route('**/*', route => new URL(route.request().url()).origin === origin
                ? route.continue() : route.abort());
            const relay = hangoutRelayWsBase(baseURL, 'forced-colors-' + randomUUID());
            await page.goto('/r/45662413410ed051/lobby/?preview=local-preview-key-0001&relay=' + encodeURIComponent(relay));
            expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true);
            await page.locator('[data-nick]').fill('PaletteGuest');
            await page.locator('[data-enter]').press('Enter');
            await expect(page.locator('[data-connection]')).toHaveText('Connected');

            const activities = page.locator('.phonetabs [data-show="rooms"]');
            await activities.press('Enter');
            await expect(activities).toHaveAttribute('aria-current', 'true');
            await expect(activities).toHaveCSS('text-decoration-line', 'underline');
            await page.locator('[data-start="jam"]').press('Enter');
            await expect(page.locator('[data-jam]')).toBeVisible();
            await page.evaluate(() => document.activeElement.blur());

            const section = page.locator('.phonetabs [data-show="chat"]');
            await expect(section).toHaveAttribute('aria-current', 'true');
            await expect(section).toHaveCSS('text-decoration-line', 'underline');
            await expect(activities).toHaveCSS('text-decoration-line', 'none');
            const selectedRoom = page.getByRole('tab', { selected: true });
            await expect(selectedRoom).toContainText('#jam-');
            await expect(selectedRoom).toHaveCSS('text-decoration-line', 'underline');
            const lobby = page.getByRole('tab', { name: '#lobby', exact: true });
            await expect(lobby).toHaveCSS('text-decoration-line', 'none');
            await page.setViewportSize({ width: 1280, height: 800 });
            await expect(selectedRoom).toHaveCSS('text-decoration-line', 'underline');
            await expect(lobby).toHaveCSS('text-decoration-line', 'none');
        } finally { await context.close(); }
    });
}
