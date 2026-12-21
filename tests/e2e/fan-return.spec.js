const { test, expect } = require('./fixtures');

test.use({ showTime: null, reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });

test('missing show links lead to current updates without sending the old address', async ({ page }) => {
    const home = '/';
    await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
        get() { throw new DOMException('Blocked', 'SecurityError'); }
    }));
    const response = await page.goto('/old/venue/moved?invite=private-test#expired');
    expect(response.status()).toBe(404);
    const updates = page.getByRole('link', { name: 'Show updates', exact: true });
    await expect(updates).toHaveJSProperty('href', new URL(home + '#show-news', page.url()).href);
    expect((await updates.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await updates.press('Enter');
    await expect(page).toHaveURL(home + '#show-news');
    await expect(page.locator('#show-news')).toBeInViewport();
    expect(await page.evaluate(() => document.referrer)).toBe('');
});

test('empty bookmark and last removal lead to a usable song list without playback', async ({ page }) => {
    await page.goto('/#saved-songs');
    const shelf = page.locator('#saved-songs');
    const browse = shelf.locator('a[href="#song-finder"]');
    await expect(browse).toBeVisible();
    expect((await browse.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await browse.press('Enter');
    await expect(page.locator('#song-finder')).toBeFocused();
    await expect(page.locator('.song-finder')).toHaveJSProperty('open', true);
    await page.keyboard.press('Tab');
    await expect(page.locator('.finder-track a').first()).toBeFocused();
    await page.locator('.finder-track .save-song').first().press('Enter');
    await expect(browse).toHaveCount(0);
    await shelf.locator('li:visible button').press('Enter');
    await expect(shelf).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(shelf.locator('.undo-song')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(browse).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.song-finder')).toHaveJSProperty('open', true);
    expect(await page.locator('audio,video').evaluateAll(media => media.every(m => m.paused))).toBe(true);
});

test('save order is stable after reload, removal and undo', async ({ page }) => {
    await page.goto('/');
    await page.locator('#song-finder').press('Enter');
    const buttons = page.locator('.finder-track .save-song');
    for (const i of [2, 0, 1]) await buttons.nth(i).press('Enter');
    const rows = page.locator('#saved-songs li:visible');
    const order = () => rows.locator('a').evaluateAll(a => a.map(link => link.hash));
    const saved = await order();
    expect(new Set(saved).size).toBe(3);
    await page.reload();
    await expect(rows).toHaveCount(3);
    expect(await order()).toEqual(saved);
    await rows.first().locator('button').press('Enter');
    await page.locator('#saved-songs .undo-song').press('Enter');
    expect(await order()).toEqual(saved);
    await expect(rows.first().locator('a')).toBeFocused();
});

test('interrupted cross-tab read keeps Undo until a confirmed restore', async ({ page }) => {
    await page.goto('/');
    await page.locator('#song-finder').press('Enter');
    await page.locator('.finder-track .save-song').first().press('Enter');
    const key = await page.evaluate(() => Object.keys(localStorage).find(k => k.includes('.picks.v1.')));
    await page.locator('#saved-songs li:visible button').press('Enter');
    const undo = page.locator('#saved-songs .undo-song');
    await undo.focus();
    await page.evaluate(key => {
        const read = Storage.prototype.getItem;
        Storage.prototype.getItem = () => { throw new Error('interrupted'); };
        try { window.dispatchEvent(new StorageEvent('storage', { key })); }
        finally { Storage.prototype.getItem = read; }
    }, key);
    await expect(undo).toBeFocused();
    await expect(page.locator('[data-save-hint]')).toContainText('Storage unavailable');
    await page.evaluate(key => {
        localStorage.setItem(key, '1');
        window.dispatchEvent(new StorageEvent('storage', { key, newValue: '1' }));
    }, key);
    await expect(undo).toBeHidden();
    await expect(page.locator('#saved-songs')).toBeFocused();
    await expect(page.locator('#saved-songs li:visible')).toHaveCount(1);
});

test('daily song holds focus through Chicago midnight then updates on blur', async ({ page }) => {
    const pick = page.locator('[data-daily-pick]');
    for (const [date, offset] of [['2027-03-14','-05:00'], ['2027-11-07','-06:00']]) {
        const time = Date.parse(date + 'T23:59:59' + offset);
        await page.clock.setFixedTime(new Date(time));
        await page.goto('/');
        await pick.focus();
        const previous = await pick.getAttribute('href');
        await page.clock.setFixedTime(new Date(time + 2000));
        await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
        await expect(pick).toHaveAttribute('href', previous);
        await pick.blur();
        await expect(pick).not.toHaveAttribute('href', previous);
    }
});

test('daily song changes in a continuously open tab at Central midnight', async ({ page }) => {
    await page.clock.install({ time: new Date('2027-06-04T23:58:00-05:00') });
    await page.clock.pauseAt(new Date('2027-06-04T23:59:58-05:00'));
    await page.goto('/');
    const pick = page.locator('[data-daily-pick]');
    await expect(pick).toBeVisible();
    const previous = await pick.getAttribute('href');
    await page.clock.fastForward(2500);
    await expect(pick).not.toHaveAttribute('href', previous);
    await expect(page.locator('[data-daily-pick]')).toHaveCount(1);
});

test('a second tab saving a song preserves keyboard navigation in the empty shelf', async ({ page, context }) => {
    await page.goto('/#saved-songs');
    const shelf = page.locator('#saved-songs');
    const browse = shelf.locator('a[href="#song-finder"]');
    await expect(browse).toBeVisible();
    const other = await context.newPage();
    await other.goto('/');
    await other.locator('#song-finder').press('Enter');
    await page.bringToFront();
    await browse.focus();
    await other.locator('.finder-track .save-song').first().evaluate(button => button.click());
    await expect(shelf.locator('li:visible')).toHaveCount(1);
    await expect(browse).toHaveCount(0);
    await expect(shelf).toBeFocused();
    await other.close();
});
