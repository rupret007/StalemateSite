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
    await expect(page.locator('[data-qr-play]')).toBeHidden();
    await expect(page.getByRole('link', { name: 'Play solo', exact: true })).toHaveAttribute('href', '../play/');
});
