const { test, expect } = require('./fixtures');
const { tapVisible } = require('../helpers/tap-visible');

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

test('tapping movement controls after a crash leaves the final score fixed for three seconds', async ({ page }) => {
    test.setTimeout(45000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/play/turdrush.html');
    await expect(page.locator('#rush-start')).toBeEnabled();
    await tapVisible(page, page.locator('#rush-start'));
    // The only finish Turd Rush has is the crash that ends the run.
    await expect(page.locator('body')).toHaveAttribute('data-rush-phase', 'over', { timeout: 25000 });
    const ended = await page.evaluate(() => __turdrush.state);
    const finalScore = Math.floor(ended.score).toLocaleString('en-US');
    await expect(page.locator('#rush-final-score')).toHaveText(finalScore);
    await expect(page.locator('#rush-score')).toHaveText(finalScore);

    const controls = page.locator('.rush-pad button');
    await expect(controls).toHaveCount(4);
    for (const button of await controls.all()) await expect(button).toBeDisabled();
    const points = await controls.evaluateAll(buttons => buttons.map(button => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
    }));

    const deadline = Date.now() + 3000;
    let taps = 0;
    while (Date.now() < deadline) {
        for (const point of points) {
            await page.touchscreen.tap(point.x, point.y);
            taps++;
        }
        expect(await page.evaluate(() => __turdrush.state.score)).toBe(ended.score);
        await expect(page.locator('#rush-final-score')).toHaveText(finalScore);
        await expect(page.locator('#rush-score')).toHaveText(finalScore);
        await page.waitForTimeout(100);
    }
    expect(taps).toBeGreaterThan(0);
    await expect(page.locator('body')).toHaveAttribute('data-rush-phase', 'over');
    await expect(page.locator('#rush-results')).toBeVisible();
    expect(errors).toEqual([]);
});
