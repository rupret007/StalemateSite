const { test, expect } = require('@playwright/test');

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

async function openGame(page, context) {
    await context.route('**/*goatcounter.com/**', route => route.abort());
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

function placeAtWall(page, name, side, rotation) {
    return page.evaluate(({ name, side, rotation }) => {
        let matrix = copyMatrix(tetrominos[name]);
        for (let i = 0; i < rotation; i++) matrix = rotateCW(matrix);
        const filled = matrix.flatMap((line, r) => line.flatMap((cell, c) => cell ? [[r, c]] : []));
        const minCol = Math.min(...filled.map(([, c]) => c));
        const maxCol = Math.max(...filled.map(([, c]) => c));
        const col = side === 'left' ? -minCol : cols - 1 - maxCol;
        tetromino = { name, matrix, row: 5, col, rotation, lastActionRotate: false, lastKick: false };
        return matrix;
    }, { name, side, rotation });
}

// Check the shape independently of the game's rotation helpers and wall kicks.
function expectedMatrix(matrix, clockwise) {
    const transposed = matrix[0].map((_, col) => matrix.map(row => row[col]));
    return clockwise ? transposed.map(row => row.reverse()) : transposed.reverse();
}

const occupied = page => page.evaluate(() => {
    const cells = [];
    for (let r = 0; r < tetromino.matrix.length; r++) {
        for (let c = 0; c < tetromino.matrix[r].length; c++) {
            if (tetromino.matrix[r][c]) cells.push([tetromino.row + r, tetromino.col + c]);
        }
    }
    return { rotation: tetromino.rotation, matrix: tetromino.matrix, cells, cols, rows };
});

test('Turdtris rotations against either wall keep every occupied cell inside the board', async ({ page, context }) => {
    await openGame(page, context);
    for (const side of ['left', 'right']) {
        for (const name of ['I', 'J', 'L', 'O', 'S', 'T', 'Z']) {
            for (const rotation of [0, 1, 2, 3]) {
                for (const key of ['ArrowUp', 'KeyZ']) {
                    const before = await placeAtWall(page, name, side, rotation);
                    await page.keyboard.press(key);
                    const { rotation: actualRotation, matrix, cells, cols, rows } = await occupied(page);
                    const clockwise = key === 'ArrowUp';
                    const expectedRotation = (rotation + (clockwise ? 1 : 3)) % 4;
                    const turn = `${name} at ${side} wall rotating from ${rotation} with ${key}`;
                    expect(actualRotation, turn).toBe(expectedRotation);
                    expect(matrix, turn).toEqual(expectedMatrix(before, clockwise));
                    expect(cells.length, `${name} at ${side} wall has occupied cells`).toBeGreaterThan(0);
                    for (const [row, col] of cells) {
                        const label = `${name} rot ${rotation} at ${side} wall after ${key}: cell (${row},${col})`;
                        expect(col, label).toBeGreaterThanOrEqual(0);
                        expect(col, label).toBeLessThan(cols);
                        expect(row, label).toBeGreaterThanOrEqual(0);
                        expect(row, label).toBeLessThan(rows);
                    }
                }
            }
        }
    }
});
