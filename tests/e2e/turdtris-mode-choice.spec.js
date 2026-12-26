const { test, expect } = require('@playwright/test');

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });

async function startFromPicker(page, mode) {
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (mode) await page.selectOption('#attractModeSetting', mode);
    if (await play.isVisible()) await play.click();
    await expect.poll(() => page.evaluate(() => hasStartedRun && !!tetromino && !onboardingOpen)).toBe(true);
}

test('a later Turdtris visit from the hub still lets the player choose Sprint', async ({ page }) => {
    await page.goto('/play/turdtris.html');
    await startFromPicker(page, 'classic');
    await page.goto('/play/#hub-games');
    await page.locator('a.game-card[href="turdtris.html"]').click();
    await expect(page.locator('#welcomeGuide')).toBeVisible();
    await expect(page.locator('#attractModeSetting')).toBeVisible();
    await page.selectOption('#attractModeSetting', 'sprint');
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(page.locator('.hud')).toHaveAttribute('data-mode', 'sprint');
    await expect.poll(() => page.evaluate(() => runMode)).toBe('sprint');
});

test('reloading a Sprint run keeps Sprint instead of starting Classic', async ({ page }) => {
    await page.goto('/play/turdtris.html');
    await startFromPicker(page, 'sprint');
    await expect.poll(() => page.evaluate(() => runMode)).toBe('sprint');
    await page.reload();
    await expect(page.locator('#attractPlay')).toBeEnabled();
    const afterReload = await page.evaluate(() => ({
        mode: runMode,
        picker: document.getElementById('attractModeSetting')?.value,
        guideOpen: document.getElementById('welcomeGuide')?.classList.contains('is-open')
    }));
    expect(afterReload.mode === 'sprint' || (afterReload.guideOpen && afterReload.picker === 'sprint')).toBe(true);
    if (afterReload.guideOpen) {
        await page.getByRole('button', { name: 'Play', exact: true }).click();
    }
    await expect.poll(() => page.evaluate(() => runMode)).toBe('sprint');
    await expect(page.locator('.hud')).toHaveAttribute('data-mode', 'sprint');
});

test('Ultra overflow does not claim the two-minute run finished', async ({ page }) => {
    await page.goto('/play/turdtris.html?mode=ultra');
    await startFromPicker(page);
    await expect.poll(() => page.evaluate(() => runMode)).toBe('ultra');
    await page.evaluate(() => showGameOver(false));
    await expect(page.locator('#endTitle')).toHaveText('Ultra overflow');
    await expect(page.locator('#endFlavor')).not.toHaveText('Two minutes. One bowl. Every point counts.');
});

test('a returning player can still start Classic when the modes script fails to load', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true })));
    await page.route('**/play/games/turdtris-modes.js', route => route.abort());
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/play/turdtris.html');
    await expect(page.locator('#welcomeGuide')).toBeVisible();
    await expect(page.locator('#attractModeNote')).toBeVisible();
    await expect(page.locator('#attractModeSetting option[value="sprint"]')).toHaveAttribute('disabled', '');
    await expect(page.locator('#attractModeSetting option[value="ultra"]')).toHaveAttribute('disabled', '');
    await expect(page.locator('#attractModeSetting')).toHaveValue('classic');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    await play.click();
    await expect(page.locator('#welcomeGuide')).toBeHidden();
    await expect.poll(() => page.evaluate(() => hasStartedRun && !!tetromino && !onboardingOpen && !paused && runMode === 'classic')).toBe(true);
    await expect(page.locator('.hud')).toHaveAttribute('data-mode', 'classic');
    expect(errors).toEqual([]);
});
