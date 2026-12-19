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

for (const route of ['/', '/qr/']) {
    test('music opens a downloadable band card on ' + route, async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(route + '?utm_source=local#ignored');
        const jump = page.locator('.band-card-link');
        await jump.focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#band-card')).toBeFocused();
        const link = page.locator('[data-card-download]');
        await expect(link).toBeVisible();
        await expect(link).toBeInViewport({ ratio: 0.99 });
        expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
        const download = page.waitForEvent('download');
        await link.click();
        const file = await download;
        expect(file.suggestedFilename()).toBe('stalemate-qr.png');
        const bytes = require('node:fs').readFileSync(await file.path());
        expect(bytes.subarray(1, 4).toString()).toBe('PNG');
        expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1184, 1536]);
        await expect(page).toHaveURL(/#band-card$/);
    });
}

test('blocked canvas keeps the scannable card and manual fallback', async ({ page }) => {
    await page.addInitScript(() => {
        HTMLCanvasElement.prototype.toBlob = () => { throw new Error('blocked for test'); };
    });
    await page.goto('/');
    await page.locator('.band-pass summary').click();
    await expect(page.locator('[data-card-download]')).toBeHidden();
    await expect(page.locator('[data-card-hint]')).toContainText('screenshot');
    await expect(page.locator('.band-pass svg')).toBeVisible();
});
