const { test, expect } = require('./fixtures');

test.use({ javaScriptEnabled: false });

test('first visit choices describe each mode and reach shows and booking without scripts', async ({ page }) => {
    await page.goto('/');
    const links = page.locator('.hero-activity__actions a');
    await expect(links).toHaveCount(3);
    for (const [i, name, hint] of [[0, 'Multiplayer', 'With friends'], [1, 'Play solo', '9 free games'], [2, 'Join Hang Out', 'Chat, watch, jam']]) {
        await expect(links.nth(i)).toHaveAccessibleName(name);
        await expect(links.nth(i)).toHaveAccessibleDescription(hint);
    }
    for (const width of [320, 390, 1366]) {
        await page.setViewportSize({ width, height: 844 });
        for (const link of await links.all()) {
            const box = await link.boundingBox();
            expect(box.height).toBeGreaterThanOrEqual(44);
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(width);
        }
    }
    const home = page.locator('#home');
    await home.getByRole('link', { name: 'Show updates', exact: true }).press('Enter');
    await expect(page).toHaveURL(/#show-news$/);
    await home.getByRole('link', { name: 'Book the band', exact: true }).press('Enter');
    await expect(page).toHaveURL(/#contact$/);
    await expect(page.locator('#contact')).toBeInViewport();
});
