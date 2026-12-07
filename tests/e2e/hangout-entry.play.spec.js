const { test, expect, tapHeight } = require('./fixtures');

for (const prefix of ['', '/StalemateSite']) {
    test(`homepage Hang Out entry stays usable at ${prefix || '/'}`, async ({ page }) => {
        const destination = 'https://stalemate-hangout-demo.jeffstory007.workers.dev/?via=stalemate';
        const multiplayer = 'https://stalemate-hangout-demo.jeffstory007.workers.dev/multiplayer/?via=stalemate';
        const homeMultiplayer = multiplayer + '&from=home';
        await page.route(url => [destination, multiplayer, homeMultiplayer].includes(url.href), route => route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><html lang="en"><title>Hang Out</title><h1>Pick a nickname</h1></html>'
        }));
        await page.goto(`${prefix}/`);

        const spotlight = page.getByRole('region', { name: 'Hang Out & Arcade' });
        const join = spotlight.getByRole('link', { name: 'Hang Out', exact: true });
        const playWithFriends = spotlight.getByRole('link', { name: 'Play with friends', exact: true });
        await expect(playWithFriends).toHaveAttribute('href', homeMultiplayer);
        await expect(join).toBeVisible();
        await expect(join).toHaveAttribute('href', destination);
        await expect(spotlight.getByRole('link', { name: 'Play solo', exact: true })).toHaveAttribute('href', 'play/#hub-games');
        await join.click();
        await expect(page).toHaveURL(destination);
        await expect(page.getByRole('heading', { name: 'Pick a nickname' })).toBeVisible();
        await page.goBack();

        await playWithFriends.click();
        await expect(page).toHaveURL(homeMultiplayer);
        await expect(page.getByRole('heading', { name: 'Pick a nickname' })).toBeVisible();
        await page.goBack();

        const menu = page.getByRole('navigation', { name: 'Primary navigation' });
        const entry = menu.getByRole('link', { name: 'Hang Out', exact: true });
        await entry.click();
        await expect(page).toHaveURL(/#hang-out$/);

        const card = page.getByRole('region', { name: 'Hang Out', exact: true });
        await expect(card.getByRole('heading', { name: 'Hang Out', exact: true })).toBeInViewport();
        await expect(card).toContainText('New on the site');
        const open = card.getByRole('link', { name: 'Open Hang Out' });
        await expect(open).toHaveAttribute(
            'href',
            destination
        );
        expect(tapHeight(await open.boundingBox())).toBeGreaterThanOrEqual(44);

        await card.getByRole('link', { name: 'Single player', exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`${prefix}/play/#hub-games$`));
        await expect(page.getByRole('region', { name: 'Single-player games' })).toBeFocused();
        await page.evaluate(() => document.fonts.ready.then(() => {}));
        await expect(page.getByRole('heading', { name: 'Single-player games' })).toBeInViewport({ ratio: 1 });
        await expect(page.locator('.subtitle')).toHaveText('Nine single-player games. In Royal Flush Chess, choose 2 players to share one device.');
        const online = page.getByRole('region', { name: 'Play with friends' }).getByRole('link', { name: 'Play multiplayer', exact: true });
        expect(tapHeight(await online.boundingBox())).toBeGreaterThanOrEqual(44);
        await online.click();
        await expect(page).toHaveURL(multiplayer);
        await expect(page.getByRole('heading', { name: 'Pick a nickname' })).toBeVisible();
        await page.goBack();
        await page.getByRole('link', { name: /Royal Flush Chess/ }).click();
        await expect(page.getByRole('radio', { name: /1 player/ })).toBeChecked();
        await expect(page.getByRole('radio', { name: /2 players.*Share this device/ })).toBeVisible();
    });
}
