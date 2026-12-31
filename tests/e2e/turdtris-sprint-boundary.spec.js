const { test, expect } = require('./fixtures');

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

test('Sprint finishes with one finish screen when a two-line clear crosses 40', async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.goto('/play/turdtris.html?mode=sprint');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.click();
    await expect.poll(() => page.evaluate(() =>
        hasStartedRun && !!tetromino && runMode === 'sprint' && !onboardingOpen && !paused && !gameOver
    )).toBe(true);

    // Clear two bottom rows at once from 39 lines: the O fills column 0 in both.
    await page.evaluate(() => {
        linesCleared = 39;
        playfield[rows - 1].fill('I');
        playfield[rows - 2].fill('I');
        playfield[rows - 1][0] = 0;
        playfield[rows - 2][0] = 0;
        tetromino = { name: 'O', matrix: [[1, 1], [1, 1]], row: rows - 2, col: 0, rotation: 0 };
        lockPiece();
    });

    const finish = page.locator('#gameOverOverlay');
    await expect(finish).toBeVisible();
    await expect(page.locator('#endTitle')).toHaveText('40 lines. Flushed!');
    await expect(page.locator('#finalLines')).toHaveText('41');
    expect(await page.evaluate(() => ({ gameOver, linesCleared }))).toEqual({ gameOver: true, linesCleared: 41 });
    // Exactly one finish screen is showing (pause stays hidden, no duplicate overlay).
    await expect(page.locator('.overlay:visible')).toHaveCount(1);
    await expect(page.locator('#gameOverOverlay')).toHaveCount(1);
    await expect(page.locator('#pauseOverlay')).toBeHidden();
});
