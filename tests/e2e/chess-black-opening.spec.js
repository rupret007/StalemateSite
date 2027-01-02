const { test, expect } = require('./fixtures');

test('choosing Black against the computer gives the computer exactly one opening move', async ({ page }) => {
    let release;
    const engineReady = new Promise(resolve => { release = resolve; });
    let blocked = 0;
    await page.route('**/stockfish-19-lite-single.wasm', async route => {
        blocked++;
        await engineReady;
        await route.continue().catch(() => {});
    });
    try {
        await page.setViewportSize({ width: 375, height: 812 });
        await page.goto('/play/chess.html');
        await page.getByRole('radio', { name: /1 player/ }).check();
        await page.getByRole('combobox', { name: 'Your pieces' }).selectOption('b');
        await page.locator('#new-game button[type=submit]').click();

        // While White is still thinking, Black cannot move and history stays empty.
        await expect(page.locator('#bottom-player')).toContainText('You · Black');
        await expect(page.locator('#top-player')).toContainText('Computer');
        await expect(page.locator('#board')).toHaveAttribute('aria-label', /Black at bottom\. White to move\./);
        await expect(page.locator('#status')).toContainText('Computer thinking');
        await expect.poll(() => blocked).toBeGreaterThan(0);
        await page.locator('[data-square=e7]').click();
        await page.locator('[data-square=e5]').click();
        await expect(page.locator('#moves button')).toHaveCount(0);

        release();

        // The computer opens as White with exactly one move, then hands over to Black.
        const moves = page.locator('#moves button');
        await expect(moves).toHaveCount(1);
        await expect(moves.first()).toHaveAttribute('aria-label', /^Review move 1, White: /);
        await expect(page.locator('#turn')).toHaveText('Black to move');
        await expect(page.locator('#status')).toContainText('Your move');
        await expect(page.locator('#board')).toHaveAttribute('aria-label', /Black at bottom\. Black to move\./);
        await expect(page.locator('#game .player-strip[data-turn]')).toContainText('You · Black');

        // No second computer move arrives; it stays Black's turn.
        await page.waitForTimeout(1200);
        await expect(moves).toHaveCount(1);
        await expect(page.locator('#turn')).toHaveText('Black to move');

        // Black can now play, and the computer answers once.
        await page.locator('[data-square=e7]').click();
        await page.locator('[data-square=e5]').click();
        await expect(moves).toHaveCount(3);
        await expect(moves.nth(1)).toHaveAttribute('aria-label', /^Review move 1, Black: e5$/);
        await expect(moves.nth(2)).toHaveAttribute('aria-label', /^Review move 2, White: /);
        await expect(page.locator('#turn')).toHaveText('Black to move');
        await expect(page.locator('#game .player-strip[data-turn]')).toContainText('You · Black');
    } finally {
        release();
    }
});
