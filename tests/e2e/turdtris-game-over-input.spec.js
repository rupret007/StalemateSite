const { test, expect } = require('@playwright/test');

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

const ACTIONS = ['left', 'right', 'down', 'rotate', 'hold'];

test('Turdtris ignores movement taps after game over', async ({ page, context }) => {
    await context.route('**/*goatcounter.com/**', route => route.abort());
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.tap();
    await expect.poll(() => page.evaluate(() => !!tetromino && !paused && !gameOver)).toBe(true);

    const readBoard = () => page.evaluate(() => ({
        settled: playfield.map(row => row.join('')).join('|'),
        name: tetromino?.name,
        col: tetromino?.col,
        row: tetromino?.row,
        rotation: tetromino?.rotation
    }));

    // Let the piece drop onto the board so a movement would have room to happen.
    await expect.poll(() => page.evaluate(() => tetromino && tetromino.row >= 0)).toBe(true);

    // End the run the way a topped-out stack does.
    await page.evaluate(() => showGameOver(false));
    await expect.poll(() => page.evaluate(() => gameOver)).toBe(true);
    await expect(page.locator('#gameOverOverlay')).toBeVisible();

    // A player taps the on-screen controls where they sit on the phone.
    const session = await context.newCDPSession(page);
    for (const action of ACTIONS) {
        const control = page.locator('.mobile-controls [data-action="' + action + '"]');
        await expect(control).toBeVisible();
        const { x, y, width, height } = await control.boundingBox();
        const point = { x: x + width / 2, y: y + height / 2 };
        const before = await readBoard();
        await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.waitForTimeout(60);
        expect(await readBoard()).toEqual(before);
    }

    // The same taps, delivered straight to the controls, must also be refused.
    for (const action of ACTIONS) {
        const control = page.locator('.mobile-controls [data-action="' + action + '"]');
        const before = await readBoard();
        await control.dispatchEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1, button: 0, isPrimary: true });
        await control.dispatchEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 1, button: 0, isPrimary: true });
        await page.waitForTimeout(60);
        expect(await readBoard()).toEqual(before);
    }

    // The keyboard movement keys are refused too.
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp']) {
        const before = await readBoard();
        await page.keyboard.press(key);
        await page.waitForTimeout(60);
        expect(await readBoard()).toEqual(before);
    }

    // A swipe across the board is refused as well.
    const beforeSwipe = await readBoard();
    await page.evaluate(() => {
        const board = document.getElementById('game');
        const rect = board.getBoundingClientRect();
        const touch = (x, y) => new Touch({ identifier: 1, target: board, clientX: x, clientY: y });
        board.dispatchEvent(new TouchEvent('touchstart', {
            bubbles: true, cancelable: true, touches: [touch(rect.left + 20, rect.top + 40)]
        }));
        board.dispatchEvent(new TouchEvent('touchend', {
            bubbles: true, cancelable: true, changedTouches: [touch(rect.left + 120, rect.top + 40)]
        }));
    });
    await page.waitForTimeout(60);
    expect(await readBoard()).toEqual(beforeSwipe);
    expect(await page.evaluate(() => gameOver)).toBe(true);

    // A real topped-out stack keeps its settled cells too.
    await page.locator('#gameOverOverlay').getByRole('button', { name: 'Play Again' }).click();
    await expect(page.locator('#gameOverOverlay')).toBeHidden();
    await expect.poll(() => page.evaluate(() => !!tetromino && !paused && !gameOver)).toBe(true);
    for (let drops = 0; drops < 80 && !await page.evaluate(() => gameOver); drops++) {
        await page.keyboard.press('Space');
    }
    await expect.poll(() => page.evaluate(() => gameOver)).toBe(true);
    await expect(page.locator('#gameOverOverlay')).toBeVisible();
    for (const action of ACTIONS) {
        const control = page.locator('.mobile-controls [data-action="' + action + '"]');
        const before = await readBoard();
        await control.dispatchEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1, button: 0, isPrimary: true });
        await control.dispatchEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 1, button: 0, isPrimary: true });
        await page.waitForTimeout(60);
        expect(await readBoard()).toEqual(before);
    }
});
