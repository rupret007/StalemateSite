const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { test, expect, devices } = require('@playwright/test');
const { STARTER_EPISODES, DEFAULT_LESSON } = require('../../r/45662413410ed051/bob-ross.js');
const { hangoutRelayWsBase } = require('../../scripts/lib/e2e-test-server.cjs');

const LOBBY = '/r/45662413410ed051/lobby/';
const FAKE_YOUTUBE = path.join(__dirname, 'support/fake-youtube.js');

async function enter(browser, baseURL, relay, nick, device) {
    const context = await browser.newContext({ ...device, baseURL });
    const origin = new URL(baseURL).origin;
    await context.route('**/*', async route => {
        const target = new URL(route.request().url());
        if (target.href === 'https://www.youtube.com/iframe_api') {
            return route.fulfill({ path: FAKE_YOUTUBE, contentType: 'text/javascript' });
        }
        return target.origin === origin ? route.continue() : route.abort();
    });
    try {
        const page = await context.newPage();
        await page.goto(LOBBY + '?preview=local-preview-key-0001&relay=' + encodeURIComponent(relay));
        await page.locator('[data-nick]').fill(nick);
        await page.locator('[data-enter]').click();
        await expect(page.locator('[data-app]')).toBeVisible();
        return page;
    } catch (error) {
        await context.close();
        throw error;
    }
}

async function changeVisibility(page, hidden) {
    await page.evaluate(hidden => {
        if (hidden) {
            Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
            Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        } else {
            delete document.visibilityState;
            delete document.hidden;
        }
        document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
}

async function showActivities(page) {
    const tab = page.locator('.phonetabs [data-show="rooms"]');
    if (await tab.isVisible()) await tab.click();
}

async function joinRoom(page, channel) {
    await showActivities(page);
    await page.locator('[data-roomlist] button').filter({ hasText: channel }).click();
    await expect(page.locator(`[data-tabs] [data-channel-key="${channel}"]`)).toHaveAttribute('aria-selected', 'true');
}

async function expectLesson(page, lesson, playing = true) {
    const player = page.locator('[data-fake-yt]');
    await expect(player).toHaveAttribute('data-video-id', lesson);
    await expect(player).toHaveAttribute('data-state', playing ? 'playing' : 'paused');
    await expect.poll(() => page.evaluate(() => {
        const shared = window.__lobbyRoom.state.room.video;
        return { source: shared?.source.id, playing: shared?.playing };
    })).toEqual({ source: lesson, playing });
}

test('every Paint Along preset changes the shared lesson for a desktop host and phone guest', async ({ browser, browserName, baseURL }) => {
    const relay = hangoutRelayWsBase(baseURL, 'paint-presets-' + randomUUID());
    const visitors = [];
    try {
        const host = await enter(browser, baseURL, relay, 'PresetHost');
        visitors.push(host);
        await showActivities(host);
        await host.locator('[data-start="bobross"]').click();
        await expect.poll(() => host.evaluate(() => window.__lobby.active)).toMatch(/^#bobross-/);
        const channel = await host.evaluate(() => window.__lobby.active);
        await expectLesson(host, DEFAULT_LESSON.id);

        const phone = browserName === 'webkit' ? devices['iPhone 15'] : devices['Pixel 5'];
        const guest = await enter(browser, baseURL, relay, 'PresetGuest', phone);
        visitors.push(guest);
        await joinRoom(guest, channel);
        await expectLesson(guest, DEFAULT_LESSON.id);
        const picker = host.getByText('Choose a lesson', { exact: true });
        const buttons = host.locator('[data-bob-picks] button');
        await expect(buttons).toHaveCount(STARTER_EPISODES.length);

        // Check the default via its own button after choosing the other
        // presets, so every click must change the source on both pages.
        const inOrder = [...STARTER_EPISODES.slice(1), DEFAULT_LESSON];
        await changeVisibility(guest, true);
        for (const episode of inOrder) {
            await test.step(episode.title, async () => {
                await picker.click();
                const choice = buttons.filter({ hasText: episode.title });
                await expect(choice).toHaveAttribute('data-lesson', episode.id);
                await choice.focus();
                await choice.click();
                await Promise.all([expectLesson(host, episode.id), expectLesson(guest, episode.id)]);
                await expect(choice).toBeHidden();
                await expect(picker).toBeFocused();
                if (episode === inOrder[0]) {
                    // Exercise a rotated phone on return, then restore its original viewport.
                    const { width, height } = guest.viewportSize();
                    await guest.setViewportSize({ width: height, height: width });
                    await changeVisibility(guest, false);
                    await guest.setViewportSize({ width, height });
                    await expectLesson(guest, episode.id);
                }
                console.log(`PAINT PRESET PASS ${browserName} ${browser.version()} ${episode.id} ${episode.title}`);
            });
        }

        // Simulate provider pause and a scrub, then verify that a newly joined
        // guest receives that paused anchor before the host resumes playback.
        const finalLesson = DEFAULT_LESSON.id;
        await host.evaluate(() => window.__ytLog.at(-1).pauseVideo());
        await expectLesson(guest, finalLesson, false);
        await host.evaluate(() => window.__ytLog.at(-1).seekTo(90, true));
        await expect.poll(() => guest.evaluate(() => window.__ytLog.at(-1).getCurrentTime())).toBe(90);
        const late = await enter(browser, baseURL, relay, 'PresetLateGuest', phone);
        visitors.push(late);
        await joinRoom(late, channel);
        await expectLesson(late, finalLesson, false);
        await expect.poll(() => late.evaluate(() => window.__ytLog.at(-1).getCurrentTime())).toBe(90);
        await host.evaluate(() => window.__ytLog.at(-1).playVideo());
        await Promise.all([expectLesson(guest, finalLesson), expectLesson(late, finalLesson)]);
        console.log(`PAINT SHARED STATES PASS ${browserName} ${browser.version()} fresh host/guest, provider pause, scrub to 90, late paused join, resume`);
    } finally {
        await Promise.all(visitors.map(page => page.context().close()));
    }
});

test('Paint Along repeats a step for everyone while a phone can privately catch up', async ({ browser, baseURL }) => {
    const relay = hangoutRelayWsBase(baseURL, 'paint-step-' + randomUUID());
    const host = await enter(browser, baseURL, relay, 'LessonHost');
    let guest;
    try {
        await showActivities(host);
        await host.locator('[data-start="bobross"]').click();
        await expectLesson(host, DEFAULT_LESSON.id);
        const channel = await host.evaluate(() => window.__lobby.active);
        guest = await enter(browser, baseURL, relay, 'LessonGuest', devices['iPhone 13']);
        await joinRoom(guest, channel);
        await expectLesson(guest, DEFAULT_LESSON.id);
        const back = host.getByRole('button', { name: 'Back 10 seconds for everyone' });
        const follow = guest.getByRole('button', { name: 'Sync to room' });
        await expect(guest.locator('[data-lesson-back]')).toBeHidden();
        await expect(host.locator('[data-follow-room]')).toBeHidden();
        for (const page of [host, guest]) {
            await expect(page.locator('[data-lesson-name]')).toHaveText(DEFAULT_LESSON.title);
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        }
        for (const control of [back, follow, host.locator('[data-lesson-toggle]')]) {
            await expect(control).toBeVisible();
            expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(44);
        }
        await host.getByRole('button', { name: 'Pause all', exact: true }).click();
        await expectLesson(guest, DEFAULT_LESSON.id, false);
        // The guest can receive the pause before the host gets its own echo.
        await expectLesson(host, DEFAULT_LESSON.id, false);
        await host.evaluate(() => window.__ytLog.at(-1).seekTo(45, true));
        const position = page => page.evaluate(() => window.__ytLog.at(-1).getCurrentTime());
        await expect.poll(() => position(guest)).toBe(45);
        await back.click();
        await expect.poll(() => position(guest)).toBe(35);
        await expect(guest.locator('[data-lesson-state]')).toHaveText('Room paused');
        await guest.evaluate(() => window.__ytLog.at(-1).seekTo(4, true));
        await follow.tap();
        await expect.poll(() => position(guest)).toBe(35);
        expect(await position(host)).toBe(35);
        await expectLesson(guest, DEFAULT_LESSON.id, false);
        await host.getByRole('button', { name: 'Resume all', exact: true }).click();
        await expectLesson(guest, DEFAULT_LESSON.id);
        await expect(guest.locator('[data-lesson-state]')).toHaveText('Room playing');
    } finally {
        await guest?.context().close();
        await host.context().close();
    }
});

test('Watch Together starts at the chosen moment, admits a late guest and keeps guest sync local', async ({ browser, baseURL }) => {
    const relay = hangoutRelayWsBase(baseURL, 'watch-step-' + randomUUID());
    const host = await enter(browser, baseURL, relay, 'WatchHost', { ...devices['iPhone 13'], viewport: { width: 390, height: 844 } });
    let guest;
    try {
        await showActivities(host);
        await host.locator('[data-start="watch"]').click();
        const field = host.locator('[data-act-url]');
        const start = host.locator('[data-watch-start]');
        await expect(host.locator('[data-watch-guide]')).toBeVisible();
        const url = new URL('/oh5p5f5_-7A?t=1m15s', 'https://youtu.be');
        await field.fill(url.href);
        await expect(start).toHaveText('Start everyone at 1:15');
        expect((await start.boundingBox()).height).toBeGreaterThanOrEqual(44);
        await host.locator('[data-act-submit]').tap();
        await expectLesson(host, 'oh5p5f5_-7A');
        await expect(start).toBeHidden();
        const position = page => page.evaluate(() => window.__ytLog.at(-1).getCurrentTime());
        await expect.poll(() => position(host)).toBeGreaterThanOrEqual(74);
        await host.getByRole('button', { name: 'Pause all', exact: true }).tap();
        await expectLesson(host, 'oh5p5f5_-7A', false);
        const paused = await position(host);
        guest = await enter(browser, baseURL, relay, 'WatchGuest');
        await joinRoom(guest, await host.evaluate(() => window.__lobby.active));
        await expect(guest.locator('[data-lesson-state]')).toHaveText('Room paused');
        await expect(guest.locator('[data-act-url]')).toBeHidden();
        await expect(guest.locator('[data-lesson-toggle]')).toBeHidden();
        await changeVisibility(guest, true);
        await host.locator('[data-lesson-back]').tap();
        await expect.poll(() => position(host)).toBeCloseTo(paused - 10, 0);
        await expect.poll(() => position(guest)).toBeCloseTo(paused - 10, 0);
        // A suspended provider restores an old position after the room update.
        await guest.evaluate(() => window.__ytLog.at(-1).seekTo(2, true));
        expect(await position(guest)).toBe(2);
        await changeVisibility(guest, false);
        await expect.poll(() => position(guest)).toBeCloseTo(paused - 10, 0);
        await guest.evaluate(() => window.__ytLog.at(-1).seekTo(2, true));
        await guest.locator('[data-follow-room]').click();
        await expect.poll(() => position(guest)).toBeCloseTo(paused - 10, 0);
        expect(await position(host)).toBeCloseTo(paused - 10, 0);
        await field.fill(new URL('/uj5FE70BcB0?t=90', url).href);
        await start.tap();
        await host.locator('[data-act-submit]').tap();
        await expectLesson(guest, 'uj5FE70BcB0');
        expect(await position(guest)).toBeLessThan(10);
        for (const page of [host, guest]) {
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        }
    } finally {
        await guest?.context().close();
        await host.context().close();
    }
});

test('host browses the catalog while each visitor chooses their own camera view', async ({ browser, baseURL }) => {
    const relay = hangoutRelayWsBase(baseURL, 'catalog-' + randomUUID());
    const host = await enter(browser, baseURL, relay, 'PaintHost', { viewport: { width: 390, height: 844 } });
    let guest;
    try {
        await showActivities(host);
        await host.locator('[data-start="bobross"]').click();
        await expectLesson(host, DEFAULT_LESSON.id);
        guest = await enter(browser, baseURL, relay, 'PaintGuest');
        await joinRoom(guest, await host.evaluate(() => window.__lobby.active));
        await expectLesson(guest, DEFAULT_LESSON.id);
        await expect(guest.locator('[data-paint-lessons]')).toBeHidden();
        await host.getByText('Choose a lesson', { exact: true }).click();
        const search = host.locator('[data-lesson-search]');
        await search.fill('zzz');
        await expect(host.locator('[data-lesson-results]')).toContainText('No matches');
        await search.clear();
        await host.locator('[data-lesson-next]').click();
        await expect(host.locator('[data-lesson-results]')).toContainText('13–24');
        await host.locator('[data-lesson-season]').selectOption('31');
        await search.fill('wilderness way');
        await host.locator('[data-lesson="nJGCVFn57U8"]').click();
        for (const page of [host, guest]) await expectLesson(page, 'nJGCVFn57U8');
        // Isolate the view from device permissions and network timing.
        await host.evaluate(() => {
            const strip = document.querySelector('[data-act-camera-strip]');
            const tiles = strip.querySelector('[data-act-tiles]');
            for (const name of ['You', 'Guest']) {
                const tile = document.createElement('figure');
                tile.className = 'camera-tile';
                tile.innerHTML = '<div class="camera-picture"><video muted playsinline></video></div><figcaption>' + name + '</figcaption>';
                tiles.append(tile);
            }
            strip.hidden = false;
            window.testPlayer = window.__ytLog.at(-1);
            window.testCamera = tiles.querySelector('video');
        });
        await host.getByRole('button', { name: 'Expand lesson' }).click();
        const people = host.locator('[data-stage-people]');
        const player = host.locator('[data-act-player]');
        const cam = host.locator('[data-act-tiles] video').first();
        for (const [width, height] of [[390, 844], [320, 568], [844, 390], [1280, 800]]) {
            await host.setViewportSize({ width, height });
            await expect(people).toBeVisible();
            expect((await people.boundingBox()).height).toBeGreaterThanOrEqual(44);
            expect((await player.boundingBox()).width).toBeGreaterThanOrEqual(200);
            const before = await cam.boundingBox();
            await people.click();
            await expect(people).toHaveAttribute('aria-pressed', 'true');
            expect((await cam.boundingBox()).height).toBeGreaterThan(before.height);
            expect(await host.evaluate(() => window.testPlayer === window.__ytLog.at(-1)
                && window.testCamera === document.querySelector('[data-act-tiles] video')
                && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            await host.locator('[data-stage-media]').click();
        }
        await expect(guest.locator('.stage-switch')).toBeHidden();
        await people.click();
        await host.locator('[data-act-camera-strip]').evaluate(el => { el.hidden = true; });
        await expect(people).toBeHidden();
        await expect(player).toBeVisible();
        await host.keyboard.press('Escape');
        await expect(host.locator('body')).not.toHaveAttribute('data-video-expanded', '');
    } finally {
        await guest?.context().close();
        await host.context().close();
    }
});
