const { test, expect } = require('./fixtures');

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('one hard drop of a vertical bar clears three aligned rows', async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.goto('/play/turdtris.html?mode=classic');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.tap();
    await page.waitForFunction(() => hasStartedRun && tetromino && !paused && !onboardingOpen);

    const gap = 4;
    await page.evaluate(gap => {
        for (const row of playfield.slice(-3)) {
            row.fill('T');
            row[gap] = 0;
        }
        const matrix = rotateCW(tetrominos.I);
        tetromino = { name: 'I', matrix, rotation: 1, row: 2, col: gap - matrix[0].indexOf(1) };
    }, gap);
    await expect(page.locator('#lines')).toHaveText('0');
    await page.getByRole('button', { name: 'Hard drop', exact: true }).tap();
    await expect(page.locator('#lines')).toHaveText('3');

    // The fourth block of the bar should be the only settled cell, now on the floor.
    const settled = await page.evaluate(() => ({
        locks: runStats.pieces,
        cells: playfield.flatMap((row, y) => row.flatMap((piece, x) =>
            piece ? [{ fromFloor: rows - 1 - y, x, piece }] : []))
    }));
    expect(settled).toEqual({ locks: 1, cells: [{ fromFloor: 0, x: gap, piece: 'I' }] });
});
