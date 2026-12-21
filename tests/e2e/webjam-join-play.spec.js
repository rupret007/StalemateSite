const { test, expect } = require('@playwright/test');

test('the website serves Web Join with its complete module graph and no capture without consent', async ({ page, baseURL }) => {
    const external = [];
    await page.route('**/*', route => {
        if (new URL(route.request().url()).origin === baseURL) return route.continue();
        external.push(route.request().url()); return route.abort();
    });
    await page.goto('/join/');
    await expect(page.locator('#status')).toContainText('Invalid Web Join invite');
    await expect(page.getByText(/No headphones.*Room call/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Join with microphone', exact: true })).toBeDisabled();
    await page.getByRole('checkbox').check();
    await expect(page.getByRole('button', { name: 'Join with microphone', exact: true })).toBeDisabled();
    expect(external).toEqual([]);
});

for (const width of [375, 390]) {
    test(`the website preserves fragment privacy and recovers provider failure at ${width}px`, async ({ page, baseURL }, testInfo) => {
        const external = [], requests = [];
        await page.setViewportSize({ width, height: 844 });
        await page.addInitScript(() => {
            window.captureTracks = []; window.captureCount = 0;
            Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', {
                configurable: true, value: async () => {
                    window.captureCount++;
                    const context = new AudioContext();
                    const stream = context.createMediaStreamDestination().stream;
                    for (const track of stream.getTracks()) {
                        const stop = track.stop.bind(track);
                        track.stop = () => { stop(); context.close().catch(() => {}); };
                        window.captureTracks.push(track);
                    }
                    return stream;
                }
            });
        });
        page.on('request', request => requests.push(request.url()));
        await page.route('**/*', route => {
            const address = new URL(route.request().url());
            if (address.origin === baseURL) return route.continue();
            external.push(address.href);
            if (address.origin === 'https://webjam-turn-credentials.jeffstory007.workers.dev') return route.fulfill({ status: 503, body: 'unavailable' });
            return route.abort();
        });
        const capability = Buffer.alloc(32, 17).toString('base64url'), session = '22'.repeat(32);
        await page.goto(`/join/#k=${capability}&s=${session}&g=1&e=${Math.floor(Date.now() / 1000) + 300}`);
        await expect(page.locator('#status')).toContainText('Your host invited you');
        expect(await page.evaluate(() => window.captureCount)).toBe(0);
        expect(external).toEqual([]);
        await page.getByRole('checkbox').check();
        const join = page.getByRole('button', { name: 'Join with microphone', exact: true });
        expect(await page.evaluate(() => location.hash)).toBe('');
        await expect(join).toBeInViewport({ ratio: 1 });
        expect((await join.boundingBox()).height).toBeGreaterThanOrEqual(44);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await expect(join).toBeEnabled();
        expect(await page.evaluate(() => window.captureCount)).toBe(0);
        await join.click();
        await expect(page.locator('#status')).toContainText('Web Join is unavailable');
        await expect(join).toBeEnabled();
        await expect(page.getByRole('button', { name: 'Leave session', exact: true })).toBeHidden();
        expect(await page.evaluate(() => captureTracks.length > 0 && captureTracks.every(track => track.readyState === 'ended'))).toBe(true);
        expect(external).toHaveLength(1);
        for (const address of requests) { expect(address).not.toContain(capability); expect(address).not.toContain(session); }
        expect(await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }))).not.toContain(capability);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`webjam-join-${width}.png`) });
    });
}

test('an invite that expires in an open tab cannot start microphone capture', async ({ page, baseURL }) => {
    const clockStart = new Date('2026-12-11T18:00:00Z');
    await page.clock.install({ time: clockStart });
    const external = [];
    await page.route('**/*', route => {
        if (new URL(route.request().url()).origin === baseURL) return route.continue();
        external.push(route.request().url());
        return route.abort();
    });
    await page.addInitScript(() => {
        window.captureCount = 0;
        Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', {
            configurable: true,
            value: async () => {
                window.captureCount++;
                throw new DOMException('Fixture microphone is unavailable', 'NotAllowedError');
            }
        });
    });

    const capability = Buffer.alloc(32, 29).toString('base64url'), session = '33'.repeat(32);
    const expires = Math.floor(clockStart.getTime() / 1000) + 60;
    await page.goto('/join/#k=' + capability + '&s=' + session + '&g=1&e=' + expires);
    const status = page.getByRole('status').filter({ hasText: 'Your host invited you' });
    await expect(status).toBeVisible();
    const join = page.getByRole('button', { name: 'Join with microphone', exact: true });
    await page.getByRole('checkbox').check();
    await expect(join).toBeEnabled();

    // A backgrounded tab may not have processed its expiry timer before the click.
    await page.clock.setSystemTime(new Date((expires + 1) * 1000));
    await join.click();
    await expect(page.locator('#status')).toHaveText('The invite expired.');
    await expectRecovery(page);
    await expect(join).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Leave session', exact: true })).toBeHidden();
    expect(await page.evaluate(() => window.captureCount)).toBe(0);
    expect(external).toEqual([]);

    // Opening a replacement link in this tab can change only the URL fragment.
    const freshCapability = Buffer.alloc(32, 30).toString('base64url');
    const freshExpiry = expires + 61;
    await page.evaluate(fragment => { location.hash = fragment; },
        'k=' + freshCapability + '&s=' + session + '&g=2&e=' + freshExpiry);
    await expect(status).toBeVisible();
    await page.getByRole('checkbox').check();
    await expect(join).toBeEnabled();

    await page.clock.fastForward(61_000);
    await expect(page.locator('#status')).toHaveText('The invite expired.');
    await expectRecovery(page);
    await expect(join).toBeDisabled();
    expect(await page.evaluate(() => window.captureCount)).toBe(0);
    expect(external).toEqual([]);
});

test('leaving Web Join prevents that attempt from falling back to another microphone request', async ({ page, baseURL }) => {
    const external = [];
    await page.route('**/*', route => {
        if (new URL(route.request().url()).origin === baseURL) return route.continue();
        external.push(route.request().url());
        return route.abort();
    });
    await page.addInitScript(() => {
        window.captureRequests = [];
        window.captureReject = [];
        Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', {
            configurable: true,
            value: options => {
                window.captureRequests.push(options.audio.sampleRate ? 'music' : 'fallback');
                return new Promise((_, reject) => window.captureReject.push(reject));
            }
        });
    });
    const capability = Buffer.alloc(32, 31).toString('base64url');
    const session = '44'.repeat(32), expires = Math.floor(Date.now() / 1000) + 300;
    await page.goto('/join/#k=' + capability + '&s=' + session + '&g=1&e=' + expires);
    await page.getByRole('checkbox').check();
    const join = page.getByRole('button', { name: 'Join with microphone', exact: true });
    const leave = page.getByRole('button', { name: 'Leave session', exact: true });
    const requests = () => page.evaluate(() => window.captureRequests);
    await join.click();
    await expect.poll(requests).toEqual(['music']);
    await leave.click();
    await expect(page.locator('#status')).toHaveText('You left the session.');
    await join.click();
    await expect.poll(requests).toEqual(['music', 'music']);

    await page.evaluate(async () => {
        window.captureReject[0](new DOMException('Unsupported first input', 'OverconstrainedError'));
        await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(await requests()).toEqual(['music', 'music']);
    await expect(leave).toBeVisible();
    await expect(join).toBeDisabled();

    await page.evaluate(() => {
        window.captureReject[1](new DOMException('Unsupported second input', 'OverconstrainedError'));
    });
    await expect.poll(requests).toEqual(['music', 'music', 'fallback']);
    await leave.click();
    await expect(join).toBeEnabled();
    expect(external).toEqual([]);
});

for (const width of [390, 1366]) test(`local microphone check recovers from denial and reuses its live input only after Join at ${width}px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 844 });
    const outside = [];
    await page.route('**/*', route => {
        const origin = new URL(route.request().url()).origin;
        if (origin === baseURL) return route.continue();
        outside.push(origin);
        return route.fulfill({ status: 503, body: 'unavailable' });
    });
    await page.addInitScript(() => {
        window.micRequests = 0;
        Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', {
            configurable: true, async value() {
                window.micRequests++;
                if (window.micRequests === 1) throw new DOMException('Denied for test', 'NotAllowedError');
                const audio = new AudioContext();
                const tone = audio.createOscillator();
                const out = audio.createMediaStreamDestination();
                tone.connect(out);
                tone.start();
                await audio.resume();
                const track = window.checkedTrack = out.stream.getAudioTracks()[0];
                const stop = track.stop.bind(track);
                track.stop = () => { stop(); void audio.close().catch(() => {}); };
                return out.stream;
            }
        });
    });
    const capability = Buffer.alloc(32, 23).toString('base64url');
    await page.goto('/join/#k=' + capability + '&s=' + '17'.repeat(32) + '&g=1&e=' + (Math.floor(Date.now() / 1000) + 300));
    await expect(page.getByRole('button', { name: 'Test microphone' })).toBeDisabled();
    await page.getByRole('checkbox').check();
    expect(await page.evaluate(() => window.micRequests)).toBe(0);
    await page.getByRole('button', { name: 'Test microphone' }).click();
    await expect(page.locator('#mic-feedback')).toContainText('Microphone access was blocked');
    await page.getByRole('button', { name: 'Try microphone again' }).click();
    await expect(page.locator('#mic-feedback')).toContainText('Microphone detected');
    await expect.poll(() => page.getByRole('meter', { name: 'Microphone input level' }).evaluate(el => el.value)).toBeGreaterThan(0);
    expect(outside).toEqual([]);
    const join = page.getByRole('button', { name: 'Join with microphone' });
    const interrupt = muted => page.evaluate(value => {
        const track = window.checkedTrack;
        Object.defineProperty(track, 'muted', { configurable: true, value });
        track.dispatchEvent(new Event(value ? 'mute' : 'unmute'));
    }, muted);
    await interrupt(true);
    await expect(join).toBeDisabled();
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await expect(page.locator('#mic-feedback')).toContainText('Microphone interrupted');
    await expect(page.locator('#mic-level')).toHaveJSProperty('value', 0);
    await expect(page.getByRole('button', { name: 'Stop microphone test' })).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    expect((await join.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await interrupt(false);
    await expect(page.locator('#mic-feedback')).toContainText('Microphone detected');
    expect(await page.evaluate(() => window.micRequests)).toBe(2);
    await expect(join).toBeEnabled();
    await join.click();
    await expect(page.locator('#status')).toContainText('Web Join is unavailable');
    expect(await page.evaluate(() => [window.micRequests, window.checkedTrack.readyState])).toEqual([2, 'ended']);
    await expect(join).toBeEnabled();
    expect(outside).toEqual(['https://webjam-turn-credentials.jeffstory007.workers.dev']);
});

test('stopping a pending local microphone check suppresses retry permission and closes late streams', async ({ page }) => {
    await page.addInitScript(() => {
        window.pendingChecks = [];
        Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', {
            configurable: true, value: () => new Promise((resolve, reject) => window.pendingChecks.push({ resolve, reject }))
        });
    });
    const capability = Buffer.alloc(32, 37).toString('base64url');
    await page.goto('/join/#k=' + capability + '&s=' + '84'.repeat(32) + '&g=1&e=' + (Math.floor(Date.now() / 1000) + 300));
    await page.getByRole('checkbox').check();
    const start = page.getByRole('button', { name: 'Test microphone' });
    const stop = page.getByRole('button', { name: 'Stop microphone test' });
    const count = () => page.evaluate(() => window.pendingChecks.length);
    await start.click();
    await expect.poll(count).toBe(1);
    await stop.click();
    await page.evaluate(() => window.pendingChecks[0].reject(new DOMException('Late', 'OverconstrainedError')));
    await start.click();
    await expect.poll(count).toBe(2);
    await page.getByRole('checkbox').uncheck();
    await page.evaluate(() => {
        const fixture = new AudioContext();
        const stream = fixture.createMediaStreamDestination().stream;
        window.lateTrack = stream.getAudioTracks()[0];
        window.pendingChecks[1].resolve(stream);
        void fixture.close();
    });
    await expect.poll(() => page.evaluate(() => window.lateTrack.readyState)).toBe('ended');
    expect(await count()).toBe(2);
    await expect(start).toBeDisabled();
    await expect(page.locator('#mic-level')).toBeHidden();
});

for (const [action, description] of [
    ['leave', 'Leave immediately releases a checked microphone while playback is still resuming'],
    ['before', 'input loss before playback is resuming closes the checked audio context without recapture'],
    ['during', 'input loss while playback is resuming offers a fresh join without a second capture']
]) {
    test(description, async ({ page }) => {
        await page.addInitScript(() => {
            window.micRequests = 0;
            const resume = AudioContext.prototype.resume;
            AudioContext.prototype.resume = function () {
                window.checkedContext = this;
                if (window.holdResume) return new Promise(() => {});
                return resume.call(this);
            };
            Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', {
                configurable: true, value: async () => {
                    window.micRequests++;
                    const input = new AudioContext();
                    const stream = input.createMediaStreamDestination().stream;
                    window.heldTrack = stream.getAudioTracks()[0];
                    return stream;
                }
            });
        });
        const capability = Buffer.alloc(32, 45).toString('base64url');
        await page.goto('/join/#k=' + capability + '&s=' + '93'.repeat(32) + '&g=1&e=' + (Math.floor(Date.now() / 1000) + 300));
        await page.getByRole('checkbox').check();
        await page.getByRole('button', { name: 'Test microphone' }).click();
        await expect(page.getByRole('meter', { name: 'Microphone input level' })).toBeVisible();
        await page.evaluate(() => { window.holdResume = true; });
        if (action === 'before') await page.evaluate(() => window.heldTrack.stop());
        await page.getByRole('button', { name: 'Join with microphone' }).click();
        if (action !== 'leave') {
            if (action === 'during') await page.evaluate(() => {
                window.heldTrack.stop();
                window.heldTrack.dispatchEvent(new Event('ended'));
            });
            await expect(page.locator('#status')).toContainText('Microphone disconnected');
            await expect(page.getByRole('button', { name: 'Join with microphone' })).toBeEnabled();
            await expect(page.locator('#leave')).toBeHidden();
            await expect.poll(() => page.evaluate(() => window.checkedContext.state)).toBe('closed');
            expect(await page.evaluate(() => window.micRequests)).toBe(1);
            return;
        }
        await page.getByRole('button', { name: 'Leave session' }).click();
        expect(await page.evaluate(() => window.heldTrack.readyState)).toBe('ended');
        await expect(page.locator('#status')).toHaveText('You left the session.');
    });
}

function guestFragment(seed) {
    return 'k=' + Buffer.alloc(32, seed).toString('base64url') + '&s=' + seed.toString(16).repeat(32)
        + '&g=1&e=' + (Math.floor(Date.now() / 1000) + 300);
}

async function expectRecovery(page) {
    const recovery = page.getByRole('region', { name: 'How to rejoin' });
    await expect(recovery).toBeVisible();
    await expect(recovery).toContainText('Close this tab and return to your original Jam tab.');
    await expect(recovery).toContainText('Tap Return to room if shown, then Join music for a fresh invitation.');
    await expect(recovery).toContainText('Invited directly? Ask the host for a new link.');
    await expect(page.locator('#mic-check')).toBeHidden();
    await expect(page.locator('#join')).toBeDisabled();
    await expect(page.locator('#leave')).toBeHidden();
    expect(await page.evaluate(() => location.hash)).toBe('');
}

async function freshInvite(page, seed) {
    await page.evaluate(fragment => { location.hash = fragment; }, guestFragment(seed));
    await expect(page.locator('#status')).toContainText('Your host invited you');
    await expect(page.locator('#rejoin')).toBeHidden();
    await expect(page.getByRole('checkbox')).not.toBeChecked();
    await expect(page.locator('#join')).toBeDisabled();
    await page.getByRole('checkbox').check();
    await expect(page.locator('#join')).toBeEnabled();
    expect(await page.evaluate(() => location.hash)).toBe('');
}

test('invalid and expired links are scrubbed, and a denied Join can retry an unused invitation', async ({ page }) => {
    await page.addInitScript(() => {
        window.captures = 0;
        Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', {
            configurable: true, async value() {
                window.captures++;
                throw new DOMException('Raw denial', 'NotAllowedError');
            }
        });
    });
    await page.goto('/join/#' + guestFragment(31).replace(/&e=\d+$/, '&e=1'));
    await expectRecovery(page);
    await page.evaluate(fragment => { location.hash = fragment; }, guestFragment(32) + '&k=oops');
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('');
    await expectRecovery(page);
    await freshInvite(page, 33);
    expect(await page.evaluate(() => window.captures)).toBe(0);
    for (const count of [1, 2]) {
        await page.locator('#join').click();
        await expect(page.locator('#status')).toHaveText(/Microphone access was blocked.*tap Join with microphone/);
        await expect(page.locator('#join')).toBeEnabled();
        await expect(page.locator('#rejoin')).toBeHidden();
        expect(await page.evaluate(() => window.captures)).toBe(count);
    }
});

test('Web Join recovers an interruption without recapture and retires answered or expired seats', async ({ page, baseURL }) => {
    const external = [];
    await page.route('**/*', route => {
        if (new URL(route.request().url()).origin === baseURL) return route.continue();
        external.push(route.request().url());
        return route.abort();
    });
    await page.clock.install();
    const first = guestFragment(71);
    await page.goto('/join/#' + first);
    await expect(page.locator('#status')).toContainText('Your host invited you');
    // Exercise the shipped session, encrypted signaling and consent UI.
    // Only devices, remote mailbox responses and peer events are synthetic.
    await page.evaluate(async () => {
        const { Mailbox } = await import('/join/mailbox.js');
        const { seal } = await import('/join/crypto.js');
        const { RELAY_IPS } = await import('/join/policy.js');
        const sdp = ['v=0', 'a=fingerprint:sha-256 ' + Array(32).fill('ab').join(':'),
            'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=rtpmap:111 opus/48000/2',
            'a=candidate:1 1 UDP 1 ' + RELAY_IPS[0] + ' 22124 typ relay', ''].join('\r\n');
        window.inputs = [];
        Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', {
            configurable: true, async value() {
                const context = new AudioContext();
                const stream = context.createMediaStreamDestination().stream;
                const input = stream.getAudioTracks()[0], stop = input.stop.bind(input);
                input.stop = () => { stop(); void context.close().catch(() => {}); };
                window.inputs.push(input);
                return stream;
            }
        });
        window.RTCPeerConnection = class extends EventTarget {
            static async generateCertificate() { return {}; }
            constructor() { super(); window.peer = this; this.iceGatheringState = 'complete'; }
            async setRemoteDescription() {}
            addTrack() {}
            async createAnswer() { return { sdp }; }
            async setLocalDescription(description) { this.localDescription = description; }
            async getStats() { return [{ type: 'transport', bytesSent: 1, bytesReceived: 1 }]; }
            close() {}
            change(state) { this.connectionState = state; this.dispatchEvent(new Event('connectionstatechange')); }
        };
        const receive = Mailbox.prototype.receive;
        window.offerPolls = 0;
        Mailbox.prototype.request = async () => {
            if (window.emptyMailbox) window.offerPolls++;
            return { status: window.emptyMailbox ? 204 : 410 };
        };
        Mailbox.prototype.receive = function (kind) {
            if (window.expired || window.emptyMailbox) return receive.call(this, kind);
            const { session, generation, expiresAt } = this.invite;
            return seal(this.invite, { v: 1, kind, session, generation, expires_at: expiresAt,
                nonce: 'aa'.repeat(16), host_pin: 'ab'.repeat(32), guest_pin: '', sdp });
        };
        Mailbox.prototype.credentials = async () => ({ iceServers: [], expiresAt: Date.now() + 60000, quotaBytes: 65536 });
        Mailbox.prototype.send = async () => {
            if (window.lostAnswer) throw new DOMException('Lost response', 'AbortError');
            window.proofCount = 0;
            const channel = Object.assign(new EventTarget(), {
                label: 'webjoin-enrollment', ordered: true, maxRetransmits: null, maxPacketLifeTime: null,
                readyState: 'open', close() {}, send() {
                    window.proofCount++;
                    window.authorize = () => channel.dispatchEvent(new MessageEvent('message', { data: 'authorized' }));
                }
            });
            window.closeMusic = () => channel.dispatchEvent(new Event('close'));
            window.peer.dispatchEvent(Object.assign(new Event('datachannel'), { channel }));
            channel.dispatchEvent(new Event('open'));
            window.enrollmentDuringDispatch = window.proofCount;
        };
    });
    const status = page.locator('#status');
    const states = () => page.evaluate(() => window.inputs.map(track => track.readyState));
    await page.getByRole('checkbox').check();
    await page.locator('#join').click();
    await expect.poll(() => page.evaluate(() => typeof window.authorize)).toBe('function');
    await page.evaluate(() => { window.peer.change('disconnected'); window.peer.change('connected'); });
    await expect(status).toHaveText('Waiting for host authorization…');
    expect(await page.evaluate(() => window.inputs[0].enabled)).toBe(false);
    expect(await page.evaluate(() => [window.enrollmentDuringDispatch, window.proofCount])).toEqual([0, 1]);
    await page.evaluate(() => window.authorize());
    const muteMusic = page.locator('#music-mute');
    await expect(muteMusic).toHaveText('Unmute music input');
    expect(await page.evaluate(() => window.inputs[0].enabled)).toBe(false);
    await muteMusic.click();
    await expect(muteMusic).toHaveText('Mute music input');
    expect(await page.evaluate(() => window.inputs[0].enabled)).toBe(true);
    await muteMusic.click();
    await expect(page.locator('#input-signal')).toHaveText('Muted');
    expect(await page.evaluate(() => window.inputs[0].enabled)).toBe(false);
    await expect(status).toHaveText(/^Connected/);
    await page.evaluate(() => window.peer.change('disconnected'));
    await expect(status).toContainText('Reconnecting');
    await page.evaluate(() => window.peer.change('connected'));
    await page.clock.fastForward(11000);
    await expect(status).toHaveText(/^Connected/);
    expect(await states()).toEqual(['live']);
    await expect(muteMusic).toHaveText('Unmute music input');
    expect(await page.evaluate(() => window.inputs[0].enabled)).toBe(false);
    await page.evaluate(() => window.peer.change('disconnected'));
    await page.clock.fastForward(11000);
    await expect(status).toHaveText('The network connection timed out.');
    await expectRecovery(page);
    expect(await states()).toEqual(['ended']);
    await page.evaluate(fragment => { window.peer.change('connected'); location.hash = fragment; }, first);
    await expect(status).toHaveText('This invite has already been used.');
    await expectRecovery(page);

    await freshInvite(page, 72);
    await page.evaluate(() => { window.lostAnswer = true; });
    await page.locator('#join').click();
    await expect(status).toHaveText('Joining was interrupted.');
    await expectRecovery(page);
    expect(await states()).toEqual(['ended', 'ended']);

    await freshInvite(page, 73);
    await page.evaluate(() => { window.expired = true; });
    await page.locator('#join').click();
    await expect(status).toHaveText('This invitation expired.');
    await expectRecovery(page);
    expect(await states()).toEqual(['ended', 'ended', 'ended']);

    // An unanswered offer times out long before this invite would expire.
    // Do not put the guest through a second capture and another 90s wait.
    await freshInvite(page, 74);
    await page.evaluate(() => { window.expired = false; window.emptyMailbox = true; });
    await page.locator('#join').click();
    await expect.poll(() => page.evaluate(() => window.offerPolls)).toBeGreaterThan(0);
    await page.clock.runFor(91000);
    await expect(status).toHaveText('The host did not answer in time.');
    await expectRecovery(page);
    expect(await states()).toEqual(['ended', 'ended', 'ended', 'ended']);

    // A data channel close does not tell us who ended the connection.
    await freshInvite(page, 75);
    await page.evaluate(() => {
        window.emptyMailbox = window.expired = window.lostAnswer = false;
        window.authorize = undefined;
    });
    await page.locator('#join').click();
    await expect.poll(() => page.evaluate(() => typeof window.authorize)).toBe('function');
    expect(await page.evaluate(() => [window.enrollmentDuringDispatch, window.proofCount])).toEqual([0, 1]);
    await page.evaluate(() => window.authorize());
    await expect(status).toHaveText(/^Connected/);
    await page.evaluate(() => window.closeMusic());
    await expect(status).toHaveText('The music connection closed.');
    await page.getByText('Connection steps', { exact: true }).click();
    await expect(page.locator('#steps li')).toHaveText([
        /microphone ready$/, /offer received$/, /answer posted$/, /host authorized$/, /microphone enabled$/
    ]);
    await expectRecovery(page);
    expect(await states()).toEqual(['ended', 'ended', 'ended', 'ended', 'ended']);
    expect(external).toEqual([]);
});

async function mockAuthorizedTransport(page) {
    await page.route('**/join/session.js', route => route.fulfill({
        contentType: 'text/javascript', body: `
            export class WebJoinSession {
                constructor(options) { Object.assign(this, options); }
                async join() {
                    this.inviteSpent = true;
                    window.authorizeTrack = () => this.onTrack(this.stream);
                    window.reportLatency = this.onLatency;
                    this.onStatus('Connected');
                }
                close() { this.stream.getTracks().forEach(track => track.stop()); }
            }`
    }));
}

test('unchecking headphones cancels a pending join and stops audio in a connected call', async ({ page }) => {
    await mockAuthorizedTransport(page);
    await page.addInitScript(() => {
        window.joinInputs = [];
        Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', {
            configurable: true, value: () => {
                const ctx = new AudioContext();
                const stream = ctx.createMediaStreamDestination().stream;
                const track = stream.getAudioTracks()[0], stop = track.stop.bind(track);
                track.stop = () => { stop(); void ctx.close().catch(() => {}); };
                return new Promise(resolve => window.joinInputs.push({ track, allow: () => resolve(stream) }));
            }
        });
    });
    const capability = Buffer.alloc(32, 46).toString('base64url');
    await page.goto('/join/#k=' + capability + '&s=' + '94'.repeat(32) + '&g=1&e=' + (Math.floor(Date.now() / 1000) + 300));
    const headphones = page.getByRole('checkbox');
    const join = page.getByRole('button', { name: 'Join with microphone' });
    const states = () => page.evaluate(() => window.joinInputs.map(input => input.track.readyState));
    const status = page.locator('#status');
    const initialLatency = await page.locator('#latency').textContent();
    await headphones.check();
    await join.click();
    await expect.poll(states).toEqual(['live']);
    await headphones.uncheck();
    await expect(status).toContainText('Audio stopped');
    await expect(page.locator('#leave')).toBeHidden();
    await expect(join).toBeDisabled();

    // A late permission grant for the cancelled attempt must not replace the fresh call.
    await headphones.check();
    await expect(join).toBeEnabled();
    expect(await states()).toEqual(['live']);
    await join.click();
    await expect.poll(states).toEqual(['live', 'live']);
    await page.evaluate(() => window.joinInputs[1].allow());
    await expect(status).toHaveText('Connected');
    await page.evaluate(() => window.joinInputs[0].allow());
    await expect.poll(states).toEqual(['ended', 'live']);
    await expect(status).toHaveText('Connected');

    await headphones.uncheck();
    await page.evaluate(() => { window.authorizeTrack(); window.reportLatency(99); });
    expect(await states()).toEqual(['ended', 'ended']);
    await expect(status).toContainText('Audio stopped');
    await expect(page.locator('#host-audio')).toHaveJSProperty('srcObject', null);
    await expect(page.locator('#latency')).toHaveText(initialLatency);
    await expect(page.locator('#leave')).toBeHidden();
    await expect(join).toBeDisabled();
    await headphones.check();
    await expectRecovery(page);
    await freshInvite(page, 48);
    await expect(join).toBeEnabled();
    expect(await states()).toEqual(['ended', 'ended']);
});

test('returning to an authorized call restores iOS host audio without requesting the mic again', async ({ page }) => {
    // Only the authenticated transport and OS media interruption are simulated.
    await mockAuthorizedTransport(page);
    await page.addInitScript(() => {
        const NativeAudioContext = AudioContext;
        window.playCalls = 0;
        window.micRequests = 0;
        window.resumeCalls = 0;
        window.audioState = 'running';
        window.mediaPaused = true;
        window.AudioContext = class extends NativeAudioContext {
            get state() { return window.audioState; }
            resume() { window.audioState = 'running'; window.resumeCalls++; return Promise.resolve(); }
        };
        Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', {
            configurable: true, value: async () => {
                window.micRequests++;
                const ctx = new NativeAudioContext();
                const stream = ctx.createMediaStreamDestination().stream;
                const track = stream.getAudioTracks()[0], stop = track.stop.bind(track);
                track.stop = () => { stop(); void ctx.close().catch(() => {}); };
                return stream;
            }
        });
        Object.defineProperty(HTMLMediaElement.prototype, 'paused', { configurable: true, get: () => window.mediaPaused });
        HTMLMediaElement.prototype.play = function () {
            window.playCalls++;
            if (window.playPolicy === 'block') return Promise.reject(new DOMException('Tap required', 'NotAllowedError'));
            if (window.playPolicy === 'delay') return new Promise((_, reject) => { window.lateReject = reject; });
            window.mediaPaused = false;
            return Promise.resolve();
        };
        HTMLMediaElement.prototype.pause = () => { window.mediaPaused = true; };
        window.switchApps = () => {
            Object.defineProperty(document, 'hidden', { configurable: true, value: true });
            document.dispatchEvent(new Event('visibilitychange'));
            window.audioState = 'interrupted';
            window.mediaPaused = true;
            Object.defineProperty(document, 'hidden', { configurable: true, value: false });
            document.dispatchEvent(new Event('visibilitychange'));
        };
    });
    const capability = Buffer.alloc(32, 29).toString('base64url');
    await page.goto('/join/#k=' + capability + '&s=' + '35'.repeat(32) + '&g=1&e=' + (Math.floor(Date.now() / 1000) + 300));
    const stats = () => page.evaluate(() => [window.micRequests, window.playCalls, window.resumeCalls]);
    const latency = page.locator('#latency'), warnings = page.locator('#warnings');
    const initialLatency = await latency.textContent();
    const join = page.getByRole('button', { name: 'Join with microphone' });
    const resume = page.getByRole('button', { name: 'Resume host audio' });
    await page.getByRole('checkbox').check();
    await join.click();
    await expect(page.locator('#status')).toHaveText('Connected');
    await page.evaluate(() => switchApps());
    expect(await stats()).toEqual([1, 0, 1]); // No host track authorized yet.
    await page.evaluate(() => { window.audioState = 'running'; authorizeTrack(); });
    await expect.poll(stats).toEqual([1, 1, 1]);
    await page.evaluate(() => switchApps());
    await expect.poll(stats, { timeout: 2500 }).toEqual([1, 2, 2]);
    await expect(resume).toBeHidden();

    await page.evaluate(() => { window.playPolicy = 'block'; switchApps(); });
    await expect(resume).toBeVisible();
    await page.evaluate(() => { window.playPolicy = ''; });
    await resume.click();
    await expect(resume).toBeHidden();
    expect(await stats()).toEqual([1, 4, 3]);

    // An older recovery in the same call cannot overwrite a successful tap.
    await page.evaluate(() => { window.playPolicy = 'delay'; switchApps(); });
    await expect.poll(() => page.evaluate(() => typeof window.lateReject)).toBe('function');
    await page.evaluate(() => { window.playPolicy = ''; });
    await resume.click();
    await page.evaluate(() => { window.lateReject(new Error('Interrupted earlier')); window.lateReject = undefined; });
    await expect(resume).toBeHidden();

    // Leave and join again before the old playback promise rejects.
    await page.evaluate(() => { window.lateStats = window.reportLatency; window.reportLatency(47); });
    await expect(latency).toContainText('47 ms');
    await expect(warnings).not.toBeEmpty();
    await expect(warnings).toBeHidden();
    const settings = page.locator('#mic-details summary');
    await expect(settings).toBeVisible();
    expect((await settings.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await settings.click();
    await expect(warnings).toBeVisible();
    await page.evaluate(() => { window.playPolicy = 'delay'; switchApps(); });
    await expect.poll(() => page.evaluate(() => typeof window.lateReject)).toBe('function');
    await page.getByRole('button', { name: 'Leave session' }).click();
    await expect(resume).toBeHidden();
    await expect(latency).toHaveText(initialLatency);
    await expect(warnings).toBeEmpty();
    await expect(page.locator('#mic-details')).toBeHidden();
    await expectRecovery(page);
    await freshInvite(page, 49);
    expect(await page.evaluate(() => window.micRequests)).toBe(1);
    await join.click();
    await expect(page.locator('#status')).toHaveText('Connected');
    await page.evaluate(() => { window.playPolicy = ''; authorizeTrack(); window.lateReject(new Error('Old attempt')); window.lateStats(99); });
    await expect(page.locator('#status')).toHaveText('Connected');
    await expect(latency).toHaveText(initialLatency);
    await expect(resume).toBeHidden();
    expect(await page.evaluate(() => window.micRequests)).toBe(2);

    const beforeBack = await stats();
    await page.evaluate(() => window.reportLatency(62));
    await expect(latency).toContainText('62 ms');
    await page.evaluate(() => {
        window.dispatchEvent(new Event('pagehide'));
        switchApps();
    });
    await expect(resume).toBeHidden();
    await expect(page.locator('#status')).toHaveText('You left the session.');
    await expect(latency).toHaveText(initialLatency);
    await expect(warnings).toBeEmpty();
    await expect(page.locator('#mic-details')).toBeHidden();
    expect(await stats()).toEqual(beforeBack);
});
