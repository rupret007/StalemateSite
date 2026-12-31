const { test, expect } = require('./fixtures');

// 390x844 is the phone layout Turdtris players use. One piece can finish two
// rows that sit next to each other; both rows have to vanish in that single
// lock, and everything above them has to fall by exactly two rows.
const ROWS = 22; // 20 visible + 2 hidden
const COLS = 10;

test.use({ viewport: { width: 390, height: 844 } });

test('one piece finishing two adjacent rows clears both at 390x844', async ({ page }) => {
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
        // The bottom two rows are full except column 4: an adjacent two-row gap.
        for (let row = ROWS - 2; row < ROWS; row++) {
            for (let col = 0; col < COLS; col++) playfield[row][col] = 'J';
            playfield[row][4] = 0;
        }
        // A marker directly above both completed rows.
        playfield[ROWS - 3][0] = 'T';
        const before = {
            lines: linesCleared,
            markerRow: ROWS - 3,
            board: playfield.map((row) => row.slice())
        };
        // An upright I above the gap, dropped the way a player would.
        tetromino = {
            name: 'I',
            matrix: [[0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0]],
            row: 0,
            col: 3,
            rotation: 1,
            lastActionRotate: false,
            lastKick: false
        };
        hardDrop();
        return {
            before,
            lines: linesCleared,
            board: playfield.map((row) => row.slice())
        };
    }, { ROWS, COLS });

    // Both completed rows were full but for the one column the I fills.
    const gapRows = result.before.board.slice(ROWS - 2).filter((row) => row.slice(0, 4).every(Boolean) && !row[4] && row.slice(5).every(Boolean));
    expect(gapRows).toHaveLength(2);

    // The same lock cleared both rows, not one row over two locks.
    expect(result.lines - result.before.lines).toBe(2);

    // The marker sat directly above the two cleared rows and fell exactly two
    // rows, which is what two cleared rows are worth.
    const markerRows = [];
    result.board.forEach((row, index) => { if (row.includes('T')) markerRows.push(index); });
    expect(markerRows).toEqual([result.before.markerRow + 2]);

    // The whole board, written out rather than derived from the game: the two
    // cleared rows are gone, the marker moved down two rows, and the piece
    // cells above them moved down two rows as well.
    const expected = Array.from({ length: ROWS }, () => new Array(COLS).fill(0));
    expected[ROWS - 2][4] = 'I';
    expected[ROWS - 1][0] = 'T';
    expected[ROWS - 1][4] = 'I';

    const mismatches = [];
    for (let row = 0; row < expected.length; row++) {
        for (let col = 0; col < expected[row].length; col++) {
            if (result.board[row][col] !== expected[row][col]) {
                mismatches.push(`row ${row} col ${col}: got ${result.board[row][col]} expected ${expected[row][col]}`);
            }
        }
    }
    expect(mismatches).toEqual([]);
});
