const { test, expect } = require('./fixtures');

test('Turdanoid awards a destroyed brick once and not again when a ball replays its cleared cell', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
    await page.goto('/play/TurdAnoid.html');
    await expect(page.locator('#btnStart')).toBeEnabled();
    const result = await page.evaluate(() => {
        const game = window.__turdanoid;
        const frame = 1000 / 60;
        game.qaJumpLevel(1);
        game.score = 0;
        const target = { x: 120, y: 120, w: 60, h: 14, hp: 1, c1: '#abc', c2: '#def' };
        const keeper = { x: 300, y: 30, w: 20, h: 10, hp: 9, c1: '#abc', c2: '#def' };
        game.bricks = [target, keeper];
        const r = 6;
        game.balls = [{ x: 150, y: 150, r, vx: 0, vy: -6, trail: [], fire: 0, ghost: 0, stuck: false }];
        let frames = 0;
        while (game.bricks.includes(target) && frames < 30) {
            game.step(frame);
            frames += 1;
        }
        const hitScore = game.score;
        const cleared = !game.bricks.includes(target);
        const replay = { x: 150, y: 150, r, vx: 0, vy: -6, trail: [], fire: 0, ghost: 0, stuck: false };
        game.balls = [replay];
        let crossedCell = false;
        for (let i = 0; i < 24; i += 1) {
            game.step(frame);
            if (replay.x + r > target.x && replay.x - r < target.x + target.w &&
                replay.y + r > target.y && replay.y - r < target.y + target.h) {
                crossedCell = true;
            }
        }
        return {
            width: innerWidth,
            height: innerHeight,
            cleared,
            crossedCell,
            keeperIntact: game.bricks.includes(keeper),
            level: game.level,
            hitScore,
            replayScore: game.score
        };
    });
    expect({ width: result.width, height: result.height }).toEqual({ width: 375, height: 812 });
    expect(result.cleared).toBe(true);
    expect(result.crossedCell).toBe(true);
    expect(result.keeperIntact).toBe(true);
    expect(result.level).toBe(1);
    // Level 1, no combo or Gold Rush: one hit award (10 + 1 * 2) plus the
    // destroy award (5 * 1) = 17 points, counted once. Replaying a ball through
    // the now-empty cell must not add any of those points again.
    expect(result.hitScore).toBe(17);
    expect(result.replayScore).toBe(result.hitScore);
});
