const { test, expect } = require('./fixtures');

test('Turdanoid clearing the last brick counts its points exactly once', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
    await page.goto('/play/TurdAnoid.html');
    await expect(page.locator('#btnStart')).toBeEnabled();
    const result = await page.evaluate(() => {
        const game = window.__turdanoid;
        const frame = 1000 / 60;
        game.qaJumpLevel(1);
        game.score = 0;
        const brick = game.bricks.find(item => !item.indestructible);
        brick.hp = 1;
        game.bricks = [brick];
        const ball = game.balls[0];
        ball.stuck = false;
        ball.x = brick.x + brick.w / 2;
        ball.y = brick.y + brick.h + ball.r + 2;
        ball.vx = 0;
        ball.vy = -ball.speed;
        const before = game.score;
        let frames = 0;
        while (game.remainingBreakable > 0 && frames < 30) {
            game.step(frame);
            frames += 1;
        }
        const hitScore = game.score;
        const remaining = game.remainingBreakable;
        const hudScore = document.getElementById('hudScore').textContent;
        const tally = game.clearTally && {
            bonus: game.clearTally.bonus,
            scoreFrom: game.clearTally.scoreFrom,
            scoreTo: game.clearTally.scoreTo
        };
        game.skipClearTally();
        return {
            before,
            hitScore,
            hudScore,
            tally,
            afterClear: game.score,
            level: game.level,
            remaining,
            width: innerWidth,
            height: innerHeight
        };
    });
    // Level 1 with no combo or Gold Rush: one hit award (10 + 1 * 2) plus the
    // brick's destroy award (5 * 1) = 17 points, counted exactly once.
    const brickPoints = 10 + 2 + 5;
    const clearBonus = 200 + 50;
    expect({ width: result.width, height: result.height }).toEqual({ width: 390, height: 844 });
    expect(result.remaining).toBe(0);
    expect(result.hitScore - result.before).toBe(brickPoints);
    expect(result.hitScore - result.before).not.toBe(brickPoints * 2);
    expect(result.hudScore).toBe(String(result.hitScore));
    expect(result.tally).toEqual({
        bonus: clearBonus,
        scoreFrom: result.hitScore,
        scoreTo: result.hitScore + clearBonus
    });
    expect(result.afterClear - result.before).toBe(brickPoints + clearBonus);
    expect(result.level).toBe(2);
});
