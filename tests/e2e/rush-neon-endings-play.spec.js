const { test, expect } = require('./fixtures');
const { tapVisible } = require('../helpers/tap-visible');

// Run all phone sizes and engines with `npx playwright test tests/e2e/rush-neon-endings-play.spec.js`.
test.use({ hasTouch: true, isMobile: true });

test.describe('Phone arcade endings', () => {
    test.beforeEach(async ({ page }, testInfo) => {
        // Keep each phone project's own viewport.
        if (testInfo.project.name === 'chromium') {
            await page.setViewportSize({ width: 390, height: 844 });
        }
    });

    test('Turd Rush run ends on its crash results with the right score and restarts clean', async ({ page }) => {
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto('/play/turdrush.html');
        await expect(page.locator('#rush-start')).toBeEnabled();
        await tapVisible(page, page.locator('#rush-start'));
        // The only finish Turd Rush has is the crash that ends the run.
        await expect(page.locator('body')).toHaveAttribute('data-rush-phase', 'over', { timeout: 25000 });
        const ended = await page.evaluate(() => __turdrush.state);
        expect(['barrier', 'crate', 'beam']).toContain(ended.reason);
        await expect(page.locator('#rush-results')).toBeVisible();
        await expect(page.locator('#rush-final-score')).toHaveText(Math.floor(ended.score).toLocaleString('en-US'));
        expect(Math.floor(ended.score)).toBe(Math.floor(ended.distance * 10) + ended.picks * 50);
        await expect(page.locator('#rush-again')).toBeEnabled();
        await tapVisible(page, page.locator('#rush-again'));
        await expect(page.locator('body')).toHaveAttribute('data-rush-phase', 'running');
        await expect(page.locator('#rush-results')).toBeHidden();
        const fresh = await page.evaluate(() => __turdrush.state);
        expect(fresh.distance).toBeLessThan(ended.distance);
        expect(fresh.picks).toBe(0);
        expect(fresh.reason).toBeNull();
        expect(errors).toEqual([]);
    });

    test('Neon Arkanoid run reaches its loss screen with the right score and restarts clean', async ({ page }) => {
        test.setTimeout(90000);
        await page.goto('/play/neon-arkanoid.html');
        await tapVisible(page, page.getByRole('button', { name: 'Quick Start', exact: true }));
        const field = page.locator('#gameCanvas');
        const box = await field.boundingBox();
        const left = { x: box.x + 8, y: box.y + box.height / 2 };
        const right = { x: box.x + box.width - 8, y: box.y + box.height / 2 };
        // Play it honestly: relaunch after each lost life and keep the
        // paddle on the far side so every ball drains.
        const deadline = Date.now() + 75000;
        for (;;) {
            const live = await page.evaluate(() => ({ running: gameInstance.gameRunning, awaiting: gameInstance.awaitingLaunch }));
            if (!live.running || Date.now() > deadline) break;
            if (live.awaiting) {
                await page.touchscreen.tap(left.x, left.y);
                await page.touchscreen.tap(right.x, right.y);
            }
            await page.waitForTimeout(300);
        }
        expect(await page.evaluate(() => gameInstance.gameRunning)).toBe(false);
        expect(await page.evaluate(() => gameInstance.lives)).toBe(0);
        await expect(page.locator('#gameOver')).toBeVisible();
        await expect(page.locator('#endTitle')).toHaveText('Run Over');
        const score = await page.evaluate(() => gameInstance.score);
        await expect(page.locator('#finalScore')).toHaveText(String(score));
        await expect(page.locator('#score')).toHaveText(String(score));
        await tapVisible(page, page.getByRole('button', { name: 'Play Again' }));
        await expect(page.locator('#gameOver')).toBeHidden();
        await expect(page.locator('#score')).toHaveText('0');
        await expect(page.locator('#lives')).toHaveText('3');
        await expect.poll(() => page.evaluate(() => gameInstance.awaitingLaunch)).toBe(true);
    });

    test('Neon Arkanoid final level shows its win screen with the right score and restarts clean', async ({ page }) => {
        await page.goto('/play/neon-arkanoid.html');
        await tapVisible(page, page.getByRole('button', { name: 'Quick Start', exact: true }));
        await expect.poll(() => page.evaluate(() => gameInstance.awaitingLaunch)).toBe(false);
        // Jump to the last level and clear its wall through the game's own
        // block damage, so the real completion and win path runs.
        const cleared = await page.evaluate(() => {
            const game = gameInstance;
            game.level = game.config.maxLevel;
            game.setupLevel();
            game.launchBall();
            for (let index = game.blocks.length - 1; index >= 0; index--) {
                game.damageBlock(index, 'ball', 99999);
            }
            // Read the brick points before the next frame awards the level bonuses.
            return { blocks: game.blocks.length, score: game.score, mistakes: game.levelMistakes };
        });
        expect(cleared.blocks).toBe(0);
        expect(cleared.mistakes).toBe(0);
        expect(cleared.score).toBeGreaterThan(0);
        await expect(page.locator('#endTitle')).toHaveText('Level 69 Cleared');
        await expect(page.locator('#gameOver')).toBeVisible();
        const score = await page.evaluate(() => gameInstance.score);
        expect(score - cleared.score).toBe(69 * 120 + 180);
        expect(await page.evaluate(() => gameInstance.gameWon)).toBe(true);
        await expect(page.locator('#finalScore')).toHaveText(String(score));
        await expect(page.locator('#score')).toHaveText(String(score));
        await expect(page.locator('#endSubtitle')).toHaveText('You beat the full chaos ladder. Toilet throne secured.');
        await tapVisible(page, page.getByRole('button', { name: 'Play Again' }));
        await expect(page.locator('#gameOver')).toBeHidden();
        await expect(page.locator('#score')).toHaveText('0');
        await expect(page.locator('#lives')).toHaveText('3');
        await expect(page.locator('#level')).toHaveText('1/69');
        await expect.poll(() => page.evaluate(() => gameInstance.awaitingLaunch)).toBe(true);
    });
});
