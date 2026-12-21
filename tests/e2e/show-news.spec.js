const { test, expect } = require('@playwright/test');

test('show updates lead to the band and booking without repurposing archived shows', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const entry = page.getByRole('link', { name: 'Show updates', exact: true });
    await entry.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#show-news$/);
    const news = page.getByRole('navigation', { name: 'Stalemate show updates' });
    await expect(news).toBeInViewport();
    await expect(news.locator('a')).toHaveCount(4);
    await expect(news.locator('a').nth(2)).toHaveAttribute('href', '#song-finder');
    await expect(news.locator('a').nth(3)).toHaveAttribute('href', '#contact');
    await expect(news.locator('a').nth(0)).toHaveAttribute('href', 'https://www.instagram.com/stalemate.punk/');
    await expect(news.locator('a').nth(1)).toHaveAttribute('href', 'https://www.facebook.com/stalemate.band/');
    for (const link of await news.locator('a').all()) {
        expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
    }
    await news.getByRole('link', { name: /Book Stalemate/ }).click();
    await expect(page).toHaveURL(/#contact$/);
    await expect(page.locator('#contact')).toBeInViewport();
});

test.describe('printed QR entry without JavaScript', () => {
    test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 568 } });
    test('show updates remain reachable without a widget', async ({ page }) => {
        await page.goto('/qr/');
        await page.getByRole('link', { name: /Show updates/ }).click();
        await expect(page).toHaveURL(/\/#show-news$/);
        await expect(page.locator('#show-news')).toBeInViewport();
        await expect(page.locator('#show-news a[href="#contact"]')).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    });
});

test('homepage location follows native navigation without changing playback or history', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const nav = page.locator('.site-nav');
    const marker = nav.locator('[aria-current="location"]');
    const height = (await page.locator('.site-header').boundingBox()).height;
    const music = nav.locator('a[href="#listen"]');
    await music.focus();
    await page.keyboard.press('Enter');
    await expect(marker).toHaveAttribute('href', '#listen');
    await expect(marker).toHaveCSS('text-decoration-line', 'underline');
    const length = await page.evaluate(() => history.length);
    await page.locator('#hang-out').evaluate(el => el.scrollIntoView());
    await expect(marker).toHaveAttribute('href', '#hang-out');
    await expect(page).toHaveURL(/#listen$/);
    expect(await page.evaluate(() => history.length)).toBe(length);
    expect((await page.locator('.site-header').boundingBox()).height).toBe(height);
    await page.locator('#games').evaluate(el => el.scrollIntoView());
    await expect(marker).toHaveCount(0);
    await nav.locator('a[href="#contact"]').click();
    await expect(marker).toHaveAttribute('href', '#contact');
    const updates = page.locator('[data-contact-dates]');
    await expect(updates).toHaveAttribute('href', '#show-news');
    expect((await updates.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await updates.click();
    await expect(page.locator('#show-news')).toBeInViewport();
    await page.goBack();
    await expect(marker).toHaveAttribute('href', '#contact');
    expect(await page.evaluate(() => [...document.querySelectorAll('audio, video')].every(el => el.paused))).toBe(true);
});

test('navigation follows a changed layout without measuring every section on every scroll', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page.locator('#song-finder').click();
    const target = page.locator('#contact');
    await target.evaluate(el => el.scrollIntoView());
    const current = page.locator('.site-nav [aria-current="location"]');
    await expect(current).toHaveAttribute('href', '#contact');
    const reads = await page.evaluate(async () => {
        await document.fonts.ready;
        const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
        await tick();
        await tick();
        const sections = [...document.querySelectorAll('main > section')];
        let count = 0;
        const original = Element.prototype.getBoundingClientRect;
        try {
            Element.prototype.getBoundingClientRect = function () {
                if (sections.includes(this)) count++;
                return original.call(this);
            };
            for (let i = 0; i < 20; i++) {
                window.scrollBy(0, 2);
                await tick();
            }
            await tick();
            return count / sections.length;
        } finally {
            Element.prototype.getBoundingClientRect = original;
        }
    });
    expect(reads).toBeLessThan(5);
    await page.setViewportSize({ width: 1366, height: 844 });
    // Header clearance can already match while the content above the anchor is still reflowing.
    const hangOut = page.locator('#hang-out');
    await expect.poll(() => hangOut.evaluate(async el => {
        const top = () => el.getBoundingClientRect().top + window.scrollY;
        const before = top();
        // Chromium can report the desktop width for two frames before the second reflow.
        // Require continuous stability before issuing the single scroll under test.
        const start = performance.now();
        for (let frame = 0; frame < 3 || performance.now() - start < 150; frame++) {
            await new Promise(resolve => requestAnimationFrame(resolve));
            if (window.innerWidth !== 1366 || top() !== before) return false;
        }
        const header = document.querySelector('.site-header');
        return before === top() && parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)
            === Math.ceil(header.getBoundingClientRect().height);
    })).toBe(true);
    await hangOut.evaluate(el => el.scrollIntoView());
    await expect(current).toHaveAttribute('href', '#hang-out');
    await expect.poll(() => hangOut.evaluate(el =>
        Math.abs(el.getBoundingClientRect().top - parseFloat(getComputedStyle(el).scrollMarginTop)
            - parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop))
    )).toBeLessThanOrEqual(1);
});

for (const [width, javaScriptEnabled] of [[320, false], [390, true], [1366, true]]) {
    test.describe('post-show music at ' + width, () => {
        test.use({ viewport: { width, height: 844 }, javaScriptEnabled, reducedMotion: 'reduce' });
        test('keyboard users can return to songs without starting playback', async ({ page }) => {
            await page.goto('/#show-news');
            const back = page.locator('#show-news').getByRole('link', { name: 'Browse songs', exact: true });
            await expect(back).toHaveAttribute('href', '#song-finder');
            await back.focus();
            await expect(back).toBeInViewport();
            expect((await back.boundingBox()).height).toBeGreaterThanOrEqual(44);
            await page.keyboard.press('Enter');
            await expect(page).toHaveURL(/#song-finder$/);
            const finder = page.locator('#song-finder');
            await expect(finder).toBeFocused();
            await expect(finder).toBeInViewport();
            const list = page.locator('.song-finder');
            await expect(list).toHaveJSProperty('open', javaScriptEnabled);
            if (javaScriptEnabled) {
                await expect(list.locator('nav a').first()).toBeVisible();
                await page.keyboard.press('Enter');
                await expect(list).toHaveJSProperty('open', false);
            }
            await page.keyboard.press('Enter');
            await expect(list).toHaveJSProperty('open', true);
            const songs = page.locator('.song-finder nav a');
            await expect(songs).toHaveCount(3);
            await expect(songs.first()).toBeVisible();
            expect(await page.locator('audio,video').evaluateAll(items => items.every(item => item.paused))).toBe(true);
            await expect(page.locator('dialog[open]')).toHaveCount(0);
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        });
    });
}
