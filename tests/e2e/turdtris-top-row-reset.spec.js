const { test, expect } = require('./fixtures');

// Phone viewport: the clear has to behave the same on the layout phone
// players actually use.
test.use({ viewport: { width: 390, height: 844 } });

test('Turdtris clears the bottom row and leaves an empty top row', async ({ page }) => {
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.click();
    await expect.poll(() => page.evaluate(() => hasStartedRun && !!tetromino)).toBe(true);

    // A marker cell sits in the top visible row (row 2, the first row the
    // board draws) and the bottom row is full except the piece column.
    const before = await page.evaluate(() => {
        for (let row = 0; row < rows; row++) playfield[row].fill(0);
        playfield[2][7] = 'T';
        playfield[rows - 1].fill('J');
        playfield[rows - 1][4] = 0;
        playfield[rows - 1][5] = 0;
        tetromino = {
            name: 'O',
            matrix: [[1, 1], [1, 1]],
            row: -2,
            col: 4,
            rotation: 0
        };
        return { lines: linesCleared, playfield: playfield.map(row => row.slice()) };
    });

    await page.keyboard.press('Space');

    await expect.poll(() => page.evaluate(() => linesCleared)).toBe(before.lines + 1);

    const after = await page.evaluate(() => ({
        lines: linesCleared,
        playfield: playfield.map(row => row.slice()),
        markers: playfield.flatMap((row, rowIndex) => row
            .map((cell, colIndex) => cell === 'T' ? [rowIndex, colIndex] : null)
            .filter(Boolean))
    }));

    // The marker moved down exactly one row and was not duplicated.
    expect(after.markers).toEqual([[3, 7]]);

    // The board kept its height and the top row is empty again.
    expect(after.playfield).toHaveLength(before.playfield.length);
    expect(after.playfield[2].every(cell => !cell)).toBe(true);

    // Expected board, written out rather than derived from the game: the
    // cleared bottom row is gone, the row above it dropped into its place
    // and the marker dropped one row with everything else.
    const expected = Array.from({ length: 22 }, () => new Array(10).fill(0));
    expected[3][7] = 'T';
    expected[21][4] = 'O';
    expected[21][5] = 'O';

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
