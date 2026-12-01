const { test, expect } = require('./fixtures');

test('Crapjack Quick Start stays under the pointer as the guide opens', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.addInitScript(() => {
        const observer = new MutationObserver(() => {
            const card = document.querySelector('#welcomeGuide .welcome-card');
            const animation = card?.getAnimations().find(item => item instanceof CSSAnimation);
            if (!animation) return;
            animation.pause();
            animation.currentTime = 15;
            observer.disconnect();
        });
        observer.observe(document, { attributes: true, attributeFilter: ['style'], subtree: true });
    });
    await page.goto('/play/turdjack.html');
    const guide = page.getByRole('dialog', { name: 'Start Crapjack 21' });
    const quickStart = guide.getByRole('button', { name: 'Quick Start' });
    await expect(quickStart).toBeVisible();
    const point = await quickStart.evaluate(button => {
        const box = button.getBoundingClientRect();
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        return { x, y, onButton: button.contains(document.elementFromPoint(x, y)) };
    });
    expect(point.onButton).toBe(true);

    await page.mouse.move(point.x, point.y);
    await guide.locator('.welcome-card').evaluate(card => {
        for (const animation of card.getAnimations()) animation.finish();
    });
    await page.mouse.click(point.x, point.y);
    await expect(guide).toBeHidden();
    await expect(page.locator('#playerCards .playing-card').first()).toBeVisible();
});
