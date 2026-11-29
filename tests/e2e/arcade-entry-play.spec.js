const { test, expect } = require('./fixtures');

test('Arcade keyboard entry reaches multiplayer and then the first solo game', async ({ page }) => {
    await page.goto('/play/');
    const skip = page.locator('.suite-skip-link');
    await expect(skip).toHaveCount(1);
    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused();
    await page.keyboard.press('Enter');
    const multiplayer = page.getByRole('region', { name: 'Play with friends' });
    await expect(multiplayer).toBeFocused();
    await expect(page).toHaveURL(/#hub-multiplayer$/);
    await expect(skip).toHaveAccessibleName('Skip to play options');
    await page.keyboard.press('Tab');
    const hangout = multiplayer.getByRole('link', { name: 'Join Hang Out' });
    await expect(hangout).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('#hub-games .game-card').first()).toBeFocused();
});
