const { test, expect } = require('@playwright/test');

for (const route of ['/', '/qr/']) {
    test('share a clean band address in person on ' + route, async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(route + '?utm_source=test#contact');
        const card = page.locator('.band-pass');
        const trigger = card.locator('summary');
        const code = card.getByRole('img', { name: 'QR code for https://stalemate.band/' });
        await expect(code).toBeHidden();
        await expect(trigger).toHaveAccessibleName('Share Stalemate by QR code');
        await trigger.focus();
        await page.keyboard.press('Enter');
        await expect(code).toBeInViewport({ ratio: 0.99 });
        await expect(trigger).toBeFocused();
        await expect(card.locator('b')).toHaveText('stalemate.band');
        await page.keyboard.press('Space');
        await expect(code).toBeHidden();
        expect((await trigger.boundingBox()).height).toBeGreaterThanOrEqual(44);
    });
    test.describe('without script on ' + route, () => {
        test.use({ javaScriptEnabled: false });
        test('QR and address remain available on small phones', async ({ page }) => {
            await page.setViewportSize({ width: 320, height: 640 });
            await page.goto(route);
            const card = page.locator('.band-pass');
            await card.locator('summary').click();
            await expect(card.locator('svg')).toBeVisible();
            await expect(card.locator('b')).toHaveText('stalemate.band');
            const box = await card.boundingBox();
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(320);
        });
    });
}
