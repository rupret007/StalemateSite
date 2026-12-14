const { test, expect } = require('@playwright/test');

test('Turdanoid finishes on level 30, banks its bonus once and can replay', async ({ page }) => {
    await page.goto('/play/TurdAnoid.html');
    await expect(page.locator('#btnStart')).toBeEnabled();
    const end = await page.evaluate(() => {
        const game = window.__turdanoid;
        game.qaJumpLevel(29);
        game.score = 10;
        game.beginClearTally(29, 1650, 3);
        game.skipClearTally();
        const next = { state: game.state, level: game.level, score: game.score };
        game.beginClearTally(30, 1700, 3);
        game.skipClearTally();
        game.skipClearTally();
        return { next, state: game.state, level: game.level, score: game.score };
    });
    expect(end.next).toEqual({ state: 'playing', level: 30, score: 1660 });
    expect(end).toMatchObject({ state: 'win', level: 30, score: 3360 });
    await expect(page.locator('#endLevel')).toHaveText('30');
    await page.locator('#btnRestart').click();
    await expect(page.locator('#endScreen')).not.toHaveClass(/show/);
    expect(await page.evaluate(() => [window.__turdanoid.level, window.__turdanoid.score])).toEqual([1, 0]);
});
