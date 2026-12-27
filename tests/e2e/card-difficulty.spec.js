const { test, expect } = require('./fixtures');

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });

for (const game of ['crapeights', 'turdrummy']) {
    test(`${game} phone menu offers the named bot levels and remembers Sharp`, async ({ page }) => {
        const eights = game === 'crapeights';
        await page.goto(`/play/${game}.html`);
        await page.locator(eights ? '#quickStartBtn' : '#startRoundBtn').tap();
        if (!eights) await page.locator('#coachSkipBtn').tap();

        const menu = page.locator(eights ? '.mobile-menu details' : 'details.mobile-settings');
        const openMenu = async () => {
            if (!await menu.evaluate(element => element.open)) await menu.locator('summary').tap();
        };
        for (const level of ['Easy', 'Normal', 'Sharp']) {
            await openMenu();
            const button = menu.getByRole('button', { name: level, exact: true });
            await expect(button).toBeVisible();
            await button.tap();
            await openMenu();
            await expect(button).toHaveAttribute('aria-pressed', 'true');
        }

        await page.reload();
        await openMenu();
        await expect(menu.getByRole('button', { name: 'Sharp', exact: true })).toHaveAttribute('aria-pressed', 'true');
        if (eights) await expect(page.locator('#aiDifficulty')).toHaveValue('sharp');
        else await expect(page.locator('#difficultyBtn')).toHaveText(/Bot: Sharp/);
    });
}
