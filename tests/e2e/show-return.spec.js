const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const { render } = require('../../scripts/concerts.cjs');
test.use({ reducedMotion: 'reduce', timezoneId: 'Asia/Tokyo' });

const winter = { id: 'winter', title: 'Winter set', start: '2030-01-12T19:00-06:00',
    venue: 'Example Hall', address: '100 Test Lane, Example, TX',
    updated: '2029-12-15T12:00-06:00', revision: 0, status: 'confirmed' };
const cancelled = { ...winter, id: 'cancelled', title: 'Cancelled set',
    start: '2030-01-11T19:00-06:00', status: 'cancelled', revision: 1 };
const summer = { ...winter, id: 'summer', title: 'Summer set', start: '2030-07-12T19:00-05:00',
    status: 'rescheduled', previousStart: '2030-07-10T19:00-05:00', revision: 1 };

async function visit(page, shows, hash) {
    const body = render(fs.readFileSync('./index.html', 'utf8'), shows);
    await page.route(url => url.pathname === '/', route => route.fulfill({ contentType: 'text/html', body }));
    await page.clock.setFixedTime(new Date('2030-01-10T20:00:00Z'));
    await page.goto('/#' + hash);
}

test('an old calendar link reaches show updates without echoing the missing ID', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await visit(page, [], 'concert-retired-id');
    const news = page.locator('#show-news');
    await expect(news).toBeFocused();
    await expect(news).toBeInViewport();
    await expect(news).toContainText('That show is no longer listed.');
    await expect(news).not.toContainText('retired-id');
    await expect(news).toContainText('Follow Stalemate for new dates.');
    // Retired IDs must not become destinations or replace the song shortcut.
    expect(await news.locator('a').evaluateAll(links => links.map(a => a.getAttribute('href')))).toEqual([
        'https://www.instagram.com/stalemate.punk/',
        'https://www.facebook.com/stalemate.band/',
        '#song-finder', '#contact'
    ]);
    await news.locator('a[href="#contact"]').click();
    await expect(news).not.toContainText('no longer listed');
    await page.evaluate(() => { location.hash = 'concert-another-id'; });
    await expect(news).toBeFocused();
    await news.locator('a[href="#song-finder"]').press('Enter');
    await expect(page.locator('#song-finder')).toBeFocused();
    await expect(news).not.toContainText('no longer listed');
});

test('a cancellation remains reachable without promoting a live date', async ({ page }) => {
    await visit(page, [cancelled], 'show-news');
    const notice = page.getByRole('link', { name: 'View cancellation' });
    await expect(notice).toHaveAttribute('href', '#concert-cancelled');
    await expect(page.locator('#gig-heading')).toHaveText('Show notices');
    await expect(page.locator('[data-contact-dates]')).toHaveText('See show notices');
    await notice.click();
    await expect(page.locator('#concert-cancelled')).toBeInViewport();
    await expect(page.locator('#concert-cancelled a')).toHaveCount(0);
});

test('returning fans see Central dates, a stable calendar instant and the next valid card', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await visit(page, [summer, winter, cancelled], 'show-news');
    const news = page.locator('#show-news');
    const jump = news.getByRole('link', { name: 'Show details' });
    await expect(news).toContainText(/Next show.*Jan 12, 2030.*7:00 PM CST/);
    await expect(jump).toHaveAttribute('href', '#concert-winter');
    expect((await jump.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await jump.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#concert-winter')).toBeInViewport();
    const calendar = await page.locator('#concert-winter [download]').getAttribute('href');
    expect(decodeURIComponent(calendar)).toContain('DTSTART:20300113T010000Z');
    async function advance(time) {
        await page.clock.setFixedTime(new Date(time));
        await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    }
    await advance('2030-01-13T05:59:00Z');
    await expect(news).toContainText('Set started');
    await advance('2030-01-13T06:00:00Z');
    await expect(news).toContainText(/New date.*Jul 12, 2030.*7:00 PM CDT/);
    await expect(jump).toHaveAttribute('href', '#concert-summer');
    await page.evaluate(() => { location.hash = 'concert-cancelled'; });
    await expect(page.locator('#concert-cancelled')).toBeInViewport();
    await expect(news).not.toContainText('no longer listed');
    await jump.focus();
    await advance('2030-07-13T05:00:00Z');
    await expect(jump).toHaveCount(0);
    await expect(news).toBeFocused();
    await expect(news).toContainText('Follow Stalemate for new dates.');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

for (const scenario of [
    { width: 390, first: '2030-07-12T19:00-05:00', second: '2030-07-12T21:00-05:00',
        later: '2030-07-12T22:00-05:00', end: '2030-07-13T01:00-05:00', label: '9:00 PM CDT' },
    // The second set starts later even though its wall clock reads earlier.
    { width: 1366, first: '2030-11-03T01:45-05:00', second: '2030-11-03T01:15-06:00',
        later: '2030-11-03T02:00-06:00', end: '2030-11-04T00:15-06:00', label: '1:15 AM CST' }
]) {
    test('show details follows the latest started set at ' + scenario.width, async ({ page }) => {
        await page.setViewportSize({ width: scenario.width, height: 844 });
        await visit(page, [
            { ...winter, id: 'encore', title: 'Encore', start: scenario.second, end: scenario.end },
            { ...winter, id: 'same-time', title: 'Simultaneous set', start: scenario.second, end: scenario.end },
            { ...cancelled, start: scenario.later },
            { ...winter, id: 'opener', title: 'Opener', start: scenario.first }
        ], 'show-news');
        const news = page.locator('#show-news');
        const jump = news.getByRole('link', { name: 'Show details' });
        async function advance(ms) {
            await page.clock.setFixedTime(new Date(ms));
            await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
        }
        await advance(Date.parse(scenario.second) - 1000);
        await expect(jump).toHaveAttribute('href', '#concert-opener');
        await jump.focus();
        await advance(Date.parse(scenario.second));
        await expect(jump).toHaveAttribute('href', '#concert-encore');
        await expect(jump).toBeFocused();
        await expect(news).toContainText(scenario.label);
        await expect(page.locator('#concert-opener [data-gig-phase]')).toHaveText('Set started');
        await advance(Date.parse(scenario.later));
        await expect(page.locator('#concert-cancelled [data-gig-phase]')).toHaveText('Cancelled');
        await expect(jump).toHaveAttribute('href', '#concert-encore');
        await jump.press('Enter');
        await expect(page.locator('#concert-encore')).toBeInViewport();
        await advance(Date.parse(scenario.end) - 1000);
        await expect(page.locator('#concert-opener [data-gig-phase]')).toHaveText('Past show');
        await expect(jump).toHaveAttribute('href', '#concert-encore');
        await advance(Date.parse(scenario.end));
        await expect(jump).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
}

for (const [width, path] of [[390, '/qr/'], [1366, '/']]) {
    test.describe('saved schedule at ' + width, () => {
        test.use({ viewport: { width, height: 844 } });

        function updates(page) {
            return page.locator(path === '/' ? '#show-news' : 'a[href="../#show-news"]').first();
        }

        async function schedule(page, shows, time) {
            const body = render(fs.readFileSync('.' + path + 'index.html', 'utf8'), shows);
            await page.route(url => url.pathname === path, route => route.fulfill({ contentType: 'text/html', body }));
            await page.clock.setFixedTime(new Date(time));
            await page.goto(path + '#gig-heading');
        }

        test('an empty schedule recovers without inventing a retired show', async ({ page }) => {
            await schedule(page, [], '2030-01-10T20:00:00Z');
            await expect(updates(page)).toBeFocused();
            await expect(updates(page)).toBeInViewport();
            await expect(page.getByText('That show is no longer listed.')).toHaveCount(0);
            if (path === '/qr/') {
                await expect(updates(page)).toHaveAccessibleName('Shows');
                await expect(updates(page)).toHaveAttribute('href', '../#show-news');
            }
            await page.goto('about:blank');
        });

        test('a saved schedule with only archived dates still reaches updates', async ({ page }) => {
            await schedule(page, [cancelled], '2030-01-12T06:01:00Z');
            await expect(page.locator('#gig-heading')).toBeHidden();
            await expect(updates(page)).toBeFocused();
            await expect(updates(page)).toBeInViewport();
            const archived = page.locator('#concert-cancelled');
            await archived.focus();
            await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
            await expect(archived).toBeFocused();
            await page.goto('about:blank');
        });

        test('focus follows the last cancellation only when its heading disappears', async ({ page }) => {
            await schedule(page, [cancelled], '2030-01-12T05:59:59Z');
            const title = page.locator('#gig-heading');
            await expect(title).toHaveText('Show notices');
            await title.focus();
            await page.clock.setFixedTime(new Date('2030-01-12T06:00:00Z'));
            await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
            await expect(title).toBeHidden();
            await expect(updates(page)).toBeFocused();
            await expect(updates(page)).toBeInViewport();
            const archived = page.locator('#concert-cancelled');
            await page.evaluate(() => { location.hash = 'concert-cancelled'; });
            await expect(archived).toBeInViewport();
            await expect(archived.locator('a')).toHaveCount(0);
            await archived.focus();
            await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
            await expect(archived).toBeFocused();
            await page.evaluate(() => { location.hash = 'gig-heading'; });
            await expect(updates(page)).toBeFocused();
            await page.goto('about:blank');
        });
    });
}
