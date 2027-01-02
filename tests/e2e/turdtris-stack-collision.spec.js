const { test, expect } = require('./fixtures');

// 390x844 is the phone layout Turdtris players use. A dropped piece must stop
// above the occupied cells of an uneven seeded stack and never replace any of
// them.
const ROWS = 22; // 20 visible + 2 hidden
const COLS = 10;

test.use({ viewport: { width: 390, height: 844 } });

test('a dropped piece stops above occupied stack cells without overwriting them', async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.click();
    await page.waitForFunction(() => window.TurdtrisArt && tetromino && !paused);

    const result = await page.evaluate(({ ROWS, COLS }) => {
        cancelAnimationFrame(rAF);
        for (let row = 0; row < ROWS; row++) playfield[row].fill(0);
        // Uneven stack: columns 3 and 4 rise to different heights, so an O
        // piece spanning them has to stop on the taller column. Column 9 is
        // left empty so no row completes and nothing clears on lock.
        const heights = [4, 2, 1, 3, 5, 1, 2, 3, 1, 0];
        const names = ['Z', 'T', 'S', 'J', 'L', 'I', 'O'];
        for (let col = 0; col < COLS; col++) {
            for (let n = 0; n < heights[col]; n++) {
                playfield[ROWS - 1 - n][col] = names[(col + n) % names.length];
            }
        }
        const before = playfield.map((row) => row.slice());
        tetromino = {
            name: 'O', matrix: [[1, 1], [1, 1]], row: -2, col: 3,
            rotation: 0, lastActionRotate: false, lastKick: false
        };
        hardDrop();
        const overwritten = [];
        for (let row = 0; row < ROWS; row++) {
            for (let col = 0; col < COLS; col++) {
                if (before[row][col] && playfield[row][col] !== before[row][col]) {
                    overwritten.push([row, col, before[row][col], playfield[row][col]]);
                }
            }
        }
        return { overwritten, board: playfield.map((row) => row.slice()) };
    }, { ROWS, COLS });

    const expected = Array.from({ length: ROWS }, () => new Array(COLS).fill(0));
    const heights = [4, 2, 1, 3, 5, 1, 2, 3, 1, 0];
    const names = ['Z', 'T', 'S', 'J', 'L', 'I', 'O'];
    for (let col = 0; col < COLS; col++) {
        for (let n = 0; n < heights[col]; n++) {
            expected[ROWS - 1 - n][col] = names[(col + n) % names.length];
        }
    }
    // Column 4 is the tallest under the piece (top at row 17), so the O rests
    // in rows 15-16 across columns 3-4.
    expected[15][3] = 'O';
    expected[15][4] = 'O';
    expected[16][3] = 'O';
    expected[16][4] = 'O';
    expect(result.overwritten).toEqual([]);
    expect(result.board).toEqual(expected);
});
