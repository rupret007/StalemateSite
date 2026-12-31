const { test, expect } = require('./fixtures');

test('Turdanoid centered paddle hit sends the ball upward without losing a life at phone size', async ({ page }) => {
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
        // Keep one brick high on the wall so the round stays live while the
        // ball drops straight onto the middle of the paddle.
        game.bricks = [{ x: game.W / 2 - 20, y: 40, w: 40, h: 8, hp: 99, c1: '#aaa', c2: '#bbb' }];
        const frame = 1000 / 60;
        const paddle = game.paddle;
        const ball = game.balls[0];
        const startLives = game.lives;
        const startHudLives = document.getElementById('hudLives').dataset.count;
        paddle.x = game.W / 2;
        paddle.aimX = paddle.x;
        ball.stuck = false;
        ball.x = paddle.x;
        ball.y = paddle.y - ball.r - 40;
        ball.vx = 0;
        ball.vy = ball.speed;

        let rebound = null;
        let sawDownward = false;
        const seenLives = [];
        for (let i = 0; i < 120 && !rebound; i++) {
            game.step(frame);
            if (game.lives !== startLives) seenLives.push(game.lives);
            if (ball.vy > 0 && ball.y > paddle.y - ball.r - 30) sawDownward = true;
            if (sawDownward && ball.vy < 0 && ball.y <= paddle.y) {
                rebound = {
                    x: ball.x,
                    y: ball.y,
                    vx: ball.vx,
                    vy: ball.vy,
                    lives: game.lives,
                    paddleX: paddle.x,
                    paddleY: paddle.y,
                    step: i
                };
            }
        }
        return {
            startLives,
            startHudLives,
            rebound,
            sawDownward,
            seenLives,
            finalLives: game.lives,
            hudLives: document.getElementById('hudLives').dataset.count,
            pips: document.querySelectorAll('#hudLives .life-pip').length,
            ballCount: game.balls.length,
            state: game.state,
            width: game.W,
            height: game.H
        };
    });

    expect(result.startLives).toBeGreaterThan(1);
    expect(result.sawDownward).toBe(true);
    expect(result.rebound).not.toBeNull();
    expect(result.rebound.step).toBeGreaterThan(0);
    expect(result.rebound.vy).toBeLessThan(0);
    expect(Math.abs(result.rebound.vx)).toBeLessThan(0.001);
    expect(Math.abs(result.rebound.x - result.rebound.paddleX)).toBeLessThan(1);
    expect(result.rebound.y).toBeLessThan(result.rebound.paddleY);
    expect(result.rebound.lives).toBe(result.startLives);
    expect(result.seenLives).toEqual([]);
    expect(result.finalLives).toBe(result.startLives);
    expect(result.hudLives).toBe(result.startHudLives);
    expect(result.pips).toBe(result.startLives);
    expect(result.ballCount).toBe(1);
    expect(result.state).toBe('playing');
});
