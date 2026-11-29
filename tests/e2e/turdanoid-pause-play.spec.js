const { test, expect } = require('./fixtures');

test('Turdanoid pause keeps keyboard focus on the pause choices', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('turdanoid_v3_coach_v1', '1'));
    await page.goto('/play/TurdAnoid.html');
    await page.locator('#btnStart').click();
    await expect(page.locator('#titleScreen')).toHaveAttribute('aria-hidden', 'true');
    await page.locator('#btnPause').focus();
    await page.keyboard.press('p');
    const pause = page.locator('#pauseScreen');
    const resume = pause.getByRole('button', { name: 'RESUME' });
    const quit = pause.getByRole('button', { name: 'QUIT TO MENU' });
    const board = page.locator('#game');
    await expect(pause).toBeVisible();
    await expect(resume).toBeFocused();
    await expect(pause).toHaveRole('dialog');
    expect(await board.evaluate(el => !!el.closest('[inert]'))).toBe(true);
    await page.keyboard.press('Tab');
    await expect(quit).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(resume).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(pause).toBeHidden();
    expect(await board.evaluate(el => !!el.closest('[inert]'))).toBe(false);
    await expect(page.locator('#btnPause')).toBeFocused();
});
