const { test, expect, tapHeight } = require('./fixtures');

test('the Stalemate wordmark has a solid light fill on phones', async ({ page }) => {
    await page.goto('/');
    // Give the surrounding text a dark color to exercise each wordmark's own fill.
    await page.addStyleTag({ content: '.hero__copy, .brand__text { color: #000; }' });
    for (const selector of ['#band-title', '.brand__text strong']) {
        const colors = await page.locator(selector).evaluate(element => {
            const style = getComputedStyle(element);
            return [style.color, style.webkitTextFillColor];
        });
        expect(colors).toEqual(['rgb(244, 240, 230)', 'rgb(244, 240, 230)']);
    }
});

test('phone homepage keeps the video-show hero usable without overflow', async ({ page }) => {
    await page.goto('/');

    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/);

    const overflow = await page.evaluate(() => {
        const width = Math.max(document.body.scrollWidth, document.documentElement.scrollWidth);
        return width <= innerWidth + 1;
    });
    expect(overflow).toBe(true);

    const video = page.locator('.hero-video__player');
    await expect(video).toBeVisible();
    await expect(video).not.toHaveAttribute('autoplay');
    await expect(video).toHaveAttribute('playsinline', '');
    await expect(video).toHaveAttribute('preload', 'none');
    await expect(video.locator('source')).toHaveAttribute('src', 'assets/manic.mp4');
    expect(await video.evaluate((node) => node.paused && node.currentTime === 0)).toBe(true);

    const frame = page.locator('.video-frame');
    const box = await frame.boundingBox();
    expect(box.width).toBeGreaterThan(240);
    expect(box.width).toBeLessThanOrEqual((await page.viewportSize()).width);
    expect(Math.abs(box.width / box.height - 16 / 9)).toBeLessThan(0.12);

    const clock = page.locator('[data-countdown-clock]');
    await expect(clock).toBeVisible();
    const clockBox = await clock.boundingBox();
    expect(clockBox.height).toBeLessThan(120);
    const firstTick = await clock.locator('li').first().boundingBox();
    const lastTick = await clock.locator('li').last().boundingBox();
    expect(Math.abs(firstTick.y - lastTick.y)).toBeLessThan(8);

    const titleBox = await page.locator('#band-title').boundingBox();
    const boardBox = await page.locator('.hero-board').boundingBox();
    const hotHeight = boardBox.height * 0.36;
    const overlapX = Math.max(0, Math.min(titleBox.x + titleBox.width, boardBox.x + boardBox.width) - Math.max(titleBox.x, boardBox.x));
    const overlapY = Math.max(0, Math.min(titleBox.y + titleBox.height, boardBox.y + hotHeight) - Math.max(titleBox.y, boardBox.y));
    expect(overlapX * overlapY, 'wordmark stays off the unfaded checker').toBe(0);

    const nav = page.getByRole('navigation', { name: 'Primary navigation', exact: true });
    for (const link of await nav.getByRole('link').all()) {
        expect(tapHeight(await link.boundingBox())).toBeGreaterThanOrEqual(44);
    }
    const listenActions = page.locator('#home a.button--listen');
    await expect(listenActions).toHaveCount(2);
    for (const link of await listenActions.all()) {
        expect(tapHeight(await link.boundingBox())).toBeGreaterThanOrEqual(44);
    }
    for (const cta of await page.locator('#home a.button--hot').all()) expect(tapHeight(await cta.boundingBox())).toBeGreaterThanOrEqual(44);
    for (const href of [
        'https://www.instagram.com/stalemate.punk/',
        'https://www.youtube.com/@stalemate.punkband',
        'https://www.facebook.com/stalemate.band/'
    ]) {
        await expect(page.locator('#home a.social-link[href="' + href + '"]')).toHaveCount(0);
        const header = page.locator('.site-header a.social-link[href="' + href + '"]');
        const footer = page.locator('.site-footer a.social-link[href="' + href + '"]');
        await expect(header).toBeHidden();
        await expect(footer).toBeVisible();
        expect(tapHeight(await footer.boundingBox())).toBeGreaterThanOrEqual(44);
    }

    await expect(page.locator('.hero-show__tie')).toContainText('Hear it loud Oct 24 at Los Amigo’s, Plano');
    await expect(page.locator('.hero-show__cta .button--hot')).toHaveText('Get Saturday tickets');
    await expect(page.locator('.hero-show__guidance')).toBeVisible();
    expect(tapHeight(await page.locator('.hero-show__festival').boundingBox())).toBeGreaterThanOrEqual(44);
});

test('phone first screen shows the countdown, Oct 24 show and Manic video before Games', async ({ page }) => {
    await page.goto('/');
    const vh = (await page.viewportSize()).height;
    const clock = await page.locator('[data-countdown-clock]').boundingBox();
    const video = await page.locator('.hero-video__player').boundingBox();
    const games = await page.locator('#games').boundingBox();
    const home = await page.locator('#home').boundingBox();
    const card = await page.locator('.hero-show-card').boundingBox();
    const cta = page.locator('[data-track="show-cta-under-video"]');
    const ctaBox = await cta.boundingBox();
    const repeat = page.locator('[data-track="show-cta-under-video"]');
    await expect(repeat).toHaveText('Get Saturday tickets');
    await expect(repeat).toHaveAttribute('href', 'https://studio801.ticketspice.com/rockin-october');
    await expect(cta).toHaveAttribute('href', 'https://studio801.ticketspice.com/rockin-october');
    expect(clock.y + clock.height, 'countdown fully on the first screen').toBeLessThan(vh);
    expect(clock.y).toBeLessThan(video.y);
    expect(card.y).toBeLessThan(video.y);
    expect(tapHeight(ctaBox)).toBeGreaterThanOrEqual(44);
    expect(ctaBox.y).toBeGreaterThan(video.y + video.height);
    expect(games.y).toBeGreaterThanOrEqual(home.y + home.height - 1);
    expect(games.y).toBeGreaterThan(clock.y + clock.height);
    expect(games.y).toBeGreaterThan(video.y + video.height);
});

test.describe('390x844 first screen', () => {
    test.use({ viewport: { width: 390, height: 844 } });
    test('Manic video top is above the fold with the countdown and show card', async ({ page }) => {
        await page.goto('/');
        // Measure after font swaps and the hero's entrance animation have settled.
        await page.evaluate(() => document.fonts.ready);
        await page.locator('.hero__copy').evaluate(copy =>
            Promise.all(copy.getAnimations().map(animation => animation.finished)));
        const video = await page.locator('.hero-video__player').boundingBox();
        expect(video.y).toBeLessThan(844);
        expect(844 - video.y, 'a real slice of the video shows').toBeGreaterThanOrEqual(40);
        const clock = await page.locator('[data-countdown-clock]').boundingBox();
        expect(clock.y + clock.height).toBeLessThan(video.y);
        await expect(page.locator('#home [data-site-play="manic"]')).toBeVisible();
        await expect(page.locator('.hero-show__cta .button--hot')).toBeVisible();
    });
});
