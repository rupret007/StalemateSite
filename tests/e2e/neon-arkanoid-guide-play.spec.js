const { test, expect } = require('./fixtures');

test('Neon Arkanoid keeps keyboard focus inside the guide and restores game input', async ({ page }) => {
    await page.goto('/play/neon-arkanoid.html');
    await page.waitForLoadState('load');
    const guide = page.locator('#howToPlay');
    const quickStart = guide.getByRole('button', { name: 'Quick Start', exact: true });
    await expect(quickStart).toBeFocused();
    const closeGuide = guide.getByRole('button', { name: 'Close Guide', exact: true });
    const shell = page.locator('.game-shell');
    await expect(guide).toHaveRole('dialog');
    await expect(guide).toHaveAccessibleName('Neon Arkanoid');
    await expect(shell).toHaveJSProperty('inert', true);
    await page.keyboard.press('Tab');
    await expect(closeGuide).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(quickStart).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(guide).toBeHidden();
    await expect(shell).toHaveJSProperty('inert', false);
    await expect(page.locator('#gameCanvas')).toBeFocused();

    const opener = shell.getByRole('button', { name: /How To Play/ });
    await opener.focus();
    await page.keyboard.press('Enter');
    await expect(quickStart).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(guide).toBeHidden();
    await expect(opener).toBeFocused();
});
