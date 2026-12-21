const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const { render } = require('../../scripts/concerts.cjs');
const gig = { id: 'fixture-one', title: 'Test set', start: '2030-07-12T19:00-05:00',
    venue: 'Example Hall', address: '100 Test Lane, Example, TX', doors: '2030-07-12T18:30-05:00',
    updated: '2030-01-01T12:00-06:00', revision: 0, status: 'confirmed', tickets: 'https://tickets.invalid/show' };
const list = [gig, { ...gig, id: 'fixture-two', status: 'cancelled', revision: 1, title: 'Cancelled set' },
    { ...gig, id: 'fixture-three', status: 'rescheduled', previousStart: '2030-07-10T19:00-05:00',
        end: '2030-07-12T21:00-05:00', revision: 2, title: 'New date' }];
async function visit(page, path, shows = list) {
    await page.route(url => url.pathname === path, route => route.fulfill({ contentType: 'text/html',
        body: render(fs.readFileSync('.' + path + 'index.html', 'utf8'), shows) }));
    await page.goto(path);
}
for (const path of ['/', '/qr/']) {
    test(path + ' live dates, calendar, copy fallback, set and midnight transitions', async ({ page }) => {
        await page.clock.setFixedTime(new Date('2030-07-12T18:59:50-05:00'));
        await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
        await visit(page, path);
        if (path === '/') await expect(page.locator('[data-contact-dates]')).toHaveAttribute('href', '#gig-heading');
        const card = page.locator('#concert-fixture-one');
        await expect(card.locator('[data-gig-phase]')).toHaveText('Upcoming');
        await expect(page.locator('#concert-fixture-two a')).toHaveCount(0);
        await expect(page.locator('#concert-fixture-three')).toContainText('Previously');
        await expect(card.locator('a').first()).toHaveAttribute('href', gig.tickets);
        await card.locator('summary').focus();
        await page.keyboard.press('Enter');
        await expect(card.getByRole('timer')).toHaveText('0d 0h 0m 10s');
        const downloaded = page.waitForEvent('download');
        await card.locator('a[download]').click();
        const file = await downloaded;
        expect(file.suggestedFilename()).toBe('fixture-one.ics');
        expect(fs.readFileSync(await file.path(), 'utf8')).toContain('DTSTART:20300713T000000Z');
        await card.getByRole('button', { name: /^Copy link for Test set/ }).click();
        await expect(card.locator('input')).toHaveValue('https://stalemate.band/#concert-fixture-one');
        for (const [time, phase, ended] of [['00:00','Set started',false], ['04:59','Set started',true], ['05:00','Past show',true]]) {
            await page.clock.setFixedTime(new Date('2030-07-13T' + time + ':00Z'));
            await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
            await expect(card.locator('[data-gig-phase]')).toHaveText(phase);
            await expect(card.locator('details, [download]')).toHaveCount(0);
            await expect(page.locator('#concert-fixture-three a')).toHaveCount(ended ? 0 : 2);
        }
        await expect(card.locator('a')).toHaveCount(0);
        await expect(page.locator('#gig-heading')).toBeHidden();
        if (path === '/') await expect(page.locator('[data-contact-dates]')).toHaveAttribute('href', '#show-news');
        await expect(page.locator('#concert-fixture-two [data-gig-phase]')).toHaveText('Cancelled');
    });
}
test.describe('without scripts', () => {
    test.use({ javaScriptEnabled: false });
    test('static facts remain and stale ticket actions are inert', async ({ page }) => {
        await visit(page, '/');
        await expect(page.locator('#concert-fixture-one h3')).toBeVisible();
        await expect(page.locator('[data-concert] a, [data-concert] button:visible')).toHaveCount(0);
    });
});

for (const [width, path] of [[390, '/qr/'], [1366, '/']]) {
    test('downloaded calendar keeps the new date and admission at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.clock.setFixedTime(new Date('2030-07-12T17:00:00-05:00'));
        await page.addInitScript(() => {
            window.copies = [];
            Object.defineProperty(navigator, 'clipboard', { value: {
                writeText: async value => { window.copies.push(value); }
            } });
        });
        const show = { ...list[2], admission: 'All ages, free' };
        await page.route(url => url.pathname === path, route => route.fulfill({ contentType: 'text/html',
            body: render(fs.readFileSync('.' + path + 'index.html', 'utf8'), [show]) }));
        await page.goto(path);
        const link = page.getByRole('link', { name: /Add to calendar for New date/ });
        await expect(link).toBeVisible();
        expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
        const pending = page.waitForEvent('download');
        await link.press('Enter');
        const file = await pending;
        expect(file.suggestedFilename()).toBe('fixture-three.ics');
        const event = fs.readFileSync(await file.path(), 'utf8').replace(/\r\n /g, '');
        expect(event).toContain('Admission: All ages\\, free');
        expect(event).toMatch(/Rescheduled from .*Jul 10/);
        expect(event).toContain('DTSTART:20300713T000000Z');
        expect(event).toContain('DTEND:20300713T020000Z');
        expect(event.split('DESCRIPTION:')[1].split('\r\n')[0].split('\\n'))
            .toContainEqual(expect.stringMatching(/^End time: .*Jul 12.*9:00 PM CDT$/));
        expect(event).not.toContain('tickets.invalid');
        // The calendar, ride address and public link must all refer to this same rescheduled gig.
        await page.getByRole('button', { name: /^Copy address for New date/ }).press('Enter');
        await page.getByRole('button', { name: /^Copy link for New date/ }).press('Enter');
        const [address, url] = await page.evaluate(() => window.copies);
        expect(address).toBe(show.address);
        expect(event.split('\r\n').find(line => line.startsWith('LOCATION:')).replaceAll('\\,', ','))
            .toBe('LOCATION:' + show.venue + ', ' + address);
        expect(url).toBe(new URL('/#concert-' + show.id, 'https://stalemate.band').href);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        // Leave with interception still active so late page requests cannot
        // race route teardown. The downloaded event must survive navigation.
        await page.goto('about:blank');
        expect(await file.failure()).toBeNull();
        expect(fs.readFileSync(await file.path(), 'utf8').replace(/\r\n /g, '')).toBe(event);
    });
}

for (const [width, path] of [[390, '/qr/'], [1366, '/']]) {
    test('copy only the public street address at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.clock.setFixedTime(new Date('2030-07-12T18:00:00-05:00'));
        await page.addInitScript(() => {
            window.writes = [];
            Object.defineProperty(navigator, 'clipboard', { value: {
                writeText: async value => {
                    window.writes.push(value);
                    if (window.writes.length > 1) throw new Error('Denied');
                }
            } });
        });
        await visit(page, path);
        const card = page.locator('#concert-fixture-three');
        const copy = card.getByRole('button', { name: /^Copy address for New date.*Example Hall/ });
        await expect(copy).toBeVisible();
        await expect(page.locator('#concert-fixture-two [data-copy-address]')).toHaveCount(0);
        expect((await copy.boundingBox()).height).toBeGreaterThanOrEqual(44);
        expect(await page.evaluate(() => window.writes)).toEqual([]);
        await copy.press('Enter');
        await expect(card.getByRole('status')).toHaveText('Address copied.');
        await expect(copy).toBeFocused();
        await page.clock.setFixedTime(new Date('2030-07-12T19:01:00-05:00'));
        await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
        await copy.press('Enter');
        const manual = card.getByRole('textbox', { name: /Address for New date/ });
        await expect(manual).toHaveValue(gig.address);
        await expect(manual).toBeFocused();
        expect(await manual.evaluate(el => el.readOnly && el.selectionEnd - el.selectionStart === el.value.length)).toBe(true);
        expect(await page.evaluate(() => window.writes)).toEqual([gig.address, gig.address]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        await page.clock.setFixedTime(new Date('2030-07-12T21:00:00-05:00'));
        await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
        await expect(copy).toHaveCount(0);
        await expect(manual).toHaveCount(0);
        await expect(card.getByRole('button', { name: /^Copy link/ })).toBeVisible();
    });
}

test('late address rejection cannot replace newer show-link feedback', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2030-07-12T18:00:00-05:00'));
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', { value: {
            writeText: value => value.startsWith('https://') ? Promise.resolve() :
                new Promise((_, reject) => { window.denyAddress = reject; })
        } });
    });
    await visit(page, '/');
    const card = page.locator('#concert-fixture-one');
    await card.getByRole('button', { name: /^Copy address/ }).press('Enter');
    await expect(card.getByRole('status')).toHaveText('Copying address…');
    await card.getByRole('button', { name: /^Copy link/ }).press('Enter');
    await expect(card.getByRole('status')).toHaveText('Show link copied.');
    await page.evaluate(() => window.denyAddress(new Error('Denied')));
    await expect(card.locator('[data-copy-address]')).not.toHaveAttribute('aria-disabled', 'true');
    await expect(card.getByRole('status')).toHaveText('Show link copied.');
    await expect(card.getByRole('textbox')).toHaveCount(0);
});

test('manual copy can be selected again and dismissed from the keyboard', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2030-07-12T18:00:00-05:00'));
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
    await visit(page, '/');
    const card = page.locator('#concert-fixture-one');
    for (const label of [/^Copy address/, /^Copy link/]) {
        const button = card.getByRole('button', { name: label });
        await button.press('Enter');
        const field = card.getByRole('textbox');
        await expect(field).toBeFocused();
        await button.focus();
        await field.focus();
        expect(await field.evaluate(el => el.readOnly && el.selectionEnd - el.selectionStart === el.value.length)).toBe(true);
        await field.press('Escape');
        await expect(field).toHaveCount(0);
        await expect(button).toBeFocused();
    }
});

test('pending copy expires with a show and cannot override the archived copy', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2030-07-12T20:59:59-05:00'));
    await page.addInitScript(() => {
        window.pending = [];
        Object.defineProperty(navigator, 'clipboard', { value: {
            writeText: () => new Promise(resolve => window.pending.push(resolve))
        } });
    });
    await visit(page, '/');
    const card = page.locator('#concert-fixture-three');
    const copy = card.getByRole('button', { name: /^Copy link/ });
    await copy.press('Enter');
    await page.clock.setFixedTime(new Date('2030-07-12T21:00:01-05:00'));
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    await expect(card.getByRole('status')).toBeEmpty();
    await expect(copy).not.toHaveAttribute('aria-disabled', 'true');
    await copy.press('Enter');
    await page.evaluate(() => window.pending[0]());
    await expect(copy).toHaveAttribute('aria-disabled', 'true');
    await expect(card.getByRole('status')).toHaveText('Copying show link…');
    await page.evaluate(() => window.pending[1]());
    await expect(card.getByRole('status')).toHaveText('Show link copied.');
});

test('expiring a manual copy keeps keyboard focus on the archived show', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2030-07-12T20:59:59-05:00'));
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
    await visit(page, '/');
    const card = page.locator('#concert-fixture-three');
    await card.getByRole('button', { name: /^Copy link/ }).press('Enter');
    await expect(card.getByRole('textbox')).toBeFocused();
    await page.clock.setFixedTime(new Date('2030-07-12T21:00:01-05:00'));
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    await expect(card.getByRole('status')).toBeEmpty();
    await expect(card).toBeFocused();
});

for (const [width, path] of [[390, '/qr/'], [1366, '/']]) {
    test('venue directions keep manual selection across set start at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.clock.setFixedTime(new Date('2030-07-12T18:59:59-05:00'));
        await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
        const moved = { ...list[2], venue: 'Hall & Stage', address: '220 Example Rd #4, Example, TX' };
        await visit(page, path, [gig, moved]);
        const card = page.locator('#concert-fixture-three');
        const copy = card.getByRole('button', { name: /^Copy address/ });
        await copy.press('Enter');
        const field = card.getByRole('textbox', { name: /Address for New date/ });
        await expect(field).toBeFocused();
        await page.clock.setFixedTime(new Date('2030-07-12T19:00:00-05:00'));
        await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
        await expect(card.locator('[data-gig-phase]')).toHaveText('Set in progress');
        await expect(card.locator('details, [download]')).toHaveCount(0);
        await expect(field).toBeFocused();
        await expect(field).toHaveValue(moved.address);
        expect(await field.evaluate(el => [el.selectionStart, el.selectionEnd])).toEqual([0, moved.address.length]);
        await field.press('Escape');
        await expect(copy).toBeFocused();
        const directions = card.getByRole('link', { name: /^Directions for New date/ });
        const map = new URL(await directions.getAttribute('href'));
        expect(map.searchParams.get('destination')).toBe(moved.venue + ', ' + moved.address);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        await page.goto('about:blank');
    });
}

test('venue directions keep a pending copy across set start', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2030-07-12T18:59:59-05:00'));
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: {
        writeText: () => new Promise(resolve => { window.finishAddress = resolve; })
    } }));
    await visit(page, '/');
    const card = page.locator('#concert-fixture-one');
    const copy = card.getByRole('button', { name: /^Copy address/ });
    await copy.press('Enter');
    await expect(copy).toHaveAttribute('aria-disabled', 'true');
    await page.clock.setFixedTime(new Date('2030-07-12T19:00:00-05:00'));
    await page.evaluate(() => {
        window.dispatchEvent(new Event('pageshow'));
        window.finishAddress();
    });
    await expect(card.getByRole('status')).toHaveText('Address copied.');
    await expect(copy).toBeFocused();
    await expect(copy).not.toHaveAttribute('aria-disabled', 'true');
    await page.goto('about:blank');
});
