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
    // Drop in the spawn columns until the stack blocks the next piece.
    for (let drops = 0; drops < 80 && !await page.evaluate(() => gameOver); drops++) {
        await page.keyboard.press('Space');
    }
    await expect(page.locator('#gameOverOverlay')).toBeVisible();
    await expect(page.locator('#endTitle')).toHaveText('Ultra overflow');
    await expect(page.locator('#endFlavor')).toHaveText('The stack overflowed before the two minutes were up.');
    expect(await page.evaluate(() => runStats.elapsedMs)).toBeLessThan(120000);
});

test('Ultra reaching two minutes shows the timed finish', async ({ page }) => {
    await page.goto('/play/turdtris.html?mode=ultra');
    await startFromPicker(page);
    await page.evaluate(() => syncChallengeClock(performance.now() + 120000));
    await expect(page.locator('#endTitle')).toHaveText('Time’s up!');
    await expect(page.locator('#endFlavor')).toHaveText('Two minutes. One bowl. Every point counts.');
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

test('a keypress while a challenge link is still loading cannot trade it for Classic', async ({ page }) => {
    await page.route('**/play/games/turdtris-modes.js', async route => {
        await new Promise(resolve => setTimeout(resolve, 1500));
        await route.abort();
    });
    await page.goto('/play/turdtris.html?mode=sprint', { waitUntil: 'commit' });
    // Boot has not settled: the modes module is still in flight and Play is disabled.
    await expect(page.locator('#attractPlay')).toBeDisabled();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    // The Run Menu's start button sits outside the guide and is not disabled.
    await page.evaluate(() => document.querySelector('.run-settings button').click());
    expect(await page.evaluate(() => ({ started: hasStartedRun, guideOpen: onboardingOpen, mode: runMode })))
        .toEqual({ started: false, guideOpen: true, mode: 'classic' });
    // The failed module still owes the link its retry dialog, and the link is intact.
    await expect(page.locator('#suite-load-state')).toBeVisible();
    expect(new URL(page.url()).searchParams.get('mode')).toBe('sprint');
});
