const { randomUUID } = require('node:crypto');
const { test, expect } = require('@playwright/test');
const { hangoutRelayWsBase } = require('../../scripts/lib/e2e-test-server.cjs');

async function enter(page, baseURL, nickname = 'WorkspaceFan', lane = `workspace-${randomUUID()}`) {
    const relay = hangoutRelayWsBase(baseURL, lane);
    await page.goto(`/r/45662413410ed051/lobby/?preview=local-preview-key-0001&relay=${encodeURIComponent(relay)}`);
    await page.fill('[data-nick]', nickname);
    await page.click('[data-enter]');
    await expect(page.locator('[data-connection]')).toHaveText('Connected');
}

test('Browse open rooms takes a returning phone guest to the active rooms', async ({ page, browser, baseURL }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const lane = `workspace-open-rooms-${randomUUID()}`;
    const host = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
        await enter(host, baseURL, 'DirectoryHost', lane);
        await host.getByRole('button', { name: 'Hang Out', exact: true }).click();
        await host.getByRole('textbox', { name: 'Room name' }).fill('open-tonight');
        await host.getByRole('button', { name: 'Open room', exact: true }).click();
        await expect(host.locator('[data-chat-context]')).toHaveText('#open-tonight');

        await enter(page, baseURL, 'DirectoryGuest', lane);
        const activities = page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /Activities/ });
        const rooms = page.getByRole('complementary', { name: 'Rooms', exact: true });
        const directory = rooms.getByRole('combobox', { name: 'Room directory' });
        const search = rooms.getByRole('searchbox', { name: 'Find a room' });
        const heading = rooms.getByRole('heading', { name: /^Room directory/ });
        const openRoom = rooms.locator('[data-room="#open-tonight"]');
        await activities.click();
        await expect(openRoom).toBeVisible();
        await directory.selectOption('registered');
        await search.fill('old meetup');
        await expect(rooms.getByText('No rooms match your search.')).toBeVisible();

        await activities.click();
        await rooms.getByRole('button', { name: 'Browse open rooms' }).click();
        await expect(heading).toBeFocused();
        await expect(heading).toBeInViewport({ ratio: 1 });
        await expect(directory).toHaveValue('active');
        await expect(search).toHaveValue('');
        await expect(openRoom).toBeInViewport();
        await openRoom.click();
        await expect(page.locator('[data-chat-context]')).toHaveText('#open-tonight');
    } finally {
        await host.close();
    }
});

test('a live room update does not swallow a guest’s click on that room', async ({ page, browser, baseURL }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const lane = `workspace-room-update-${randomUUID()}`;
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
        const host = await context.newPage();
        await enter(host, baseURL, 'LiveRoomHost', lane);
        await host.getByRole('button', { name: 'Hang Out', exact: true }).click();
        await host.getByRole('textbox', { name: 'Room name' }).fill('live-room');
        await host.getByRole('button', { name: 'Open room', exact: true }).click();
        await expect(host.locator('[data-chat-context]')).toHaveText('#live-room');

        const peer = await context.newPage();
        await enter(peer, baseURL, 'LiveRoomPeer', lane);
        await enter(page, baseURL, 'LiveRoomGuest', lane);
        const room = page.locator('[data-roomlist] [data-room="#live-room"]');
        await expect(room).toContainText(/1\/\d+ here/);
        const details = room.locator('span').first();
        await details.scrollIntoViewIfNeeded();
        const { x, y, width, height } = await details.boundingBox();
        await page.mouse.move(x + width / 2, y + height / 2);
        await page.mouse.down();
        await peer.locator('[data-roomlist] [data-room="#live-room"]').evaluate(button => button.click());
        await expect(peer.locator('[data-chat-context]')).toHaveText('#live-room');
        await expect(room).toContainText(/2\/\d+ here/);
        await page.mouse.up();
        await expect(page.locator('[data-chat-context]')).toHaveText('#live-room');
    } finally {
        await context.close();
    }
});

test('a live People update preserves a press on the same person', async ({ page, browser, baseURL }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const lane = `workspace-person-update-${randomUUID()}`;
    const peer = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
        await enter(page, baseURL, 'PeopleReader', lane);
        await enter(peer, baseURL, 'PeoplePeer', lane);
        const person = page.locator('[data-nicks] button.nick').filter({ hasText: 'PeoplePeer' });
        await expect(person).toBeEnabled();
        await peer.getByRole('textbox', { name: 'Message', exact: true }).fill('/away Back in a minute');
        await person.scrollIntoViewIfNeeded();
        const { x, y, width, height } = await person.boundingBox();
        await page.mouse.move(x + width / 2, y + height / 2);
        await page.mouse.down();
        await peer.locator('[data-send]').evaluate(button => button.click());
        await expect(person).toHaveText('PeoplePeer 💤');
        await page.mouse.up();
        await expect(page.getByRole('dialog', { name: 'PeoplePeer', exact: true })).toBeVisible();
    } finally {
        await peer.close();
    }
});

test('lobby keeps live names beside desktop chat and above phone chat', async ({ page, browser, baseURL }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const lane = `workspace-roster-${randomUUID()}`;
    const context = await browser.newContext();
    try {
        await enter(page, baseURL, 'RosterHost', lane);
        const peer = await context.newPage();
        await enter(peer, baseURL, 'RosterFriend', lane);

        const sidebar = page.getByRole('complementary', { name: 'People', exact: true });
        const roster = sidebar.getByRole('list', { name: 'Room participants' });
        await expect(roster).toContainText('RosterFriend');
        await expect(sidebar.locator('[data-people-count]')).toHaveText('2 here');
        const chat = page.getByRole('region', { name: 'Chat', exact: true });
        const sidebarBounds = await sidebar.boundingBox(), chatBounds = await chat.boundingBox();
        expect(sidebarBounds.x).toBeGreaterThanOrEqual(chatBounds.x + chatBounds.width);
        const shortcut = page.getByRole('button', { name: 'People · 2 in #lobby', exact: true });
        const inline = page.getByRole('list', { name: 'People in this channel', exact: true });
        await expect(shortcut).toBeHidden();
        for (const width of [320, 375]) {
            await page.setViewportSize({ width, height: 667 });
            await expect(shortcut).toBeInViewport({ ratio: 1 });
            for (const name of ['RosterHost', 'RosterFriend']) {
                await expect(inline.getByText(name, { exact: true })).toBeInViewport({ ratio: 1 });
            }
            const listBounds = await inline.boundingBox();
            const tabsBounds = await page.getByRole('tablist').boundingBox();
            const conversation = await page.getByRole('log', { name: 'Conversation' }).boundingBox();
            expect(listBounds.y).toBeGreaterThanOrEqual(tabsBounds.y + tabsBounds.height);
            expect(listBounds.y + listBounds.height).toBeLessThanOrEqual(conversation.y);
            await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeInViewport({ ratio: 1 });
        }
        await shortcut.click();
        await expect(sidebar.getByRole('heading', { name: 'People', exact: true })).toBeFocused();
        await expect(roster).toContainText('RosterFriend');
        await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Chat' }).click();
        await peer.close();
        await expect(page.getByRole('button', { name: 'People · 1 in #lobby', exact: true })).toBeInViewport({ ratio: 1 });
        await expect(inline.getByText('RosterHost', { exact: true })).toBeInViewport({ ratio: 1 });
        await expect(inline.getByText('RosterFriend', { exact: true })).toHaveCount(0);
        await expect(shortcut).toBeHidden();
    } finally {
        await context.close();
    }
});

test('a crowded phone roster scrolls by keyboard and starts at the first name when changing rooms', async ({ page, browser, baseURL }) => {
    await page.setViewportSize({ width: 320, height: 667 });
    const lane = `workspace-crowded-roster-${randomUUID()}`;
    const context = await browser.newContext();
    try {
        await enter(page, baseURL, 'AveryWithALongName', lane);
        const names = ['BrookWithALongName', 'CaseyWithALongName', 'DrewWithALongName', 'ElliotWithALongName'];
        const peers = await Promise.all(names.map(() => context.newPage()));
        await Promise.all(peers.map((peer, index) => enter(peer, baseURL, names[index], lane)));
        const navigation = page.getByRole('navigation', { name: 'Sections' });
        await navigation.getByRole('button', { name: /Activities/ }).click();
        await page.getByRole('button', { name: 'Hang Out', exact: true }).click();
        await page.getByRole('textbox', { name: 'Room name' }).fill('crowded-room');
        await page.getByRole('button', { name: 'Open room', exact: true }).click();
        await expect(page.locator('[data-chat-context]')).toHaveText('#crowded-room');
        await Promise.all(peers.slice(0, 3).map(async peer => {
            await peer.locator('[data-roomlist] [data-room="#crowded-room"]').click();
            await expect(peer.locator('[data-chat-context]')).toHaveText('#crowded-room');
        }));

        const list = page.getByRole('list', { name: 'People in this channel', exact: true });
        const first = list.getByText('AveryWithALongName', { exact: true });
        await expect(list.getByRole('listitem')).toHaveCount(4);
        await expect(first).toBeInViewport({ ratio: 1 });
        await list.focus();
        await page.keyboard.press('ArrowRight');
        await expect.poll(() => list.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
        await page.setViewportSize({ width: 667, height: 320 });
        await expect(list).toBeFocused();
        await expect(page.locator('[data-send]')).toBeInViewport({ ratio: 1 });
        await page.setViewportSize({ width: 320, height: 667 });
        await list.evaluate(element => { element.scrollLeft = element.scrollWidth; });
        await expect(first).not.toBeInViewport();

        await page.getByRole('tab', { name: '#lobby', exact: true }).click();
        await expect(list.getByRole('listitem')).toHaveCount(5);
        await expect(first).toBeInViewport({ ratio: 1 });
        await expect(page.getByRole('button', { name: /^People · 5/ })).toBeInViewport({ ratio: 1 });
    } finally {
        await context.close();
    }
});

for (const width of [375, 1280]) test(`lobby roster clears stale names and recovers after reconnect at ${width}px`, async ({ page, browser, baseURL }) => {
    await page.setViewportSize({ width, height: 740 });
    const lane = `workspace-roster-reconnect-${randomUUID()}`;
    const context = await browser.newContext();
    try {
        await enter(page, baseURL, 'ReconnectHost', lane);
        const peer = await context.newPage();
        await enter(peer, baseURL, 'ReconnectFriend', lane);
        const sidebar = page.getByRole('complementary', { name: 'People', exact: true });
        const composer = page.getByRole('textbox', { name: 'Message', exact: true });
        await composer.fill('Keep my draft through reconnect');
        const shortcut = page.locator('[data-channel-roster-open]');
        if (width < 900) {
            await expect(page.locator('[data-channel-roster-names]')).toContainText('ReconnectFriend');
            await shortcut.click();
        }
        const participant = sidebar.getByRole('button', { name: 'ReconnectFriend' });
        await participant.focus();
        await expect(participant).toBeFocused();

        await page.evaluate(() => window.__lobby.ws.close(1000));
        await expect(page.locator('[data-connection]')).toHaveText('Offline');
        await expect(participant).toHaveCount(0);
        await expect(sidebar.locator('[data-people-count]')).toBeHidden();
        await expect(sidebar.getByRole('status')).toHaveText('People will appear when you’re connected.');
        await expect(sidebar.getByRole('heading', { name: 'People', exact: true })).toBeFocused();
        await expect(shortcut).toBeHidden();
        await peer.close();

        await page.getByRole('button', { name: 'Try again', exact: true }).click();
        await expect(page.locator('[data-connection]')).toHaveText('Connected');
        await expect(participant).toHaveCount(0);
        await expect(sidebar.getByRole('status')).toBeHidden();
        await expect(composer).toHaveValue('Keep my draft through reconnect');
        if (width < 900) await expect(shortcut).toHaveAccessibleName('People · 1 in #lobby');
        else await expect(sidebar.locator('[data-people-count]')).toHaveText('1 here');
    } finally {
        await context.close();
    }
});

for (const [width, height] of [[1024, 768], [1440, 900], [1920, 1080], [375, 812], [390, 844]]) {
    test(`workspace fills ${width}x${height} and keeps the composer visible`, async ({ page, baseURL }, testInfo) => {
        await page.setViewportSize({ width, height });
        await enter(page, baseURL);
        const app = await page.locator('[data-app]').boundingBox();
        expect(app.x).toBe(0);
        expect(Math.abs(app.width - width)).toBeLessThanOrEqual(1);
        expect(Math.abs(app.y + app.height - height)).toBeLessThanOrEqual(1);
        const send = await page.locator('[data-send]').boundingBox();
        expect(send.x).toBeGreaterThanOrEqual(0);
        expect(send.x + send.width).toBeLessThanOrEqual(width);
        expect(send.y + send.height).toBeLessThanOrEqual(height);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        if (width > 900) {
            await expect(page.locator('[data-pane="rooms"]')).toBeVisible();
            await expect(page.locator('[data-pane="people"]')).toBeVisible();
            const chat = await page.locator('[data-pane="chat"]').boundingBox();
            const buffer = await page.locator('[data-buffer]').boundingBox();
            expect(chat.width).toBeGreaterThan(width * 0.58);
            expect(buffer.height).toBeGreaterThan(height * 0.35);
        } else {
            expect(await page.locator('[data-text]').evaluate(el => getComputedStyle(el).fontSize)).toBe('16px');
        }
        await page.screenshot({ path: testInfo.outputPath(`workspace-${width}x${height}.png`), animations: 'disabled' });
    });
}

test('fullscreen rejection gives recovery and preserves the unsent message', async ({ page, baseURL }) => {
    await page.addInitScript(() => {
        Object.defineProperty(document, 'fullscreenEnabled', { value: true });
        // Init scripts run before documentElement exists. Patch the prototype
        // so this fixture actually exercises denial instead of entering fullscreen.
        Element.prototype.requestFullscreen = async () => { throw new DOMException('Denied by browser policy', 'NotAllowedError'); };
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await enter(page, baseURL);
    await page.fill('[data-text]', 'An unsent draft');
    await page.locator('[data-fullscreen]').click();
    await expect(page.locator('[data-toast]')).toHaveText('Full screen is unavailable here. You can keep chatting in this window.');
    await expect(page.locator('[data-fullscreen]')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('[data-text]')).toHaveValue('An unsent draft');
    await expect(page.locator('[data-connection]')).toHaveText('Connected');
    expect(errors).toEqual([]);
});

test('fullscreen uses the browser API when available and reflects exit', async ({ page, baseURL }) => {
    await enter(page, baseURL);
    const supported = await page.evaluate(() => Boolean(document.fullscreenEnabled && document.documentElement.requestFullscreen));
    const button = page.locator('[data-fullscreen]');
    if (!supported) {
        await expect(button).toBeHidden();
        return; // Qualifies the unsupported UI, not a fullscreen success.
    }
    await page.fill('[data-text]', 'Keep this draft through fullscreen');
    await button.click();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === document.documentElement)).toBe(true);
    await expect(button).toHaveText('Exit full screen');
    await button.click();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
    await expect(button).toHaveText('Full screen');
    await expect(page.locator('[data-text]')).toHaveValue('Keep this draft through fullscreen');
});

for (const [via, band, home] of [
    ['stalemate', 'Stalemate', 'https://stalemate.band/'],
    ['rad-dad', 'Rad Dad', 'https://raddadband.com/']
]) test(band + ' open Hang Out keeps the band return and fullscreen controls reachable across rotation', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.addInitScript(() => {
        // Exercise the full toolbar even in engines that hide native fullscreen.
        Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true });
        if (!Element.prototype.requestFullscreen) Element.prototype.requestFullscreen = () => Promise.resolve();
    });
    const path = '/r/45662413410ed051/lobby/';
    await page.route(url => url.pathname === path, async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace('<head>', '<head><script src="/beta/bootstrap.js"></script>') });
    });
    await page.route('**/beta/bootstrap.js', route => route.fulfill({
        contentType: 'text/javascript', body: 'window.HangoutBootstrap={openDemo:true};'
    }));
    const { createLobby } = await import('../../hangout-worker/src/lobby-core.mjs');
    await page.routeWebSocket(url => url.pathname.endsWith('/lobby'), socket => {
        const engine = createLobby({ openRooms: true, send: (_id, frame) => socket.send(JSON.stringify(frame)) });
        socket.onMessage(raw => engine.message('compact-guest', String(raw)));
        socket.onClose(() => engine.disconnect('compact-guest'));
        engine.connect({ id: 'compact-guest', dev: 'compact-device', iph: 'compact-ip' });
    });
    const relay = hangoutRelayWsBase(baseURL, `compact-titlebar-${randomUUID()}`);
    const lobby = new URL(path, baseURL);
    lobby.search = new URLSearchParams({ preview: 'local-preview-key-0001', relay, via });
    await page.goto(lobby.href);
    await page.fill('[data-nick]', 'CompactTitleGuest');
    await page.click('[data-enter]');
    await expect(page.locator('[data-connection]')).toHaveText('Connected');
    const back = page.getByRole('link', { name: 'Back to ' + band, exact: true });
    const fullscreen = page.getByRole('button', { name: 'Full screen', exact: true });
    await expect(back).toHaveAttribute('href', home);
    await expect(fullscreen).toBeVisible();
    for (const [width, height] of [[375, 667], [320, 667], [375, 812], [390, 812], [390, 844], [844, 390], [568, 320], [1366, 844]]) {
        await page.setViewportSize({ width, height });
        const toolbar = await page.locator('.titlebar').boundingBox();
        // Preserve the space needed for the camera strip and Jam address actions.
        const headerLimit = height <= 450 ? 49 : width <= 900 ? 60 : 76;
        expect(toolbar.height).toBeLessThanOrEqual(headerLimit);
        for (const control of [back, fullscreen]) {
            await expect(control).toBeInViewport({ ratio: 1 });
            const box = await control.boundingBox();
            expect(box.height, control + " height at " + width).toBeGreaterThanOrEqual(44);
            expect(box.width, control + " width at " + width).toBeGreaterThanOrEqual(44);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
});

for (const width of [375, 390]) {
    test(`paint starter icon, lesson picks and materials fit ${width}px`, async ({ page, baseURL }, testInfo) => {
        await page.setViewportSize({ width, height: 844 });
        await page.route(/youtube\.com|ytimg|googlevideo/, route => route.abort());
        await page.route('https://www.youtube.com/iframe_api', route => route.fulfill({
            path: require('node:path').join(__dirname, 'support/fake-youtube.js'), contentType: 'text/javascript'
        }));
        await enter(page, baseURL);
        await page.click('[data-show="rooms"]');
        const icon = page.locator('[data-start="bobross"] img');
        await icon.scrollIntoViewIfNeeded();
        await expect.poll(() => icon.evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`paint-entry-${width}.png`), animations: 'disabled' });
        await page.click('[data-start="bobross"]');
        const inlinePeople = page.getByRole('list', { name: 'People in this channel', exact: true });
        await expect(inlinePeople).toBeHidden();
        await expect(page.locator('[data-bob-picks]')).toBeHidden();
        const choose = page.getByText('Choose a lesson', { exact: true });
        await expect(choose).toBeInViewport();
        await page.screenshot({ path: testInfo.outputPath(`paint-first-view-${width}.png`), animations: 'disabled' });
        await choose.click();
        await expect(page.locator('[data-bob-picks] button')).toHaveCount(12);
        await expect(page.locator('[data-bob-picks] button').first()).toContainText('The Grandeur of Summer');
        await expect(page.getByText('New to painting? Try Grey Winter or Quiet Pond.')).toBeVisible();
        const last = page.getByRole('button', { name: 'S8 E13 · Northern Lights', exact: true });
        await last.scrollIntoViewIfNeeded();
        await expect(last).toBeInViewport();
        expect((await last.boundingBox()).height).toBeGreaterThanOrEqual(44);
        const guide = page.locator('[data-paint-start]');
        await guide.locator('summary').click();
        await guide.scrollIntoViewIfNeeded();
        await expect(guide).toContainText('kit is optional');
        const link = guide.locator('a').first();
        await link.focus();
        await expect(link).toBeFocused();
        await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        await page.screenshot({ path: testInfo.outputPath(`paint-materials-${width}.png`), animations: 'disabled' });
        const chat = page.getByRole('button', { name: 'Show room chat', exact: true });
        await expect(page.locator('[data-say]')).toBeHidden();
        await chat.click();
        await expect(page.locator('[data-activity]')).toBeHidden();
        await expect(inlinePeople.getByText('WorkspaceFan', { exact: true })).toBeInViewport();
        await expect(page.getByRole('button', { name: 'Back to lesson', exact: true })).toBeVisible();
        const send = await page.locator('[data-send]').boundingBox();
        expect(send.x + send.width).toBeLessThanOrEqual(width);
        expect(send.y + send.height).toBeLessThanOrEqual(844);
        expect(await page.locator('[data-text]').evaluate(input => getComputedStyle(input).fontSize)).toBe('16px');
        await page.locator('[data-text]').fill('Keep my painting note');
        await expect(page.locator('[data-paint-lessons]')).toHaveJSProperty('open', true);
        await page.getByRole('button', { name: 'Back to lesson', exact: true }).click();
        await expect(page.locator('[data-paint-lessons]')).toHaveJSProperty('open', false);
        await expect(page.locator('[data-act-player]')).toBeInViewport();
        await expect(inlinePeople).toBeHidden();
        await expect(page.locator('[data-say]')).toBeHidden();
        await chat.click();
        await expect(page.locator('[data-text]')).toHaveValue('Keep my painting note');
    });
}

test('hidden mobile room chat marks incoming messages until the guest opens chat', async ({ page, browser, baseURL }) => {
    const lane = `workspace-room-chat-${randomUUID()}`;
    const desktop = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.setViewportSize({ width: 375, height: 667 });
    try {
        await Promise.all([enter(page, baseURL, 'PaintPhone', lane), enter(desktop, baseURL, 'PaintDesktop', lane)]);
        await page.locator('.phonetabs [data-show="rooms"]').click();
        await page.getByRole('button', { name: 'Paint along', exact: true }).click();
        const toggle = page.getByRole('button', { name: 'Show room chat', exact: true });
        await expect(toggle).toBeVisible();
        const room = await page.locator('[data-chat-context]').textContent();
        await desktop.locator('[data-roomlist] button').filter({ hasText: room }).click();
        await expect(desktop.locator('[data-chat-context]')).toHaveText(room);

        const message = 'Ready for the next part.';
        await desktop.locator('[data-text]').fill(message);
        await desktop.locator('[data-send]').click();
        await expect(toggle).toHaveAccessibleDescription('1 unread chat message');
        await expect(toggle).toHaveAttribute('data-unread', '');
        const chatLine = page.locator('[data-chat-lines] li').filter({ hasText: message });
        await expect(chatLine).toHaveCount(1);
        await expect(chatLine).toBeHidden();

        await page.getByRole('tab', { name: '#lobby', exact: true }).click();
        await page.getByRole('tab', { name: new RegExp(room) }).click();
        await expect(toggle).toHaveAccessibleDescription('1 unread chat message');
        await toggle.click();
        await expect(chatLine).toBeVisible();
        await expect(page.getByRole('button', { name: 'Back to lesson', exact: true })).not.toHaveAttribute('data-unread');

        await page.getByRole('button', { name: 'Back to lesson', exact: true }).click();
        await expect(toggle).not.toHaveAttribute('data-unread');
        await expect(toggle).toHaveAccessibleDescription('');
    } finally {
        await desktop.close();
    }
});

test('phone chat controls remain finger-sized through keyboard resizing', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await enter(page, baseURL);
    const input = page.locator('[data-say] [data-text]');
    await input.fill('Practice draft');
    for (const [width, height] of [[390, 844], [320, 340], [568, 250], [390, 844]]) {
        await page.setViewportSize({ width, height });
        const controls = ['[data-palette-open]', '[data-channel-roster-open]', '[data-say] [data-send]'];
        if (height === 844) controls.push('[data-quick-line]', '[data-quick-me]');
        for (const selector of controls) {
            const buttons = page.locator(selector);
            await expect(buttons.first()).toBeVisible();
            for (const button of await buttons.all()) {
                const box = await button.boundingBox();
                expect(Math.min(box.width, box.height), selector + ' at ' + width).toBeGreaterThanOrEqual(44);
            }
        }
        await expect(input).toBeFocused();
        await expect(input).toHaveValue('Practice draft');
        await expect(input).toBeInViewport({ ratio: 0.95 });
        await expect(page.locator('[data-say] [data-send]')).toBeInViewport({ ratio: 0.95 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
});

test('Away follows typed presence changes and retries the intended action', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await enter(page, baseURL);
    const composer = page.locator('[data-text]');
    const shortcut = page.locator('[data-quick-cmd="away"]');
    await composer.fill('/away making tea');
    await composer.press('Enter');
    await expect(shortcut).toHaveAccessibleName('Mark yourself back');
    await shortcut.press('Enter');
    await expect(page.locator('[data-buffer]')).toContainText('Welcome back.');
    await expect(shortcut).toHaveAccessibleName('Mark yourself away');
    await shortcut.press('Enter');
    await expect(page.locator('[data-buffer]')).toContainText("You're marked away: grabbing a snack");
    await composer.fill('/away');
    await composer.press('Enter');
    await expect(shortcut).toHaveAccessibleName('Mark yourself away');
});
