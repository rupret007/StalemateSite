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
