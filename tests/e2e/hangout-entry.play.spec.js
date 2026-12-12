const { test, expect, tapHeight } = require('./fixtures');

test('homepage activity choices share one row on phones with room for it', async ({ page }) => {
    await page.goto('/');
    const activity = page.getByRole('region', { name: 'Hang Out & Arcade' });
    for (const [width, rows] of [[320, 2], [361, 1], [390, 1], [1440, 1]]) {
        await page.setViewportSize({ width, height: 844 });
        const choices = activity.getByRole('link');
        await expect(choices).toHaveCount(3);
        const positions = await Promise.all((await choices.all()).map(link => link.boundingBox()));
        for (const position of positions) {
            expect(tapHeight(position)).toBeGreaterThanOrEqual(44);
            expect(position.x).toBeGreaterThanOrEqual(0);
            expect(position.x + position.width).toBeLessThanOrEqual(width);
        }
        const top = positions[0].y;
        expect(positions.some(position => position.y - top > 4)).toBe(rows === 2);
        expect(await choices.evaluateAll(links => links.every(link => link.scrollWidth <= link.clientWidth))).toBe(true);
    }
});

test('homepage Hang Out entry shows all three actions on a short phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    const navigation = page.getByRole('navigation', { name: 'Primary navigation' });
    await navigation.getByRole('link', { name: 'Hang Out', exact: true }).click();

    const card = page.getByRole('region', { name: 'Hang Out', exact: true });
    await expect(card.getByRole('link')).toHaveText(['Open Hang Out', 'Play online', 'Play solo', 'House rules & reporting']);
    for (const label of ['Open Hang Out', 'Play online', 'Play solo']) {
        const link = card.getByRole('link', { name: label, exact: true });
        await expect(link).toBeInViewport({ ratio: 1 });
        expect(tapHeight(await link.boundingBox())).toBeGreaterThanOrEqual(44);
    }
    const help = card.getByRole('link', { name: 'House rules & reporting', exact: true });
    await help.scrollIntoViewIfNeeded();
    await expect(help).toBeInViewport({ ratio: 1 });
    expect(tapHeight(await help.boundingBox())).toBeGreaterThanOrEqual(44);
});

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
        const join = spotlight.getByRole('link', { name: 'Join Hang Out', exact: true });
        const playOnline = spotlight.getByRole('link', { name: 'Multiplayer', exact: true });
        await expect(playOnline).toHaveAttribute('href', homeMultiplayer);
        await expect(join).toBeVisible();
        await expect(join).toHaveAttribute('href', destination);
        await expect(spotlight.getByRole('link', { name: 'Play solo', exact: true })).toHaveAttribute('href', 'play/#hub-games');
        await join.click();
        await expect(page).toHaveURL(destination);
        await expect(page.getByRole('heading', { name: 'Pick a nickname' })).toBeVisible();
        await page.goBack();

        await playOnline.click();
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
        const help = card.getByRole('link', { name: 'House rules & reporting', exact: true });
        await expect(help).toHaveAttribute('href', 'https://stalemate-hangout-demo.jeffstory007.workers.dev/beta/privacy?via=stalemate');
        expect(tapHeight(await help.boundingBox())).toBeGreaterThanOrEqual(44);
        const open = card.getByRole('link', { name: 'Open Hang Out' });
        await expect(open).toHaveAttribute(
            'href',
            destination
        );
        expect(tapHeight(await open.boundingBox())).toBeGreaterThanOrEqual(44);
        const directOnline = card.getByRole('link', { name: 'Play online', exact: true });
        await expect(directOnline).toHaveAccessibleDescription('Friends or computer players');
        expect(tapHeight(await directOnline.boundingBox())).toBeGreaterThanOrEqual(44);
        await directOnline.click();
        await expect(page).toHaveURL(homeMultiplayer);
        await page.goBack();
        await expect(page).toHaveURL(/#hang-out$/);

        await card.getByRole('link', { name: 'Play solo', exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`${prefix}/play/#hub-games$`));
        await expect(page.getByRole('region', { name: 'Single-player games' })).toBeFocused();
        await page.evaluate(() => document.fonts.ready.then(() => {}));
        await expect(page.getByRole('heading', { name: 'Single-player games' })).toBeInViewport({ ratio: 1 });
        await expect(page.locator('.subtitle')).toHaveText('Nine single-player games. In Royal Flush Chess, choose 2 players to share one device.');
        const online = page.getByRole('group', { name: 'Game modes' }).getByRole('link', { name: 'Multiplayer online', exact: true });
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
