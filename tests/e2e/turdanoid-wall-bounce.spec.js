const { test, expect } = require('./fixtures');

test('Turdanoid rebounds inside both side walls without losing a life at phone size', async ({ page }) => {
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
        // ball is driven into each side wall.
        game.bricks = [{ x: game.W / 2 - 20, y: 40, w: 40, h: 8, hp: 99, c1: '#aaa', c2: '#bbb' }];
        const frame = 1000 / 60;
        const startLives = game.lives;
        const ball = game.balls[0];
        const seenLives = [startLives];

        const runWall = (startX, vx) => {
            ball.stuck = false;
            ball.x = startX;
            ball.y = game.H / 2;
            ball.vx = vx;
            ball.vy = -4;
            let hit = null;
            let outside = null;
            for (let i = 0; i < 120 && !hit; i++) {
                game.step(frame);
                if (seenLives[seenLives.length - 1] !== game.lives) seenLives.push(game.lives);
                if (ball.x < ball.r || ball.x > game.W - ball.r) {
                    outside = { x: ball.x, step: i };
                }
                if (Math.sign(ball.vx) !== Math.sign(vx)) {
                    hit = { x: ball.x, y: ball.y, vx: ball.vx };
                }
            }
            return { hit, outside, lives: game.lives, radius: ball.r, width: game.W };
        };

        const left = runWall(ball.r + 24, -7);
        const right = runWall(game.W - ball.r - 24, 7);
        return {
            startLives,
            seenLives,
            left,
            right,
            finalLives: game.lives,
            hudLives: document.getElementById('hudLives').dataset.count,
            pips: document.querySelectorAll('#hudLives .life-pip').length,
            ballCount: game.balls.length,
            state: game.state
        };
    });

    expect(result.startLives).toBeGreaterThan(1);
    for (const wall of [result.left, result.right]) {
        expect(wall.hit).not.toBeNull();
        expect(wall.outside).toBeNull();
        expect(wall.hit.x).toBeGreaterThanOrEqual(wall.radius);
        expect(wall.hit.x).toBeLessThanOrEqual(wall.width - wall.radius);
        expect(wall.lives).toBe(result.startLives);
    }
    // Left wall sends the ball right; right wall sends it left.
    expect(result.left.hit.vx).toBeGreaterThan(0);
    expect(result.right.hit.vx).toBeLessThan(0);
    expect(result.left.hit.x).toBeLessThan(result.right.hit.x);
    expect(result.left.hit.x).toBeLessThanOrEqual(result.left.radius + 1);
    expect(result.right.hit.x).toBeGreaterThanOrEqual(result.right.width - result.right.radius - 1);
    expect(result.seenLives).toEqual([result.startLives]);
    expect(result.finalLives).toBe(result.startLives);
    expect(result.hudLives).toBe(String(result.startLives));
    expect(result.pips).toBe(result.startLives);
    expect(result.ballCount).toBe(1);
    expect(result.state).toBe('playing');
});
