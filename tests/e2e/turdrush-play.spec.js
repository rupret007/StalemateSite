const { test, expect } = require('@playwright/test');
const { runnerFlow, readyRunner } = require('../helpers/runner-flows');

for (const path of ['/play/turdrush.html', '/StalemateSite/play/turdrush.html']) test('Turd Rush native controls, deliberate resume and imported modules at ' + path, async ({ page }) => {
    await runnerFlow(page, test, path);
});

test('Turd Rush handles denied storage without losing its controls', async ({ page }) => {
    await page.addInitScript(() => { Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('Denied', 'SecurityError'); } }); });
    const errors = await readyRunner(page, test, '/play/turdrush.html');
    await page.locator('[data-rush-action=right]').click();
    await expect.poll(() => page.evaluate(() => __turdrush.state.player.lane)).toBe(2);
    expect(errors).toEqual([]);
});

for (const width of [390, 420, 440]) {
    test(`short landscape keeps the racing surface and all four actions usable at ${width} by 280`, async ({ page }) => {
        await page.setViewportSize({ width, height: 280 });
        await readyRunner(page, test, '/play/turdrush.html');
        const field = page.locator('#rush-canvas');
        await expect(field).toBeInViewport({ ratio: 1 });
        const fieldBox = await field.boundingBox();
        expect(fieldBox.height).toBeGreaterThanOrEqual(120);
        for (const button of await page.locator('.rush-pad button').all()) {
            const box = await button.boundingBox();
            expect(box.width).toBeGreaterThanOrEqual(44);
            expect(box.height).toBeGreaterThanOrEqual(44);
            expect(box.x).toBeGreaterThanOrEqual(fieldBox.x + fieldBox.width);
            expect(await button.evaluate(element => {
                const { x, y, width, height } = element.getBoundingClientRect();
                return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
            })).toBe(true);
        }
        await page.locator('[data-rush-action="right"]').click();
        await expect.poll(() => page.evaluate(() => __turdrush.state.player.lane)).toBe(2);
        await page.locator('#rush-pause').click();
        await expect(page.locator('#rush-resume')).toBeVisible();
    });
}
