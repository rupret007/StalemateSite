const { test, expect } = require('@playwright/test');

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

test('Turdtris ignores movement and rotation taps while automatically paused', async ({ page, context }) => {
    await context.route('**/*goatcounter.com/**', route => route.abort());
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.tap();
    await expect.poll(() => page.evaluate(() => !!tetromino && !paused && !gameOver)).toBe(true);

    // Leaving the tab pauses the run without a button press.
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect.poll(() => page.evaluate(() => paused)).toBe(true);
    const dialog = page.getByRole('dialog', { name: 'Paused', exact: true });
    await expect(dialog).toBeVisible();

    const readPiece = () => page.evaluate(() => ({
        name: tetromino.name,
        col: tetromino.col,
        row: tetromino.row,
        rotation: tetromino.rotation,
        matrix: tetromino.matrix.map(row => row.join('')).join('/')
    }));
    const before = await readPiece();

    for (const action of ['left', 'right', 'rotate', 'down']) {
        const control = page.locator('.mobile-controls [data-action="' + action + '"]');
        await expect(control).toBeVisible();
        await control.tap();
    }
    await page.waitForTimeout(100);

    // Taps must not move or rotate the piece, and the run must stay paused.
    expect(await readPiece()).toEqual(before);
    expect(await page.evaluate(() => paused)).toBe(true);

    await dialog.getByRole('button', { name: 'Resume', exact: true }).tap();
    await expect.poll(() => page.evaluate(() => paused)).toBe(false);
    const resumed = await readPiece();
    expect({ name: resumed.name, col: resumed.col, rotation: resumed.rotation, matrix: resumed.matrix })
        .toEqual({ name: before.name, col: before.col, rotation: before.rotation, matrix: before.matrix });
    expect(resumed.row).toBeGreaterThanOrEqual(before.row);
});
