const { test, expect } = require('./fixtures');

test('Turdanoid charges one life for one missed ball in every mode at phone size', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
    const results = {};
    for (const mode of ['classic', 'boss']) {
        await page.goto(`/play/TurdAnoid.html?mode=${mode}`);
        await expect(page.locator('#btnStart')).toBeEnabled();
        results[mode] = await page.evaluate(() => {
            const game = window.__turdanoid;
            game.startGame();
            const start = game.lives;
            game.launch();
            const ball = game.balls[0];
            // Drop the ball straight down at the left edge, away from the paddle.
            ball.stuck = false;
            ball.x = ball.r + 2;
            ball.y = game.H - ball.r - 1;
            ball.vx = 0;
            ball.vy = 12;
            const frame = 1000 / 60;
            const seen = [start];
            for (let i = 0; i < 40 && game.lives === start; i++) {
                game.step(frame);
                if (seen[seen.length - 1] !== game.lives) seen.push(game.lives);
            }
            // Keep stepping through the respawn and grace window.
            for (let i = 0; i < 10; i++) {
                game.step(frame);
                if (seen[seen.length - 1] !== game.lives) seen.push(game.lives);
            }
            return {
                mode: game.gameMode,
                start,
                lives: game.lives,
                seen,
                hudLives: document.getElementById('hudLives').dataset.count,
                pips: document.querySelectorAll('#hudLives .life-pip').length,
                grace: game.lifeGrace,
                waitingLaunch: game.waitingLaunch
            };
        });
    }
    for (const mode of ['classic', 'boss']) {
        const r = results[mode];
        expect(r.mode).toBe(mode);
        expect(r.start).toBeGreaterThan(1);
        expect(r.seen).toEqual([r.start, r.start - 1]);
        expect(r.lives).toBe(r.start - 1);
        expect(r.hudLives).toBe(String(r.start - 1));
        expect(r.pips).toBe(r.start - 1);
        expect(r.grace).toBeGreaterThan(0);
        expect(r.waitingLaunch).toBe(true);
    }
});
