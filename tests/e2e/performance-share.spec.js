const { test, expect } = require('@playwright/test');

test('QR sharing uses only public song links and does not start a player', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => {
        window.outgoing = [];
        Object.defineProperty(navigator, 'share', { value: async data => {
            window.outgoing.push(data);
            throw new DOMException('Dismissed', 'AbortError');
        } });
    });
    await page.goto('/qr/?source=fictional#private');
    const ids = ['manic-video'];
    for (const id of ids) {
        const slot = page.locator('[data-song-link="' + id + '"]');
        const button = slot.getByRole('button', { name: /^Share / });
        await button.click();
        expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
        await expect(button).not.toHaveAttribute('aria-disabled', 'true');
        await expect(slot.locator('input')).toBeHidden();
        await expect(slot.locator('[aria-live]')).toHaveText(['', '']);
    }
    expect(await page.evaluate(() => window.outgoing.map(data => data.url)))
        .toEqual(ids.map(id => 'https://stalemate.band/#' + id));
    await expect(page.locator('iframe[src*="youtube"], dialog[open]')).toHaveCount(0);
});

test('QR clipboard denial exposes a selected public address at 320px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'share', { value: undefined });
        Object.defineProperty(navigator, 'clipboard', { value: {
            writeText: async () => { throw new Error('Denied'); }
        } });
    });
    await page.goto('/qr/?ignore=1');
    const slot = page.locator('[data-song-link="manic-video"]');
    await slot.getByRole('button', { name: /^Copy link to / }).press('Enter');
    const field = slot.getByRole('textbox');
    await expect(field).toBeFocused();
    expect(await field.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)))
        .toBe('https://stalemate.band/#manic-video');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('finishing Manic offers Andrea without moving focus or autoplaying it', async ({ page }) => {
    await page.goto('/qr/');
    const more = page.locator('[data-qr-more]');
    await expect(more).toHaveAttribute('href', '../#listen');
    const play = page.locator('[data-qr-play]');
    await play.focus();
    await page.locator('[data-qr-audio]').dispatchEvent('ended');
    await expect(more).toHaveAttribute('href', '../#andrea');
    await expect(play).toBeFocused();
    await more.click();
    await expect(page.locator('#andrea')).toBeInViewport();
    await expect(page.locator('#andrea-sing-along')).toBeHidden();
});
