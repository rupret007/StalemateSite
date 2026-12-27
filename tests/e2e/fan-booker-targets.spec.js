const { test, expect } = require('./fixtures');

// Fan on a phone (390x844): every link on the chess credits page must be a
// tap target of at least 24x24 CSS px (WCAG 2.2 target size, minimum).
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test('chess credits links are at least 24x24 px on a phone', async ({ page }) => {
    await page.goto('/play/assets/chess/credits.html');
    const links = page.locator('main a');
    const count = await links.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i += 1) {
        const link = links.nth(i);
        if (!(await link.isVisible())) continue;
        const box = await link.boundingBox();
        const label = (await link.innerText()).trim();
        expect(box, `${label} has a box`).not.toBeNull();
        expect(box.height, `${label} height`).toBeGreaterThanOrEqual(24);
        expect(box.width, `${label} width`).toBeGreaterThanOrEqual(24);
    }
});

test('the phone track buttons show the next playback action', async ({ page }) => {
    await page.goto('/#listen');
    for (const id of ['andrea', 'only-been-18']) {
        const button = page.locator(`[data-site-play="${id}"]`);
        await button.tap();
        await expect(button).toHaveAttribute('aria-pressed', 'true');
        await expect(button).toHaveText(/PAUSE/);
        await button.tap();
        await expect(button).toHaveAttribute('aria-pressed', 'false');
        await expect(button).toHaveText('▶ PLAY HERE');
    }
});

// Fan on a phone (390x844): the chess credits page must fit the viewport so
// the reader never scrolls sideways to finish a line such as a commit hash.
test('the chess credits page does not scroll sideways on a phone', async ({ page }) => {
    await page.goto('/play/assets/chess/credits.html');
    const widths = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        page: document.documentElement.scrollWidth
    }));
    expect(widths.page, `page ${widths.page}px wide in a ${widths.viewport}px viewport`).toBeLessThanOrEqual(widths.viewport);
});

// Fan on a phone (390x844): the hero image must declare its width and height
// so the browser reserves its space before it loads and the page does not jump.
test('the hero image declares its width and height', async ({ page }) => {
    await page.goto('/');
    const hero = page.locator('.hero__media img');
    await expect(hero).toHaveAttribute('width', /\d+/);
    await expect(hero).toHaveAttribute('height', /\d+/);
});

// Fan on a phone (390x844): the header navigation links are the fan's way
// around the site and must be at least 12 px so they can be read without
// zooming.
test('the header nav links are at least 12 px on a phone', async ({ page }) => {
    await page.goto('/');
    const links = page.locator('.site-header .site-nav a');
    const count = await links.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i += 1) {
        const link = links.nth(i);
        if (!(await link.isVisible())) continue;
        const size = await link.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        expect(size, `${(await link.innerText()).trim().replace(/\s+/g, ' ')} is ${size}px`).toBeGreaterThanOrEqual(12);
    }
});

// Fan on a phone (390x844): the header labels the fan reads first are the
// band line ("Punk rock") and the site music button ("Music on"). Both must
// be at least 12 px so they can be read without zooming.
test('the header brand line and music button are at least 12 px on a phone', async ({ page }) => {
    await page.goto('/');
    const labels = page.locator('.site-header .brand__text small, .site-header .music-toggle');
    await expect(labels.first()).toBeVisible();
    const count = await labels.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i += 1) {
        const label = labels.nth(i);
        if (!(await label.isVisible())) continue;
        const size = await label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        expect(size, `${(await label.innerText()).trim().replace(/\s+/g, ' ')} is ${size}px`).toBeGreaterThanOrEqual(12);
    }
});
