// Real guest conversations on the local relay; no fabricated production activity.
const { test, expect } = require('@playwright/test');
const { randomUUID } = require('node:crypto');
const { hangoutRelayWsBase } = require('../../scripts/lib/e2e-test-server.cjs');

test.skip(({ browserName }) => browserName !== 'chromium', 'Desktop and phone layouts use Chromium here.');
// A mocked external challenge callback connects to a loopback test relay. Chromium's
// local-network provenance check otherwise blocks that fixture; production CSP stays enforced.
test.use({ launchOptions: { args: ['--disable-features=LocalNetworkAccessChecks'] } });
const ROOT = '/r/45662413410ed051/lobby/';
const KEY = 'local-preview-key-0001';
let origin;
let relayNamespace;
test.beforeEach(async ({ baseURL }) => { origin = baseURL; relayNamespace = `discovery-${randomUUID()}`; });
const url = () => `${ROOT}?preview=${KEY}&relay=${encodeURIComponent(hangoutRelayWsBase(origin, relayNamespace))}`;

async function guest(browser, nick, viewport, preparePage) {
    const context = await browser.newContext(viewport ? { viewport, isMobile: true, hasTouch: true } : {});
    const page = await context.newPage();
    if (preparePage) await preparePage(page);
    await page.goto(url());
    await page.fill('[data-nick]', nick);
    await page.click('[data-enter]');
    await expect(page.locator('[data-app]')).toBeVisible();
    await expect(page.locator('[data-connection]')).toHaveText('Connected');
    return page;
}
const lobbyTab = (page) => page.locator('[data-tabs] [data-channel-key="#stalemate"]');

test('a phone sends one channel request while waiting and keeps the name visible', async ({ browser }) => {
    const sent = [];
    let release;
    const page = await guest(browser, 'PendingHost', { width: 375, height: 667 }, page =>
        page.routeWebSocket(url => url.pathname.endsWith('/lobby'), socket => {
            const server = socket.connectToServer();
            socket.onMessage(raw => {
                const frame = JSON.parse(String(raw));
                if (frame.t === 'cmd' && frame.name === 'join' && frame.args?.[0] === '#slow-channel') {
                    sent.push(frame);
                    release = () => server.send(raw);
                } else server.send(raw);
            });
        }));
    try {
        await page.locator('.phonetabs [data-show="rooms"]').tap();
        await page.getByRole('button', { name: 'Choose an activity', exact: true }).tap();
        await page.getByRole('button', { name: /^Hang Out$/ }).tap();
        const input = page.getByRole('textbox', { name: 'Room name' });
        const submit = page.getByRole('button', { name: 'Open room', exact: true });
        await input.fill('Slow-Channel');
        await submit.tap();
        await expect(submit).toBeDisabled();
        await expect(input).toHaveValue('Slow-Channel');
        await expect(page.locator('[data-channel-error]')).toHaveText('Joining…');
        await page.locator('[data-channel-form]').evaluate(form => form.requestSubmit());
        await expect.poll(() => sent.length).toBe(1);
        release();
        await expect(page.locator('[data-chat-context]')).toHaveText('#slow-channel');
        expect(sent).toHaveLength(1);
        await expect(page.getByRole('dialog', { name: 'Start a Hang Out room' })).toBeHidden();
    } finally { await page.context().close(); }
});

test('guests host named chat channels with live-only history and can hand off room controls', async ({ browser }) => {
    const host = await guest(browser, 'NightHost');
    let visitor;
    try {
        await host.fill('[data-text]', 'This lobby message predates the next visitor');
        await host.press('[data-text]', 'Enter');
        await expect(host.locator('[data-buffer]')).toContainText('predates the next visitor');
        visitor = await guest(browser, 'NightGuest');
        await expect(visitor.locator('[data-buffer]')).not.toContainText('predates the next visitor');

        await host.click('[data-start="chat"]');
        await host.fill('[data-channel-name]', '#bobross-night-owls');
        await host.locator('[data-channel-form] button[type="submit"]').click();
        await expect(host.locator('[data-channel-error]')).toContainText('starts an activity room');
        await host.fill('[data-channel-name]', '#night-owls');
        await host.locator('[data-channel-form] button[type="submit"]').click();
        await expect(host.locator('[data-chat-context]')).toHaveText('#night-owls');
        await expect(host.locator('[data-nicks]')).toContainText('@NightHost');
        await expect(host.locator('[data-roomtools]')).toBeVisible();
        await host.click('[data-roomtools]');
        await expect(host.locator('[data-palette-buttons]')).not.toContainText('Cams allowed');
        await host.click('[data-palette-close]');
        await expect(host.locator('[data-activity]')).toBeHidden();
        await expect(host.locator('[data-cam]')).toBeHidden();
        await host.fill('[data-text]', 'This room message was sent before you joined');
        await host.press('[data-text]', 'Enter');
        await expect(host.locator('[data-buffer]')).toContainText('before you joined');

        await visitor.locator('[data-roomlist] [data-room="#night-owls"]').click();
        await expect(visitor.locator('[data-chat-context]')).toHaveText('#night-owls');
        await expect(visitor.locator('[data-buffer]')).not.toContainText('before you joined');
        await expect(visitor.locator('[data-roomtools]')).toBeHidden();
        await host.fill('[data-text]', 'This message arrives while we are both here');
        await host.press('[data-text]', 'Enter');
        await expect(visitor.locator('[data-buffer]')).toContainText('while we are both here');
        await lobbyTab(visitor).click();
        await visitor.locator('[data-tabs] [data-channel-key="#night-owls"]').click();
        await expect(visitor.locator('[data-buffer]')).toContainText('while we are both here');

        await visitor.click('[data-leave]');
        await expect(visitor.locator('[data-chat-context]')).toHaveText('#lobby');
        await host.fill('[data-text]', 'This message arrives while you are away');
        await host.press('[data-text]', 'Enter');
        await expect(host.locator('[data-buffer]')).toContainText('while you are away');
        await visitor.locator('[data-roomlist] [data-room="#night-owls"]').click();
        await expect(visitor.locator('[data-chat-context]')).toHaveText('#night-owls');
        await expect(visitor.locator('[data-buffer]')).not.toContainText('while we are both here');
        await expect(visitor.locator('[data-buffer]')).not.toContainText('while you are away');

        await host.fill('[data-text]', '/op NightGuest');
        await host.press('[data-text]', 'Enter');
        await expect(visitor.locator('[data-roomtools]')).toBeVisible();
        await host.click('[data-leave]');
        await expect(visitor.locator('[data-host-status]')).toContainText('Use Host tools to manage this room.');
        await visitor.fill('[data-text]', '/topic A hangout for night owls');
        await visitor.press('[data-text]', 'Enter');
        await expect(visitor.locator('[data-topic]')).toHaveText('A hangout for night owls');

        // A refreshed client receives current topic/membership, but no previous conversation.
        await visitor.reload();
        await visitor.click('[data-enter]');
        await expect(visitor.locator('[data-connection]')).toHaveText('Connected');
        await visitor.locator('[data-roomlist] [data-room="#night-owls"]').click();
        await expect(visitor.locator('[data-topic]')).toHaveText('A hangout for night owls');
        await expect(visitor.locator('[data-roomtools]')).toBeVisible();
        await expect(visitor.locator('[data-buffer]')).not.toContainText('while you are away');
        await expect(visitor.locator('[data-buffer]')).not.toContainText('sets mode +o');
    } finally { await host.context().close(); if (visitor) await visitor.context().close(); }
});

test('a phone guest can clear a room search and join a new named chat', async ({ browser }) => {
    const host = await guest(browser, 'SearchHost');
    const visitor = await guest(browser, 'SearchGuest', { width: 375, height: 667 });
    try {
        await host.click('[data-start="chat"]');
        const name = host.getByLabel('Room name');
        await name.fill('#n');
        await name.press('Enter');
        await expect(host.locator('[data-channel-error]')).toContainText('Use 2–30 letters');
        await expect(name).toHaveAttribute('aria-invalid', 'true');
        await name.fill('#lobby');
        await name.press('Enter');
        await expect(host.locator('[data-channel-error]')).toHaveText('That name is used for the shared lobby. Choose a different name.');
        await expect(name).toBeFocused();
        await expect(host.locator('[data-chat-context]')).toHaveText('#lobby');
        await name.fill('#night-owls');
        await expect(host.locator('[data-channel-error]')).toBeEmpty();
        await expect(name).not.toHaveAttribute('aria-invalid');
        await name.press('Enter');
        await expect(host.locator('[data-chat-context]')).toHaveText('#night-owls');

        await visitor.locator('.phonetabs [data-show="rooms"]').click();
        const search = visitor.getByRole('searchbox', { name: 'Find a room' });
        const card = visitor.locator('[data-roomlist] [data-room="#night-owls"]');
        await expect(card).toBeVisible();
        const clear = visitor.getByRole('button', { name: 'Clear search', exact: true });
        await search.fill('night-owls');
        await expect(card).toBeVisible();
        await expect(clear).toBeVisible();
        await clear.click();
        await expect(search).toHaveValue('');
        await expect(search).toBeFocused();

        await search.fill('night-owks');
        await expect(visitor.locator('[data-room-empty-message]')).toHaveText('No rooms match your search.');
        await clear.click();
        await expect(search).toHaveValue('');
        await expect(search).toBeFocused();
        await expect(clear).toBeHidden();
        await card.focus();
        await card.press('Enter');
        await expect(visitor.locator('[data-chat-context]')).toHaveText('#night-owls');
        const roomTab = visitor.getByRole('tab', { name: '#night-owls', exact: true });
        await expect(roomTab).toBeFocused();
        await visitor.locator('.phonetabs [data-show="rooms"]').click();
        await card.focus();
        await card.press('Enter');
        await expect(roomTab).toBeFocused();
        await visitor.getByRole('textbox', { name: 'Message', exact: true }).fill('Found you!');
        await visitor.getByRole('button', { name: 'Send', exact: true }).click();
        await expect(host.getByRole('log', { name: 'Conversation' })).toContainText('Found you!');
    } finally {
        await Promise.all([host.context().close(), visitor.context().close()]);
    }
});

test('IRC conversation leads into an existing room; drafts and mentions survive channel switches', async ({ browser }) => {
    const host = await guest(browser, 'DoodleHost');
    const visitor = await guest(browser, 'RiffGuest');
    try {
        await expect(visitor.locator('[data-presence-title]')).toContainText('other visitor');
        await expect(visitor.locator('[data-quiet-prompt]')).toHaveCount(0);
        await expect(visitor.locator('[data-creation]')).toBeHidden();
        await expect(visitor.locator('[data-gathering-activity]')).toContainText('Nothing scheduled yet');
        await visitor.fill('[data-text]', 'Hey everyone, I’m new here. ');
        await expect(visitor.locator('[data-text]')).toHaveValue('Hey everyone, I’m new here. ');
        await expect(host.locator('[data-buffer]')).not.toContainText('Hey everyone, I’m new here.');
        await host.click('[data-start="bobross"]');
        await expect(host.locator('[data-act-video]')).toBeVisible();
        const roomName = await host.evaluate(() => window.__lobby.active);
        const card = visitor.locator('[data-roomlist] button').filter({ hasText: roomName });
        await expect(card).toContainText('1/8 here');
        await expect(card).toContainText('Join room');
        await card.click();
        await expect(visitor.locator('[data-act-video]')).toBeVisible();
        await expect(visitor.locator('[data-text]')).toHaveValue('');
        await visitor.fill('[data-text]', 'A drawing idea I haven’t sent yet');
        await lobbyTab(visitor).click();
        await expect(visitor.locator('[data-text]')).toHaveValue('Hey everyone, I’m new here. ');
        await expect(visitor.locator('[data-lobby-welcome]')).toHaveCount(0);
        await lobbyTab(visitor).focus();
        await host.fill('[data-text]', 'RiffGuest, let’s draw a tiny monster');
        await host.press('[data-text]', 'Enter');
        const roomTab = visitor.locator('[data-tabs] button').filter({ hasText: roomName });
        await expect(roomTab).toContainText('@you');
        await expect(lobbyTab(visitor)).toBeFocused();
        await expect(visitor).toHaveTitle(/^\(1\)/);
        await roomTab.click();
        await expect(visitor.locator('[data-text]')).toHaveValue('A drawing idea I haven’t sent yet');
        await expect(visitor.locator('[data-buffer] .mention')).toContainText('tiny monster');
        await expect(visitor).toHaveTitle('#lobby · Hang Out');
        await expect(visitor.locator('[data-cam]')).toHaveAttribute('aria-pressed', 'false');
        await expect(visitor.locator('[data-lobby-welcome]')).toHaveCount(0);
    } finally { await host.context().close(); await visitor.context().close(); }
});

test('offline sends keep the draft; reconnect clears stale membership and preserves PM preference', async ({ browser }) => {
    const page = await guest(browser, 'ReturnGuest');
    try {
        await page.check('[data-pm-off]');
        await expect(page.locator('[data-toast]')).toContainText('off');
        await page.click('[data-start="bobross"]');
        await expect(page.locator('[data-act-video]')).toBeVisible();
        const oldRoom = await page.evaluate(() => window.__lobby.active);
        await page.fill('[data-text]', 'This idea must not disappear');
        await page.evaluate(() => window.__lobby.ws.close(1000));
        await expect(page.locator('[data-connection]')).toHaveText('Offline');
        await expect(page.locator('[data-presence-title]')).toHaveText('The lobby is offline');
        await expect(page.locator('[data-lobby-count]')).toHaveText('Main conversation');
        await expect(page.locator('[data-presence-detail]')).toContainText('not an empty room');
        await expect(page.locator('[data-presence-title]')).not.toContainText('quiet');
        await expect(page.locator('[data-gathering]')).toBeHidden();
        await expect(page.locator('[data-quiet-prompt]')).toHaveCount(0);
        await expect(page.locator('[data-network-note]')).toContainText('Your draft stays here until you reconnect');
        await expect(page.locator('[data-send]')).toBeDisabled();
        await page.locator('[data-say]').evaluate((form) => form.requestSubmit());
        await expect(page.locator('[data-text]')).toHaveValue('This idea must not disappear');
        await page.click('[data-reconnect]');
        await expect(page.locator('[data-connection]')).toHaveText('Connected');
        await expect(page.locator('[data-nicks]')).toContainText('ReturnGuest');
        await expect(page.locator('[data-lobby-count]')).toHaveText('1 here · chat');
        await expect(page.locator('[data-tabs] button')).toHaveCount(1);
        await expect(page.locator('[data-pm-off]')).toBeChecked();
        await expect(page.locator('[data-toast]')).toContainText('off');
        const room = page.locator('[data-roomlist] button').filter({ hasText: oldRoom });
        await expect(room).toContainText('No one here yet');
        await room.click();
        await expect(page.locator('[data-text]')).toHaveValue('This idea must not disappear');
        await expect(page.locator('[data-cam]')).toHaveAttribute('aria-pressed', 'false');
    } finally { await page.context().close(); }
});

test('a quiet visit shows no invented gathering and leaves the chat ready to type', async ({ browser }) => {
    const page = await guest(browser, 'QuietGuest');
    try {
        await expect(page.locator('[data-presence-title]')).toHaveText('It is quiet in #lobby');
        await expect(page.locator('[data-lobby-count]')).toHaveText('1 here · chat');
        await expect(page.locator('[data-lobby-welcome]')).toHaveCount(0);
        await expect(page.locator('[data-gathering-activity]')).toContainText('Nothing scheduled yet');
        await expect(page.locator('[data-presence-detail]')).not.toContainText('band is here');
        await expect(page.locator('[data-gathering-activity]')).toContainText('Anyone can host; no band member needs to be here');
        await expect(page.locator('[data-gathering-when]')).toBeEmpty();
        await expect(page.locator('[data-gathering-save]')).toBeHidden();
        await expect(page.locator('[data-creation-detail]')).toContainText('No past creations shared yet');
        await expect(page.locator('[data-text]')).toBeEmpty();
        await page.fill('[data-text]', 'One line is enough, and no gear is needed: what should we make together? ');
        await expect(page.locator('[data-text]')).toHaveValue('One line is enough, and no gear is needed: what should we make together? ');
        await expect(page.locator('[data-buffer]')).not.toContainText('no gear is needed');
    } finally { await page.context().close(); }
});

test('phone chat, room discovery and composer fit without horizontal scrolling', async ({ browser }) => {
    const page = await guest(browser, 'PocketGuest', { width: 375, height: 667 });
    try {
        await expect(page.getByRole('region', { name: 'Conversation starters' })).toHaveCount(0);
        await expect(page.locator('[data-text]')).toBeInViewport();
        await expect(page.locator('[data-send]')).toBeInViewport();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
        await page.click('[data-show="rooms"]');
        await expect(page.locator('[data-lobby-home]')).toBeVisible();
        await expect(page.locator('[data-start="bobross"]')).toBeVisible();
        await expect(page.locator('[data-start="art"]')).toHaveCount(0);
        await page.click('[data-lobby-home]');
        await expect(page.locator('[data-text]')).toBeInViewport();
        await page.fill('[data-text]', 'What’s everyone making or working on? ');
        await expect(page.locator('[data-text]')).toHaveValue('What’s everyone making or working on? ');
        await page.locator('[data-send]').tap();
        await expect(page.locator('[data-buffer]')).toContainText('What’s everyone making or working on?');
        await expect(page.locator('[data-text]')).toBeEmpty();
    } finally { await page.context().close(); }
});

test('phone room creation keeps the name and shows a server rejection inside the dialog', async ({ browser }) => {
    const page = await guest(browser, 'PhoneHost', { width: 375, height: 667 });
    try {
        await page.click('[data-show="rooms"]');
        await page.click('[data-start="chat"]');
        await page.fill('[data-channel-name]', '#first-chat');
        await page.locator('[data-channel-form] button[type="submit"]').click();
        await expect(page.locator('[data-chat-context]')).toHaveText('#first-chat');
        await expect(page.locator('[data-channel-dialog]')).toBeHidden();
        await page.click('[data-show="rooms"]');
        await page.click('[data-start="chat"]');
        await page.fill('[data-channel-name]', '#f468abxc9a4f0');
        await page.locator('[data-channel-form] button[type="submit"]').click();
        await expect(page.locator('[data-channel-dialog]')).toBeVisible();
        await expect(page.locator('[data-channel-error]')).toContainText('Pick another room name.');
        await expect(page.locator('[data-channel-name]')).toHaveValue('#f468abxc9a4f0');
        await expect(page.locator('[data-channel-error]')).toBeInViewport();
        await expect(page.locator('[data-channel-cancel]')).toBeInViewport();
        await page.click('[data-channel-cancel]');
        await expect(page.locator('[data-start="chat"]')).toBeFocused();
        await page.click('[data-start="chat"]');
        await page.fill('[data-channel-name]', '#first-chat');
        await page.locator('[data-channel-form] button[type="submit"]').click();
        await expect(page.locator('[data-channel-dialog]')).toBeHidden();
        await expect(page.locator('[data-chat-context]')).toHaveText('#first-chat');
        await expect(page.locator('[data-text]')).toBeInViewport();
    } finally { await page.context().close(); }
});

test('a rate-limited channel opens on retry without asking for its name again', async ({ browser }) => {
    const room = '#quick-retry';
    let requests = 0;
    const page = await guest(browser, 'RetryHost', { width: 375, height: 667 }, page =>
        page.routeWebSocket(url => url.pathname.endsWith('/lobby'), socket => {
            const server = socket.connectToServer();
            socket.onMessage(raw => {
                const frame = JSON.parse(String(raw));
                if (frame.t === 'cmd' && frame.name === 'join' && frame.args?.[0] === room && ++requests === 1) {
                    socket.send(JSON.stringify({ t: 'rate-limit', scope: 'command', retryAfter: 1,
                        text: 'Please wait 1s before trying again.' }));
                } else server.send(raw);
            });
        }));
    try {
        await page.getByRole('button', { name: /Activities/ }).tap();
        await page.getByRole('button', { name: /^Hang Out$/ }).tap();
        const input = page.getByRole('textbox', { name: 'Room name' });
        const open = page.getByRole('button', { name: 'Open room', exact: true });
        await input.fill(room);
        await open.tap();
        await expect(page.locator('[data-channel-error]')).toHaveText('Please wait 1s before trying again.');
        await expect(input).toHaveValue(room);
        await expect(input).not.toHaveAttribute('aria-invalid', 'true');
        await expect(input).toBeFocused();
        await expect(open).toBeEnabled();
        await open.tap();
        await expect(page.locator('[data-chat-context]')).toHaveText(room);
        expect(requests).toBe(2);
    } finally { await page.context().close(); }
});

test('phone activity setup moves focus to the room and explains a refused Game Night', async ({ browser }) => {
    let deliverResult;
    const page = await guest(browser, 'ActivityGuest', { width: 375, height: 667 }, page =>
        page.routeWebSocket(url => url.pathname.endsWith('/lobby'), socket => {
            const server = socket.connectToServer();
            socket.onMessage(raw => {
                const frame = JSON.parse(String(raw));
                if (frame.t !== 'cmd' || frame.name !== 'gameopen') return server.send(raw);
                deliverResult = () => socket.send(JSON.stringify({
                    t: 'game-room-open', request: frame.args[0], ok: false,
                    reason: 'Shield is on, so new rooms are paused. Try again later.'
                }));
            });
        }));
    try {
        const rooms = page.locator('.phonetabs [data-show="rooms"]');
        const paint = page.getByRole('button', { name: /^Paint along/ });
        await rooms.tap();
        await paint.focus();
        await paint.press('Enter');
        await expect(page.locator('[data-act-video]')).toBeVisible();
        await expect(page.getByRole('tab', { selected: true })).toBeFocused();

        await rooms.tap();
        const games = page.getByRole('region', { name: 'Games', exact: true });
        const solo = games.getByRole('button', { name: 'Single player', exact: true });
        const playTogether = games.getByRole('button', { name: 'Multiplayer', exact: true });
        await expect(solo).toBeInViewport({ ratio: 1 });
        await expect(playTogether).toBeInViewport({ ratio: 1 });
        await solo.tap();
        const picker = page.getByRole('region', { name: 'Single-player games' });
        await expect(picker).toBeVisible();
        await expect(picker.getByRole('link')).toHaveCount(9);
        await expect(picker.getByRole('link', { name: 'Turdanoid', exact: true })).toHaveAttribute('href', 'https://stalemate.band/play/TurdAnoid.html');
        await picker.getByRole('button', { name: 'Close single-player games' }).tap();
        await expect(picker).toBeHidden();
        await expect(solo).toBeFocused();
        await playTogether.tap();
        const status = page.locator('[data-game-start-status]');
        await expect(status).toHaveText('Opening Game Night…');
        await expect(playTogether).toBeDisabled();
        await expect.poll(() => typeof deliverResult).toBe('function');
        deliverResult();
        await expect(status).toHaveText('Shield is on, so new rooms are paused. Try again later.');
        await expect(status).toBeInViewport();
        await expect(page.locator('[data-toast]')).toBeHidden();
        await expect(playTogether).toBeEnabled();
        await expect(page.locator('[data-game-night]')).toBeHidden();
    } finally { await page.context().close(); }
});

test('a fresh guest challenge is used on every socket admission and can be shown on reconnect', async ({ page }) => {
    const tokens = [];
    page.on('websocket', (ws) => tokens.push(new URL(ws.url()).searchParams.get('ts')));
    await page.route(`**${ROOT}*`, async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace('name="hangout-turnstile" content=""', 'name="hangout-turnstile" content="test-site-key"') });
    });
    await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js*', (route) => route.fulfill({
        contentType: 'application/javascript',
        body: `let cb, n=0; window.turnstile={render(el,opts){cb=opts.callback;setTimeout(()=>cb('test-'+(++n)),30);return 1}, reset(){setTimeout(()=>cb('test-'+(++n)),100)}};window.__tsReady();`
    }));
    await page.goto(url());
    await page.fill('[data-nick]', 'ChallengeGuest');
    await page.click('[data-enter]');
    await expect(page.locator('[data-connection]')).toHaveText('Connected');
    await page.evaluate(() => window.__lobby.ws.close(1000));
    await expect(page.locator('[data-connection]')).toHaveText('Offline');
    await page.click('[data-reconnect]');
    await expect(page.locator('[data-guest-check]')).toBeVisible();
    await expect(page.locator('[data-connection]')).toHaveText('Connected');
    expect(tokens).toEqual(['test-1', 'test-2']);
    await expect(page.locator('[data-guest-check]')).toBeHidden();
});

test('a stalled guest-check script recovers to a retryable entry state', async ({ page }) => {
    await page.route(`**${ROOT}*`, async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace('name="hangout-turnstile" content=""', 'name="hangout-turnstile" content="test-site-key"') });
    });
    // The API loads but its onload callback never arrives: exercise the bounded load wait.
    await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js*', (route) => route.fulfill({ contentType: 'application/javascript', body: '/* deliberately no callback */' }));
    await page.goto(url());
    await page.clock.install();
    await page.fill('[data-nick]', 'PatientGuest');
    await page.click('[data-enter]');
    await page.clock.fastForward(21000);
    await expect(page.locator('[data-connection]')).toHaveText('Offline');
    await expect(page.locator('[data-enter]')).toBeEnabled();
    await expect(page.locator('[data-gate-status]')).toContainText('couldn’t finish');
});

test('reading older chat stays put until the guest chooses to jump to new messages', async ({ browser }) => {
    const writer = await guest(browser, 'StoryWriter');
    const reader = await guest(browser, 'StoryReader', { width: 375, height: 667 });
    try {
        const paragraphs = [
            'The first drawing could be a crooked little house with a rooftop garden. A tiny bird keeps stealing all the seeds. We could each add one unexpected detail, a window, a plant, a strange door or a hand painted sign. Nobody needs to be good at drawing; a wobbly line can become part of the story.',
            'The second drawing could take that same bird out for a nighttime adventure. It visits an empty train station and meets a friendly moth. One person could draw the sky while someone else works on the station. I would love to try telling a little story together without planning every part first.',
            'For the last scene, the bird finally returns the missing seeds. There is a new tree next to the little house and a bench where the moth can rest. Someone could write a short caption or invent a name for the garden. We can leave a bit of blank canvas for the next person who wants to join in.'
        ];
        for (const text of paragraphs) {
            await writer.fill('[data-text]', text);
            await writer.press('[data-text]', 'Enter');
            await expect(reader.locator('[data-buffer]')).toContainText(text);
            await writer.waitForTimeout(3100); // Respect the unchanged three-second server slow mode.
        }
        const buffer = reader.locator('[data-buffer]');
        await expect(buffer).toHaveAttribute('tabindex', '0');
        const before = await buffer.evaluate(el => el.scrollTop);
        expect(before).toBeGreaterThan(0);
        await buffer.press('PageUp');
        await expect.poll(() => buffer.evaluate(el => el.scrollTop)).toBeLessThan(before);
        await buffer.press('Home');
        await expect.poll(() => buffer.evaluate(el => el.scrollTop)).toBe(0);
        const jump = reader.locator('[data-new-messages]');
        await expect(jump).toHaveAccessibleName('Jump to latest');
        expect((await jump.boundingBox()).height).toBeGreaterThanOrEqual(44);
        await reader.fill('[data-text]', 'My unfinished reply');
        await writer.fill('[data-text]', 'Who wants to add a name for our little garden?');
        await writer.press('[data-text]', 'Enter');
        await expect(reader.locator('[data-new-messages]')).toBeVisible();
        expect(await buffer.evaluate((el) => el.scrollTop)).toBe(0);
        await expect(jump).toHaveAccessibleName(/1 new message/);
        await jump.press('Enter');
        await expect(buffer).toBeFocused();
        await expect(reader.locator('[data-text]')).toHaveValue('My unfinished reply');
        await expect(reader.locator('[data-new-messages]')).toBeHidden();
        expect(await buffer.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(3);

        await buffer.evaluate((el) => { el.scrollTop = 0; });
        await expect(jump).toBeVisible();
        await jump.click();
        await expect(jump).toBeHidden();
        await buffer.evaluate(el => { el.scrollTop = 0; });
        const ownMessage = 'I can help name the garden.';
        await reader.fill('[data-text]', ownMessage);
        await reader.press('[data-text]', 'Enter');
        await expect(buffer.getByText(ownMessage)).toBeInViewport();
        await expect(reader.locator('[data-new-messages]')).toBeHidden();
    } finally { await writer.context().close(); await reader.context().close(); }
});

test('a draft returns to the same room but stays out of a recreated room with the same name', async ({ browser }) => {
    const host = await guest(browser, 'OriginalHost');
    let visitor, newHost;
    const name = '#rehearsal-notes';
    const composer = page => page.locator('[data-text]');
    const context = page => page.locator('[data-chat-context]');
    const roomCard = page => page.locator('[data-roomlist] button').filter({ hasText: name });
    async function hostRoom(page) {
        await composer(page).fill('/join ' + name);
        await composer(page).press('Enter');
        await expect(context(page)).toHaveText(name);
    }
    try {
        await hostRoom(host);
        visitor = await guest(browser, 'DraftGuest');
        await composer(visitor).fill('Draft for the lobby');
        await roomCard(visitor).click();
        await expect(context(visitor)).toHaveText(name);
        await composer(visitor).fill('Draft for the original room');
        await visitor.locator('[data-leave]').click();
        await expect(context(visitor)).toHaveText('#lobby');
        await expect(composer(visitor)).toHaveValue('Draft for the lobby');
        await roomCard(visitor).click();
        await expect(context(visitor)).toHaveText(name);
        await expect(composer(visitor)).toHaveValue('Draft for the original room');

        await composer(host).fill('/close');
        await composer(host).press('Enter');
        await expect(context(visitor)).toHaveText('#lobby');
        await expect(roomCard(visitor)).toHaveCount(0);
        await expect(composer(visitor)).toHaveValue('Draft for the lobby');
        newHost = await guest(browser, 'NewHost');
        await hostRoom(newHost);
        await roomCard(visitor).click();
        await expect(context(visitor)).toHaveText(name);
        await expect(composer(visitor)).toHaveValue('');
        await expect(visitor.locator('[data-buffer]')).not.toContainText('Draft for the original room');
    } finally {
        await newHost?.context().close();
        await visitor?.context().close();
        await host.context().close();
    }
});
