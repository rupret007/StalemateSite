const { test, expect } = require('../helpers/media-diagnostics');
const { rummyWithoutStorage, qrDownloadRetry } = require('../helpers/recovery-flows');
test.use({ trace: 'retain-on-failure' });

test.beforeEach(async ({ context }) => {
    await context.route('**/*goatcounter.com/**', route => route.abort());
});

test('Rummy plays, changes difficulty and skips coaching when storage access is denied', async ({ page, hasTouch }) => {
    await rummyWithoutStorage(page, '/StalemateSite/play/turdrummy.html', hasTouch);
});

test('QR Retry reloads a failed song and restores native playback from the same button', async ({ page, hasTouch }) => {
    await qrDownloadRetry(page, '/StalemateSite/qr/', hasTouch);
});


test('QR keeps native song controls if its enhancement script is unavailable', async ({ page }) => {
    await page.route('**/qr/script.js*', route => route.abort());
    await page.goto('/StalemateSite/qr/');
    const nativePlayer = page.locator('[data-qr-audio]');
    await expect(nativePlayer).toBeVisible();
    await expect(nativePlayer).toHaveJSProperty('controls', true);
    await expect(nativePlayer).toHaveAttribute('src', '../play/stalemate/manic.m4a');
    await expect(page.locator('[data-qr-play]')).toBeHidden();
    await expect(page.getByRole('link', { name: 'Play solo', exact: true })).toHaveAttribute('href', '../play/#hub-games');
});

test('a muted QR visit defers the song download until Play is tapped', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('stalemate.music', 'off'));
    const audioRequests = [];
    page.on('request', request => {
        if (new URL(request.url()).pathname.endsWith('/play/stalemate/manic.m4a')) audioRequests.push(request);
    });

    await page.goto('/qr/', { waitUntil: 'networkidle' });
    await expect(page.locator('[data-music-toggle]').first()).toHaveAttribute('aria-pressed', 'false');
    expect(audioRequests).toHaveLength(0);

    await page.locator('[data-music-toggle]').first().click();
    await expect(page.locator('[data-qr-audio]')).not.toHaveAttribute('src');
    expect(audioRequests).toHaveLength(0);
    await page.getByRole('button', { name: 'Play Manic' }).click();
    await expect.poll(() => audioRequests.length).toBeGreaterThan(0);
});

test('QR keeps a native song player with JavaScript disabled', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
    try {
        const page = await context.newPage();
        await page.goto('/StalemateSite/qr/');
        const nativePlayer = page.locator('noscript audio');
        await expect(nativePlayer).toBeVisible();
        await expect(nativePlayer).toHaveJSProperty('controls', true);
        await expect(nativePlayer).toHaveAttribute('src', '../play/stalemate/manic.m4a');
        await expect(page.locator('[data-qr-audio]')).toBeHidden();
    } finally {
        await context.close();
    }
});

test('QR keyboard jumps focus the main content and Listen destinations', async ({ page }) => {
    await page.goto('/StalemateSite/qr/');
    const skip = page.getByRole('link', { name: 'Skip to main content' });
    await skip.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('main')).toBeFocused();
    await expect(page).toHaveURL(/#main-content$/);

    const listen = page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Listen', exact: true });
    await listen.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#manic')).toBeFocused();
    await expect(page).toHaveURL(/#manic$/);
});

test('a failed lyric video offers a focused retry and the audio alternative', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    const media = page.locator('#manic-video');
    const video = media.locator('video');
    let fail = true;
    await page.route(url => url.pathname.endsWith('/assets/manic.mp4'), route => {
        return fail ? route.fulfill({ status: 503, body: 'Temporary media failure' }) : route.continue();
    });
    await page.goto('/#manic-video');
    const retry = media.getByRole('button', { name: 'Retry video', exact: true });
    await expect(retry).toBeHidden();
    await video.evaluate(element => { element.play().catch(() => {}); });
    const status = media.locator('[data-lyric-video-status]');
    await expect(status).toHaveAttribute('role', 'status');
    await expect(status).toHaveText('The lyric video could not load. Try again or tap Play Manic for audio.');
    await expect(media.getByRole('button', { name: 'Play Manic audio' })).toBeVisible();
    fail = false;
    await retry.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(0);
    await expect(retry).toBeHidden();
    await expect(video).toBeFocused();
});

test('a stalled lyric video can retry and late failures cannot replace playback', async ({ page }) => {
    await page.clock.install();
    await page.goto('/#manic-video');
    const video = page.locator('#manic-video video');
    await video.evaluate(el => {
        el.load = () => {};
        el.play = () => new Promise((_, reject) => { window.rejectFirst ??= reject; });
        el.dispatchEvent(new Event('error'));
    });
    const retry = page.locator('[data-lyric-video-retry]');
    await retry.click();
    await expect(retry).toHaveAttribute('aria-disabled', 'true');
    await page.clock.fastForward(10001);
    await expect(retry).toBeEnabled();
    await retry.click();
    await video.evaluate(el => {
        el.dispatchEvent(new Event('playing'));
        window.rejectFirst(new Error('late rejection'));
    });
    await expect(retry).toBeHidden();
    await expect(page.locator('[data-lyric-video-status]')).toBeHidden();
});
