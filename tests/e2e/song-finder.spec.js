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
        const channel = page.locator('.song-finder > a');
        await expect(channel).toHaveAccessibleName('More videos on YouTube @stalemate.punkband (opens in a new tab)');
        await expect(channel).toHaveAttribute('href', 'https://www.youtube.com/@stalemate.punkband');
        await expect(channel).toHaveAttribute('target', '_blank');
        await expect(channel).toHaveAttribute('rel', 'noopener noreferrer');
        await expect(channel.locator('small')).toBeVisible();
        await links.last().focus();
        await page.keyboard.press('Tab');
        await expect(page.locator('.finder-track .save-song').last()).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(channel).toBeFocused();
        const paths = page.locator('.music-paths a');
        await expect(paths).toHaveCount(4);
        for (const link of [summary, channel, ...await links.all(), ...await paths.all()]) {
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
        await expect(page.locator('.song-finder > a')).toBeVisible();
        await page.locator('.song-finder a').first().click();
        await expect(page.locator('#' + tracks[0])).toBeInViewport();
        await page.locator('.music-paths a').first().click();
        await expect(page.locator('#song-finder')).toBeInViewport();
    });
});

test('large type keeps song titles usable beside the video link', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    await page.locator('#song-finder').press('Enter');
    const last = page.locator('.finder-track').last();
    const title = await last.locator('a').boundingBox();
    const save = last.locator('.save-song');
    expect((await save.boundingBox()).y).toBeGreaterThanOrEqual(title.y + title.height);
    expect(title.height).toBeLessThan(568);
    await save.press('Enter');
    await save.press('Enter');
    await last.locator('.undo-song').press('Enter');
    await expect(save).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
