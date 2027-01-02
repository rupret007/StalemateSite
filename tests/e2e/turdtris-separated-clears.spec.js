const { test, expect } = require('./fixtures');

// Phone viewport: the separated clear must behave the same on the layout
// phone players actually use.
test.use({ viewport: { width: 390, height: 844 } });

test('Turdtris clears two nonadjacent rows together and keeps the row between them', async ({ page }) => {
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.click();
    await expect.poll(() => page.evaluate(() => hasStartedRun && !!tetromino)).toBe(true);

    // Row 21 is full except column 4, row 19 is full except column 4, and the
    // row between them is also short column 7 so it stays incomplete.
    const before = await page.evaluate(() => {
        for (let row = 0; row < rows; row++) playfield[row].fill(0);
        playfield[rows - 1].fill('J');
        playfield[rows - 1][4] = 0;
        playfield[rows - 2].fill('L');
        playfield[rows - 2][4] = 0;
        playfield[rows - 2][7] = 0;
        playfield[rows - 3].fill('S');
        playfield[rows - 3][4] = 0;
        // Upright I in column 4, above the stack.
        tetromino = {
            name: 'I',
            matrix: [[0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0]],
            row: 0,
            col: 3,
            rotation: 1
        };
        return { lines: linesCleared, playfield: playfield.map(row => row.slice()) };
    });

    await page.keyboard.press('Space');

    const after = await page.evaluate(() => ({
        lines: linesCleared,
        playfield: playfield.map(row => row.slice())
    }));

    // Two rows cleared at once, and the board still has its full height.
    expect(after.lines - before.lines).toBe(2);
    expect(after.playfield).toHaveLength(before.playfield.length);

    // Expected board, written out rather than derived from the game. Each
    // surviving row drops by the number of cleared rows beneath it: the
    // middle row had one beneath it (21), the piece cell above had two
    // (19 and 21). The piece cells inside the cleared rows are gone.
    const expected = Array.from({ length: 22 }, () => new Array(10).fill(0));
    expected[21] = new Array(10).fill('L');
    expected[21][4] = 'I';
    expected[21][7] = 0;
    expected[20][4] = 'I';

    const mismatches = [];
    for (let row = 0; row < expected.length; row++) {
        for (let col = 0; col < expected[row].length; col++) {
            if (after.playfield[row][col] !== expected[row][col]) {
                mismatches.push(`row ${row} col ${col}: got ${after.playfield[row][col]} expected ${expected[row][col]}`);
            }
        }
    }
    expect(mismatches).toEqual([]);
});
