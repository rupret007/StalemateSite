const { test, expect } = require('./fixtures');

test('Turdanoid ends the run when the final life is lost and leaves no ball in play', async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/play/TurdAnoid.html');
    await expect(page.locator('#btnStart')).toBeEnabled();
    const result = await page.evaluate(async () => {
        const game = window.__turdanoid;
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const snapshot = () => ({
            state: game.state,
            lives: game.lives,
            balls: game.balls.length,
            waitingLaunch: game.waitingLaunch,
            endShown: !!document.querySelector('#endScreen.show'),
            launchShown: !!document.querySelector('#mobileLaunch.show')
        });

        // A missed ball with one life left must end the run.
        game.startGame();
        game.lives = 1;
        game.launch();
        const ball = game.balls[0];
        ball.stuck = false;
        ball.y = game.H + 60;
        ball.vy = 12;
        await wait(5000);
        const afterMiss = snapshot();

        // The same rule holds when the final life goes to a falling drip.
        game.startGame();
        game.lives = 1;
        game.launch();
        const paddle = game.paddle;
        game.sludges.push({ x: paddle.x, y: paddle.y - 40, vy: 8, r: 9 });
        await wait(5000);
        const afterDrip = snapshot();

        return { afterMiss, afterDrip };
    });
    for (const [name, snapshot] of Object.entries(result)) {
        expect(snapshot.state, name).toBe('gameover');
        expect(snapshot.endShown, name).toBe(true);
        expect(snapshot.balls, name).toBe(0);
        expect(snapshot.waitingLaunch, name).toBe(false);
        expect(snapshot.launchShown, name).toBe(false);
    }
});
