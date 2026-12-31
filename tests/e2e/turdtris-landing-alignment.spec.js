const { test, expect } = require('@playwright/test');

// Phone first: the landing rules must hold in the cabinet the players use.
test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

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
}

// A horizontal bar must rest on the tallest column under its footprint, not on
// the shortest one. Seed uneven stacks, drop one bar, and read the board back.
test('Turdtris locks a horizontal bar directly above the tallest column', async ({ page, context }) => {
    await openGame(page, context);

    const drop = await page.evaluate(() => {
        const heights = [0, 0, 1, 2, 5, 3, 0, 0, 0, 0];
        const barColumns = [2, 3, 4, 5];
        for (let row = 0; row < rows; row++) {
            for (let col = 0; col < cols; col++) playfield[row][col] = 0;
        }
        for (let col = 0; col < cols; col++) {
            for (let height = 0; height < heights[col]; height++) {
                playfield[rows - 1 - height][col] = 'L';
            }
        }
        const seeded = playfield.map(row => row.slice());

        let tallest = 0;
        for (let col = 0; col < cols; col++) {
            if (heights[col] > heights[tallest]) tallest = col;
        }

        tetromino = {
            name: 'I',
            matrix: [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
            rotation: 0,
            row: 0,
            col: barColumns[0],
            lastActionRotate: false
        };
        // The ghost preview answers the same question the board does.
        const ghostBarRow = getGhostRow() + 1;
        hardDrop();
        return {
            heights,
            barColumns,
            tallest,
            tallestTop: rows - heights[tallest],
            ghostBarRow,
            seeded,
            board: playfield.map(row => row.slice())
        };
    });

    // The bar landed on one row, and that row is directly above the tallest
    // column's top cell.
    const barRows = new Set();
    for (const row of drop.board.keys()) {
        if (drop.barColumns.every(col => drop.board[row][col] === 'I')) barRows.add(row);
    }
    expect([...barRows]).toEqual([drop.tallestTop - 1]);

    // Nothing underneath was overwritten, so the bar really did stop above the
    // stack instead of sinking into it.
    const overwritten = [];
    for (let row = 0; row < drop.seeded.length; row++) {
        for (let col = 0; col < drop.seeded[row].length; col++) {
            if (drop.seeded[row][col] && drop.board[row][col] !== drop.seeded[row][col]) {
                overwritten.push([row, col]);
            }
        }
    }
    expect(overwritten).toEqual([]);

    // Every shorter column under the bar keeps the gap it was dropped through.
    for (const col of drop.barColumns) {
        const height = drop.heights[col];
        for (let row = drop.tallestTop; row < drop.board.length - height; row++) {
            expect(drop.board[row][col], `column ${col} row ${row}`).toBe(0);
        }
    }

    // The landing preview agreed with the lock, so players aim at a real spot.
    expect(drop.ghostBarRow).toBe(drop.tallestTop - 1);
});
