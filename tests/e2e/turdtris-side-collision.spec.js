const { test, expect } = require('@playwright/test');

test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });

const settledCells = [
    [10, 5, 'I'], [10, 6, 'I'],
    [11, 5, 'I'], [11, 6, 'I']
];

async function openGame(page) {
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.click();
    await expect.poll(() => page.evaluate(() => hasStartedRun && !!tetromino && !onboardingOpen && !paused)).toBe(true);
    // Freeze gravity so only the sideways inputs under test move the piece.
    await page.evaluate(() => { cancelAnimationFrame(rAF); rAF = 0; });
}

async function seed(page) {
    await page.evaluate((cells) => {
        for (let row = 0; row < rows; row++) playfield[row].fill(0);
        for (const [row, col, value] of cells) playfield[row][col] = value;
        // O piece fills cols 3-4; the settled O block fills cols 5-6 beside it.
        tetromino = { name: 'O', matrix: [[1, 1], [1, 1]], row: 10, col: 3, rotation: 0, lastActionRotate: false, lastKick: false };
    }, settledCells);
}

async function snapshot(page) {
    return page.evaluate((cells) => {
        const active = [];
        for (let r = 0; r < tetromino.matrix.length; r++) {
            for (let c = 0; c < tetromino.matrix[r].length; c++) {
                if (tetromino.matrix[r][c]) active.push([tetromino.row + r, tetromino.col + c]);
            }
        }
        return {
            col: tetromino.col,
            row: tetromino.row,
            active,
            settled: cells.map(([row, col]) => [row, col, playfield[row][col]])
        };
    }, settledCells);
}

test('sideways movement stops at a settled block and keeps both pieces intact', async ({ page }) => {
    await openGame(page);
    await seed(page);

    const initial = await snapshot(page);
    expect(initial.col).toBe(3);
    expect(initial.settled).toEqual(settledCells);

    // Open space on the left proves the keyboard path moves the piece.
    await page.keyboard.press('ArrowLeft');
    expect(await page.evaluate(() => tetromino.col)).toBe(2);
    await page.keyboard.press('ArrowRight');
    expect(await page.evaluate(() => tetromino.col)).toBe(3);

    // Moving right into the settled block is refused.
    await page.keyboard.press('ArrowRight');
    const afterKeyboard = await snapshot(page);
    expect(afterKeyboard.col).toBe(3);

    // The same touch control first moves into open space, then meets the block.
    await page.keyboard.press('ArrowLeft');
    expect(await page.evaluate(() => tetromino.col)).toBe(2);
    const rightButton = page.locator('.mobile-controls [data-action="right"]');
    await rightButton.tap();
    expect(await page.evaluate(() => tetromino.col)).toBe(3);
    await rightButton.tap();
    const afterTouch = await snapshot(page);

    for (const state of [afterKeyboard, afterTouch]) {
        expect(state.row).toBe(initial.row);
        expect(state.active).toEqual(initial.active);
        expect(state.settled).toEqual(initial.settled);
        const settledKeys = new Set(initial.settled.map(([row, col]) => row + ',' + col));
        expect(state.active.some(([row, col]) => settledKeys.has(row + ',' + col))).toBe(false);
    }
    expect(afterTouch.col).toBe(3);
});
