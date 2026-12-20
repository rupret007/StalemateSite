const { test, expect } = require('./fixtures');

const tracks = ['manic-video', 'andrea', 'only-been-18'];
test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

test('save every shortcut without playback and return by keyboard', async ({ page }) => {
    await page.goto('/');
    const jump = page.locator('[data-saved-jump]');
    await expect(jump).toBeHidden();
    await page.locator('#song-finder').press('Enter');
    const buttons = page.locator('.finder-track .save-song');
    await expect(buttons).toHaveCount(tracks.length);
    for (const button of await buttons.all()) {
        expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
        await button.press('Enter');
        await expect(button).toHaveAttribute('aria-pressed', 'true');
    }
    await expect(jump).toHaveText('★ Saved songs (' + tracks.length + ')');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    expect(await page.locator('audio,video').evaluateAll(items => items.every(item => item.paused))).toBe(true);
    expect(page.context().pages()).toHaveLength(1);
    await page.reload();
    await jump.press('Enter');
    const shelf = page.locator('#saved-songs');
    await expect(shelf).toBeFocused();
    await expect(shelf).toBeInViewport();
    expect(await shelf.locator('li:visible a').evaluateAll(links => links.map(link => link.hash).sort()))
        .toEqual(tracks.map(id => '#' + id).sort());
});

test('song list and card agree when storage is blocked, including undo', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
        configurable: true, get() { throw new Error('blocked'); }
    }));
    await page.goto('/');
    await page.locator('#song-finder').press('Enter');
    const row = page.locator('.finder-track:has(a[href="#andrea"])');
    const save = row.locator('.save-song');
    const mirror = page.locator('[data-song-link="andrea"] .save-song');
    const jump = page.locator('[data-saved-jump]');
    await save.click();
    await expect(row.locator('.save-note')).toContainText('Storage unavailable');
    await expect(mirror).toHaveAttribute('aria-pressed', 'true');
    await save.click();
    await expect(jump).toBeHidden();
    await expect(mirror).toHaveAttribute('aria-pressed', 'false');
    await row.locator('.undo-song').click();
    await expect(jump).toBeVisible();
    await expect(save).toBeFocused();
    await expect(mirror).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await expect(jump).toBeHidden();
});

for (const width of [390, 1366]) {
    test('a partial read on return preserves a complete library at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.goto('/');
        await page.locator('#song-finder').press('Enter');
        const buttons = page.locator('.finder-track .save-song');
        for (const button of await buttons.all()) await button.press('Enter');
        const rows = page.locator('#saved-songs li:visible');
        await expect(rows).toHaveCount(tracks.length);
        const first = rows.first().locator('a');
        await first.focus();
        await page.evaluate(() => {
            const get = Storage.prototype.getItem;
            let reads = 0;
            Storage.prototype.getItem = function (key) {
                if (key.includes('.picks.v1.')) {
                    if (++reads === 1) return null;
                    throw new DOMException('Unavailable', 'SecurityError');
                }
                return get.call(this, key);
            };
            try { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); }
            finally { Storage.prototype.getItem = get; }
        });
        const hint = page.locator('[data-save-hint]');
        await expect(hint).toContainText('Storage unavailable');
        await expect(rows).toHaveCount(tracks.length);
        await expect(first).toBeFocused();
        await page.evaluate(() => {
            const keys = Object.keys(localStorage).filter(k => k.includes('.picks.v1.'));
            localStorage.removeItem(keys[0]);
            window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
        });
        await expect(rows).toHaveCount(tracks.length - 1);
        await expect(hint).not.toContainText('Storage unavailable');
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });
}

test('a failed write stays page-only after returning', async ({ page }) => {
    await page.goto('/');
    await page.locator('#song-finder').press('Enter');
    await page.evaluate(() => {
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
            if (!key.includes('.picks.v1.')) return set.call(this, key, value);
            Storage.prototype.setItem = set;
            throw new DOMException('Full', 'QuotaExceededError');
        };
    });
    const button = page.locator('.finder-track .save-song').first();
    await button.press('Enter');
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-save-hint]')).toContainText('Storage unavailable');
    expect(await page.evaluate(() => Object.keys(localStorage).filter(k => k.includes('.picks.v1.')))).toEqual([]);
});
