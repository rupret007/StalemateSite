const { test, expect } = require('./fixtures');

test.use({ viewport: { width: 390, height: 844 } });

test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
        window.copyAttempts = [];
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
            writeText: () => new Promise(resolve => window.copyAttempts.push(resolve))
        } });
    });
    await page.goto('/');
});

test('a stalled band link can be copied manually and retried without stale feedback', async ({ page }) => {
    const share = page.locator('[data-share-band]');
    const copy = page.locator('[data-copy-band]');
    const status = page.locator('[data-share-status]');
    await share.click();
    await copy.press('Enter');
    await expect(copy).toBeDisabled();
    await expect(status).toHaveText('Copying link…');
    await expect(page.locator('#band-share-url')).toBeFocused({ timeout: 8000 });
    await expect(share).toBeEnabled();
    await expect(copy).toBeEnabled();
    await copy.press('Enter');
    await page.evaluate(() => window.copyAttempts[0]());
    await expect(status).toHaveText('Copying link…');
    await expect(copy).toBeDisabled();
    await page.evaluate(() => window.copyAttempts[1]());
    await expect(status).toHaveText('Band website copied.');
    await expect(copy).toBeEnabled();
});

test('a pending booking copy recovers without moving focus or restoring stale feedback', async ({ page }) => {
    await page.fill('#contact-name', 'Example');
    await page.fill('#contact-email', 'visitor@example.com');
    await page.fill('#contact-message', 'Booking inquiry');
    const copy = page.locator('[data-contact-copy]');
    const status = page.locator('[data-contact-status]');
    await copy.press('Enter');
    await expect(copy).toBeDisabled();
    await copy.evaluate(el => el.click());
    expect(await page.evaluate(() => window.copyAttempts.length)).toBe(1);
    const other = page.locator('.brand').first();
    await other.focus();
    await expect(copy).toBeEnabled({ timeout: 8000 });
    await expect(other).toBeFocused();
    await expect(status).toContainText('Select the');
    await expect(page.locator('#contact-copy-text')).toHaveValue(/Booking inquiry/);
    await page.evaluate(() => window.copyAttempts[0]());
    await expect(status).toContainText('Select the');
    await copy.press('Enter');
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await page.evaluate(() => window.copyAttempts[1]());
    await expect(copy).toBeEnabled();
    await expect(status).toBeEmpty();
});
