const { test, expect } = require('./fixtures');
const { tapVisible } = require('../helpers/tap-visible');

test.use({ reducedMotion: 'reduce', isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });

function trackErrors(page) {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (message.type() === 'error') errors.push(message.text());
    });
    return errors;
}

// Control elapsed play time so a slow browser cannot carry the runner
// past the first row between reading the HUD and tapping Pause. Each tick
// stays within the games' catch-up limits and runs their normal frame loops.
async function freezePlay(page) {
    await page.clock.install();
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
}

async function advancePlay(page, ticks, interval) {
    for (let tick = 0; tick < ticks; tick++) await page.clock.fastForward(interval);
}

test('Turd Rush scores a crash, starts a fresh run and keeps the best on return', async ({ page }) => {
    test.setTimeout(60000);
    const errors = trackErrors(page);
    await freezePlay(page);
    await page.goto('/play/');
    const card = page.getByRole('link', { name: 'Turd Rush', exact: true });
    await card.tap();
    await page.locator('#rush-start').tap();
    await advancePlay(page, 38, 100);
    await expect(page.locator('#rush-picks')).toHaveText('3', { timeout: 12000 });
    await page.locator('#rush-pause').tap();
    await page.locator('#rush-help').tap();
    await page.locator('#rush-contrast').tap();
    await page.locator('#rush-close-help').tap();
    await expect(page.locator('#rush-paused')).toBeVisible();

    // The first row always has an obstacle in at least one outside lane.
    const obstacle = await page.evaluate(() => __turdrush.state.entities.find(entity =>
        entity.at === 100 && entity.lane !== 1 && ['beam', 'crate', 'barrier'].includes(entity.kind)));
    await page.locator('#rush-resume').tap();
    await page.locator(obstacle.lane === 0 ? '[data-rush-action=left]' : '[data-rush-action=right]').tap();
    await advancePlay(page, 55, 100);
    await expect(page.locator('#rush-results')).toBeVisible({ timeout: 15000 });
    const state = await page.evaluate(() => __turdrush.state);
    expect(state.lastHit).toEqual({ kind: obstacle.kind, lane: obstacle.lane, at: 100 });
    expect(state.picks).toBe(3);
    const score = (Math.floor(state.distance * 10) + 3 * 50).toLocaleString('en-US');
    await expect(page.locator('#rush-final-distance')).toHaveText('99 m');
    await expect(page.locator('#rush-final-picks')).toHaveText('3');
    await expect(page.locator('#rush-final-score')).toHaveText(score);
    await expect(page.locator('#rush-score')).toHaveText(score);
    await page.locator('#rush-again').tap();
    await expect(page.locator('#rush-results')).toBeHidden();
    await expect(page.locator('body')).toHaveAttribute('data-rush-phase', 'running');
    await expect(page.locator('#rush-picks')).toHaveText('0');
    await advancePlay(page, 3, 100);
    await expect.poll(() => page.evaluate(() => __turdrush.state.distance)).toBeGreaterThan(0);
    const fresh = await page.evaluate(() => __turdrush.state);
    expect(fresh).toMatchObject({ lastHit: null, player: { lane: 1 } });
    expect(fresh.score).toBe(Math.floor(fresh.distance * 10));
    await page.locator('.rush-hub').tap();
    await card.tap();
    await expect(page.locator('#rush-start')).toBeEnabled();
    await expect(page.locator('#rush-score')).toHaveText('0');
    await expect(page.locator('#rush-best')).toHaveText(score);
    expect(errors).toEqual([]);
});

async function playAgain(page, score) {
    await expect(page.locator('#finalScore')).toBeVisible();
    await expect(page.locator('#finalScore')).toHaveText(String(score));
    await expect(page.locator('#score')).toHaveText(String(score));
    await expect(page.locator('#highScore')).toHaveText(String(score));
    await page.getByRole('button', { name: 'Play Again' }).tap();
    await expect(page.locator('#gameOver')).toBeHidden();
    await expect(page.locator('#score')).toHaveText('0');
    await expect(page.locator('#lives')).toHaveText('3');
    await expect(page.locator('#level')).toHaveText('1/69');
    expect(await page.evaluate(() => ({
        waiting: gameInstance.awaitingLaunch, won: gameInstance.gameWon,
        balls: gameInstance.balls.length, combo: gameInstance.combo
    }))).toEqual({ waiting: true, won: false, balls: 1, combo: 0 });
    await page.locator('[data-action=launch]').tap();
    await expect.poll(() => page.evaluate(() => gameInstance.mainBall.dy)).toBeLessThan(0);
    await page.reload();
    await expect(page.locator('#highScore')).toHaveText(String(score));
}

test('Neon Arkanoid runs out of lives and can play again from the direct link', async ({ page }) => {
    const errors = trackErrors(page);
    test.setTimeout(60000);
    await freezePlay(page);
    // Repeatable opening with ordinary 12-point bricks, no drops or bonus target.
    await page.addInitScript(() => { Math.random = () => 0.91; });
    await page.goto('/play/neon-arkanoid.html');
    await page.getByRole('button', { name: 'Quick Start' }).tap();
    const court = await page.locator('#gameCanvas').boundingBox();
    // Park at the left edge to miss each return. A tap also serves the next ball.
    for (const lives of [2, 1, 0]) {
        await page.touchscreen.tap(court.x + 5, court.y + court.height / 2);
        await advancePlay(page, 48, 80);
        await expect(page.locator('#lives')).toHaveText(String(lives), { timeout: 10000 });
    }
    await expect(page.locator('#endTitle')).toHaveText('Run Over');
    expect(await page.evaluate(() => gameInstance.totalBlocksBroken)).toBe(3);
    await page.clock.resume();
    await playAgain(page, 3 * Math.floor(12 * 1.12));
    await tapVisible(page, page.getByRole('button', { name: 'Quick Start' }));
    await tapVisible(page, page.locator('.mobile-menu summary'));
    await tapVisible(page, page.locator('.mobile-menu').getByRole('button', { name: /Pause/ }));
    await tapVisible(page, page.locator('.mobile-menu summary'));
    await page.getByRole('button', { name: 'Resume', exact: true }).tap();
    expect(errors).toEqual([]);
});

test('Neon Arkanoid counts the last brick and level bonuses in the saved winning score', async ({ page }) => {
    const errors = trackErrors(page);
    await page.addInitScript(() => { Math.random = () => 0.91; });
    await page.goto('/play/neon-arkanoid.html');
    // Resume at the last hit of a perfect final wave. Launch, collision,
    // completion, the victory overlay and persistence all use the game loop.
    await page.evaluate(() => {
        const game = window.gameInstance;
        game.level = 69;
        game.setupLevel();
        const brick = game.blocks.find(block => block.x === 552 && block.y === 340);
        brick.health = 1;
        game.blocks = [brick];
    });
    await page.getByRole('button', { name: 'Quick Start' }).tap();
    await expect(page.locator('#endTitle')).toHaveText('Level 69 Cleared');
    await expect(page.locator('#level')).toHaveText('69/69');
    await playAgain(page, Math.floor(54 * 1.12) + 69 * 120 + 180);
    expect(errors).toEqual([]);
});
