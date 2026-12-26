const { test, expect } = require('./fixtures');

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });

async function start(page) {
    await page.goto('/play/turdrummy.html');
    await page.locator('#startRoundBtn').tap();
    await page.locator('#coachSkipBtn').tap();
    await expect(page.locator('#drawStockBtn')).toBeEnabled();
}

test('the phone shows the bot fan during play and all ten cards at settlement', async ({ page }) => {
    await start(page);
    const backs = page.locator('#opponentCards .back-card');
    await expect(backs).toHaveCount(10);
    await expect.soft(backs.first()).toBeInViewport({ ratio: 0.9, timeout: 1000 });
    await page.evaluate(() => window.TurdRummyDev.playMoment('knock'));
    const cards = page.locator('#opponentCards .card');
    await expect(cards).toHaveCount(10);
    for (const card of await cards.all()) await expect(card).toBeInViewport({ ratio: 0.95, timeout: 1000 });
});
