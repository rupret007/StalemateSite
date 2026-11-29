const { test, expect } = require('@playwright/test');

test.use({ hasTouch: true, reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });

test('Turdtris hidden buttons leave the live board playable', async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.tap();
    const menu = page.locator('.mobile-menu summary');
    const toggle = page.locator('#touchButtonsToggle');
    const buttons = page.locator('#touchButtonsMain');
    await expect(buttons).toBeVisible();
    await menu.tap();
    await expect.poll(() => page.evaluate(() => paused)).toBe(true);
    // A board-only player should retain gestures even after turning off the
    // optional gestures that normally supplement the buttons.
    const gestures = page.locator('#gesturesToggle');
    await expect(gestures).toHaveText(/gestures on/i);
    await gestures.tap();
    await expect(gestures).toHaveText(/gestures off/i);
    await expect(toggle).toHaveText('Hide touch buttons');
    await toggle.tap();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(buttons).toBeHidden();
    await expect(page.locator('#statusLive')).toHaveText('Touch buttons hidden. Tap or swipe on the board.');
    await menu.tap();
    await expect.poll(() => page.evaluate(() => paused)).toBe(false);
    const board = page.locator('#game');
    const before = await page.evaluate(() => tetromino.col);
    await board.evaluate(canvas => {
        const { x, y, width, height } = canvas.getBoundingClientRect();
        const touch = clientX => ({ clientX, clientY: y + height / 2 });
        const start = new Event('touchstart', { bubbles: true });
        Object.defineProperty(start, 'touches', { value: [touch(x + width / 2)] });
        const end = new Event('touchend', { bubbles: true });
        Object.defineProperty(end, 'changedTouches', { value: [touch(x + width / 2 + 34)] });
        canvas.dispatchEvent(start);
        canvas.dispatchEvent(end);
    });
    expect(await page.evaluate(() => tetromino.col)).toBe(before + 1);

    await menu.tap();
    await expect(toggle).toHaveText('Show touch buttons');
    await toggle.tap();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#statusLive')).toHaveText('Touch buttons restored.');
    await menu.tap();
    await expect(buttons).toBeVisible();
    await expect.poll(() => page.evaluate(() => paused)).toBe(false);
});
