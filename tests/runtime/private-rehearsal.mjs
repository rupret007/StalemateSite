// Build with npm run package:beta. Requires the locked tests/runtime/durable-records install.
// node tests/runtime/private-rehearsal.mjs [--browser=chromium|webkit]
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium, webkit, devices, expect as playwrightExpect } from '@playwright/test';
import { openDemoFixture } from './support/open-demo-fixture.mjs';

const app = fileURLToPath(new URL('../../', import.meta.url));
const expect = playwrightExpect.configure({ timeout: 12000 });
const route = '/jam-music';
const destination = 'https://stalemate.band/join/';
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

async function check(browser, phone) {
    const host = generateKeyPairSync('ed25519');
    const rehearsal = { hostKey: host.publicKey.export({ format: 'jwk' }).x };
    const fixture = await openDemoFixture(app, false, { rehearsal });
    const fragments = Array.from({ length: 3 }, invitation);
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
        async function visit(nick, brand) {
            const context = await browser.newContext({ ...screen, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
            contexts.push(context);
            context.on('requestfinished', r => completed.add(r));
            context.on('requestfailed', r => broken.push([r.resourceType(), r.failure()?.errorText === 'net::ERR_ABORTED' ? 'cancel' : 'failed']));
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
            await context.addInitScript(() => {
                if (navigator.mediaDevices) Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
                    value: async () => { await window.captureAttempt(); throw new Error('capture disabled'); }
                });
            });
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
        assert.deepEqual(destinations, fragments.map(() => ({ method: 'GET', referrer: false, jwt: false })));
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
        assert.deepEqual(parsed, fragments.map(invite => Buffer.byteLength(JSON.stringify({ invite }))));
        assert.deepEqual(broken, []);
        assert.deepEqual(errors, []);
    } finally {
        socket?.close(1000);
        await Promise.all(contexts.map(context => context.close()));
        await fixture.dispose();
    }
}

for (const name of selected ? [selected] : Object.keys(browsers)) {
    const browser = await browsers[name].launch();
    try {
        for (const phone of [true, false]) {
            await check(browser, phone);
            console.log('PASS Jam room isolation with simulated host:', name, browser.version(), phone ? '390x844' : 'desktop');
        }
    } finally { await browser.close(); }
}
