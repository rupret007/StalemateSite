const assert = require('node:assert/strict');

// In a container with only loopback, localhost is reachable but Chromium
// starts offline. A second offline state cannot fire an offline event.
// Seed only the connectivity hint. Keep real Playwright network cuts, real
// sockets and real peer media, then restore the hint on reconnection.
const isolated = process.env.ARCADE_TEST_LOOPBACK === '1';
const iceArgs = isolated ? ['--allow-loopback-in-peer-connection'] : [];
const sessions = new WeakMap();

async function ensureOnline(page) {
    if (!isolated || page.context().browser()?.browserType().name() !== 'chromium') return;
    const url = new URL(page.url());
    assert.ok(url.href === 'about:blank' || ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
    if (await page.evaluate(() => navigator.onLine)) return;
    let session = sessions.get(page);
    if (!session) {
        session = await page.context().newCDPSession(page);
        sessions.set(page, session);
    }
    await session.send('Network.overrideNetworkState', {
        offline: false, connectionType: 'wifi', latency: 1,
        downloadThroughput: -1, uploadThroughput: -1
    });
    await page.waitForFunction(() => navigator.onLine, null, { timeout: 2000 });
}

module.exports = { ensureOnline, iceArgs };
