const { test, expect } = require('./fixtures');

/**
 * A direct strike on the left face of a brick has to reverse the ball's
 * horizontal travel and leave its vertical travel exactly as it was.
 */
test('Turdanoid side hits reverse horizontal travel only', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
    await page.goto('/play/TurdAnoid.html');
    await expect(page.locator('#btnStart')).toBeEnabled();
    const strike = await page.evaluate(() => {
        const game = window.__turdanoid;
        const frame = 1000 / 60;
        game.quitToMenu();
        game.qaJumpLevel(1);
        // An interior brick of the top row of the level 1 wall: it has a
        // neighbour on its left, so the ball leans on two bricks at once.
        const topRow = game.bricks.filter(brick => Math.abs(brick.y - game.bricks[0].y) < 1);
        const brick = topRow[2];
        const radius = game.balls[0] ? game.balls[0].r : 8;
        const ball = {
            x: brick.x - radius - 1,
            y: brick.y + brick.h / 2,
            r: radius,
            vx: 6,
            vy: -2,
            speed: 6.32,
            stuck: false,
            trail: []
        };
        game.balls = [ball];
        const before = { vx: ball.vx, vy: ball.vy };
        game.step(frame);
        const after = { vx: ball.vx, vy: ball.vy, x: ball.x };
        game.step(frame);
        const next = { vx: ball.vx, vy: ball.vy, x: ball.x };
        return { before, after, next };
    });
    // Horizontal travel is reversed...
    expect(strike.after.vx).toBe(-strike.before.vx);
    expect(strike.after.vx).toBeLessThan(0);
    // ...and the vertical travel is untouched.
    expect(strike.after.vy).toBe(strike.before.vy);
    // The reversal sticks on the next frame instead of bouncing back.
    expect(strike.next.vx).toBeLessThan(0);
    expect(strike.next.vy).toBe(strike.before.vy);
});
