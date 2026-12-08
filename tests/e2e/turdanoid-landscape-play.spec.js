const { test, expect } = require('@playwright/test');

test.use({
    viewport: { width: 667, height: 375 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce'
});

test('Turdanoid keeps landscape tools and the live court separate in both views', async ({ page, baseURL }) => {
    const origin = new URL(baseURL).origin;
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.addInitScript(() => localStorage.setItem('turdanoid_v3_coach_v1', '1'));
    await page.goto('/play/TurdAnoid.html');
    await page.locator('#btnStart').tap();
    await expect(page.locator('#titleScreen')).toHaveAttribute('aria-hidden', 'true');
    const launch = page.getByRole('button', { name: 'Launch ball', exact: true });
    await launch.tap();
    await expect.poll(() => page.evaluate(() => window.__turdanoid.balls.some(ball => !ball.stuck))).toBe(true);

    const court = page.locator('#game');
    const view = page.locator('.suite-game-view-button');
    const controls = page.locator('.topbtns-icons button, #suite-music-toggle, #suite-arcade-a11y-toggle, .suite-back-pill');
    const music = page.locator('script[src="stalemate/play-track.js"]');
    if (await music.count()) await expect(page.locator('#suite-music-toggle')).toBeVisible();

    async function expectClearCourt() {
        await expect(court).toBeInViewport({ ratio: 1 });
        const field = await court.boundingBox();
        const toolbar = await controls.filter({ visible: true }).all();
        expect(toolbar.length).toBeGreaterThanOrEqual(5);
        for (const control of toolbar) {
            await expect(control).toBeInViewport({ ratio: 1 });
            const target = await control.boundingBox();
            expect(target.width).toBeGreaterThanOrEqual(44);
            expect(target.height).toBeGreaterThanOrEqual(44);
            const overlapsCourt = target.y < field.y + field.height && target.y + target.height > field.y;
            expect(overlapsCourt, 'toolbar control overlaps the live court').toBe(false);
            await control.tap({ trial: true });
        }
    }

    await expectClearCourt();
    await view.tap();
    await expect(view).toHaveAttribute('aria-label', /^Exit/);
    await expect(court).toBeFocused();
    await expectClearCourt();
    await view.tap();
    await expect(view).toHaveAttribute('aria-label', /^(Enter full screen|Expand game)$/);
});
