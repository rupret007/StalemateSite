const { test, expect } = require('@playwright/test');

test.use({ isMobile: true, hasTouch: true, reducedMotion: 'reduce' });

for (const [width, height] of [[320, 568], [393, 852], [667, 375]]) {
    test('Turdomania keeps Music and Aim clear in expanded play at ' + width + '×' + height, async ({ page, baseURL }) => {
        const origin = new URL(baseURL).origin;
        await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        await page.setViewportSize({ width, height });
        await page.goto('/play/turdomania.html?level=normal&seed=1937471283');
        const view = page.locator('.suite-game-view-button');
        const aim = page.getByText('Aim', { exact: true });
        const music = page.locator('#suite-music-toggle');
        await expect(music).toBeVisible();
        await view.tap();
        await expect(view).toHaveAttribute('aria-label', /^Exit/);
        await expect(page.locator('#board')).toBeInViewport({ ratio: 1 });

        const target = await music.boundingBox();
        const neighbours = page.locator('.tm-aim > summary, .hud .stat, .suite-game-view-button, .suite-back-pill, #suite-arcade-a11y-toggle');
        for (const control of await neighbours.filter({ visible: true }).all()) {
            const box = await control.boundingBox();
            const overlaps = target.x < box.x + box.width && target.x + target.width > box.x
                && target.y < box.y + box.height && target.y + target.height > box.y;
            expect(overlaps, 'music covers a game control').toBe(false);
        }

        await aim.tap();
        await expect(page.getByRole('button', { name: 'Aim right' })).toBeVisible();
        await aim.tap();
        const wasPressed = await music.getAttribute('aria-pressed');
        await music.tap();
        await expect(music).toHaveAttribute('aria-pressed', wasPressed === 'true' ? 'false' : 'true');
    });
}
