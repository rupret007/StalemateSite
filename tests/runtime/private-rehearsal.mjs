// Build with npm run package:beta. Requires the locked tests/runtime/durable-records install.
// node tests/runtime/private-rehearsal.mjs [--browser=chromium|webkit]
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium, webkit, devices, expect as playwrightExpect } from '@playwright/test';
import { openDemoFixture } from './support/open-demo-fixture.mjs';

const app = fileURLToPath(new URL('../../', import.meta.url));
const expect = playwrightExpect.configure({ timeout: 12000 });
const route = '/lobby-admin/rehearsal';
const destination = 'https://stalemate.band/join/';
const browsers = { chromium, webkit };
const selected = process.argv.find(arg => arg.startsWith('--browser='))?.slice('--browser='.length);
if (selected !== undefined) assert.ok(Object.hasOwn(browsers, selected), 'Choose chromium or webkit.');

function authorities() {
    const issuer = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const host = generateKeyPairSync('ed25519');
    const kid = randomBytes(16).toString('hex');
    const rehearsal = {
        team: 'offline-rehearsal.cloudflareaccess.com', audience: randomBytes(32).toString('hex'),
        owner: 'musician@example.invalid', member: 'member@example.invalid',
        jwk: { ...issuer.publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
        hostKey: host.publicKey.export({ format: 'jwk' }).x
    };
    const encode = data => Buffer.from(JSON.stringify(data)).toString('base64url');
    function token(email) {
        const claims = { iss: 'https://' + rehearsal.team, aud: [rehearsal.audience],
            exp: Math.floor(Date.now() / 1000) + 300, email };
        const body = encode({ alg: 'RS256', kid }) + '.' + encode(claims);
        return body + '.' + sign('sha256', Buffer.from(body), issuer.privateKey).toString('base64url');
    }
    return { rehearsal, owner: token(rehearsal.owner), member: token(rehearsal.member), host };
}

async function attachHost(fixture, origin, key, fragment, requests) {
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
        requests.push(item);
        if (item.type === 'join') socket.send(JSON.stringify({ id: item.id, invite: fragment }));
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
    const { rehearsal, owner, member, host } = authorities();
    const fixture = await openDemoFixture(app, false, { rehearsal });
    const fragment = '#k=' + randomBytes(32).toString('base64url') + '&s=' + randomBytes(32).toString('hex')
        + '&g=1&e=' + (Math.floor(Date.now() / 1000) + 300);
    const secrets = [fragment.slice(3, 46), fragment.split('&s=')[1].split('&')[0], owner, member, rehearsal.owner, rehearsal.member];
    const leaks = [], errors = [], posted = [], destinations = [], issued = [], contexts = [];
    const screen = phone ? { ...devices['iPhone 15'], viewport: { width: 390, height: 844 } }
        : { viewport: { width: 1366, height: 860 } };
    let socket;
    try {
        const origin = (await fixture.ready).origin;
        assert.match(origin, /^https:\/\/127\.0\.0\.1:\d+$/);
        const observe = (where, data) => {
            if (secrets.some(value => String(data).includes(value))) leaks.push(where);
        };
        async function visit(nick, brand, credential) {
            const context = await browser.newContext({ ...screen, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
            contexts.push(context);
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
                    if (url.pathname !== route) return intercept.continue();
                    // Cloudflare Access injects the JWT only for this protected route.
                    return intercept.continue({ headers: { ...request.headers(), 'Cf-Access-Jwt-Assertion': credential } });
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

        const musician = await visit('BandOwner', phone ? 'rad-dad' : 'stalemate', owner);
        await musician.getByRole('button', { name: 'Jam', exact: true }).click();
        await expect(musician.locator('[data-chat-context]')).toHaveText(/^#jam-/);
        const room = await musician.locator('[data-chat-context]').textContent();
        const link = musician.locator('[data-rehearse]');
        await expect(link).toHaveAccessibleName(/Join private rehearsal/);
        await expect(link).toHaveAttribute('href', route);
        const witness = await visit('BandMember', phone ? 'stalemate' : 'rad-dad', member);
        await witness.locator('[data-roomlist] button').filter({ hasText: room }).click();
        await expect(witness.locator('[data-chat-context]')).toHaveText(room);
        await expect(witness.locator('[data-rehearse]')).toBeVisible();

        const denied = await witness.context().request.get(origin + route, {
            headers: { 'Cf-Access-Jwt-Assertion': member }, maxRedirects: 0
        });
        assert.equal(denied.status(), 403, 'a band member is not automatically a rehearsal owner');
        const skip = musician.locator('[data-new-room-invite-skip]');
        if (await skip.isVisible()) await skip.click();
        await tapTarget(link);
        const opening = musician.context().waitForEvent('page');
        if (phone) await link.tap(); else await link.click();
        const popup = await opening;
        popup.setDefaultTimeout(12000);
        await expect.poll(() => posted.slice()).toEqual([503]);
        await expect(popup.locator('#status')).toContainText('Try again');
        assert.equal(popup.url(), origin + route, 'the pending start nonce has been consumed');
        assert.equal(await musician.evaluate(() => localStorage.getItem('hangout-rehearsal-start')), null);
        const retry = popup.getByRole('button', { name: 'Open rehearsal', exact: true });
        await tapTarget(retry);
        socket = await attachHost(fixture, origin, host.privateKey, fragment, issued);

        const joinHeaders = { Origin: origin, 'X-Join-Rehearsal': '1' };
        for (const headers of [joinHeaders, { ...joinHeaders, 'Cf-Access-Jwt-Assertion': member }]) {
            const response = await witness.context().request.post(origin + route, { headers, maxRedirects: 0 });
            assert.equal(response.status(), 403, 'a room participant cannot use private audio');
        }
        assert.equal(issued.length, 0, 'an unauthorized request must never reach the host');
        if (phone) await retry.tap(); else await retry.click();
        await expect.poll(() => posted.slice()).toEqual([503, 200]);
        await expect(popup.getByRole('heading', { name: 'Offline music client' })).toBeVisible();
        assert.ok(await popup.evaluate(value => location.href === value && !window.opener && !document.referrer,
            destination + fragment), 'only the new window receives the capability in its fragment');
        assert.deepEqual(destinations, [{ method: 'GET', referrer: false, jwt: false }]);
        assert.equal(issued.length, 1);
        assert.deepEqual(Object.keys(issued[0]).sort(), ['id', 'type']);
        assert.equal(issued[0].type, 'join');
        assert.match(issued[0].id, /^[0-9a-f]{32}$/);
        for (const page of [musician, witness]) {
            await expect(page.locator('[data-chat-context]')).toHaveText(room);
            await expect(page.locator('[data-connection]')).toHaveText('Connected');
            observe('room and storage', await page.evaluate(() =>
                document.body.innerHTML + JSON.stringify([localStorage, sessionStorage])));
        }
        assert.deepEqual(leaks, [], 'no invitation, account or credential sent in a room or request');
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
            console.log('PASS private rehearsal with simulated host:', name, browser.version(), phone ? '390x844' : 'desktop');
        }
    } finally { await browser.close(); }
}
