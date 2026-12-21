const { test, expect } = require('../helpers/media-diagnostics');

for (const width of [390, 1366]) {
    test('initial lyric video buffering recovers without restarting playback at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.clock.install();
        await page.goto('/#manic-video');
        const video = page.locator('#manic-video video');
        const retry = page.locator('[data-lyric-video-retry]');
        const status = page.locator('[data-lyric-video-status]');
        await video.evaluate(el => {
            // WebKit can preload a complete local MP4 even with preload=none.
            Object.defineProperty(el, 'paused', { get: () => false });
            Object.defineProperty(el, 'readyState', { get: () => window.simulatedState });
            window.simulatedState = HTMLMediaElement.HAVE_ENOUGH_DATA;
            el.play = el.load = () => { window.restarted = true; };
        });
        await video.dispatchEvent('waiting');
        await page.clock.fastForward(11000);
        await expect(retry).toBeHidden();
        await video.evaluate(() => { window.simulatedState = HTMLMediaElement.HAVE_CURRENT_DATA; });
        for (const event of ['playing', 'pause', 'ended', 'emptied']) {
            await video.dispatchEvent('waiting');
            await page.clock.fastForward(2000);
            await video.dispatchEvent(event);
            await page.clock.fastForward(11000);
            await expect(retry).toBeHidden();
        }
        await video.dispatchEvent('waiting');
        await page.clock.fastForward(6000);
        await video.dispatchEvent('waiting');
        await page.clock.fastForward(4100);
        await expect(status).toContainText('buffering');
        await expect(retry).toBeVisible();
        expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
        await retry.focus();
        await video.dispatchEvent('playing');
        await expect(retry).toBeHidden();
        await expect(video).toBeFocused();
        await expect(status).toBeHidden();
        expect(await page.evaluate(() => window.restarted)).toBeFalsy();
        await video.dispatchEvent('waiting');
        await page.clock.fastForward(10001);
        await retry.click();
        expect(await page.evaluate(() => window.restarted)).toBe(true);
        await video.dispatchEvent('emptied');
        await expect(retry).toHaveAttribute('aria-disabled', 'true');
        await video.dispatchEvent('playing');
        await expect(retry).toBeHidden();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
}
