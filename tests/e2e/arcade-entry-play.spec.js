const { test, expect } = require('./fixtures');

test('Arcade keyboard entry reaches multiplayer and then the first solo game', async ({ page }) => {
    await page.goto('/play/');
    const skip = page.locator('.suite-skip-link');
    await expect(skip).toHaveCount(1);
    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused();
    await page.keyboard.press('Enter');
    const multiplayer = page.getByRole('region', { name: 'Play with friends' });
    await expect(multiplayer.getByText('Choose a nickname, then start or join Game Night in Hang Out.', { exact: true })).toBeVisible();
    await expect(multiplayer).toBeFocused();
    await expect(page).toHaveURL(/#hub-multiplayer$/);
    await expect(skip).toHaveAccessibleName('Skip to play options');
    await page.keyboard.press('Tab');
    const hangout = multiplayer.getByRole('link', { name: 'Play multiplayer' });
    await expect(hangout).toHaveAttribute('href', 'https://stalemate-hangout-demo.jeffstory007.workers.dev/?via=stalemate&game-night=1');
    await expect(hangout).toHaveAccessibleDescription('Choose a nickname, then start or join Game Night in Hang Out.');
    await expect(hangout).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('#hub-games .game-card').first()).toBeFocused();
});


test('Back to games moves focus to the solo grid and its first game', async ({ page }) => {
    await page.goto('/play/');
    const back = page.getByRole('link', { name: 'Back to games', exact: true });
    await back.focus();
    await page.keyboard.press('Enter');
    const games = page.getByRole('region', { name: 'Single-player games' });
    await expect(page).toHaveURL(/#hub-games$/);
    await expect(games).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(games.getByRole('link', { name: 'Multiplayer', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(games.locator('.game-card').first()).toBeFocused();
});


for (const path of ['/', '/qr/']) test(`Play solo starts at the solo grid from ${path}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto(path);
    await page.getByRole('link', { name: 'Play solo', exact: true }).click();
    await expect(page).toHaveURL(/\/play\/#hub-games$/);
    await expect(page.getByRole('region', { name: 'Single-player games' })).toBeFocused();
    await expect(page.getByRole('heading', { name: 'Single-player games' })).toBeInViewport({ ratio: 1 });
    const multiplayer = page.getByRole('region', { name: 'Play with friends' });
    await expect(multiplayer).not.toBeInViewport();
    const switchMode = page.getByRole('region', { name: 'Single-player games' }).getByRole('link', { name: 'Multiplayer', exact: true });
    await expect(switchMode).toBeInViewport({ ratio: 1 });
    expect((await switchMode.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await switchMode.click();
    await expect(page).toHaveURL(/#hub-multiplayer$/);
    await expect(multiplayer).toBeFocused();
    await expect(multiplayer.getByRole('link', { name: 'Play multiplayer' })).toBeInViewport({ ratio: 1 });
});


test('Turdtris can return to the solo games directly from its start guide', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/play/turdtris.html');
    const guide = page.getByRole('dialog', { name: 'Start Turdtris' });
    const back = guide.getByRole('link', { name: 'Back to Arcade', exact: true });
    await expect(back).toBeInViewport({ ratio: 1 });
    expect((await back.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await back.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/play\/#hub-games$/);
    await expect(page.getByRole('region', { name: 'Single-player games' })).toBeFocused();
});
