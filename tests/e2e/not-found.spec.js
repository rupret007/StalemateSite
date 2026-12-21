const { createHash } = require('node:crypto');
const { join } = require('node:path');
const { test, expect } = require('./fixtures');

async function openVersionedNotFound(page, missingPath, stylesheetPath) {
    const [stylesheetResponse, response] = await Promise.all([
        page.waitForResponse(response => response.request().resourceType() === 'stylesheet'
            && new URL(response.url()).pathname.endsWith('/styles.css')),
        page.goto(missingPath)
    ]);
    expect(response.status()).toBe(404);

    const stylesheet = page.locator('link[rel="stylesheet"][href^="styles.css?"]');
    await expect(stylesheet).toHaveCount(1);
    const requested = new URL(await stylesheet.evaluate(link => link.href));
    expect(requested.origin).toBe(new URL(page.url()).origin);
    expect(requested.pathname).toBe(stylesheetPath);
    expect(stylesheetResponse.url()).toBe(requested.href);
    expect(stylesheetResponse.status()).toBe(200);
    const hash = createHash('sha256').update(await stylesheetResponse.body()).digest('hex');
    expect(requested.searchParams.get('v')).toBe(hash.slice(0, 16));
}

test('unknown paths render the 404 page with a way home', async ({ page }) => {
    await openVersionedNotFound(page, '/this-square-is-empty', '/styles.css');
    await expect(page).toHaveTitle(/Page not found/);
    await expect(page.locator('h1')).toContainText('Wrong song.');
    const logo = page.locator('img#logo');
    await expect(logo).toHaveJSProperty('currentSrc', new URL('/assets/mark.svg', page.url()).href);
    await expect(page.locator('link[rel="icon"]')).toHaveJSProperty('href', new URL('/assets/favicon.svg', page.url()).href);
    await expect.poll(() => logo.evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
    await expect(page.locator('#about-link')).toHaveAttribute('href', './#about');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/this-square-is-empty#main-content$/);
    await expect(page.getByRole('main')).toBeFocused();
});

test('404 under the GitHub Pages prefix still loads styles from the project root', async ({ page }) => {
    await openVersionedNotFound(page, '/StalemateSite/missing/nested', '/StalemateSite/styles.css');
    await expect(page.locator('h1')).toContainText('Wrong song.');
    const baseHref = await page.locator('base').getAttribute('href');
    expect(baseHref).toBe('/StalemateSite/');
    const logo = page.locator('img#logo');
    await expect(logo).toHaveJSProperty('currentSrc', new URL('/StalemateSite/assets/mark.svg', page.url()).href);
    await expect(page.locator('link[rel="icon"]')).toHaveJSProperty('href', new URL('/StalemateSite/assets/favicon.svg', page.url()).href);
    await expect.poll(() => logo.evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
    const navigation = page.getByRole('navigation', { name: 'Primary navigation' });
    await expect(navigation.getByRole('link', { name: 'Contact' })).toHaveAttribute('href', './#contact');
    await navigation.getByRole('link', { name: 'About' }).click();
    await expect(page).toHaveURL(/\/StalemateSite\/#about$/);
});

test.describe('404 without JavaScript', () => {
    test.use({ javaScriptEnabled: false });
    for (const prefix of ['', '/StalemateSite']) {
        test(`recovers from a nested missing page at ${prefix || '/'}`, async ({ page }) => {
            const home = 'https://stalemate.band/';
            const stylesheet = home + 'styles.css';
            const logoUrl = home + 'assets/mark.svg';
            const faviconUrl = home + 'assets/favicon.svg';
            await page.route(faviconUrl, route => route.fulfill({
                contentType: 'image/svg+xml',
                path: join(__dirname, '..', '..', 'assets', 'favicon.svg')
            }));
            await page.route(logoUrl, route => route.fulfill({
                contentType: 'image/svg+xml',
                path: join(__dirname, '..', '..', 'assets', 'mark.svg')
            }));
            await page.route(home, route => route.fulfill({
                contentType: 'text/html',
                body: '<title>Stalemate home</title><h1>Stalemate</h1>'
            }));
            await page.route(stylesheet, route => route.fulfill({
                contentType: 'text/css',
                body: '.lost-page-body { color: rgb(10, 20, 30); }'
            }));

            const cssResponse = page.waitForResponse(stylesheet);
            const missing = await page.goto(prefix + '/missing/nested/');
            expect(missing.status()).toBe(404);
            expect((await cssResponse).status()).toBe(200);
            const logo = page.locator('img#logo');
            await expect(logo).toHaveJSProperty('currentSrc', logoUrl);
            await expect(page.locator('link[rel="icon"]')).toHaveJSProperty('href', faviconUrl);
            await expect.poll(() => logo.evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
            await expect(page.locator('body')).toHaveCSS('color', 'rgb(10, 20, 30)');
            const socials = page.getByRole('navigation', { name: 'Social', exact: true });
            for (const name of ['Instagram', 'YouTube', 'Facebook']) {
                const link = socials.getByRole('link', { name, exact: true });
                const icon = link.locator('svg[aria-hidden="true"]');
                await expect(icon).toBeVisible();
                const box = await icon.boundingBox();
                expect(box.width).toBeGreaterThanOrEqual(20);
                expect(box.height).toBeGreaterThanOrEqual(20);
                await expect(icon.locator('path, rect, circle').first()).toBeAttached();
            }
            await expect(page.locator('#about-link')).toBeVisible();
            await expect(page.locator('#about-link')).toHaveAttribute('href', home + '#about');
            await expect(page.getByRole('link', { name: 'Open Stalemate Arcade' })).toHaveAttribute('href', home + 'play/');

            await expect(page.getByRole('link', { name: 'Show updates', exact: true })).toHaveAttribute('href', home + '#show-news');
            const back = page.getByRole('link', { name: 'Back home', exact: true });
            await expect(back).toBeVisible();
            await back.click();
            await expect(page).toHaveURL(home);
            await expect(page.getByRole('heading', { name: 'Stalemate' })).toBeVisible();
        });
    }
});

test('a stale room link offers clean music, show and activity paths on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
        Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Blocked', 'SecurityError'); } });
    });
    const misplaced = [];
    page.on('request', request => {
        if (request.resourceType() === 'script' && new URL(request.url()).pathname.includes('/old/')) {
            misplaced.push(new URL(request.url()).pathname);
        }
    });
    for (const root of ['/', '/StalemateSite/']) {
        const response = await page.goto(root + 'old/room/expired?invite=private-test#secret');
        expect(response.status()).toBe(404);
        await expect(page.locator('meta[name=referrer]')).toHaveAttribute('content', 'no-referrer');
        for (const hash of ['listen', 'show-news', 'hang-out']) {
            const link = page.locator('main a[href="./#' + hash + '"]');
            await expect(link).toBeVisible();
            expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
            await expect(link).toHaveJSProperty('href', new URL(root + '#' + hash, page.url()).href);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
        await page.locator('main a[href="./#listen"]').click();
        await expect(page.locator('#listen')).toBeInViewport();
        expect(await page.evaluate(() => document.referrer)).toBe('');
        await page.goBack();
        expect(misplaced).toEqual([]);
        await expect(page.locator('main h1')).toHaveText('Wrong song.');
    }
});
