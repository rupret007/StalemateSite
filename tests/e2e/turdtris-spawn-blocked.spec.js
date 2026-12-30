const { test, expect } = require('@playwright/test');

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });

test('a blocked Turdtris spawn ends the round and keeps every settled cell', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true })));
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.click();
    await expect.poll(() => page.evaluate(() => hasStartedRun && !!tetromino && !onboardingOpen)).toBe(true);
    const result = await page.evaluate(() => {
        cancelAnimationFrame(rAF);
        rAF = null;
        const settled = ['T', 'S', 'Z', 'L'];
        for (let c = 0; c < settled.length; c++) playfield[0][3 + c] = settled[c];
        const rowBefore = playfield[0].slice();
        // The next piece spawns directly on the settled row: a blocked spawn.
        nextTetromino = {
            name: 'I',
            matrix: tetrominos.I.map((r) => r.slice()),
            row: -1,
            col: 3,
            rotation: 0,
            lastActionRotate: false,
            lastKick: false
        };
        spawnNextPiece();
        return {
            gameOver,
            rowBefore,
            rowAfter: playfield[0].slice(),
            overlayDisplay: document.getElementById('gameOverOverlay').style.display
        };
    });
    expect(result.gameOver).toBe(true);
    expect(result.rowBefore.slice(3, 7)).toEqual(['T', 'S', 'Z', 'L']);
    expect(result.rowAfter).toEqual(result.rowBefore);
    expect(result.overlayDisplay).toBe('grid');
    await expect(page.locator('#gameOverOverlay')).toBeVisible();
    await expect(page.locator('#endTitle')).toHaveText('Game Over');
    expect(await page.evaluate(() => playfield[0].slice(3, 7))).toEqual(['T', 'S', 'Z', 'L']);
});
