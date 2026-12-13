// Real local WebSockets, application engine, report/reviewer UI and independent
// entry origins. devadmin/as/devowner are the loopback relay's explicit identity fixture,
// not Cloudflare Access. Socket close + credential removal below do not prove
// hosted logout, JWT expiry or beta-registry revocation; those have separate tests.
const { ensureOnline } = require('../support/loopback-browser.cjs');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { test, expect } = require('@playwright/test');
const { hangoutRelayWsBase } = require('../../scripts/lib/e2e-test-server.cjs');

const ROOT = '/r/45662413410ed051/';
const PREVIEW = 'local-preview-key-0001';
const LOCAL_STAFF = 'local-dev-admin-key-0001';
const escapeHtml = value => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

async function scenario(browser, baseURL) {
    const contexts = [], websites = [], errors = [], providerRequests = [];
    const relay = hangoutRelayWsBase(baseURL, `shared-community-moderation-${randomUUID()}`);
    const lobbyUrl = (source, owner = false) => {
        const target = new URL(`${ROOT}lobby/`, baseURL);
        target.searchParams.set('preview', PREVIEW); target.searchParams.set('relay', relay);
        if (source) target.searchParams.set('via', source);
        if (owner) target.searchParams.set('owner', '1');
        return target.href;
    };
    const adminUrl = credential => {
        const target = new URL(`${ROOT}admin/`, baseURL);
        target.searchParams.set('preview', PREVIEW); target.searchParams.set('relay', relay);
        if (credential) target.searchParams.set('devadmin', credential);
        return target.href;
    };
    async function context(options = {}) {
        const value = await browser.newContext(options); contexts.push(value);
        // Matches only the explicit shared-community namespace's relay fixture.
        await value.addInitScript(() => { window.HangoutEntrySites = [{ id: 'makers', label: 'Makers & Friends' }]; });
        value.on('page', page => page.on('pageerror', error => errors.push(error.message)));
        value.on('request', request => {
            if (new URL(request.url()).hostname === 'api.openai.com') providerRequests.push(request.url());
        });
        await value.route('**/*', route => {
            const url = new URL(route.request().url());
            return url.protocol === 'http:' && url.hostname === '127.0.0.1' ? route.continue() : route.abort();
        });
        return value;
    }
    async function website(source, label, owner) {
        const server = http.createServer((_request, response) => {
            response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
            response.end(`<!doctype html><html lang="en"><title>${escapeHtml(label)} moderation fixture</title><h1>${escapeHtml(label)}</h1><a href="${escapeHtml(lobbyUrl(source, owner))}">Hang Out</a></html>`);
        });
        await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
        const url = `http://127.0.0.1:${server.address().port}/`;
        websites.push(server);
        return url;
    }
    async function guest(source, nickname, existingContext, { account, viewport } = {}) {
        const profile = existingContext || await context(viewport ? { viewport } : {});
        if (account) await profile.addInitScript(identity => {
            const NativeSocket = window.WebSocket;
            window.WebSocket = class extends NativeSocket {
                constructor(address, protocols) {
                    const url = new URL(address);
                    // TEST-ONLY authenticated adapter; no real email/Access flow.
                    if (url.pathname.endsWith('/lobby-owner')) {
                        url.searchParams.set('devowner', 'local-dev-admin-key-0001');
                        url.searchParams.set('account', identity);
                    }
                    super(url.href, protocols);
                }
            };
        }, account);
        const page = await profile.newPage();
        if (source) {
            const origin = await website(source, { stalemate: 'Stalemate', 'rad-dad': 'Rad Dad', makers: 'Makers & Friends' }[source], !!account);
            await page.goto(origin); await page.getByRole('link', { name: 'Hang Out', exact: true }).click();
        } else await page.goto(lobbyUrl('', !!account));
        await page.fill('[data-nick]', nickname); await page.click('[data-enter]');
        await expect(page.locator('[data-connection]')).toHaveText('Connected');
        await expect(page.locator('[data-app]')).toBeVisible();
        expect(new URL(page.url()).origin).toBe(new URL(baseURL).origin);
        expect(await page.evaluate(() => window.__lobby.verified)).toBe(!!account);
        return page;
    }
    async function moderator(nickname = 'FixtureMod', beforeOpen) {
        const profile = await context();
        await profile.addInitScript(() => {
            const NativeSocket = window.WebSocket;
            window.WebSocket = class extends NativeSocket {
                constructor(address, protocols) {
                    const url = new URL(address);
                    // This switch exists only in the loopback relay fixture.
                    if (url.pathname.endsWith('/lobby-admin')) url.searchParams.set('as', 'moderator');
                    super(url.href, protocols);
                }
            };
        });
        const page = await profile.newPage();
        await ensureOnline(page);
        await beforeOpen?.(page);
        await page.goto(adminUrl(LOCAL_STAFF)); await page.fill('[data-nick]', nickname); await page.click('[data-enter]');
        await expect(page.locator('[data-panel]')).toBeVisible();
        expect(await page.evaluate(() => window.__admin.state.capabilities)).toMatchObject({ moderate: true, configure: false });
        return page;
    }
    return { guest, moderator, context, adminUrl, websiteOrigins: () => websites.map(server => `http://127.0.0.1:${server.address().port}`),
        close: async () => {
            await Promise.all(contexts.map(value => value.close()));
            await Promise.all(websites.map(server => new Promise(resolve => { server.closeIdleConnections(); server.close(resolve); })));
            expect(providerRequests).toEqual([]); expect(errors).toEqual([]);
        }
    };
}

async function say(page, text) {
    const showChat = page.getByRole('button', { name: 'Show room chat', exact: true });
    if (await showChat.isVisible()) await showChat.click();
    await page.fill('[data-text]', text); await page.press('[data-text]', 'Enter');
}
const received = (page, text) => page.locator('[data-buffer] li[data-id]').filter({ hasText: text });
const reportRow = (page, text) => page.locator('[data-reports] > li').filter({ hasText: text });

test('staff open concurrent panels with distinct default nicknames and can retry a custom name', async ({ browser, baseURL }) => {
    const app = await scenario(browser, baseURL);
    try {
        await app.guest('', 'Helper');
        const profile = await app.context();
        const autoUrl = new URL(app.adminUrl(LOCAL_STAFF));
        autoUrl.searchParams.set('signed-in', '1');
        const first = await profile.newPage();
        await first.addInitScript(() => {
            const getRandomValues = crypto.getRandomValues.bind(crypto);
            crypto.getRandomValues = values => {
                if (!(values instanceof Uint32Array) || values.length !== 1) return getRandomValues(values);
                values[0] = 59618872;
                return values;
            };
        });
        await first.goto(autoUrl.href);
        await expect(first.locator('[data-panel]')).toBeVisible();
        const firstNick = await first.locator('[data-nick]').inputValue();
        expect(firstNick).toBe('Helper-5961q8872');

        const second = await profile.newPage();
        await second.goto(autoUrl.href);
        await expect(second.locator('[data-panel]')).toBeVisible();
        const secondNick = await second.locator('[data-nick]').inputValue();
        expect(secondNick).toMatch(/^Helper-\d{4}q\d{4}$/);
        expect(secondNick).not.toBe(firstNick);
        expect(await second.evaluate(([first, second]) => {
            const users = window.__admin.state.users;
            const firstTab = users.find(user => user.nick === first);
            return !!firstTab && users.some(user => user.nick === second && user.dev === firstTab.dev);
        }, [firstNick, secondNick])).toBe(true);
        await expect(first.locator('[data-panel]')).toBeVisible();

        const manual = await profile.newPage();
        const preAdmissionState = await second.evaluate(() => window.__admin.state);
        let releaseWelcome;
        await manual.routeWebSocket(/\/lobby-admin(?:\?|$)/, route => {
            const server = route.connectToServer();
            let heldFrames;
            const earlySnapshot = stage => {
                route.send(JSON.stringify({ t: 'admin', state: preAdmissionState }));
                route.send(JSON.stringify({ t: 'notice', kind: 'error', text: 'Fixture delivered early snapshot during ' + stage }));
            };
            server.onMessage(message => {
                const frame = JSON.parse(String(message));
                if (heldFrames) heldFrames.push(message);
                else if (frame.t === 'welcome') {
                    heldFrames = [message];
                    earlySnapshot('retry');
                    releaseWelcome = () => {
                        const frames = heldFrames;
                        heldFrames = null;
                        for (const frame of frames) route.send(frame);
                    };
                } else {
                    if (frame.t === 'nick-error') earlySnapshot('rejection');
                    route.send(message);
                }
            });
        });
        await manual.goto(app.adminUrl(LOCAL_STAFF));
        const panel = manual.locator('[data-panel]');
        const delivery = manual.locator('[data-toast]');
        const nick = manual.getByRole('textbox', { name: 'Moderation name' });
        const openPanel = manual.getByRole('button', { name: 'Open the panel' });
        await nick.fill(firstNick);
        await openPanel.click();
        await expect(delivery).toHaveText('Fixture delivered early snapshot during rejection');
        await expect(manual.locator('[data-status]')).toHaveText('That nick is taken right now.');
        await expect(panel).toBeHidden();
        expect(await manual.evaluate(() => window.__admin.state)).toBeNull();
        await nick.fill('FixtureManual');
        await openPanel.click();
        await expect(delivery).toHaveText('Fixture delivered early snapshot during retry');
        await expect(panel).toBeHidden();
        expect(await manual.evaluate(() => window.__admin.state)).toBeNull();
        releaseWelcome();
        await expect(panel).toBeVisible();
        expect(await manual.evaluate(() => window.__admin.state.users.some(user => user.nick === 'FixtureManual'))).toBe(true);
    } finally {
        await app.close();
    }
});

test('Reports shows current Discord status and clears it when staff go offline', async ({ browser, baseURL }) => {
    const app = await scenario(browser, baseURL);
    let delivery = { state: 'disabled' };
    try {
        const staff = await app.moderator('AlertReviewer', page => page.routeWebSocket(/\/lobby-admin(?:\?|$)/, route => {
            const relay = route.connectToServer();
            relay.onMessage(raw => {
                const frame = JSON.parse(String(raw));
                if (frame.t === 'admin') frame.state.staffAlerts = delivery;
                route.send(JSON.stringify(frame));
            });
        }));
        const notice = staff.locator('[data-staff-alerts]');
        await expect(notice).toHaveRole('status');
        await expect(notice).toHaveText('Discord alerts are off. Review reports here.');

        await staff.setViewportSize({ width: 375, height: 667 });
        const queue = staff.getByRole('button', { name: /Queue/ });
        await staff.getByRole('button', { name: 'People', exact: true }).focus();
        await staff.keyboard.press('Enter');
        await expect(notice).toBeHidden();
        await staff.keyboard.press('Shift+Tab');
        await expect(queue).toBeFocused();
        await staff.keyboard.press('Enter');
        await expect(notice).toBeInViewport();
        expect(await staff.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

        const update = async state => {
            delivery = state;
            await staff.evaluate(() => window.__admin.ws.send(JSON.stringify({ t: 'admin-refresh' })));
        };
        await update({ state: 'ready', pending: 0 });
        await expect(notice).toHaveText('Discord alerts are enabled for safety reports and bans. Review all reports here.');
        await update({ state: 'ready', pending: 1 });
        await expect(notice).toHaveText('1 Discord alert is waiting to send. Review reports here.');
        await update({ state: 'ready', pending: 2 });
        await expect(notice).toHaveText('2 Discord alerts are waiting to send. Review reports here.');
        for (const warning of [{ rejected: 1 }, { unconfirmed: 1 }, { overflow: true }]) {
            await update({ state: 'ready', pending: 1, ...warning });
            await expect(notice).toHaveText('Some Discord alerts could not be delivered or confirmed. Review reports and bans here.');
        }
        await update({ state: 'misconfigured' });
        await expect(notice).toHaveText('Discord alerts are misconfigured. Review reports here and ask a site owner to check the setup.');
        await update({ state: 'unavailable' });
        await expect(notice).toHaveText('Discord alert status is unavailable. Review reports here.');
        await update(undefined);
        await expect(notice).toHaveText('Discord alert status is unavailable. Review reports here.');

        await staff.context().setOffline(true);
        await expect(staff.locator('[data-panel]')).toBeHidden();
        await expect(notice).toBeEmpty();
        await expect(staff.getByRole('button', { name: 'Open the panel' })).toBeFocused();
    } finally {
        await app.close();
    }
});

test('moderators can lock protected rooms and only see available actions for open rooms', async ({ browser, baseURL }) => {
    const app = await scenario(browser, baseURL);
    try {
        const host = await app.guest('', 'RoomHost');
        await host.click('[data-start="jam"]');
        await expect(host.locator('[data-chat-context]')).toHaveText(/^#jam-/);
        const name = await host.locator('[data-chat-context]').textContent();
        let openAdmission = false;
        const moderator = await app.moderator('RoomReview', page => page.routeWebSocket(/\/lobby-admin(?:\?|$)/, route => {
            const relay = route.connectToServer();
            relay.onMessage(raw => {
                if (!openAdmission) return route.send(raw);
                const frame = JSON.parse(raw.toString());
                if (frame.t === 'admin') frame.state.rooms = frame.state.rooms.map(room => room.name === name
                    ? { ...room, openAdmission: true, modes: { ...room.modes, locked: true } } : room);
                return route.send(JSON.stringify(frame));
            });
        }));
        await moderator.getByRole('button', { name: 'Rooms', exact: true }).click();
        const row = moderator.locator('[data-rooms] > li').filter({ hasText: name });
        await expect(row).toContainText(' · invite only · ');
        await row.getByRole('button', { name: 'Lock', exact: true }).click();
        await expect(row).toContainText(' · locked · ');
        await row.getByRole('button', { name: 'Unlock', exact: true }).click();
        await expect(row).toContainText(' · invite only · ');
        await host.evaluate(room => window.__lobby.cmd('mode', ['+k', 'FixtureKey'], room), name);
        await expect(row).toContainText(' · invite only, room key required · ');

        // Exercise the standalone profile's authoritative room flag on the staff UI.
        openAdmission = true;
        await moderator.evaluate(() => window.__admin.ws.send(JSON.stringify({ t: 'admin-refresh' })));
        await expect(row.getByRole('button', { name: /^(?:Lock|Unlock)$/ })).toHaveCount(0);
        await expect(row).toContainText(' · open · ');
        await expect(row.getByRole('button', { name: 'Cams off', exact: true })).toBeEnabled();
        await expect(row.getByRole('button', { name: 'Close', exact: true })).toBeEnabled();
    } finally {
        await app.close();
    }
});

test('Stalemate and Rad Dad guests can report a shared room and staff can close that exact room', async ({ browser, baseURL }) => {
    const app = await scenario(browser, baseURL);
    try {
        const host = await app.guest('rad-dad', 'RadRoomHost');
        const guest = await app.guest('stalemate', 'StaleReporter', null, { viewport: { width: 390, height: 844 } });
        expect(new Set(app.websiteOrigins()).size).toBe(2);
        await host.click('[data-start="bobross"]');
        await expect(host.locator('[data-act-video]')).toBeVisible();
        const room = await host.evaluate(() => window.__lobby.active);
        await guest.evaluate(name => window.__lobby.cmd('join', [name]), room);
        await expect(guest.locator('[data-chat-context]')).toHaveText(room);
        const moderator = await app.moderator();
        await guest.getByRole('button', { name: 'Report room', exact: true }).click();
        const report = guest.getByRole('dialog', { name: 'Report', exact: true });
        await report.getByLabel('Reason', { exact: true }).selectOption('spam');
        await report.getByLabel(/What happened/).fill('Synthetic room report across both brands');
        await report.getByRole('button', { name: 'Send report' }).click();
        await expect(report).toBeHidden();
        const row = reportRow(moderator, 'Synthetic room report across both brands');
        await expect(row).toContainText('Room report · ' + room);
        await expect(row.getByRole('button', { name: 'Delete' })).toHaveCount(0);
        await row.getByRole('button', { name: 'Review room' }).click();
        const current = moderator.locator('[data-rooms] li').filter({ hasText: room });
        await expect(current).toBeFocused();
        await current.getByRole('button', { name: 'Close', exact: true }).click();
        await expect(guest.locator('[data-chat-context]')).toHaveText('#lobby');
        await expect(host.locator('[data-chat-context]')).toHaveText('#lobby');
        await moderator.locator('[data-tab="queue"]').click();
        await expect(row).toContainText('Room closed or changed.');
        await row.getByRole('button', { name: 'Dismiss' }).click();
        await expect(row).toHaveCount(0);
    } finally { await app.close(); }
});

test('a mobile guest can report a public listing without entering the room', async ({ browser, baseURL }) => {
    const app = await scenario(browser, baseURL);
    try {
        const host = await app.guest('rad-dad', 'ListingHost');
        const witness = await app.guest('stalemate', 'ListingWitness', null, { viewport: { width: 390, height: 844 } });
        const room = '#watch-public-listing';
        await host.evaluate(name => window.__lobby.cmd('join', [name]), room);
        await expect(host.locator('[data-chat-context]')).toHaveText(room);
        await witness.locator('.phonetabs [data-show="rooms"]').click();
        const reportButton = witness.getByRole('button', { name: /Report listing for .*#watch-public-listing/ });
        await reportButton.click();
        const dialog = witness.getByRole('dialog', { name: 'Report', exact: true });
        await expect(dialog).toContainText('Site moderators will see this listing');
        await dialog.getByLabel('Reason', { exact: true }).selectOption('spam');
        const note = 'Suspicious listing seen in the directory';
        const content = dialog.getByLabel(/What happened/);
        const submit = dialog.getByRole('button', { name: 'Send report' });
        const syntheticInvite = 'https://example.test/#invite=fixture';
        await content.fill(syntheticInvite);
        await submit.click();
        await expect(dialog.getByRole('status')).toContainText('Remove the access code or private invitation link');
        await expect(content).toHaveValue(syntheticInvite);
        await expect(submit).toBeEnabled();
        await content.fill(note);
        await submit.click();
        await expect(dialog).toBeHidden();
        expect(await witness.evaluate(name => window.__lobby.chans.has(name), room)).toBe(false);
        const staff = await app.moderator();
        const row = reportRow(staff, note);
        await expect(row).toContainText('Public room listing');
        await row.getByRole('button', { name: 'Review room' }).click();
        await expect(staff.locator('[data-rooms] li').filter({ hasText: room })).toBeFocused();
    } finally { await app.close(); }
});

test('signed-in guests can report a participant from a restricted room across both entrances', async ({ browser, baseURL }) => {
    const app = await scenario(browser, baseURL);
    try {
        const host = await app.guest('rad-dad', 'RestrictedHost');
        const witness = await app.guest('stalemate', 'SignedWitness', null, { account: 'reporting-witness', viewport: { width: 390, height: 844 } });
        const room = '#watch-restricted-report';
        for (const page of [host, witness]) {
            await page.evaluate(name => window.__lobby.cmd('join', [name]), room);
            await expect(page.locator('[data-chat-context]')).toHaveText(room);
        }
        await host.evaluate(name => window.__lobby.cmd('mode', ['+i'], name), room);
        await expect.poll(() => witness.evaluate(name => window.__lobby.chans.get(name).modes.i, room)).toBe(true);
        await witness.click('nav [data-show="people"]');
        await witness.locator('[data-nicks] button').filter({ hasText: /RestrictedHost$/ }).click();
        await witness.locator('[data-sheet-buttons]').getByRole('button', { name: /Report/ }).click();
        const report = witness.getByRole('dialog', { name: 'Report', exact: true });
        await expect(report).toContainText('RestrictedHost');
        await report.getByLabel('Reason', { exact: true }).selectOption('media');
        const detail = 'Synthetic report from a signed-in room member';
        await report.getByLabel(/What happened/).fill(detail);
        await report.getByRole('button', { name: 'Send report' }).click();
        await expect(report).toBeHidden();
        const staff = await app.moderator();
        const row = reportRow(staff, detail);
        await expect(row).toContainText('Participant report about RestrictedHost in ' + room);
        await expect(row).toContainText('No chat, audio or video was attached.');
        await row.getByRole('button', { name: 'Review room' }).click();
        const current = staff.locator('[data-rooms] li').filter({ hasText: room });
        await expect(current).toBeFocused();
        await current.getByRole('button', { name: 'Close', exact: true }).click();
        await expect(witness.locator('[data-chat-context]')).toHaveText('#lobby');
        await staff.locator('[data-tab="queue"]').click();
        await expect(row).toContainText('Room closed or changed.');
    } finally { await app.close(); }
});

test('a stale staff review cannot delete a second witness’s newly queued report', async ({ browser, baseURL }) => {
    const app = await scenario(browser, baseURL);
    let pauseSnapshots = false;
    try {
        const author = await app.guest('stalemate', 'BusyRoomAuthor');
        const witness = await app.guest('rad-dad', 'BusyRoomWitness');
        const laterWitness = await app.guest('stalemate', 'OtherRoomWitness');
        const first = await app.moderator('FirstReviewStaff');
        const second = await app.moderator('SecondReviewStaff', page => page.routeWebSocket(/\/lobby-admin(?:\?|$)/, route => {
            const server = route.connectToServer();
            server.onMessage(raw => {
                if (!pauseSnapshots || JSON.parse(String(raw)).t !== 'admin') route.send(raw);
            });
        }));
        const text = 'This synthetic message remains visible after the first review';
        await say(author, text);
        await received(witness, text).locator('.flag').click();
        const fresh = reportRow(first, text), stale = reportRow(second, text);
        await expect(fresh.getByRole('button', { name: 'Dismiss', exact: true })).toBeEnabled();
        await expect(stale.getByRole('button', { name: 'Delete', exact: true })).toBeEnabled();

        pauseSnapshots = true;
        await fresh.getByRole('button', { name: 'Dismiss', exact: true }).click();
        await expect(fresh).toHaveCount(0);
        await received(laterWitness, text).locator('.flag').click();
        await expect(fresh.getByRole('button', { name: 'Delete', exact: true })).toBeEnabled();
        await stale.getByRole('button', { name: 'Delete', exact: true }).click();
        await expect(second.locator('[data-toast]')).toHaveText('This report changed. Review the current report before taking action.');
        await expect(received(author, text)).toBeVisible();
        await expect(received(witness, text)).toBeVisible();
        pauseSnapshots = false;
        await second.evaluate(() => window.__admin.ws.send(JSON.stringify({ t: 'admin-refresh' })));
        const currentRef = await first.evaluate(() => window.__admin.state.reports[0].reviewRef);
        await expect.poll(() => second.evaluate(() => window.__admin.state.reports[0]?.reviewRef)).toBe(currentRef);
        await stale.getByRole('button', { name: 'Delete', exact: true }).click();
        await expect(second.locator('[data-toast]')).toHaveText('Message deleted and report closed.');
        await expect(received(author, text)).toHaveCount(0);
        await expect(stale).toHaveCount(0);
    } finally { await app.close(); }
});

test('a report limit explains the retry and restores only the rejected message button', async ({ browser, baseURL }) => {
    const app = await scenario(browser, baseURL);
    try {
        const witness = await app.guest('stalemate', 'LimitWitness');
        const author = await app.guest('rad-dad', 'LimitAuthor');
        const third = await app.guest('makers', 'OtherAuthor');
        const room = '#report-feedback-room';
        for (const page of [author, witness, third]) {
            await page.evaluate(name => window.__lobby.cmd('join', [name]), room);
            await expect(page.locator('[data-chat-context]')).toHaveText(room);
        }
        const lines = Array.from({ length: 5 }, (_, index) => `Synthetic moderation example ${index + 1}`);
        for (const line of lines) await say(author, line);
        const last = 'Another message after the report allowance is used';
        // Different author so message creation itself never reaches its rate limit.
        await say(third, last);
        for (const line of [...lines, last]) await expect(received(witness, line).locator('.flag')).toBeEnabled();
        await witness.evaluate(() => {
            for (const line of document.querySelectorAll('[data-buffer] li[data-id]')) line.querySelector('.flag')?.click();
        });
        for (const line of lines) await expect(received(witness, line).locator('.flag')).toHaveText('✓');
        const rejected = received(witness, last).locator('.flag');
        await expect(witness.locator('[data-toast]')).toHaveText(/^Please wait [1-9][0-9]*s before trying again[.]$/);
        await expect(rejected).toBeEnabled();
        await expect(rejected).toHaveText('🚩');
    } finally { await app.close(); }
});

test('three entrances share a guest-hosted creative room, real report review and signed-device restrictions', async ({ browser, baseURL }, testInfo) => {
    const app = await scenario(browser, baseURL);
    try {
        const author = await app.guest('stalemate', 'StaleAuthor', null, { viewport: { width: 390, height: 844 } });
        const beforeJoin = 'This earlier lobby line belongs only to its connected session';
        await say(author, beforeJoin); await expect(received(author, beforeJoin)).toHaveCount(1);
        const witness = await app.guest('rad-dad', 'RadWitness');
        const observer = await app.guest('makers', 'MakerObserver');
        expect(new Set(app.websiteOrigins()).size).toBe(3);
        for (const page of [witness, observer]) await expect(received(page, beforeJoin)).toHaveCount(0);
        // An unverified visitor really creates and hosts this activity room.
        await witness.click('[data-start="bobross"]');
        await expect(witness.locator('[data-act-video]')).toBeVisible();
        await expect(witness.locator('[data-roomtools]')).toBeVisible();
        const room = await witness.evaluate(() => window.__lobby.active);
        for (const page of [author, observer]) {
            await page.evaluate(name => window.__lobby.cmd('join', [name]), room);
            await expect(page.locator('[data-chat-context]')).toHaveText(room);
            await expect(page.locator('[data-act-video]')).toBeVisible();
            await expect(page.locator('[data-roomtools]')).toBeHidden();
        }
        await author.click('nav [data-show="people"]');
        await expect(author.locator('[data-nicks] .entry-badge')).toHaveText(['via Rad Dad', 'via Makers & Friends', 'via Stalemate']);
        await author.click('nav [data-show="chat"]');
        const moderator = await app.moderator();
        const moderatorViewport = moderator.viewportSize();
        await moderator.setViewportSize({ width: 320, height: 640 });
        const moderationNav = moderator.getByRole('navigation', { name: 'Moderation views' });
        await expect(moderationNav.getByRole('button', { name: /Queue/, pressed: true })).toBeVisible();
        expect(await moderationNav.evaluate(nav => nav.scrollWidth)).toBeLessThanOrEqual(320);
        const logButton = moderationNav.getByRole('button', { name: 'Mod log', exact: true });
        await logButton.press('Enter');
        await expect(logButton).toHaveAttribute('aria-pressed', 'true');
        await expect(moderator.getByRole('heading', { name: 'Mod log' })).toBeVisible();
        await moderationNav.getByRole('button', { name: /Queue/ }).press('Enter');
        await expect(moderator.getByRole('heading', { name: 'Reports', exact: true })).toBeVisible();
        await moderator.setViewportSize(moderatorViewport);
        const text = 'Synthetic shared community report for this test only';
        await say(author, text);
        for (const page of [author, witness, observer]) await expect(received(page, text)).toContainText('via Stalemate');
        const messageId = await received(witness, text).getAttribute('data-id');

        await author.screenshot({ path: testInfo.outputPath('shared-creative-report-390.png'), fullPage: true });
        // Even the guest room host cannot acquire global message deletion by
        // supplying a source label and invented authority in its JSON frame.
        await witness.evaluate(({ id, ch }) => window.__lobby.ws.send(JSON.stringify({ t: 'cmd', name: 'delete', args: [id],
            ch, role: 'owner', admin: true, entrySource: 'stalemate' })), { id: messageId, ch: room });
        await expect(witness.locator('[data-buffer]')).toContainText('permission denied');
        for (const page of [author, witness, observer]) await expect(received(page, text)).toHaveCount(1);
        expect(await witness.evaluate(() => window.__lobby.capabilities.moderate)).toBe(false);

        const normalViewport = witness.viewportSize();
        await witness.setViewportSize({ width: 320, height: 188 });
        const flag = received(witness, text).locator('.flag');
        await flag.press('Enter');
        await expect(flag).toHaveText('✓');
        await expect(flag).toHaveAttribute('aria-disabled', 'true');
        await expect(flag).toHaveAttribute('tabindex', '-1');
        await expect(flag).toBeFocused();
        await expect.poll(() => flag.evaluate(button => {
            const flagBounds = button.getBoundingClientRect();
            const chatBounds = button.closest('.chat').getBoundingClientRect();
            const bufferBounds = button.closest('.buffer').getBoundingClientRect();
            const composerBounds = document.querySelector('[data-say]').getBoundingClientRect();
            return flagBounds.top >= Math.max(0, chatBounds.top, bufferBounds.top) &&
                flagBounds.bottom <= Math.min(innerHeight, chatBounds.bottom, bufferBounds.bottom, composerBounds.top);
        })).toBe(true);
        await witness.keyboard.press('Enter');
        await expect(flag).toBeFocused();
        await witness.setViewportSize(normalViewport);
        await expect(reportRow(moderator, text)).toContainText('StaleAuthor');
        expect(await moderator.evaluate(id => window.__admin.state.reports.find(item => item.id === id).count, messageId)).toBe(1);
        await expect(moderator.locator('[data-panic]')).toBeHidden();
        await expect(moderator.locator('[data-lobby="readonly"]')).toBeHidden();
        await moderator.evaluate(() => window.__admin.ws.send(JSON.stringify({ t: 'cmd', name: 'shield', args: [],
            ch: '#stalemate', role: 'owner', admin: true })));
        await expect(moderator.locator('[data-toast]')).toContainText('permission denied');

        await reportRow(moderator, text).getByRole('button', { name: 'Delete', exact: true }).click();
        await expect(reportRow(moderator, text)).toHaveCount(0);
        for (const page of [author, witness, observer]) await expect(page.locator(`[data-buffer] [data-id="${messageId}"]`)).toHaveCount(0);

        await moderator.click('[data-tab="people"]');
        await moderator.locator('[data-users] > li').filter({ hasText: 'StaleAuthor' }).getByRole('button', { name: 'Mute 10m', exact: true }).click();
        await expect(author.locator('[data-buffer]')).toContainText("You're muted for 10 min");
        await expect(moderator.locator('[data-users]')).toContainText('StaleAuthor (muted)');

        // Same canonical-origin browser context keeps its genuine signed device
        // token, but now enters through the other website under a fresh nickname.
        const returning = await app.guest('rad-dad', 'OtherEntrance', author.context());
        await returning.evaluate(name => window.__lobby.cmd('join', [name]), room);
        await expect(returning.locator('[data-chat-context]')).toHaveText(room);
        await expect(received(returning, beforeJoin)).toHaveCount(0);
        await expect(received(returning, text)).toHaveCount(0);
        const blocked = 'A muted device must not gain another allowance through another entrance';
        await say(returning, blocked);
        await expect(returning.locator('[data-buffer]')).toContainText('You’re muted for now');
        for (const page of [witness, observer]) await expect(received(page, blocked)).toHaveCount(0);

        const healthy = 'The other entrance can still talk in our shared community';
        await say(witness, healthy);
        for (const page of [author, observer, returning]) await expect(received(page, healthy)).toContainText('via Rad Dad');
        await moderator.click('[data-tab="log"]');
        await expect(moderator.locator('[data-modlog]')).toContainText('mute StaleAuthor');
        await expect(moderator.locator('[data-modlog]')).toContainText('delete');
    } finally { await app.close(); }
});

test('a real local staff disconnect clears evidence and withdrawing the fixture credential denies a new review session', async ({ browser, baseURL }) => {
    const app = await scenario(browser, baseURL);
    try {
        const author = await app.guest('stalemate', 'ReportAuthor');
        const witness = await app.guest('rad-dad', 'ReportWitness');
        const moderator = await app.moderator('FirstReviewer');
        const text = 'Synthetic evidence must not remain in a disconnected staff panel';
        await say(author, text); await expect(received(witness, text)).toHaveCount(1);
        await received(witness, text).locator('.flag').click();
        await expect(reportRow(moderator, text)).toHaveCount(1);
        await moderator.evaluate(() => {
            window.__oldReviewButton = document.querySelector('[data-reports] button');
            window.__admin.ws.close(1000, 'explicit local staff fixture ended');
        });
        await expect(moderator.locator('[data-panel]')).toBeHidden();
        await expect(moderator.locator('[data-reports]')).toHaveText('');
        await expect(moderator.locator('body')).not.toContainText(text);
        expect(await moderator.evaluate(() => window.__admin.state)).toBeNull();
        // A detached old control must not dispatch its former privileged action.
        await moderator.evaluate(() => { window.__oldReviewButton.click(); sessionStorage.removeItem('hangout-devadmin'); });
        await moderator.goto(app.adminUrl(''));
        await moderator.click('[data-enter]');
        await expect(moderator.locator('[data-status]')).toContainText('Not signed in as a site moderator');
        await expect(moderator.locator('[data-panel]')).toBeHidden();
        expect(await moderator.evaluate(() => window.__admin.state)).toBeNull();

        const replacement = await app.moderator('NextReviewer');
        await expect(reportRow(replacement, text)).toHaveCount(1);
        await reportRow(replacement, text).getByRole('button', { name: 'Dismiss', exact: true }).click();
        await expect(reportRow(replacement, text)).toHaveCount(0);
        // Dismissal removes review evidence, not the already delivered message.
        for (const page of [author, witness]) await expect(received(page, text)).toHaveCount(1);
    } finally { await app.close(); }
});

test('visible Ignore and Block protect a visitor across a third site and a changed entry and nickname', async ({ browser, baseURL }, testInfo) => {
    const app = await scenario(browser, baseURL);
    try {
        const host = await app.guest('rad-dad', 'RadRoomHost', null, { viewport: { width: 375, height: 812 } });
        const witness = await app.guest('stalemate', 'StaleWitness');
        const maker = await app.guest('makers', 'MakerGuest');
        await host.click('[data-show="rooms"].startroom');
        await host.click('[data-start="bobross"]');
        await expect(host.locator('[data-act-video]')).toBeVisible();
        const room = await host.evaluate(() => window.__lobby.active);
        for (const page of [witness, maker]) {
            await page.evaluate(name => window.__lobby.cmd('join', [name]), room);
            await expect(page.locator('[data-chat-context]')).toHaveText(room);
        }
        const earlier = 'A line received before choosing Ignore stays in session scrollback';
        await say(maker, earlier);
        for (const page of [host, witness]) await expect(received(page, earlier)).toContainText('via Makers & Friends');
        await host.click('nav [data-show="people"]');
        await host.locator('[data-nicks] button').filter({ hasText: /MakerGuest$/ }).click();
        await host.locator('[data-sheet-buttons]').getByRole('button', { name: 'Ignore', exact: true }).click();
        await expect(host.locator('[data-sheet] [data-person-status]')).toHaveText('Your preference is confirmed.');
        await expect(host.locator('[data-sheet-buttons]').getByRole('button', { name: 'Unignore', exact: true })).toBeVisible();
        await host.keyboard.press('Escape');
        await expect(host.locator('[data-sheet]')).toBeHidden();
        await host.click('nav [data-show="chat"]');
        await expect(host.locator('[data-buffer]')).toContainText('Ignoring MakerGuest.');

        const ignored = 'Other visitors still see this line after one person chooses Ignore';
        await say(maker, ignored);
        await expect(received(witness, ignored)).toHaveCount(1);
        await expect(received(host, ignored)).toHaveCount(0);
        await expect(received(host, earlier)).toHaveCount(1);

        await host.click('nav [data-show="people"]');
        await host.locator('[data-nicks] button').filter({ hasText: /MakerGuest$/ }).click();
        await host.locator('[data-sheet-buttons]').getByRole('button', { name: 'Block', exact: true }).click();
        await host.click('nav [data-show="chat"]');
        await expect(host.locator('[data-buffer]')).toContainText("Blocked MakerGuest. They can't PM you and you won't see them.");

        // A fresh tab keeps its real signed device token, not its old nickname
        // or website badge. Blocking must follow the device on this connection.
        const returning = await app.guest('stalemate', 'DifferentMaker', maker.context());
        await returning.evaluate(name => window.__lobby.cmd('join', [name]), room);
        await expect(returning.locator('[data-chat-context]')).toHaveText(room);
        await expect(received(returning, earlier)).toHaveCount(0);
        await expect(received(returning, ignored)).toHaveCount(0);
        const blocked = 'A different nickname and entrance still respect this visitor block';
        await say(returning, blocked);
        await expect(received(witness, blocked)).toContainText('via Stalemate');
        await expect(received(host, blocked)).toHaveCount(0);
        await returning.evaluate(() => window.__lobby.cmd('query', ['RadRoomHost']));
        await expect(returning.locator('[data-buffer]')).toContainText("RadRoomHost isn't taking PMs.");
        await expect(host.locator('[data-pmreqs]')).toHaveText('');
        // Personal controls have no effect on other visitors or staff powers.
        expect(await host.evaluate(() => window.__lobby.capabilities.moderate)).toBe(false);
        expect(await returning.evaluate(() => window.__lobby.capabilities.register)).toBe(false);
        expect(await host.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
        await host.screenshot({ path: testInfo.outputPath('shared-personal-controls-375.png'), fullPage: true });
    } finally { await app.close(); }
});

test('one fixture-verified account keeps ownership across entries and revokes an offline cross-entry co-host', async ({ browser, baseURL }, testInfo) => {
    testInfo.annotations.push({ type: 'identity-scope', description: 'Loopback devowner account adapter; not a hosted Cloudflare Access or email-delivery qualification.' });
    const app = await scenario(browser, baseURL);
    try {
        const account = 'journey-owner@example.test', cohostAccount = 'journey-cohost@example.test';
        const owner = await app.guest('stalemate', 'OriginalOwner', null, { account });
        const cohost = await app.guest('rad-dad', 'RadCoHost', null, { account: cohostAccount });
        const guest = await app.guest('makers', 'UnverifiedMaker');
        const room = '#cross-entry-owners';
        for (const page of [owner, cohost, guest]) {
            await page.evaluate(name => window.__lobby.cmd('join', [name]), room);
            await expect(page.locator('[data-chat-context]')).toHaveText(room);
        }
        await owner.click('[data-roomtools]');
        await owner.getByRole('button', { name: 'Keep this room', exact: true }).click();
        await expect(owner.locator('[data-host-status]')).toContainText('Registered');
        await owner.click('[data-roomtools]');
        owner.once('dialog', dialog => dialog.accept('RadCoHost'));
        await owner.getByRole('button', { name: 'Add verified co-host', exact: true }).click();
        await expect(cohost.locator('[data-roomtools]')).toBeVisible();
        await expect(guest.locator('[data-roomtools]')).toBeHidden();
        await guest.evaluate(ch => window.__lobby.ws.send(JSON.stringify({ t: 'cmd', name: 'cohost', args: ['add', 'UnverifiedMaker'], ch, personNamed: true,
            account: 'journey-owner@example.test', verified: true, role: 'owner', entrySource: 'stalemate' })), room);
        await expect(guest.locator('[data-buffer]')).toContainText('Only the registered room owner can do that.');
        expect(await guest.evaluate(() => window.__lobby.verified)).toBe(false);
        await expect(guest.locator('[data-roomtools]')).toBeHidden();
        const earlier = 'Registered ownership is retained while ordinary chat remains ephemeral';
        await say(owner, earlier); await expect(received(cohost, earlier)).toHaveCount(1);
        const oldDevice = await owner.evaluate(() => localStorage.getItem('hangout-dev'));
        await owner.context().close(); await cohost.context().close();

        // New browser storage/device; only the adapter's authenticated account
        // is the same. Website source is deliberately changed.
        const returnedContext = await app.context({ viewport: { width: 390, height: 844 } });
        const heldOwnership = [];
        let holdingOwnership = true, releaseOwnership;
        await returnedContext.routeWebSocket(url => url.pathname.endsWith('/lobby-owner'), socket => {
            const server = socket.connectToServer();
            socket.onMessage(raw => server.send(raw));
            server.onMessage(raw => {
                const frame = JSON.parse(String(raw));
                // Preserve wire order while pausing immediately after the
                // owner's channel snapshot and before its ownership details.
                if (holdingOwnership && (heldOwnership.length || frame.t === 'ownership' && frame.ch === room)) {
                    heldOwnership.push(raw); return;
                }
                socket.send(raw);
            });
            releaseOwnership = () => {
                holdingOwnership = false;
                for (const raw of heldOwnership.splice(0)) socket.send(raw);
            };
        });
        const returnedOwner = await app.guest('rad-dad', 'ReturnedOwner', returnedContext, { account });
        expect(await returnedOwner.evaluate(() => localStorage.getItem('hangout-dev'))).not.toBe(oldDevice);
        await returnedOwner.click('nav [data-show="rooms"]');
        await returnedOwner.selectOption('[data-room-filter]', 'mine');
        await returnedOwner.fill('[data-room-search]', 'cross-entry');
        await returnedOwner.locator(`[data-room="${room}"]`).click();
        await expect(returnedOwner.locator('[data-chat-context]')).toHaveText(room);
        await expect(returnedOwner.locator('[data-roomtools]')).toBeVisible();
        await expect(received(returnedOwner, earlier)).toHaveCount(0);
        expect(await returnedOwner.evaluate(name => window.__lobby.chans.get(name).names.find(person => person.nick === window.__lobby.me).owner, room)).toBe(true);
        expect(await returnedOwner.evaluate(() => window.__lobby.capabilities.moderate)).toBe(false);
        await returnedOwner.click('[data-roomtools]');
        await expect.poll(() => heldOwnership.length).toBeGreaterThan(0);
        const removeOfflineHost = returnedOwner.getByRole('button', { name: 'Remove verified co-host: RadCoHost', exact: true });
        await expect(removeOfflineHost).toHaveCount(0);
        const focusedCommand = returnedOwner.locator('[data-palette]').getByRole('button', { name: 'Invite guest', exact: true });
        await focusedCommand.focus();
        releaseOwnership();
        await expect(removeOfflineHost).toBeVisible();
        await expect(focusedCommand).toBeFocused();
        for (const width of [375, 390]) {
            await returnedOwner.setViewportSize({ width, height: 844 });
            await removeOfflineHost.scrollIntoViewIfNeeded();
            expect(await returnedOwner.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
            await returnedOwner.screenshot({ path: testInfo.outputPath(`late-owner-tools-${width}.png`) });
        }
        returnedOwner.once('dialog', dialog => dialog.accept());
        await returnedOwner.getByRole('button', { name: 'Remove verified co-host: RadCoHost', exact: true }).click();
        await expect.poll(() => returnedOwner.evaluate(name => window.__lobby.chans.get(name).cohosts.length, room)).toBe(0);

        const revoked = await app.guest('makers', 'ReturnedCoHost', null, { account: cohostAccount });
        await revoked.evaluate(name => window.__lobby.cmd('join', [name]), room);
        await expect(revoked.locator('[data-chat-context]')).toHaveText(room);
        await expect(revoked.locator('[data-roomtools]')).toBeHidden();
        await expect(received(revoked, earlier)).toHaveCount(0);
        await revoked.evaluate(ch => window.__lobby.cmd('topic', ['A revoked host cannot replace the room topic'], ch), room);
        await expect(revoked.locator('[data-buffer]')).toContainText('only @ can set the topic');
        await expect(returnedOwner.locator('[data-topic]')).not.toContainText('A revoked host');
        await returnedOwner.screenshot({ path: testInfo.outputPath('shared-owner-revocation-390.png'), fullPage: true });
        expect(await returnedOwner.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    } finally { await app.close(); }
});
