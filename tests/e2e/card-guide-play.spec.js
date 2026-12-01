const { test, expect } = require('./fixtures');

const guides = [
    { game: 'Crapjack', path: 'turdjack.html', dialog: '#welcomeGuide', card: '.welcome-card', button: '#quickGuideBtn', ready: '#playerCards .playing-card' },
    { game: 'Rummy', path: 'turdrummy.html', dialog: '#guideOverlay', card: '.overlay-card', button: '#startRoundBtn', ready: '#playerHand' },
    { game: 'Spades', path: 'turdspades.html', dialog: '#guide', card: '.guide-card', button: '#quickStart', ready: '#lockBid' }
];

for (const { game, path, dialog, card, button, ready } of guides) {
    test(`${game} starts when the guide finishes opening under the pointer`, async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.addInitScript(cardSelector => {
            const observer = new MutationObserver(() => {
                const animation = document.querySelector(cardSelector)?.getAnimations()
                    .find(item => item instanceof CSSAnimation);
                if (!animation) return;
                animation.pause();
                animation.currentTime = 15;
                observer.disconnect();
            });
            observer.observe(document, { attributes: true, attributeFilter: ['style', 'class'], subtree: true });
        }, `${dialog} ${card}`);
        await page.goto(`/play/${path}`);
        const guide = page.locator(dialog);
        const start = guide.locator(button);
        await expect(start).toBeVisible();
        const point = await start.evaluate(element => {
            const box = element.getBoundingClientRect();
            const x = box.x + box.width / 2;
            const y = box.y + box.height / 2;
            return { x, y, onButton: element.contains(document.elementFromPoint(x, y)) };
        });
        expect(point.onButton).toBe(true);

        await page.mouse.move(point.x, point.y);
        await guide.locator(card).evaluate(element => {
            for (const animation of element.getAnimations()) animation.finish();
        });
        await page.mouse.click(point.x, point.y);
        await expect(guide).toBeHidden();
        await expect(page.locator(ready).first()).toBeVisible();
    });
}
