const { test, expect } = require('./fixtures');

// Fan on a phone (390x844): every link on the chess credits page must be a
// tap target of at least 24x24 CSS px (WCAG 2.2 target size, minimum).
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test('chess credits links are at least 24x24 px on a phone', async ({ page }) => {
    await page.goto('/play/assets/chess/credits.html');
    const links = page.locator('main a');
    const count = await links.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i += 1) {
        const link = links.nth(i);
        if (!(await link.isVisible())) continue;
        const box = await link.boundingBox();
        const label = (await link.innerText()).trim();
        expect(box, `${label} has a box`).not.toBeNull();
        expect(box.height, `${label} height`).toBeGreaterThanOrEqual(24);
        expect(box.width, `${label} width`).toBeGreaterThanOrEqual(24);
    }
});

test('the phone track buttons show the next playback action', async ({ page }) => {
    await page.goto('/#listen');
    for (const id of ['andrea', 'only-been-18']) {
        const button = page.locator(`[data-site-play="${id}"]`);
        await button.tap();
        await expect(button).toHaveAttribute('aria-pressed', 'true');
        await expect(button).toHaveText(/PAUSE/);
        await button.tap();
        await expect(button).toHaveAttribute('aria-pressed', 'false');
        await expect(button).toHaveText('▶ PLAY HERE');
    }
});
