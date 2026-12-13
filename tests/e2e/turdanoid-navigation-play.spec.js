const { test, expect } = require('./fixtures');

const pagesProject = '/StalemateSite';

for (const [screen, viewport, hasTouch] of [
    ['portrait', { width: 320, height: 568 }, true],
    ['landscape', { width: 568, height: 320 }, true],
    ['desktop', { width: 1280, height: 800 }, false],
]) {
    test.describe('Turdanoid Arcade return on ' + screen, () => {
        test.use({ viewport, hasTouch, isMobile: hasTouch, reducedMotion: 'reduce' });

        test('returns to the branded solo grid from the title screen', async ({ page, baseURL }) => {
            const origin = new URL(baseURL).origin;
            await page.route(url => url.origin === origin && url.pathname.startsWith(pagesProject + '/play/'), async route => {
                const source = new URL(route.request().url());
                source.pathname = source.pathname.slice(pagesProject.length);
                await route.fulfill({ response: await route.fetch({ url: source.href, maxRedirects: 0 }) });
            });
            await page.goto(pagesProject + '/play/TurdAnoid.html');

            const title = page.locator('#titleScreen');
            const howTo = title.getByRole('button', { name: 'How To Play', exact: true });
            await expect(howTo).toBeEnabled();
            if (!hasTouch) {
                await howTo.click();
                const back = page.getByRole('button', { name: 'BACK', exact: true });
                await expect(back).toBeFocused();
                await back.press('Enter');
                await expect(howTo).toBeFocused();
            }
            const inlineExit = title.getByRole('link', { name: 'Back to Arcade', exact: true });
            const exit = screen === 'portrait' ? page.locator('.suite-back-pill') : inlineExit;
            if (screen === 'portrait') await expect(inlineExit).toBeHidden();
            await expect(exit).toHaveAttribute('href', './#hub-games');
            await expect(exit).toBeInViewport({ ratio: 1 });

            if (hasTouch) await exit.tap();
            else {
                await exit.focus();
                await page.keyboard.press('Enter');
            }

            await expect(page).toHaveURL(origin + pagesProject + '/play/#hub-games');
            const solo = page.getByRole('region', { name: 'Single-player games' });
            await expect(solo).toBeFocused();
            await expect(solo.getByRole('link', { name: 'Turdanoid', exact: true })).toBeInViewport({ ratio: 1 });
            // The grid can focus before the last project-path asset finishes.
            await page.waitForLoadState('load');
            await page.unrouteAll({ behavior: 'wait' });
        });
    });
}
