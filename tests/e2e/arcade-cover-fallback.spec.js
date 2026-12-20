const { test, expect } = require('./fixtures');

for (const [width, height, javaScriptEnabled] of [[320, 568, false], [390, 844, true], [844, 390, true]]) {
    test.describe('missing arcade artwork at ' + width, () => {
        test.use({ viewport: { width, height }, javaScriptEnabled, reducedMotion: 'reduce' });

        test('all nine games retain a painted cover and usable link without the sheet', async ({ page }) => {
            const attempts = [];
            await page.route('**/arcade-previews.webp*', route => {
                attempts.push(route.request().url());
                return route.abort();
            });
            await page.goto('/play/');
            const cards = page.locator('.game-card');
            await expect(cards).toHaveCount(9);
            const names = new Set();
            for (const card of await cards.all()) {
                await expect(card).toHaveAccessibleName(/\S/);
                names.add(await card.getAttribute('href'));
                const cover = card.locator('.cover');
                await expect(cover).toBeVisible();
                expect((await card.boundingBox()).height).toBeGreaterThanOrEqual(44);
                const layers = await cover.evaluate(el => getComputedStyle(el, '::before').backgroundImage);
                expect(layers).toContain('arcade-previews.webp');
                expect(layers).toContain('linear-gradient(');
                expect(layers).toContain('radial-gradient(');
            }
            expect(names.size).toBe(9);
            expect(attempts.length).toBeGreaterThan(0);
            expect(new Set(attempts).size).toBe(1);
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
            const first = cards.first();
            const sample = first.locator('.cover');
            const painted = await sample.screenshot({ animations: 'disabled' });
            const empty = await sample.screenshot({
                animations: 'disabled',
                style: '.game-card .cover::before { visibility: hidden !important; }'
            });
            expect(painted.equals(empty)).toBe(false);
            await first.focus();
            await expect(first).toBeFocused();
            await first.press('Enter');
            await expect(page).toHaveURL(/\/play\/TurdAnoid\.html(?:[?#].*)?$/);
        });
    });
}
