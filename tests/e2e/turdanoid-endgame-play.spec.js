const { test, expect } = require('@playwright/test');

test('Turdanoid last-brick assist clears a steel-sandwiched brick from the open side', async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
    await page.goto('/play/TurdAnoid.html');
    await expect(page.locator('#btnStart')).toBeEnabled();
    const result = await page.evaluate(() => {
        const game = window.__turdanoid;
        const frame = 1000 / 60;
        function pocketBrick(side) {
            const left = side === 'left';
            return game.bricks.find((item) => {
                if (item.indestructible) return false;
                const cx = item.x + item.w / 2;
                if (left ? cx > game.W / 2 : cx < game.W / 2) return false;
                const reach = item.h + 8;
                const cy = item.y + item.h / 2;
                const near = (dy) => game.bricks.some((other) => other.indestructible
                    && cx >= other.x && cx <= other.x + other.w
                    && cy + dy >= other.y && cy + dy <= other.y + other.h);
                return near(-reach) && near(reach);
            });
        }
        function clearPocket(side) {
            if (game.clearTally) game.skipClearTally();
            game.qaJumpLevel(6);
            const brick = pocketBrick(side);
            const steel = brick && game.bricks.find((item) => item.indestructible
                && Math.abs((item.x + item.w / 2) - (brick.x + brick.w / 2)) < 2
                && item.y > brick.y);
            const ball = game.balls[0];
            if (!brick || !steel || !ball) {
                return {
                    remaining: game.remainingBreakable,
                    maxAbsVx: 0,
                    hp: 0,
                    cleared: false,
                    found: false,
                    width: game.W
                };
            }
            game.bricks = game.bricks.filter((item) => item.indestructible || item === brick);
            ball.stuck = false;
            ball.x = steel.x + steel.w / 2;
            ball.y = steel.y + steel.h + ball.r + 6;
            ball.vx = 0;
            ball.vy = ball.speed;
            let maxAbsVx = 0;
            for (let step = 0; step < 60 * 25; step++) {
                const live = game.balls[0];
                if (live && game.paddle) {
                    game.pointerMove(live.x);
                    if (game.paddle.aimX != null) game.paddle.x = game.paddle.aimX;
                }
                if (game.waitingLaunch) game.launch();
                game.step(frame);
                if (game.balls[0]) maxAbsVx = Math.max(maxAbsVx, Math.abs(game.balls[0].vx));
                if (brick.hp <= 0 || game.remainingBreakable === 0) break;
            }
            return {
                remaining: game.remainingBreakable,
                maxAbsVx,
                hp: brick.hp,
                cleared: brick.hp <= 0 || game.remainingBreakable === 0,
                found: true,
                width: game.W,
                level: game.level
            };
        }
        return { left: clearPocket('left'), right: clearPocket('right'), width: game.W };
    });
    expect(result.left.found, JSON.stringify(result.left)).toBe(true);
    expect(result.right.found, JSON.stringify(result.right)).toBe(true);
    expect(result.left.maxAbsVx, JSON.stringify(result.left)).toBeGreaterThan(0.8);
    expect(result.right.maxAbsVx, JSON.stringify(result.right)).toBeGreaterThan(0.8);
    expect(result.left.cleared, JSON.stringify(result.left)).toBe(true);
    expect(result.right.cleared, JSON.stringify(result.right)).toBe(true);
});
