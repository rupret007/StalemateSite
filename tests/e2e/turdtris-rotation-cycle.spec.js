const { test, expect } = require('./fixtures');

// On a phone, four Rotate taps without a gravity tick between them must take a
// T piece through all four orientations and back to its original occupied cells.
test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

test('Turdtris T-piece rotation cycle restores the original occupied cells in open space', async ({ page }) => {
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

    // Hold a T piece in open space, between gravity ticks.
    await page.evaluate(() => {
        tetromino = {
            name: 'T',
            matrix: copyMatrix(tetrominos.T),
            row: 4,
            col: 3,
            rotation: 0,
            lastActionRotate: false,
            lastKick: false
        };
        dropAccumulator = 0;
    });

    const occupied = () => page.evaluate(() => {
        const cells = [];
        for (let r = 0; r < tetromino.matrix.length; r++) {
            for (let c = 0; c < tetromino.matrix[r].length; c++) {
                if (tetromino.matrix[r][c]) cells.push([tetromino.row + r, tetromino.col + c]);
            }
        }
        return { name: tetromino.name, rotation: tetromino.rotation, cells };
    });

    const rotate = page.locator('.mobile-controls [data-action="rotate"]');
    await expect(rotate).toBeVisible();
    // Absolute [row, column] cells for clockwise turns about the pivot at [5, 4].
    const expectedCells = [
        [[4, 4], [5, 3], [5, 4], [5, 5]],
        [[4, 4], [5, 4], [5, 5], [6, 4]],
        [[5, 3], [5, 4], [5, 5], [6, 4]],
        [[4, 4], [5, 3], [5, 4], [6, 4]]
    ];
    const initial = await occupied();
    expect(initial.name).toBe('T');
    expect(initial.rotation).toBe(0);
    expect(initial.cells).toEqual(expectedCells[0]);

    const shapes = [initial];
    for (let turn = 1; turn <= 4; turn++) {
        await rotate.tap();
        const current = await occupied();
        expect(current.name).toBe('T');
        expect(current.rotation).toBe(turn % 4);
        expect(current.cells, `occupied cells after tap ${turn}`).toEqual(expectedCells[turn % 4]);
        shapes.push(current);
    }

    expect(new Set(shapes.slice(0, 4).map(shape => JSON.stringify(shape.cells))).size).toBe(4);
    expect(shapes[4].cells).toEqual(initial.cells);
});
