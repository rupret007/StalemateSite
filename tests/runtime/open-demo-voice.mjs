// After npm run package:beta, run with node tests/runtime/open-demo-voice.mjs.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices, expect as playwrightExpect } from '@playwright/test';
import { openDemoFixture } from './support/open-demo-fixture.mjs';

const app = fileURLToPath(new URL('../../', import.meta.url));
const withGameNight = process.argv.includes('--game-night');
const mf = await openDemoFixture(app, withGameNight);
const expect = playwrightExpect.configure({ timeout: 15000 });
const isolatedMedia = process.env.ARCADE_TEST_LOOPBACK === '1';
const mediaPath = '/beta/game-night-media-ticket';

async function visitor(browser, origin, nick, phone = false, address) {
    const context = await browser.newContext({ ...(phone ? devices['Pixel 7'] : { viewport: { width: 1366, height: 850 } }), ignoreHTTPSErrors: true });
    if (isolatedMedia) {
        assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname));
        await context.grantPermissions(['microphone', 'camera'], { origin });
    }
    await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === origin) return route.continue();
        if (url.href === 'https://www.youtube.com/iframe_api') {
            return route.fulfill({ path: join(app, 'tests/e2e/support/fake-youtube.js'), contentType: 'text/javascript' });
        }
        return route.abort();
    });
    await context.addInitScript(() => {
        window.testPeerConnections = [];
        window.testMediaCaptures = [];
        const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = constraints => {
            window.testMediaCaptures.push(constraints);
            return capture(constraints);
        };
        const NativePeer = RTCPeerConnection;
        window.RTCPeerConnection = class extends NativePeer {
            constructor(...args) {
                super(...args);
                window.testPeerConnections.push(this);
            }
        };
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    let actor;
    page.on('websocket', socket => {
        if (new URL(socket.url()).pathname !== '/lobby') return;
        socket.on('framereceived', ({ payload }) => {
            if (!String(payload).startsWith('{')) return;
            const frame = JSON.parse(String(payload));
            if (frame.t === 'welcome') actor = frame.id;
        });
    });
    await page.goto(address || (phone ? origin + '/r/45662413410ed051/lobby/?via=rad-dad' : origin + '/?via=stalemate'));
    await page.getByRole('textbox', { name: 'Your nickname' }).fill(nick);
    await page.locator('[data-enter]').click();
    await expect(page.locator('[data-connection]')).toHaveText('Connected');
    if (phone && !address) {
        await expect(page.getByRole('link', { name: 'Back to Rad Dad', exact: true })).toHaveAttribute('href', 'https://raddadband.com/');
        await page.locator('.phonetabs [data-show="rooms"]').tap();
        await page.getByRole('button', { name: 'Single player', exact: true }).tap();
        const soloGames = page.getByRole('region', { name: 'Single-player games' });
        await expect(soloGames.getByRole('link', { name: 'Turdtris', exact: true })).toHaveAttribute('href', 'https://raddadband.com/play/turdtris.html');
        await expect.poll(() => soloGames.locator('img').evaluateAll(images =>
            images.filter(image => image.complete && image.naturalWidth > 0).length)).toBe(9);
        await soloGames.getByRole('button', { name: 'Close single-player games' }).tap();
        await page.locator('.phonetabs [data-show="chat"]').tap();
    }
    await expect.poll(() => actor).toMatch(/^c[a-f0-9]{32}$/);
    return { page, actor };
}

async function joinVoice(page, origin) {
    const prompt = page.getByRole('form', { name: 'Join room audio' });
    await expect(prompt.getByLabel('Microphone')).not.toBeChecked();
    await expect(prompt.getByRole('button', { name: 'Join muted', exact: true })).toBeVisible();
    assert.deepEqual(await page.evaluate(() => window.testMediaCaptures), []);
    await prompt.getByLabel('Microphone').check();
    const issued = page.waitForResponse(response => response.url() === origin + mediaPath);
    await prompt.getByRole('button', { name: 'Join with mic', exact: true }).click();
    const response = await issued;
    assert.equal(response.status(), 200);
    assert.match((await response.json()).ticket, /^m[a-f0-9]{32}$/);
    await expect(page.locator('[data-call-toggle]')).toHaveText(/^(Call joined|Play audio)$/);
    assert.deepEqual(await page.evaluate(() => window.testMediaCaptures), [{ audio: { echoCancellation: true, noiseSuppression: true }, video: false }]);
    return response.request().postDataJSON();
}

async function expectReceivedVoice(page) {
    await expect.poll(() => page.evaluate(async () => {
        const connections = window.testPeerConnections.filter(peer => peer.connectionState !== 'closed');
        const audio = document.querySelector('[data-call-peers] audio');
        const reports = await Promise.all(connections.map(connection => connection.getStats()));
        const hasDecodedAudio = reports.some(stats => [...stats.values()].some(report =>
            report.type === 'inbound-rtp' && report.kind === 'audio' && report.totalSamplesReceived > 4800 && report.totalAudioEnergy > 0));
        return !!audio && !audio.muted && !audio.paused && audio.currentTime > 0 && hasDecodedAudio;
    })).toBe(true);
    const usesRelay = await page.evaluate(() => window.testPeerConnections.some(connection =>
        connection.getConfiguration().iceServers.some(server => [server.urls].flat().some(url => /^turns?:/.test(url)))));
    assert.equal(usesRelay, false);
}

async function enableCamera(page) {
    await page.getByRole('button', { name: 'Turn on camera', exact: true }).click();
    const consent = page.getByRole('dialog', { name: 'Camera on?' });
    await expect(consent.getByRole('checkbox')).not.toBeChecked();
    const capturesBeforeConsent = await page.evaluate(() => window.testMediaCaptures.length);
    await consent.locator('[data-cam-yes]').click();
    await expect(page.locator('[data-toast]')).toHaveText('Tick the 18+ box first.');
    assert.equal(await page.evaluate(() => window.testMediaCaptures.length), capturesBeforeConsent);
    await consent.getByRole('checkbox').check();
    await consent.locator('[data-cam-yes]').click();
    await expect(page.getByRole('button', { name: 'Turn off camera', exact: true })).toBeVisible();
}

async function deferMic(page) {
    await page.evaluate(() => {
        const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        window.delayedMic = null;
        navigator.mediaDevices.getUserMedia = constraints => {
            navigator.mediaDevices.getUserMedia = capture;
            return capture(constraints).then(stream => new Promise(resolve => {
                window.delayedMic = stream.getAudioTracks()[0];
                window.completeMic = () => resolve(stream);
            }));
        };
    });
}

async function denyEntryDevice(page, kind, { defer = false } = {}) {
    await page.evaluate(({ kind, defer }) => {
        const capture = navigator.mediaDevices.getUserMedia;
        const query = navigator.permissions.query;
        const deniedPermission = kind === 'video' ? 'camera' : 'microphone';
        navigator.permissions.query = descriptor => ['camera', 'microphone'].includes(descriptor.name)
            ? Promise.resolve({ state: descriptor.name === deniedPermission ? 'denied' : 'granted' })
            : query.call(navigator.permissions, descriptor);
        navigator.mediaDevices.getUserMedia = constraints => {
            if (!constraints[kind]) return capture.call(navigator.mediaDevices, constraints);
            window.testMediaCaptures.push(constraints);
            const error = new DOMException('Fixture denied one selected device', 'NotAllowedError');
            if (defer && constraints.audio && constraints.video) {
                return new Promise((_, reject) => { window.rejectSelectedDevices = () => reject(error); });
            }
            return Promise.reject(error);
        };
        window.restoreDeniedEntryDevice = () => {
            navigator.mediaDevices.getUserMedia = capture;
            navigator.permissions.query = query;
        };
    }, { kind, defer });
}

let browser;
try {
    const origin = (await mf.ready).origin;
    const root = await mf.dispatchFetch(origin);
    assert.equal(root.status, 200, await root.text());
    browser = await chromium.launch({ args: [
        '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
        ...(isolatedMedia ? ['--allow-loopback-in-peer-connection', '--disable-features=WebRtcHideLocalIpsWithMdns'] : [])
    ] });
    const { page: chatPhone } = await visitor(browser, origin, 'CompactChat', true);
    try {
        await chatPhone.setViewportSize({ width: 320, height: 568 });
        await chatPhone.locator('.phonetabs [data-show="rooms"]').click();
        await chatPhone.getByRole('button', { name: 'Hang Out', exact: true }).click();
        await chatPhone.getByRole('textbox', { name: 'Room name' }).fill('compact-chat');
        await chatPhone.getByRole('button', { name: 'Open room', exact: true }).click();
        const setup = chatPhone.getByRole('form', { name: 'Join room call' });
        const message = chatPhone.getByRole('textbox', { name: 'Message', exact: true });
        const send = chatPhone.getByRole('button', { name: 'Send', exact: true });
        for (const height of [568, 640]) {
            await chatPhone.setViewportSize({ width: 320, height });
            await expect(setup.getByRole('button', { name: 'Chat only' })).toBeInViewport({ ratio: 1 });
            await expect(message).toBeInViewport({ ratio: 1 });
            await expect(send).toBeInViewport({ ratio: 1 });
        }
        await message.fill('Typing while call setup is open.');
        await send.click();
        await expect(chatPhone.getByRole('log', { name: 'Conversation' })).toContainText('Typing while call setup is open.');
        await setup.getByRole('button', { name: 'Chat only' }).click();
        await expect(setup).toBeHidden();
        assert.deepEqual(await chatPhone.evaluate(() => window.testMediaCaptures), []);
        await chatPhone.setViewportSize({ width: 320, height: 568 });
        const callToggle = chatPhone.getByRole('button', { name: 'Room call', exact: true });
        await callToggle.tap();
        await setup.getByLabel('Microphone', { exact: true }).tap();
        await setup.getByLabel('Camera', { exact: true }).tap();
        await setup.getByLabel(/18 or older/).tap();
        await setup.getByRole('button', { name: 'Join with mic and camera', exact: true }).tap();
        const call = chatPhone.locator('#game-night-call');
        const mute = call.getByRole('button', { name: 'Mute mic', exact: true });
        const unmute = call.getByRole('button', { name: 'Unmute mic', exact: true });
        await expect(call.locator('[data-call-self] video')).toBeVisible();
        for (const viewport of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
            await chatPhone.setViewportSize(viewport);
            await mute.tap();
            await expect(unmute).toBeVisible();
            await unmute.tap();
            await expect(mute).toBeVisible();
        }
        await call.getByRole('button', { name: 'Leave call', exact: true }).tap();
        await expect(call).toBeHidden();
        await expect(callToggle).toBeFocused();
        console.log('PASS Compact Hang Out keeps chat and call opt-ins, mute, and leave usable.');
    } finally {
        await chatPhone.context().close();
    }
    const { page: videoPhone } = await visitor(browser, origin, 'CompactVideo', true);
    try {
        await videoPhone.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
        for (const viewport of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
            await videoPhone.setViewportSize(viewport);
            await videoPhone.locator('.phonetabs [data-show="rooms"]').click();
            await videoPhone.getByRole('button', { name: 'Paint along', exact: true }).click();
            const activity = videoPhone.locator('[data-activity]');
            const lesson = activity.locator('[data-act-player]');
            const choose = activity.locator('[data-paint-lessons] > summary');
            await expect(choose).toBeInViewport({ ratio: 1 });
            await expect(lesson).toBeInViewport({ ratio: 1 });
            // Fitting the player by shrinking it below the compact landscape minimum is not a fix.
            if (viewport.width > viewport.height) {
                const bounds = await lesson.boundingBox();
                assert.ok(bounds.width >= 128 && bounds.height >= 72, JSON.stringify(bounds));
            }

            await choose.press('Enter');
            await activity.getByRole('button', { name: 'S7 E11 · Grey Winter', exact: true }).press('Enter');
            await expect(activity.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', 'sS-hNYgDUak');
            await expect(choose).toBeFocused();
            await expect(choose).toBeInViewport({ ratio: 1 });
            await expect(lesson).toBeInViewport({ ratio: 1 });

            const call = videoPhone.getByRole('button', { name: 'Room call', exact: true });
            const setup = activity.getByRole('form', { name: 'Join room audio' });
            const mic = setup.getByLabel('Microphone', { exact: true });
            await expect(call).toBeInViewport({ ratio: 1 });
            await call.press('Enter');
            await expect(mic).toBeFocused();
            await expect(mic).toBeInViewport({ ratio: 1 });
            await setup.getByRole('button', { name: 'Skip for now', exact: true }).click();
            await expect(call).toBeFocused();
            await expect(lesson).toBeInViewport({ ratio: 1 });
            assert.deepEqual(await videoPhone.evaluate(() => window.testMediaCaptures), []);
            await videoPhone.locator('[data-leave]').click();
            await expect(activity).toBeHidden();
        }
        await videoPhone.locator('.phonetabs [data-show="rooms"]').click();
        await videoPhone.getByRole('button', { name: 'Watch together', exact: true }).click();
        const watchActivity = videoPhone.locator('[data-activity]');
        const url = watchActivity.getByRole('textbox', { name: 'YouTube URL', exact: true });
        await expect(url).toBeInViewport({ ratio: 1 });
        await expect(watchActivity.locator('[data-act-submit]')).toBeInViewport({ ratio: 1 });
        await url.fill('https://www.youtube.com/watch?v=sS-hNYgDUak');
        await url.press('Enter');
        await expect(watchActivity.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', 'sS-hNYgDUak');
        await expect(watchActivity.locator('[data-act-player]')).toBeInViewport({ ratio: 1 });
        await expect(watchActivity.locator('[data-act-video]')).toBeFocused();
        assert.deepEqual(await videoPhone.evaluate(() => window.testMediaCaptures), []);
        console.log('PASS Short creative rooms put lessons and new videos in view before optional call setup.');
    } finally {
        await videoPhone.context().close();
    }
    const [host, guest] = await Promise.all([visitor(browser, origin, 'PaintHost'), visitor(browser, origin, 'PaintGuest', true)]);
    let holdingMute = false, earlyEnable = false, guestMediaRoute;
    const heldRosters = [];
    await guest.page.routeWebSocket(url => url.pathname === '/beta/game-night-media', route => {
        const upstream = route.connectToServer();
        guestMediaRoute = route;
        route.onMessage(raw => {
            const frame = JSON.parse(String(raw));
            if (holdingMute && frame.action === 'tracks' && frame.audio === true) earlyEnable = true;
            upstream.send(raw);
        });
        upstream.onMessage(raw => {
            const frame = JSON.parse(String(raw));
            if (holdingMute && frame.t === 'media-room' && (heldRosters.length || frame.tracks?.audio === false)) heldRosters.push(raw);
            else route.send(raw);
        });
    });
    await host.page.getByRole('button', { name: 'Paint along', exact: true }).click();
    const paintRoom = host.page.getByRole('tab', { name: /#bobross-/, selected: true });
    await expect(paintRoom).toBeVisible();
    const room = host.page.locator('[data-chat-context]');
    const invitePrompt = page => page.getByRole('region', { name: 'Invite people to your new room' });
    const picker = host.page.getByRole('dialog', { name: 'Invite to this room' });
    await expect(picker).toBeHidden();
    const online = invitePrompt(host.page).getByRole('region', { name: 'People online' });
    await online.getByRole('button', { name: 'Invite PaintGuest', exact: true }).click();
    await expect(online.getByRole('status')).toHaveText('Invitation sent to PaintGuest.');
    const invitation = guest.page.locator('[data-game-offer]');
    await expect(invitation.getByRole('status')).toContainText('PaintHost');
    await invitePrompt(host.page).getByRole('button', { name: 'Not now', exact: true }).click();
    await expect(invitePrompt(host.page)).toBeHidden();

    const scope = await joinVoice(host.page, origin);
    assert.equal(scope.actor, host.actor);
    await expect(room).toHaveText(scope.room);
    const request = { data: scope, headers: { Origin: origin } };
    assert.equal((await mf.dispatchFetch(origin + mediaPath, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(scope) })).status, 401);
    assert.equal((await guest.page.request.post(origin + mediaPath, { ...request, data: { ...scope, actor: guest.actor } })).status(), 403);

    await invitation.getByRole('button', { name: 'Join room', exact: true }).click();
    await expect(guest.page.locator('[data-chat-context]')).toHaveText(scope.room);
    await expect(invitePrompt(guest.page)).toBeHidden();
    const guestViewport = guest.page.viewportSize();
    await guest.page.setViewportSize({ width: 375, height: 667 });
    const firstLesson = guest.page.locator('[data-act-player]');
    const firstCall = guest.page.getByRole('form', { name: 'Join room audio' });
    await expect(firstCall).toBeVisible();
    await expect(guest.page.locator('[data-act-camera-strip]')).toBeHidden();
    await expect(firstLesson).toBeInViewport({ ratio: 1 });
    const firstLessonBox = await firstLesson.boundingBox();
    const phoneNavigation = await guest.page.getByRole('navigation', { name: 'Sections' }).boundingBox();
    assert.ok(firstLessonBox.width >= 250 && firstLessonBox.y + firstLessonBox.height <= phoneNavigation.y,
        'camera-free lesson uses the phone stage below the call prompt: ' + JSON.stringify(firstLessonBox));
    await guest.page.setViewportSize(guestViewport);
    assert.deepEqual(await joinVoice(guest.page, origin), { ...scope, actor: guest.actor });
    await Promise.all([expectReceivedVoice(host.page), expectReceivedVoice(guest.page)]);
    await host.page.evaluate(() => {
        const [peer] = window.testPeerConnections;
        Object.defineProperty(peer, 'connectionState', { configurable: true, value: 'failed' });
        peer.dispatchEvent(new Event('connectionstatechange'));
    });
    await host.page.getByRole('button', { name: 'Call issue', exact: true }).click();
    await expect(host.page.locator('[data-call-status]')).toHaveText('A call connection failed. Leave and rejoin the call to try again.');
    await host.page.evaluate(() => {
        const [peer] = window.testPeerConnections;
        delete peer.connectionState;
        peer.dispatchEvent(new Event('connectionstatechange'));
    });
    await expect(host.page.getByRole('button', { name: 'Call joined', exact: true })).toBeVisible();
    await expect(host.page.locator('[data-call-status]')).toHaveText('You’re in the call.');
    const guestControls = guest.page.locator('#game-night-call');
    const guestToggle = guest.page.locator('[data-call-toggle]');
    await guestToggle.click();
    await guestControls.getByRole('button', { name: 'Leave call', exact: true }).click();
    await guestToggle.click();
    await guest.page.evaluate(() => {
        const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        let reject = true;
        navigator.mediaDevices.getUserMedia = constraints => {
            if (reject && constraints.audio) {
                reject = false;
                return Promise.reject(new DOMException('Fixture refused microphone permission', 'NotAllowedError'));
            }
            return capture(constraints);
        };
    });
    const guestSetup = guest.page.getByRole('form', { name: 'Join room audio' });
    await guestSetup.getByLabel('Microphone').check();
    await guestSetup.getByRole('button', { name: 'Join with mic', exact: true }).click();
    await expect(guestToggle).toHaveText('Call joined');
    await guestToggle.click();
    const guestStatus = guestControls.locator('[data-call-status]');
    await expect(guestStatus).toContainText('Check browser permissions');
    await expectReceivedVoice(guest.page);
    await guestControls.getByRole('button', { name: 'Unmute mic', exact: true }).click();
    await expect(guestControls.getByRole('button', { name: 'Mute mic', exact: true })).toBeVisible();
    await expect(guestStatus).toHaveText('You’re in the call.');
    await expectReceivedVoice(host.page);
    console.log('PASS A denied microphone at join stays visible in call controls, preserves incoming audio, and can be retried.');

    const selectBothDevices = async () => {
        await guestSetup.getByLabel('Camera', { exact: true }).check();
        await expect(guestSetup.getByRole('button', { name: 'Confirm age first', exact: true })).toBeDisabled();
        await guestSetup.getByRole('checkbox', { name: /18/ }).check();
        await expect(guestSetup.getByRole('button', { name: 'Join with camera', exact: true })).toBeEnabled();
        await guestSetup.getByLabel('Microphone').check();
        const join = guestSetup.getByRole('button', { name: 'Join with mic and camera', exact: true });
        await expect(join).toBeInViewport({ ratio: 1 });
        await join.click();
    };
    const reopenEntry = async () => {
        await guestControls.getByRole('button', { name: 'Leave call', exact: true }).click();
        await guestToggle.click();
    };
    const guestCaptureKinds = from => guest.page.evaluate(from => window.testMediaCaptures.slice(from)
        .map(({ audio, video }) => [!!audio, !!video]), from);
    let captureOffset = await guest.page.evaluate(() => window.testMediaCaptures.length);
    await reopenEntry();
    await denyEntryDevice(guest.page, 'video');
    await selectBothDevices();
    await expectReceivedVoice(host.page);
    await expectReceivedVoice(guest.page);
    await expect(guest.page.getByRole('button', { name: 'Turn on camera', exact: true })).toBeVisible();
    await expect(host.page.getByLabel('Camera from PaintGuest', { exact: true })).toBeHidden();
    assert.deepEqual(await guestCaptureKinds(captureOffset), [[true, true], [true, false]]);
    await guest.page.evaluate(() => window.restoreDeniedEntryDevice());
    await guestToggle.click();
    console.log('PASS Denying a selected camera preserves already-permitted two-way room voice without retrying the camera.');

    captureOffset = await guest.page.evaluate(() => window.testMediaCaptures.length);
    await reopenEntry();
    await denyEntryDevice(guest.page, 'audio');
    await selectBothDevices();
    const paintGuestVideo = host.page.getByLabel('Camera from PaintGuest', { exact: true });
    await expect(paintGuestVideo).toBeVisible();
    await expect.poll(() => paintGuestVideo.evaluate(video => video.videoWidth > 0 && video.currentTime > 0)).toBe(true);
    await expectReceivedVoice(guest.page);
    await expect(host.page.locator('[data-call-peers]')).toContainText('Mic off');
    assert.deepEqual(await guestCaptureKinds(captureOffset), [[true, true], [false, true]]);
    await guest.page.evaluate(() => window.restoreDeniedEntryDevice());
    await guest.page.getByRole('button', { name: 'Turn off camera', exact: true }).click();
    await expect(paintGuestVideo).toBeHidden();
    await guestToggle.click();
    console.log('PASS Denying a selected mic preserves the already-permitted camera, with the microphone muted.');

    captureOffset = await guest.page.evaluate(() => window.testMediaCaptures.length);
    await reopenEntry();
    await denyEntryDevice(guest.page, 'video', { defer: true });
    await selectBothDevices();
    await expect(guestToggle).toHaveText('Call joined');
    await guestToggle.click();
    await expect(guestStatus).toHaveText('Starting selected devices…');
    await reopenEntry();
    await guest.page.evaluate(async () => {
        window.rejectSelectedDevices();
        await new Promise(resolve => setTimeout(resolve, 0));
    });
    assert.deepEqual(await guestCaptureKinds(captureOffset), [[true, true]]);
    await expect(host.page.locator('[data-call-peers]')).toBeEmpty();
    await guest.page.evaluate(() => window.restoreDeniedEntryDevice());
    console.log('PASS Leaving the call during a combined permission request prevents any late fallback capture.');

    captureOffset = await guest.page.evaluate(() => window.testMediaCaptures.length);
    await selectBothDevices();
    await expectReceivedVoice(host.page);
    await expect(paintGuestVideo).toBeVisible();
    await expect.poll(() => paintGuestVideo.evaluate(video => video.videoWidth > 0 && video.currentTime > 0)).toBe(true);
    assert.deepEqual(await guestCaptureKinds(captureOffset), [[true, true]]);
    await guest.page.getByRole('button', { name: 'Turn off camera', exact: true }).click();
    await guestToggle.click();
    console.log('PASS A successful combined selection starts both devices in one request.');

    const remoteAudio = guestControls.locator('[data-call-peers] audio');
    const quickMic = guest.page.locator('[data-call-quick-mic]');
    await expect(quickMic).toBeHidden();
    await guestControls.getByRole('button', { name: 'Hide call controls', exact: true }).click();
    await expect(quickMic).toHaveText('Mute mic');
    await expect(quickMic).toBeVisible();
    assert.ok((await quickMic.boundingBox()).height >= 44);
    await expect.poll(() => guest.page.evaluate(() => {
        window.shortcutMicTrack = window.testPeerConnections.filter(peer => peer.connectionState !== 'closed')
            .flatMap(peer => peer.getSenders()).find(sender => sender.track?.kind === 'audio' && sender.track.readyState === 'live')?.track;
        return window.shortcutMicTrack?.readyState;
    })).toBe('live');
    await quickMic.tap();
    await expect(quickMic).toHaveText('Unmute mic');
    await expect.poll(() => guest.page.evaluate(() => window.shortcutMicTrack.readyState)).toBe('ended');
    await expect(host.page.locator('[data-call-peers]')).toContainText('Mic off');
    const playbackAtMute = await remoteAudio.evaluate(audio => audio.currentTime);
    await expectReceivedVoice(guest.page);
    await expect.poll(() => remoteAudio.evaluate(audio => audio.currentTime)).toBeGreaterThan(playbackAtMute);
    await guest.page.evaluate(() => {
        const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = constraints => {
            navigator.mediaDevices.getUserMedia = capture;
            return Promise.reject(new DOMException('Fixture refused quick unmute', 'NotAllowedError'));
        };
    });
    await quickMic.tap();
    await expect(guest.page.locator('[data-toast]')).toContainText('Check browser permissions');
    await expect(quickMic).toHaveText('Unmute mic');
    await expect(guestControls).toBeHidden();
    await quickMic.tap();
    await expect(quickMic).toHaveText('Mute mic');
    await expect(host.page.locator('[data-call-peers]')).toContainText('Mic on');
    await expectReceivedVoice(host.page);
    console.log('PASS The phone toolbar mutes and unmutes the mic with call controls hidden and incoming voice still playing.');

    // Hold the actual off roster until the phone has captured its new mic.
    holdingMute = true;
    await quickMic.tap();
    await expect(quickMic).toHaveText('Unmute mic');
    await expect.poll(() => heldRosters.length).toBeGreaterThan(0);
    await guest.page.evaluate(() => {
        const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = async constraints => {
            navigator.mediaDevices.getUserMedia = capture;
            const stream = await capture(constraints);
            window.rapidUnmuteTrack = stream.getAudioTracks()[0];
            return stream;
        };
    });
    await quickMic.tap();
    await expect(quickMic).toHaveText('Starting…');
    await expect.poll(() => guest.page.evaluate(() => window.rapidUnmuteTrack?.readyState)).toBe('live');
    assert.equal(await guest.page.evaluate(() => window.testPeerConnections.some(peer => peer.getSenders()
        .some(sender => sender.track === window.rapidUnmuteTrack))), false, 'new capture is private until its own enable is acknowledged');
    holdingMute = false;
    for (const roster of heldRosters) guestMediaRoute.send(roster);
    await expect(quickMic).toHaveText('Mute mic');
    assert.equal(earlyEnable, false, 'unmute waits for the pending mute acknowledgement');
    await expect(host.page.locator('[data-call-peers]')).toContainText('Mic on');
    await expectReceivedVoice(host.page);
    console.log('PASS A quick mic off/on with a delayed off acknowledgement resumes decoded voice without a second tap.');

    await host.page.getByRole('button', { name: 'Hide call controls', exact: true }).click();
    await enableCamera(host.page);
    await enableCamera(guest.page);
    for (const [page, band] of [[host.page, 'Stalemate'], [guest.page, 'Rad Dad']]) {
        const viewport = page.viewportSize();
        await page.setViewportSize({ width: 320, height: 568 });
        const cameras = page.locator('[data-act-camera-strip] .camera-tile video');
        await expect(cameras).toHaveCount(2);
        await expect(cameras.first()).toBeInViewport({ ratio: 1 });
        await expect(cameras.last()).toBeInViewport({ ratio: 1 });
        const back = page.getByRole('link', { name: 'Back to ' + band, exact: true });
        await expect(back).toBeInViewport({ ratio: 1 });
        assert.ok((await back.boundingBox()).height >= 44, band + ' return link stays finger-sized');
        await expect(page.locator('[data-connection]')).toBeInViewport({ ratio: 1 });
        const report = page.getByRole('button', { name: 'Report room', exact: true });
        await expect(report).toBeInViewport({ ratio: 1 });
        const reportBox = await report.boundingBox();
        assert.ok(reportBox.width >= 44 && reportBox.height >= 44, band + ' report action stays finger-sized');
        const lesson = page.locator('[data-act-player]');
        try {
            await expect(lesson).toBeInViewport({ ratio: 1 });
        } catch (error) {
            if (process.env.HANGOUT_MEDIA_EVIDENCE) {
                await page.screenshot({ path: join(process.env.HANGOUT_MEDIA_EVIDENCE, `paint-along-${band}.png`) });
            }
            throw error;
        }
        const lessonBox = await lesson.boundingBox();
        const navigation = await page.getByRole('navigation', { name: 'Sections' }).boundingBox();
        assert.ok(lessonBox.y + lessonBox.height <= navigation.y, band + ' lesson fits above mobile navigation');
        await page.setViewportSize(viewport);
    }
    await host.page.getByRole('button', { name: 'Turn off camera', exact: true }).click();
    await guest.page.getByRole('button', { name: 'Turn off camera', exact: true }).click();
    console.log('PASS Both branded standalone rooms fit the lesson and two cameras above navigation at 320px.');

    await remoteAudio.evaluate(audio => { audio.autoplay = false; audio.pause(); });
    await expect(guestToggle).toHaveText('Play audio');
    await guestToggle.click();
    await expectReceivedVoice(guest.page);
    await expect(guestToggle).toHaveText('Call joined');
    console.log('PASS An interrupted remote audio element exposes Play audio and resumes with one tap.');

    const leaveCall = guestControls.getByRole('button', { name: 'Leave call', exact: true });
    const unmuteMic = guestControls.getByRole('button', { name: 'Unmute mic', exact: true });
    await leaveCall.click();
    await guestToggle.click();
    await deferMic(guest.page);
    const captureCount = await guest.page.evaluate(() => window.testMediaCaptures.length);
    await guestSetup.getByLabel('Microphone').check();
    await guestSetup.getByRole('button', { name: 'Join with mic', exact: true }).click();
    await expect(guestToggle).toHaveText('Call joined');
    await guestToggle.click();
    await expect(guestStatus).toHaveText('Starting selected devices…');
    await expect(unmuteMic).toBeDisabled();
    await expect.poll(() => guest.page.evaluate(() => window.delayedMic?.readyState)).toBe('live');
    await guest.page.evaluate(() => window.completeMic());
    await expect(guestControls.getByRole('button', { name: 'Mute mic', exact: true })).toBeEnabled();
    await expectReceivedVoice(host.page);
    assert.equal(await guest.page.evaluate(() => window.testMediaCaptures.length), captureCount + 1);
    await guest.page.evaluate(() => {
        window.delayedMic.stop();
        window.delayedMic.dispatchEvent(new Event('ended'));
    });
    await expect(guestStatus).toHaveText('Your microphone stopped.');
    await expect(unmuteMic).toBeEnabled();
    await expect(host.page.locator('[data-call-peers]')).toContainText('Mic off');
    console.log('PASS Pending room-entry capture issues only one microphone request, and ending its native track mutes the peer.');

    await deferMic(guest.page);
    await unmuteMic.click();
    await expect.poll(() => guest.page.evaluate(() => window.delayedMic?.readyState)).toBe('live');
    await guest.page.locator('[data-leave]').click();
    await expect(guest.page.locator('[data-chat-context]')).toHaveText('#lobby');
    await expect(guestToggle).toBeHidden();
    await expect(quickMic).toBeHidden();
    await guest.page.evaluate(() => window.completeMic());
    await expect.poll(() => guest.page.evaluate(() => window.delayedMic.readyState)).toBe('ended');
    await expect(host.page.locator('[data-call-peers]')).toBeEmpty();
    console.log('PASS Leaving the room while capture is pending stops the late microphone track.');
    console.log('PASS Standalone demo Paint Along room-start invite and decoded two-way voice with TURN disabled. Anonymous and out-of-room voice requests were denied.');

    await host.page.locator('[data-leave]').click();
    await host.page.getByRole('button', { name: 'Jam', exact: true }).click();
    await expect(room).toHaveText(/^#jam-/);
    const jamRoom = await room.textContent();
    await host.page.getByRole('region', { name: 'Invite people to your new room' })
        .getByRole('button', { name: 'Invite PaintGuest', exact: true }).click();
    await invitation.getByRole('button', { name: 'Join room', exact: true }).click();
    await expect(guest.page.locator('[data-chat-context]')).toHaveText(jamRoom);

    const hostJamSetup = host.page.getByRole('form', { name: 'Join room audio' });
    await hostJamSetup.getByLabel('Microphone').check();
    await hostJamSetup.getByRole('button', { name: 'Join with mic', exact: true }).click();
    const guestJamSetup = guest.page.getByRole('form', { name: 'Room call (optional)', exact: true });
    await guestJamSetup.getByRole('button', { name: 'Join muted', exact: true }).click();
    await expectReceivedVoice(guest.page);
    await host.page.evaluate(() => {
        window.jamTalkTrack = window.testPeerConnections.filter(peer => peer.connectionState !== 'closed')
            .flatMap(peer => peer.getSenders()).find(sender => sender.track?.kind === 'audio')?.track;
    });
    await expect.poll(() => host.page.evaluate(() => window.jamTalkTrack?.readyState)).toBe('live');

    const hostJamVideo = guest.page.getByLabel('Camera from PaintHost', { exact: true });
    await expect(hostJamVideo).toBeHidden();
    await enableCamera(host.page);
    await expect(hostJamVideo).toBeVisible();
    await expect.poll(() => hostJamVideo.evaluate(video => video.videoWidth > 0 && video.currentTime > 0)).toBe(true);
    const beforeMusic = await hostJamVideo.evaluate(video => ({ track: video.srcObject.getVideoTracks()[0].id, time: video.currentTime }));

    await expect(host.page.getByRole('button', { name: 'Switch to WebJam music', exact: true })).toBeHidden();
    const pauseTalk = host.page.getByRole('button', { name: 'Pause room talk for music', exact: true });
    await expect(pauseTalk).toBeVisible();
    await expect(guest.page.getByRole('button', { name: 'Pause room talk for music', exact: true })).toBeHidden();
    await expect(host.page.getByRole('region', { name: 'Join with Jamulus', exact: true })).toBeVisible();
    await host.page.getByLabel('Share a server address').fill('rehearsal.example.test:22124');
    await host.page.getByRole('button', { name: 'Share Jamulus address' }).click();
    await expect(host.page.locator('[data-jam-native-status]')).toHaveText('Server address shared.');
    await pauseTalk.click();
    await expect(guest.page.locator('[data-jam-audio-current]')).toHaveText('Room talk paused. Use Jamulus for music. Cameras can stay on.');
    for (const page of [guest.page, host.page]) await expect(page.locator('[data-call-toggle]')).toBeHidden();
    await expect.poll(() => host.page.evaluate(() => window.jamTalkTrack.readyState)).toBe('ended');
    await expect.poll(() => hostJamVideo.evaluate(video => video.currentTime)).toBeGreaterThan(beforeMusic.time);
    assert.equal(await hostJamVideo.evaluate(video => video.srcObject.getVideoTracks()[0].id), beforeMusic.track);
    await enableCamera(guest.page);
    const guestJamVideo = host.page.getByLabel('Camera from PaintGuest', { exact: true });
    await expect(guestJamVideo).toBeVisible();
    await expect.poll(() => guestJamVideo.evaluate(video => video.videoWidth > 0 && video.currentTime > 0)).toBe(true);

    await expect(host.page.getByRole('button', { name: 'Switch to room talk', exact: true })).toBeHidden();
    const resumeTalk = host.page.getByRole('button', { name: 'Resume room talk', exact: true });
    await expect(resumeTalk).toBeVisible();
    await expect(guest.page.getByRole('button', { name: 'Resume room talk', exact: true })).toBeHidden();
    await resumeTalk.click();
    for (const page of [guest.page, host.page]) await expect(page.locator('[data-call-toggle]')).toHaveText('Room call');
    assert.equal(await hostJamVideo.evaluate(video => video.srcObject.getVideoTracks()[0].id), beforeMusic.track);
    await expect(guestJamVideo).toBeVisible();

    const jamPeers = [guest.page, host.page];
    const capturesBeforeRemoval = await Promise.all(jamPeers.map(page => page.evaluate(() => window.testMediaCaptures)));
    const cameraTimeBeforeRemoval = await hostJamVideo.evaluate(video => video.currentTime);
    await pauseTalk.click();
    const jamViewport = guest.page.viewportSize();
    await guest.page.setViewportSize({ width: 568, height: 320 });
    const jamInvite = guest.page.locator('[data-room-share]');
    await expect(jamInvite).toBeVisible();
    assert.ok((await jamInvite.boundingBox()).height >= 44, 'Jam invite stays tappable in landscape');
    await guest.page.setViewportSize(jamViewport);
    for (const page of jamPeers) await expect(page.locator('[data-call-toggle]')).toBeHidden();
    await host.page.getByRole('button', { name: 'Remove address', exact: true }).click();
    for (const page of jamPeers) await expect(page.locator('[data-call-toggle]')).toHaveText('Room call');
    await expect(guest.page.getByLabel('Jamulus server address')).toBeHidden();
    assert.deepEqual(await Promise.all(jamPeers.map(page => page.evaluate(() => window.testMediaCaptures))), capturesBeforeRemoval);
    await expect.poll(() => hostJamVideo.evaluate(video => video.currentTime)).toBeGreaterThan(cameraTimeBeforeRemoval);
    assert.equal(await hostJamVideo.evaluate(video => video.srcObject.getVideoTracks()[0].id), beforeMusic.track);
    await expect(guestJamVideo).toBeVisible();

    await host.page.locator('[data-leave]').click();
    await expect(hostJamVideo).toBeHidden();
    await guest.page.locator('[data-leave]').click();
    await expect(guest.page.locator('[data-chat-context]')).toHaveText('#lobby');
    console.log('PASS Standalone Jam names the host controls for pausing and resuming room talk.');
    console.log('PASS Standalone Jam keeps video running while room talk is paused for Jamulus. Guests can opt in during music, and talk returns with microphones off.');
    console.log('PASS Removing the last Jamulus address restores room call controls without starting media capture or interrupting cameras.');

    if (withGameNight) {
        const [gameHost, gameGuest] = await Promise.all([
            visitor(browser, origin, 'GameHost'), visitor(browser, origin, 'GameGuest', true)
        ]);
        let holdGuestMic = false;
        const heldDeviceRosters = [];
        await gameGuest.page.evaluate(() => {
            const CurrentSocket = window.WebSocket;
            window.WebSocket = class extends CurrentSocket {
                constructor(url, protocols) {
                    super(url, protocols);
                    if (new URL(url).pathname === '/beta/game-night-media') window.delayedDeviceSocket = this;
                }
            };
        });
        await gameGuest.page.routeWebSocket(url => url.pathname === '/beta/game-night-media', route => {
            const upstream = route.connectToServer();
            upstream.onMessage(raw => {
                const frame = JSON.parse(String(raw));
                if (holdGuestMic && frame.t === 'media-room' && (heldDeviceRosters.length || frame.tracks?.audio && frame.tracks?.video)) {
                    heldDeviceRosters.push(String(raw));
                } else route.send(raw);
            });
        });
        await gameHost.page.getByRole('button', { name: 'Multiplayer', exact: true }).click();
        await expect(gameHost.page.locator('[data-game-admission]')).toHaveText('Open to guests');
        const gameRoom = await gameHost.page.locator('[data-chat-context]').textContent();
        const gameInvite = invitePrompt(gameHost.page);
        const gameInvitePeople = gameInvite.getByRole('region', { name: 'People online' });
        await gameInvitePeople.getByRole('button', { name: 'Invite GameGuest', exact: true }).click();
        await expect(gameInvitePeople.getByRole('status')).toHaveText('Invitation sent to GameGuest.');
        await gameInvite.getByRole('button', { name: 'Not now', exact: true }).click();
        await expect(gameInvite).toBeHidden();
        await gameGuest.page.locator('[data-game-offer]').getByRole('button', { name: 'Join Game Night', exact: true }).click();
        await expect(gameGuest.page.locator('[data-chat-context]')).toHaveText(gameRoom);
        const phone = gameGuest.page;
        const options = phone.locator('[data-game-room-options] > summary');
        const audioSetup = phone.getByRole('form', { name: 'Join room audio' });
        await expect(audioSetup).toBeHidden();
        await expect(phone.getByRole('heading', { name: 'Choose a game' })).toBeInViewport({ ratio: 1 });
        for (const selector of ['.arcade-chess > summary', '.arcade-spades > summary']) {
            await expect(phone.locator(selector)).toBeInViewport({ ratio: 1 });
        }
        await expect(phone.locator('[data-report-room]')).toBeHidden();
        await options.click();
        await expect(phone.getByRole('button', { name: 'Report room' })).toBeInViewport({ ratio: 1 });
        await expect(phone.getByRole('button', { name: 'Leave', exact: true })).toBeInViewport({ ratio: 1 });
        await options.focus();
        await phone.keyboard.press('Escape');
        await expect(options).toBeFocused();
        await expect(phone.locator('[data-report-room]')).toBeHidden();
        const portrait = phone.viewportSize();
        await options.click();
        const report = phone.getByRole('button', { name: 'Report room', exact: true });
        await report.focus();
        await expect(report).toBeFocused();
        await phone.setViewportSize({ width: portrait.height, height: portrait.width });
        await expect(options).toBeHidden();
        await expect(report).toBeFocused();
        await phone.setViewportSize(portrait);
        await expect(options).toBeFocused();
        await expect(phone.locator('[data-report-room]')).toBeHidden();
        await phone.getByRole('button', { name: 'Room call', exact: true }).click();
        await expect(audioSetup).toBeVisible();
        await Promise.all([joinVoice(gameHost.page, origin), joinVoice(gameGuest.page, origin)]);
        await Promise.all([expectReceivedVoice(gameHost.page), expectReceivedVoice(gameGuest.page)]);
        for (const { page } of [gameHost, gameGuest]) {
            const shelves = page.locator('[data-game-night][data-choose-game] > details:not([hidden]) > summary');
            await expect(shelves).toHaveCount(9);
            await expect(page.getByRole('combobox', { name: 'Switch game' })).toBeHidden();
        }
        console.log('PASS Open Game Night shows all nine games, supports an in-app guest invite, and decodes voice both ways.');

        const hostCall = gameHost.page.locator('#game-night-call'), guestCall = gameGuest.page.locator('#game-night-call');
        for (const [page, call] of [[gameHost.page, hostCall], [gameGuest.page, guestCall]]) {
            if (!await call.isVisible()) await page.locator('[data-call-toggle]').click();
        }
        const allowCamera = hostCall.getByRole('button', { name: 'Allow room cameras', exact: true });
        if (await allowCamera.isVisible()) await allowCamera.click();
        await guestCall.getByLabel('I am 18 or older').check();
        await guestCall.getByRole('button', { name: 'Turn camera on', exact: true }).tap();
        const turnCameraOff = guestCall.getByRole('button', { name: 'Turn camera off', exact: true });
        await expect(turnCameraOff).toBeEnabled();
        const gameMic = guestCall.locator('[data-call-mic]');
        await gameMic.tap();
        await expect(gameMic).toHaveText('Unmute mic');
        await expect(hostCall.locator('[data-call-peers]')).toContainText('Mic off');
        const captureBeforeMic = await gameGuest.page.evaluate(() => window.testMediaCaptures.length);
        holdGuestMic = true;
        await gameMic.tap();
        await expect.poll(() => heldDeviceRosters.length).toBeGreaterThan(0);
        await turnCameraOff.tap();
        assert.equal(await gameMic.textContent(), 'Starting…', 'turning a camera off keeps the pending microphone');
        await expect(gameMic).toBeDisabled();
        await expect(turnCameraOff).toBeHidden();
        await gameMic.evaluate(button => button.click());
        assert.equal(await gameGuest.page.evaluate(() => window.testMediaCaptures.length), captureBeforeMic + 1,
            'turning off the camera does not need a second microphone capture or tap');
        holdGuestMic = false;
        await gameGuest.page.evaluate(frames => {
            for (const raw of frames) window.delayedDeviceSocket.dispatchEvent(new MessageEvent('message', { data: raw }));
        }, heldDeviceRosters);
        await expect(gameMic).toHaveText('Mute mic');
        await expect(hostCall.locator('[data-call-peers]')).toContainText('Mic on · Camera off');
        await expectReceivedVoice(gameHost.page);

        // Delay the camera grant, then withdraw camera consent before muting.
        const adult = guestCall.getByLabel('I am 18 or older');
        await adult.check();
        heldDeviceRosters.length = 0;
        holdGuestMic = true;
        await guestCall.getByRole('button', { name: 'Turn camera on', exact: true }).tap();
        await expect.poll(() => heldDeviceRosters.length).toBeGreaterThan(0);
        await adult.uncheck();
        await gameMic.tap();
        await expect(gameMic).toHaveText('Unmute mic');
        await expect(hostCall.locator('[data-call-peers]')).toContainText('Mic off · Camera off');
        await expect.poll(() => heldDeviceRosters.some(raw => {
            const { tracks } = JSON.parse(raw);
            return tracks.audio === false && tracks.video === false;
        })).toBe(true);
        holdGuestMic = false;
        await gameGuest.page.evaluate(frames => {
            for (const raw of frames) window.delayedDeviceSocket.dispatchEvent(new MessageEvent('message', { data: raw }));
        }, heldDeviceRosters);
        await expect(turnCameraOff).toBeHidden();
        await gameMic.tap();
        await expect(gameMic).toHaveText('Mute mic');
        await expect(hostCall.locator('[data-call-peers]')).toContainText('Mic on · Camera off');
        await expectReceivedVoice(gameHost.page);
        console.log('PASS Withdrawing camera consent while starting the camera never blocks muting or retrying the microphone.');
        await hostCall.getByRole('button', { name: 'Hide call controls', exact: true }).click();
        await guestCall.getByRole('button', { name: 'Hide call controls', exact: true }).click();
        console.log('PASS Turning off a live camera keeps one pending microphone capture and resumes decoded audio.');

        await gameHost.page.getByRole('button', { name: 'Room address', exact: true }).click();
        const address = await gameHost.page.locator('[data-game-share-value]').inputValue();
        await gameHost.page.getByRole('dialog', { name: 'Game Night room address' })
            .getByRole('button', { name: 'Done', exact: true }).click();
        await gameHost.page.locator('.arcade-chess > summary').click();
        await expect(gameHost.page.getByRole('combobox', { name: 'Switch game' })).toBeVisible();
        await gameHost.page.getByRole('button', { name: 'Open Chess match', exact: true }).click();
        await expect(gameHost.page.locator('[data-chess-status]')).toContainText(/Waiting/i);
        const { page: linkedGuest } = await visitor(browser, origin, 'GameLinkGuest', true, address);
        await expect(linkedGuest.locator('[data-chat-context]')).toHaveText(gameRoom);
        await expect(linkedGuest.getByRole('link', { name: 'Back to Stalemate', exact: true })).toHaveAttribute('href', 'https://stalemate.band/');
        const roomLink = new URL(address);
        assert.equal(roomLink.pathname, '/');
        assert.equal(roomLink.search, '?via=stalemate');
        const target = new URLSearchParams(roomLink.hash.slice(1));
        assert.equal(target.get('room'), gameRoom);
        assert.match(target.get('ref'), /^[a-f0-9]{32}$/);
        console.log('PASS The public Game Night Room address takes a fresh phone directly to the exact open room and preserves the band entry.');

        await expect(gameHost.page.getByRole('list', { name: 'Room participants' })
            .getByRole('button', { name: 'GameLinkGuest', exact: true })).toBeVisible();
        const table = gameHost.page.locator('.arcade-chess');
        await table.getByRole('button', { name: 'Invite a friend', exact: true }).click();
        const invites = gameHost.page.getByRole('dialog', { name: 'Invite a guest' });
        await expect(invites.getByRole('button', { name: 'Invite GameGuest', exact: true })).toBeEnabled();
        await invites.getByRole('button', { name: 'Invite GameLinkGuest', exact: true }).click();
        const play = linkedGuest.locator('[data-game-offer]').getByRole('button', { name: 'Play Royal Flush Chess', exact: true });
        await expect(play).toBeVisible();
        const guestBoard = linkedGuest.locator('.arcade-chess #board');
        await expect(guestBoard).toHaveCount(1);
        await expect(guestBoard).toBeHidden();
        const guestShelf = linkedGuest.locator('.arcade-chess');
        if (!await guestShelf.evaluate(shelf => shelf.open)) await guestShelf.locator(':scope > summary').tap();
        await expect(guestShelf).toHaveJSProperty('open', true);
        await play.tap();
        await expect(linkedGuest.locator('[data-chat-context]')).toHaveText(gameRoom);
        await expect(linkedGuest.locator('[data-chess-status]')).toHaveText('You’re Black · White to move');
        for (const square of ['e2', 'e4']) await table.locator(`[data-square="${square}"]`).click();
        await expect(linkedGuest.getByRole('button', { name: 'e4, White pawn', exact: true })).toBeVisible();
        await linkedGuest.context().close();
        console.log('PASS Someone already in Game Night can explicitly accept a seat invitation and play the same live match.');

    }
} finally {
    try { await browser?.close(); }
    finally { await mf.dispose(); }
}
