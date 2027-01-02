const { test, expect } = require('./fixtures');

// 390x844 is the phone layout Turdtris players use. A row that is still
// missing one cell is not a line clear: locking a piece elsewhere on the board
// must leave that incomplete row and the line count untouched.
const ROWS = 22; // 20 visible + 2 hidden
const COLS = 10;

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

test('a row with one empty cell survives the next unrelated piece lock at 390x844', async ({ page }) => {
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
        // The bottom row is full except for one empty cell in the last column.
        for (let col = 0; col < COLS - 1; col++) playfield[ROWS - 1][col] = 'Z';
        // A marker two rows above the gap checks the stack does not collapse.
        playfield[ROWS - 3][0] = 'T';
        const before = {
            lines: linesCleared,
            hud: document.getElementById('lines').textContent,
            row: playfield[ROWS - 1].slice()
        };
        // Lock an O piece far above the gap; it touches no full row.
        tetromino = { name: 'O', matrix: [[1, 1], [1, 1]], row: ROWS - 8, col: 2, rotation: 0 };
        lockPiece();
        return {
            before,
            lines: linesCleared,
            hud: document.getElementById('lines').textContent,
            board: playfield.map((row) => row.slice()),
            gap: playfield[ROWS - 1][COLS - 1]
        };
    }, { ROWS, COLS });

    const expected = Array.from({ length: ROWS }, () => new Array(COLS).fill(0));
    for (let col = 0; col < COLS - 1; col++) expected[ROWS - 1][col] = 'Z';
    expected[ROWS - 3][0] = 'T';
    expected[ROWS - 8][2] = 'O';
    expected[ROWS - 8][3] = 'O';
    expected[ROWS - 7][2] = 'O';
    expected[ROWS - 7][3] = 'O';

    // The incomplete row still has its one empty cell and never cleared.
    expect(result.before.row.filter(Boolean)).toHaveLength(COLS - 1);
    expect(result.gap).toBe(0);
    expect(result.board[ROWS - 1]).toEqual(result.before.row);
    expect(result.board).toEqual(expected);
    // Line count, both state and HUD, is unchanged by the unrelated lock.
    expect(result.before.lines).toBe(0);
    expect(result.lines).toBe(result.before.lines);
    expect(result.hud).toBe(result.before.hud);
});
