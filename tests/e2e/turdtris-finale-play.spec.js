const { test, expect } = require('@playwright/test');

test('Classic Turdtris banks the winning clear before showing results and restarting', async ({ page }) => {
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.click();
    await expect.poll(() => page.evaluate(() => hasStartedRun && !!tetromino)).toBe(true);

    await page.evaluate(() => {
        // An O clears the last row of level 68 and leaves two blocks above it.
        // One line earns 100 × 68 with no perfect-clear or combo bonuses.
        level = 68;
        levelGoal = getLinesGoalForLevel(level);
        levelLines = levelGoal - 1;
        linesCleared = 913;
        score = 17;
        playfield[rows - 1].fill('I', 2);
        tetromino = { name: 'O', matrix: [[1, 1], [1, 1]], row: rows - 2, col: 0, rotation: 0 };
        lockPiece();
    });
    await expect(page.locator('#endTitle')).toHaveText('Level 69 Cleared!');
    await expect(page.locator('#finalLines')).toHaveText('914');
    await expect(page.locator('#finalScore')).toHaveText('6817');
    await expect(page.locator('#endBest')).toHaveText('6817');
    expect(await page.evaluate(() => localStorage.getItem('turdtrisHighScore'))).toBe('6817');

    await page.locator('#gameOverOverlay').getByRole('button', { name: 'Play Again' }).click();
    await expect(page.locator('#gameOverOverlay')).toBeHidden();
    await expect(page.locator('#score')).toHaveText('0');
    await expect(page.locator('#highScore')).toHaveText('6817');
});
