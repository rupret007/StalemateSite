const { test, expect } = require('@playwright/test');

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });

async function openUltra(page) {
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.goto('/play/turdtris.html?mode=ultra');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.click();
    await expect.poll(() => page.evaluate(() =>
        runMode === 'ultra' && hasStartedRun && !!tetromino && !onboardingOpen && !paused)).toBe(true);
}

const readClock = page => page.evaluate(() => ({
    elapsed: runStats.elapsedMs,
    hud: document.getElementById('level').textContent,
    remaining: Math.max(0, 120000 - runStats.elapsedMs),
    gameOver
}));

function expectedHud(remaining) {
    const seconds = Math.ceil(remaining / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

test('Ultra pause preserves the remaining round time at 390x844', async ({ page }) => {
    await page.clock.install();
    await openUltra(page);
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    await page.clock.runFor(2000);

    // The phone control Pause button is offered on the board.
    const pauseButton = page.locator('.mobile-controls [data-action="pause"]');
    await expect(pauseButton).toBeVisible();
    await pauseButton.tap();
    const dialog = page.getByRole('dialog', { name: 'Paused', exact: true });
    await expect(dialog).toBeVisible();
    const firstPause = await readClock(page);
    expect(firstPause.hud).toBe(expectedHud(firstPause.remaining));

    // Advancing the fake clock during pause must not consume round time.
    await page.clock.runFor(5000);
    expect(await readClock(page)).toEqual(firstPause);

    await dialog.getByRole('button', { name: 'Resume', exact: true }).tap();
    await expect(dialog).toBeHidden();
    await page.clock.runFor(1000);
    const firstResume = await readClock(page);
    expect(firstResume.gameOver).toBe(false);
    expect(firstResume.elapsed - firstPause.elapsed).toBeGreaterThanOrEqual(950);
    expect(firstResume.elapsed - firstPause.elapsed).toBeLessThan(1200);
    expect(firstResume.hud).toBe(expectedHud(firstResume.remaining));

    // The Run Menu also pauses while open and its Pause button opens the dialog.
    const menu = page.locator('.mobile-menu details');
    await page.locator('.mobile-menu summary').tap();
    await expect.poll(() => page.evaluate(() => paused)).toBe(true);
    const menuPause = await readClock(page);
    await page.clock.runFor(5000);
    expect(await readClock(page)).toEqual(menuPause);
    await menu.getByRole('button', { name: /pause/i }).tap();
    await expect(menu).toHaveJSProperty('open', false);
    await expect(dialog).toBeVisible();
    await page.clock.runFor(5000);
    expect(await readClock(page)).toEqual(menuPause);

    await dialog.getByRole('button', { name: 'Resume', exact: true }).tap();
    await expect(dialog).toBeHidden();
    await page.clock.runFor(1000);
    const menuResume = await readClock(page);
    expect(menuResume.gameOver).toBe(false);
    expect(menuResume.elapsed - menuPause.elapsed).toBeGreaterThanOrEqual(950);
    expect(menuResume.elapsed - menuPause.elapsed).toBeLessThan(1200);
    expect(menuResume.hud).toBe(expectedHud(menuResume.remaining));
    // Ten seconds of paused clock did not eat into the two-minute round.
    expect(menuResume.remaining).toBeGreaterThan(120000 - 15000);
});
