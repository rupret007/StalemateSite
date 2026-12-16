// Exercise the private preview in independent browser sessions.
import { readFile } from 'node:fs/promises';
import { release } from 'node:os';
import { chromium, webkit, devices, expect } from '@playwright/test';

const origin = (await readFile(process.argv[2], 'utf8')).trim();
const token = (await readFile(process.argv[3], 'utf8')).trim();
const entry = new URL('/join/' + token, origin);
const suffix = Math.random().toString(36).slice(2, 7);
const chromiumArgs = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
// The separate engines on the Nuc's WSL network cannot resolve each other's
// mDNS names. Keep real ICE and media enabled in the isolated browser test.
if (/microsoft/i.test(release())) chromiumArgs.push('--disable-features=WebRtcHideLocalIpsWithMdns');
const browsers = await Promise.all([
    chromium.launch({ args: chromiumArgs }),
    webkit.launch()
]);
const errors = [], tableArtFailures = [], pages = [];
async function makePage(phone = false) {
    const options = phone ? devices['iPhone 15'] : { viewport: { width: 1400, height: 900 } };
    const context = await browsers[phone ? 1 : 0].newContext({ ...options, ignoreHTTPSErrors: true });
    const page = await context.newPage();
    pages.push(page);
    await page.addInitScript(() => {
        document.addEventListener('click', event => {
            const link = event.target.closest('[data-email-invite-launch]');
            if (link?.protocol !== 'mailto:') return;
            event.preventDefault();
            window.lastEmailDraft = link.href;
        });
    });
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => {
        const { pathname } = new URL(response.url());
        if (pathname.includes('/table-art/') && response.status() >= 400) tableArtFailures.push(pathname);
    });
    await page.route('https://www.youtube.com/iframe_api', route => route.fulfill({
        path: 'tests/e2e/support/fake-youtube.js', contentType: 'text/javascript'
    }));
    return page;
}
async function admit(page, link, nickname, { reloadBeforeJoining = false } = {}) {
    const alreadyAdmitted = (await page.request.get(origin + '/beta/state')).ok();
    if (!alreadyAdmitted) {
        const preview = await page.request.head(link);
        expect(preview.status()).toBe(200);
        expect(preview.headers()['set-cookie']).toBeUndefined();
        const crossOrigin = await page.request.post(link, { headers: { Origin: 'https://untrusted.invalid' } });
        expect(crossOrigin.status()).toBe(403);
        expect(crossOrigin.headers()['set-cookie']).toBeUndefined();
    }
    await page.goto(link);
    if (reloadBeforeJoining) await page.reload();
    expect(new URL(page.url()).pathname === new URL(link).pathname).toBe(true);
    if (!alreadyAdmitted) expect((await page.request.get(origin + '/beta/state')).status()).toBe(401);
    await page.getByRole('button', { name: 'Choose a nickname and join' }).click();
    await expect(page).toHaveURL(/\/lobby\/(?:[?#].*)?$/);
    await page.getByRole('textbox', { name: 'Your nickname' }).fill(nickname);
    await page.locator('[data-enter]').click();
    await expect(page.locator('[data-connection]')).toHaveText('Connected');
}
async function invite(host, target, { button = target === '#stalemate' ? 'Invite link' : 'Invite people' } = {}) {
    const trigger = host.getByRole('button', { name: button, exact: true });
    const share = host.getByRole('button', { name: 'Share link or email', exact: true });
    await (button === 'Invite people' ? trigger.or(share) : trigger).click();
    const dialog = host.getByRole('dialog', { name: 'Invite to this room' });
    const url = new URL(await dialog.getByLabel('Room invite link').inputValue());
    expect(url.origin).toBe(origin);
    expect(url.pathname === entry.pathname).toBe(true);
    if (target === '#stalemate') {
        expect(url.searchParams.has('room')).toBe(false);
        expect(url.searchParams.has('room-ref')).toBe(false);
    } else {
        expect(url.searchParams.get('room')).toBe(target);
        expect(url.searchParams.get('room-ref')).toMatch(/^[a-f0-9]{32}$/);
    }
    await host.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    await dialog.getByRole('button', { name: 'Copy link', exact: true }).click();
    await expect(dialog.getByRole('region', { name: 'Share the room link' }).getByRole('status')).toHaveText('Link copied.');
    expect(await host.evaluate(() => navigator.clipboard.readText()) === url.href).toBe(true);
    const emailButton = dialog.getByRole('button', { name: 'Invite by email' });
    const viewport = host.viewportSize();
    await host.setViewportSize({ width: 375, height: 667 });
    await host.evaluate(() => { window.lastEmailDraft = ''; });
    await emailButton.click();
    const email = host.getByRole('dialog', { name: 'Invite by email' });
    const recipient = email.getByRole('textbox', { name: 'Recipient email' });
    await expect(recipient).toBeFocused();
    const copy = email.getByRole('button', { name: 'Copy invite link' });
    await copy.click();
    await expect(email.getByRole('status')).toHaveText('Invite link copied.');
    expect(await host.evaluate(() => navigator.clipboard.readText()) === url.href).toBe(true);
    expect(await host.evaluate(() => window.lastEmailDraft)).toBe('');
    await recipient.fill('friend+hangout@example.test');
    await email.getByRole('button', { name: 'Open email draft' }).click();
    const emailUri = new URL(await host.evaluate(() => window.lastEmailDraft));
    expect(emailUri.protocol).toBe('mailto:');
    expect(decodeURIComponent(emailUri.pathname)).toBe('friend+hangout@example.test');
    expect(emailUri.searchParams.get('subject')).toBe('Join me in Hang Out');
    expect(emailUri.searchParams.get('body')?.endsWith(url.href)).toBe(true);
    await copy.click();
    await expect(email.getByRole('status')).toHaveText('Invite link copied.');
    expect(await host.evaluate(() => navigator.clipboard.readText()) === url.href).toBe(true);
    if (target.startsWith('#bobross-')) {
        await host.evaluate(() => {
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true, value: { writeText: async () => { throw new DOMException('Test denial', 'NotAllowedError'); } }
            });
        });
        try {
            await copy.click();
            const manual = email.getByRole('textbox', { name: 'Invite link to copy' });
            await expect(manual).toBeFocused();
            expect(await manual.evaluate(input =>
                input.value.substring(input.selectionStart, input.selectionEnd)) === url.href).toBe(true);
            await expect(email.getByRole('status')).toHaveText('Select and copy the invite link.');
        } finally {
            await host.evaluate(() => { delete navigator.clipboard; });
        }
    }
    await email.getByRole('button', { name: 'Back' }).click();
    await expect(host.locator('[data-email-invite-link]')).toHaveValue('');
    await expect(emailButton).toBeFocused();
    await expect(host.locator('[data-email-invite-address]')).toHaveValue('');
    await host.setViewportSize(viewport);
    await dialog.getByRole('button', { name: 'Done' }).click();
    return url;
}
async function joinCall(page) {
    const skip = mediaPrompt(page).getByRole('button', { name: 'Skip for now' });
    if (await skip.isVisible()) await skip.click();
    await page.getByRole('button', { name: 'Room call', exact: true }).click();
    await expect(mediaPrompt(page).getByLabel('Microphone')).toBeFocused();
    await useMediaPrompt(page);
    await openCallControls(page);
    await expect(page.getByRole('button', { name: 'Unmute mic' })).toBeVisible();
}
const mediaPrompt = page => page.getByRole('form', { name: /^(Join room (audio|call)|Room call [(]optional[)])$/ });
async function useMediaPrompt(page, { mic = false, camera = false } = {}) {
    const prompt = mediaPrompt(page);
    await expect(prompt.getByLabel('Microphone')).not.toBeChecked();
    if (camera) {
        await expect(prompt.getByLabel('Camera', { exact: true })).not.toBeChecked();
        await prompt.getByLabel('Camera', { exact: true }).check();
        await expect(prompt.getByRole('button', { name: 'Confirm age first', exact: true })).toBeDisabled();
        await prompt.getByLabel('I’m 18 or older').check();
        await expect(prompt.getByRole('button', { name: 'Join with camera', exact: true })).toBeEnabled();
    }
    if (mic) await prompt.getByLabel('Microphone').check();
    const joinLabel = camera ? (mic ? 'Join with mic and camera' : 'Join with camera') : mic ? 'Join with mic' : 'Join muted';
    await prompt.getByRole('button', { name: joinLabel, exact: true }).click();
    await expect(prompt).toBeHidden();
    await expect(page.locator('[data-call-toggle]')).toHaveText(/Call joined|Play audio/);
}
async function openCallControls(page, { touch = false } = {}) {
    const toggle = page.locator('[data-call-toggle]');
    await expect(toggle).toHaveText(/^(Call joined|Play audio)$/);
    if (touch) await toggle.tap();
    else await toggle.click();
    await expect(page.locator('#game-night-call')).toBeVisible();
    await expect(toggle).toHaveText('Call joined');
}
async function checkMobileChat(page, stageSelector, returnLabel) {
    const stage = page.locator(stageSelector), composer = page.locator('[data-text]');
    const showChat = page.getByRole('button', { name: 'Show room chat', exact: true });
    await expect(stage).toBeVisible();
    await expect(composer).toBeHidden();
    await showChat.click();
    await expect(stage).toBeHidden();
    if (returnLabel === 'Back to video') await expect(page.locator('[data-game-offer-join]')).toBeVisible();
    await expect(composer).toBeInViewport();
    await composer.fill('A draft for this room');
    const navigation = page.getByRole('navigation', { name: 'Sections' });
    const roomTab = navigation.getByRole('button', { name: 'Room', exact: true });
    await expect(roomTab).toHaveAttribute('aria-current', 'true');
    await navigation.locator('[data-show="people"]').click();
    await expect(page.getByRole('complementary', { name: 'People' })).toBeVisible();
    await roomTab.click();
    await expect(stage).toBeVisible();
    await expect(composer).toBeHidden();
    await navigation.locator('[data-show="rooms"]').click();
    await expect(page.getByRole('heading', { name: 'Start a room', exact: true })).toBeVisible();
    await roomTab.click();
    await expect(stage).toBeVisible();
    await expect(composer).toBeHidden();
    await showChat.click();
    await expect(composer).toBeInViewport();
    await expect(composer).toHaveValue('A draft for this room');
    await page.getByRole('button', { name: returnLabel, exact: true }).click();
    await expect(stage).toBeVisible();
    await expect(composer).toBeHidden();
    await expect(composer).toHaveValue('A draft for this room');
}
async function usePortraitCamera(page) {
    await page.evaluate(() => {
        const devices = navigator.mediaDevices;
        const capture = devices.getUserMedia.bind(devices);
        devices.getUserMedia = async constraints => {
            if (!constraints.video) return capture(constraints);
            const audio = constraints.audio ? await capture({ audio: constraints.audio }) : new MediaStream();
            const canvas = document.createElement('canvas');
            canvas.width = 240;
            canvas.height = 426;
            const ctx = canvas.getContext('2d');
            const paint = () => {
                ctx.fillStyle = '#197b87';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                ctx.fillStyle = '#efab6f';
                ctx.fillRect(48, 122, 144, 182);
            };
            paint();
            const [track] = canvas.captureStream(15).getVideoTracks();
            const timer = setInterval(() => {
                if (track.readyState === 'ended') clearInterval(timer);
                else paint();
            }, 66);
            const stream = new MediaStream([track, ...audio.getAudioTracks()]);
            window.portraitCapture = stream;
            return stream;
        };
    });
}
async function holdCameraResult(page) {
    await page.evaluate(() => {
        const devices = navigator.mediaDevices;
        const getUserMedia = devices.getUserMedia;
        devices.getUserMedia = constraints => {
            if (!constraints.video) return getUserMedia.call(devices, constraints);
            devices.getUserMedia = getUserMedia;
            // Capture actual tracks but deliver them to the app after the host changes policy.
            const capture = getUserMedia.call(devices, constraints);
            return new Promise((resolve, reject) => {
                window.completeHeldCamera = () => capture.then(stream => {
                    window.heldCameraTrack = stream.getVideoTracks()[0];
                    resolve(stream);
                }, reject);
            });
        };
    });
}
async function expectHeldCameraStopped(page) {
    await page.evaluate(() => window.completeHeldCamera());
    await expect.poll(() => page.evaluate(() => window.heldCameraTrack.readyState)).toBe('ended');
}
async function expectFullCameraFrame(video, orientation) {
    await expect(video).toBeVisible();
    await expect.poll(() => video.evaluate(element => ({
        orientation: element.videoWidth && element.videoHeight
            ? element.videoWidth < element.videoHeight ? 'portrait' : 'landscape' : 'waiting',
        fit: getComputedStyle(element).objectFit,
        playing: element.currentTime > 0
    }))).toEqual({ orientation, fit: 'contain', playing: true });
}
const expandCamera = video => video.locator('..').getByRole('button', { name: 'Expand camera' });
async function checkExpandedCamera(page, inline) {
    const view = page.getByRole('dialog', { name: 'Expanded camera' });
    const player = page.locator('[data-camera-viewer] video');
    const expand = expandCamera(inline);
    await expect(expand).toBeVisible();
    await expand.click();
    await expect(view).toBeVisible();
    await expect.poll(() => inline.evaluate(original => {
        const dialog = document.querySelector('[data-camera-viewer]');
        const video = dialog.querySelector('video');
        const rect = dialog.getBoundingClientRect();
        return rect.width >= innerWidth - 1 && rect.height >= innerHeight - 1
            && video.currentTime > 0 && video.muted && video.playsInline
            && video.srcObject.getAudioTracks().length === 0
            && video.srcObject.getVideoTracks()[0] === original.srcObject.getVideoTracks()[0];
    })).toBe(true);
    await expect(player).toHaveCSS('object-fit', 'contain');
    await view.getByRole('button', { name: 'Fill screen' }).click();
    await expect(player).toHaveCSS('object-fit', 'cover');
    await view.getByRole('button', { name: 'Fit frame' }).click();
    await expect(player).toHaveCSS('object-fit', 'contain');
    await view.getByRole('button', { name: 'Close view' }).click();
    await expect(view).toBeHidden();
    await expect(expand).toBeFocused();
    await expect.poll(() => player.evaluate(video => video.srcObject === null)).toBe(true);
    await expect.poll(() => inline.evaluate(video => video.srcObject?.getVideoTracks()[0]?.readyState)).toBe('live');
}
const roomName = page => page.locator('[data-chat-context]');
const micOn = page => page.getByRole('button', { name: 'Mute mic', exact: true });
const scenario = process.env.ARCADE_RETEST_SCENARIO;
if (scenario !== undefined && scenario !== 'phone-recovery') throw new Error('Unknown ARCADE_RETEST_SCENARIO');
if (scenario === 'phone-recovery') try {
    const { verifyPhoneRecovery } = await import('./game-night-phone-recovery.mjs');
    await verifyPhoneRecovery({ expect, makePage, admit, useMediaPrompt, openCallControls, expectFullCameraFrame,
        usePortraitCamera, roomName, micOn, mediaPrompt, entry, suffix, errors, pages });
} catch (error) {
    console.error(String(error.stack || error).replaceAll(token, '[redacted]'));
    process.exitCode = 1;
} finally {
    await Promise.all(browsers.map(browser => browser.close()));
} else try {
    const [host, safari, friend] = await Promise.all([makePage(), makePage(true), makePage()]);
    const names = ['RoomHost', 'RoomWebKit', 'RoomChrome'].map(name => name + suffix);
    await admit(host, entry.href, names[0]);
    await usePortraitCamera(host);
    const tiles = host.locator('[data-tiles]');
    const activityNames = ['Hang Out', 'Watch together', 'Paint along', 'Jam'];
    await expect(tiles.getByRole('button')).toHaveCount(activityNames.length);
    for (const name of activityNames) await expect(tiles.getByRole('button', { name, exact: true })).toBeVisible();
    const games = host.getByRole('region', { name: 'Games', exact: true });
    await expect(games.getByRole('button', { name: 'Multiplayer', exact: true })).toHaveAccessibleDescription('Game Night with friends or computers.');
    await expect(games.locator('[data-start="game"] b')).toBeVisible();
    await expect(games.getByRole('button', { name: 'Single player', exact: true })).toBeVisible();
    const lobbyInvite = await invite(host, '#stalemate');
    expect(lobbyInvite.pathname === entry.pathname).toBe(true);
    console.log('PASS Lobby chat offers the same invite controls without attaching a room reference.');
    await expect.poll(() => host.evaluate(() => getComputedStyle(document.documentElement)
        .getPropertyValue('--suite-card-red').trim())).toBe('#c8252c');
    for (const name of ['felt-noise', 'card-back-weave', 'paper-texture']) {
        const art = await host.request.get(origin + '/assets/table-art/' + name + '.svg');
        expect(art.ok()).toBe(true);
    }
    await host.getByRole('button', { name: /^Paint along/ }).click();
    await expect(roomName(host)).toHaveText(/^#bobross-/);
    const room = await roomName(host).textContent();
    await expect(host.locator('[data-people-room]')).toHaveText(room);
    await expect(host.locator('[data-people-count]')).toHaveText('1 here');
    const link = await invite(host, room, { button: 'Invite friends' });
    await Promise.all([admit(safari, link.href, names[1], { reloadBeforeJoining: true }), admit(friend, link.href, names[2])]);
    for (const page of [safari, friend]) await expect(roomName(page)).toHaveText(room);
    console.log('PASS Invite friends in People brings two fresh guests straight into the room.');
    await useMediaPrompt(host, { mic: true, camera: true });
    if (process.env.ROOM_MEDIA_JOIN_SCREENSHOT) await safari.screenshot({ path: process.env.ROOM_MEDIA_JOIN_SCREENSHOT });
    await safari.evaluate(() => {
        const play = HTMLMediaElement.prototype.play;
        let clicked = false;
        document.addEventListener('click', event => {
            if (event.target.closest('[data-call-toggle]')) clicked = true;
        }, { capture: true });
        HTMLMediaElement.prototype.play = function () {
            if (!clicked && this.matches('[data-call-peers] audio')) {
                this.autoplay = false;
                this.pause();
                this.addEventListener('playing', () => { if (!clicked) this.pause(); }, { once: true });
                return new Promise(() => {});
            }
            return play.call(this);
        };
    });
    await useMediaPrompt(safari);
    console.log('PASS one room-entry action starts mic and camera, with a separate listen-only choice.');
    const localPreview = host.getByLabel('Your muted camera preview');
    await expectFullCameraFrame(localPreview, 'portrait');
    const hostViewport = host.viewportSize();
    await host.setViewportSize({ width: 393, height: 700 });
    await expectFullCameraFrame(localPreview, 'portrait');
    await expect(localPreview).toBeInViewport({ ratio: 1 });
    await expect.poll(() => localPreview.evaluate(video => {
        const rect = video.getBoundingClientRect(), rail = video.closest('[data-act-tiles]').getBoundingClientRect();
        const expand = video.parentElement.querySelector('.camera-expand').getBoundingClientRect();
        return Math.abs(rect.width / rect.height - video.videoWidth / video.videoHeight) < 0.05
            && Math.abs((rect.left + rect.right) / 2 - (rail.left + rail.right) / 2) < 3
            && expand.left >= rect.right && expand.right <= rail.right;
    })).toBe(true);
    await checkExpandedCamera(host, localPreview);
    if (process.env.ROOM_CAMERA_FILL_SCREENSHOT) await host.screenshot({ path: process.env.ROOM_CAMERA_FILL_SCREENSHOT });
    await host.setViewportSize(hostViewport);
    const cameraChecks = await Promise.allSettled([safari, friend].map(async page => {
        if (page === friend) await page.getByRole('button', { name: 'See cameras' }).click();
        else await expect(page.getByRole('button', { name: 'Show room chat' })).toBeVisible();
        const video = page.getByLabel('Camera from ' + names[0], { exact: true });
        await expectFullCameraFrame(video, 'portrait');
        await expect.poll(() => video.evaluate(media => ({
            muted: media.muted, inline: media.playsInline,
            decoded: media.videoWidth > 0, playing: media.currentTime > 0,
            remoteLive: !!media.srcObject?.getVideoTracks().some(track => track.readyState === 'live' && !track.muted)
        }))).toEqual({ muted: true, inline: true, decoded: true, playing: true, remoteLive: true });
    }));
    for (const [index, result] of cameraChecks.entries()) {
        const browser = index === 0 ? 'WebKit' : 'Chromium';
        console.log(result.status === 'fulfilled' ? `PASS ${browser} remote camera playback with local camera off.`
            : `FAIL ${browser} camera playback: ${String(result.reason)}`);
    }
    await friend.getByRole('button', { name: 'Turn on camera', exact: true }).click();
    const secondConsent = friend.getByRole('dialog', { name: 'Camera on?' });
    await secondConsent.getByRole('checkbox').check();
    await secondConsent.locator('[data-cam-yes]').click();
    const cameraStrip = safari.locator('[data-act-camera-strip]');
    await expect(cameraStrip.locator('video')).toHaveCount(2);
    await expectFullCameraFrame(safari.getByLabel('Camera from ' + names[2], { exact: true }), 'landscape');
    await checkExpandedCamera(safari, safari.getByLabel('Camera from ' + names[2], { exact: true }));
    const stage = safari.locator('[data-activity]'), lesson = safari.locator('[data-act-player]');
    for (const [width, height] of [[393, 852], [375, 667], [320, 568]]) {
        await safari.setViewportSize({ width, height });
        await expect.poll(() => stage.evaluate(activity => {
            const area = activity.getBoundingClientRect(), frame = activity.querySelector('[data-act-player]').getBoundingClientRect();
            const cameras = [...activity.querySelectorAll('[data-act-tiles] video')].map(video => video.getBoundingClientRect());
            return area.top >= 0 && area.bottom <= innerHeight + 1 && cameras.length === 2
                && cameras.every(camera => camera.top >= area.top && camera.bottom <= frame.top
                    && camera.left >= area.left && camera.right <= area.right + 1 && camera.height >= 60)
                && frame.bottom <= area.bottom + 1 && frame.height >= 108 && frame.width <= innerWidth;
        })).toBe(true);
    }
    await expect(safari.locator('[data-say]')).toBeHidden();
    await safari.getByRole('button', { name: 'Show room chat' }).click();
    await expect(stage).toBeHidden();
    await safari.locator('[data-text]').fill('Bit more blue here');
    await safari.locator('.phonetabs [data-show="people"]').click();
    await safari.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Room', exact: true }).click();
    await expect(lesson).toBeInViewport({ ratio: 1 });
    await expect(safari.locator('[data-text]')).toHaveValue('Bit more blue here');
    await expect(safari.locator('[data-say]')).toBeHidden();
    if (process.env.ARCADE_RETEST_SCREENSHOT) await safari.screenshot({ path: process.env.ARCADE_RETEST_SCREENSHOT });
    await safari.setViewportSize({ width: 393, height: 852 });
    console.log('PASS two cameras and the lesson fit above navigation at 393, 375 and 320px. Chat preserves its draft.');

    await joinCall(friend);
    await expect(safari.locator('[data-call-toggle]')).toHaveText('Play audio');
    await Promise.all([host, safari].map(openCallControls));
    await expect.poll(() => safari.locator('[data-call-peers] li').filter({ hasText: names[0] }).locator('audio').evaluate(audio =>
        !audio.paused && audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && audio.currentTime > 0)).toBe(true);
    await expect(micOn(host)).toBeVisible();
    await expect(safari.getByRole('button', { name: 'Unmute mic' })).toBeVisible();
    for (const page of [safari, friend]) {
        const peer = page.locator('[data-call-peers] li').filter({ hasText: names[0] });
        await expect(peer).toContainText('Mic on');
        await expect.poll(() => peer.locator('audio').evaluate(audio =>
            !!audio.srcObject?.getAudioTracks().some(track => track.readyState === 'live' && !track.muted))).toBe(true);
    }
    await friend.getByRole('button', { name: 'Unmute mic' }).click();
    await expect(micOn(friend)).toBeVisible();
    const reply = host.locator('[data-call-peers] li').filter({ hasText: names[2] });
    await expect.poll(() => reply.locator('audio').evaluate(audio =>
        !!audio.srcObject?.getAudioTracks().some(track => track.readyState === 'live' && !track.muted))).toBe(true);
    await micOn(host).click();
    await expect(safari.locator('[data-call-peers] li').filter({ hasText: names[0] })).toContainText('Mic off');
    console.log('PASS muted call entry, audio to WebKit and Chromium, audio back to the host, and mute.');

    await host.getByRole('button', { name: 'Leave', exact: true }).click();
    await host.getByRole('button', { name: 'Jam', exact: true }).click();
    await expect(roomName(host)).toHaveText(/^#jam-/);
    const jam = await roomName(host).textContent();
    const jamLink = await invite(host, jam);
    const jamGuest = await makePage(true);
    await admit(jamGuest, jamLink.href, 'JamFriend' + suffix);
    await expect(roomName(jamGuest)).toHaveText(jam);
    await checkMobileChat(jamGuest, '[data-jam]', 'Back to Jam');
    await Promise.all([host, jamGuest].map(joinCall));
    const jamCamera = jamGuest.getByLabel('Camera from ' + names[0], { exact: true });
    await expect(jamCamera).toBeHidden();
    await host.getByRole('button', { name: 'Turn on camera', exact: true }).click();
    const jamConsent = host.getByRole('dialog', { name: 'Camera on?' });
    await expect(jamConsent.getByRole('checkbox')).not.toBeChecked();
    await jamConsent.locator('[data-cam-yes]').click();
    await expect(host.locator('[data-toast]')).toHaveText('Tick the 18+ box first.');
    await expect(jamCamera).toBeHidden();
    await jamConsent.getByRole('checkbox').check();
    await jamConsent.locator('[data-cam-yes]').click();
    await expectFullCameraFrame(jamCamera, 'portrait');
    const originalJamTrack = await jamCamera.evaluate(video => video.srcObject.getVideoTracks()[0].id);
    const jamPlaybackBeforeMusic = await jamCamera.evaluate(video => video.currentTime);
    await host.getByLabel('WebJam invitation', { exact: true }).fill('webjam://join/rehearsal-test');
    await host.locator('[data-jam-form]').getByRole('button', { name: 'Share', exact: true }).click();
    await host.getByRole('button', { name: 'Unmute mic' }).click();
    await expect(micOn(host)).toBeVisible();
    await host.getByRole('button', { name: 'Switch to WebJam music' }).click();
    for (const page of [host, jamGuest]) {
        await expect(page.locator('[data-jam-audio-current]')).toContainText('WebJam music is active');
        await expect(page.locator('[data-call-toggle]')).toBeHidden();
        await expect(page.locator('[data-call-mic]')).toBeHidden();
    }
    await expectFullCameraFrame(jamCamera, 'portrait');
    expect(await jamCamera.evaluate(video => video.srcObject.getVideoTracks()[0].id)).toBe(originalJamTrack);
    await expect.poll(() => jamCamera.evaluate(video => video.currentTime)).toBeGreaterThan(jamPlaybackBeforeMusic);
    await host.getByRole('button', { name: 'Switch to room talk' }).click();
    for (const page of [host, jamGuest]) {
        await expect(page.locator('[data-jam-audio-current]')).toContainText('Room talk');
        await joinCall(page);
        await expect(micOn(page)).toBeHidden();
    }
    await expectFullCameraFrame(jamCamera, 'portrait');
    expect(await jamCamera.evaluate(video => video.srcObject.getVideoTracks()[0].id)).toBe(originalJamTrack);
    await checkExpandedCamera(jamGuest, jamCamera);
    await expandCamera(jamCamera).click();
    await host.getByRole('button', { name: 'Turn off camera', exact: true }).click();
    await expect(jamCamera).toBeHidden();
    await expect(jamGuest.getByRole('dialog', { name: 'Expanded camera' })).toBeHidden();
    await expect(jamGuest.locator('[data-call-toggle]')).toBeFocused();
    expect(cameraChecks.map(result => result.status)).toEqual(['fulfilled', 'fulfilled']);
    console.log('PASS Jam keeps chat separate and switches everyone between room talk and WebJam without interrupting the camera.');

    await host.getByRole('button', { name: /^Watch together/ }).click();
    await expect(roomName(host)).toHaveText(/^#watch-/);
    const watch = await invite(host, await roomName(host).textContent());
    await admit(safari, watch.href, 'VideoFriend' + suffix);
    await expect(roomName(safari)).toHaveText(watch.searchParams.get('room'));
    const watchSetup = mediaPrompt(safari);
    await watchSetup.getByLabel('Camera', { exact: true }).check();
    await watchSetup.getByRole('button', { name: 'Skip for now' }).click();
    await expect(safari.getByRole('button', { name: 'Room call', exact: true })).toBeFocused();
    await safari.getByRole('button', { name: 'Room call', exact: true }).click();
    await expect(watchSetup.getByLabel('Microphone')).toBeFocused();
    await expect(watchSetup.getByLabel('Camera', { exact: true })).not.toBeChecked();
    await expect(watchSetup.getByRole('button', { name: 'Join muted', exact: true })).toBeInViewport({ ratio: 1 });
    await watchSetup.getByRole('button', { name: 'Skip for now' }).click();
    await host.getByRole('textbox', { name: 'YouTube URL' }).fill('https://youtu.be/oh5p5f5_-7A');
    await host.getByRole('button', { name: 'Play video', exact: true }).click();
    await mediaPrompt(host).getByRole('button', { name: 'Skip for now' }).click();
    await host.getByRole('button', { name: 'Turn on camera', exact: true }).click();
    const watchConsent = host.getByRole('dialog', { name: 'Camera on?' });
    await watchConsent.getByRole('checkbox').check();
    await watchConsent.locator('[data-cam-yes]').click();
    const watchCamera = safari.getByLabel('Camera from ' + names[0], { exact: true });
    await expectFullCameraFrame(watchCamera, 'portrait');
    await safari.setViewportSize({ width: 320, height: 568 });
    await expect(watchCamera).toBeInViewport({ ratio: 1 });
    await checkExpandedCamera(safari, watchCamera);
    await expect(safari.locator('[data-game-offer][data-passive-return]')).toHaveCount(1);
    await expect(safari.locator('[data-game-offer]')).toBeHidden();
    await expect(safari.locator('[data-act-player]')).toBeInViewport({ ratio: 1 });
    await checkMobileChat(safari, '[data-activity]', 'Back to video');
    await expect(watchCamera).toBeInViewport({ ratio: 1 });
    await expect(safari.locator('[data-act-player]')).toBeInViewport({ ratio: 1 });
    await safari.setViewportSize({ width: 393, height: 852 });
    console.log('PASS Watch Together opens the exact room, restores media choices after skipping, and keeps video separate from chat.');

    await host.getByRole('button', { name: 'Multiplayer', exact: true }).click();
    await expect(roomName(host)).toHaveText(/^#game-/);
    const game = await invite(host, await roomName(host).textContent());
    await useMediaPrompt(host, { mic: true, camera: true });
    await admit(safari, game.href, 'GameFriend' + suffix);
    await expect(roomName(safari)).toHaveText(game.searchParams.get('room'));
    const chooser = safari.getByRole('combobox', { name: 'Switch game' });
    await safari.setViewportSize({ width: 320, height: 568 });
    await expect(chooser).toBeInViewport({ ratio: 1 });
    await expect(safari.getByRole('button', { name: /^(play here|choose a game)$/i })).toHaveCount(0);
    await chooser.selectOption('chess');
    await safari.setViewportSize({ width: 393, height: 852 });
    const table = safari.locator('.arcade-chess[open]');
    await expect(table).toBeVisible();
    await checkMobileChat(safari, '[data-game-night]', 'Back to game');
    await expect(table).toBeVisible();
    await safari.getByRole('button', { name: 'Show room chat', exact: true }).click();
    await expect(chooser).toBeHidden();
    await safari.getByRole('button', { name: 'Back to game', exact: true }).click();
    await chooser.selectOption('chess');
    await expect(table).toBeVisible();
    await host.getByRole('combobox', { name: 'Switch game' }).selectOption('chess');
    await host.getByRole('button', { name: 'Open Chess match', exact: true }).click();
    await safari.getByRole('button', { name: 'Join as Black', exact: true }).click();
    await safari.setViewportSize({ width: 390, height: 760 });
    const board = safari.locator('#board');
    await expect.poll(() => board.evaluate(element =>
        element.getBoundingClientRect().width / element.parentElement.clientWidth)).toBeGreaterThanOrEqual(0.95);
    await expect(board).toBeInViewport({ ratio: 1 });
    if (process.env.ARCADE_RETEST_CHESS_SCREENSHOT) await safari.screenshot({ path: process.env.ARCADE_RETEST_CHESS_SCREENSHOT });
    await safari.getByRole('button', { name: 'Show room chat', exact: true }).click();
    await host.locator('[data-square="e2"]').click();
    await host.locator('[data-square="e4"]').click();
    await expect(host.getByRole('button', { name: 'e4, White pawn' })).toBeVisible();
    await safari.getByRole('button', { name: 'Room call', exact: true }).click();
    await safari.evaluate(() => {
        const play = HTMLMediaElement.prototype.play;
        let clicked = false;
        document.addEventListener('click', event => {
            if (event.target.closest('[data-call-toggle]')) clicked = true;
        }, { capture: true });
        HTMLMediaElement.prototype.play = function () {
            if (!clicked && this.matches('[data-call-peers] audio')) {
                // Rejecting an explicit play() does not stop the browser's native autoplay.
                this.autoplay = false;
                this.pause();
                return Promise.reject(new DOMException('Fixture requires a playback gesture', 'NotAllowedError'));
            }
            return play.call(this);
        };
    });
    await useMediaPrompt(safari);
    await expect(safari.locator('[data-call-toggle]')).toHaveText('Play audio');
    await openCallControls(safari, { touch: true });
    const gameAudio = safari.locator('#game-night-call [data-call-peers] audio');
    await expect.poll(() => gameAudio.evaluate(audio =>
        !audio.paused && audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && audio.currentTime > 0)).toBe(true);
    await gameAudio.evaluate(audio => {
        audio.autoplay = false;
        audio.pause();
    });
    const retryAudio = safari.getByRole('button', { name: 'Play call audio from ' + names[0], exact: true });
    await expect(retryAudio).toBeVisible();
    const pausedAt = await gameAudio.evaluate(audio => audio.currentTime);
    await retryAudio.focus();
    await retryAudio.press('Enter');
    await expect(retryAudio).toBeHidden();
    await expect.poll(() => gameAudio.evaluate(audio => audio.currentTime)).toBeGreaterThan(pausedAt);
    await expect(safari.getByRole('button', { name: 'Actions for ' + names[0], exact: true })).toBeFocused();
    await expect(safari.getByRole('button', { name: 'Unmute mic' })).toBeVisible();
    const gameCamera = safari.locator('[data-call-peers]').getByLabel('Camera from ' + names[0], { exact: true });
    await expectFullCameraFrame(gameCamera, 'portrait');
    await expect(gameCamera).toBeInViewport({ ratio: 1 });
    await expect.poll(() => gameCamera.evaluate(video => video.videoWidth > 0 && video.currentTime > 0)).toBe(true);
    await checkExpandedCamera(safari, gameCamera);
    await gameCamera.evaluate(video => video.pause());
    const retryCamera = safari.locator('[data-call-peers]').getByRole('button', { name: 'Play camera from ' + names[0], exact: true });
    await expect(retryCamera).toBeVisible();
    await retryCamera.focus();
    await retryCamera.press('Enter');
    await expect.poll(() => gameCamera.evaluate(video => !video.paused && video.videoWidth > 0)).toBe(true);
    await expect(retryCamera).toBeHidden();
    await expect(safari.getByRole('button', { name: 'Actions for ' + names[0], exact: true })).toBeFocused();
    await expect(safari.locator('[data-say]')).toBeVisible();
    await safari.getByRole('button', { name: 'Back to game', exact: true }).click();
    await expect(safari.getByRole('button', { name: 'e4, White pawn' })).toBeVisible();
    console.log('PASS Game Night keeps the board and chat accessible and plays the remote camera inline in WebKit.');

    await host.getByRole('button', { name: /^Hang Out$/ }).click();
    await host.getByLabel('Room name').fill('retest-' + suffix);
    await host.getByRole('button', { name: 'Open room', exact: true }).click();
    await expect(roomName(host)).toHaveText('#retest-' + suffix);
    await useMediaPrompt(host, { mic: true, camera: true });
    const ownCamera = host.getByLabel('Your muted call camera preview');
    await expectFullCameraFrame(ownCamera, 'portrait');
    await ownCamera.evaluate(video => {
        window.hangOutCameraTrack = video.srcObject.getVideoTracks()[0];
        window.hangOutMicTrack = window.portraitCapture.getAudioTracks()[0];
    });
    const chat = await invite(host, await roomName(host).textContent());
    await admit(safari, chat.href, 'ChatFriend' + suffix);
    await expect(roomName(safari)).toHaveText(chat.searchParams.get('room'));
    await expect(safari.locator('[data-say]')).toBeVisible();
    await expect(safari.locator('[data-room-chat-toggle]')).toBeHidden();
    await expect(safari.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Chat', exact: true })).toBeVisible();
    await expect(safari.locator('[data-activity]')).toBeHidden();
    await expect(mediaPrompt(safari).getByLabel('Camera', { exact: true })).toBeVisible();
    await expect(mediaPrompt(safari).getByLabel('Camera', { exact: true })).not.toBeChecked();
    await expect(mediaPrompt(safari).getByRole('button', { name: 'Chat only' })).toBeVisible();
    await useMediaPrompt(safari);
    const hangOutCamera = safari.locator('[data-call-peers]').getByLabel('Camera from ' + names[0], { exact: true });
    await expectFullCameraFrame(hangOutCamera, 'portrait');
    await checkExpandedCamera(safari, hangOutCamera);
    await expect(safari.getByRole('button', { name: 'Unmute mic' })).toBeVisible();
    await expect(safari.locator('[data-call-self]')).toBeHidden();
    await expect(safari.locator('[data-say]')).toBeVisible();

    const lateName = 'ChatCameraFriend' + suffix;
    await admit(friend, chat.href, lateName);
    await expect(roomName(friend)).toHaveText(chat.searchParams.get('room'));
    await usePortraitCamera(friend);
    await holdCameraResult(friend);
    await useMediaPrompt(friend, { mic: true, camera: true });
    await expect(friend.locator('[data-call-camera]')).toBeVisible();
    await expect(friend.locator('[data-call-camera]')).toBeDisabled();
    await host.getByRole('button', { name: 'Disable room cameras', exact: true }).click();
    await expect(ownCamera).toBeHidden();
    await expect(hangOutCamera).toBeHidden();
    await expect(friend.locator('[data-call-camera]')).toBeHidden();
    await expect.poll(() => host.evaluate(() => window.hangOutCameraTrack.readyState)).toBe('ended');
    await expect(micOn(host)).toBeVisible();
    expect(errors).toEqual([]);
    await safari.getByRole('button', { name: 'Leave call', exact: true }).click();
    await expect(safari.locator('#game-night-call')).toBeHidden();
    const callAgain = safari.getByRole('button', { name: 'Room call', exact: true });
    await expect(callAgain).toBeFocused();
    await callAgain.click();
    const chatSetup = mediaPrompt(safari);
    await expect(chatSetup.getByLabel('Microphone')).toBeFocused();
    await expect(chatSetup.getByLabel('Microphone')).not.toBeChecked();
    await expect(chatSetup.getByLabel('Camera', { exact: true })).not.toBeChecked();
    await chatSetup.getByRole('button', { name: 'Chat only' }).click();
    await expect(safari.locator('[data-say]')).toBeVisible();
    await expect(safari.locator('#game-night-call')).toBeHidden();
    await host.getByRole('button', { name: 'Allow room cameras', exact: true }).click();
    await expect(friend.locator('[data-call-camera]')).toBeVisible();
    await expectHeldCameraStopped(friend);
    await expect(micOn(friend)).toBeVisible();
    await expect(host.getByLabel('Camera from ' + lateName, { exact: true })).toBeHidden();

    await holdCameraResult(host);
    await host.locator('[data-call-adult]').check();
    await host.getByRole('button', { name: 'Turn camera on', exact: true }).click();
    await expect(host.locator('[data-call-status]')).toHaveText('Waiting for camera permission…');
    await host.getByRole('button', { name: 'Disable room cameras', exact: true }).click();
    await expect(host.locator('[data-call-camera]')).toBeHidden();
    await host.getByRole('button', { name: 'Allow room cameras', exact: true }).click();
    await expect(host.locator('[data-call-camera]')).toBeEnabled();
    await expectHeldCameraStopped(host);
    await expect(ownCamera).toBeHidden();
    await expect(micOn(host)).toBeVisible();
    await host.getByRole('button', { name: 'Turn camera on', exact: true }).click();
    await expectFullCameraFrame(ownCamera, 'portrait');
    await ownCamera.evaluate(video => { window.hangOutCameraTrack = video.srcObject.getVideoTracks()[0]; });
    await host.getByRole('tab', { name: '#lobby', exact: true }).click();
    await expect(host.locator('#game-night-call')).toBeHidden();
    await expect.poll(() => host.evaluate(() => [window.hangOutCameraTrack.readyState, window.hangOutMicTrack.readyState]))
        .toEqual(['ended', 'ended']);
    console.log('PASS Hang Out offers optional mic and camera, keeps chat visible, and stops capture when the host disables cameras or switches rooms.');
    expect(tableArtFailures).toEqual([]);
    console.log('PASS Addressed email drafts preserve the exact invite link in all five room types.');
} catch (error) {
    console.error(String(error.stack || error).replaceAll(token, '[redacted]'));
    for (const page of pages) console.dir(await page.evaluate(async () => Promise.all(
        [...(window.__lobbyRoom?.state?.pcs?.values() || [])].map(async ({ pc }) => {
            const reports = [...(await pc.getStats()).values()];
            return { state: pc.connectionState, ice: pc.iceConnectionState, gathering: pc.iceGatheringState,
                stats: reports.filter(report => ['inbound-rtp', 'outbound-rtp', 'candidate-pair'].includes(report.type))
                    .map(report => [report.type, report.state, report.packetsReceived, report.packetsSent, report.framesDecoded, report.framesEncoded, reports.find(codec => codec.id === report.codecId)?.mimeType]) };
        })
    )).catch(() => []), { depth: null });
    process.exitCode = 1;
} finally {
    await Promise.all(browsers.map(browser => browser.close()));
}
