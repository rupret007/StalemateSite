const { test, expect } = require('./fixtures');

test('Turdanoid ball rebounds downward from the ceiling without losing a life at phone size', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
        window.requestAnimationFrame = () => 0;
        localStorage.setItem('turdanoid_v3_coach_v1', '1');
    });
    await page.goto('/play/TurdAnoid.html');
    await expect(page.locator('#btnStart')).toBeEnabled();

    const result = await page.evaluate(() => {
        const game = window.__turdanoid;
        game.startGame();
        game.launch();
        // Keep one brick low and off to the side so the round stays live while
        // the ball is driven straight into the ceiling.
        game.bricks = [{ x: 4, y: game.H - 120, w: 20, h: 8, hp: 99, c1: '#aaa', c2: '#bbb' }];
        const frame = 1000 / 60;
        const startLives = game.lives;
        const ball = game.balls[0];
        ball.stuck = false;
        ball.x = game.W / 2;
        ball.y = 120;
        ball.vx = 0;
        ball.vy = -7;
        ball.speed = 7;

        let ceilingHit = null;
        let outsideTop = null;
        for (let i = 0; i < 60 && !ceilingHit; i++) {
            const before = { y: ball.y, vy: ball.vy };
            game.step(frame);
            if (ball.y < ball.r - 0.001) {
                outsideTop = { y: ball.y, step: i };
            }
            if (before.vy < 0 && ball.vy > 0) {
                ceilingHit = { y: ball.y, vy: ball.vy, step: i };
            }
        }
        const yAtBounce = ball.y;
        const livesAtBounce = game.lives;
        for (let i = 0; i < 4; i++) game.step(frame);
        return {
            startLives,
            ceilingHit,
            outsideTop,
            yAtBounce,
            livesAtBounce,
            radius: ball.r,
            yAfter: ball.y,
            vyAfter: ball.vy,
            finalLives: game.lives,
            hudLives: document.getElementById('hudLives').dataset.count,
            pips: document.querySelectorAll('#hudLives .life-pip').length,
            ballCount: game.balls.length,
            state: game.state
        };
    });

    expect(result.startLives).toBeGreaterThan(1);
    expect(result.ceilingHit).not.toBeNull();
    expect(result.outsideTop).toBeNull();
    expect(result.yAtBounce).toBeGreaterThanOrEqual(result.radius - 0.001);
    expect(result.ceilingHit.vy).toBeGreaterThan(0);
    // The rebound carries the ball back down the playfield.
    expect(result.yAfter).toBeGreaterThan(result.yAtBounce);
    expect(result.vyAfter).toBeGreaterThan(0);
    expect(result.livesAtBounce).toBe(result.startLives);
    expect(result.finalLives).toBe(result.startLives);
    expect(result.hudLives).toBe(String(result.startLives));
    expect(result.pips).toBe(result.startLives);
    expect(result.ballCount).toBe(1);
    expect(result.state).toBe('playing');
});
