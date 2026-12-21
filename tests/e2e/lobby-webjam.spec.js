// The site relays the app's invitation unchanged. WebJam owns parsing and admission.
const { test, expect, devices } = require('@playwright/test');
const { randomUUID } = require('node:crypto');
const jsQR = require('jsqr');
const { hangoutRelayWsBase } = require('../../scripts/lib/e2e-test-server.cjs');
// Full clipboard format from WebJam build_invite_message and direct_stun_invite.
// This opaque transport fixture is never sent to a WebJam service.
const INVITE = `Join beta rehearsal on WebJam:\nKeep this room open.\nOpen WebJam, choose Join, then paste this full invitation.\nwebjam://join?v=3&r=direct-stun&i=opaque_fixture_only\nwebjam-signal:V0pTRQ${'x'.repeat(3000)}`;

async function verifyVideoRecovery(page, baseURL, mode) {
    const relay = hangoutRelayWsBase(baseURL, 'jam-video-' + randomUUID());
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let requests = 0;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('**/youtube-player.js*', route => ++requests <= 2 ? route.abort() : route.continue());
    await page.route('https://www.youtube.com/iframe_api', route => route.fulfill({
        path: require('node:path').join(__dirname, 'support/fake-youtube.js'), contentType: 'text/javascript'
    }));
    await page.goto('/r/45662413410ed051/lobby/?preview=local-preview-key-0001&relay=' + encodeURIComponent(relay));
    await page.locator('[data-nick]').fill('MusicGuest');
    await page.locator('[data-enter]').click();
    await expect(page.locator('[data-connection]')).toHaveText('Connected');
    const start = async kind => {
        const activities = page.locator('.phonetabs [data-show="rooms"]');
        if (await activities.isVisible()) await activities.click();
        await page.locator('[data-start="' + kind + '"]').click();
        await expect(page.locator('[data-chat-context]')).toHaveText(new RegExp('^#' + kind + '-'));
    };
    await start('jam');
    expect(requests).toBe(1);
    expect(errors).toEqual([]);
    await page.locator('[data-leave]').click();
    await expect(page.locator('[data-chat-context]')).toHaveText('#lobby');
    await start(mode);
    if (mode === 'watch') {
        await page.locator('[data-act-url]').fill('Dws9G6UFyUQ');
        await page.locator('[data-act-submit]').click();
    }
    const retry = page.getByRole('button', { name: 'Retry video', exact: true });
    await expect(retry).toBeVisible();
    await expect(page.locator('[data-act-watch-link]')).toBeVisible();
    expect(requests).toBe(2);
    await retry.click();
    const player = page.locator('[data-fake-yt]');
    await expect(player).toHaveAttribute('data-state', 'playing');
    if (mode === 'watch') await expect(player).toHaveAttribute('data-video-id', 'Dws9G6UFyUQ');
    expect(requests).toBe(3);
    await expect(retry).toBeHidden();
    expect(errors).toEqual([]);
}

for (const [mode, title] of [['bobross', 'Paint Along'], ['watch', 'Watch Together']]) {
    test(`Jam survives a lost video helper and ${title} can retry without leaving`, async ({ page, baseURL }) => {
        await verifyVideoRecovery(page, baseURL, mode);
    });
}

test('two visitors can copy an unchanged app invite, with a fallback when clipboard access fails', async ({ browser, baseURL }) => {
    const contexts = [];
    const relay = hangoutRelayWsBase(baseURL, `webjam-${randomUUID()}`);
    const join = async (nick) => {
        const context = await browser.newContext(); contexts.push(context);
        await context.addInitScript(() => {
            window.copiedInvite = '';
            Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
                writeText: async (text) => { window.copiedInvite = text; }
            } });
        });
        const page = await context.newPage();
        await page.goto(`/r/45662413410ed051/lobby/?preview=local-preview-key-0001&relay=${encodeURIComponent(relay)}`);
        await page.fill('[data-nick]', nick); await page.click('[data-enter]');
        await expect(page.locator('[data-app]')).toBeVisible();
        return page;
    };
    try {
        const host = await join('InviteHost'); const guest = await join('InviteGuest');
        await host.click('[data-start="jam"]');
        await expect(host.locator('[data-jam]')).toBeVisible();
        await expect(host.locator('[data-jam-band-choice]')).toHaveJSProperty('hidden', true);
        const channel = await host.evaluate(() => __lobby.active);
        // Jam rooms are invite-only because app invitations contain capabilities.
        await guest.evaluate((channel) => __lobby.cmd('join', [channel]), channel);
        await expect(guest.locator('[data-toast]')).toContainText('invite-only');
        await host.evaluate(() => __lobby.cmd('invite', ['InviteGuest']));
        await guest.locator('[data-game-offer]').getByRole('button', { name: 'Join room', exact: true }).click();
        await expect(guest.locator('[data-jam]')).toBeVisible();
        await expect(guest.locator('[data-jam-copy]')).toBeHidden();
        await host.fill('[data-jam-link]', INVITE); await host.locator('[data-jam-form] button[type="submit"]').click();
        await expect.poll(() => guest.evaluate((expected) => __lobby.chans.get(__lobby.active).jam.invitation === expected, INVITE)).toBe(true);
        await expect(guest.locator('[data-jam-desktop]')).toBeHidden();
        await expect(guest.locator('[data-jam-web]')).toBeDisabled();
        await expect(guest.locator('[data-jam]')).toContainText('Windows and Linux require pasting private invites');
        await guest.click('[data-jam-copy]');
        expect(await guest.evaluate(() => window.copiedInvite)).toBe(INVITE);
        await guest.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('Clipboard blocked'); }; });
        await guest.click('[data-jam-copy]');
        await expect(guest.locator('[data-jam-copy-value]')).toBeVisible();
        await expect(guest.locator('[data-jam-copy-value]')).toHaveValue(INVITE);
        expect(await guest.locator('[data-jam-copy-value]').evaluate((input) => input.selectionEnd - input.selectionStart)).toBe(INVITE.length);
        expect(await guest.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }))).not.toContain(INVITE);
        // A guest cannot replace the host's invitation.
        await guest.evaluate(() => __lobby.cmd('jamlink', ['clear']));
        await expect.poll(() => guest.evaluate((expected) => __lobby.chans.get(__lobby.active).jam.invitation === expected, INVITE)).toBe(true);
        await host.evaluate(() => __lobby.cmd('jamlink', ['clear']));
        await expect(guest.locator('[data-jam-copy]')).toBeHidden();
        await expect(guest.locator('[data-jam-copy-value]')).toHaveValue('');
        await expect(guest.locator('[data-jam-desktop]')).not.toHaveAttribute('href');
    } finally { await Promise.all(contexts.map((context) => context.close())); }
});

// Reserved test origin only; opening the destination is intercepted, so this
// proves room handoff and permissions, not Web Join enrollment or music audio.
const WEB_INVITE = 'https://webjam.example/join/#k=synthetic_browser_capability&s=fixture&g=1&e=1800000000';
async function browserRoom(browser, baseURL, configured, viewport, { bandServer = false } = {}) {
    const contexts = [], external = [];
    const prefix = bandServer ? 'jamulus-band-' : configured ? 'webjam-browser-' : 'webjam-off-';
    const relay = hangoutRelayWsBase(baseURL, prefix + randomUUID());
    const join = async (nick, controls = false, beforeJoin) => {
        const context = await browser.newContext({ viewport,
            ...(controls && browser.browserType().name() === 'chromium' ? { permissions: ['local-network-access'] } : {}) }); contexts.push(context);
        await context.route('**/*', route => {
            if (new URL(route.request().url()).origin === new URL(baseURL).origin) return route.continue();
            external.push(route.request().url()); return route.abort();
        });
        if (controls) {
            // Synthetic own-status HTTP only; real consent/identity ordering
            // belongs to the native gateway suite, not this client fixture.
            await context.route(url => url.pathname === '/r/45662413410ed051/lobby/', async route => {
                const response = await route.fetch();
                await route.fulfill({ response, body: (await response.text()).replace('<head>', '<head><script src="/beta/bootstrap.js"></script>') });
            });
            await context.route('**/beta/bootstrap.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.HangoutParticipationControls=true;' }));
            await context.route('**/beta/participation', route => route.fulfill({ json: {
                ok: true, state: 'authorized', available: true, purposes: ['public-text', 'camera'], revision: 2, canStop: true
            } }));
            await context.route('**/beta/participation/stop', route => route.fulfill({ status: 503, json: { error: 'Synthetic unconfirmed withdrawal' } }));
        }
        await context.addInitScript(() => {
            window.browserOpens = []; window.audioRequests = 0; window.copiedInvite = '';
            window.open = (...args) => { window.browserOpens.push(args); return null; };
            Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
                writeText: async text => { window.copiedInvite = text; }
            } });
            if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => {
                window.audioRequests++; throw Error('Capture is outside this invitation test');
            };
        });
        const page = await context.newPage();
        if (beforeJoin) await beforeJoin(page);
        await page.goto(`/r/45662413410ed051/lobby/?preview=local-preview-key-0001&relay=${encodeURIComponent(relay)}`);
        await page.fill('[data-nick]', nick); await page.click('[data-enter]');
        try { await expect(page.locator('[data-connection]')).toHaveText('Connected'); }
        catch (error) {
            console.log('WEBJAM_JOIN_FIXTURE', await page.evaluate(() => ({
                gate: document.querySelector('[data-gate-status]').textContent,
                sharing: document.querySelector('[data-sharing-status]').textContent,
                socketReadyState: window.__lobby.ws?.readyState
            })));
            throw error;
        }
        return page;
    };
    return { join, relay, external, close: () => Promise.all(contexts.map(context => context.close())) };
}
const paste = async (page, value) => {
    await page.fill('[data-jam-link]', value);
    await page.locator('[data-jam-form] button[type="submit"]').click();
};

test('the standalone demo offers Jam chat and keeps WebJam audio controls out of reach', async ({ page, baseURL, browserName }) => {
    if (browserName === 'chromium') await page.context().grantPermissions(['local-network-access']);
    const relay = hangoutRelayWsBase(baseURL, `demo-jam-${randomUUID()}`);
    // The shared test relay can also host Game Night. Match this fixture's
    // solo-only demo and chat-only Jam capabilities in its hello frame.
    await page.routeWebSocket(url => url.pathname.endsWith('/lobby'), socket => {
        const server = socket.connectToServer();
        server.onMessage(raw => {
            const frame = JSON.parse(String(raw));
            if (frame.t === 'hello') {
                frame.features = { ...frame.features, gameNight: 0, arcadeMedia: 0 };
                socket.send(JSON.stringify(frame));
            } else socket.send(raw);
        });
    });
    await page.route('**/beta/bootstrap.js', route => route.fulfill({
        contentType: 'text/javascript',
        body: "window.HangoutBootstrap = { preview: 'local-preview-key-0001', openDemo: true };"
    }));
    await page.route(url => url.pathname === '/r/45662413410ed051/lobby/', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace('<head>', '<head><script src="/beta/bootstrap.js"></script>') });
    });
    await page.goto(`/r/45662413410ed051/lobby/?preview=local-preview-key-0001&relay=${encodeURIComponent(relay)}`);
    await page.setViewportSize({ width: 320, height: 700 });
    const gate = page.locator('[data-gate]');
    await expect(gate.getByRole('heading', { name: 'Hang Out', exact: true })).toBeVisible();
    await expect(gate.locator('[data-gate-copy]')).toContainText('jam together');
    await expect(gate.locator('[data-enter]')).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: 'Full screen', exact: true })).toBeHidden();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.fill('[data-nick]', 'DemoJamHost');
    await page.click('[data-enter]');
    await expect(page.locator('[data-connection]')).toHaveText('Connected');
    await expect(page.getByRole('searchbox', { name: 'Find a room' })).toBeVisible();
    await expect(page.locator('[data-room-filter]')).toBeHidden();
    await page.getByRole('button', { name: 'Invite link', exact: true }).click();
    const invite = page.getByRole('dialog', { name: 'Invite to this room' });
    await expect(invite.getByRole('button', { name: 'Copy link', exact: true })).toBeFocused();
    await invite.getByRole('button', { name: 'Done', exact: true }).click();
    const arcade = page.getByRole('button', { name: 'Single player', exact: true });
    await expect(arcade).toBeVisible();
    await expect(arcade).toHaveAccessibleDescription('Play on your own.');
    const originalPage = page.url();
    await arcade.click();
    const soloGames = page.getByRole('region', { name: 'Single-player games' });
    await expect(soloGames.getByRole('heading')).toBeFocused();
    await expect(soloGames.getByRole('link')).toHaveCount(9);
    await expect(arcade).toHaveAttribute('aria-expanded', 'true');
    const chess = soloGames.getByRole('link', { name: 'Royal Flush Chess', exact: true });
    await expect(chess).toHaveAttribute('href', 'https://stalemate.band/play/chess.html');
    await expect(chess).toHaveAttribute('target', '_blank');
    await page.context().route('https://stalemate.band/play/chess.html', route => route.fulfill({ body: 'Solo Chess' }));
    const [gameTab] = await Promise.all([page.waitForEvent('popup'), chess.click()]);
    await expect(gameTab).toHaveURL('https://stalemate.band/play/chess.html');
    await expect(page).toHaveURL(originalPage);
    await expect(page.locator('[data-connection]')).toHaveText('Connected');
    await gameTab.close();
    await chess.press('Escape');
    await expect(soloGames).toBeHidden();
    await expect(arcade).toBeFocused();
    const modes = await page.locator('[data-tiles]').boundingBox();
    expect(modes.y + modes.height).toBeLessThan((await arcade.boundingBox()).y);
    await expect(page.getByRole('button', { name: 'Multiplayer', exact: true })).toBeHidden();
    const jamTile = page.getByRole('button', { name: 'Jam (chat)', exact: true });
    await expect(jamTile).toHaveAccessibleDescription('Get together and play music.');
    await jamTile.click();
    const jam = page.getByRole('region', { name: 'Jam room chat' });
    await expect(jam).toContainText('Get together in chat and open WebJam to play music.');
    await expect(jam.locator('[data-jam-form]')).toBeHidden();
    await expect(jam.locator('[data-jam-web]')).toBeHidden();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Rehearsal at eight');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('log', { name: 'Conversation' })).toContainText('Rehearsal at eight');
});

test('the staff shield removes visible WebJam invites and requires a fresh share', async ({ browser, baseURL }) => {
    const f = await browserRoom(browser, baseURL, true, { width: 1280, height: 800 });
    const staff = await browser.newPage();
    try {
        const host = await f.join('ShieldHost'), guest = await f.join('ShieldGuest');
        await host.click('[data-start="jam"]');
        await expect(host.locator('[data-jam-form]')).toBeVisible();
        await host.evaluate(() => __lobby.cmd('invite', ['ShieldGuest']));
        await guest.locator('[data-game-offer]').getByRole('button', { name: 'Join room', exact: true }).click();
        await paste(host, WEB_INVITE);
        await expect(guest.locator('[data-jam-web]')).toBeVisible();

        const url = new URL('/r/45662413410ed051/admin/', baseURL);
        url.search = new URLSearchParams({ preview: 'local-preview-key-0001', relay: f.relay, devadmin: 'local-dev-admin-key-0001' });
        await staff.goto(url.href);
        await staff.fill('[data-nick]', 'ShieldOperator');
        await staff.click('[data-enter]');
        await expect(staff.locator('[data-panic]')).toBeVisible();
        staff.once('dialog', dialog => dialog.accept());
        await staff.locator('[data-panic]').click();
        for (const page of [host, guest]) {
            await expect(page.locator('[data-jam-shield]')).toBeVisible();
            await expect(page.locator('[data-jam-web]')).toBeHidden();
            await expect(page.locator('[data-jam-invite-copy]')).toBeHidden();
        }
        await expect(host.locator('[data-jam-form]')).toBeHidden();

        await staff.locator('[data-shieldoff]').click();
        await expect(guest.locator('[data-jam-shield]')).toBeHidden();
        await expect(guest.locator('[data-jam-web]')).toBeHidden();
        await expect(host.locator('[data-jam-form]')).toBeVisible();
        await paste(host, WEB_INVITE);
        await expect(guest.locator('[data-jam-web]')).toBeVisible();
        expect(await guest.evaluate(() => window.browserOpens)).toEqual([]);
        expect(f.external).toEqual([]);
    } finally {
        await staff.close();
        await f.close();
    }
});

test('first-invite guidance follows current host power without opening setup help', async ({ browser, baseURL }) => {
    const f = await browserRoom(browser, baseURL, false, { width: 1440, height: 900 });
    try {
        const host = await f.join('SetupHost'), peer = await f.join('SetupPeer');
        await host.click('[data-start="jam"]');
        // Commands target the admitted active channel, not a pending room join.
        await expect(host.locator('[data-jam-host-steps]')).toBeVisible();
        await expect(host.locator('[data-jam-host-steps]')).toContainText('Copy Invite for the full desktop invitation.');
        await host.evaluate(() => __lobby.cmd('invite', ['SetupPeer']));
        await peer.locator('[data-game-offer]').getByRole('button', { name: 'Join room', exact: true }).click();
        await expect(host.locator('[data-jam-host-steps]')).toBeInViewport();
        await expect(peer.locator('[data-jam-host-steps]')).toBeHidden();
        await host.evaluate(() => __lobby.cmd('op', ['SetupPeer']));
        await expect(peer.locator('[data-jam-host-steps]')).toBeVisible();
        await peer.evaluate(() => __lobby.cmd('deop', ['SetupHost']));
        await expect(host.locator('[data-jam-host-steps]')).toBeHidden();
        await expect(host.locator('[data-jam-wait]')).toBeVisible();
        await expect(host.locator('[data-jam-form]')).toBeHidden();
        for (const page of [host, peer]) {
            await expect(page.locator('[data-jam-help]')).not.toHaveAttribute('open');
            expect(await page.evaluate(() => window.audioRequests)).toBe(0);
            expect(await page.evaluate(() => window.browserOpens)).toEqual([]);
        }
        expect(f.external).toEqual([]);
    } finally { await f.close(); }
});

for (const width of [375, 390]) test(`host can share desktop and browser invitations through the visible form at ${width}px`, async ({ browser, baseURL }, testInfo) => {
    const f = await browserRoom(browser, baseURL, true, { width, height: 844 });
    try {
        const host = await f.join('BrowserHost'), guest = await f.join('BrowserGuest');
        await host.click('[data-show="rooms"]');
        await host.click('[data-start="jam"]');
        await expect(host.locator('[data-jam]')).toBeVisible();
        // First-time hosts get their next steps without opening a help panel.
        await expect(host.locator('[data-jam-help]')).not.toHaveAttribute('open');
        await expect(host.locator('[data-jam-host-steps]')).toBeVisible();
        await expect(host.locator('[data-jam-host-steps]')).toContainText('Music → Host');
        await expect(host.getByRole('textbox', { name: 'WebJam invitation' })).toHaveAccessibleDescription(
            /Copy Invite for the full desktop invitation[\s\S]*browser link if available[\s\S]*Paste the invitation or link here and click Share/);
        await expect(host.locator('[data-jam-form] button[type="submit"]')).toBeInViewport();
        const channel = await host.evaluate(() => __lobby.active);
        await host.evaluate(() => __lobby.cmd('invite', ['BrowserGuest']));
        await guest.locator('[data-game-offer]').getByRole('button', { name: 'Join room', exact: true }).click();
        await expect(guest.locator('[data-jam]')).toBeVisible();
        await expect(guest.locator('[data-jam-web]')).toBeDisabled();
        await expect(guest.locator('[data-jam-web]')).toBeHidden();
        await expect(guest.locator('[data-jam-audio-note]')).toBeHidden();
        await expect(guest.locator('[data-jam-form]')).toBeHidden();
        await expect(guest.locator('[data-jam-host-steps]')).toBeHidden();
        await expect(guest.locator('[data-jam-wait]')).toContainText('Waiting for a WebJam invite from the host.');
        await paste(host, INVITE);
        // Each socket confirms independently. A replacement announcement
        // clears an old editor; wait for the host's own confirmation before
        // typing the next invitation, even if the guest received it first.
        await expect(host.locator('[data-jam-copy]')).toBeVisible();
        await expect(host.locator('[data-jam-host-steps]')).toBeHidden();
        await expect(guest.locator('[data-jam-copy]')).toBeVisible();
        await paste(host, ` \n${WEB_INVITE}\n `);
        await expect(host.locator('[data-jam-web]')).toBeEnabled();
        await expect(guest.locator('[data-jam-web]')).toBeEnabled();
        await expect(guest.locator('[data-jam-web]')).toHaveAttribute('title', /headphones and audio consent/);
        await expect(guest.locator('[data-jam-web]')).toBeVisible();
        await expect(guest.locator('[data-jam-web]')).toHaveAccessibleDescription('Wear headphones. A computer works best. Safari on iPhone or iPad may add delay.');
        await expect(guest.locator('[data-jam-wait]')).toBeHidden();
        expect(await guest.evaluate(() => window.browserOpens)).toEqual([]);
        await guest.click('[data-jam-copy]');
        expect(await guest.evaluate(() => window.copiedInvite)).toBe(INVITE);
        // Ordinary room membership cannot overwrite the host's browser link.
        await guest.evaluate(() => __lobby.cmd('jamlink', ['web', 'https://webjam.example/join/#replaced']));
        await expect(guest.locator('[data-toast]')).toContainText(/host|operator|op|@/i);
        await guest.click('[data-jam-web]');
        expect(await guest.evaluate(() => window.browserOpens)).toEqual([[WEB_INVITE, '_blank', 'noopener,noreferrer']]);
        expect(await guest.evaluate(() => __lobby.chans.get(__lobby.active).jam.web)).toBe(WEB_INVITE);
        expect(await guest.evaluate(() => window.audioRequests)).toBe(0);
        expect(await guest.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }))).not.toContain(WEB_INVITE);
        for (const [role, page] of [['host', host], ['guest', guest]]) {
            await expect(page.locator('[data-jam-help]')).not.toHaveAttribute('open');
            expect(await page.locator('#jam-title').evaluate(title => {
                const panel = title.closest('[data-jam]').getBoundingClientRect(), rect = title.getBoundingClientRect();
                return rect.top >= panel.top && rect.bottom <= panel.bottom;
            })).toBe(true);
            const setup = page.locator('[data-jam-help] > summary');
            await expect(page.locator('[data-jam-platform]')).toBeHidden();
            await setup.click();
            await expect(page.locator('[data-jam-platform]')).toBeVisible();
            await expect(page.locator('[data-jam-platform]')).toContainText('A Mac hosts music');
            await expect(page.locator('[data-jam-platform]')).toContainText('If the host shares a browser link, guests can use a computer or try Safari on iPhone or iPad.');
            await expect(page.locator('[data-jam-platform]')).toContainText('Windows native music needs a signed build.');
            await setup.click();
            await expect(page.locator('[data-jam-platform]')).toBeHidden();
            await page.screenshot({ path: testInfo.outputPath(`jam-browser-${role}-${width}.png`), fullPage: true });
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            expect(await page.locator('[data-text]').evaluate(input => parseFloat(getComputedStyle(input).fontSize))).toBeGreaterThanOrEqual(16);
        }
        expect(await host.locator('[data-jam-link]').evaluate(input => parseFloat(getComputedStyle(input).fontSize))).toBeGreaterThanOrEqual(16);
        // Native disclosure remains keyboard-operable on a shorter phone too.
        // Reading help must not open a music page or request capture.
        await guest.setViewportSize({ width, height: 667 });
        const help = guest.locator('[data-jam-help]'), summary = help.locator('summary');
        await summary.focus(); await summary.press('Enter');
        await expect(help).toHaveAttribute('open'); await expect(summary).toBeFocused();
        await expect(help).toContainText('use Copy Invite for the full desktop invitation.');
        await expect(help).toContainText('If your setup offers Copy browser invite, wait for Link copied before sharing the link.');
        await expect(help).toContainText('Sharing an invite does not turn on your microphone');
        await expect(help.locator('p').first()).toBeInViewport({ ratio: 0.5, timeout: 1000 });
        expect(await summary.evaluate(element => {
            const panel = element.closest('[data-jam]').getBoundingClientRect(), rect = element.getBoundingClientRect();
            return rect.top >= panel.top && rect.bottom <= panel.bottom;
        })).toBe(true);
        for (const selector of ['[data-text]', '[data-send]']) expect(await guest.locator(selector).evaluate(element => {
            const rect = element.getBoundingClientRect(); return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
        })).toBe(true);
        expect(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await guest.screenshot({ path: testInfo.outputPath(`jam-help-keyboard-${width}.png`), fullPage: true });
        await summary.press('Enter'); await expect(help).not.toHaveAttribute('open');
        await expect(summary).toBeFocused();
        expect(await guest.evaluate(() => window.browserOpens)).toHaveLength(1);
        expect(await guest.evaluate(() => window.audioRequests)).toBe(0);
        await guest.locator('[data-jam-web]').evaluate(button => { window.oldBrowserJoin = button.onclick; });
        await guest.locator('[data-tabs] [role="tab"]').filter({ hasText: '#lobby' }).click();
        await guest.evaluate(() => window.oldBrowserJoin());
        expect(await guest.evaluate(() => window.browserOpens)).toHaveLength(1);
        await guest.locator('[data-tabs] [role="tab"]').filter({ hasText: channel }).click();
        await host.evaluate(() => __lobby.cmd('jamlink', ['clear']));
        await expect(guest.locator('[data-jam-web]')).toBeDisabled();
        await expect(guest.locator('[data-jam-copy]')).toBeHidden();
        await expect(guest.locator('[data-jam-wait]')).toBeVisible();
        await expect(host.locator('[data-jam-host-steps]')).toBeVisible();
        await expect(guest.locator('[data-jam-host-steps]')).toBeHidden();
        expect(f.external).toEqual([]);
    } finally { await f.close(); }
});

test('browser invitations reject unconfigured origins and let hosts correct rejected pastes', async ({ browser, baseURL }) => {
    for (const configured of [false, true]) {
        const f = await browserRoom(browser, baseURL, configured);
        try {
            const host = await f.join('RejectedHost'); await host.click('[data-start="jam"]');
            const rejected = configured ? 'https://unapproved.example/join/#synthetic' : WEB_INVITE;
            await paste(host, rejected);
            await expect(host.locator('[data-toast]')).toContainText('Browser joining is not configured');
            await expect(host.locator('[data-jam-web]')).toBeDisabled();
            expect(await host.evaluate(() => __lobby.chans.get(__lobby.active).jam.web)).toBe('');
            // A socket send is not confirmation. Retain a rejected paste so
            // the same admitted host can correct it without recovering a lost invite.
            await expect(host.locator('[data-jam-link]')).toHaveValue(rejected);
            if (configured) {
                await paste(host, WEB_INVITE);
                await expect(host.locator('[data-jam-web]')).toBeEnabled();
                await expect(host.locator('[data-jam-link]')).toHaveValue('');
                // Re-sharing the already published link also needs a real
                // room-state confirmation, even when its value is unchanged.
                await paste(host, WEB_INVITE);
                await expect(host.locator('[data-jam-link]')).toHaveValue('');
            }
            expect(await host.evaluate(() => window.browserOpens)).toEqual([]);
            expect(await host.evaluate(() => window.audioRequests)).toBe(0);
            expect(f.external).toEqual([]);
        } finally { await f.close(); }
    }
});

test('a cached browser Join action stays inactive after local Stop when server withdrawal is unconfirmed', async ({ browser, baseURL }) => {
    const f = await browserRoom(browser, baseURL, true);
    try {
        const host = await f.join('StopBrowserHost', true);
        await host.click('[data-start="jam"]'); await expect(host.locator('[data-jam]')).toBeVisible();
        await paste(host, WEB_INVITE); await expect(host.locator('[data-jam-web]')).toBeEnabled();
        await host.locator('[data-jam-web]').evaluate(button => { window.oldBrowserJoin = button.onclick; });
        await host.locator('[data-sharing-controls] summary').click();
        await expect(host.locator('[data-sharing-status]')).toContainText('Sharing is available');
        await host.click('[data-sharing-stop]'); await host.click('[data-sharing-accept]');
        await expect(host.locator('[data-text]')).toBeDisabled();
        await expect(host.locator('[data-sharing-status]')).toContainText('could not be confirmed');
        expect(await host.evaluate(() => __lobby.localMediaPaused)).toBe(true);
        expect(await host.evaluate(() => __lobby.sharingStopped)).not.toBe(true);
        expect(await host.evaluate(() => __lobby.chans.get(__lobby.active).jam)).toBe(null);
        await expect(host.locator('[data-jam-copy-value]')).toHaveValue('');
        await host.evaluate(() => window.oldBrowserJoin());
        expect(await host.evaluate(() => window.browserOpens)).toEqual([]);
        expect(await host.evaluate(() => window.audioRequests)).toBe(0);
        expect(f.external).toEqual([]);
    } finally { await f.close(); }
});

for (const width of [375, 390]) test(`copy invite link and QR encode the shared browser invitation at ${width}px`, async ({ browser, baseURL }, testInfo) => {
    const f = await browserRoom(browser, baseURL, true, { width, height: 844 });
    try {
        const host = await f.join('QrHost');
        await host.click('[data-show="rooms"]');
        await host.click('[data-start="jam"]');
        await paste(host, WEB_INVITE);
        await expect(host.locator('[data-jam-invite-copy]')).toBeVisible();
        await host.click('[data-jam-invite-copy]');
        expect(await host.evaluate(() => window.copiedInvite)).toBe(WEB_INVITE);
        expect(WEB_INVITE).not.toMatch(/preview=/);
        await host.click('[data-jam-invite-qr-toggle]');
        const canvas = host.locator('[data-jam-invite-qr]');
        await expect(canvas).toBeVisible();
        await expect.poll(() => canvas.evaluate(node => {
            const rect = node.getBoundingClientRect(), panel = node.closest('[data-jam]').getBoundingClientRect();
            return rect.top >= Math.max(0, panel.top) && rect.bottom <= Math.min(innerHeight, panel.bottom)
                && rect.left >= 0 && rect.right <= innerWidth;
        })).toBe(true);
        for (const selector of ['[data-text]', '[data-send]']) {
            expect(await host.locator(selector).evaluate(node => {
                const rect = node.getBoundingClientRect();
                return rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth;
            })).toBe(true);
        }
        const pixels = await canvas.evaluate(node => {
            const { data, width, height } = node.getContext('2d').getImageData(0, 0, node.width, node.height);
            return { data: Array.from(data), width, height };
        });
        const decoded = jsQR(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height);
        expect(decoded?.data).toBe(WEB_INVITE);
        const modules = 17 + 4 * decoded.version;
        expect(pixels.width % (modules + 8)).toBe(0);
        const quiet = 4 * pixels.width / (modules + 8);
        let darkestQuietPixel = 255;
        for (let y = 0; y < pixels.height; y++) for (let x = 0; x < pixels.width; x++) {
            if (x >= quiet && y >= quiet && x < pixels.width - quiet && y < pixels.height - quiet) continue;
            darkestQuietPixel = Math.min(darkestQuietPixel, pixels.data[(y * pixels.width + x) * 4]);
        }
        expect(darkestQuietPixel, 'every pixel in the QR quiet zone must be light').toBeGreaterThan(200);
        await expect(canvas).not.toHaveAttribute('data-invite-url');
        expect(await host.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await host.screenshot({ path: testInfo.outputPath(`qr-${width}.png`), fullPage: true });
        await host.click('[data-jam-invite-qr-toggle]');
        expect(await canvas.evaluate(node => node.getContext('2d').getImageData(0, 0, node.width, node.height).data.every(value => value === 0))).toBe(true);
        await host.click('[data-jam-invite-qr-toggle]');
        await host.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('blocked'); }; });
        await host.click('[data-jam-invite-copy]');
        await expect(host.locator('[data-jam-invite-copy-value]')).toBeVisible();
        await expect(host.locator('[data-jam-invite-copy-value]')).toHaveValue(WEB_INVITE);
        await host.fill('[data-text]', '/part');
        await host.press('[data-text]', 'Enter');
        await expect(host.locator('[data-jam-invite-qr-panel]')).toBeHidden();
        await expect(canvas).not.toHaveAttribute('data-invite-url');
        expect(await canvas.evaluate(node => node.getContext('2d').getImageData(0, 0, node.width, node.height).data.every(value => value === 0))).toBe(true);
        await expect(host.locator('[data-jam-invite-copy-value]')).toHaveValue('');

    } finally { await f.close(); }
});

test('a bandmate reaches the jam room within three clicks of opening the copied invite link', async ({ browser, baseURL }) => {
    const f = await browserRoom(browser, baseURL, true, { width: 390, height: 844 });
    try {
        const host = await f.join('LinkHost');
        const relay = await host.evaluate(() => sessionStorage.getItem('hangout-relay'));
        const bandmateContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
        await bandmateContext.route('**/*', route => new URL(route.request().url()).origin === new URL(baseURL).origin ? route.continue() : route.abort());
        await bandmateContext.addInitScript(({ relay }) => {
            sessionStorage.setItem('hangout-preview', 'local-preview-key-0001');
            if (relay) sessionStorage.setItem('hangout-relay', relay);
            window.copiedInvite = '';
            Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
                writeText: async (text) => { window.copiedInvite = text; }
            } });
            if (sessionStorage.getItem('hangout-count-invite-clicks') === '1') {
                window.__bandmateClicks = 0;
                document.addEventListener('click', () => { window.__bandmateClicks += 1; }, true);
                sessionStorage.removeItem('hangout-count-invite-clicks');
            }
        }, { relay });
        const bandmate = await bandmateContext.newPage();
        await bandmate.goto(`/r/45662413410ed051/lobby/?preview=local-preview-key-0001&relay=${encodeURIComponent(relay)}`);
        await bandmate.fill('[data-nick]', 'LinkBandmate');
        await bandmate.click('[data-enter]');
        await expect(bandmate.locator('[data-connection]')).toHaveText('Connected');
        await host.click('[data-show="rooms"]');
        await host.click('[data-start="jam"]');
        await expect(host.locator('[data-jam]')).toBeVisible();
        const channel = await host.locator('[data-chat-context]').textContent();
        await host.fill('[data-text]', '/invite LinkBandmate');
        await host.press('[data-text]', 'Enter');
        await paste(host, WEB_INVITE);
        await expect(host.locator('[data-jam-invite-copy]')).toBeVisible();
        await host.click('[data-jam-invite-copy]');
        const browserInvite = await host.evaluate(() => window.copiedInvite);
        expect(browserInvite).toBe(WEB_INVITE);
        const lobbyEntry = await host.evaluate(({ channel }) => {
            const relay = sessionStorage.getItem('hangout-relay') || '';
            const url = new URL(location.href);
            url.searchParams.delete('preview');
            if (relay) url.searchParams.set('relay', relay);
            url.hash = `room=${encodeURIComponent(channel)}`;
            return url.href;
        }, { channel });
        await bandmateContext.route('https://webjam.example/join/**', route => route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><html><head><meta http-equiv="refresh" content="0;url=${lobbyEntry.replace(/"/g, '&quot;')}"></head><body></body></html>`
        }));
        await bandmate.evaluate(() => sessionStorage.setItem('hangout-count-invite-clicks', '1'));
        // WebKit can report the refresh document before it follows the lobby
        // redirect. The nick gate is on that lobby page, so wait for it before
        // deciding whether Let me in still has to be tapped.
        await bandmate.goto(browserInvite, { waitUntil: 'commit' });
        await bandmate.waitForURL(/\/r\/45662413410ed051\/lobby\//, { timeout: 5000 });
        if (await bandmate.locator('[data-gate]').isVisible()) {
            await bandmate.fill('[data-nick]', 'LinkBandmate');
            await bandmate.click('[data-enter]');
        }
        await expect(bandmate.locator('[data-connection]')).toHaveText('Connected');
        // The room link and the earlier invitation already admit the bandmate.
        // A repeated invitation must not ask someone in the room to join it.
        await expect(bandmate.locator('[data-jam]')).toBeVisible();
        await expect(bandmate.locator('[data-chat-context]')).toHaveText(channel);
        await host.fill('[data-text]', '/invite LinkBandmate');
        await host.press('[data-text]', 'Enter');
        await expect(host.locator('[data-buffer]')).toContainText(`Invited LinkBandmate to ${channel}.`);
        await expect(bandmate.locator('[data-game-offer]')).toBeHidden();
        await expect(bandmate.locator('[data-toast] button')).toHaveCount(0);
        expect(await bandmate.evaluate(() => window.__bandmateClicks ?? 0)).toBeLessThanOrEqual(3);
        await bandmateContext.close();
    } finally { await f.close(); }
});

test('protected Jam hosts can share a server first on a short phone', async ({ browser, baseURL }) => {
    const fixture = await browserRoom(browser, baseURL, true, { width: 320, height: 568 });
    try {
        const host = await fixture.join('SmallJamHost');
        const guest = await fixture.join('SmallJamGuest');
        await host.locator('.phonetabs [data-show="rooms"]').click();
        await host.locator('[data-start="jam"]').click();
        const share = host.getByRole('button', { name: 'Share Jamulus address', exact: true });
        await expect(host.locator('[data-report-room]')).toBeVisible();
        expect((await host.locator('[data-report-room]').boundingBox()).height).toBeGreaterThanOrEqual(44);
        await expect(share).toBeInViewport({ ratio: 1 });
        await expect(host.locator('[data-jam-native-alternative]')).toHaveAttribute('open', '');
        await expect(host.locator('[data-jam-audio-current]')).not.toHaveText(/switches to WebJam/);

        await host.evaluate(() => __lobby.cmd('invite', ['SmallJamGuest']));
        await guest.locator('[data-game-offer]').getByRole('button', { name: 'Join room', exact: true }).click();
        await host.getByLabel('Share a server address').fill('rehearsal.example.test:22124');
        await share.click();
        await expect(guest.getByLabel('Jamulus server address')).toHaveValue('rehearsal.example.test:22124');

        const chat = host.locator('[data-room-chat-toggle]');
        await chat.click();
        await expect(host.getByRole('textbox', { name: 'Message', exact: true })).toBeInViewport({ ratio: 1 });
        await chat.click();
        await expect(host.getByRole('button', { name: 'Copy server address', exact: true })).toBeInViewport({ ratio: 1 });
        expect(fixture.external).toEqual([]);
    } finally {
        await fixture.close();
    }
});

const jamulusDeviceProfiles = {
    ios: { userAgent: devices['iPhone 15'].userAgent, installer: 'ios' },
    ipad: { userAgent: devices['Desktop Safari'].userAgent, platform: 'MacIntel', touchPoints: 5, installer: 'ios' },
    android: { userAgent: devices['Pixel 5'].userAgent, installer: 'android' },
    mac: { userAgent: devices['Desktop Safari'].userAgent, platform: 'MacIntel', touchPoints: 0, installer: 'macos' },
    windows: { userAgent: devices['Desktop Edge'].userAgent, installer: 'windows' },
    other: { userAgent: 'CommunityMusicBrowser/1.0' }
};
const jamulusInstallUrls = {
    ios: 'https://apps.apple.com/us/app/jamulus/id6654925705',
    android: 'https://jamulus.app/wiki/Installation-for-Android',
    macos: 'https://jamulus.app/wiki/Installation-for-Macintosh',
    windows: 'https://jamulus.app/wiki/Installation-for-Windows',
    linux: 'https://jamulus.app/wiki/Installation-for-Linux'
};

test('when the publishing host disconnects, guests and co-hosts can see why the band server address disappeared', async ({ browser, baseURL }) => {
    const fixture = await browserRoom(browser, baseURL, false, { width: 1280, height: 800 }, { bandServer: true });
    try {
        const host = await fixture.join('MixerPublisher');
        const cohost = await fixture.join('MixerCoHost');
        const guest = await fixture.join('MixerGuest', false, async page => {
            await page.setViewportSize({ width: 390, height: 844 });
            await page.clock.install();
        });
        await host.locator('[data-start="jam"]').click();
        await expect(host.locator('[data-jam-native-alternative]')).toBeVisible();
        for (const [visitor, nick] of [[cohost, 'MixerCoHost'], [guest, 'MixerGuest']]) {
            await host.evaluate(nick => __lobby.cmd('invite', [nick]), nick);
            await visitor.getByRole('button', { name: 'Join room', exact: true }).click();
        }
        await host.evaluate(() => __lobby.cmd('op', ['MixerCoHost']));
        for (const page of [host, cohost]) {
            const setup = page.locator('[data-jam-native-alternative]');
            if (await setup.getAttribute('open') === null) await setup.locator(':scope > summary').click();
            await expect(page.getByRole('button', { name: 'Use band server' })).toBeVisible();
            await expect(page.locator('[data-jam-band-ended]')).toBeHidden();
        }
        await host.getByRole('button', { name: 'Use band server' }).click();
        const endpoint = 'band.example.test:22124';
        await expect(guest.locator('[data-jam-native-address]')).toHaveValue(endpoint);
        await expect(guest.getByRole('button', { name: 'Copy server address' })).toBeVisible();
        await host.context().close();

        await expect(guest.locator('[data-jam-band-ended]')).toContainText('Disconnect in Jamulus');
        await expect(guest.locator('[data-jam-band-ended]')).toContainText('Ask a room host to share it again');
        await expect(guest.locator('[data-jam-band-ended]')).toBeVisible();
        await expect(guest.locator('[data-jam-band-use]')).toBeHidden();
        await expect(cohost.locator('[data-jam-band-ended]')).toContainText('Choose Use band server');
        await expect(cohost.locator('[data-jam-band-ended]')).toBeVisible();
        for (const page of [guest, cohost]) {
            await expect(page.locator('[data-jam-native-address]')).toHaveValue('');
            await expect(page.locator('[data-jam-native-copy]')).toBeHidden();
            expect(await page.evaluate(address => ({
                captures: window.audioRequests, opens: window.browserOpens, clipboard: window.copiedInvite,
                stored: [localStorage, sessionStorage].some(store => Object.values(store).some(value => value.includes(address)))
            }), endpoint)).toEqual({ captures: 0, opens: [], clipboard: '', stored: false });
        }
        await guest.clock.fastForward(31_000);
        await expect(guest.locator('[data-jam-band-ended]')).toBeHidden();
        await expect(guest.locator('[data-jam-native-wait]')).toBeVisible();
        await cohost.getByRole('button', { name: 'Use band server' }).click();
        for (const page of [guest, cohost]) {
            await expect(page.locator('[data-jam-native-address]')).toHaveValue(endpoint);
            await expect(page.locator('[data-jam-band-ended]')).toBeHidden();
            await expect(page.locator('[data-jam-band-ended]')).toBeEmpty();
        }
    } finally { await fixture.close(); }
});

test('a changed Jamulus server prompts phone guests to reconnect even if the old copy finishes late', async ({ browser, baseURL }) => {
    const fixture = await browserRoom(browser, baseURL, false, { width: 1280, height: 800 }, { bandServer: true });
    try {
        const host = await fixture.join('SwitchHost');
        const guest = await fixture.join('SwitchGuest', false, page => page.setViewportSize({ width: 390, height: 844 }));
        await host.locator('[data-start="jam"]').click();
        await expect(host.locator('[data-jam-native-alternative]')).toBeVisible();
        await host.evaluate(() => __lobby.cmd('invite', ['SwitchGuest']));
        await guest.getByRole('button', { name: 'Join room', exact: true }).click();
        const setup = host.locator('[data-jam-native-alternative]');
        if (await setup.getAttribute('open') === null) await setup.locator(':scope > summary').click();
        await host.getByRole('button', { name: 'Use band server' }).click();
        const address = guest.locator('[data-jam-native-address]');
        const status = guest.locator('[data-jam-native-copy-status]');
        const copy = guest.getByRole('button', { name: 'Copy server address' });
        await expect(address).toHaveValue('band.example.test:22124');
        await expect(status).toBeEmpty();
        await guest.evaluate(() => {
            window.writes = [];
            navigator.clipboard.writeText = async value => {
                window.writes.push(value);
                if (window.writes.length === 1) await new Promise(resolve => { window.finishCopy = resolve; });
            };
        });
        await copy.click();
        const replacement = 'practice.example.test:22125';
        await host.getByRole('button', { name: 'Use another server' }).click();
        await host.locator('[data-jam-native-input]').fill(replacement);
        await host.getByRole('button', { name: 'Share Jamulus address' }).click();
        await expect(address).toHaveValue(replacement);
        await guest.evaluate(() => window.finishCopy());
        await expect(status).toHaveText('The music server changed. Copy the new address and reconnect in Jamulus.');
        await expect(status).toBeVisible();
        await expect(status).toHaveAttribute('role', 'status');
        expect(await guest.evaluate(() => [window.writes, window.audioRequests, window.browserOpens,
            document.documentElement.scrollWidth <= innerWidth])).toEqual([['band.example.test:22124'], 0, [], true]);
        await copy.click();
        await expect(status).toContainText('Copied.');
        expect(await guest.evaluate(() => window.writes)).toEqual(['band.example.test:22124', replacement]);
        await host.getByRole('button', { name: 'Remove address' }).click();
        await expect(address).toHaveValue('');
        await expect(status).toBeEmpty();
    } finally { await fixture.close(); }
});

test('a bare WebJam invitation offers the Mac app or a device-appropriate copy path', async ({ browser, baseURL }) => {
    const fixture = await browserRoom(browser, baseURL, true, { width: 1280, height: 800 });
    const invite = 'webjam://join?v=3&r=direct-stun&i=desktop-fixture-only';
    const join = (nick, profile) => fixture.join(nick, false, page => page.addInitScript(device => {
        Object.defineProperty(navigator, 'userAgent', { configurable: true, value: device.userAgent });
        Object.defineProperty(navigator, 'platform', { configurable: true, value: device.platform || '' });
        Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: device.touchPoints || 0 });
    }, profile));
    try {
        const host = await join('MacHost', jamulusDeviceProfiles.mac);
        const phone = await join('PhonePlayer', jamulusDeviceProfiles.ios);
        const pc = await join('WindowsPlayer', jamulusDeviceProfiles.windows);
        await phone.setViewportSize({ width: 390, height: 844 });
        await host.locator('[data-start="jam"]').click();
        await expect(host.locator('[data-jam-form]')).toBeVisible();
        for (const [page, nick] of [[phone, 'PhonePlayer'], [pc, 'WindowsPlayer']]) {
            await host.evaluate(name => __lobby.cmd('invite', [name]), nick);
            await page.locator('[data-game-offer]').getByRole('button', { name: 'Join room', exact: true }).click();
        }
        await paste(host, invite);
        await expect(host.locator('[data-jam-desktop]')).toHaveAttribute('href', invite);
        for (const page of [phone, pc]) {
            await expect(page.locator('[data-jam-desktop]')).toBeHidden();
            await expect(page.locator('[data-jam-desktop]')).not.toHaveAttribute('href');
            await page.getByRole('button', { name: 'Copy full invitation', exact: true }).click();
            expect(await page.evaluate(() => window.copiedInvite)).toBe(invite);
        }
        await expect(phone.locator('[data-jam-desktop-help]')).toContainText('ask your host for a browser invite or a Jamulus server address');
        await expect(pc.locator('[data-jam-desktop-help]')).toContainText('Join screen in the WebJam desktop app');
        await paste(host, WEB_INVITE);
        await expect(phone.getByRole('button', { name: 'Join in browser' })).toBeEnabled();
        await expect(phone.locator('[data-jam-desktop]')).toBeHidden();
        expect(fixture.external).toEqual([]);
    } finally { await fixture.close(); }
});

for (const [openDemo, bandServer] of [[false, false], [true, false], [false, true], [true, true]]) test(`Jam host shares a native server with a phone guest in the ${openDemo ? 'public-style' : 'protected'} room (${bandServer ? 'band server available' : 'custom address only'})`, async ({ browser, baseURL }) => {
    const relay = hangoutRelayWsBase(baseURL, (bandServer ? 'jamulus-band-' : 'jamulus-') + randomUUID());
    const contexts = [];
    async function enter(nick, viewport, via, device) {
        const context = await browser.newContext({ viewport, userAgent: device.userAgent });
        contexts.push(context);
        await context.addInitScript(({ platform, touchPoints }) => {
            if (platform) {
                Object.defineProperty(navigator, 'platform', { configurable: true, value: platform });
                Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: touchPoints });
            }
            window.musicMediaRequests = 0;
            if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => {
                window.musicMediaRequests++;
                throw new Error('Unexpected microphone or camera request');
            };
            Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
                writeText: async value => {
                    if (window.denyJamClipboard) throw new Error('Clipboard unavailable');
                    window.copiedJamAddress = value;
                }
            } });
        }, device);
        const page = await context.newPage();
        if (openDemo) {
            if (browser.browserType().name() === 'chromium') await context.grantPermissions(['local-network-access']);
            await page.route('**/beta/bootstrap.js', route => route.fulfill({
                contentType: 'text/javascript',
                body: "window.HangoutBootstrap = { preview: 'local-preview-key-0001', openDemo: true };"
            }));
            await page.route(url => url.pathname === '/r/45662413410ed051/lobby/', async route => {
                const response = await route.fetch();
                await route.fulfill({ response, body: (await response.text()).replace('<head>', '<head><script src="/beta/bootstrap.js"></script>') });
            });
            await page.routeWebSocket(url => url.pathname.endsWith('/lobby'), socket => {
                const server = socket.connectToServer();
                server.onMessage(raw => {
                    const frame = JSON.parse(String(raw));
                    if (frame.t === 'hello') {
                        frame.features = { ...frame.features, arcadeMedia: 1 };
                        socket.send(JSON.stringify(frame));
                    } else socket.send(raw);
                });
            });
        }
        await page.goto('/r/45662413410ed051/lobby/?preview=local-preview-key-0001&via=' + via + '&relay=' + encodeURIComponent(relay));
        await page.locator('[data-nick]').fill(nick);
        await page.locator('[data-enter]').click();
        await expect(page.locator('[data-app]')).toBeVisible();
        return page;
    }
    try {
        const hostDevice = openDemo ? jamulusDeviceProfiles.windows : jamulusDeviceProfiles.mac;
        const guestDevice = openDemo ? (bandServer ? jamulusDeviceProfiles.ios : jamulusDeviceProfiles.android)
            : (bandServer ? jamulusDeviceProfiles.ipad : jamulusDeviceProfiles.other);
        const host = await enter('NativeHost', { width: 1280, height: 800 }, openDemo ? 'rad-dad' : 'stalemate', hostDevice);
        const guest = await enter('NativeGuest', openDemo ? { width: 375, height: 667 } : { width: 390, height: 844 }, openDemo ? 'stalemate' : 'rad-dad', guestDevice);
        await host.locator('[data-start="jam"]').click();
        if (!openDemo) await host.getByText('Jamulus setup', { exact: true }).click();
        await expect(host.locator('[data-jam-native]')).toBeVisible();
        const customToggle = host.locator('[data-jam-custom-toggle]');
        if (bandServer) {
            await expect(customToggle).toHaveAccessibleName('Use another server');
            await expect(customToggle).toHaveAttribute('aria-expanded', 'false');
            await expect(host.locator('[data-jam-native-input]')).toBeHidden();
            expect((await customToggle.boundingBox()).height).toBeGreaterThanOrEqual(44);
        } else await expect(customToggle).toBeHidden();
        if (openDemo) {
            const initialViewport = host.viewportSize();
            if (bandServer) await customToggle.click();
            const invite = host.getByRole('button', { name: 'Invite NativeGuest', exact: true });
            const call = host.getByRole('form', { name: 'Join room audio', exact: true });
            const camera = call.getByRole('checkbox', { name: 'Camera', exact: true });
            const share = host.getByRole('button', { name: 'Share Jamulus address', exact: true });
            const controls = host.locator('[data-roombar] > button:is([data-room-chat-toggle], [data-roomtools], [data-report-room], [data-leave])');
            for (const viewport of [{ width: 320, height: 568 }, { width: 667, height: 375 }]) {
                await host.setViewportSize(viewport);
                await expect.poll(() => controls.evaluateAll(buttons => {
                    const bounds = buttons.map(button => button.getBoundingClientRect());
                    return {
                        width: window.innerWidth,
                        targets: bounds.filter(box => box.width >= 44 && box.height >= 44).length,
                        rows: new Set(bounds.map(box => Math.round(box.top))).size
                    };
                })).toEqual({ width: viewport.width, targets: 4, rows: 1 });
                await camera.check();
                await expect(call.getByRole('button', { name: 'Confirm age first' })).toBeDisabled();
                await share.evaluate(button => button.scrollIntoView({ block: 'center' }));
                await expect(share).toBeInViewport({ ratio: 1 });
                await invite.evaluate(button => button.scrollIntoView({ block: 'center' }));
                await expect(invite).toBeInViewport({ ratio: 1 });
                await expect(camera).toBeChecked();
                await camera.uncheck();
            }
            await host.setViewportSize(initialViewport);
            if (bandServer) {
                await expect(customToggle).toHaveAttribute('aria-expanded', 'true');
                await customToggle.click();
            }
        }
        await host.evaluate(() => __lobby.cmd('invite', ['NativeGuest']));
        await guest.locator('[data-game-offer]').getByRole('button', { name: 'Join room', exact: true }).click();
        await expect(guest.getByRole('heading', { name: openDemo ? 'Jam room' : 'Live music', exact: true })).toBeVisible();
        const music = guest.getByRole('region', { name: 'Join with Jamulus', exact: true });
        if (!openDemo) {
            await expect(guest.locator('[data-jam-wait]')).toContainText('use Jamulus on iPhone or desktop');
            await expect(music).toBeHidden();
            await guest.getByText('Jamulus setup', { exact: true }).click();
        }
        await expect(music).toBeVisible();
        await expect(music.getByRole('status').filter({ hasText: 'Waiting for the host to share a server address.' })).toBeVisible();
        await expect(music).toHaveAccessibleDescription('Music · separate app');
        if (openDemo) {
            await expect(guest.getByRole('form', { name: 'Join room audio', exact: true }))
                .toHaveAccessibleDescription('Optional · for talking');
        }
        await expect(music.locator('[data-jam-handoff]')).toBeHidden();
        if (guestDevice.installer === 'ios') {
            const store = music.getByRole('link', { name: 'Get Jamulus for iPhone and iPad on the App Store' });
            await expect(store).toHaveAttribute('href', jamulusInstallUrls.ios);
            await expect(store).toHaveAttribute('rel', /noreferrer/);
            await expect(store).toBeInViewport({ ratio: 1 });
            const waiting = await music.locator('[data-jam-native-wait]').boundingBox();
            const button = await store.boundingBox();
            expect(button.y + button.height).toBeLessThanOrEqual(waiting.y);
            expect(Math.min(button.width, button.height)).toBeGreaterThanOrEqual(44);
            await expect(music.locator('[data-jam-install-primary]')).toContainText('App Store');
            const confirm = music.getByRole('button', { name: 'I have Jamulus', exact: true });
            await expect(confirm).toBeInViewport({ ratio: 1 });
            expect((await confirm.boundingBox()).height).toBeGreaterThanOrEqual(44);
            await confirm.click();
            await expect(music).toHaveAccessibleDescription('✓ App installed');
            await expect(store).toBeHidden();
            const change = music.getByRole('button', { name: 'Change Jamulus installation status' });
            expect((await change.boundingBox()).height).toBeGreaterThanOrEqual(44);
            const saved = () => guest.evaluate(() => localStorage.getItem('hangout-jamulus-ios-confirmed'));
            expect(await saved()).toBe('1');
            const setup = music.locator('[data-jam-native-install] summary');
            await expect(setup).toHaveText('Open or reinstall Jamulus');
            await setup.click();
            await expect(store).toBeVisible();
            await expect(store).toHaveAttribute('href', jamulusInstallUrls.ios);
            await setup.click();
            await change.click();
            await expect(music).toHaveAccessibleDescription('Music · separate app');
            await expect(store).toBeVisible();
            await expect(confirm).toBeVisible();
            expect(await saved()).toBe('0');
            expect(await guest.evaluate(() => window.musicMediaRequests)).toBe(0);
        }
        const bandChoice = host.getByRole('button', { name: 'Use band server', exact: true });
        const fallback = 'No band server available here.';
        const guidance = host.locator('#jam-native-share-help');
        await expect(guest.getByText(fallback, { exact: false })).toBeHidden();
        if (bandServer) await expect(guidance).not.toContainText(fallback);
        else {
            await expect(guidance).toBeVisible();
            await expect(guidance).toContainText(fallback);
            await expect(host.getByLabel('Share a server address')).toHaveAccessibleDescription(/Use room talk or share your own address/);
        }
        await expect(guest.getByRole('button', { name: 'Use band server', exact: true })).toBeHidden();
        await expect(guest.getByLabel('Jamulus server address')).toBeHidden();
        if (bandServer) {
            await expect(bandChoice).toHaveAccessibleDescription(/People in other Jam rooms/);
            await expect(bandChoice).toHaveAccessibleDescription(/private room/);
            await expect(host.locator('[data-jam-native-input]')).toBeHidden();
            await expect(guest.locator('[data-jam-custom-toggle]')).toBeHidden();
            await bandChoice.focus();
            await bandChoice.press('Enter');
            await expect(guest.getByLabel('Jamulus server address')).toHaveValue('band.example.test:22124');
            const audience = music.locator('[data-jam-band-audience]');
            await expect(audience).toContainText('Band server selected.');
            await expect(audience).toContainText('People in other Jam rooms');
            await expect(audience).toBeVisible();
            await expect(bandChoice).toBeHidden();
            if (openDemo) {
                const toolbar = host.getByRole('group', { name: 'Room controls', exact: true });
                await expect(toolbar.getByRole('button', { name: 'Invite people', exact: true })).toBeVisible();
                for (const button of await toolbar.locator('button:visible').all()) {
                    const { width, height } = await button.boundingBox();
                    expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
                }
                await expect(host.locator('#jam-connect-steps')).toBeInViewport({ ratio: 1 });
                await expect(host.locator('[data-say] input')).toBeInViewport({ ratio: 1 });
                const otherTab = await guest.context().newPage();
                await otherTab.bringToFront();
                await otherTab.close();
                await guest.bringToFront();
                await expect(guest.getByLabel('Jamulus server address')).toHaveValue('band.example.test:22124');
                const initialViewport = guest.viewportSize();
                const copyBand = music.getByRole('button', { name: 'Copy server address', exact: true });
                await expect(music.locator('#jam-connect-steps')).toContainText('Server Address');
                await expect(music.locator('#jam-connect-steps')).toContainText('recent servers');
                for (const viewport of [initialViewport, { width: 320, height: 568 }, { width: 667, height: 375 }]) {
                    await guest.setViewportSize(viewport);
                    await guest.locator('[data-jam]').evaluate(panel => { panel.scrollTop = 0; });
                    await expect(audience).toBeInViewport({ ratio: 1 });
                    await expect(copyBand).toBeInViewport({ ratio: 1 });
                    expect((await copyBand.boundingBox()).height).toBeGreaterThanOrEqual(44);
                    expect(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
                }
                await guest.setViewportSize(initialViewport);
            }
            await host.getByRole('button', { name: 'Remove address' }).click();
            await expect(guest.getByLabel('Jamulus server address')).toBeHidden();
            await expect(audience).toBeHidden();
            await expect(bandChoice).toBeVisible();
        } else await expect(bandChoice).toBeHidden();
        for (const [page, device] of [[host, hostDevice], [guest, guestDevice]]) {
            const primaryLink = page.locator('[data-jam-install-primary] a');
            if (device.installer) {
                await expect(primaryLink).toBeVisible();
                await expect(primaryLink).toHaveAttribute('href', jamulusInstallUrls[device.installer]);
                expect((await primaryLink.boundingBox()).height).toBeGreaterThanOrEqual(44);
            } else await expect(primaryLink).toHaveCount(0);
            const install = page.locator('[data-jam-native-install] summary');
            await expect(install).toHaveText(device.installer ? 'Install on another device' : 'Need the app? Install Jamulus');
            await install.focus();
            await install.press('Enter');
            for (const [platform, url] of Object.entries(jamulusInstallUrls)) {
                const link = page.locator(`[data-jam-platform-install="${platform}"]`);
                await expect(link).toBeVisible();
                await expect(link).toHaveAttribute('href', url);
                await expect(link).toHaveAttribute('rel', /noreferrer/);
            }
            await install.press('Enter');
            await expect(install).toBeFocused();
        }
        await expect(guest.getByLabel('Share a server address')).toBeHidden();
        const hostAddress = host.getByLabel('Share a server address');
        if (openDemo) {
            const share = bandServer ? bandChoice : host.getByRole('button', { name: 'Share Jamulus address', exact: true });
            for (const viewport of [{ width: 375, height: 667 }, { width: 320, height: 568 }, { width: 667, height: 375 }]) {
                await host.setViewportSize(viewport);
                await host.locator('[data-jam]').evaluate(panel => { panel.scrollTop = 0; });
                await expect(host.getByText('Join room audio', { exact: true })).toBeInViewport({ ratio: 1 });
                await expect(share).toBeInViewport({ ratio: 1 });
                expect((await share.boundingBox()).height).toBeGreaterThanOrEqual(44);
            }
        }
        if (bandServer) {
            await customToggle.press('Enter');
            await expect(hostAddress).toBeVisible();
        }
        if (openDemo) {
            await host.getByText('Sound and connection help', { exact: true }).press('Enter');
            await host.getByRole('link', { name: /Jamulus server options/ }).focus();
            for (let step = 0; step < 30; step++) {
                if (await hostAddress.evaluate(input => input.matches(':focus'))) break;
                await host.keyboard.press('Tab');
            }
            await expect(hostAddress).toBeFocused();
            await expect(hostAddress).toBeInViewport({ ratio: 1 });
        }
        await hostAddress.fill('rehearsal.example.test:65536');
        await host.getByRole('button', { name: 'Share Jamulus address' }).click();
        await expect(host.locator('[data-jam-native-status]')).toHaveText('Enter a server name or address, optionally followed by a port.');
        await expect(guest.getByLabel('Jamulus server address')).toBeHidden();
        await hostAddress.fill('rehearsal.example.test:22124');
        await host.getByRole('button', { name: 'Share Jamulus address' }).click();
        await expect(host.locator('[data-jam-native-status]')).toHaveText('Server address shared.');
        const address = guest.getByLabel('Jamulus server address');
        await expect(address).toHaveValue('rehearsal.example.test:22124');
        const copy = music.getByRole('button', { name: 'Copy server address', exact: true });
        if (openDemo) {
            const initialViewport = guest.viewportSize();
            for (const viewport of [initialViewport, { width: 320, height: 568 }, { width: 667, height: 375 }]) {
                await guest.setViewportSize(viewport);
                await guest.locator('[data-jam]').evaluate(panel => { panel.scrollTop = 0; });
                await expect(guest.getByText('Join room audio', { exact: true })).toBeInViewport({ ratio: 1 });
                await expect(copy).toBeInViewport({ ratio: 1 });
            }
            // Landscape camera consent must leave Copy above the phone navigation.
            const call = guest.getByRole('form', { name: 'Join room audio', exact: true });
            const camera = call.getByRole('checkbox', { name: 'Camera', exact: true });
            await camera.check();
            await guest.locator('[data-jam]').evaluate(panel => {
                panel.closest('#chat-pane').scrollTop = 0;
                panel.scrollTop = 0;
            });
            const confirmAge = call.getByRole('button', { name: 'Confirm age first' });
            await expect(confirmAge).toBeDisabled();
            await expect(confirmAge).toBeInViewport({ ratio: 1 });
            await expect(copy).toBeInViewport({ ratio: 1 });
            await camera.uncheck();
            await guest.setViewportSize(initialViewport);
            await copy.click();
            await expect(music.getByText('Copied. Open Jamulus and paste the address in Connect.', { exact: true }))
                .toBeInViewport({ ratio: 1 });
            await guest.getByRole('button', { name: 'Show room chat', exact: true }).click();
            await expect(guest.locator('[data-say]')).toBeVisible();
            await guest.getByRole('button', { name: 'Back to Jam', exact: true }).click();
            await expect(music).toBeVisible();
        }
        await expect(music.getByText('In Jamulus, open Connect, paste the address in Server Address, then choose Connect.', { exact: true })).toBeVisible();
        await music.getByText('Sound and connection help', { exact: true }).click();
        await expect(music.getByText('check the address and port with your host', { exact: false })).toBeVisible();
        await music.getByText('Sound and connection help', { exact: true }).click();
        if (openDemo) {
            await expect(guest.locator('[data-jam-audio-current]')).toContainText('Room talk is available.');
            await host.getByRole('button', { name: 'Pause room talk for music' }).click();
            await expect(guest.locator('[data-jam-audio-current]')).toContainText('Room talk paused. Use Jamulus for music.');
            await host.getByRole('button', { name: 'Resume room talk' }).click();
            await expect(guest.locator('[data-jam-audio-current]')).toContainText('Room talk is available.');
        }
        await copy.click();
        await expect(guest.locator('[data-jam-native-copy-status]')).toHaveText('Copied. Open Jamulus and paste the address in Connect.');
        await expect(copy).toHaveAccessibleDescription(/Server Address/);
        await expect(music.locator('[data-jam-handoff]')).toBeVisible();
        expect(await guest.evaluate(() => window.copiedJamAddress)).toBe('rehearsal.example.test:22124');
        await guest.evaluate(() => { window.denyJamClipboard = true; });
        await copy.click();
        await expect(address).toBeFocused();
        expect(await address.evaluate(input => input.selectionEnd - input.selectionStart)).toBe('rehearsal.example.test:22124'.length);
        await expect(guest.locator('[data-jam-native-copy-status]')).toHaveText('Copy the selected server address, then paste it in Jamulus.');
        const remove = host.getByRole('button', { name: 'Remove address' });
        if (openDemo) {
            await host.getByRole('button', { name: 'Share Jamulus address' }).focus();
            await host.keyboard.press('Tab');
            await expect(remove).toBeFocused();
        } else {
            await remove.focus();
        }
        await remove.press('Enter');
        await expect(address).toBeHidden();
        await expect(address).toHaveValue('');
        await expect(guest.locator('[data-jam-native-copy-status]')).toBeEmpty();
        await expect(music.getByRole('heading', { name: 'Join with Jamulus' })).toBeFocused();
        await expect(hostAddress).toBeFocused();
        if (openDemo) await expect(hostAddress).toBeInViewport({ ratio: 1 });
        if (openDemo && bandServer) {
            // When reading the address on a phone to join from a PC, the public
            // port must be visible even if it differs from Jamulus's default.
            const relayAddress = 'summer-night-band-rehearsal.na.example.test:52783';
            await hostAddress.fill(relayAddress);
            await host.getByRole('button', { name: 'Share Jamulus address' }).click();
            await expect(address).toHaveValue(relayAddress);
            for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
                await guest.setViewportSize(viewport);
                await guest.locator('[data-jam]').evaluate(panel => { panel.scrollTop = 0; });
                await expect(address).toBeInViewport({ ratio: 1 });
                await expect.poll(() => address.evaluate(field =>
                    field.scrollWidth <= field.clientWidth && field.scrollHeight <= field.clientHeight + 1
                )).toBe(true);
                await expect(copy).toBeInViewport({ ratio: 1 });
            }
            await guest.evaluate(() => { window.denyJamClipboard = false; });
            await copy.click();
            expect(await guest.evaluate(() => window.copiedJamAddress)).toBe(relayAddress);
        }
        for (const page of [host, guest]) {
            expect(await page.evaluate(() => window.musicMediaRequests)).toBe(0);
            expect(page.context().pages()).toHaveLength(1);
        }
    } finally {
        await Promise.all(contexts.map(context => context.close()));
    }
});

test('a phone guest sees Jamulus first when both music options are ready', async ({ browser, baseURL }) => {
    const wide = { width: 1280, height: 800 };
    const f = await browserRoom(browser, baseURL, true, wide);
    try {
        const host = await f.join('DualMusicHost');
        const guest = await f.join('DualMusicGuest');
        await guest.setViewportSize({ width: 390, height: 844 });
        await host.locator('[data-start="jam"]').click();
        await expect(host.locator('[data-jam]')).toBeVisible();
        await paste(host, WEB_INVITE);
        await expect(host.locator('[data-jam-web]')).toBeEnabled();
        await host.getByText('Jamulus setup', { exact: true }).click();
        await host.getByLabel('Share a server address').fill('rehearsal.example.test:22124');
        await host.getByRole('button', { name: 'Share Jamulus address', exact: true }).click();
        await expect(host.getByLabel('Jamulus server address')).toHaveValue('rehearsal.example.test:22124');
        await host.evaluate(() => __lobby.cmd('invite', ['DualMusicGuest']));
        await guest.locator('[data-game-offer]').getByRole('button', { name: 'Join room', exact: true }).click();

        const setup = guest.locator('[data-jam-native-alternative]');
        const copy = guest.getByRole('button', { name: 'Copy server address', exact: true });
        await expect(setup).toHaveAttribute('data-address-first', '');
        await expect(copy).toBeInViewport();
        await copy.click();
        expect(await guest.evaluate(() => window.copiedInvite)).toBe('rehearsal.example.test:22124');
        await expect(guest.locator('[data-jam-web]')).toBeEnabled();
        await copy.focus();
        await guest.setViewportSize(wide);
        await expect(setup).not.toHaveAttribute('data-address-first');
        await expect(copy).toBeFocused();
        await guest.setViewportSize({ width: 390, height: 844 });
        await expect(copy).toBeInViewport();
        await expect(copy).toBeFocused();

        await guest.getByText('Jamulus music', { exact: true }).click();
        await expect(copy).toBeHidden();
        await expect(guest.locator('[data-jam-web]')).toBeVisible();
        await guest.setViewportSize(wide);
        await expect(setup).not.toHaveAttribute('data-address-first');
        await guest.setViewportSize({ width: 390, height: 844 });
        await expect(setup).toHaveAttribute('data-address-first', '');
        await expect(copy).toBeHidden();
        expect(await guest.evaluate(() => window.audioRequests)).toBe(0);
        expect(await guest.evaluate(() => window.browserOpens)).toEqual([]);
        expect(f.external).toEqual([]);
    } finally { await f.close(); }
});

const withRoomAudio = page => page.routeWebSocket(url => url.pathname.endsWith('/lobby'), socket => {
    const relay = socket.connectToServer();
    relay.onMessage(raw => {
        const frame = JSON.parse(String(raw));
        socket.send(frame.t === 'hello'
            ? JSON.stringify({ ...frame, features: { ...frame.features, arcadeMedia: 1 } })
            : raw);
    });
});

for (const missing of ['peer', 'capture']) test(`Jam keeps native music and chat available without ${missing} support`, async ({ browser, baseURL }) => {
    const f = await browserRoom(browser, baseURL, true, { width: 1280, height: 800 });
    try {
        const host = await f.join('MusicHost', false, async page => {
            await page.addInitScript(api => {
                if (api === 'peer') Object.defineProperty(window, 'RTCPeerConnection', { value: undefined });
                else Object.defineProperty(navigator, 'mediaDevices', { value: undefined });
            }, missing);
            await withRoomAudio(page);
        });
        await host.locator('[data-start="jam"]').click();
        await expect(host.locator('[data-jam-audio-current]')).toContainText('Room calls aren’t supported');
        await expect(host.locator('[data-jam-audio-announcement]')).toContainText('Room calls aren’t supported');
        await expect(host.locator('[data-cam]')).toBeHidden();
        await expect(host.locator('[data-call-toggle]')).toBeHidden();
        await expect(host.locator('[data-room-media-join]')).toBeHidden();
        await host.getByText('Jamulus setup', { exact: true }).click();
        const share = host.getByRole('button', { name: 'Share Jamulus address' });
        for (const width of [1280, 390, 320]) {
            await host.setViewportSize({ width, height: 844 });
            await expect(share).toBeVisible();
            const report = host.locator('[data-report-room]');
            await expect(report).toBeVisible();
            for (const action of [share, report]) {
                const box = await action.boundingBox();
                expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
            }
            expect(await host.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        }
        await host.locator('[data-room-chat-toggle]').click();
        await expect(host.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();
        expect(await host.evaluate(() => window.audioRequests)).toBe(0);
    } finally { await f.close(); }
});

test('an expired browser invitation offers recovery while protected Jam music stays selected', async ({ browser, baseURL }) => {
    const f = await browserRoom(browser, baseURL, true, { width: 1280, height: 800 });
    try {
        const host = await f.join('ExpiryHost', false, withRoomAudio);
        const guest = await f.join('ExpiryGuest', false, withRoomAudio);
        await host.locator('[data-start="jam"]').click();
        await expect(host.locator('[data-jam]')).toBeVisible();
        await host.evaluate(() => __lobby.cmd('invite', ['ExpiryGuest']));
        await guest.locator('[data-game-offer]').getByRole('button', { name: 'Join room', exact: true }).click();
        await expect(guest.locator('[data-jam]')).toBeVisible();
        const capability = Buffer.alloc(32, 33).toString('base64url');
        const deadline = Math.floor(Date.now() / 1000) + 8;
        const invite = 'https://webjam.example/join/#k=' + capability + '&s=' + '56'.repeat(32) + '&g=1&e=' + deadline;
        await paste(host, invite);
        const join = guest.locator('[data-jam-web]');
        await expect(join).toBeVisible();
        await host.getByRole('button', { name: 'Switch to WebJam music', exact: true }).click();
        const status = guest.locator('[data-jam-audio-current]');
        await expect(status).toHaveText('WebJam music is active. Join WebJam to play.');
        await expect(join).toBeHidden({ timeout: 12000 });
        await expect(status).toHaveText('Room talk paused. Waiting for a fresh music invitation.');
        await expect(guest.locator('[data-jam-wait]')).toBeHidden();
        await host.getByRole('button', { name: 'Switch to room talk', exact: true }).click();
        await expect(status).toHaveText('Room talk is available.');
        expect(await guest.evaluate(() => window.audioRequests)).toBe(0);
        expect(await guest.evaluate(() => window.browserOpens)).toEqual([]);
        expect(f.external).toEqual([]);
    } finally { await f.close(); }
});

test('a guest entering Jam cannot move the WebJam Share button during a press', async ({ browser, baseURL }) => {
    const fixture = await browserRoom(browser, baseURL, true, { width: 1280, height: 800 });
    try {
        const host = await fixture.join('SharingHost');
        const guest = await fixture.join('JoiningGuest');
        await host.locator('[data-start="jam"]').click();
        const prompt = host.locator('[data-new-room-invite]');
        await expect(prompt).toBeVisible();
        await prompt.getByRole('button', { name: 'Invite JoiningGuest', exact: true }).click();
        const offer = guest.locator('[data-game-offer]').getByRole('button', { name: 'Join room', exact: true });
        await expect(offer).toBeVisible();
        await host.getByRole('textbox', { name: 'WebJam invitation', exact: true }).fill(WEB_INVITE);
        const share = host.locator('[data-jam-form] button[type="submit"]');
        await share.scrollIntoViewIfNeeded();
        const box = await share.boundingBox();
        await host.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await host.mouse.down();
        try {
            await offer.click();
            await expect(guest.locator('[data-jam]')).toBeVisible();
            await expect(prompt).toBeHidden();
        } finally {
            await host.mouse.up();
        }
        await expect(guest.locator('[data-jam-web]')).toBeVisible();
        expect(fixture.external).toEqual([]);
    } finally {
        await fixture.close();
    }
});

test('an older Jamulus copy completion cannot replace the newest manual-copy fallback', async ({ browser, baseURL }) => {
    const f = await browserRoom(browser, baseURL, true, { width: 1280, height: 800 });
    try {
        const host = await f.join('NativeCopyHost'), guest = await f.join('NativeCopyGuest');
        await host.locator('[data-start="jam"]').click();
        await expect(host.locator('[data-jam-native-alternative]')).toBeVisible();
        await host.evaluate(() => __lobby.cmd('invite', ['NativeCopyGuest']));
        await guest.getByRole('button', { name: 'Join room', exact: true }).click();
        for (const page of [host, guest]) await page.locator('[data-jam-native-alternative] > summary').click();
        const address = 'studio.example.test:22124';
        await host.locator('[data-jam-native-input]').fill(address);
        await host.locator('[data-jam-native-form] button[type="submit"]').click();
        const copy = guest.locator('[data-jam-native-copy]');
        const status = guest.locator('[data-jam-native-copy-status]');
        await expect(copy).toBeVisible();
        await guest.evaluate(() => {
            let writes = 0;
            navigator.clipboard.writeText = () => {
                if (++writes === 1) return new Promise(resolve => { window.finishEarlierJamCopy = resolve; });
                return Promise.reject(new Error('Clipboard unavailable for the newer click'));
            };
        });
        await copy.click();
        await copy.click();
        await expect(status).toContainText('Copy the selected server address');
        await expect(guest.locator('[data-jam-native-address]')).toBeFocused();
        await guest.evaluate(async () => {
            window.finishEarlierJamCopy();
            await Promise.resolve();
        });
        await expect(status).toContainText('Copy the selected server address');
        const guestAddress = guest.locator('[data-jam-native-address]');
        await expect(guestAddress).toBeFocused();

        // Removing and re-sharing the same text is still a new address state.
        await guest.evaluate(() => {
            navigator.clipboard.writeText = () => new Promise(resolve => { window.finishRemovedJamCopy = resolve; });
        });
        await copy.click();
        await host.locator('[data-jam-native-remove]').click();
        await expect(guestAddress).toHaveValue('');
        await host.locator('[data-jam-native-input]').fill(address);
        await host.locator('[data-jam-native-form] button[type="submit"]').click();
        await expect(guestAddress).toHaveValue(address);
        await guest.evaluate(async () => {
            window.finishRemovedJamCopy();
            await Promise.resolve();
        });
        await expect(status).toBeEmpty();

        const jamTab = await guest.locator('[data-tabs] [aria-selected="true"]').getAttribute('data-channel-key');
        await guest.evaluate(() => {
            navigator.clipboard.writeText = () => new Promise((resolve, reject) => {
                window.rejectStaleJamCopy = () => reject(new Error('Clipboard access interrupted'));
            });
        });
        await copy.click();
        await guest.getByRole('tab', { name: '#lobby', exact: true }).click();
        await expect(guestAddress).toHaveValue('');
        await guest.locator('[data-tabs] [data-channel-key="' + jamTab + '"]').click();
        await expect(copy).toBeVisible();
        await expect(guestAddress).toHaveValue(address);
        await guest.evaluate(async () => {
            window.rejectStaleJamCopy();
            await Promise.resolve();
        });
        await expect(status).toBeEmpty();
        await expect(guestAddress).not.toBeFocused();

        await copy.click();
        await guest.evaluate(() => __lobby.ws.close(1000, 'Local reconnect fixture'));
        await expect(guest.locator('[data-connection]')).toHaveText('Offline');
        await expect(guestAddress).toHaveValue('');
        await guest.locator('[data-reconnect]').click();
        await expect(guest.locator('[data-connection]')).toHaveText('Connected');
        await guest.evaluate(async () => {
            window.rejectStaleJamCopy();
            await Promise.resolve();
        });
        await expect(status).toBeEmpty();
        await expect(guestAddress).not.toBeFocused();
    } finally { await f.close(); }
});

test('delayed Jamulus clipboard results preserve focus in the guest’s draft', async ({ browser, baseURL }) => {
    const f = await browserRoom(browser, baseURL, true, { width: 1280, height: 800 });
    try {
        const host = await f.join('ClipboardDraftHost'), guest = await f.join('ClipboardDraftGuest');
        await host.locator('[data-start="jam"]').click();
        await expect(host.locator('[data-jam-native-alternative]')).toBeVisible();
        await host.evaluate(() => __lobby.cmd('invite', ['ClipboardDraftGuest']));
        await guest.getByRole('button', { name: 'Join room', exact: true }).click();
        for (const page of [host, guest]) await page.locator('[data-jam-native-alternative] > summary').click();
        const address = 'studio.example.test:22124';
        await host.locator('[data-jam-native-input]').fill(address);
        await host.locator('[data-jam-native-form] button[type="submit"]').click();
        const copy = guest.getByRole('button', { name: 'Copy server address' });
        const status = guest.locator('[data-jam-native-copy-status]');
        const message = guest.getByRole('textbox', { name: 'Message', exact: true });
        await expect(copy).toBeVisible();
        if (!await message.isVisible()) await guest.locator('[data-room-chat-toggle]').click();
        await guest.evaluate(() => {
            navigator.clipboard.writeText = () => new Promise((resolve, reject) => {
                window.finishJamDraftCopy = succeeds => {
                    if (succeeds) resolve();
                    else reject(new Error('Clipboard unavailable'));
                };
            });
        });
        await copy.click();
        await message.fill('Can we try the chorus again?');
        await guest.evaluate(() => window.finishJamDraftCopy(false));
        await expect(message).toBeFocused();
        await expect(status).toHaveText('Select and copy the server address, then paste it in Jamulus.');
        await guest.keyboard.type(' From the top.');
        await expect(message).toHaveValue('Can we try the chorus again? From the top.');

        await copy.click();
        await message.focus();
        await guest.evaluate(() => window.finishJamDraftCopy(true));
        await expect(status).toHaveText('Copied. Open Jamulus and paste the address in Connect.');
        await expect(message).toBeFocused();
        await expect(message).toBeInViewport({ ratio: 1 });
        await expect(message).toHaveValue('Can we try the chorus again? From the top.');
    } finally { await f.close(); }
});

test('a co-host removing a Jamulus address clears the old share confirmation and preserves the current draft', async ({ browser, baseURL }) => {
    const f = await browserRoom(browser, baseURL, true, { width: 1280, height: 800 });
    try {
        const host = await f.join('NativePrimary'), cohost = await f.join('NativeCohost');
        await host.locator('[data-start="jam"]').click();
        await expect(host.locator('[data-jam-native-alternative]')).toBeVisible();
        await host.evaluate(() => __lobby.cmd('invite', ['NativeCohost']));
        await cohost.getByRole('button', { name: 'Join room', exact: true }).click();
        for (const page of [host, cohost]) await page.locator('[data-jam-native-alternative] > summary').click();
        await host.evaluate(() => __lobby.cmd('op', ['NativeCohost']));
        const hostDraft = host.locator('[data-jam-native-input]');
        const hostStatus = host.locator('[data-jam-native-status]');
        await hostDraft.fill('studio.example.test:22124');
        await host.locator('[data-jam-native-form] button[type="submit"]').click();
        await expect(hostStatus).toHaveText('Server address shared.');
        await expect(cohost.locator('[data-jam-native-remove]')).toBeVisible();
        const draft = 'studio-next.example.test:22125';
        await hostDraft.fill(draft);
        await cohost.locator('[data-jam-native-remove]').click();
        await expect(host.locator('[data-jam-native-address]')).toHaveValue('');
        await expect(host.locator('[data-jam-native-address]')).toBeHidden();
        await expect(hostDraft).toHaveValue(draft);
        await expect(hostStatus).toBeEmpty();
    } finally { await f.close(); }
});

test('a delayed protected WebJam copy cannot report success over a newer manual-copy fallback', async ({ browser, baseURL }) => {
    const f = await browserRoom(browser, baseURL, true, { width: 1280, height: 800 });
    try {
        const host = await f.join('WebCopyHost'), guest = await f.join('WebCopyGuest');
        await host.locator('[data-start="jam"]').click();
        await expect(host.locator('[data-jam-form]')).toBeVisible();
        await host.evaluate(() => __lobby.cmd('invite', ['WebCopyGuest']));
        await guest.getByRole('button', { name: 'Join room', exact: true }).click();
        await paste(host, INVITE);
        const copy = guest.locator('[data-jam-copy]');
        const fallback = guest.locator('[data-jam-copy-value]');
        await expect(copy).toBeVisible();
        await guest.evaluate(() => {
            let writes = 0;
            navigator.clipboard.writeText = () => {
                if (++writes === 1) return new Promise(resolve => { window.finishEarlierJamCopy = resolve; });
                return Promise.reject(new Error('Clipboard unavailable for the newer click'));
            };
        });
        await copy.click();
        await copy.click();
        await expect(fallback).toBeFocused();
        await expect(fallback).toHaveValue(INVITE);
        await guest.evaluate(async () => {
            window.finishEarlierJamCopy();
            await Promise.resolve();
        });
        await expect(guest.locator('[data-toast]')).not.toContainText('Invite copied.');
        await expect(fallback).toBeFocused();
    } finally { await f.close(); }
});

test('a protected WebJam edit survives a co-host share and clears when editing authority ends', async ({ browser, baseURL }) => {
    const f = await browserRoom(browser, baseURL, true, { width: 1280, height: 800 });
    try {
        const host = await f.join('WebDraftHost'), editor = await f.join('WebDraftEditor');
        await host.locator('[data-start="jam"]').click();
        await expect(host.locator('[data-jam-form]')).toBeVisible();
        await host.evaluate(() => __lobby.cmd('invite', ['WebDraftEditor']));
        await editor.getByRole('button', { name: 'Join room', exact: true }).click();
        await host.evaluate(() => __lobby.cmd('op', ['WebDraftEditor']));
        const draft = editor.locator('[data-jam-link]');
        const text = 'https://webjam.example/join/#unsubmitted_draft';
        await expect(draft).toBeVisible();
        await draft.fill(text);
        await draft.evaluate(input => input.setSelectionRange(8, 18));
        await paste(host, WEB_INVITE);
        await expect(editor.locator('[data-jam-web]')).toBeVisible();
        await expect(draft).toHaveValue(text);
        await expect(draft).toBeFocused();
        expect(await draft.evaluate(input => [input.selectionStart, input.selectionEnd])).toEqual([8, 18]);
        await expect.poll(() => editor.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }))).not.toContain(text);

        await host.evaluate(() => __lobby.cmd('deop', ['WebDraftEditor']));
        await expect(draft).toBeHidden();
        await expect(draft).toHaveValue('');
    } finally { await f.close(); }
});

test('a co-host update keeps WebJam Share pending until its own result arrives', async ({ browser, baseURL }) => {
    const f = await browserRoom(browser, baseURL, true, { width: 1280, height: 800 });
    const submitted = [], results = [];
    try {
        const host = await f.join('PendingJamHost');
        const editor = await f.join('PendingJamEditor', false, page => page.routeWebSocket(url => url.pathname.endsWith('/lobby'), socket => {
            const server = socket.connectToServer();
            socket.onMessage(raw => {
                if (JSON.parse(String(raw)).jamRequestId) submitted.push(() => server.send(raw));
                else server.send(raw);
            });
            server.onMessage(raw => {
                if (JSON.parse(String(raw)).t === 'jam-share-result') results.push(() => socket.send(raw));
                else socket.send(raw);
            });
        }));
        await host.locator('[data-start="jam"]').click();
        await host.getByRole('button', { name: 'Invite PendingJamEditor', exact: true }).click();
        await editor.getByRole('button', { name: 'Join room', exact: true }).click();
        // The two connections can deliver messages in either order.
        await expect(editor.locator('[data-jam]')).toBeVisible();
        await host.evaluate(() => __lobby.cmd('op', ['PendingJamEditor']));

        const form = editor.locator('[data-jam-form]'), draft = editor.locator('[data-jam-link]');
        const share = form.getByRole('button', { name: 'Share', exact: true });
        const status = editor.locator('[data-jam-share-status]');
        const invalid = 'https://unapproved.example/join/#rejected_fixture';
        await expect(form).toBeVisible();
        await paste(editor, invalid);
        await expect.poll(() => submitted.length).toBe(1);

        const next = WEB_INVITE.replace('synthetic_browser_capability', 'editor_fixture');
        await draft.fill(next);
        await paste(host, WEB_INVITE);
        await expect(editor.locator('[data-jam-web]')).toBeVisible();
        await expect(share).toBeDisabled();
        await expect(status).toContainText('Waiting for confirmation');
        await form.evaluate(form => form.requestSubmit());
        expect(submitted).toHaveLength(1);

        submitted[0]();
        await expect.poll(() => results.length).toBe(1);
        results[0]();
        await expect(status).toHaveText('Share rejected. Edit the paste and try again.');
        await expect(draft).toHaveValue(next);
        await expect(draft).toBeFocused();
        await expect(share).toBeEnabled();

        await share.click();
        await expect.poll(() => submitted.length).toBe(2);
        submitted[1]();
        await expect.poll(() => results.length).toBe(2);
        await expect.poll(() => host.evaluate(() => __lobby.chans.get(__lobby.active).jam.web)).toBe(next);

        const replacement = WEB_INVITE.replace('synthetic_browser_capability', 'host_replacement');
        const newerDraft = WEB_INVITE.replace('synthetic_browser_capability', 'next_editor_draft');
        await draft.fill(newerDraft);
        await paste(host, replacement);
        await expect.poll(() => editor.evaluate(() => __lobby.chans.get(__lobby.active).jam.web)).toBe(replacement);
        await expect(share).toBeDisabled();
        await expect(status).toContainText('Waiting for confirmation');
        results[1]();
        await expect(status).toHaveText('Invitation shared.');
        await expect(draft).toHaveValue(newerDraft);
        await expect(share).toBeEnabled();
        expect(f.external).toEqual([]);
    } finally { await f.close(); }
});

for (const { width, height, startsOpen } of [
    { width: 667, height: 375, startsOpen: true },
    { width: 390, height: 667, startsOpen: false },
]) {
    test(`typing a Jamulus server at ${width}×${height} clears the initial room invitation and keeps editor focus`, async ({ browser, baseURL }) => {
        const f = await browserRoom(browser, baseURL, true, { width, height });
        try {
            const host = await f.join('NativeSetupHost');
            await f.join('NativeSetupGuest');
            await host.locator('.phonetabs [data-show="rooms"]').click();
            await host.locator('[data-start="jam"]').click();
            const prompt = host.locator('[data-new-room-invite]');
            await expect(prompt.getByRole('button', { name: 'Invite NativeSetupGuest', exact: true })).toBeVisible();
            const setup = host.locator('[data-jam-native-alternative]');
            const draft = host.locator('[data-jam-native-input]');
            if (startsOpen) {
                await expect(draft).toBeVisible();
            } else {
                await expect(draft).toBeHidden();
                await setup.locator(':scope > summary').click();
                await expect(draft).toBeVisible();
            }
            await draft.fill('studio.example.test:22124');
            await expect(prompt).toBeHidden();
            await expect(draft).toBeFocused();
            await expect(host.locator('[data-jam-native-form] button[type="submit"]')).toBeVisible();
            await expect(host.locator('[data-jam-invite-room]')).toBeVisible();
        } finally { await f.close(); }
    });
}
