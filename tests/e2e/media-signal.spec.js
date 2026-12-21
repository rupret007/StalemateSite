const { test, expect } = require('./fixtures');

for (const width of [390, 1366]) {
    test('media recovery after signal loss at ' + width, async ({ page, context }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.addInitScript(() => {
            localStorage.setItem('stalemate.music', 'on');
            window.plays = 0;
            HTMLMediaElement.prototype.play = function () {
                if (this.id !== 'qr-audio') return Promise.resolve();
                window.plays++;
                if (window.plays === 1) return Promise.reject(new Error('media unavailable'));
                this.dispatchEvent(new Event('playing'));
                return Promise.resolve();
            };
        });
        await page.goto('/qr/');
        const retry = page.locator('[data-qr-play]');
        const status = page.locator('[data-qr-status]');
        await expect(retry).toContainText('Retry');
        await retry.focus();
        await context.setOffline(true);
        await expect(status).toContainText('offline');
        await expect(retry).toBeEnabled();
        await context.setOffline(false);
        await expect(status).toContainText('Connection may be back');
        await expect(retry).toBeFocused();
        expect(await page.evaluate(() => window.plays)).toBe(1);
        await retry.press('Enter');
        expect(await page.evaluate(() => window.plays)).toBe(2);
        await expect(status).toHaveText('');
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });
}
