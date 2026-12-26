const { test, expect } = require('./fixtures');

test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });

function trackErrors(page) {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (message.type() === 'error') errors.push(message.text());
    });
    return errors;
}

test('Turd Rush scores a crash, starts a fresh run and keeps the best on return', async ({ page }) => {
    test.setTimeout(60000);
    const errors = trackErrors(page);
    await page.goto('/play/');
    const card = page.getByRole('link', { name: 'Turd Rush', exact: true });
    await card.tap();
    await page.locator('#rush-start').tap();
    await expect(page.locator('#rush-picks')).toHaveText('3', { timeout: 12000 });
    await page.locator('#rush-pause').tap();
    await page.locator('#rush-help').tap();
    await page.locator('#rush-contrast').tap();
    await page.locator('#rush-close-help').tap();
    await expect(page.locator('#rush-paused')).toBeVisible();

    // The first row always has an obstacle in at least one outside lane.
    const obstacle = await page.evaluate(() => __turdrush.state.entities.find(entity =>
        entity.at === 100 && entity.lane !== 1 && ['beam', 'crate', 'barrier'].includes(entity.kind)));
    await page.locator('#rush-resume').tap();
    await page.locator(obstacle.lane === 0 ? '[data-rush-action=left]' : '[data-rush-action=right]').tap();
    await expect(page.locator('#rush-results')).toBeVisible({ timeout: 15000 });
    const state = await page.evaluate(() => __turdrush.state);
    expect(state.lastHit).toEqual({ kind: obstacle.kind, lane: obstacle.lane, at: 100 });
    expect(state.picks).toBe(3);
    const score = (Math.floor(state.distance * 10) + 3 * 50).toLocaleString('en-US');
    await expect(page.locator('#rush-final-distance')).toHaveText('99 m');
    await expect(page.locator('#rush-final-picks')).toHaveText('3');
    await expect(page.locator('#rush-final-score')).toHaveText(score);
    await expect(page.locator('#rush-score')).toHaveText(score);
    await page.locator('#rush-again').tap();
    await expect(page.locator('#rush-results')).toBeHidden();
    await expect(page.locator('body')).toHaveAttribute('data-rush-phase', 'running');
    await expect(page.locator('#rush-picks')).toHaveText('0');
    await expect.poll(() => page.evaluate(() => __turdrush.state.distance)).toBeGreaterThan(0);
    const fresh = await page.evaluate(() => __turdrush.state);
    expect(fresh).toMatchObject({ lastHit: null, player: { lane: 1 } });
    expect(fresh.score).toBe(Math.floor(fresh.distance * 10));
    await page.locator('.rush-hub').tap();
    await card.tap();
    await expect(page.locator('#rush-start')).toBeEnabled();
    await expect(page.locator('#rush-score')).toHaveText('0');
    await expect(page.locator('#rush-best')).toHaveText(score);
    expect(errors).toEqual([]);
});
