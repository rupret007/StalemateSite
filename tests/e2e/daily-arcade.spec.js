const { test, expect } = require('./fixtures');

test.use({ showTime: null, timezoneId: 'Asia/Tokyo', reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
const paths = ['TurdAnoid', 'turdjack', 'turdtris', 'crapeights', 'turdrush',
    'turdrummy', 'chess', 'turdspades', 'turdomania'].map(name => 'play/' + name + '.html');
const card = '[data-arcade-pick]';

test('nine Chicago days offer nine playable games with no automatic navigation', async ({ page, request }) => {
    const pick = page.locator(card);
    await page.clock.setFixedTime(new Date('2026-12-12T19:00:00-06:00'));
    await page.goto('/');
    await expect(pick).toBeVisible();
    for (let day = 0; day <= 9; day++) {
        await page.clock.setFixedTime(new Date(Date.UTC(2026, 11, 13 + day, 1)));
        await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
        const path = paths[day % 9];
        await expect(pick).toHaveAttribute('href', path);
        await expect(pick).toHaveAccessibleName(/Today’s solo pick.*Play now/);
        const box = await pick.boundingBox();
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(390);
        expect((await request.get('/' + path)).status()).toBe(200);
    }
    expect(await page.locator('audio,video').evaluateAll(items => items.every(item => item.paused))).toBe(true);
    await pick.press('Enter');
    await expect(page).toHaveURL(/\/play\/TurdAnoid\.html$/);
});

test('spring and autumn clock changes preserve the pick until local midnight and focus release', async ({ page }) => {
    const pick = page.locator(card);
    for (const [date, start, end] of [['2027-03-14', '-06:00', '-05:00'], ['2027-11-07', '-05:00', '-06:00']]) {
        await page.clock.setFixedTime(new Date(date + 'T00:01:00' + start));
        await page.goto('/');
        await expect(pick).toBeVisible();
        const today = await pick.getAttribute('href');
        await page.clock.setFixedTime(new Date(date + 'T23:59:59' + end));
        await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
        await expect(pick).toHaveAttribute('href', today);
        await pick.focus();
        await page.clock.setFixedTime(new Date(Date.parse(date + 'T23:59:59' + end) + 2000));
        await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
        await expect(pick).toHaveAttribute('href', today);
        await pick.blur();
        await expect(pick).not.toHaveAttribute('href', today);
    }
});

test('local progress reflects a second tab without replacing the chosen goal', async ({ page, context }) => {
    await page.clock.setFixedTime(new Date('2026-12-14T19:00:00-06:00'));
    await page.goto('/');
    const pick = page.locator(card);
    await expect(pick).toHaveAttribute('href', 'play/turdtris.html');
    const other = await context.newPage();
    await other.goto('/');
    await other.waitForFunction(() => !!window.SuiteProgressCore);
    const raw = await other.evaluate(() => {
        const core = window.SuiteProgressCore;
        const saved = core.newState('test-arcade');
        saved.selectedGoal = 'chess-finish';
        saved.progress['tt-lines'] = 6;
        localStorage.setItem(core.KEY, JSON.stringify(saved));
        return JSON.stringify(saved);
    });
    await page.bringToFront();
    await expect(pick).toContainText('Best 6/10');
    await expect(pick).not.toContainText('earned');
    await page.reload();
    await expect(pick).toContainText('Best 6/10');
    expect(await page.evaluate(() => localStorage.getItem(window.SuiteProgressCore.KEY))).toBe(raw);
    await other.evaluate(() => {
        const core = window.SuiteProgressCore;
        const state = core.parse(localStorage.getItem(core.KEY));
        state.earned['tt-lines'] = { source: 'legacy' };
        localStorage.setItem(core.KEY, JSON.stringify(state));
    });
    await expect(pick).toContainText('Line maker badge earned here');
    await other.evaluate(() => localStorage.setItem(window.SuiteProgressCore.KEY, 'bad-data'));
    await expect(pick).not.toContainText('earned');
    await expect(pick).toBeVisible();
    await other.close();
});

test('storage denial leaves the game playable and a missing catalog leaves normal links', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
        configurable: true, get() { throw new Error('blocked'); }
    }));
    await page.goto('/');
    await expect(page.locator(card)).toBeVisible();
    await page.route('**/suite-progress-core.js*', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
    await page.reload();
    await expect(page.locator(card)).toBeHidden();
    await expect(page.locator('a[href="play/#hub-games"]').first()).toBeVisible();
    await expect(page.locator('[data-daily-pick]').first()).toBeVisible();
    expect(errors).toEqual([]);
});

test('a page left open changes picks across Chicago midnight with no navigation', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-12-13T05:59:30Z') });
    await page.goto('/');
    const pick = page.locator(card);
    await expect(pick).toHaveAttribute('href', paths[0]);
    // Voice control needs every visible word in the name. A second copy of
    // the task and badge in the description makes a screen reader say them twice.
    await expect(pick).toHaveAccessibleName('Today’s solo pick Turdanoid Clear a stage in Classic Turdanoid. Badge goal · Wall breaker Play now');
    await expect(pick).toHaveAccessibleDescription('');
    await page.clock.fastForward(61000);
    await expect(pick).toHaveAttribute('href', paths[1]);
    await expect(pick).toHaveAccessibleName('Today’s solo pick Crapjack 21 Finish a settled deal with a positive net result. Badge goal · Beat the dealer Play now');
    await expect(pick).toHaveAccessibleDescription('');
});

const root = 'https://stalemate.band/';
const share = '.daily-share';

test('all nine previews share only the pictured game, never local or incoming data', async ({ page }) => {
    await page.addInitScript(() => {
        window.shares = [];
        Object.defineProperty(navigator, 'share', { value: async data => window.shares.push(data) });
    });
    await page.clock.setFixedTime(new Date('2026-12-12T19:00:00-06:00'));
    await page.goto('/?via=test#unrelated');
    const pick = page.locator(card);
    const action = page.locator(share).getByRole('button');
    const art = pick.locator('img');
    const rows = [0, 2, 1, 3, 8, 4, 7, 5, 6];
    await pick.scrollIntoViewIfNeeded();
    await expect.poll(() => art.evaluate(img => img.naturalHeight)).toBe(2025);
    for (const [i, path] of paths.entries()) {
        await page.clock.setFixedTime(new Date(Date.UTC(2026, 11, 13 + i, 1)));
        await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
        await expect(pick).toHaveAttribute('href', path);
        const title = await pick.locator('strong').textContent();
        await expect(action).toHaveAccessibleName('Share game · ' + title);
        expect((await action.boundingBox()).height).toBeGreaterThanOrEqual(44);
        expect(await art.evaluate(img => img.style.objectPosition.split(' ').pop())).toBe(rows[i] * 12.5 + '%');
        await action.click();
        await expect.poll(() => page.evaluate(() => window.shares.at(-1)))
            .toEqual({ title: title + ' · Stalemate', url: root + path });
        await action.blur();
    }
    expect(await page.evaluate(() => window.shares.length)).toBe(9);
});

test('cancelling native share is quiet and a second attempt can recover manually', async ({ page }) => {
    await page.addInitScript(() => {
        let first = true;
        Object.defineProperty(navigator, 'share', { value: async () => {
            const name = first ? 'AbortError' : 'NotAllowedError';
            first = false;
            throw new DOMException('', name);
        } });
    });
    await page.goto('/');
    const panel = page.locator(share);
    await panel.getByRole('button').press('Enter');
    await expect(panel.locator('input')).toBeHidden();
    await expect(panel.locator('[aria-live]')).toBeEmpty();
    await panel.getByRole('button').press('Enter');
    await expect(panel.getByRole('textbox')).toHaveValue(root + await page.locator(card).getAttribute('href'));
});

test('copy stays with the focused game through midnight and clears stale feedback', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'share', { value: undefined });
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: async url => { window.copied = url; } } });
    });
    await page.clock.setFixedTime(new Date('2026-12-12T23:59:59-06:00'));
    await page.goto('/?room=example#unused');
    const panel = page.locator(share);
    const action = panel.getByRole('button');
    await action.focus();
    await page.clock.setFixedTime(new Date('2026-12-13T00:00:01-06:00'));
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    await action.press('Enter');
    await expect(panel.locator('[aria-live]')).toHaveText('Link copied.');
    expect(await page.evaluate(() => window.copied)).toBe(root + paths[0]);
    await action.blur();
    await expect(panel.locator('[aria-live]')).toBeEmpty();
    await expect(page.locator(card)).toHaveAttribute('href', paths[1]);
});

test('blocked clipboard and failed artwork still allow play and manual copy at 320px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.route('**/arcade-previews.webp*', route => route.abort());
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'share', { value: undefined });
        Object.defineProperty(navigator, 'clipboard', { value: undefined });
    });
    await page.goto('/');
    const panel = page.locator(share);
    await panel.getByRole('button').press('Enter');
    const manual = panel.getByRole('textbox');
    await expect(manual).toBeFocused();
    await expect(manual).toHaveValue(root + await page.locator(card).getAttribute('href'));
    await expect(page.locator(card + ' img')).toBeHidden();
    await expect(page.locator(card)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
