// #stalemate lobby: real browsers against the local stand-in relay (same engine as the Worker DO).
const { iceArgs } = require('../support/loopback-browser.cjs');
const { test, expect, devices } = require('@playwright/test');
const { randomUUID } = require('node:crypto');
const { hangoutRelayWsBase } = require('../../scripts/lib/e2e-test-server.cjs');

const SLUG = '45662413410ed051';
const KEY = 'local-preview-key-0001';
const ADMIN = 'local-dev-admin-key-0001';
test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium carries the lobby suite');

let relayWs;
test.beforeEach(async ({ baseURL }) => { relayWs = hangoutRelayWsBase(baseURL, `lobby-${randomUUID()}`); });

const lobbyUrl = () => `/r/${SLUG}/lobby/?preview=${KEY}&relay=${encodeURIComponent(relayWs)}`;
const adminUrl = (key = ADMIN) => `/r/${SLUG}/admin/?preview=${KEY}&relay=${encodeURIComponent(relayWs)}&devadmin=${key}`;

async function fan(browser, nick, viewport, userAgent) {
    const ctx = await browser.newContext({ viewport, userAgent });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(lobbyUrl());
    if (nick) await page.fill('[data-nick]', nick);
    await page.click('[data-enter]');
    await expect(page.locator('[data-app]')).toBeVisible();
    page.errors = errors;
    return page;
}
async function sayIn(page, text) { await page.fill('[data-text]', text); await page.press('[data-text]', 'Enter'); }
const buffer = (page) => page.locator('[data-buffer]');

test('no preview key: shut, noindex, no socket; preview key leaves the address bar', async ({ page }) => {
    const sockets = [];
    page.on('websocket', (ws) => sockets.push(ws.url()));
    await page.goto(`/r/${SLUG}/lobby/`);
    await expect(page.locator('[data-gate-copy]')).toContainText('Not open yet');
    await expect(page.locator('[data-enter]')).toBeHidden();
    expect(await page.locator('meta[name="robots"]').getAttribute('content')).toContain('noindex');
    expect(sockets).toEqual([]);
    await page.goto(lobbyUrl());
    expect(page.url()).not.toContain('preview=');
});

test('blank nick by default, dice fills a fun one, Hang Out welcomes the guest, rooms start with one tap, nick remembered', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(lobbyUrl());
    await expect(page.locator('[data-nick]')).toHaveValue('');
    await page.click('[data-enter]');
    await expect(page.locator('[data-gate-status]')).toContainText('Type a nick');
    await expect(page.locator('[data-reroll]')).toHaveText('🎲 Make me a name');
    await expect(page.locator('[data-nick]')).toHaveAttribute('placeholder', 'Type or roll a nickname');
    expect((await page.locator('[data-reroll]').boundingBox()).height).toBeGreaterThanOrEqual(44);
    await page.click('[data-reroll]');
    await expect(page.locator('[data-reroll]')).toHaveText('🎲 Roll again');
    await expect(page.locator('[data-nick]')).toHaveValue(/^[A-Z][A-Za-z0-9-]{2,19}$/);
    await page.fill('[data-nick]', 'jeff');
    await page.click('[data-enter]');
    await expect(page.locator('[data-gate-status]')).toContainText('reserved');
    await page.fill('[data-nick]', 'GhostRider');
    await page.click('[data-enter]');
    await expect(buffer(page)).toContainText('Hang Out');
    await expect(buffer(page)).toContainText('welcome to #lobby');
    await page.click('[data-start="bobross"]');
    await expect(page.locator('[data-tabs]')).toContainText('#bobross-');
    await expect(page.locator('[data-modes]')).toContainText('Bob Ross paint-along');
    await expect(page.locator('[data-nicks]')).toContainText('@');
    const again = await ctx.newPage();
    await again.goto(lobbyUrl());
    await expect(again.locator('[data-nick]')).toHaveValue('GhostRider');
    await ctx.close();
});

test('three fans + a band op: chat, /me, slap button, filters, PM accept-first, forged commands', async ({ browser, baseURL }) => {
    const a = await fan(browser, 'Sk8rKid');
    const b = await fan(browser, 'MoshPit');
    const c = await fan(browser, 'GoatLord');
    await sayIn(a, 'yo this show rips, fucking loud');
    await expect(buffer(b)).toContainText('fucking loud');
    await sayIn(b, '/me crowd-surfs');
    await expect(buffer(a)).toContainText('* MoshPit crowd-surfs');
    await c.click('[data-quick-cmd="slap"]');
    await expect(buffer(a)).toContainText('large trout');
    await a.waitForTimeout(3200);
    await sayIn(a, 'text me 214-555-0199');
    await expect(buffer(a)).toContainText('no phone numbers');
    await expect(buffer(b)).not.toContainText('214-555');
    // PM: must be accepted before anything is delivered.
    await a.waitForTimeout(1600);
    await a.locator('[data-nicks] button', { hasText: 'MoshPit' }).click();
    await a.click('[data-sheet-buttons] >> text=✉ PM');
    await expect(b.locator('[data-pmreqs]')).toContainText('Sk8rKid wants to chat');
    await b.click('[data-pmreqs] >> text=Accept');
    await expect(a.locator('[data-tabs]')).toContainText('✉ MoshPit');
    await expect(a.locator('[data-topic]')).toContainText('Private chat with MoshPit');
    await sayIn(a, 'great set huh');
    await expect(buffer(a)).toContainText('great set huh');
    await expect(buffer(b)).toContainText('great set huh');
    await expect(b.locator('[data-tabs]')).toContainText('✉ Sk8rKid');
    // Forged op command from a fan: refused by the server, nobody kicked.
    await c.evaluate(() => window.__lobby.ws.send(JSON.stringify({ t: 'cmd', name: 'kick', args: ['Sk8rKid'], ch: '#stalemate', personNamed: true, role: 'owner' })));
    await c.evaluate(() => window.__lobby.ws.send(JSON.stringify({ t: 'cmd', name: 'shield', args: [], ch: '#stalemate' })));
    await expect(buffer(c)).toContainText('permission denied');
    await expect(a.locator('[data-app]')).toBeVisible();
    const modlog = await a.request.get(`${relayWs.replace(/^ws/, 'http')}/__test/modlog.json`).then((r) => r.json());
    expect(modlog.filter((e) => e.action === 'denied').length).toBeGreaterThanOrEqual(2);
    // Band panel: sees the report queue, kicks and bans.
    const admin = await (await browser.newContext()).newPage();
    await admin.goto(adminUrl());
    await admin.click('[data-enter]');
    await expect(admin.locator('[data-panel]')).toBeVisible();
    await a.locator('[data-tabs] button', { hasText: '#lobby' }).click();
    await a.locator('[data-buffer] li', { hasText: 'large trout' }).hover();
    await a.locator('[data-buffer] li', { hasText: 'large trout' }).locator('.flag').click();
    await admin.click('[data-tab="queue"]');
    await expect(admin.locator('[data-reports]')).toContainText('GoatLord');
    await admin.click('[data-tab="people"]');
    admin.once('dialog', (d) => d.accept('spamming'));
    await admin.locator('[data-users] li', { hasText: 'GoatLord' }).locator('text=Ban').click();
    await expect(c.locator('[data-gate-status]')).toContainText('boot');
    await expect(admin.locator('[data-bans]')).toContainText('GoatLord');
    await admin.click('[data-tab="stats"]');
    await expect(admin.locator('[data-kpis]')).toContainText('joins today');
    await expect(admin.locator('[data-kpis]')).toContainText('joins in last 7 full days');
    await expect(admin.locator('[data-kpis]')).toContainText('joins in prior 7 days');
    await expect(admin.locator('[data-days] .bar')).toHaveCount(14);
    await expect(admin.locator('[data-hours] .col')).toHaveCount(24);
    await admin.click('[data-tab="log"]');
    await expect(admin.locator('[data-modlog]')).toContainText('ban GoatLord');
    // A selected-person ban is identity-only. A new device sharing this
    // loopback address must not acquire the original visitor's restriction.
    const dodger = await (await browser.newContext()).newPage();
    await dodger.goto(lobbyUrl());
    await dodger.fill('[data-nick]', 'TotallyNew');
    await dodger.click('[data-enter]');
    await expect(dodger.locator('[data-connection]')).toHaveText('Connected');
    const blockedRetry = await c.context().newPage();
    await blockedRetry.goto(lobbyUrl());
    await blockedRetry.fill('[data-nick]', 'OriginalRetry');
    await blockedRetry.click('[data-enter]');
    await expect(blockedRetry.locator('[data-gate-status]')).toContainText('Couldn’t connect');
    // Keep a distinct restriction while removing only the original's stored
    // rule; the panel must neither unban by a reused label nor clear all bans.
    await admin.click('[data-tab="people"]');
    admin.once('dialog', dialog => dialog.accept('An independent selected-person restriction'));
    await admin.locator('[data-users] li', { hasText: 'TotallyNew' }).getByRole('button', { name: 'Ban', exact: true }).click();
    await expect(dodger.locator('[data-gate-status]')).toContainText('boot');
    const selectedRules = admin.locator('[data-bans] > li').filter({ hasText: 'Historical nickname: GoatLord' });
    await expect(selectedRules).toHaveCount(1);
    await selectedRules.getByRole('button', { name: 'Unban this rule', exact: true }).click();
    await expect(admin.locator('[data-bans]')).not.toContainText('GoatLord');
    await expect(admin.locator('[data-bans]')).toContainText('TotallyNew');
    await blockedRetry.goto(lobbyUrl());
    await blockedRetry.fill('[data-nick]', 'OriginalReturned');
    await blockedRetry.click('[data-enter]');
    await expect(blockedRetry.locator('[data-connection]')).toHaveText('Connected');
    const unrelatedRetry = await dodger.context().newPage();
    await unrelatedRetry.goto(lobbyUrl());
    await unrelatedRetry.fill('[data-nick]', 'OtherRetry');
    await unrelatedRetry.click('[data-enter]');
    await expect(unrelatedRetry.locator('[data-gate-status]')).toContainText('Couldn’t connect');
    for (const p of [a, b]) expect(p.errors).toEqual([]);
});

test('a wrong dev-admin key is refused; fans cannot reach the admin socket', async ({ page }) => {
    await page.goto(adminUrl('wrong-wrong-wrong-key'));
    await page.click('[data-enter]');
    await expect(page.locator('[data-status]')).toContainText('Not signed in as a site moderator');
});

test('moderators can refresh guest join counts without counting the dashboard', async ({ page, browser }) => {
    await page.goto(adminUrl());
    await page.click('[data-enter]');
    await expect(page.locator('[data-panel]')).toBeVisible();
    const joinCount = page.locator('[data-kpis] .kpi').filter({ hasText: 'joins today' }).locator('b');
    await page.locator('[data-tab="stats"]').click();
    await expect(joinCount).toHaveText('0');

    await fan(browser, 'StatsFirstGuest');
    await expect(joinCount).toHaveText('1');

    await fan(browser, 'StatsSecondGuest');
    await page.getByRole('button', { name: 'Refresh stats', exact: true }).click();
    await expect(joinCount).toHaveText('2');

    await page.evaluate(() => window.__admin.ws.close());
    await expect(page.locator('[data-panel]')).toBeHidden();
    await expect(joinCount).toHaveCount(0);
});

test('open rooms: camera off by default with an 18+ gate; jam hands off to WebJam', async ({ playwright }, testInfo) => {
    // This journey qualifies a native synthetic camera, not physical hardware.
    // Scope the owned browser to this test rather than changing other guests.
    const browser = await playwright.chromium.launch({
        ...(testInfo.project.use.channel ? { channel: testInfo.project.use.channel } : {}),
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns', ...iceArgs]
    });
    let host, jammer;
    try {
        host = await fan(browser, 'ArtHost');
        await host.context().grantPermissions(['camera']);
        await host.click('[data-start="bobross"]');
        await host.setViewportSize({ width: 375, height: 667 });
        const camera = host.getByRole('button', { name: 'Turn on camera', exact: true });
        await expect(camera).toBeInViewport();
        const target = await camera.boundingBox();
        expect(target.height).toBeGreaterThanOrEqual(44);
        expect(target.width).toBeGreaterThanOrEqual(44);
        await expect(camera).toHaveAttribute('aria-pressed', 'false');
        await host.click('[data-cam]');
        await host.click('[data-cam-yes]');
        await expect(host.locator('[data-toast]')).toContainText('18+');
        await host.check('[data-adult]');
        await host.click('[data-cam-yes]');
        await expect.poll(() => host.evaluate(() => !!window.__lobbyRoom?.state.stream?.getVideoTracks().some(track => track.readyState === 'live'))).toBe(true);
        expect(await host.evaluate(() => window.__lobbyRoom.state.stream.getVideoTracks().every(track => track.readyState === 'live'))).toBe(true);
        await expect(host.locator('[data-act-relay-status]')).not.toContainText('Camera could not start');
        await expect(host.getByRole('button', { name: 'Turn off camera', exact: true })).toHaveAttribute('aria-pressed', 'true');
        // Only the Mac app registers webjam://. Test its link independently of the runner OS.
        jammer = await fan(browser, 'JamHost', undefined, devices['Desktop Safari'].userAgent);
        await jammer.click('[data-start="jam"]');
        await expect(jammer.locator('[data-jam]')).toContainText('using Jamulus');
        await expect(jammer.locator('[data-jam]')).toContainText('Ethernet is recommended');
        await expect(jammer.locator('[data-jam]')).toContainText('actual delay and dropouts depend on the devices and network');
        await expect(jammer.locator('[data-jam-web]')).toBeDisabled();
        await jammer.fill('[data-jam-link]', 'webjam://join?v=1#k=abcdef0123');
        await jammer.locator('[data-jam-form] button[type="submit"]').click();
        await expect(jammer.locator('[data-jam-desktop]')).toBeVisible();
        await expect(jammer.locator('[data-jam-desktop]')).toHaveAttribute('href', 'webjam://join?v=1#k=abcdef0123');
    } finally {
        try { await Promise.all([host, jammer].filter(Boolean).map(page => page.context().close())); }
        finally { await browser.close(); }
    }
});

test('GoatCounter gets fixed event names only: no preview key, nick or room name', async ({ browser }) => {
    const ctx = await browser.newContext();
    const hits = [];
    await ctx.route(/goatcounter\.com/, (route) => { hits.push(route.request().url()); route.fulfill({ status: 204, body: '' }); });
    const page = await ctx.newPage();
    await page.addInitScript(() => { window.goatcounter = { allow_local: true }; });
    await page.goto(lobbyUrl());
    await page.waitForFunction(() => window.goatcounter && window.goatcounter.count);
    await page.fill('[data-nick]', 'CountMePickle');
    await page.click('[data-enter]');
    await expect(page.locator('[data-app]')).toBeVisible();
    await page.click('[data-start="watch"]');
    await expect.poll(() => hits.filter((u) => /\/count\?/.test(u)).length).toBeGreaterThanOrEqual(2);
    for (const u of hits) {
        expect(new URL(u).searchParams.has('q')).toBe(false);
        expect(u).not.toContain('preview');
        expect(u).not.toContain(KEY);
        expect(u).not.toContain('CountMePickle');
        expect(u).not.toMatch(/watch-[a-z]/);
    }
    expect(hits.some((u) => decodeURIComponent(u).includes('hangout-room-start-watch'))).toBe(true);
    await ctx.close();
});
