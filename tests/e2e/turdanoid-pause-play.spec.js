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

test('Turdanoid keeps keyboard focus with the title, help, and live playfield', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/play/TurdAnoid.html');
    const board = page.locator('#game');
    const start = page.locator('#btnStart');
    const instructions = page.locator('#btnHowTo');
    const back = page.locator('#btnHowBack');
    await expect(start).toBeEnabled();
    await page.keyboard.press('Tab');
    await expect(board).not.toBeFocused();
    expect(await page.evaluate(() => {
        const target = document.activeElement;
        const box = target.getBoundingClientRect();
        return target !== document.body && target.contains(document.elementFromPoint(
            box.x + box.width / 2, box.y + box.height / 2
        ));
    })).toBe(true);

    const sound = page.locator('#btnSound');
    const previousSound = await sound.getAttribute('aria-pressed');
    await sound.click();
    await expect(sound).not.toHaveAttribute('aria-pressed', previousSound);

    await instructions.focus();
    await page.keyboard.press('Enter');
    await expect(back).toBeFocused();
    expect(await board.evaluate(node => node.inert)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(instructions).toBeFocused();

    await start.focus();
    await page.keyboard.press('Enter');
    await expect(board).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.locator('#mobileLaunch')).not.toHaveClass(/\bshow\b/);

    await page.keyboard.press('p');
    const quit = page.locator('#btnQuit');
    await expect(quit).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(quit).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(start).toBeFocused();
    expect(await board.evaluate(node => node.inert)).toBe(true);
});
