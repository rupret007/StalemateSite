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
