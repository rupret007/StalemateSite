const { test, expect } = require('@playwright/test');

test('band info supports keyboard, clean sharing and a private print view', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } } });
        window.print = () => { window.printRequested = true; };
    });
    await page.goto('/?ref=private#contact');
    const entry = page.getByRole('link', { name: 'Band info for venues' });
    await entry.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#about$/);
    const kit = page.locator('#about');
    await expect(kit).toBeFocused();
    await kit.getByText('Copy band info link').click();
    await expect(kit.locator('[data-venue-status]')).toHaveText('Band info link copied.');
    expect(await page.evaluate(() => window.copied)).toBe('https://stalemate.band/#about');
    await kit.getByText('Copy bio').click();
    await expect(kit.locator('[data-venue-status]')).toHaveText('Bio copied.');
    expect(await page.evaluate(() => window.copied)).toBe(await kit.locator('[data-venue-bio]').textContent());
    await kit.getByText('Print band info').click();
    expect(await page.evaluate(() => window.printRequested)).toBe(true);
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#contact')).toBeHidden();
    await expect(kit.locator('textarea, button').first()).toBeHidden();
    await expect(kit.locator('[data-venue-bio]')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await page.emulateMedia({ media: 'screen' });
    await expect(page.locator('#contact')).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/#contact$/);
});

test('phone fallback and media destinations work without clipboard access', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
    await page.goto('/#about');
    const kit = page.locator('#about');
    await kit.getByText('Copy bio').click();
    await expect(kit.locator('textarea')).toHaveValue(await kit.locator('[data-venue-bio]').textContent());
    await kit.getByText('Copy band info link').click();
    await expect(kit.locator('textarea')).toHaveValue('https://stalemate.band/#about');
    for (const link of await kit.locator('.venue-tools a').all()) {
        const id = await link.getAttribute('href');
        await link.click();
        await expect(page.locator(id)).toBeInViewport();
        await page.goBack();
    }
    for (const width of [320,390]) {
        await page.setViewportSize({ width, height: 844 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        for (const element of await page.locator('.venue-entry, .venue-tools a, .venue-tools button').all()) {
            const box = await element.boundingBox();
            expect(Math.min(box.width,box.height)).toBeGreaterThanOrEqual(44);
        }
    }
});

test.describe('script-free band info', () => {
    test.use({ javaScriptEnabled: false });
    test('static bio, music and booking are reachable', async ({ page }) => {
        await page.goto('/#about');
        await expect(page.locator('[data-venue-bio]')).toBeVisible();
        await expect(page.locator('#about button:visible')).toHaveCount(0);
        await expect(page.locator('.venue-tools a')).toHaveCount(3);
        await page.locator('.venue-tools a[href="#contact"]').click();
        await expect(page.locator('#contact')).toBeInViewport();
    });
});
