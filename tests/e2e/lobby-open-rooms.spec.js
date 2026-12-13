const { mountLobbyCanvas } = require('../support/lobby-canvas-fixture.cjs');
// Open lobby rooms: shared canvas, synced YouTube, 18+ camera gate (two browsers).
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { test, expect } = require('@playwright/test');
const { hangoutRelayWsBase } = require('../../scripts/lib/e2e-test-server.cjs');

const SLUG = '45662413410ed051';
const KEY = 'local-preview-key-0001';
const FAKE_YT = path.join(__dirname, 'support/fake-youtube.js');

test.use({
    permissions: ['camera', 'microphone'],
    launchOptions: { args: [
        '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns',
        // Isolated runners have no non-loopback ICE candidates. Exercise the
        // actual peer connection and track teardown without an external relay.
        ...(process.env.ARCADE_TEST_LOOPBACK === '1' ? ['--allow-loopback-in-peer-connection'] : [])
    ] }
});
test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium carries the lobby open-room suite');
test.describe.configure({ mode: 'serial' });

let relayWs;
test.beforeEach(async ({ baseURL }) => {
    if (process.env.ARCADE_TEST_LOOPBACK === '1') {
        expect(['localhost', '127.0.0.1', '[::1]']).toContain(new URL(baseURL).hostname);
    }
    relayWs = hangoutRelayWsBase(baseURL, `activities-${randomUUID()}`);
});

const lobbyUrl = () => `/r/${SLUG}/lobby/?preview=${KEY}&relay=${encodeURIComponent(relayWs)}`;

async function fan(browser, nick, canvas = false, preparePage) {
    const ctx = await browser.newContext({ permissions: ['camera', 'microphone'] });
    await ctx.route(/youtube\.com|ytimg|googlevideo/, (route) => route.abort());
    await ctx.route('https://www.youtube.com/iframe_api', (route) => route.fulfill({ path: FAKE_YT, contentType: 'text/javascript' }));
    const page = await ctx.newPage();
    if (canvas) await mountLobbyCanvas(page);
    if (preparePage) await preparePage(page);
    await page.goto(lobbyUrl());
    await page.fill('[data-nick]', nick);
    await page.click('[data-enter]');
    await expect(page.locator('[data-app]')).toBeVisible();
    return page;
}

async function drawOnCanvas(page) {
    await page.locator('[data-act-canvas]').scrollIntoViewIfNeeded();
    const box = await page.locator('[data-act-canvas]').boundingBox();
    await page.mouse.move(box.x + 30, box.y + 30);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) await page.mouse.move(box.x + 30 + i * 25, box.y + 30 + i * 12);
    await page.mouse.up();
}

test('Paint Along canvas fixture: strokes sync between two browsers; clear is host-only', async ({ browser }) => {
    const host = await fan(browser, 'ArtHost', true);
    const guest = await fan(browser, 'ArtGuest', true);
    const guestErrors = [];
    guest.on('pageerror', (e) => guestErrors.push(e));

    await host.click('[data-start="bobross"]');
    await expect(host.locator('[data-act-canvas]')).toBeVisible();
    const room = await host.evaluate(() => window.__lobby.active);
    await guest.evaluate((r) => window.__lobby.cmd('join', [r]), room);
    await guest.click('[data-show="chat"]');
    await expect(guest.locator('[data-act-canvas]')).toBeVisible();
    await expect.poll(() => guest.evaluate(() => window.__lobbyRoom?.state?.ch)).toBeTruthy();
    await guest.evaluate(() => {
        window.__lobby.ws.send(JSON.stringify({
            t: 'act', ch: window.__lobby.active, kind: 'stroke',
            stroke: { id: 't1', color: '#009ee8', size: 8, pts: [[0.2, 0.2], [0.5, 0.5], [0.7, 0.3]] }
        }));
    });
    await drawOnCanvas(guest);
    await expect.poll(() => host.evaluate(() => window.__lobbyRoom?.state?.room?.strokes?.length || 0)).toBeGreaterThan(1);

    const strokeId = await guest.evaluate(() => {
        const strokes = window.__lobbyRoom.state.room.strokes;
        const drawn = strokes.find((s) => s.id.startsWith('s'));
        return (drawn || strokes.at(-1)).id;
    });
    const hostPts = await host.evaluate((id) => window.__lobbyRoom.state.room.strokes.find((s) => s.id === id).pts.length, strokeId);
    const guestPts = await guest.evaluate((id) => window.__lobbyRoom.state.room.strokes.find((s) => s.id === id).pts.length, strokeId);
    expect(guestPts).toBe(hostPts);
    expect(guestErrors).toEqual([]);

    const camOn = (ch) => window.__lobby.ws.send(JSON.stringify({ t: 'cam', ch, on: true, adult18: true }));
    await Promise.all([host.evaluate(camOn, room), guest.evaluate(camOn, room)]);
    await expect.poll(() => host.evaluate(() => window.__lobbyRoom.state.pcs.size)).toBe(1);
    await expect.poll(() => guest.evaluate(() => window.__lobbyRoom.state.pcs.size)).toBe(1);
    await expect.poll(() => host.evaluate(() => [...window.__lobbyRoom.state.pcs.values()][0]?.pc?.signalingState)).toBe('stable');
    await expect.poll(() => guest.evaluate(() => [...window.__lobbyRoom.state.pcs.values()][0]?.pc?.signalingState)).toBe('stable');

    await expect(guest.locator('[data-act-clear]')).toBeHidden();
    await expect.poll(() => host.evaluate(() => window.__lobbyRoom.state.room.strokes.length)).toBeGreaterThan(0);
    await host.click('[data-act-clear]');
    await expect.poll(() => guest.evaluate(() => window.__lobbyRoom.state.room.strokes.length)).toBe(0);
    await host.context().close();
    await guest.context().close();
});

test('watch room: the empty stage leaves the phone host’s form and the guest’s waiting message in view', async ({ browser }) => {
    const host = await fan(browser, 'FirstWatchHost');
    const guest = await fan(browser, 'FirstWatchGuest');
    try {
        await Promise.all([host, guest].map(page => page.setViewportSize({ width: 375, height: 667 })));
        await host.locator('.phonetabs [data-show="rooms"]').click();
        await host.locator('[data-start="watch"]').click();
        const input = host.getByRole('textbox', { name: 'YouTube URL' });
        await expect(input).toBeInViewport({ ratio: 1 });
        await expect(host.locator('.yt-wrap')).toBeHidden();

        const room = await host.evaluate(() => window.__lobby.active);
        await guest.locator('.phonetabs [data-show="rooms"]').click();
        await guest.locator('[data-roomlist] button').filter({ hasText: room }).click();
        const waiting = guest.getByText('Waiting for the host to choose a video.');
        await expect(waiting).toBeInViewport({ ratio: 1 });
        await expect(guest.locator('.yt-wrap')).toBeHidden();
        await expect(guest.getByRole('textbox', { name: 'YouTube URL' })).toBeHidden();

        await input.fill('https://youtu.be/oh5p5f5_-7A');
        await host.getByRole('button', { name: 'Play video', exact: true }).click();
        await expect(waiting).toBeHidden();
        await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
        await expect(host.getByRole('button', { name: 'Switch video', exact: true })).toBeVisible();
    } finally {
        await Promise.all([host.context().close(), guest.context().close()]);
    }
});

test('watch links wait for confirmation and stay out of a different room', async ({ browser }) => {
    let publish;
    const host = await fan(browser, 'LinkRecoveryHost', false, page =>
        page.routeWebSocket(url => url.pathname.endsWith('/lobby'), socket => {
            const server = socket.connectToServer();
            socket.onMessage(raw => {
                const message = JSON.parse(String(raw));
                if (message.t === 'act' && message.kind === 'video') publish = () => server.send(raw);
                else server.send(raw);
            });
        }));
    try {
        await host.setViewportSize({ width: 375, height: 667 });
        await host.locator('.phonetabs [data-show="rooms"]').click();
        await host.getByRole('button', { name: 'Choose an activity', exact: true }).click();
        await host.getByRole('button', { name: /^Watch together/ }).click();
        const input = host.getByRole('textbox', { name: 'YouTube URL' });
        const link = 'https://youtu.be/oh5p5f5_-7A';
        await input.fill(link);
        await input.press('Enter');
        await expect.poll(() => typeof publish).toBe('function');
        await expect(input).toHaveValue(link);
        await expect(host.locator('[data-fake-yt]')).toHaveCount(0);

        const nextLink = 'https://youtu.be/1gmiiHjw1IM';
        await input.fill(nextLink);
        publish();
        await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', 'oh5p5f5_-7A');
        await expect(input).toHaveValue(nextLink);
        publish = undefined;
        await input.press('Enter');
        await expect.poll(() => typeof publish).toBe('function');
        await expect(input).toHaveValue(nextLink);
        publish();
        await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', '1gmiiHjw1IM');
        await expect(input).toHaveValue('');

        await input.fill('https://example.com/other');
        await input.press('Enter');
        await expect(input).toHaveJSProperty('validationMessage', 'Enter a YouTube video link or video ID.');

        await host.evaluate(() => window.__lobby.cmd('join', ['#watch-new-link']));
        await expect(host.locator('[data-chat-context]')).toHaveText('#watch-new-link');
        await expect(input).toBeVisible();
        await expect(input).toHaveValue('');
        await expect(input).toHaveJSProperty('validationMessage', '');
    } finally { await host.context().close(); }
});

test('watch room: host loads YouTube and guest stays in sync', async ({ browser }) => {
    const host = await fan(browser, 'WatchHost');
    await host.click('[data-start="watch"]');
    await host.fill('[data-act-url]', 'https://youtu.be/oh5p5f5_-7A');
    await host.press('[data-act-url]', 'Enter');
    const room = await host.evaluate(() => window.__lobby.active);
    const guest = await fan(browser, 'WatchGuest');
    await guest.evaluate((r) => window.__lobby.cmd('join', [r]), room);
    await guest.click('[data-show="chat"]');
    await expect.poll(() => guest.evaluate(() => window.__lobbyRoom.state.room.video?.source?.id)).toBe('oh5p5f5_-7A');
    await Promise.all([host, guest].map(async (page) => {
        await expect(page.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', 'oh5p5f5_-7A');
        await expect(page.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    }));
    const drift = async () => {
        const samples = await Promise.all([host, guest].map((page) => page.evaluate(() => ({
            position: window.__ytLog[0].getCurrentTime(),
            playing: window.__ytLog[0].getPlayerState() === 1,
            at: performance.timeOrigin + performance.now()
        }))));
        if (samples.some((sample) => !sample.playing)) return Infinity;
        // Page evaluations can complete at different times under CI load.
        // Compare both playing positions at one instant, not two wall times.
        const at = Math.max(...samples.map((sample) => sample.at));
        const [h, g] = samples.map((sample) => sample.position + (at - sample.at) / 1000);
        return Math.abs(h - g);
    };
    // The production player corrects drift every two seconds. Keep the same
    // 1.5s requirement and the existing 5s expectation budget for convergence.
    await expect.poll(drift).toBeLessThan(1.5);
    await host.context().close();
    await guest.context().close();
});

test('watch camera ends locally and for room guests when the browser removes access', async ({ browser }) => {
    const host = await fan(browser, 'CameraEndHost');
    const guest = await fan(browser, 'CameraEndGuest');
    try {
        await host.setViewportSize({ width: 375, height: 667 });
        await host.locator('.phonetabs [data-show="rooms"]').click();
        await host.locator('[data-start="watch"]').click();
        await expect(host.locator('[data-chat-context]')).toHaveText(/^#watch-/);
        const channel = await host.evaluate(() => window.__lobby.active);
        await guest.evaluate(room => window.__lobby.cmd('join', [room]), channel);
        await expect(guest.locator('[data-chat-context]')).toHaveText(channel);
        const hostCamera = () => guest.evaluate(room => Boolean(window.__lobby.chans.get(room)?.names.find(person => person.nick === 'CameraEndHost')?.cam), channel);
        const enableCamera = async page => {
            await page.locator('[data-cam]').click();
            await page.locator('[data-adult]').check();
            await page.locator('[data-cam-yes]').click();
            await expect.poll(() => page.evaluate(() => window.__lobbyRoom.state.stream?.getVideoTracks()[0]?.readyState)).toBe('live');
        };

        const camera = host.locator('[data-cam]');
        await enableCamera(host);
        await expect.poll(hostCamera).toBe(true);
        await expect(host.locator('[data-camera-key="self"]')).toBeVisible();
        await enableCamera(guest);
        const guestId = await guest.evaluate(() => window.__lobby.selfId);
        const incoming = host.locator(`[data-camera-key="${guestId}"]`);
        await expect(incoming).toBeVisible();
        await expect.poll(() => host.evaluate(id => window.__lobbyRoom.state.pcs.get(id)?.pc.connectionState, guestId)).toBe('connected');
        const incomingConnection = await host.evaluateHandle(id => window.__lobbyRoom.state.pcs.get(id).pc, guestId);

        await host.evaluate(() => {
            const track = window.__lobbyRoom.state.stream.getVideoTracks()[0];
            // stop() alone does not emit the ended event that permission loss emits.
            track.stop();
            track.dispatchEvent(new Event('ended'));
        });
        await expect(camera).toHaveAttribute('aria-pressed', 'false');
        await expect(host.locator('[data-act-relay-status]')).toContainText('Camera stopped');
        await expect(host.locator('[data-camera-key="self"]')).toHaveCount(0);
        await expect.poll(hostCamera).toBe(false);
        await expect(incoming).toBeVisible();
        expect(await incomingConnection.evaluate((pc, id) => window.__lobbyRoom.state.pcs.get(id)?.pc === pc && pc.connectionState === 'connected', guestId)).toBe(true);
        expect(await host.evaluate(() => window.__lobbyRoom.state.stream)).toBeNull();

        await enableCamera(host);
        await expect(host.locator('[data-act-relay-status]')).toBeEmpty();
        const retired = await host.evaluateHandle(() => window.__lobbyRoom.state.stream.getVideoTracks()[0]);
        await host.evaluate(() => window.__lobby.cmd('join', ['#watch-replacement-camera']));
        await expect(host.locator('[data-chat-context]')).toHaveText('#watch-replacement-camera');
        await enableCamera(host);
        await retired.evaluate(track => track.dispatchEvent(new Event('ended')));
        await expect(camera).toHaveAttribute('aria-pressed', 'true');
        await expect(host.locator('[data-camera-key="self"]')).toBeVisible();
    } finally { await Promise.all([host.context().close(), guest.context().close()]); }
});

test('watch source changes wait for one player and a canceled room cannot start late playback', async ({ browser }) => {
    const host = await fan(browser, 'DelayedWatchHost');
    let guest, releaseApi;
    const blocked = new Promise((resolve) => { releaseApi = resolve; });
    let apiRequested = false;
    await host.route('https://www.youtube.com/iframe_api', async (route) => {
        apiRequested = true;
        await blocked;
        await route.fulfill({ path: FAKE_YT, contentType: 'text/javascript' });
    });
    try {
        await host.click('[data-start="watch"]');
        await host.fill('[data-act-url]', 'https://youtu.be/oh5p5f5_-7A');
        await host.press('[data-act-url]', 'Enter');
        await expect.poll(() => apiRequested).toBe(true);
        await host.fill('[data-act-url]', 'https://youtu.be/uj5FE70BcB0');
        await host.press('[data-act-url]', 'Enter');
        await expect.poll(() => host.evaluate(() => __lobbyRoom.state.room.video?.source?.id)).toBe('uj5FE70BcB0');
        const channel = await host.evaluate(() => __lobby.active);
        guest = await fan(browser, 'DelayedWatchGuest');
        await guest.evaluate((channel) => __lobby.cmd('join', [channel]), channel);
        await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', 'uj5FE70BcB0');
        await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
        // Leave while both source requests share the pending API load. Neither
        // old request may construct or play a hidden room after it resolves.
        await host.click('[data-leave]');
        await expect(host.locator('[data-chat-context]')).toHaveText('#lobby');
        releaseApi();
        await expect.poll(() => host.evaluate(() => !!window.YT)).toBe(true);
        expect(await host.evaluate(() => window.__ytLog.length)).toBe(0);
        await expect(host.locator('[data-activity]')).toBeHidden();
        await host.evaluate((channel) => __lobby.cmd('join', [channel]), channel);
        await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', 'uj5FE70BcB0');
        await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
        expect(await host.evaluate(() => window.__ytLog.length)).toBe(1);
        expect(await host.evaluate(() => __lobbyRoom.player.readyKey)).toBe('yt:uj5FE70BcB0');
    } finally {
        releaseApi();
        await host.context().close();
        if (guest) await guest.context().close();
    }
});

test('paint along guests see a waiting message until a lesson is shared', async ({ browser }) => {
    let shareLesson;
    const host = await fan(browser, 'PaintWaitingHost', false, page =>
        page.routeWebSocket(url => url.pathname.endsWith('/lobby'), socket => {
            const server = socket.connectToServer();
            socket.onMessage(raw => {
                const message = JSON.parse(String(raw));
                if (message.t === 'act' && message.kind === 'video') shareLesson = () => server.send(raw);
                else server.send(raw);
            });
        }));
    const guest = await fan(browser, 'PaintWaitingGuest');
    try {
        await host.locator('[data-start="bobross"]').click();
        await expect.poll(() => typeof shareLesson).toBe('function');
        const room = await host.evaluate(() => window.__lobby.active);

        await guest.setViewportSize({ width: 375, height: 667 });
        await guest.locator('.phonetabs [data-show="rooms"]').click();
        await guest.locator('[data-roomlist] button').filter({ hasText: room }).click();
        const waiting = guest.getByText('Waiting for the host to choose a lesson.', { exact: true });
        await expect(waiting).toBeInViewport({ ratio: 1 });
        await expect(guest.locator('[data-act-player]')).toBeHidden();

        shareLesson();
        await expect(waiting).toBeHidden();
        await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', 'mT0RNrTDHkI');
    } finally {
        await Promise.all([host.context().close(), guest.context().close()]);
    }
});

test('a short phone host can choose a Paint Along lesson before setting up room audio', async ({ browser }) => {
    const host = await fan(browser, 'ShortPaintHost', false, page => page.addInitScript(() => {
        const media = navigator.mediaDevices;
        const capture = media.getUserMedia.bind(media);
        window.paintLessonCaptureRequests = 0;
        media.getUserMedia = (...args) => {
            window.paintLessonCaptureRequests++;
            return capture(...args);
        };
    }));
    const guest = await fan(browser, 'ShortPaintGuest');
    try {
        await host.setViewportSize({ width: 320, height: 568 });
        await host.locator('.phonetabs [data-show="rooms"]').click();
        await host.locator('[data-start="bobross"]').click();
        const picker = host.locator('[data-paint-lessons] > summary');
        await expect(picker).toBeInViewport({ ratio: 1 });

        await picker.click();
        await host.getByRole('button', { name: 'S7 E11 · Grey Winter', exact: true }).press('Enter');
        await expect(host.locator('[data-bob-picks]')).toBeHidden();
        await expect(picker).toBeFocused();
        await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', 'sS-hNYgDUak');
        expect(await host.evaluate(() => window.paintLessonCaptureRequests)).toBe(0);

        const room = await host.evaluate(() => window.__lobby.active);
        await guest.locator('[data-roomlist] button').filter({ hasText: room }).click();
        await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', 'sS-hNYgDUak');
        await expect(guest.locator('[data-paint-lessons]')).toBeHidden();
    } finally {
        await Promise.all([host.context().close(), guest.context().close()]);
    }
});

test('a delayed Paint Along confirmation leaves later keyboard focus in the lesson picker', async ({ browser }) => {
    const lessonId = 'sS-hNYgDUak';
    let releaseEcho;
    const host = await fan(browser, 'DelayedPaintHost', false, page =>
        page.routeWebSocket(url => url.pathname.endsWith('/lobby'), socket => {
            const server = socket.connectToServer();
            let held = null;
            server.onMessage(raw => {
                const frame = JSON.parse(String(raw));
                if (!releaseEcho && frame.t === 'act' && frame.kind === 'video' && frame.by === 'DelayedPaintHost'
                    && frame.video?.source?.id === lessonId && frame.video.playing && frame.video.pos === 0) {
                    held = [];
                    releaseEcho = () => {
                        const frames = held;
                        held = null;
                        for (const message of frames) socket.send(message);
                    };
                }
                if (held) held.push(raw);
                else socket.send(raw);
            });
        }));
    let guest;
    try {
        await host.setViewportSize({ width: 320, height: 568 });
        await host.locator('.phonetabs [data-show="rooms"]').click();
        await host.locator('[data-start="bobross"]').click();
        const hostPlayer = host.locator('[data-fake-yt]');
        await expect(hostPlayer).toHaveAttribute('data-video-id', 'mT0RNrTDHkI');

        guest = await fan(browser, 'DelayedPaintGuest');
        const room = await host.evaluate(() => window.__lobby.active);
        await guest.evaluate((channel) => window.__lobby.cmd('join', [channel]), room);
        const guestPlayer = guest.locator('[data-fake-yt]');
        await expect(guestPlayer).toHaveAttribute('data-video-id', 'mT0RNrTDHkI');

        const picker = host.locator('[data-paint-lessons]');
        const nextLesson = picker.getByRole('button', { name: 'S5 E5 · Quiet Pond', exact: true });
        await picker.locator('summary').click();
        await picker.getByRole('button', { name: 'S7 E11 · Grey Winter', exact: true }).press('Enter');
        await expect.poll(() => typeof releaseEcho).toBe('function');
        await host.keyboard.press('Tab');
        await expect(nextLesson).toBeFocused();
        await expect(guestPlayer).toHaveAttribute('data-video-id', lessonId);
        await expect(hostPlayer).toHaveAttribute('data-video-id', 'mT0RNrTDHkI');

        releaseEcho();
        for (const player of [hostPlayer, guestPlayer]) {
            await expect(player).toHaveAttribute('data-video-id', lessonId);
            await expect(player).toHaveAttribute('data-state', 'playing');
        }
        await expect(picker).toHaveAttribute('open', '');
        await expect(nextLesson).toBeFocused();
    } finally {
        await host.context().close();
        await guest?.context().close();
    }
});

test('bob ross room: curated episodes and custom lesson links sync for real-canvas painting', async ({ browser }) => {
    const host = await fan(browser, 'BobHost');
    await host.click('[data-start="bobross"]');
    await expect(host.locator('[data-act-canvas]')).toBeHidden();
    await expect(host.locator('[data-bob-picks]')).toBeHidden();
    await host.getByText('Choose a lesson', { exact: true }).click();
    await expect(host.locator('[data-bob-picks]')).toBeVisible();
    await expect.poll(() => host.evaluate(() => window.__lobbyRoom.state.room.video?.source?.id)).toBe('mT0RNrTDHkI');
    await expect(host.locator('[data-bob-picks] button')).toHaveCount(12);
    await expect(host.locator('[data-bob-picks] button').first()).toContainText('The Grandeur of Summer');
    const guide = host.locator('[data-paint-start]');
    await expect(guide).toBeVisible();
    await guide.locator('summary').click();
    await expect(guide).toContainText('The kit is optional');
    await expect(guide.locator('a').first()).toHaveAttribute('href', 'https://www.bobross.com/bob-ross-master-paint-set/');
    await expect(guide.locator('a').first()).toHaveAttribute('rel', 'noopener noreferrer');
    // The host's estimate can lead the actual relay clock on a network.
    // An accepted source change must stay authoritative despite that skew.
    await host.evaluate(() => {
        const clock = window.__lobbyRoom.state.clock;
        const relayNow = clock.relayNow.bind(clock);
        clock.relayNow = () => relayNow() + 60000;
    });
    const chooser = host.getByText('Choose a lesson', { exact: true });
    await host.getByRole('button', { name: 'S7 E11 · Grey Winter', exact: true }).press('Enter');
    await expect.poll(() => host.evaluate(() => window.__lobbyRoom.state.room.video?.source?.id)).toBe('sS-hNYgDUak');
    await expect(host.locator('[data-bob-picks]')).toBeHidden();
    await expect(chooser).toBeFocused();
    expect(await host.evaluate(() => window.__lobbyRoom.state.room.video.t - Date.now())).toBeLessThan(5000);
    const guest = await fan(browser, 'BobGuest');
    const room = await host.evaluate(() => window.__lobby.active);
    await guest.evaluate((r) => window.__lobby.cmd('join', [r]), room);
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', 'sS-hNYgDUak');
    await expect(host.locator('[data-act-url]')).toBeHidden();
    await host.getByText('Use another YouTube link', { exact: true }).click();
    const lesson = host.getByRole('textbox', { name: 'YouTube URL' });
    await lesson.fill('https://example.com/lesson');
    await lesson.press('Enter');
    await expect(lesson).toHaveJSProperty('validationMessage', 'Enter a YouTube video link or video ID.');
    await expect(lesson).toHaveValue('https://example.com/lesson');
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', 'sS-hNYgDUak');
    await lesson.fill('https://youtu.be/vgbMONXc9Cs');
    await lesson.press('Enter');
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', 'vgbMONXc9Cs');
    await expect(guest.locator('[data-act-canvas]')).toBeHidden();
    await expect(guest.locator('[data-act-url]')).toBeHidden();
    await host.evaluate(() => {
        const Player = window.YT.Player;
        window.YT.Player = function (element, options) {
            if (new URL(element.src).pathname !== '/embed/sS-hNYgDUak') {
                return new Player(element, options);
            }
            queueMicrotask(() => options.events.onError({ data: 150 }));
        };
    });
    await chooser.click();
    const greyWinter = host.locator('[data-bob-picks]').getByText('S7 E11 · Grey Winter', { exact: true });
    await greyWinter.click();
    await expect(greyWinter).toHaveAttribute('aria-pressed', 'true');
    await expect(host.locator('[data-act-video-status]')).toContainText('doesn’t allow playback inside a room');
    const external = host.getByRole('link', { name: /Open on YouTube/ });
    await expect(external).toBeVisible();
    await expect(external).toHaveAttribute('href', 'https://www.youtube.com/watch?v=sS-hNYgDUak');
    await expect(external).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', 'sS-hNYgDUak');
    await expect(guest.locator('[data-act-watch-link]')).toBeHidden();
    await chooser.click();
    await host.getByRole('button', { name: 'S8 E13 · Northern Lights', exact: true }).click();
    await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', 'vgbMONXc9Cs');
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', 'vgbMONXc9Cs');
    await expect(host.locator('[data-act-watch-link]')).toBeHidden();
    await expect(host.locator('[data-act-watch-link]')).not.toHaveAttribute('href');
    await guest.context().close();
    await host.context().close();
});
