const { test, expect } = require('./fixtures');

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

test('list links reopen even on the same fragment and Escape restores the summary', async ({ page }) => {
    await page.goto('/');
    const summary = page.locator('#song-finder');
    const list = page.locator('.song-finder');
    for (const from of ['#show-news', '.music-paths']) {
        await page.locator(from + ' a[href="#song-finder"]').press('Enter');
        await expect(summary).toBeFocused();
        await expect(list).toHaveJSProperty('open', true);
        const first = list.locator('.save-song').first();
        await first.focus();
        await first.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
        await expect(list).toHaveJSProperty('open', true);
        await first.press('Escape');
        await expect(list).toHaveJSProperty('open', false);
        await expect(summary).toBeFocused();
    }
});

test('a bookmark opens the list, history restores it, unrelated hashes leave it alone', async ({ page }) => {
    await page.goto('/#song-finder');
    const list = page.locator('.song-finder');
    await expect(list).toHaveJSProperty('open', true);
    await page.locator('#song-finder').press('Enter');
    await page.locator('.music-paths a[href="#show-news"]').press('Enter');
    await expect(page.locator('#show-news')).toBeFocused();
    await expect(list).toHaveJSProperty('open', false);
    await page.goBack();
    await expect(list).toHaveJSProperty('open', true);
    await page.goForward();
    await expect(page).toHaveURL(/#show-news$/);
    await expect(page.locator('#song-finder')).not.toBeFocused();
    await expect(page.locator('#show-news')).toBeFocused();
});

test('every shortcut indicates the current location then a page-only return cue', async ({ page }) => {
    await page.goto('/#song-finder');
    const links = page.locator('.finder-track a');
    const current = page.locator('.finder-track [aria-current="location"]');
    const recent = page.locator('.finder-track [data-last-song]');
    await expect(links.first()).toBeVisible();
    const before = await page.evaluate(() => Object.entries(localStorage));
    for (const link of await links.all()) {
        await link.press('Enter');
        await expect(current).toHaveCount(1);
        await expect(link).toHaveAttribute('aria-current', 'location');
        await expect(recent).toHaveCount(0);
        await page.locator('.music-paths a[href="#song-finder"]').press('Enter');
        await expect(current).toHaveCount(0);
        await expect(recent).toHaveCount(1);
        await expect(link).toHaveAttribute('data-last-song', '');
        await expect(link).toHaveAccessibleDescription('Last visited song');
    }
    expect(await page.evaluate(() => Object.entries(localStorage))).toEqual(before);
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    expect(await page.evaluate(() => [...document.querySelectorAll('audio,video')].every(m => m.paused))).toBe(true);
    await page.reload();
    await expect(links.first()).toBeVisible();
    await expect(recent).toHaveCount(0);
});

test('manual game and song links dismiss by keyboard without leaving the page', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'share', { value: undefined });
        Object.defineProperty(navigator, 'clipboard', { value: undefined });
    });
    for (const [path, selector] of [['/', '.daily-share'], ['/qr/', '[data-song-link]']]) {
        await page.goto(path);
        const slot = page.locator(selector).first();
        const button = slot.getByRole('button', { name: /^Copy/ }).first();
        await button.press('Enter');
        const field = slot.locator('input');
        await expect(field).toBeFocused();
        await field.press('Escape');
        await expect(field).toBeHidden();
        await expect(field).toHaveValue('');
        await expect(button).toBeFocused();
    }
});

test('leaving a fragment retires a pending manual link and does not steal focus', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'share', { value: undefined });
        Object.defineProperty(navigator, 'clipboard', { value: {
            writeText: () => new Promise((_, reject) => { window.denyCopy = () => reject(new Error('Denied')); })
        } });
    });
    await page.goto('/');
    const slot = page.locator('.daily-share');
    const button = slot.getByRole('button');
    await button.press('Enter');
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await page.locator('.music-paths a[href="#show-news"]').press('Enter');
    await expect(button).not.toHaveAttribute('aria-disabled', 'true');
    await page.evaluate(() => window.denyCopy());
    await expect(slot.locator('input')).toBeHidden();
    await expect(slot.locator('[aria-live]')).toBeEmpty();
    await expect(page.locator('#show-news')).toBeFocused();
});

test('a direct song address has one current shortcut, arbitrary fragments have none', async ({ page }) => {
    const id = 'andrea';
    await page.goto('/#' + id);
    const links = page.locator('.finder-track a[aria-current]');
    await expect(links).toHaveCount(1);
    await expect(links).toHaveAttribute('href', '#' + id);
    await page.evaluate(() => { location.hash = 'unknown-song-test'; });
    await expect(links).toHaveCount(0);
    await expect(page.locator('.song-finder')).not.toContainText('unknown-song-test');
    await expect(page.locator('.song-finder')).toHaveJSProperty('open', false);
});
