const { readFileSync } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { test, expect, devices } = require('@playwright/test');
const { DEFAULT_LESSON } = require('../../r/45662413410ed051/bob-ross.js');
const { hangoutRelayWsBase } = require('../../scripts/lib/e2e-test-server.cjs');

const lobby = '/r/45662413410ed051/lobby/';
const fixture = path.join(__dirname, 'support/fake-youtube.js');
const youtube = 'https://www.youtube.com';
const normalPhone = { width: 393, height: 852 };
const shortPhone = { width: 320, height: 568 };
const shortLandscape = { width: 667, height: 375 };
const frameSelector = '[data-act-player] > iframe';

async function visitor(context, baseURL, relay, nickname, { loaderErrors = false } = {}) {
    const loader = loaderErrors ? [fixture, path.join(__dirname, 'support/fake-youtube-loader.js')]
        .map(file => readFileSync(file, 'utf8')).join('\n') : null;
    const origin = new URL(baseURL).origin;
    await context.addInitScript(() => { window.__ytKeepIframe = true; });
    await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === origin) return route.continue();
        if (url.origin === youtube && url.pathname === '/iframe_api') {
            return route.fulfill(loader ? { body: loader, contentType: 'text/javascript' }
                : { path: fixture, contentType: 'text/javascript' });
        }
        if (url.origin === youtube && url.pathname.startsWith('/embed/')) {
            return route.fulfill({ body: '<!doctype html><title>Offline player</title>', contentType: 'text/html' });
        }
        return route.abort();
    });
    const page = await context.newPage();
    await page.goto(lobby + '?preview=local-preview-key-0001&relay=' + encodeURIComponent(relay));
    await page.getByRole('textbox', { name: 'Your nickname' }).fill(nickname);
    await page.locator('[data-enter]').click();
    await expect(page.locator('[data-connection]')).toHaveText('Connected');
    return page;
}

test('a protected Watch Together room keeps video and chat available on short phones', async ({ browser, browserName, baseURL }) => {
    const relay = hangoutRelayWsBase(baseURL, 'protected-watch-stage-' + randomUUID());
    const phone = browserName === 'webkit' ? devices['iPhone SE (3rd gen)'] : devices['Pixel 5'];
    const hostContext = await browser.newContext({ ...phone, viewport: shortPhone });
    const guestContext = await browser.newContext({ ...phone, viewport: shortLandscape });
    try {
        const host = await visitor(hostContext, baseURL, relay, 'ProtectedWatchHost');
        await host.locator('.phonetabs [data-show="rooms"]').tap();
        await host.locator('[data-start="watch"]').tap();
        await expect(host.locator('[data-chat-context]')).toHaveText(/^#watch-/);
        const channel = await host.locator('[data-chat-context]').textContent();
        const skip = host.locator('[data-entry-skip]');
        if (await skip.isVisible()) await skip.tap();

        const input = host.getByRole('textbox', { name: 'YouTube URL' });
        await expect(input).toBeInViewport({ ratio: 1 });
        await expect(host.getByRole('button', { name: 'Play video', exact: true })).toBeInViewport({ ratio: 1 });
        await input.fill('https://youtu.be/oh5p5f5_-7A');
        await input.press('Enter');
        await expect(host.locator(frameSelector)).toHaveAttribute('data-state', 'playing');

        const guest = await visitor(guestContext, baseURL, relay, 'ProtectedWatchGuest');
        await guest.locator('.phonetabs [data-show="rooms"]').tap();
        await guest.locator('[data-roomlist] button').filter({ hasText: channel }).tap();
        const guestSkip = guest.locator('[data-entry-skip]');
        if (await guestSkip.isVisible()) await guestSkip.tap();
        const iframe = guest.locator(frameSelector);
        await expect(iframe).toHaveAttribute('data-video-id', 'oh5p5f5_-7A');
        await expect(iframe).toBeInViewport({ ratio: .8 });
        const chat = guest.getByRole('button', { name: 'Show room chat', exact: true });
        await chat.tap();
        const composer = guest.getByRole('textbox', { name: 'Message', exact: true });
        await composer.fill('Still here');
        await guest.getByRole('button', { name: 'Back to video', exact: true }).tap();
        await expect(iframe).toBeInViewport({ ratio: .8 });
        await chat.tap();
        await expect(composer).toHaveValue('Still here');
    } finally {
        await Promise.all([guestContext.close(), hostContext.close()]);
    }
});
const playing = page => page.evaluate(() => window.__lobbyRoom.state.room.video?.playing);
const position = page => page.evaluate(() => window.__ytLog.at(-1).getCurrentTime());

async function expectFullPlayer(page, button, testInfo, label) {
    const iframe = page.locator(frameSelector);
    const geometry = await iframe.evaluate(frame => {
        const size = element => {
            const { width, height } = element.getBoundingClientRect();
            return { width, height };
        };
        return { viewport: { width: innerWidth, height: innerHeight }, stage: size(frame.closest('[data-activity]')), player: size(frame) };
    });
    await testInfo.attach(label + ' layout', { body: JSON.stringify(geometry), contentType: 'application/json' });
    await expect(iframe).toBeInViewport({ ratio: 1 });
    await expect(button).toBeInViewport({ ratio: 1 });
    expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await expect.poll(() => iframe.evaluate(frame => {
        const box = frame.getBoundingClientRect();
        const center = box.left + box.width / 2;
        return {
            minimum: Math.min(box.width, box.height) >= 200,
            unobscured: [box.top + 2, box.bottom - 2].every(y => document.elementFromPoint(center, y) === frame),
            horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth
        };
    })).toEqual({ minimum: true, unobscured: true, horizontalOverflow: false });
}

for (const { kind, title, expandLabel, backToActivity, videoId } of [
    { kind: 'watch', title: 'Watch Together', expandLabel: 'Expand video', backToActivity: 'Back to video', videoId: 'oh5p5f5_-7A' },
    { kind: 'bobross', title: 'Paint Along', expandLabel: 'Expand lesson', backToActivity: 'Back to lesson', videoId: DEFAULT_LESSON.id }
]) {
    test(`${title} expands the same player on a short phone and preserves the room`, async ({ browser, browserName, baseURL }, testInfo) => {
        const relay = hangoutRelayWsBase(baseURL, 'video-expand-' + randomUUID());
        const device = browserName === 'webkit' ? devices['iPhone SE (3rd gen)'] : devices['Pixel 5'];
        const hostContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        const guestContext = await browser.newContext({ ...device, viewport: normalPhone });
        try {
            const host = await visitor(hostContext, baseURL, relay, 'VideoExpansionHost');
            await host.locator(`[data-start="${kind}"]`).click();
            await expect.poll(() => host.evaluate(() => window.__lobby.active)).toMatch(new RegExp('^#' + kind + '-'));
            const channel = await host.evaluate(() => window.__lobby.active);
            if (kind === 'watch') {
                const url = host.getByRole('textbox', { name: 'YouTube URL' });
                await url.fill('https://youtu.be/' + videoId);
                await url.press('Enter');
            }
            await expect(host.locator(frameSelector)).toHaveAttribute('data-state', 'playing');
            await expect(host.locator('[data-fullscreen]')).not.toHaveAccessibleName(expandLabel);

            const guest = await visitor(guestContext, baseURL, relay, 'VideoExpansionGuest');
            await guest.locator('.phonetabs [data-show="rooms"]').tap();
            await guest.locator('[data-roomlist] button').filter({ hasText: channel }).tap();
            const iframe = guest.locator(frameSelector);
            await expect(iframe).toHaveAttribute('data-video-id', videoId);
            await expect(iframe).toHaveAttribute('data-state', 'playing');
            const expand = guest.locator('[data-fullscreen]');
            await expect(expand).not.toHaveAccessibleName(expandLabel);
            await expect.poll(() => iframe.evaluate(frame => {
                const { width, height } = frame.getBoundingClientRect();
                return Math.min(width, height);
            })).toBeGreaterThanOrEqual(200);

            const draft = 'A draft to keep while the video is expanded';
            const showChat = guest.getByRole('button', { name: 'Show room chat', exact: true });
            if (await showChat.isVisible()) await showChat.tap();
            const composer = guest.getByRole('textbox', { name: 'Message', exact: true, includeHidden: true });
            await composer.fill(draft);
            const back = guest.getByRole('button', { name: backToActivity, exact: true });
            if (await back.isVisible()) await back.tap();
            await guest.getByRole('button', { name: 'Mute video', exact: true }).tap();
            await iframe.evaluate(frame => {
                window.__videoExpansion = { frame, frameWindow: frame.contentWindow, provider: window.__ytLog.at(-1) };
            });

            await guest.setViewportSize(shortPhone);
            await expect(expand).toHaveAccessibleName(expandLabel);
            await expect(expand).toBeInViewport({ ratio: 1 });
            await expand.press('Enter');
            await expect(expand).toHaveAccessibleName('Back to room');
            await expect(expand).toBeFocused();
            await expectFullPlayer(guest, expand, testInfo, 'Portrait guest');

            await host.evaluate(() => {
                const player = window.__ytLog.at(-1);
                player.pauseVideo();
                player.seekTo(42);
            });
            await expect.poll(() => playing(guest)).toBe(false);
            await expect(iframe).toHaveAttribute('data-state', 'paused');
            await expect.poll(() => position(guest)).toBe(42);

            await expect(guest.getByText('Jump to time', { exact: true })).toBeHidden();
            await host.getByText('Jump to time', { exact: true }).click();
            const jumpTime = host.getByRole('textbox', { name: 'Video time (m:ss or h:mm:ss)', exact: true });
            await jumpTime.fill('1:05');
            await host.getByRole('button', { name: 'Jump for everyone', exact: true }).click();
            await expect.poll(() => position(guest)).toBe(65);
            await expect.poll(() => playing(guest)).toBe(false);
            await expect(iframe).toHaveAttribute('data-state', 'paused');

            await guest.setViewportSize(shortLandscape);
            await expect(expand).toHaveAccessibleName('Back to room');
            await expectFullPlayer(guest, expand, testInfo, 'Landscape guest');
            await host.evaluate(() => window.__ytLog.at(-1).playVideo());
            await expect.poll(() => playing(guest)).toBe(true);
            await expect(iframe).toHaveAttribute('data-state', 'playing');
            await expect.poll(() => position(guest)).toBeGreaterThanOrEqual(65);

            await guest.keyboard.press('Escape');
            await expect(expand).toHaveAccessibleName(expandLabel);
            await expect(expand).toBeFocused();
            await expand.tap();
            await expect(expand).toHaveAccessibleName('Back to room');
            await expand.tap();
            await expect(expand).toHaveAccessibleName(expandLabel);

            await guest.setViewportSize(normalPhone);
            await expect(expand).not.toHaveAccessibleName(expandLabel);
            expect(await iframe.evaluate(frame => {
                const starting = window.__videoExpansion;
                const player = window.__ytLog.at(-1);
                return { sameFrame: starting.frame === frame && starting.frameWindow === frame.contentWindow,
                    samePlayer: starting.provider === player, instances: window.__ytLog.length, muted: player.isMuted() };
            })).toEqual({ sameFrame: true, samePlayer: true, instances: 1, muted: true });
            await expect(guest.locator('[data-chat-context]')).toHaveText(channel);
            await expect(composer).toHaveValue(draft);
            if (await showChat.isVisible()) await showChat.tap();
            await composer.press('Enter');
            await expect(host.locator('[data-buffer]')).toContainText(draft);

            // Host-only source controls may scroll below the video on a short screen.
            await host.setViewportSize(shortPhone);
            const hostExpand = host.locator('[data-fullscreen]');
            await expect(hostExpand).toHaveAccessibleName(expandLabel);
            await hostExpand.press('Enter');
            await expect(hostExpand).toHaveAccessibleName('Back to room');
            await expectFullPlayer(host, hostExpand, testInfo, 'Portrait host');
            const source = kind === 'watch'
                ? host.getByRole('textbox', { name: 'YouTube URL' })
                : host.getByText('Choose a lesson', { exact: true });
            await source.scrollIntoViewIfNeeded();
            await expect(source).toBeInViewport();
            await hostExpand.press('Enter');
            await expect(hostExpand).toHaveAccessibleName(expandLabel);
            await expect(hostExpand).toBeFocused();
            await expect(iframe).toHaveAttribute('data-state', 'playing');
        } finally {
            await Promise.all([hostContext.close(), guestContext.close()]);
        }
    });
}

test('a provider error leaves Back to room available in expanded Paint Along', async ({ browser, browserName, baseURL }) => {
    const relay = hangoutRelayWsBase(baseURL, 'video-expand-error-' + randomUUID());
    const device = browserName === 'webkit' ? devices['iPhone SE (3rd gen)'] : devices['Pixel 5'];
    const context = await browser.newContext({ ...device, viewport: shortPhone });
    try {
        const page = await visitor(context, baseURL, relay, 'ExpandedLessonHost', { loaderErrors: true });
        await page.locator('.phonetabs [data-show="rooms"]').tap();
        await page.locator('[data-start="bobross"]').tap();
        const iframe = page.locator(frameSelector);
        await expect(iframe).toHaveAttribute('data-state', 'playing');
        const jump = page.locator('[data-act-jump]');
        await expect(jump).toBeVisible();
        const channel = await page.locator('[data-chat-context]').textContent();
        const button = page.locator('[data-fullscreen]');
        await expect(button).toHaveAccessibleName('Expand lesson');
        await button.press('Enter');
        await expect(button).toHaveAccessibleName('Back to room');

        await page.evaluate(() => window.__ytLoaderFixture.failCurrent(150));
        await expect(iframe).toHaveCount(0);
        await expect(jump).toBeHidden();
        await expect(page.locator('[data-act-video-status]')).toContainText('doesn’t allow playback inside a room');
        const retry = page.getByRole('button', { name: 'Retry video', exact: true });
        await expect(retry).toBeInViewport({ ratio: 1 });
        await expect(button).toHaveAccessibleName('Back to room');
        await expect(button).toBeFocused();

        await button.press('Enter');
        await expect(button).not.toHaveAccessibleName(/^(Back to room|Expand lesson)$/);
        await expect(await button.isVisible() ? button : page.locator('[data-act-video]')).toBeFocused();
        await expect(page.locator('[data-chat-context]')).toHaveText(channel);
        await expect.poll(() => playing(page)).toBe(true);

        await retry.press('Enter');
        await expect(iframe).toHaveAttribute('data-state', 'playing');
        await expect(button).toHaveAccessibleName('Expand lesson');
        await expect(jump).toBeVisible();

        await jump.locator('summary').press('Enter');
        const time = jump.getByRole('textbox');
        await time.fill('1:05');
        await expect(time).toBeFocused();
        await page.evaluate(() => window.__ytLoaderFixture.failCurrent(150));
        await expect(jump).toBeHidden();
        await expect(retry).toBeFocused();
        await retry.press('Enter');
        await expect(iframe).toHaveAttribute('data-state', 'playing');
        await expect(jump).toBeVisible();
        await expect(time).toHaveValue('1:05');
    } finally {
        await context.close();
    }
});

test('compact landscape hosts see the whole lesson and Watch input at double text size', async ({ browser, browserName, baseURL }) => {
    const relay = hangoutRelayWsBase(baseURL, 'compact-video-' + randomUUID());
    const phone = browserName === 'webkit' ? devices['iPhone SE (3rd gen)'] : devices['Pixel 5'];
    const context = await browser.newContext({ ...phone, viewport: { width: 568, height: 320 } });
    try {
        const page = await visitor(context, baseURL, relay, 'LandscapeHost');
        await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
        for (const kind of ['bobross', 'watch']) {
            await page.locator('.phonetabs [data-show="rooms"]').click();
            await page.locator('[data-start="' + kind + '"]').click();
            const stage = page.locator('[data-activity]');
            if (kind === 'watch') {
                const url = stage.getByRole('textbox', { name: 'YouTube URL' });
                await expect(url).toBeInViewport({ ratio: 1 });
                await expect(stage.locator('[data-act-submit]')).toBeInViewport({ ratio: 1 });
                await url.focus();
                await page.setViewportSize({ width: 568, height: 264 });
                await expect(url).toBeFocused();
                await url.fill('https://youtu.be/oh5p5f5_-7A');
                await expect(url).toBeInViewport({ ratio: 1 });
                await url.press('Enter');
                await page.setViewportSize({ width: 568, height: 320 });
            }
            await expect(page.locator(frameSelector)).toHaveAttribute('data-state', 'playing');
            const player = stage.locator('[data-act-player]');
            for (const height of [320, 324, 330]) {
                await page.setViewportSize({ width: 568, height });
                await expect(player).toBeInViewport({ ratio: 1 });
                const bounds = await player.boundingBox();
                expect(bounds.width).toBeGreaterThanOrEqual(128);
                expect(bounds.height).toBeGreaterThanOrEqual(72);
            }
            await page.setViewportSize({ width: 568, height: 320 });
            await page.locator('[data-leave]').click();
            await expect(stage).toBeHidden();
        }
    } finally {
        await context.close();
    }
});
