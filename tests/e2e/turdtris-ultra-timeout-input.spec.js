const { test, expect } = require('@playwright/test');

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });

async function openUltra(page) {
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.goto('/play/turdtris.html?mode=ultra');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.click();
    await expect.poll(() => page.evaluate(() =>
        runMode === 'ultra' && hasStartedRun && !!tetromino && !onboardingOpen && !paused)).toBe(true);
}

const readSnapshot = page => page.evaluate(() => ({
    score,
    lines: linesCleared,
    playfield: playfield.map(row => row.map(cell => cell || '.').join('')),
    active: tetromino ? {
        name: tetromino.name,
        row: tetromino.row,
        col: tetromino.col,
        matrix: tetromino.matrix.map(row => row.map(cell => cell ? 1 : 0).join(''))
    } : null,
    hold: holdName,
    gameOver,
    elapsed: runStats.elapsedMs
}));

const boardAndScore = snapshot => ({
    score: snapshot.score,
    lines: snapshot.lines,
    playfield: snapshot.playfield,
    active: snapshot.active,
    hold: snapshot.hold
});

test('Ultra timeout blocks movement and drop inputs at 390x844', async ({ page }) => {
    await page.clock.install();
    await openUltra(page);
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));

    const inputs = [
        ['ArrowLeft', 'move left'],
        ['ArrowRight', 'move right'],
        ['ArrowUp', 'rotate'],
        ['c', 'hold'],
        ['ArrowDown', 'soft drop'],
        ['Space', 'hard drop']
    ];
    for (const [key, label] of inputs) {
        // Fresh Ultra run whose two-minute clock has expired while the frame
        // callback is delayed: keep the loop pending, cancel the scheduled
        // callback, and advance past 120000ms without running a frame.
        await page.evaluate(() => {
            restartGame();
            if (rAF) cancelAnimationFrame(rAF);
        });
        await page.clock.fastForward(120000);
        const expired = await readSnapshot(page);
        expect(expired.elapsed).toBe(0);
        expect(expired.gameOver).toBe(false);

        // The end dialog may focus a button on the previous run.
        await page.evaluate(() => document.activeElement?.blur?.());
        await page.keyboard.press(key);
        const after = await readSnapshot(page);
        expect(boardAndScore(after), `${label} after time expired`).toEqual(boardAndScore(expired));
        expect(after.elapsed, `${label} clock`).toBe(120000);
        expect(after.gameOver, `${label} ends the run`).toBe(true);
        await expect(page.locator('#endTitle')).toHaveText('Time’s up!');
    }
});
