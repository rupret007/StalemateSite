const { test, expect } = require('@playwright/test');

test('show updates lead to the band and booking without repurposing archived shows', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const entry = page.getByRole('link', { name: 'Show updates', exact: true });
    await entry.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#show-news$/);
    const news = page.getByRole('navigation', { name: 'Stalemate show updates' });
    await expect(news).toBeInViewport();
    await expect(news.locator('a')).toHaveCount(3);
    await expect(news.locator('a').nth(0)).toHaveAttribute('href', 'https://www.instagram.com/stalemate.punk/');
    await expect(news.locator('a').nth(1)).toHaveAttribute('href', 'https://www.facebook.com/stalemate.band/');
    for (const link of await news.locator('a').all()) {
        expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
    }
    await news.getByRole('link', { name: /Book Stalemate/ }).click();
    await expect(page).toHaveURL(/#contact$/);
    await expect(page.locator('#contact')).toBeInViewport();
});

test.describe('printed QR entry without JavaScript', () => {
    test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 568 } });
    test('show updates remain reachable without a widget', async ({ page }) => {
        await page.goto('/qr/');
        await page.getByRole('link', { name: /Show updates/ }).click();
        await expect(page).toHaveURL(/\/#show-news$/);
        await expect(page.locator('#show-news')).toBeInViewport();
        await expect(page.locator('#show-news a[href="#contact"]')).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    });
});
