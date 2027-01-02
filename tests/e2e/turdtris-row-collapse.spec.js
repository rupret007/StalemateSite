const { test, expect } = require('./fixtures');

// 390x844 is the phone layout Turdtris players use. Two full rows with a
// non-full row between them must both vanish, and every other cell must stay
// where it was relative to the rows below it.
const ROWS = 22; // 20 visible + 2 hidden
const COLS = 10;

test.use({ viewport: { width: 390, height: 844 } });

test('clearing two separated rows keeps every remaining cell in order', async ({ page }) => {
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
        // Bottom row and the row two above it are full except the last column.
        for (let col = 0; col < COLS - 1; col++) {
            playfield[ROWS - 1][col] = 'Z';
            playfield[ROWS - 3][col] = 'T';
        }
        // The rows between and above them carry one marker cell each.
        playfield[ROWS - 2][0] = 'S';
        playfield[ROWS - 4][0] = 'J';
        // A vertical I in the last column fills both gaps without filling the
        // row between, so exactly the two separated rows clear.
        tetromino = { name: 'I', matrix: [[1], [1], [1], [1]], row: ROWS - 4, col: COLS - 1 };
        const linesBefore = linesCleared;
        lockPiece();
        return {
            cleared: linesCleared - linesBefore,
            board: playfield.map((row) => row.slice())
        };
    }, { ROWS, COLS });

    const expected = Array.from({ length: ROWS }, () => new Array(COLS).fill(0));
    // The J row sat above both cleared rows, so it drops two. The S row sat
    // between them, so it drops one. The piece's own cells ride along.
    expected[ROWS - 2][0] = 'J';
    expected[ROWS - 2][COLS - 1] = 'I';
    expected[ROWS - 1][0] = 'S';
    expected[ROWS - 1][COLS - 1] = 'I';
    expect(result.cleared).toBe(2);
    expect(result.board).toEqual(expected);
});
