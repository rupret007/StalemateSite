const { test, expect } = require('@playwright/test');

test('venue kit supports keyboard, clean sharing and a private print view', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } } });
        window.print = () => { window.printRequested = true; };
    });
    await page.goto('/?ref=private#contact');
    const entry = page.getByRole('link', { name: 'Press kit for venues' });
    await entry.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#press-kit$/);
    const kit = page.locator('#press-kit');
    await expect(kit).toBeFocused();
    await kit.getByText('Copy press kit link').click();
    await expect(kit.getByRole('status')).toHaveText('Press kit link copied.');
    expect(await page.evaluate(() => window.copied)).toBe('https://stalemate.band/#press-kit');
    await kit.getByText('Copy bio').click();
    await expect(kit.getByRole('status')).toHaveText('Bio copied.');
    expect(await page.evaluate(() => window.copied)).toBe(await kit.locator('[data-venue-bio]').textContent());
    await kit.getByText('Print / Save PDF').click();
    expect(await page.evaluate(() => window.printRequested)).toBe(true);
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#contact')).toBeHidden();
    await expect(kit.locator('textarea, button').first()).toBeHidden();
    await expect(kit.locator('h2')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await page.emulateMedia({ media: 'screen' });
    await expect(page.locator('#contact')).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/#contact$/);
});

test('phone fallback and media destinations work without clipboard access', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
    await page.goto('/#press-kit');
    const kit = page.locator('#press-kit');
    await kit.getByText('Copy bio').click();
    await expect(kit.locator('textarea')).toHaveValue(await kit.locator('[data-venue-bio]').textContent());
    await kit.getByText('Copy press kit link').click();
    await expect(kit.locator('textarea')).toHaveValue('https://stalemate.band/#press-kit');
    for (const link of await kit.locator('a').all()) {
        const id = await link.getAttribute('href');
        await link.click();
        await expect(page.locator(id)).toBeInViewport();
        await page.goBack();
    }
    for (const width of [320,390]) {
        await page.setViewportSize({ width, height: 844 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        for (const element of await page.locator('.venue-entry, #press-kit a, #press-kit button').all()) {
            const box = await element.boundingBox();
            expect(Math.min(box.width,box.height)).toBeGreaterThanOrEqual(44);
        }
    }
});

test.describe('script-free venue kit', () => {
    test.use({ javaScriptEnabled: false });
    test('static bio, music and booking are reachable', async ({ page }) => {
        await page.goto('/#press-kit');
        await expect(page.locator('[data-venue-bio]')).toBeVisible();
        await expect(page.locator('#press-kit button:visible')).toHaveCount(0);
        await expect(page.locator('#press-kit a')).toHaveCount(3);
        await page.locator('#press-kit a[href="#contact"]').click();
        await expect(page.locator('#contact')).toBeInViewport();
    });
});
