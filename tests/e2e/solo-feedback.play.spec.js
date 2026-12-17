const { test, expect } = require('@playwright/test');

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });

for (const pile of ['stock', 'discard']) {
    test('Rummy draws once from the ' + pile + ' by touch', async ({ page }) => {
        await page.goto('/play/turdrummy.html');
        await page.locator('#startRoundBtn').tap();
        await page.locator('#coachSkipBtn').tap();
        const hand = page.locator('#playerHand button[data-card-id]:visible');
        const target = page.locator('#' + pile + 'Tap');
        await expect(hand).toHaveCount(10);
        await expect(target).toBeEnabled();
        // The computer opens and can take either pile. Measure after its draw.
        const stock = Number(await page.locator('#stockValue').textContent());
        expect([30, 31]).toContain(stock);
        await expect(page.locator('#stockPile .back-card')).toBeInViewport({ ratio: 1 });
        const bounds = await target.boundingBox();
        expect(Math.min(bounds.width, bounds.height)).toBeGreaterThanOrEqual(44);
        await target.tap();
        await expect(hand).toHaveCount(11);
        await expect(page.locator('#stockTap')).toBeDisabled();
        await expect(page.locator('#discardTap')).toBeDisabled();
        await expect(page.locator('#stockValue')).toHaveText(String(stock - (pile === 'stock' ? 1 : 0)));
    });
}

test('Spades shows the live team target only during bidding', async ({ page }) => {
    await page.goto('/play/turdspades.html');
    await page.locator('#quickStart').tap();
    const target = page.locator('#tsFeltBid #bidContractPreview');
    await expect(target).toBeVisible();
    await expect(target).toHaveText(/North hasn’t bid yet|Team target: \d+ tricks?/);
    const before = await target.textContent();
    await page.locator('#bidUp').tap();
    if (before.includes('Team target')) await expect(target).not.toHaveText(before);
    await page.locator('#lockBid').tap();
    await expect(target).toBeHidden();
});
