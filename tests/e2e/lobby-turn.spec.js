const { randomUUID } = require('node:crypto');
const { test, expect } = require('@playwright/test');
const { hangoutRelayWsBase } = require('../../scripts/lib/e2e-test-server.cjs');
test.use({ permissions: ['camera'], launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });

for (const cancellation of ['camera off', 'leave room', 'Leave without a relay response']) {
    test(`lobby TURN uses a signed device and stops late capture after ${cancellation}`, async ({ page, baseURL }) => {
        const requests = [];
        const deferPart = cancellation === 'Leave without a relay response';
        let leaveCommand;
        if (deferPart) {
            await page.routeWebSocket(url => url.pathname.endsWith('/lobby'), socket => {
                const server = socket.connectToServer();
                socket.onMessage(message => {
                    const frame = JSON.parse(String(message));
                    if (frame.t === 'cmd' && frame.name === 'part') leaveCommand = frame;
                    else server.send(message);
                });
            });
        }
        await page.route((url) => url.pathname === '/lobby-turn', async (route) => {
            requests.push(route.request().postDataJSON());
            await route.fulfill({ json: { iceServers: [{ urls: 'turn:fixture.example:3478', username: 'fixture', credential: 'fixture-password' }], ttl: 600, expiresAt: Date.now() + 600000 } });
        });
        await page.addInitScript(() => {
            window.pendingStreams = [];
            const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
            navigator.mediaDevices.getUserMedia = async (constraints) => {
                const stream = await original(constraints); window.pendingStreams.push(stream);
                await new Promise((resolve) => { window.releaseCapture = resolve; });
                return stream;
            };
        });
        const relay = hangoutRelayWsBase(baseURL, `turn-${randomUUID()}`);
        await page.goto(`/r/45662413410ed051/lobby/?preview=local-preview-key-0001&relay=${encodeURIComponent(relay)}&turn=/lobby-turn`);
        await page.fill('[data-nick]', 'CameraTester'); await page.click('[data-enter]');
        await expect(page.locator('[data-app]')).toBeVisible();
        await page.click('[data-start="bobross"]');
        await expect(page.locator('[data-act-video]')).toBeVisible();
        await page.evaluate(() => __lobby.ws.send(JSON.stringify({ t: 'cam', ch: __lobby.active, on: true, adult18: true })));
        await expect.poll(() => page.evaluate(() => window.pendingStreams.length)).toBe(1);
        expect(requests).toHaveLength(1);
        expect(requests[0].room).toMatch(/^[a-f0-9]{64}$/);
        expect(requests[0].device).toBe(await page.evaluate(() => localStorage.getItem('hangout-dev')));
        expect(requests[0].device).toMatch(/^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{32}$/);
        if (cancellation === 'camera off') {
            await page.evaluate(() => __lobby.ws.send(JSON.stringify({ t: 'cam', ch: __lobby.active, on: false })));
            await expect.poll(() => page.evaluate(() => __lobbyRoom.state.camOn)).toBe(false);
        } else if (deferPart) {
            const room = await page.evaluate(() => __lobby.active);
            await page.locator('[data-leave]').click();
            await expect.poll(() => leaveCommand).toMatchObject({ t: 'cmd', name: 'part', ch: room, args: [room] });
            await expect(page.locator('[data-chat-context]')).toHaveText('#stalemate');
            expect(await page.evaluate(name => __lobby.chans.has(name), room)).toBe(true);
            await expect.poll(() => page.evaluate(() => __lobbyRoom.state.ch)).toBeNull();
        } else {
            await page.evaluate(() => __lobby.cmd('part', [__lobby.active], __lobby.active));
            await expect.poll(() => page.evaluate(() => __lobbyRoom.state.ch)).toBeNull();
        }
        await page.evaluate(() => window.releaseCapture());
        await expect.poll(() => page.evaluate(() => pendingStreams.every((s) => s.getTracks().every((t) => t.readyState === 'ended')))).toBe(true);
        expect(await page.evaluate(() => __lobbyRoom.state.stream)).toBeNull();
    });
}

test('leaving the page stops room capture and restoring the page keeps it off', async ({ page, baseURL }) => {
    await page.route('**/*', route => new URL(route.request().url()).origin === new URL(baseURL).origin
        ? route.continue() : route.abort());
    const relay = hangoutRelayWsBase(baseURL, 'camera-pagehide-' + randomUUID());
    await page.goto(`/r/45662413410ed051/lobby/?preview=local-preview-key-0001&relay=${encodeURIComponent(relay)}`);
    await page.fill('[data-nick]', 'PageExitTester');
    await page.click('[data-enter]');
    await expect(page.locator('[data-app]')).toBeVisible();
    await page.click('[data-start="bobross"]');
    await expect(page.locator('[data-act-video]')).toBeVisible();
    await page.evaluate(() => __lobby.ws.send(JSON.stringify({ t: 'cam', ch: __lobby.active, on: true, adult18: true })));
    await expect.poll(() => page.evaluate(() => __lobbyRoom.state.stream?.getVideoTracks()[0]?.readyState)).toBe('live');
    const afterExit = await page.evaluate(() => {
        const track = __lobbyRoom.state.stream.getVideoTracks()[0];
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
        return { track: track.readyState, stream: __lobbyRoom.state.stream === null };
    });
    expect(afterExit).toEqual({ track: 'ended', stream: true });
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await expect(page.locator('[data-act-video]')).toBeVisible();
    await expect.poll(() => page.evaluate(() => ({
        camera: __lobby.chans.get(__lobby.active).myCam,
        stream: __lobbyRoom.state.stream === null
    }))).toEqual({ camera: false, stream: true });
});
