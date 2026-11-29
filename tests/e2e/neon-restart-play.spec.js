const { test, expect } = require('./fixtures');
test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

async function tapVisible(page, element) {
    await expect(element).toBeVisible();
    const point = await element.evaluate(el => {
        const { x, y, width, height } = el.getBoundingClientRect();
        const middle = { x: x + width / 2, y: y + height / 2 };
        const hit = document.elementFromPoint(middle.x, middle.y);
        return { ...middle, receivesTap: el === hit || el.contains(hit) };
    });
    expect(point.receivesTap).toBe(true);
    await page.touchscreen.tap(point.x, point.y);
}

test('Neon Arkanoid phone restart clears the menu and preserves saved records', async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem('neonArkanoidHighScore', '9001');
        localStorage.setItem('neonArkanoidBestCombo', '7');
    });
    await page.goto('/play/neon-arkanoid.html');
    await tapVisible(page, page.getByRole('button', { name: 'Quick Start', exact: true }));
    await expect.poll(() => page.evaluate(() => gameInstance.awaitingLaunch)).toBe(false);
    const menu = page.locator('.mobile-menu details');
    const toggle = menu.locator('summary');
    await tapVisible(page, toggle);
    await expect(menu).toHaveJSProperty('open', true);
    await tapVisible(page, menu.getByRole('button', { name: /Restart/ }));
    await expect(menu).toHaveJSProperty('open', false);
    await expect.poll(() => page.evaluate(() => gameInstance.awaitingLaunch)).toBe(true);
    await expect(page.locator('#highScore')).toHaveText('9001');
    await expect(page.locator('#bestCombo')).toHaveText('7');
    await expect(page.locator('#score')).toHaveText('0');
});
