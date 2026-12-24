const { expect, test } = require('./fixtures');

test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce'
});

async function openCrapjack(page) {
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdjack.html': true }));
    });
    await page.goto('/play/turdjack.html');
    await page.waitForFunction(() => Boolean(window.__turdjackDev));
    const close = page.locator('#closeGuideBtn');
    if (await close.isVisible().catch(() => false)) await close.tap();
}

async function openMenu(page) {
    const summary = page.locator('.mobile-menu > details > summary');
    const open = await summary.evaluate(el => el.parentElement && el.parentElement.open);
    if (!open) await summary.tap();
}

test('phone Crapjack menu changes a fresh bank with Easy and Hard', async ({ page }) => {
    await openCrapjack(page);
    await expect(page.locator('#bankrollText')).toHaveText(/^\$1,?000$/);
    await openMenu(page);
    const menu = page.locator('.mobile-menu-actions');
    const buttons = menu.locator('.suite-difficulty-btn');
    await expect(buttons).toHaveCount(3);
    const fit = await menu.evaluate(panel => {
        const buttons = [...panel.querySelectorAll('.suite-difficulty-btn')];
        return buttons.every(button => {
            const r = button.getBoundingClientRect();
            return r.width >= 44 && r.height >= 44
                && button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        });
    });
    expect(fit).toBe(true);

    await menu.locator('.suite-difficulty-btn[data-level="easy"]').tap();
    await expect(page.locator('#bankrollText')).toHaveText(/^\$1,?200$/);
    await openMenu(page);
    await menu.locator('.suite-difficulty-btn[data-level="hard"]').tap();
    await expect(page.locator('#bankrollText')).toHaveText(/^\$800$/);
});

test('a saved unused Normal bank follows stored Easy on load', async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdjack.html': true }));
        localStorage.setItem('turdsuite_difficulty_v1', 'easy');
        localStorage.setItem('turdjackBankroll', '1000');
        localStorage.setItem('turdjackStats', JSON.stringify({ hands: 0, wins: 0, losses: 0, pushes: 0 }));
    });
    await page.goto('/play/turdjack.html');
    await page.waitForFunction(() => Boolean(window.__turdjackDev));
    await expect(page.locator('#bankrollText')).toHaveText(/^\$1,?200$/);
});

test('a settled hand keeps its bank when difficulty changes, and Hard Reset Bank restores $800', async ({ page }) => {
    await openCrapjack(page);
    await page.evaluate(() => window.__turdjackDev.prepare('push-19'));
    await page.locator('[data-mobile-action="deal"]').tap();
    await page.locator('[data-mobile-action="stand"]').tap();
    await expect(page.locator('#pushesText')).toHaveText('1');
    await expect(page.locator('#bankrollText')).toHaveText(/^\$1,?000$/);
    const afterHand = await page.locator('#bankrollText').textContent();

    await openMenu(page);
    await page.locator('.mobile-menu-actions .suite-difficulty-btn[data-level="easy"]').tap();
    await expect(page.locator('#bankrollText')).toHaveText(afterHand);

    await openMenu(page);
    await page.locator('.mobile-menu-actions .suite-difficulty-btn[data-level="hard"]').tap();
    await openMenu(page);
    await page.locator('.mobile-menu-actions [data-reset-bank]').tap();
    await page.locator('#jackConfirmYes').tap();
    await expect(page.locator('#bankrollText')).toHaveText(/^\$800$/);
    await expect(page.locator('#handsText')).toHaveText('0');
});
