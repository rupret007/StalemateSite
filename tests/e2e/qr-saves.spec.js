const { test, expect } = require('./fixtures');

test.use({ reducedMotion: 'reduce', showTime: null, viewport: { width: 390, height: 844 } });
const track = 'manic-video';
const key = 'stalemate.picks.v1.' + track;
const save = '[data-song-link="' + track + '"] .save-song';
const jump = '[data-qr-saved]';

test('a fan can save from a scan and find the same song on the homepage', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('stalemate.music', 'off'));
    await page.goto('/qr/?src=keychain&ignore=example');
    const button = page.locator(save);
    await expect(button).toHaveAccessibleName('Save Manic');
    await expect(page.locator(jump)).toBeHidden();
    await button.press('Enter');
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator(jump)).toHaveText('View saved songs (1)');
    expect(await page.evaluate(k => localStorage.getItem(k), key)).toBe('1');
    expect(await page.evaluate(() => Object.keys(localStorage).filter(k => k.includes('.picks.')))).toEqual([key]);
    expect(await page.evaluate(() => [...document.querySelectorAll('audio,video')].every(el => el.paused))).toBe(true);
    await page.reload();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    for (const target of [button, page.locator(jump)]) {
        const box = await target.boundingBox();
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
    }
    await page.locator(jump).click();
    await expect(page).toHaveURL(/\/#saved-songs$/);
    await expect(page.locator('#saved-songs')).toBeInViewport();
    await expect(page.locator('#saved-songs a[href="#' + track + '"]')).toBeVisible();
    expect(await page.evaluate(() => [...document.querySelectorAll('audio,video')].every(el => el.paused))).toBe(true);
});

test('QR undo restores keyboard focus and a remote clear retires the shortcut', async ({ page, context }) => {
    await page.goto('/qr/');
    const button = page.locator(save);
    await button.click();
    await button.click();
    await expect(page.locator(jump)).toBeHidden();
    await page.getByRole('button', { name: 'Undo removing Manic' }).press('Enter');
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    const other = await context.newPage();
    await other.goto('/');
    await page.locator(jump).focus();
    await other.evaluate(() => localStorage.clear());
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator(jump)).toBeHidden();
    await expect(button).toBeFocused();
});

for (const method of ['getItem', 'setItem']) {
    test('blocked ' + method + ' keeps QR saves temporary at 320px', async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 568 });
        await page.addInitScript(({ method, key }) => {
            const original = Storage.prototype[method];
            Storage.prototype[method] = function (name, ...args) {
                if (key === name) throw new DOMException('Denied', 'SecurityError');
                return original.call(this, name, ...args);
            };
        }, { method, key });
        await page.goto('/qr/');
        await page.locator(save).click();
        await expect(page.locator('[data-song-link="' + track + '"] .save-note')).toContainText('This page only');
        await expect(page.locator(jump)).toBeHidden();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
        expect(await page.evaluate(k => Object.hasOwn(localStorage, k), key)).toBe(false);
        await page.reload();
        await expect(page.locator(save)).toHaveAttribute('aria-pressed', 'false');
    });
}
