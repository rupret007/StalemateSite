const { test, expect } = require('./fixtures');

test('Arcade links are ready while the catalog enhancements load', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let sawRequest;
    let release;
    const requested = new Promise(resolve => { sawRequest = resolve; });
    const pending = new Promise(resolve => { release = resolve; });
    await page.route(url => url.pathname.endsWith('/games/table-continue-core.js'), async route => {
        sawRequest();
        await pending;
        await route.continue();
    }, { times: 1 });

    try {
        await page.goto('/play/', { waitUntil: 'commit' });
        await requested;
        const online = page.getByRole('link', { name: 'Multiplayer online', exact: true });
        const solo = page.locator('#hub-games .game-card').first();
        await online.click({ trial: true, timeout: 5000 });
        await solo.click({ trial: true, timeout: 5000 });
        await expect(online).toBeInViewport({ ratio: 1 });
        await expect(solo).toHaveAttribute('href', 'TurdAnoid.html');
        await expect(page.locator('#suite-progress-hub button')).toHaveCount(0);
    } finally {
        release();
    }

    await page.waitForLoadState('domcontentloaded');
    await expect(page.locator('#suite-progress-hub button').first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.Suite?.isMusicEnabled())).toBe(false);
});

test('Arcade keyboard entry reaches multiplayer and then the first solo game', async ({ page }) => {
    await page.goto('/play/');
    const skip = page.locator('.suite-skip-link');
    await expect(skip).toHaveCount(1);
    await expect(skip).toHaveAttribute('tabindex', '0');
    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused();
    await page.keyboard.press('Enter');
    const multiplayer = page.getByRole('group', { name: 'Game modes' });
    await expect(multiplayer).toBeFocused();
    await expect(page).toHaveURL(/#hub-multiplayer$/);
    await expect(skip).toHaveAccessibleName('Skip to play options');
    await page.keyboard.press('Tab');
    const hangout = multiplayer.getByRole('link', { name: 'Multiplayer online', exact: true });
    await expect(page.locator('a[href*="/multiplayer/"]')).toHaveCount(1);
    await expect(hangout).toHaveAttribute('href', 'https://stalemate-hangout-demo.jeffstory007.workers.dev/multiplayer/?via=stalemate');
    await expect(hangout).toHaveAccessibleDescription('Choose a game and invite friends or add computer players.');
    await expect(multiplayer.locator('a[tabindex="0"]')).toHaveCount(1);
    await expect(page.locator('a.game-card[tabindex="0"]')).toHaveCount(9);
    await expect(hangout).toBeFocused();
    await page.keyboard.press('Tab');
    const games = page.getByRole('region', { name: 'Single-player games', exact: true });
    const firstGame = games.getByRole('link', { name: 'Turdanoid', exact: true });
    await expect(firstGame).toBeFocused();
    await expect(firstGame).toHaveAccessibleDescription('Break bricks. Grab boosts.');
    await expect(games.getByRole('heading', { level: 2 })).toHaveText('Single-player games');
    await expect(games.getByRole('heading', { level: 3 })).toHaveText([
        'Turdanoid', 'Turdtris', 'Crapjack 21', 'Crappy Eights', 'TurdRummy',
        'TurdSpades', 'Turdomania', 'Royal Flush Chess', 'Turd Rush'
    ]);
});

test('Arcade mode selector leaves room for two game rows on a short phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/play/');
    const modes = page.getByRole('group', { name: 'Game modes' });
    const online = modes.getByRole('link', { name: 'Multiplayer online', exact: true });
    await expect(online).toBeInViewport({ ratio: 1 });
    expect((await online.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await expect(modes.getByText('Your records stay on this device.')).toBeInViewport({ ratio: 1 });
    const cards = page.locator('#hub-games .game-card');
    await expect(cards).toHaveCount(9);
    for (const card of (await cards.all()).slice(0, 4)) {
        await expect(card).toBeInViewport({ ratio: 1 });
    }
    await page.locator('html').evaluate(root => { root.style.fontSize = '200%'; });
    await expect(page.locator('html')).toHaveCSS('font-size', '32px');
    const records = await modes.getByText('Your records stay on this device.').boundingBox();
    const enlarged = await online.boundingBox();
    expect(enlarged.y).toBeGreaterThanOrEqual(records.y + records.height);
    expect(enlarged.height).toBeGreaterThanOrEqual(44);
    await expect(online).toBeInViewport({ ratio: 1 });
});

test('Back to games moves focus to the solo grid and its first game', async ({ page }) => {
    await page.goto('/play/');
    const back = page.getByRole('link', { name: 'Back to games', exact: true });
    await back.focus();
    await page.keyboard.press('Enter');
    const games = page.getByRole('region', { name: 'Single-player games' });
    await expect(page).toHaveURL(/#hub-games$/);
    await expect(games).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(games.getByRole('link', { name: 'Multiplayer online', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(games.locator('.game-card').first()).toBeFocused();
});


for (const path of ['/', '/qr/']) test(`Play solo starts at the solo grid from ${path}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto(path);
    const source = path === '/' ? page.getByRole('region', { name: 'Hang Out & Arcade' }) : page;
    await source.getByRole('link', { name: 'Play solo', exact: true }).click();
    await expect(page).toHaveURL(/\/play\/#hub-games$/);
    await expect(page.getByRole('region', { name: 'Single-player games' })).toBeFocused();
    await expect(page.getByRole('heading', { name: 'Single-player games' })).toBeInViewport({ ratio: 1 });
    const switchMode = page.getByRole('group', { name: 'Game modes' }).getByRole('link', { name: 'Multiplayer online', exact: true });
    await expect(switchMode).toBeInViewport({ ratio: 1 });
    expect((await switchMode.boundingBox()).height).toBeGreaterThanOrEqual(44);
    const multiplayerUrl = 'https://stalemate-hangout-demo.jeffstory007.workers.dev/multiplayer/?via=stalemate';
    await page.route(multiplayerUrl, route => route.fulfill({ contentType: 'text/html', body: '<h1>Multiplayer Arcade</h1>' }));
    await switchMode.click();
    await expect(page).toHaveURL(multiplayerUrl);
});


test('Turdtris can return to the solo games directly from its start guide', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/play/turdtris.html');
    const guide = page.getByRole('dialog', { name: 'Start Turdtris' });
    const back = guide.getByRole('link', { name: 'Back to Arcade', exact: true });
    await expect(back).toBeInViewport({ ratio: 1 });
    expect((await back.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await back.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/play\/#hub-games$/);
    await expect(page.getByRole('region', { name: 'Single-player games' })).toBeFocused();
});

for (const [label, viewport, hasTouch] of [
    ['phone', { width: 320, height: 568 }, true],
    ['desktop', { width: 1280, height: 800 }, false],
]) {
    test.describe('Crappy Eights Arcade exit on ' + label, () => {
        test.use({ viewport, hasTouch, isMobile: hasTouch, reducedMotion: 'reduce' });

        test('returns from the welcome dialog to the solo games', async ({ page }) => {
            await page.goto('/play/crapeights.html');
            const guide = page.getByRole('dialog', { name: 'Good cards. Dirty tricks.' });
            const start = guide.getByRole('button', { name: 'Quick Start' });
            const back = guide.getByRole('link', { name: 'Back to Arcade', exact: true });

            await expect(start).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(guide.getByRole('button', { name: 'Close Guide' })).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(back).toBeFocused();
            expect((await back.boundingBox()).height).toBeGreaterThanOrEqual(44);

            if (hasTouch) await back.tap();
            else await page.keyboard.press('Enter');

            await expect(page).toHaveURL(/\/play\/#hub-games$/);
            const solo = page.getByRole('region', { name: 'Single-player games' });
            await expect(solo).toBeFocused();
            await expect(solo.getByRole('link', { name: 'Turdanoid', exact: true })).toBeInViewport({ ratio: 1 });
        });
    });
}

test('Arcade return links land on the solo games and restore focus', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const [game, back] of [
        ['TurdAnoid.html', '.suite-back-pill'],
        ['chess.html', '.chess-hub'],
        ['turdrush.html', '.rush-hub'],
    ]) {
        await page.goto(`/play/${game}`);
        const link = page.locator(back);
        await expect(link).toHaveAttribute('href', './#hub-games');
        await link.focus();
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(/\/play\/#hub-games$/);
        await expect(page.getByRole('region', { name: 'Single-player games' })).toBeFocused();
    }
});

test.describe('Arcade navigation with JavaScript disabled', () => {
    test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 568 } });

    test('every solo game offers a keyboard return at root and the Pages project path', async ({ page }) => {
        for (const prefix of ['', '/StalemateSite']) {
            for (const game of ['TurdAnoid.html', 'turdtris.html', 'turdjack.html', 'crapeights.html', 'turdrummy.html', 'turdspades.html', 'turdomania.html', 'chess.html', 'turdrush.html']) {
                await page.goto(`${prefix}/play/${game}`);
                await expect(page.getByRole('heading', { level: 1 })).toContainText(/JavaScript/);
                await page.keyboard.press('Tab');
                const back = page.getByRole('link', { name: 'Back to Arcade', exact: true });
                await expect(back).toHaveAttribute('tabindex', '0');
                await expect(back).toBeFocused();
                await expect(back).toBeInViewport({ ratio: 1 });
                expect((await back.boundingBox()).height).toBeGreaterThanOrEqual(44);
                await page.keyboard.press('Enter');
                await expect(page).toHaveURL(new RegExp(prefix + '/play/#hub-games$'));
                await expect(page.getByRole('region', { name: 'Single-player games', exact: true })).toBeFocused();
            }
        }
    });
});

test('Crappy Eights keeps the Arcade exit full size through the welcome animation', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/play/crapeights.html');
    const back = page.getByRole('link', { name: 'Back to Arcade', exact: true });
    await expect(back).toBeVisible();
    const heights = await back.evaluate(link => {
        const animations = link.closest('.overlay-card').getAnimations();
        return [0, 0.25, 0.5, 1].map(fraction => {
            for (const animation of animations) {
                animation.pause();
                animation.currentTime = Number(animation.effect.getTiming().duration) * fraction;
            }
            return link.getBoundingClientRect().height;
        });
    });
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
});

for (const [width, height, phone] of [[390, 844, true], [844, 390, true], [1366, 844, false]]) {
    test('Arcade fetches only the cover art needed at ' + width + 'x' + height, async ({ page }) => {
        await page.setViewportSize({ width, height });
        const requests = [];
        const styles = [];
        const fonts = [];
        page.on('response', response => {
            if (new URL(response.url()).pathname.endsWith('/turdsuite-table-art.css')) styles.push(response.status());
        });
        page.on('request', request => {
            const url = new URL(request.url());
            if (url.pathname.endsWith('.woff2')) fonts.push(url.pathname);
            if (url.pathname.endsWith('/arcade-previews.webp')) requests.push(url.href);
        });
        await page.goto('/play/');
        await expect(page.locator('.game-card')).toHaveCount(9);
        const art = await page.locator('.game-card .cover').first().evaluate(cover => {
            const preload = document.querySelector('link[rel="preload"][as="image"][href*="arcade-previews.webp"]');
            return {
                matches: matchMedia(preload.media).matches,
                url: preload.href,
                background: getComputedStyle(cover, '::before').backgroundImage
            };
        });
        expect(art.matches).toBe(phone);
        if (phone) expect(art.background).toContain(art.url);
        else expect(art.background).not.toContain('arcade-previews.webp');
        expect(requests).toEqual(phone ? [art.url] : []);
        await page.evaluate(() => document.fonts.ready.then(() => true));
        expect(styles).toEqual([200]);
        expect(fonts.some(url => url.includes('barlow-condensed-800.woff2'))).toBe(true);
        expect(fonts.some(url => url.includes('barlow-condensed-600.woff2'))).toBe(false);
    });
}

for (const [width, javaScriptEnabled] of [[320, false], [390, true], [1366, true]]) {
    test.describe('Arcade to music at ' + width, () => {
        test.use({ viewport: { width, height: 844 }, javaScriptEnabled, reducedMotion: 'reduce' });
        test('browse the band without forwarding game state or starting playback', async ({ page }) => {
            await page.goto('/play/?src=fixture#hub-games');
            const footer = page.locator('.site-footer--play');
            const link = footer.getByRole('link', { name: 'Browse songs', exact: true });
            await expect(link).toHaveAttribute('href', '../#song-finder');
            expect(await footer.locator('a').evaluateAll(items => items.map(a => a.getAttribute('href'))))
                .toEqual(['../', '../#song-finder', '../#contact']);
            for (const item of await footer.locator('a').all()) {
                const box = await item.boundingBox();
                expect(box.height).toBeGreaterThanOrEqual(44);
                expect(box.x).toBeGreaterThanOrEqual(0);
                expect(box.x + box.width).toBeLessThanOrEqual(width);
            }
            await link.press('Enter');
            await expect(page).toHaveURL('/#song-finder');
            const summary = page.locator('#song-finder');
            await expect(summary).toBeInViewport();
            await expect(summary).toBeFocused();
            const list = page.locator('details.song-finder');
            const songs = page.locator('.song-finder nav a');
            // The enhanced page opens a direct link. Without scripts the native summary opens it.
            await expect(list).toHaveJSProperty('open', javaScriptEnabled);
            if (javaScriptEnabled) {
                await expect(songs.first()).toBeVisible();
                await page.keyboard.press('Enter');
                await expect(list).toHaveJSProperty('open', false);
                await expect(summary).toBeFocused();
            }
            await page.keyboard.press('Enter');
            await expect(list).toHaveJSProperty('open', true);
            await expect(songs).toHaveCount(3);
            await expect(songs.first()).toBeVisible();
            expect(await page.locator('audio,video').evaluateAll(items => items.every(el => el.paused))).toBe(true);
            await page.goBack();
            await expect(page).toHaveURL('/play/?src=fixture#hub-games');
            await expect(page.locator('#hub-games')).toBeVisible();
        });
    });
}
