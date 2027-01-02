const { test, expect } = require('./fixtures');

test('Turdanoid ball leaves a paddle contact upward and never bounces twice from it', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
        window.requestAnimationFrame = () => 0;
        localStorage.setItem('turdanoid_v3_coach_v1', '1');
    });
    await page.goto('/play/TurdAnoid.html');
    await expect(page.locator('#btnStart')).toBeEnabled();

    const result = await page.evaluate(() => {
        const game = window.__turdanoid;
        const frame = 1000 / 60;
        const WATCH = 12;

        // Drop the ball onto the paddle at a given offset from its center and
        // watch every frame until it has left the paddle behind it.
        function dropOntoPaddle(offsetRatio) {
            game.quitToMenu();
            game.startGame();
            game.launch();
            const paddle = game.paddle;
            const ball = game.balls[0];
            // Move the brick wall out of the ball's lane so the only thing the
            // departing ball can meet is the paddle it just left.
            game.bricks = game.bricks.map(brick => ({ ...brick, x: 4 }));
            ball.stuck = false;
            ball.x = paddle.x + offsetRatio * (paddle.w / 2 - ball.r);
            ball.y = paddle.y - 70;
            ball.vx = 0;
            ball.vy = Math.abs(ball.speed);
            ball.speed = Math.abs(ball.vy);

            const contacts = [];
            const frames = [];
            const startLives = game.lives;
            for (let i = 0; i < 60; i++) {
                const before = { y: ball.y, vy: ball.vy };
                game.step(frame);
                const after = { y: ball.y, vy: ball.vy };
                // A paddle contact turns a falling ball upward beside the
                // paddle. Nothing else in the lower court reverses it.
                if (before.vy > 0 && after.vy < 0 && after.y + ball.r >= paddle.y - 2) {
                    contacts.push({ frame: i, y: after.y, vy: after.vy });
                }
                frames.push({ y: after.y, vy: after.vy });
            }
            return {
                contacts,
                frames,
                startLives,
                lives: game.lives,
                paddleTop: paddle.y,
                radius: ball.r,
                ballCount: game.balls.length,
                state: game.state
            };
        }

        return { center: dropOntoPaddle(0), edge: dropOntoPaddle(0.9) };
    });

    for (const hit of [result.center, result.edge]) {
        expect(hit.state).toBe('playing');
        expect(hit.ballCount).toBe(1);
        // One contact, and only one.
        expect(hit.contacts.length).toBe(1);
        const contact = hit.contacts[0];
        expect(contact.vy).toBeLessThan(0);
        expect(contact.y + hit.radius).toBeLessThan(hit.paddleTop);

        // The departing ball travels upward on every frame after the contact
        // until it has cleared the paddle: no second bounce from one contact.
        const after = hit.frames.slice(contact.frame + 1, contact.frame + 13);
        expect(after.length).toBe(12);
        let y = contact.y;
        for (const frame of after) {
            expect(frame.vy).toBeLessThan(0);
            expect(frame.y).toBeLessThan(y);
            y = frame.y;
        }
        // The ball really did leave the paddle, and the round kept its life.
        expect(y + hit.radius).toBeLessThan(hit.paddleTop);
        expect(hit.lives).toBe(hit.startLives);
    }
});
