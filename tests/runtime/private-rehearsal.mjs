// Build with npm run package:beta. Requires the locked tests/runtime/durable-records install.
// node tests/runtime/private-rehearsal.mjs [--browser=chromium|webkit]
// Use --browser=chromium --webkit-phone for a WebKit talk mic and Chromium listeners.
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium, webkit, devices, expect as playwrightExpect } from '@playwright/test';
import { openDemoFixture } from './support/open-demo-fixture.mjs';

const app = fileURLToPath(new URL('../../', import.meta.url));
const expect = playwrightExpect.configure({ timeout: 12000 });
const route = '/jam-music';
const destination = process.env.WEBJAM_EXPECTED_TEST_DESTINATION || 'https://stalemate-hangout-demo.jeffstory007.workers.dev/join/';
const browsers = { chromium, webkit };
const selected = process.argv.find(arg => arg.startsWith('--browser='))?.slice('--browser='.length);
if (selected !== undefined) assert.ok(Object.hasOwn(browsers, selected), 'Choose chromium or webkit.');

function invitation() {
    return '#k=' + randomBytes(32).toString('base64url') + '&s=' + randomBytes(32).toString('hex')
        + '&g=1&e=' + (Math.floor(Date.now() / 1000) + 300);
}

async function attachHost(fixture, origin, key, fragments, requests, controls) {
    const stamp = Date.now();
    const proof = sign(null, Buffer.from('webjam-host-v1\n' + origin + '\n' + stamp), key);
    const headers = { Upgrade: 'websocket', Authorization: 'Rehearsal ' + stamp + '.' + proof.toString('base64url') };
    const response = await fixture.dispatchFetch(origin + '/_rehearsal/host', { headers });
    const replay = await fixture.dispatchFetch(origin + '/_rehearsal/host', { headers });
    assert.equal(replay.status, 403, 'signed host registration is single-use');
    assert.equal(response.status, 101, 'signed host handshake');
    const socket = response.webSocket;
    socket.addEventListener('message', event => {
        const item = JSON.parse(event.data);
        if (item.type !== 'join') { controls.push(item); return; }
        const invite = fragments[requests.length];
        requests.push(item);
        socket.send(JSON.stringify({ id: item.id, invite }));
    });
    socket.accept();
    return socket;
}

async function tapTarget(control) {
    await expect(control).toBeVisible();
    await control.scrollIntoViewIfNeeded();
    await expect(control).toBeInViewport({ ratio: 1 });
    const box = await control.boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44, 'tap target must be at least 44 × 44 CSS pixels');
    assert.ok(await control.evaluate(node => {
        const { left, right } = node.getBoundingClientRect();
        return left >= 0 && right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;
    }), 'control and page fit viewport');
}

// The test mic generates a 440 Hz tone. A live track and a moving media
// clock alone can both be present while the incoming audio is silent.
async function hear(audio) {
    await expect.poll(() => audio.evaluate(element => {
        const track = element.srcObject?.getAudioTracks()[0];
        if (!track || track.muted || element.muted || element.paused || !element.currentTime) return {
            track: track?.readyState, muted: track?.muted, quiet: element.muted, paused: element.paused, time: element.currentTime
        };
        if (!element.monitor) {
            const context = new AudioContext({ sampleRate: 48000 });
            const source = context.createMediaStreamSource(element.srcObject);
            const analyser = context.createAnalyser();
            source.connect(analyser);
            element.monitor = { context, source, analyser };
            void context.resume();
        }
        const { context, analyser } = element.monitor;
        const bins = new Float32Array(analyser.frequencyBinCount);
        analyser.getFloatFrequencyData(bins);
        const peak = bins.indexOf(Math.max(...bins));
        const hz = peak * context.sampleRate / analyser.fftSize;
        return hz > 400 && hz < 480 || { hz, mode: context.state, peak: Math.max(...bins) };
    })).toBe(true);
}

async function check(browser, phone, talkBrowser) {
    const host = generateKeyPairSync('ed25519');
    const rehearsal = { hostKey: host.publicKey.export({ format: 'jwk' }).x };
    const fixture = await openDemoFixture(app, false, { rehearsal });
    const fragments = Array.from({ length: 7 }, invitation);
    const secrets = fragments.flatMap(fragment => [fragment.slice(3, 46), fragment.split('&s=')[1].split('&')[0]]);
    const leaks = [], errors = [], posted = [], destinations = [], issued = [], controls = [], contexts = [], starts = [];
    const screen = phone ? { ...devices['iPhone 15'], viewport: { width: 390, height: 844 } }
        : { viewport: { width: 1366, height: 860 } };
    let socket;
    try {
        const origin = (await fixture.ready).origin;
        assert.match(origin, /^https:\/\/127\.0\.0\.1:\d+$/);
        const observe = (where, data) => {
            if (secrets.some(value => String(data).includes(value))) leaks.push(where);
        };
        const transfers = [], parsed = [], completed = new Set(), broken = [];
        async function visit(nick, brand, allowCamera = false, device = browser) {
            const context = await device.newContext({ ...screen, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
            contexts.push(context);
            context.on('requestfinished', r => completed.add(r));
            context.on('requestfailed', request => {
                const path = new URL(request.url()).pathname;
                const step = [route, '/beta/state', '/beta/guest', '/beta/participation', '/beta/session'].includes(path)
                    ? path : path.startsWith('/beta/') ? 'beta admission' : 'other';
                broken.push([step, request.resourceType(), /abort|cancel/i.test(request.failure()?.errorText || '') ? 'cancel' : 'failed']);
            });
            context.on('response', response => {
                if (response.request().method() === 'POST' && response.url() === origin + route) {
                    transfers.push([response.status(), response.request()]);
                }
            });
            await context.exposeBinding('parsedMusic', (_, size) => parsed.push(size));
            await context.addInitScript(path => {
                const json = Response.prototype.json;
                Response.prototype.json = async function (...args) {
                    const result = await json.apply(this, args);
                    if (this.url === location.origin + path && this.status === 200) {
                        // Only a count crosses the binding. A parsed invitation proves that
                        // the guest consumed the response before replacing its document.
                        await window.parsedMusic(new TextEncoder().encode(JSON.stringify(result)).length);
                    }
                    return result;
                };
            }, route);
            await context.exposeBinding('captureAttempt', () => errors.push('unexpected media request'));
            await context.addInitScript(allowCamera => {
                // Keep the patched wrapper alive throughout the visit in WebKit.
                window.fixtureMediaDevices = navigator.mediaDevices;
                if (window.fixtureMediaDevices) Object.defineProperty(window.fixtureMediaDevices, 'getUserMedia', {
                    value: async ({ audio, video }) => {
                        if (allowCamera && window.top === window && video && !audio) {
                            const canvas = document.createElement('canvas');
                            canvas.width = 160;
                            canvas.height = 90;
                            canvas.getContext('2d').fillRect(0, 0, 160, 90);
                            const stream = canvas.captureStream(10);
                            const paint = canvas.getContext('2d');
                            const timer = setInterval(() => {
                                if (!stream.active) return clearInterval(timer);
                                paint.fillStyle = Date.now() % 1000 < 500 ? '#285c58' : '#478877';
                                paint.fillRect(0, 0, 160, 90);
                            }, 100);
                            window.testCamera = stream.getVideoTracks()[0];
                            return stream;
                        }
                        if (window.testTalk && audio && !video && window === top) {
                            const ctx = new AudioContext({ sampleRate: 48000 });
                            const tone = ctx.createOscillator();
                            const output = ctx.createMediaStreamDestination();
                            tone.connect(output);
                            tone.start();
                            await ctx.resume();
                            window.talkSource = ctx;
                            window.talkTrack = output.stream.getAudioTracks()[0];
                            return output.stream;
                        }
                        await window.captureAttempt();
                        throw new Error('capture disabled');
                    }
                });
            }, allowCamera);
            context.on('page', page => {
                page.on('pageerror', error => errors.push('page error ' + error.name));
                page.on('websocket', ws => {
                    for (const direction of ['framesent', 'framereceived']) {
                        ws.on(direction, ({ payload }) => observe(direction, payload));
                    }
                });
            });
            await context.route('**/*', async intercept => {
                const request = intercept.request(), url = new URL(request.url());
                observe('request', [url.origin, url.pathname, url.search, request.postData(), JSON.stringify(request.headers())]);
                if (url.origin === origin) {
                    if (url.pathname === route && url.search) leaks.push('music route query');
                    if (url.pathname === route && request.method() === 'POST') {
                        const headers = request.headers();
                        starts.push({ body: request.postDataJSON(), flag: headers['x-join-rehearsal'],
                            json: /^application\/json\b/i.test(headers['content-type'] || '') });
                    }
                    return intercept.continue();
                }
                if (url.origin + url.pathname === destination && !url.search && request.isNavigationRequest()) {
                    const headers = await request.allHeaders();
                    destinations.push({ method: request.method(), referrer: !!headers.referer, jwt: !!headers['cf-access-jwt-assertion'] });
                    return intercept.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Offline music client</h1>' });
                }
                errors.push('unexpected egress to ' + url.hostname);
                return intercept.abort();
            });
            context.on('response', response => {
                if (response.url() === origin + route && response.request().method() === 'POST') posted.push(response.status());
            });
            await context.addInitScript(() => {
                const Native = window.WebSocket;
                window.WebSocket = class extends Native {
                    constructor(...args) {
                        super(...args);
                        if (new URL(this.url).pathname === '/beta/game-night-media') window.cutCall = () => this.close(4000);
                        if (new URL(this.url).pathname.endsWith('/lobby')) window.cutRoom = () => this.close(4000);
                    }
                };
            });
            const page = await context.newPage();
            page.setDefaultTimeout(12000);
            await page.goto(origin + '/?via=' + brand);
            await page.getByRole('textbox', { name: 'Your nickname' }).fill(nick);
            await page.locator('[data-enter]').click();
            await expect(page.locator('[data-connection]')).toHaveText('Connected');
            if (phone) await page.locator('.phonetabs [data-show="rooms"]').tap();
            return page;
        }

        async function startJam(page) {
            await page.getByRole('button', { name: 'Jam', exact: true }).click();
            const active = page.locator('[data-chat-context]');
            await expect(active).toHaveText(/^#jam-/);
            return active.textContent();
        }

        async function openMusic(page, rejoining = false) {
            const skip = page.locator('[data-new-room-invite-skip]');
            if (await skip.isVisible()) await skip.click();
            const link = page.locator('[data-rehearse]');
            await expect(link).toHaveAccessibleName(/^Join music\b/);
            // Setting HTMLAnchorElement.hash may serialize an absolute href.
            const previous = new URL(await link.getAttribute('href'), origin);
            if (rejoining) {
                assert.equal(previous.origin + previous.pathname + previous.search, origin + route);
                assert.match(previous.hash, /^#[a-f0-9-]{36}$/);
            } else await expect(link).toHaveAttribute('href', route);
            await expect(link).toHaveAttribute('target', '_blank');
            await tapTarget(link);
            const opening = page.context().waitForEvent('page');
            if (phone) await link.tap(); else await link.click();
            const popup = await opening;
            await expect(page.locator('[data-restore-talk]')).toBeVisible();
            await expect(page.locator('[data-jam-talk]')).toBeHidden();
            await expect(page.locator('[data-call-toggle]')).toBeHidden();
            popup.setDefaultTimeout(12000);
            const hash = new URL(await link.evaluate(node => node.href)).hash;
            assert.match(hash, /^#[a-zA-Z0-9_-]{16,}$/, 'link carries only a random start nonce');
            assert.ok(!hash.includes('jam-'), 'room name must stay out of the link');
            assert.notEqual(hash, previous.hash, 'each room tap must issue a fresh start nonce');
            return popup;
        }

        async function connected(popup, index) {
            await expect(popup.getByRole('heading', { name: 'Offline music client' })).toBeVisible();
            assert.ok(await popup.evaluate(value => location.href === value && !window.opener && !document.referrer,
                destination + fragments[index]), 'only the new window receives its own capability in the fragment');
            assert.equal(issued.length, index + 1);
            const event = issued[index];
            assert.deepEqual(Object.keys(event).sort(), ['id', 'room', 'type']);
            assert.equal(event.type, 'join');
            assert.match(event.id, /^[0-9a-f]{32}$/);
            assert.match(event.room, /^[0-9a-f]{64}$/);
        }

        const musician = await visit('JamStarter', phone ? 'rad-dad' : 'stalemate');
        const room = await startJam(musician);
        const popup = await openMusic(musician);
        await expect.poll(() => posted.slice()).toEqual([503]);
        await expect(popup.locator('#status')).toContainText(/try again/i);
        assert.equal(popup.url(), origin + route, 'the pending start nonce has been consumed');
        const retry = popup.getByRole('button', { name: 'Join music', exact: true });
        await tapTarget(retry);

        socket = await attachHost(fixture, origin, host.privateKey, fragments, issued, controls);
        const outsider = await visit('OtherJam', 'stalemate');
        const separate = await startJam(outsider);
        assert.notEqual(separate, room);
        const denied = await outsider.context().request.post(origin + route, {
            headers: { Origin: origin, 'X-Join-Rehearsal': '1', 'Content-Type': 'application/json' },
            data: { room }, maxRedirects: 0
        });
        assert.equal(denied.status(), 403, 'a session in a different Jam cannot join this mixer');
        assert.equal(issued.length, 0, 'an unauthorized request must never reach the host');
        if (phone) await retry.tap(); else await retry.click();
        await connected(popup, 0);

        const witness = await visit('JamPartner', phone ? 'stalemate' : 'rad-dad');
        await witness.locator('[data-roomlist] button').filter({ hasText: room }).click();
        await expect(witness.locator('[data-chat-context]')).toHaveText(room);
        await connected(await openMusic(witness), 1);
        assert.equal(issued[0].room, issued[1].room, 'members of one Jam share the same mixer across both brands');
        await connected(await openMusic(outsider), 2);
        assert.notEqual(issued[0].room, issued[2].room, 'separate Jams require isolated mixers');
        assert.equal(new Set(issued.map(item => item.id)).size, 3, 'each guest has an independent invitation');
        assert.deepEqual(posted, [503, 200, 200, 200]);
        assert.deepEqual(starts, [room, room, room, separate].map(name => ({ body: { room: name }, flag: '1', json: true })));
        assert.deepEqual(destinations, fragments.slice(0, 3).map(() => ({ method: 'GET', referrer: false, jwt: false })));
        for (const message of controls) {
            assert.deepEqual(Object.keys(message).sort(), ['id', 'type']);
            assert.ok(['cancel', 'renew'].includes(message.type));
            assert.ok(issued.some(item => item.id === message.id));
        }
        for (const [page, expected] of [[musician, room], [witness, room], [outsider, separate]]) {
            await expect(page.locator('[data-chat-context]')).toHaveText(expected);
            await expect(page.locator('[data-connection]')).toHaveText('Connected');
            observe('room and storage', await page.evaluate(() =>
                document.body.innerHTML + JSON.stringify([localStorage, sessionStorage])));
        }
        // Only the response status is synthetic. Exercise the actual handoff
        // from the same Jam tab, without allocating or cancelling another seat.
        await popup.close();
        const failures = [429, 401, 403, 409];
        const retries = [];
        await musician.context().route(origin + route, intercept => {
            const request = intercept.request();
            if (request.method() !== 'POST') return intercept.fallback();
            retries.push(request.postDataJSON());
            return intercept.fulfill({ status: failures.shift() || 500, json: {} });
        });
        for (const code of [401, 403, 409]) {
            const tab = await openMusic(musician, true);
            const status = tab.locator('#status');
            const join = tab.getByRole('button', { name: 'Join music', exact: true });
            if (code === 401) {
                await expect(status).toContainText('Wait a few seconds, then tap Join music here.');
                await expect(join).toBeEnabled();
                if (phone) await join.tap(); else await join.click();
            }
            await expect(status).toContainText('Tap Return to room if shown, then Join music.');
            if (code === 409) await expect(status).toContainText('Use your newer music tab.');
            else await expect(status).toContainText('Close this tab and return to Hang Out.');
            await expect(join).toBeDisabled();
            await tab.close();
            await expect(musician.locator('[data-chat-context]')).toHaveText(room);
        }
        assert.deepEqual(failures, [], 'all simulated recovery cases were reached');
        assert.deepEqual(retries, Array.from({ length: 4 }, () => ({ room })));
        assert.equal(issued.length, 3, 'no new seat was issued by failure fixtures');
        assert.deepEqual(leaks, [], 'no invitation sent in room traffic, stored in the lobby or submitted to a server');
        // Non-success bodies are intentionally unread. No response bodies or
        // request URLs are retained in diagnostics across tab destruction.
        assert.deepEqual(transfers.map(([status]) => status), [503, 200, 200, 200, 429, 401, 403, 409]);
        const received = transfers.filter(([status]) => status === 200);
        console.log('Music POST consumed JSON sizes', parsed, 'requestfinished', received.map(([, r]) => completed.has(r)), 'requestfailed', broken);
        assert.deepEqual(parsed, fragments.slice(0, 3).map(invite => Buffer.byteLength(JSON.stringify({ invite }))));
        assert.deepEqual(broken, []);
        assert.deepEqual(errors, []);

        // Both browser engines must keep the camera through a fresh invitation.
        const inline = await visit('InRoomMusic', phone ? 'rad-dad' : 'stalemate', true);
        const inlineRoom = await startJam(inline);
        await expect(inline.locator('[data-new-room-invite]')).toBeHidden();
        await expect(inline.locator('[data-entry-skip]')).toBeHidden();
        const invitePeople = inline.locator('[data-room-share]');
        const skipCall = inline.locator('[data-entry-skip]');
        if (await skipCall.isVisible()) await skipCall.click();
        const camera = inline.locator('[data-cam]');
        await expect(camera).toBeVisible();
        await camera.click();
        await inline.locator('[data-adult]').check();
        await inline.locator('[data-cam-yes]').click();
        await expect.poll(() => inline.evaluate(() => window.testCamera?.readyState)).toBe('live');
        await expect(camera).toHaveAttribute('aria-pressed', 'true');
        // A browser may pause an already playing tile while the capture stays live.
        const preview = inline.locator('.camera-tile video');
        const resumeVideo = inline.getByRole('button', { name: /^Play camera/ });
        await expect.poll(() => preview.evaluate(v => v.videoWidth > 0 && !v.paused)).toBe(true);
        await preview.evaluate(v => v.pause());
        await expect(resumeVideo).toBeVisible();
        await resumeVideo.click();
        await expect.poll(() => preview.evaluate(v => !v.paused)).toBe(true);
        await expect(resumeVideo).toBeHidden();
        assert.equal(await inline.evaluate(() => window.testCamera.readyState), 'live');
        const launch = inline.getByRole('button', { name: 'Join music', exact: true });
        await tapTarget(launch);
        const pagesBefore = inline.context().pages().length;
        // A slow script must not let a guest tick consent and then lose it at startup.
        let releaseScript;
        const pendingScript = new Promise(resolve => { releaseScript = resolve; });
        await inline.route('**/join/app.js', async route => {
            await pendingScript;
            await route.continue();
        }, { times: 1 });
        const loaded = inline.waitForResponse(response => response.url() === origin + '/join/?in-room=1');
        if (phone) await launch.tap(); else await launch.click();
        const musicPage = await loaded;
        assert.equal(musicPage.status(), 200);
        assert.match(musicPage.headers()['content-security-policy'], /frame-ancestors 'self'/);
        assert.match(musicPage.headers()['permissions-policy'], /camera=\(\)/);
        const standalone = await inline.context().request.get(origin + '/join/');
        assert.match(standalone.headers()['content-security-policy'], /frame-ancestors 'none'/);
        const client = inline.frameLocator('iframe[title="Join music in this room"]');
        await expect(client.getByRole('heading', { name: 'Join music' })).toBeVisible();
        await expect(client.getByRole('button', { name: 'Join with microphone' })).toBeDisabled();
        try {
            await expect(client.locator('#status')).toContainText('Checking your invitation');
            await expect(client.locator('#headphones')).toBeDisabled();
        } finally { releaseScript(); }
        await expect(client.locator('#status')).toContainText('Your host invited you');
        await expect(client.locator('#headphones')).toBeEnabled();
        await expect(client.locator("[data-music-tab-help]:visible")).toHaveCount(0);
        await expect(client.locator("#game-offer")).toHaveCount(1);
        await expect(client.locator('#headphones')).not.toBeChecked();
        assert.equal(inline.context().pages().length, pagesBefore, 'primary music button keeps the current tab');
        await expect(inline.locator('[data-chat-context]')).toHaveText(inlineRoom);
        await expect(camera).toBeVisible();
        await expect(camera).toHaveAttribute('aria-pressed', 'true');
        assert.equal(await inline.evaluate(() => window.testCamera?.readyState), 'live');
        await expect(invitePeople).toBeVisible();
        await expect(inline.locator('[data-room-video-jump]')).toBeHidden();
        if (!phone) {
            const toggle = inline.locator('[data-room-chat-toggle]');
            await expect(toggle).toHaveText('Show room chat');
            await expect(inline.locator('[data-buffer]')).toBeHidden();
            await toggle.click();
            await expect(toggle).toHaveText('Hide room chat');
            await expect(inline.locator('[data-buffer]')).toBeVisible();
            await toggle.click();
            await expect(inline.locator('[data-buffer]')).toBeHidden();
            await expect(client.locator('#headphones')).toBeVisible();
        }
        assert.ok(await inline.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await invitePeople.click();
        await expect(inline.locator('[data-room-share-copy]')).toBeVisible();
        await inline.locator('[data-room-share-close]').click();
        observe('inline parent DOM and storage', await inline.evaluate(() =>
            document.body.innerHTML + JSON.stringify([localStorage, sessionStorage])));
        assert.deepEqual(leaks, [], 'the in-room player does not persist the private invitation in the lobby');
        assert.deepEqual(errors, [], 'opening the panel does not start capture');
        // The computer can hear conversation without sending a second mic.
        const talk = inline.locator('[data-jam-talk]');
        await expect(talk).toBeHidden();
        await client.locator('#headphones').check();
        await expect(talk).toHaveText('Hear room talk');
        await tapTarget(talk);
        await talk.click();
        await expect(talk).toHaveText('Stop hearing talk');
        const phoneTalk = await visit('TalkOnly', phone ? 'stalemate' : 'rad-dad', false, talkBrowser);
        await phoneTalk.locator('[data-roomlist] button').filter({ hasText: inlineRoom }).click();
        const muted = phoneTalk.locator('[data-jam-talk]');
        await expect(muted).toHaveText('Join talk muted');
        await tapTarget(muted);
        await phoneTalk.locator('.jam-setup summary').filter({ hasText: 'Using two devices' }).click();
        const micOnly = phoneTalk.locator('[data-jam-send-only]');
        await tapTarget(micOnly);
        await micOnly.click();
        await expect(phoneTalk.locator('[data-mic-only-note]')).toBeVisible();
        await expect.poll(() => phoneTalk.locator('.camera-tile video').evaluateAll(tiles =>
            tiles.some(v => v.videoWidth > 0 && !v.paused && v.currentTime > 0))).toBe(true);
        await tapTarget(phoneTalk.locator('[data-call-mic]'));
        await tapTarget(phoneTalk.locator('[data-call-leave]'));
        await expect(phoneTalk.locator('[data-call-mic]')).toHaveText('Unmute mic');
        await expect(phoneTalk.locator('[data-call-peers]')).toContainText('Mic off');
        await expect(inline.locator('[data-call-peers]')).toContainText('TalkOnly');
        await expect(inline.locator('[data-call-mic]')).toBeHidden();
        await expect(inline.locator('[data-call-quick-mic]')).toBeHidden();
        await expect(client.locator('#headphones')).toBeChecked();
        const bandmate = await visit('Bandmate', 'stalemate');
        await bandmate.locator('[data-roomlist] button').filter({ hasText: inlineRoom }).click();
        await bandmate.locator('[data-jam-talk]').click();
        await expect(bandmate.locator('[data-call-peers] li')).toHaveCount(2);
        await phoneTalk.evaluate(() => { window.testTalk = true; });
        await phoneTalk.locator('[data-call-mic]').click();
        const peerRow = inline.locator('[data-call-peers] li').filter({ hasText: 'TalkOnly' });
        await expect(peerRow).toContainText('Mic on');
        const talkAudio = peerRow.locator('audio');
        await expect.poll(() => talkAudio.evaluate(a => a.srcObject?.getAudioTracks()[0]?.readyState)).toBe('live');
        await expect(talkAudio).toHaveJSProperty('muted', false);
        const otherAudio = bandmate.locator('[data-call-peers] li').filter({ hasText: 'TalkOnly' }).locator('audio');
        await hear(talkAudio);
        await hear(otherAudio);
        await inline.locator('[data-call-toggle]').click();
        const quiet = peerRow.getByRole('button', { name: /^Mute for me .*TalkOnly/ });
        await quiet.click();
        await expect(talkAudio).toHaveJSProperty('muted', true);
        await hear(otherAudio);
        await phoneTalk.locator('[data-call-mic]').click();
        await expect(peerRow).toContainText('Mic off');
        await phoneTalk.evaluate(() => window.talkSource.close());
        await phoneTalk.locator('[data-call-mic]').click();
        await expect(peerRow).toContainText('Mic on');
        await expect(talkAudio).toHaveJSProperty('muted', true);
        await hear(otherAudio);
        await peerRow.getByRole('button', { name: /^Unmute for me .*TalkOnly/ }).click();
        await hear(talkAudio);
        await bandmate.evaluate(() => { window.testTalk = true; });
        await bandmate.locator('[data-call-mic]').click();
        const returnRow = phoneTalk.locator('[data-call-peers] li').filter({ hasText: 'Bandmate' });
        await expect(returnRow).toContainText('Mic on');
        await expect.poll(() => returnRow.locator('audio').evaluate(a => a.srcObject?.getAudioTracks()[0]?.muted)).toBe(false);
        await expect(returnRow.locator('audio')).toHaveJSProperty('muted', true);
        await otherAudio.evaluate(a => a.monitor.context.close());
        await talkAudio.evaluate(a => a.monitor.context.close());
        // Keep a live remote speaker while the companion loses its call socket.
        await quiet.click();
        await expect(talkAudio).toHaveJSProperty('muted', true);
        await phoneTalk.evaluate(() => window.cutCall());
        const rejoin = phoneTalk.locator(phone ? '[data-jam-talk]' : '[data-call-toggle]');
        await expect(rejoin).toHaveText('Rejoin mic only');
        await expect.poll(() => phoneTalk.evaluate(() => window.talkTrack.readyState)).toBe('ended');
        await phoneTalk.evaluate(() => window.talkSource.close());
        await expect(peerRow).toHaveCount(0);
        await rejoin.click();
        await expect(phoneTalk.locator('[data-call-mic]')).toHaveText('Unmute mic');
        await expect(phoneTalk.locator('[data-mic-only-note]')).toBeVisible();
        await expect.poll(() => phoneTalk.locator('.camera-tile video').evaluateAll(tiles =>
            tiles.some(v => v.videoWidth > 0 && !v.paused && v.currentTime > 0))).toBe(true);
        await expect(returnRow).toContainText('Mic on');
        await expect.poll(() => returnRow.locator('audio').evaluate(a => a.srcObject?.getAudioTracks()[0]?.muted)).toBe(false);
        await expect(returnRow.locator('audio')).toHaveJSProperty('muted', true);
        await expect(peerRow).toContainText('Mic off');
        await phoneTalk.locator('[data-call-mic]').click();
        await expect(peerRow).toContainText('Mic on');
        await expect(talkAudio).toHaveJSProperty('muted', true);
        await hear(otherAudio);
        await peerRow.getByRole('button', { name: /^Unmute for me .*TalkOnly/ }).click();
        await hear(talkAudio);
        await otherAudio.evaluate(a => a.monitor.context.close());
        // The third listener locally silences the phone, then returns from a
        // cached page. The monitoring computer must still hear the same tone.
        const partnerRow = bandmate.locator('[data-call-peers] li').filter({ hasText: 'TalkOnly' });
        await partnerRow.getByRole('button', { name: /^Mute for me .*TalkOnly/ }).click();
        await bandmate.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
        await expect(returnRow).toHaveCount(0);
        await bandmate.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
        assert.equal(await bandmate.evaluate(() => window.talkTrack.readyState), 'ended');
        await bandmate.locator('[data-jam-talk]').click();
        await expect(bandmate.locator('[data-call-mic]')).toHaveText('Unmute mic');
        await expect(partnerRow).toContainText('Mic on');
        await expect(otherAudio).toHaveJSProperty('muted', true);
        await hear(talkAudio);
        await partnerRow.getByRole('button', { name: /^Unmute for me .*TalkOnly/ }).click();
        await hear(otherAudio);
        await otherAudio.evaluate(a => a.monitor.context.close());
        await talkAudio.evaluate(a => a.monitor.context.close());
        await bandmate.locator('[data-call-leave]').click();
        await bandmate.close();
        await expect(phoneTalk.locator('[data-call-mic]')).toHaveText('Mute mic');
        await phoneTalk.locator('[data-call-mic]').click();
        await expect(peerRow).toContainText('Mic off');
        assert.equal(await phoneTalk.evaluate(() => window.talkTrack.readyState), 'ended');
        await phoneTalk.evaluate(() => window.talkSource.close());
        await client.locator('#headphones').uncheck();
        await expect(talk).toBeHidden();
        await expect(phoneTalk.locator('[data-call-peers] li')).toHaveCount(0);
        await phoneTalk.locator('[data-call-leave]').click();
        await expect(phoneTalk.locator('[data-mic-only-note]')).toBeHidden();
        await muted.click();
        await expect(phoneTalk.locator('[data-call-mic]')).toHaveText('Unmute mic');
        await expect(phoneTalk.locator('[data-mic-only-note]')).toBeHidden();
        await phoneTalk.locator('[data-call-leave]').click();
        await phoneTalk.close();
        assert.equal(await inline.evaluate(() => window.testCamera.readyState), 'live');
        assert.equal(issued.length, 4, 'talk uses no extra music grant');
        // A spent seat needs a fresh room invite. Never carry consent across.
        await expect(client.locator('#rejoin-room')).toBeHidden();
        await client.locator('#headphones').check();
        await client.locator('#status').evaluate(() => { location.hash = 'invalid'; });
        const again = client.getByRole('button', { name: 'Rejoin music', exact: true });
        await tapTarget(again);
        const retryPanel = inline.locator('[data-music-retry]');
        const closePanel = inline.getByRole('button', { name: 'Close music panel' });
        const attempts = [429, 503, 0];
        await inline.route(origin + route, intercept => {
            const code = attempts.shift();
            return code ? intercept.fulfill({ status: code, json: {} }) : intercept.abort('failed');
        }, { times: 3 });
        if (phone) await again.tap(); else await again.click();
        for (const reason of ['Music is busy', 'Music is unavailable', 'Check your connection']) {
            const notice = inline.locator('[data-music-status]');
            await expect(notice).toContainText(reason);
            if (reason === 'Music is unavailable') {
                await expect(notice).toContainText('Close this panel to use Room call');
                await expect(notice).not.toContainText('separate tab');
                await expect(inline.locator('[data-music-client] iframe')).toHaveCount(0);
                await expect(invitePeople).toBeVisible();
                assert.equal(await inline.evaluate(() => window.testCamera?.readyState), 'live');
            }
            await expect(closePanel).toBeFocused();
            await tapTarget(retryPanel);
            assert.equal(issued.length, 4);
            if (!attempts.length) await inline.waitForTimeout(6100); // Real admission cooldown.
            await retryPanel.click();
        }
        await expect.poll(() => issued.length).toBe(5);
        await expect(client.locator('#status')).toContainText('Your host invited you');
        await expect(client.locator('#headphones')).not.toBeChecked();
        await expect(client.locator('#join')).toBeDisabled();
        await expect(invitePeople).toBeVisible();
        assert.equal(await inline.evaluate(() => window.testCamera?.readyState), 'live');
        assert.equal(inline.context().pages().length, pagesBefore);
        assert.deepEqual(errors, []);
        assert.deepEqual(leaks, []);
        await inline.getByRole('button', { name: 'Close music panel' }).click();
        await expect(inline.locator('iframe[title="Join music in this room"]')).toHaveCount(0);
        await expect(launch).toBeFocused();
        for (const code of [401, 403, 409]) {
            await inline.route(origin + route, intercept => intercept.fulfill({ status: code, json: {} }), { times: 1 });
            await launch.click();
            const notice = inline.locator('[data-music-status]');
            await expect(notice).toContainText('Music is unavailable');
            await expect(notice).toContainText(code === 409 ? 'newer music panel or tab' : 'rejoin the Jam room');
            await expect(retryPanel).toBeHidden();
            await expect(inline.locator('[data-music-client] iframe')).toHaveCount(0);
            await closePanel.click();
            await expect(launch).toBeFocused();
        }
        assert.equal(issued.length, 5);
        assert.deepEqual(errors, []);
        await expect(camera).toHaveAttribute('aria-pressed', 'true');
        await camera.click();
        await expect.poll(() => inline.evaluate(() => window.testCamera?.readyState)).toBe('ended');
        // Keep a second member so the original room survives the socket loss.
        // Use the same sender browser as the companion above so both socket
        // interruptions exercise the requested sender → listener direction.
        const keeper = await visit('RoomKeeper', 'stalemate', false, talkBrowser);
        await keeper.locator('[data-roomlist] button').filter({ hasText: inlineRoom }).click();
        await expect(keeper.locator('[data-chat-context]')).toHaveText(inlineRoom);
        await inline.waitForTimeout(6100);
        await launch.click();
        await expect(client.locator('#status')).toContainText('Your host invited you');
        await client.locator('#headphones').check();
        // A real lobby socket loss changes the listener's identity. The same
        // phone remains in the room and must stay quiet when monitoring resumes.
        await keeper.locator('[data-jam-talk]').click();
        await keeper.evaluate(() => { window.testTalk = true; });
        await keeper.locator('[data-call-mic]').click();
        await talk.click();
        const keeperRow = inline.locator('[data-call-peers] li').filter({ hasText: 'RoomKeeper' });
        const keeperAudio = keeperRow.locator('audio');
        await hear(keeperAudio);
        await inline.locator('[data-call-toggle]').click();
        await keeperRow.getByRole('button', { name: /^Mute for me .*RoomKeeper/ }).click();
        await expect(keeperAudio).toHaveJSProperty('muted', true);
        await keeperAudio.evaluate(a => a.monitor.context.close());
        await inline.evaluate(() => window.cutRoom());
        await expect(inline.locator('[data-music-client] iframe')).toHaveCount(0);
        const comeBack = inline.getByRole('button', { name: 'Return to Jam', exact: true });
        await tapTarget(comeBack);
        await expect(inline.locator('[data-game-offer-status]')).toContainText('camera and mic are off');
        assert.equal(issued.length, 6);
        await inline.waitForTimeout(6100);
        if (phone) await comeBack.tap(); else await comeBack.click();
        await expect(inline.locator('[data-chat-context]')).toHaveText(inlineRoom);
        await expect(client.locator('#status')).toContainText('Your host invited you');
        await expect(client.locator('#headphones')).not.toBeChecked();
        await expect(client.locator('#join')).toBeDisabled();
        await expect(camera).toHaveAttribute('aria-pressed', 'false');
        await expect(keeper.locator('[data-chat-context]')).toHaveText(inlineRoom);
        await expect(keeper.locator('[data-call-peers] li')).toHaveCount(0);
        await client.locator('#headphones').check();
        await talk.click();
        await expect(keeperRow).toContainText('Mic on');
        await expect(keeperAudio).toHaveJSProperty('muted', true);
        await inline.locator('[data-call-toggle]').click();
        await keeperRow.getByRole('button', { name: /^Unmute for me .*RoomKeeper/ }).click();
        await hear(keeperAudio);
        await keeperAudio.evaluate(a => a.monitor.context.close());
        await keeper.locator('[data-call-leave]').click();
        await keeper.evaluate(() => window.talkSource.close());
        assert.equal(issued.length, 7);
        assert.notEqual(issued[5].id, issued[6].id);
        assert.equal(issued[5].room, issued[6].room);
        assert.deepEqual(errors, []);
        assert.deepEqual(leaks, []);
    } finally {
        socket?.close(1000);
        await Promise.all(contexts.map(context => context.close()));
        await fixture.dispose();
    }
}

for (const name of selected ? [selected] : Object.keys(browsers)) {
    // The isolated WSL lab cannot resolve WebKit's mDNS-only host names.
    // Keep actual ICE, RTP and decoding, with a Chromium peer on the same host.
    const local = { args: process.platform === 'linux' ? ['--disable-features=WebRtcHideLocalIpsWithMdns'] : [] };
    const browser = await browsers[name].launch(name === 'chromium' ? local : {});
    const talkBrowser = name === 'webkit' ? await chromium.launch(local)
        : process.argv.includes('--webkit-phone') ? await webkit.launch() : browser;
    try {
        for (const phone of [true, false]) {
            await check(browser, phone, talkBrowser);
            console.log('PASS Jam isolation and talk tone from', talkBrowser.browserType().name(), 'to', name, browser.version(), phone ? '390x844' : 'desktop');
        }
    } finally { if (talkBrowser !== browser) await talkBrowser.close(); await browser.close(); }
}
