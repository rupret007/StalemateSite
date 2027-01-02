const { test, expect } = require('./fixtures');

// 390x844 is the phone layout Turdtris players use. A real I piece rotated
// upright and hard-dropped into a four-row gap completes all four rows at
// once; every one of those rows must vanish in the same lock.
const ROWS = 22; // 20 visible + 2 hidden
const COLS = 10;

test.use({ viewport: { width: 390, height: 844 } });

test('one piece completing four rows clears all four at 390x844', async ({ page }) => {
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
        // The bottom four rows are full except the last column: a four-row gap.
        for (let row = ROWS - 4; row < ROWS; row++) {
            for (let col = 0; col < COLS - 1; col++) playfield[row][col] = 'Z';
        }
        const before = playfield.map((row) => row.slice());
        // Spawn the game's own I piece, rotate it upright, slide it over the
        // gap, and lock it with a hard drop like a player would.
        tetromino = {
            name: 'I',
            matrix: copyMatrix(tetrominos.I),
            row: ROWS - 8,
            col: 0,
            rotation: 0,
            lastActionRotate: false,
            lastKick: false
        };
        tryRotate(1);
        while (tetromino.col + 2 < COLS - 1) {
            const col = tetromino.col;
            movePiece(1);
            if (tetromino.col !== col + 1) {
                throw new Error(`Expected I piece to move from column ${col} to ${col + 1}, reached ${tetromino.col}`);
            }
        }
        hardDrop();
        return {
            before,
            cleared: linesCleared,
            board: playfield.map((row) => row.slice())
        };
    }, { ROWS, COLS });

    // The gap really was four nearly full rows before the drop.
    const gapRows = result.before.filter((row) => row.slice(0, COLS - 1).every(Boolean) && !row[COLS - 1]);
    expect(gapRows).toHaveLength(4);
    expect(result.cleared).toBe(4);
    expect(result.board).toEqual(Array.from({ length: ROWS }, () => new Array(COLS).fill(0)));
});
