// Run after npm run package:beta. Permissions are deterministic doubles with
// Chromium's fake microphone and a canvas-backed native camera track.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices, expect as playwrightExpect } from '@playwright/test';
import { openDemoFixture } from './support/open-demo-fixture.mjs';

const app = fileURLToPath(new URL('../../', import.meta.url));
const expect = playwrightExpect.configure({ timeout: 15000 });
const states = ['granted', 'denied', 'prompt'];
const activities = [
    { name: 'hang-out', kind: 'chat', callOwnsCamera: true },
    { name: 'watch-together', kind: 'watch' },
    { name: 'paint-along', kind: 'bobross' },
    { name: 'jam', kind: 'jam' },
    { name: 'game-night', kind: 'game', callOwnsCamera: true }
];
const option = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const selectedActivity = option('activity');
const selectedMic = option('mic'), selectedCamera = option('camera');
const leavePrompt = process.argv.includes('--leave-prompt');
const cameraOverlap = process.argv.includes('--camera-capture-overlap');
const muteCameraPrompt = process.argv.includes('--mute-during-camera-prompt');
const leaveActivities = activities.filter(activity => ['hang-out', 'paint-along'].includes(activity.name));
assert.ok(!selectedActivity || activities.some(activity => activity.name === selectedActivity), 'Choose a known --activity.');
assert.ok(!leavePrompt || !selectedActivity || leaveActivities.some(activity => activity.name === selectedActivity),
    'Choose Hang Out or Paint Along when testing an abandoned permission prompt.');
for (const value of [selectedMic, selectedCamera]) assert.ok(!value || states.includes(value), 'Choose granted, denied or prompt.');

function installPermissionsFixture() {
    const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const query = navigator.permissions.query.bind(navigator.permissions);
    const mediaPermissions = { audio: 'microphone', video: 'camera' };
    let profile;
    let requests = [];
    let tracks = [];
    const prompts = [];
    window.matrixPermissions = {
        reset(mic, camera) {
            if (prompts.length || tracks.some(track => track.readyState === 'live')) throw Error('Previous capture still active');
            profile = { microphone: mic, camera };
            requests = [];
            tracks = [];
        },
        inspect: () => ({
            requests,
            pending: prompts[0]?.names || [],
            live: tracks.filter(track => track.readyState === 'live').map(track => track.kind).sort()
        }),
        pendingCount: () => prompts.length,
        settledTracks: () => tracks.map(track => `${track.kind}:${track.readyState}`).sort(),
        allow(index = 0) {
            const pending = prompts.splice(index, 1)[0];
            if (!pending) throw Error('No simulated permission prompt');
            for (const name of pending.names) profile[name] = 'granted';
            pending.resolve();
        }
    };
    navigator.permissions.query = descriptor => profile && Object.hasOwn(profile, descriptor.name)
        ? Promise.resolve({ state: profile[descriptor.name] })
        : query(descriptor);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
        const requested = Object.keys(mediaPermissions).filter(kind => constraints[kind]);
        requests.push(requested.join('+'));
        const names = requested.map(kind => mediaPermissions[kind]);
        if (names.some(name => profile?.[name] === 'denied')) throw new DOMException('Fixture denied the selected device', 'NotAllowedError');
        const prompt = names.filter(name => profile?.[name] === 'prompt');
        if (prompt.length) await new Promise(resolve => prompts.push({ names: prompt, resolve }));
        const stream = constraints.audio ? await capture({ audio: constraints.audio, video: false }) : new MediaStream();
        if (constraints.video) {
            const canvas = document.createElement('canvas');
            canvas.width = 640;
            canvas.height = 360;
            const paint = canvas.getContext('2d');
            const track = canvas.captureStream(0).getVideoTracks()[0];
            paint.fillStyle = '#186768';
            paint.fillRect(0, 0, canvas.width, canvas.height);
            track.requestFrame();
            stream.addTrack(track);
        }
        tracks.push(...stream.getTracks());
        return stream;
    };
}

async function startActivity(page, activity, sequence) {
    await page.locator('.phonetabs [data-show="rooms"]').click();
    await page.locator(`[data-start="${activity.kind}"]`).click();
    if (activity.kind === 'chat') {
        await page.getByLabel('Room name').fill('permissions-' + sequence);
        await page.getByRole('button', { name: 'Open room', exact: true }).click();
    } else if (activity.kind === 'game') {
        // Game Night opens on the game picker with optional media behind Room call.
        await expect(page.locator('[data-room-media-join]')).toBeHidden();
        assert.deepEqual((await mediaState(page)).requests, [], 'Game Night admission must not request media.');
        await page.getByRole('button', { name: 'Room call', exact: true }).click();
    }
    await expect(page.locator('[data-room-media-join]')).toBeVisible();
}

const mediaState = page => page.evaluate(() => window.matrixPermissions.inspect());
const allowPrompt = (page, index) => page.evaluate(index => window.matrixPermissions.allow(index), index);
const cameraControl = (page, activity) => page.locator(activity.callOwnsCamera ? '[data-call-camera]' : '[data-cam]');

async function joinControls(page) {
    const call = page.locator('#game-night-call');
    const toggle = page.locator('[data-call-toggle]');
    await expect(toggle).toHaveText('Call joined');
    if (!await call.isVisible()) await toggle.click();
    return call;
}

async function expectTracks(page, activity, { audio, video }) {
    await expect(page.locator('[data-call-mic]')).toHaveText(audio ? 'Mute mic' : 'Unmute mic');
    const camera = cameraControl(page, activity);
    if (video) await expect(camera).toHaveText(activity.callOwnsCamera ? 'Turn camera off' : 'Turn off camera');
    else await expect(camera).not.toHaveText(/^(Turn camera off|Turn off camera)$/);
    await expect.poll(async () => (await mediaState(page)).live).toEqual([
        ...(audio ? ['audio'] : []),
        ...(video ? ['video'] : [])
    ]);
}

async function retryCamera(page, activity) {
    if (!activity.callOwnsCamera) {
        await page.locator('[data-cam]').click();
        const consent = page.locator('[data-cam-gate]');
        await consent.getByRole('checkbox').check();
        await consent.locator('[data-cam-yes]').click();
        return;
    }
    const cameraPolicy = page.locator('[data-call-policy]');
    if (await cameraPolicy.textContent() === 'Allow room cameras') await cameraPolicy.click();
    await page.locator('[data-call-adult]').check();
    await cameraControl(page, activity).click();
}

async function selectBothDevices(page, mic, camera) {
    await page.evaluate(({ mic, camera }) => window.matrixPermissions.reset(mic, camera), { mic, camera });
    const entry = page.locator('[data-room-media-join]');
    const micChoice = entry.getByLabel('Microphone', { exact: true });
    const cameraChoice = entry.getByLabel('Camera', { exact: true });
    await expect(micChoice).not.toBeChecked();
    await expect(cameraChoice).not.toBeChecked();
    assert.deepEqual((await mediaState(page)).requests, [], 'No capture before explicit selection.');
    await micChoice.check();
    await cameraChoice.check();
    await expect(entry.getByRole('button', { name: 'Confirm age first', exact: true })).toBeDisabled();
    assert.deepEqual((await mediaState(page)).requests, [], 'No capture before camera consent.');
    await entry.locator('[data-entry-adult]').check();
    await entry.getByRole('button', { name: 'Join with mic and camera', exact: true }).click();
}

async function permissionCase(page, activity, mic, camera) {
    await selectBothDevices(page, mic, camera);
    const call = await joinControls(page);
    const anyDenied = mic === 'denied' || camera === 'denied';
    const prompts = [
        ...(mic === 'prompt' ? ['microphone'] : []),
        ...(camera === 'prompt' ? ['camera'] : [])
    ];
    const requests = ['audio+video'];
    let audio = mic === 'granted' || !anyDenied && mic === 'prompt';
    let video = camera === 'granted' || !anyDenied && camera === 'prompt';
    if (!anyDenied && prompts.length) {
        await expect.poll(async () => (await mediaState(page)).pending).toEqual(prompts);
        assert.deepEqual((await mediaState(page)).live, [], 'Nothing captured during the simulated prompt.');
        await allowPrompt(page);
    }
    if (anyDenied) {
        if (audio) requests.push('audio');
        if (video) requests.push('video');
        if (!audio && !video) await expect(call.locator('[data-call-status]')).toContainText('Couldn’t start your selected devices');
    }
    await expectTracks(page, activity, { audio, video });
    assert.deepEqual(await mediaState(page), {
        requests, pending: [], live: [...(audio ? ['audio'] : []), ...(video ? ['video'] : [])]
    });

    // A denied device blocks the joint request. An undecided peer device may
    // then ask permission only after its own explicit control is pressed.
    if (anyDenied && prompts.length) {
        if (mic === 'prompt') {
            requests.push('audio');
            await page.locator('[data-call-mic]').click();
            audio = true;
        } else {
            requests.push('video');
            await retryCamera(page, activity);
            video = true;
        }
        await expect.poll(async () => (await mediaState(page)).pending).toEqual(prompts);
        assert.deepEqual((await mediaState(page)).live, [], 'Explicit retry waits for simulated approval.');
        await allowPrompt(page);
        await expectTracks(page, activity, { audio, video });
    }
    assert.deepEqual((await mediaState(page)).requests, requests);

    if (video && !activity.callOwnsCamera) await cameraControl(page, activity).click();
    await call.locator('[data-call-leave]').click();
    await expect.poll(async () => (await mediaState(page)).live).toEqual([]);
    return { activity: activity.name, mic, camera, audio, video, requests };
}

async function withVisitor(browser, origin, nick, check) {
    const context = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
    try {
        await context.addInitScript(installPermissionsFixture);
        await context.route('**/*', route => {
            const url = new URL(route.request().url());
            if (url.origin === origin) return route.continue();
            if (url.href === 'https://www.youtube.com/iframe_api') {
                return route.fulfill({ path: join(app, 'tests/e2e/support/fake-youtube.js'), contentType: 'text/javascript' });
            }
            return route.abort();
        });
        const page = await context.newPage();
        await page.goto(origin + '/?via=stalemate');
        await page.getByRole('textbox', { name: 'Your nickname' }).fill(nick);
        await page.locator('[data-enter]').click();
        await expect(page.locator('[data-connection]')).toHaveText('Connected');
        await check(page);
    } finally {
        await context.close();
    }
}

async function checkAbandonedPrompt(browser, origin, activity, sequence) {
    const newActivity = activity.callOwnsCamera ? activities[1] : activities[0];
    await withVisitor(browser, origin, 'PendingHost', async host => {
        // Only local ICE is needed for peer-state verification.
        await host.evaluate(() => {
            const NativePeer = window.RTCPeerConnection;
            window.lifecyclePeers = [];
            window.RTCPeerConnection = class extends NativePeer {
                constructor(configuration) {
                    super({ ...configuration, iceServers: [] });
                    window.lifecyclePeers.push(this);
                }
            };
        });
        const currentRoom = host.locator('[data-chat-context]');
        await startActivity(host, activity, sequence);
        const sourceRoom = await currentRoom.textContent();
        await withVisitor(browser, origin, 'PendingWitness', async witness => {
            await witness.evaluate(() => {
                const NativePeer = window.RTCPeerConnection;
                window.RTCPeerConnection = class extends NativePeer {
                    constructor(configuration) { super({ ...configuration, iceServers: [] }); }
                };
            });
            await witness.locator('.phonetabs [data-show="rooms"]').click();
            await witness.locator('[data-roomlist] button').filter({ hasText: sourceRoom }).click();
            await expect(witness.locator('[data-chat-context]')).toHaveText(sourceRoom);
            await witness.locator('[data-room-media-join]').getByRole('button', { name: 'Join muted', exact: true }).click();
            const peers = (await joinControls(witness)).locator('[data-call-peers]');

            await selectBothDevices(host, 'prompt', 'prompt');
            const pending = ['microphone', 'camera'];
            await expect.poll(async () => (await mediaState(host)).pending).toEqual(pending);
            assert.deepEqual((await mediaState(host)).live, []);
            await expect(peers).toContainText('PendingHost');
            await expect(peers).toContainText('Mic off');
            await expect.poll(() => host.evaluate(() => window.lifecyclePeers.some(peer => peer.connectionState !== 'closed'))).toBe(true);

            await host.locator('[data-leave]').click();
            await expect(currentRoom).toHaveText('#lobby');
            await expect(peers).toBeEmpty();
            await startActivity(host, newActivity, sequence + 10);
            const destination = await currentRoom.textContent();
            assert.notEqual(destination, sourceRoom);
            assert.deepEqual((await mediaState(host)).pending, pending, 'The old permission has not resolved.');
            await expect.poll(() => host.evaluate(() => window.lifecyclePeers.every(peer => peer.connectionState === 'closed'))).toBe(true);

            await allowPrompt(host);
            await expect.poll(() => host.evaluate(() => window.matrixPermissions.settledTracks())).toEqual(['audio:ended', 'video:ended']);
            assert.deepEqual(await mediaState(host), { requests: ['audio+video'], pending: [], live: [] });
            await expect(currentRoom).toHaveText(destination);
            await expect(host.locator('[data-call-toggle]')).toHaveText('Room call');
            await expect(host.locator('[data-entry-mic]')).not.toBeChecked();
            await expect(host.locator('[data-entry-camera]')).not.toBeChecked();
            await expect(cameraControl(host, newActivity)).not.toHaveText(/^(Turn camera off|Turn off camera)$/);
            await expect(host.locator('[data-call-peers]')).toBeEmpty();
            await expect(peers).toBeEmpty();
            assert.equal(await host.evaluate(() => window.lifecyclePeers.every(peer => peer.connectionState === 'closed')), true);
            console.log(`ABANDONED PERMISSION PASS ${activity.name} -> ${newActivity.name}: both late tracks ended, old peer closed, new room unchanged`);
        });
    });
}

async function checkCameraCaptureOverlap(browser, origin, activity) {
    await withVisitor(browser, origin, 'CameraOverlap', async page => {
        await startActivity(page, activity, 'overlap');
        await selectBothDevices(page, 'granted', 'prompt');
        const call = await joinControls(page);
        const countPrompts = () => page.evaluate(() => window.matrixPermissions.pendingCount());
        await expect.poll(countPrompts).toBe(1);
        await call.locator('[data-call-leave]').click();
        await page.locator('[data-call-toggle]').click();

        const entry = page.locator('[data-room-media-join]');
        await entry.getByLabel('Microphone', { exact: true }).check();
        const secondCamera = await entry.locator('[data-entry-camera]').isVisible();
        if (secondCamera) {
            await entry.getByLabel('Camera', { exact: true }).check();
            await entry.locator('[data-entry-adult]').check();
        }
        await entry.getByRole('button', { name: secondCamera ? 'Join with mic and camera' : 'Join with mic', exact: true }).click();
        await joinControls(page);
        if (secondCamera) {
            await expect.poll(countPrompts).toBe(2);
            await allowPrompt(page, 1);
        }
        await expect(call.locator('[data-call-mic]')).toHaveText('Mute mic');
        await expect.poll(countPrompts).toBe(1);
        await allowPrompt(page);
        await expect(cameraControl(page, activity)).toHaveText('Turn off camera');
        await expect(page.getByLabel('Your muted camera preview')).toBeVisible();

        await cameraControl(page, activity).click();
        await expect(cameraControl(page, activity)).toHaveText('Turn on camera');
        await call.locator('[data-call-leave]').click();
        await expect(call).toBeHidden();
        const tracks = await page.evaluate(() => window.matrixPermissions.settledTracks());
        const media = await mediaState(page);
        console.log('OVERLAPPING CAMERA CLEANUP ' + JSON.stringify({ secondCamera, tracks, ...media }));
        assert.deepEqual(media.live, [], 'Every request must release its own camera and microphone tracks.');
        assert.deepEqual(media.requests, ['audio+video', 'audio'], 'Rejoining the call must not ask for an already pending activity camera.');
        assert.deepEqual(tracks, ['audio:ended', 'audio:ended', 'video:ended']);
        await page.locator('[data-leave]').click();
        await expect(page.locator('[data-chat-context]')).toHaveText('#lobby');
        console.log('OVERLAPPING CAMERA PASS: first Paint Along camera stays usable, mic rejoin succeeds without duplicate capture, all tracks stop');
    });
}

async function checkMuteDuringCameraPrompt(browser, origin, activity) {
    await withVisitor(browser, origin, 'CameraMutePrompt', async page => {
        let holdRoster = false, mediaRoute;
        const heldRosters = [];
        await page.routeWebSocket(url => url.pathname === '/beta/game-night-media', route => {
            mediaRoute = route;
            const server = route.connectToServer();
            server.onMessage(raw => {
                const { t, tracks } = JSON.parse(String(raw));
                if (holdRoster && t === 'media-room' && (tracks?.video || heldRosters.length)) heldRosters.push(raw);
                else route.send(raw);
            });
        });
        for (const { pause, keepConsent } of [
            { pause: 'permission', keepConsent: true },
            { pause: 'permission', keepConsent: false },
            { pause: 'roster', keepConsent: true }
        ]) {
            await startActivity(page, activity, `${pause}-${keepConsent ? 'on' : 'off'}`);
            await page.evaluate(() => window.matrixPermissions.reset('granted', 'prompt'));
            const entry = page.locator('[data-room-media-join]');
            await entry.getByLabel('Microphone', { exact: true }).check();
            await entry.getByRole('button', { name: 'Join with mic', exact: true }).click();
            const call = await joinControls(page);
            const mic = call.locator('[data-call-mic]');
            const camera = call.locator('[data-call-camera]');
            const adult = call.locator('[data-call-adult]');
            await expect(mic).toHaveText('Mute mic');
            await call.getByRole('button', { name: 'Allow room cameras', exact: true }).click();
            await adult.check();
            await camera.click();
            await expect.poll(async () => (await mediaState(page)).pending).toEqual(['camera']);
            if (pause === 'roster') {
                holdRoster = true;
                await allowPrompt(page);
                await expect.poll(() => heldRosters.length).toBeGreaterThan(0);
                await expect(camera).toHaveText('Starting…');
            }
            if (!keepConsent) await adult.uncheck();
            await mic.click();
            await expect(mic).toHaveText('Unmute mic');
            assert.deepEqual((await mediaState(page)).live, pause === 'roster' ? ['video'] : [], 'Mic mute stops audio immediately.');
            if (pause === 'roster') {
                // Mute sends a complete track state, including the camera the
                // server already accepted even though the client has not seen it.
                await expect.poll(() => heldRosters.some(raw => {
                    const { tracks } = JSON.parse(String(raw));
                    return tracks?.audio === false && tracks.video === true;
                })).toBe(true);
                holdRoster = false;
                for (const raw of heldRosters.splice(0)) mediaRoute.send(raw);
            } else await allowPrompt(page);
            const tracks = () => page.evaluate(() => window.matrixPermissions.settledTracks());
            await expect.poll(async () => (await tracks()).length).toBe(2);
            console.log('MIC MUTE AND CAMERA PROMPT ' + JSON.stringify({ pause, keepConsent, tracks: await tracks() }));
            if (keepConsent) {
                await expect.poll(tracks).toEqual(['audio:ended', 'video:live']);
                await expect(camera).toHaveText('Turn camera off');
            } else {
                await expect.poll(tracks).toEqual(['audio:ended', 'video:ended']);
                await expect(camera).toHaveText('Turn camera on');
            }
            await expect(mic).toHaveText('Unmute mic');
            await page.locator('[data-leave]').click();
            await expect(page.locator('[data-chat-context]')).toHaveText('#lobby');
            await expect.poll(tracks).toEqual(['audio:ended', 'video:ended']);
            console.log(`MUTE DURING CAMERA PASS (${pause}): mic stays off and camera consent is ${keepConsent ? 'kept' : 'withdrawn'}`);
        }
    });
}

const browser = await chromium.launch({
    executablePath: process.env.HANGOUT_MATRIX_CHROMIUM || undefined,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
});
try {
    console.log('Chromium ' + browser.version() + ', Pixel 7 emulation, loopback packaged Worker, simulated permission prompts, Chromium fake mic and canvas camera');
    let sequence = 0;
    const sourceActivities = cameraOverlap ? [activities[2]] : muteCameraPrompt ? [activities[0]] : leavePrompt ? leaveActivities : activities;
    for (const activity of sourceActivities.filter(activity => !selectedActivity || activity.name === selectedActivity)) {
        // One isolated Worker per activity keeps all fresh guests below the
        // production per-IP admission budget without changing its limit.
        const fixture = await openDemoFixture(app, true);
        try {
            const origin = (await fixture.ready).origin;
            if (cameraOverlap) {
                await checkCameraCaptureOverlap(browser, origin, activity);
                continue;
            }
            if (muteCameraPrompt) {
                await checkMuteDuringCameraPrompt(browser, origin, activity);
                continue;
            }
            if (leavePrompt) {
                await checkAbandonedPrompt(browser, origin, activity, ++sequence);
                continue;
            }
            for (const mic of selectedMic ? [selectedMic] : states) {
                for (const camera of selectedCamera ? [selectedCamera] : states) {
                    console.log(`MEDIA PERMISSION CASE ${activity.name} ${mic} ${camera}`);
                    const row = ++sequence;
                    await withVisitor(browser, origin, 'MediaMatrix' + row, async page => {
                        try {
                            await startActivity(page, activity, row);
                            const result = await permissionCase(page, activity, mic, camera);
                            if (activity.kind === 'game') await page.getByText('Room options', { exact: true }).click();
                            await page.locator('[data-leave]').click();
                            await expect(page.locator('[data-chat-context]')).toHaveText('#lobby');
                            console.log('MEDIA PERMISSION PASS ' + JSON.stringify(result));
                        } catch (error) {
                            console.error('MEDIA PERMISSION FAILURE ' + JSON.stringify({
                                activity: activity.name, mic, camera, ...(await mediaState(page)),
                                notices: await page.locator('[data-toast], [data-act-relay-status], [data-call-status]').allTextContents()
                            }));
                            throw error;
                        }
                    });
                }
            }
        } finally {
            await fixture.dispose();
        }
    }
} finally {
    await browser.close();
}
