const { test, expect } = require('./fixtures');

// 360px is the narrow phone width Turdtris players use. Rotating an L piece
// resting on the floor must leave every occupied cell inside the 22x10 board
// on both clockwise and counter-clockwise input, in every starting rotation.
test.use({ hasTouch: true, isMobile: true, viewport: { width: 360, height: 740 }, reducedMotion: 'reduce' });

async function openGame(page) {
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.click();
    await expect.poll(() => page.evaluate(() => tetromino?.name)).toBeTruthy();
    await page.clock.install();
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
}

function placeOnFloor(page, rotation, col) {
    return page.evaluate(({ rotation, col }) => {
        let matrix = copyMatrix(tetrominos.L);
        for (let i = 0; i < rotation; i++) matrix = rotateCW(matrix);
        const occupiedRows = matrix.map((line, r) => line.some(Boolean) ? r : -1).filter(r => r >= 0);
        const row = rows - 1 - occupiedRows[occupiedRows.length - 1];
        tetromino = { name: 'L', matrix, row, col, rotation, lastActionRotate: false, lastKick: false };
    }, { rotation, col });
}

const occupied = page => page.evaluate(() => {
    const cells = [];
    for (let r = 0; r < tetromino.matrix.length; r++) {
        for (let c = 0; c < tetromino.matrix[r].length; c++) {
            if (tetromino.matrix[r][c]) cells.push([tetromino.row + r, tetromino.col + c]);
        }
    }
    return { cells, cols, rows };
});

test('Turdtris L-piece rotation at the floor keeps every occupied cell inside the board', async ({ page }) => {
    await openGame(page);
    for (const rotation of [0, 1, 2, 3]) {
        for (const [key, direction] of [['ArrowUp', 1], ['KeyZ', -1]]) {
            for (const col of [0, 4, 7]) {
                await placeOnFloor(page, rotation, col);
                await page.keyboard.press(key);
                const { cells, cols, rows } = await occupied(page);
                expect(cells.length, `L rot ${rotation} at row floor col ${col} has occupied cells`).toBe(4);
                expect(await page.evaluate(() => tetromino.rotation)).toBe((rotation + direction + 4) % 4);
                for (const [row, cellCol] of cells) {
                    const label = `L rot ${rotation} at floor col ${col} after ${key}: cell (${row},${cellCol})`;
                    expect(row, label).toBeGreaterThanOrEqual(0);
                    expect(row, label).toBeLessThan(rows);
                    expect(cellCol, label).toBeGreaterThanOrEqual(0);
                    expect(cellCol, label).toBeLessThan(cols);
                }
            }
        }
    }
});
