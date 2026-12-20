const { test, expect } = require('./fixtures');

test.use({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });

test('printed entry offers a thumb-sized Shows shortcut beside games', async ({ page }) => {
    await page.goto('/tap/?src=keychain');
    const intro = page.locator('.qr-intro');
    const shows = intro.getByRole('link', { name: 'Shows', exact: true });
    await expect(shows).toHaveAttribute('href', '../#show-news');
    await expect(shows.locator('svg')).toHaveAttribute('aria-hidden', 'true');
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator('.site-header')).not.toHaveAttribute('data-tall', '');
    for (const [width, height] of [[320, 568], [390, 844], [1366, 844]]) {
        await page.setViewportSize({ width, height });
        await expect(shows).toBeInViewport({ ratio: 1 });
        const rect = await shows.boundingBox();
        expect(Math.min(rect.width, rect.height)).toBeGreaterThanOrEqual(44);
        expect(await shows.evaluate(el => {
            const r = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        })).toBe(true);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await intro.getByRole('link', { name: 'Games & Hang Out', exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect(shows).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/#show-news$/);
    await expect(page.locator('#show-news')).toBeInViewport();
    expect(new URL(page.url()).search).toBe('');
});

test.describe('without scripting', () => {
    test.use({ javaScriptEnabled: false });
    test('show updates remain reachable at double text size', async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 568 });
        await page.goto('/qr/');
        // Page scripts are disabled. Set and verify the zoom directly without waiting
        // for a stylesheet load event that cannot fire in this context.
        await page.evaluate(() => document.documentElement.style.setProperty('font-size', '200%', 'important'));
        await expect(page.locator('html')).toHaveCSS('font-size', '32px');
        const header = page.locator('.site-header');
        await expect(header).toHaveCSS('position', 'static');
        await page.setViewportSize({ width: 844, height: 390 });
        await expect(header).toHaveCSS('position', 'static');
        await page.setViewportSize({ width: 320, height: 568 });
        const shows = page.locator('.qr-intro').getByRole('link', { name: 'Shows', exact: true });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
        await shows.click();
        await expect(page.locator('#show-news')).toBeInViewport();
        await expect(page.locator('#show-news a[href="#contact"]')).toBeVisible();
    });
});
