const { test, expect } = require('./fixtures');

const pagesProject = '/StalemateSite';
const games = [
    { name: 'Rummy', file: 'turdrummy.html', menu: '.mobile-settings' },
    { name: 'Spades', file: 'turdspades.html', menu: '#tsTableMenu' },
];

for (const [screen, viewport, hasTouch] of [
    ['portrait', { width: 320, height: 568 }, true],
    ['landscape', { width: 568, height: 320 }, true],
    ['desktop', { width: 1280, height: 800 }, false],
]) {
    test.describe('Solo card-game Arcade return on ' + screen, () => {
        test.use({ viewport, hasTouch, isMobile: hasTouch, reducedMotion: 'reduce' });

        for (const game of games) {
            test(game.name + ' keeps its branded solo-grid return', async ({ page, baseURL }) => {
                const origin = new URL(baseURL).origin;
                await page.route(url => url.origin === origin && url.pathname.startsWith(pagesProject + '/play/'), async route => {
                    const source = new URL(route.request().url());
                    source.pathname = source.pathname.slice(pagesProject.length);
                    await route.fulfill({ response: await route.fetch({ url: source.href, maxRedirects: 0 }) });
                });
                await page.goto(pagesProject + '/play/' + game.file);
                await page.getByRole('button', { name: 'Close Guide', exact: true }).click();

                const menu = page.locator(game.menu);
                const summary = menu.locator(':scope > summary');
                if (await summary.isVisible() && !(await menu.evaluate(element => element.open))) {
                    await summary.click();
                }

                const inlineExit = page.locator('#btnHub');
                const exit = screen === 'portrait' ? page.locator('.suite-back-pill') : inlineExit;
                if (screen === 'portrait') await expect(inlineExit).toBeHidden();
                await expect(exit).toHaveAttribute('href', './#hub-games');

                if (hasTouch) await exit.tap();
                else await exit.press('Enter');

                await expect(page).toHaveURL(origin + pagesProject + '/play/#hub-games');
                const solo = page.getByRole('region', { name: 'Single-player games' });
                await expect(solo).toBeFocused();
                await expect(solo.getByRole('link', { name: 'Turdanoid', exact: true })).toBeInViewport({ ratio: 1 });
                // The grid can focus before the last project-path asset finishes.
                await page.waitForLoadState('load');
                await page.unrouteAll({ behavior: 'wait' });
            });
        }
    });
}
