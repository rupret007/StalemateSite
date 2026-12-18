const { test, expect } = require('./fixtures');

const tracks = ['manic-video', 'andrea', 'only-been-18'];
for (const width of [320, 390, 1366]) {
    test('song shortcuts preserve focus, playback and section access at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/');
        const summary = page.locator('#song-finder');
        await summary.focus();
        await page.keyboard.press('Enter');
        const links = page.getByRole('navigation', { name: 'Song shortcuts' }).getByRole('link');
        await expect(links).toHaveCount(tracks.length);
        const paths = page.locator('.music-paths a');
        await expect(paths).toHaveCount(4);
        for (const link of [summary, ...await links.all(), ...await paths.all()]) {
            const box = await link.boundingBox();
            expect(box.height).toBeGreaterThanOrEqual(44);
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(width);
        }
        for (const id of [...tracks, 'show-news', 'hang-out', 'contact', 'song-finder']) {
            const link = page.locator('.song-finder a[href="#' + id + '"], .music-paths a[href="#' + id + '"]');
            await link.focus();
            await page.keyboard.press('Enter');
            const target = page.locator('#' + id);
            await expect(target).toBeInViewport();
            await expect(target).toBeFocused();
            const top = await target.evaluate(node => {
                const header = document.querySelector('.site-header');
                return node.getBoundingClientRect().top - Math.max(0, header.getBoundingClientRect().bottom);
            });
            expect(top, id).toBeGreaterThanOrEqual(-1);
        }
        await expect(page.locator('dialog[open]')).toHaveCount(0);
        expect(await page.evaluate(() => [...document.querySelectorAll('audio,video')].every(el => el.paused))).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });
}

test.describe('script-free song list', () => {
    test.use({ javaScriptEnabled: false });
    test('opens a song and returns without the player', async ({ page }) => {
        await page.goto('/');
        await page.locator('#song-finder').click();
        await page.locator('.song-finder a').first().click();
        await expect(page.locator('#' + tracks[0])).toBeInViewport();
        await page.locator('.music-paths a').first().click();
        await expect(page.locator('#song-finder')).toBeInViewport();
    });
});
