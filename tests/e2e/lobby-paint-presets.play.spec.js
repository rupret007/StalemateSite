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
