// Real browser clients and the production engine; all invitations are inert
// synthetic capabilities, and no external application or origin is contacted.
const { test, expect } = require('@playwright/test');
const { hangoutRelayWsBase } = require('../../scripts/lib/e2e-test-server.cjs');

const FIRST = 'webjam://join?v=3&r=fixture&i=first_synthetic_capability';
const SECOND = 'webjam://join?v=3&r=fixture&i=second_synthetic_capability';
const DRAFT = 'Join my unpublished rehearsal\nwebjam://join?v=3&i=unpublished_synthetic_draft';
const COMPLETE = `Join a synthetic rehearsal on WebJam:\nPaste this entire invitation.\n${FIRST}\nwebjam-signal:V0pTRQ${'x'.repeat(3000)}`;

async function community(browser, baseURL, { openRooms = false, roomShare = false, openDemo = false, openGuestDemo = false, intercept, mapServerFrame, connectionProfiles = {}, limits = {}, commandStep = 5000 } = {}) {
    const { createLobby } = await import('../../hangout-worker/src/lobby-core.mjs');
    const contexts = [], sockets = new Map(), identities = new Map(), inbound = [], held = new Map();
    let at = 1800000000000, serial = 0;
    const engine = createLobby({ gameNight: true, openRooms, openGuestDemo, now: () => at, send: (id, frame) => {
        // Freeze the real engine's frame now, and delay the entire connection's
        // outbound stream in FIFO order. Never let later frames overtake it.
        const raw = JSON.stringify(mapServerFrame ? mapServerFrame(frame) : frame), queue = held.get(id);
        if (queue) { if (queue.length >= 1000) throw Error('Synthetic frame hold exceeded its bound'); queue.push(raw); }
        else sockets.get(id)?.send(raw);
    },
        limits: { defaultSlow: 0, ...limits } });
    const attachSocket = (page, nick, path) => page.routeWebSocket(url => url.pathname.endsWith(path), socket => {
        const identity = { id: `socket-${nick}-${++serial}`, dev: `device-${nick}`, iph: `ip-${nick}`, role: 'fan', account: '', admin: false,
            ...connectionProfiles[nick] };
        sockets.set(identity.id, socket); identities.set(nick, identity);
        socket.onMessage(raw => {
            at += commandStep;
            const frame = JSON.parse(String(raw));
            inbound.push({ nick, ...frame });
            if (!intercept?.(nick, frame, socket)) void engine.message(identity.id, String(raw));
        });
        socket.onClose(() => { sockets.delete(identity.id); void engine.disconnect(identity.id); });
        engine.connect(identity);
    });
    const visitor = async (nick, viewport, controls = false, gameEntry = false, roomHash = '') => {
        const context = await browser.newContext({ viewport,
            ...(controls && browser.browserType().name() === 'chromium' ? { permissions: ['local-network-access'] } : {}) }); contexts.push(context);
        await context.route('**/*', route => new URL(route.request().url()).origin === new URL(baseURL).origin ? route.continue() : route.abort());
        if (controls || gameEntry || roomShare || openDemo) {
            await context.route(url => url.pathname === '/r/45662413410ed051/lobby/', async route => {
                const response = await route.fetch();
                await route.fulfill({ response, body: (await response.text()).replace('<head>', '<head><script src="/beta/bootstrap.js"></script>') });
            });
            await context.route('**/beta/bootstrap.js', route => route.fulfill({
                contentType: 'text/javascript',
                body: controls ? 'window.HangoutParticipationControls=true;'
                    : `window.HangoutBootstrap=${JSON.stringify(openDemo ? { openDemo: true } : roomShare ? { roomSharePath: '/join/' + 'a'.repeat(64) } : {})};`
            }));
        }
        if (controls) {
            // Own-status HTTP is synthetic, as in lobby-webjam.spec.js.
            await context.route('**/beta/participation', route => route.fulfill({ json: {
                ok: true, state: 'authorized', available: true, purposes: ['public-text', 'camera'], revision: 2, canStop: true
            } }));
            await context.route('**/beta/participation/stop', route => route.fulfill({ status: 503, json: { error: 'Synthetic unconfirmed withdrawal' } }));
        }
        await context.addInitScript(() => {
            window.copiedInvites = []; window.clipboardMode = 'ok';
            Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => {
                window.copiedInvites.push(text);
                if (window.clipboardMode === 'blocked') throw Error('Synthetic clipboard refusal');
                if (window.clipboardMode === 'delayed') return new Promise((resolve, reject) => { window.rejectClipboard = () => reject(Error('Synthetic late refusal')); });
            } } });
        });
        const page = await context.newPage();
        await attachSocket(page, nick, '/lobby');
        await page.goto(`/r/45662413410ed051/lobby/?preview=local-preview-key-0001&relay=${encodeURIComponent(hangoutRelayWsBase(baseURL, 'invitation-lifecycle'))}${gameEntry ? '&game-night=1' : ''}${roomHash}`);
        await page.fill('[data-nick]', nick); await page.click('[data-enter]');
        await expect(page.locator('[data-connection]')).toHaveText('Connected');
        return page;
    };
    const dashboard = async nick => {
        const context = await browser.newContext(); contexts.push(context);
        await context.route('**/*', route => new URL(route.request().url()).origin === new URL(baseURL).origin ? route.continue() : route.abort());
        const page = await context.newPage();
        await attachSocket(page, nick, '/lobby-admin');
        await page.goto(`/r/45662413410ed051/admin/?preview=local-preview-key-0001&relay=${encodeURIComponent(hangoutRelayWsBase(baseURL, 'invitation-lifecycle'))}`);
        await page.fill('[data-nick]', nick); await page.click('[data-enter]');
        await expect(page.locator('[data-panel]')).toBeVisible();
        return page;
    };
    return { visitor, dashboard, inbound, advance: ms => { at += ms; },
        populateLobby: async (count) => {
            for (let i = 0; i < count; i++) {
                const nick = `RoomVisitor${++serial}`, id = `socket-${nick}`;
                engine.connect({ id, dev: `device-${nick}`, iph: `ip-${nick}`, role: 'fan', account: '', admin: false });
                at += 5000;
                await engine.message(id, JSON.stringify({ t: 'hello', nick, age13: true }));
            }
        },
        holdServerFrames: nick => {
            const id = identities.get(nick)?.id;
            if (!sockets.has(id) || held.has(id)) throw Error('Hold requires one live, unheld connection');
            const frames = []; held.set(id, frames);
            return { frames, releaseThrough: predicate => {
                if (held.get(id) !== frames) throw Error('Frame hold already released');
                const index = frames.findIndex(raw => predicate(JSON.parse(raw)));
                if (index < 0) throw Error('Ordered release requires an existing real frame');
                for (const raw of frames.splice(0, index + 1)) sockets.get(id)?.send(raw);
            }, release: () => {
                if (held.get(id) !== frames) throw Error('Frame hold already released');
                held.delete(id);
                for (const raw of frames) sockets.get(id)?.send(raw);
            } };
        },
        disconnect: (nick, code = 1000) => { const identity = identities.get(nick); engine.disconnect(identity.id); sockets.get(identity.id).close({ code, reason: 'Synthetic disconnect' }); },
        close: () => Promise.all(contexts.map(context => context.close())) };
}
const command = (page, name, args = [], channel) => page.evaluate(({ name, args, channel }) => __lobby.cmd(name, args, channel), { name, args, channel });
const select = (page, room) => page.locator('[data-tabs] [role="tab"]').filter({ hasText: room }).click();

for (const width of [375, 1280]) {
    test(`an explicit multiplayer entrance focuses Game Night without opening a room at ${width}px`, async ({ browser, baseURL }) => {
        const fixture = await community(browser, baseURL, { openDemo: true, openRooms: true });
        try {
            const viewport = { width, height: 844 };
            const regular = await fixture.visitor('LobbyVisitor', viewport);
            await expect(regular.locator('[data-chat-context]')).toHaveText('#lobby');
            await expect(regular.locator('[data-start="game"]')).not.toBeFocused();
            const visitor = await fixture.visitor('ArcadeVisitor', viewport, false, true);
            const game = visitor.locator('[data-start="game"]');
            await expect(game).toBeInViewport();
            await expect(game).toBeFocused();
            await expect(visitor.locator('[data-chat-context]')).toHaveText('#lobby');
            expect(fixture.inbound.some(frame => frame.nick === 'ArcadeVisitor'
                && (frame.t === 'game-room-open' || frame.name === 'gameopen'))).toBe(false);
            await game.press('Enter');
            await expect(visitor.locator('[data-chat-context]')).toHaveText(/^#game-/);
        } finally { await fixture.close(); }
    });
}

test('room pickers offer staff chat connections and skip dashboard-only connections', async ({ browser, baseURL }) => {
    const staffDevice = 'device-fixture-staff';
    const f = await community(browser, baseURL, { openDemo: true, openRooms: true, connectionProfiles: {
        PanelOwner: { role: 'owner', admin: true, dev: staffDevice },
        ChatOwner: { role: 'owner', dev: staffDevice }
    } });
    try {
        const host = await f.visitor('RoomHost');
        const panel = await f.dashboard('PanelOwner');
        const chat = await f.visitor('ChatOwner');
        await expect.poll(() => host.evaluate(() => window.__lobby.chans.get('#stalemate').names.map(person => person.nick).sort())).toEqual(['ChatOwner', 'RoomHost']);
        expect(await host.evaluate(() => window.__lobby.chans.get('#stalemate').count)).toBe(2);
        await expect(host.locator('[data-buffer]')).not.toContainText('PanelOwner');
        await expect.poll(() => panel.evaluate(() => window.__admin.state.rooms.find(room => room.name === '#stalemate').count)).toBe(2);
        await host.click('[data-start="jam"]');
        await expect(host.locator('[data-chat-context]')).toHaveText(/^#jam-/);
        const room = await host.locator('[data-chat-context]').textContent();
        const picker = host.getByRole('region', { name: 'Invite people to your new room' });
        await expect(picker.getByRole('button', { name: 'Invite PanelOwner', exact: true })).toHaveCount(0);
        await picker.getByRole('button', { name: 'Invite ChatOwner', exact: true }).click();
        await expect(picker.getByText('Invitation sent to ChatOwner.', { exact: true })).toBeVisible();
        await chat.getByRole('button', { name: 'Join room', exact: true }).click();
        await expect(chat.locator('[data-chat-context]')).toHaveText(room);
    } finally { await f.close(); }
});

test('a same-room game invitation takes priority over a different saved game', async ({ browser, baseURL }) => {
    const { GameNightTurdtris } = await import('../../hangout-worker/src/game-night-turdtris.mjs');
    const match = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const table = GameNightTurdtris.open(match, 'fixture-host');
    const fixture = await community(browser, baseURL, {
        roomShare: true,
        mapServerFrame(frame) {
            if (frame.t === 'hello') return { ...frame, features: { ...frame.features, arcadeChess: 1, arcadeTurdtris: 1 } };
            if (frame.t === 'invite') return { ...frame, arcade: { game: 'turdtris', match } };
            return frame;
        }
    });
    try {
        const host = await fixture.visitor('SameRoomHost', { width: 1280, height: 850 });
        await host.getByRole('button', { name: 'Multiplayer', exact: true }).click();
        const hostRoom = host.locator('[data-chat-context]');
        await expect(hostRoom).toHaveText(/^#game-/);
        const room = await hostRoom.textContent();
        const ref = await host.evaluate(name => window.__lobby.chans.get(name).keepRef, room);

        const guest = await fixture.visitor('SameRoomGuest', { width: 390, height: 844 });
        const tickets = [];
        const memberships = [];
        let matchSocket;
        await guest.route(/\/beta\/arcade(?:-turdtris)?-ticket$/, async route => {
            tickets.push(new URL(route.request().url()).pathname);
            memberships.push(await guest.evaluate(name => ({
                state: document.querySelector('[data-connection]').dataset.state,
                ref: window.__lobby.chans.get(name)?.keepRef
            }), room));
            return route.fulfill({ json: { ticket: 'm' + 'a'.repeat(32), protocol: 'game-night.v1' } });
        });
        await guest.routeWebSocket(/\/beta\/arcade(?:-turdtris)?-match$/, socket => {
            const turdtris = socket.url().includes('-turdtris-');
            if (turdtris) matchSocket = socket;
            socket.onMessage(raw => {
                const command = JSON.parse(String(raw));
                const now = Date.now();
                if (turdtris && command.action === 'join') table.join('fixture-guest', command.id, now, 'b');
                const state = turdtris ? table.view('fixture-guest', now) : null;
                socket.send(JSON.stringify({ t: 'match-state', version: 1, room, state, canOpen: false }));
            });
            socket.send(JSON.stringify({ t: 'match-ready', version: 1 }));
        });
        await guest.evaluate(hint => sessionStorage.setItem('hangout-game-return', JSON.stringify(hint)),
            { room, ref, game: 'chess', until: Date.now() + 60000 });
        await guest.reload();
        await guest.locator('[data-enter]').click();
        const offer = guest.locator('[data-game-offer]');
        await expect(offer.getByRole('button', { name: 'Back to my seat', exact: true })).toBeVisible();
        await host.getByRole('button', { name: 'Invite players', exact: true }).click();
        await host.getByRole('button', { name: 'Invite SameRoomGuest', exact: true }).click();
        await offer.getByRole('button', { name: 'See invitation', exact: true }).click();
        await offer.getByRole('button', { name: 'Play Turdtris Sprint', exact: true }).click();

        await expect(guest.locator('[data-chat-context]')).toHaveText(room);
        await expect(guest.locator('.arcade-chess')).toHaveCount(1);
        await expect(guest.locator('.arcade-tris[open] [data-tris-playfield]')).toBeVisible();
        await expect(guest.locator('[data-game-night] > details[open] > summary')).toHaveText(/Turdtris Sprint/);
        await expect(offer).toBeHidden();
        expect(table.view('fixture-guest', Date.now()).seat).toBe('b');
        expect(tickets).toEqual(['/beta/arcade-turdtris-ticket']);

        // The match socket retries sooner than the lobby can restore membership.
        const prior = matchSocket;
        fixture.disconnect('SameRoomGuest', 1012);
        await prior.close({ code: 1012, reason: 'Synthetic match disconnect' });
        await expect.poll(() => matchSocket !== prior).toBe(true);
        await expect(guest.locator('[data-chat-context]')).toHaveText(room);
        await expect(guest.locator('.arcade-tris[open] [data-tris-playfield]')).toBeVisible();
        expect(table.view('fixture-guest', Date.now()).seat).toBe('b');
        expect(tickets).toEqual(['/beta/arcade-turdtris-ticket', '/beta/arcade-turdtris-ticket']);
        expect(memberships).toEqual([{ state: 'connected', ref }, { state: 'connected', ref }]);
    } finally { await fixture.close(); }
});

async function create(page, room) {
    await command(page, 'join', [room]); await expect(page.locator('[data-chat-context]')).toHaveText(room);
}
async function invite(host, guest, room, nick) {
    await command(host, 'invite', [nick], room); await command(guest, 'join', [room]);
    await expect(guest.locator('[data-chat-context]')).toHaveText(room);
}
async function share(page, invitation) {
    await page.fill('[data-jam-link]', invitation); await page.locator('[data-jam-form] button[type="submit"]').click();
    await expect(page.locator('[data-jam-copy]')).toBeVisible();
}
async function fallback(page, expected) {
    await page.evaluate(() => { window.clipboardMode = 'blocked'; }); await page.click('[data-jam-copy]');
    await expect(page.locator('[data-jam-copy-value]')).toBeVisible(); await expect(page.locator('[data-jam-copy-value]')).toHaveValue(expected);
}
async function cleared(page) {
    await expect(page.locator('[data-jam-copy-value]')).toHaveValue('');
    await expect(page.locator('[data-jam-copy-fallback]')).toBeHidden();
    await expect(page.locator('[data-jam-link]')).toHaveValue('');
    await expect(page.locator('[data-jam-desktop]')).not.toHaveAttribute('href');
}

test('a delayed publication confirmation keeps a newer edit without sharing it', async ({ browser, baseURL }) => {
    const f = await community(browser, baseURL);
    try {
        const host = await f.visitor('EditingHost'), guest = await f.visitor('EditingGuest');
        await create(host, '#jam-editing'); await invite(host, guest, '#jam-editing', 'EditingGuest');
        const held = f.holdServerFrames('EditingHost');
        await host.fill('[data-jam-link]', FIRST); await host.locator('[data-jam-form] button[type="submit"]').click();
        // The independent guest observes actual engine publication while the
        // host's complete ordered response stream remains delayed.
        await expect(guest.locator('[data-jam-copy]')).toBeVisible();
        expect(held.frames.some(raw => JSON.parse(raw).ch?.jam?.invitation === FIRST)).toBe(true);
        await host.fill('[data-jam-link]', DRAFT); held.release();
        await expect(host.locator('[data-jam-copy]')).toBeVisible();
        await expect(host.locator('[data-jam-link]')).toHaveValue(DRAFT);
        expect(f.inbound.filter(frame => frame.name === 'jamlink').map(frame => frame.args)).toEqual([['invitation', FIRST]]);
        expect(await host.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }))).not.toContain(DRAFT);
    } finally { await f.close(); }
});

test('a newer rejected share stays editable when an earlier publication arrives late', async ({ browser, baseURL }) => {
    const f = await community(browser, baseURL);
    const rejected = 'https://unapproved.example/join/#newer_unpublished_fixture';
    try {
        const host = await f.visitor('OrderHost'), guest = await f.visitor('OrderGuest');
        await create(host, '#jam-order'); await invite(host, guest, '#jam-order', 'OrderGuest');
        const held = f.holdServerFrames('OrderHost');
        await host.fill('[data-jam-link]', FIRST); await host.locator('[data-jam-form] button[type="submit"]').click();
        await expect(guest.locator('[data-jam-copy]')).toBeVisible();
        await host.fill('[data-jam-link]', rejected);
        const submit = host.locator('[data-jam-form] button[type="submit"]');
        await expect(submit).toBeDisabled();
        // Programmatic submission must not bypass the same single-flight bound.
        await host.locator('[data-jam-form]').evaluate(form => form.requestSubmit());
        expect(f.inbound.filter(frame => frame.name === 'jamlink')).toHaveLength(1);
        held.release();
        await expect(submit).toBeEnabled();
        await expect(host.locator('[data-jam-link]')).toHaveValue(rejected);
        await submit.click();
        await expect(host.locator('[data-toast]')).toContainText('Browser joining is not configured');
        await expect(host.locator('[data-jam-link]')).toHaveValue(rejected);
        expect(await guest.evaluate(() => __lobby.chans.get(__lobby.active).jam.invitation)).toBe(FIRST);
        expect(f.inbound.filter(frame => frame.name === 'jamlink').map(frame => frame.args)).toEqual([['invitation', FIRST], ['web', rejected]]);
        const ids = f.inbound.filter(frame => frame.name === 'jamlink').map(frame => frame.jamRequestId);
        expect(ids).toHaveLength(2); expect(ids[0]).toMatch(/^[a-f0-9]{32}$/); expect(ids[1]).toMatch(/^[a-f0-9]{32}$/);
        expect(ids[0]).not.toBe(ids[1]);
    } finally { await f.close(); }
});

test('an old room share result cannot complete the new room request', async ({ browser, baseURL }) => {
    const f = await community(browser, baseURL);
    try {
        const host = await f.visitor('ReceiptHost'), guest = await f.visitor('ReceiptGuest');
        await create(host, '#jam-receiptold'); await invite(host, guest, '#jam-receiptold', 'ReceiptGuest');
        await create(host, '#jam-receiptnew'); await select(host, '#jam-receiptold');
        const held = f.holdServerFrames('ReceiptHost');
        await host.fill('[data-jam-link]', FIRST); await host.locator('[data-jam-form] button[type="submit"]').click();
        await expect(guest.locator('[data-jam-copy]')).toBeVisible();
        // This real later presence frame is a delivery barrier after the old
        // result. It is queued before the new room's request, preserving FIFO.
        await command(guest, 'away', ['Receipt barrier']);
        await expect.poll(() => guest.evaluate(() => __lobby.chans.get('#jam-receiptold').names.some(n => n.nick === 'ReceiptGuest' && n.away))).toBe(true);
        await select(host, '#jam-receiptnew'); await host.fill('[data-jam-link]', SECOND);
        const submit = host.locator('[data-jam-form] button[type="submit"]'); await submit.click();
        await expect.poll(() => f.inbound.filter(frame => frame.name === 'jamlink').length).toBe(2);
        const requests = f.inbound.filter(frame => frame.name === 'jamlink');
        await expect.poll(() => held.frames.some(raw => JSON.parse(raw).id === requests[1]?.jamRequestId && JSON.parse(raw).t === 'jam-share-result')).toBe(true);
        held.releaseThrough(frame => frame.t === 'chan' && frame.ch.name === '#jam-receiptold' && frame.ch.names.some(n => n.nick === 'ReceiptGuest' && n.away));
        await expect.poll(() => host.evaluate(() => __lobby.chans.get('#jam-receiptold').names.some(n => n.nick === 'ReceiptGuest' && n.away))).toBe(true);
        await expect(host.locator('[data-jam-link]')).toHaveValue(SECOND); await expect(submit).toBeDisabled();
        held.release(); await expect(submit).toBeEnabled(); await expect(host.locator('[data-jam-link]')).toHaveValue('');
        expect(requests[0].jamRequestId).not.toBe(requests[1].jamRequestId);
    } finally { await f.close(); }
});

test('an unconfirmed share keeps one request and an editable paste without automatic retry', async ({ browser, baseURL }, testInfo) => {
    const f = await community(browser, baseURL);
    try {
        const host = await f.visitor('WaitingHost', { width: 390, height: 844 }), guest = await f.visitor('WaitingGuest');
        await create(host, '#jam-waiting'); await invite(host, guest, '#jam-waiting', 'WaitingGuest');
        const held = f.holdServerFrames('WaitingHost');
        await host.fill('[data-jam-link]', FIRST); await host.locator('[data-jam-form] button[type="submit"]').click();
        await expect(guest.locator('[data-jam-copy]')).toBeVisible();
        await expect(host.locator('[data-jam-share-status]')).toContainText('Still waiting', { timeout: 10000 });
        await expect(host.locator('[data-connection]')).toHaveText('Connected');
        await expect(host.locator('[data-jam-link]')).toHaveValue(FIRST);
        await host.screenshot({ path: testInfo.outputPath('jam-share-waiting-390.png'), fullPage: true });
        await host.fill('[data-jam-link]', DRAFT); await host.locator('[data-jam-form]').evaluate(form => form.requestSubmit());
        expect(f.inbound.filter(frame => frame.name === 'jamlink')).toHaveLength(1);
        held.release(); await expect(host.locator('[data-jam-form] button[type="submit"]')).toBeEnabled();
        await expect(host.locator('[data-jam-link]')).toHaveValue(DRAFT);
        await expect(host.locator('[data-jam-share-status]')).toHaveText('Invitation shared.');
        await host.click('[data-leave]'); await cleared(host);
        await expect(host.locator('[data-jam-share-status]')).toHaveText('');
    } finally { await f.close(); }
});

test('a delayed confirmation from another room cannot clear or share the current room draft', async ({ browser, baseURL }) => {
    const f = await community(browser, baseURL);
    try {
        const host = await f.visitor('DelayedHost'), guest = await f.visitor('DelayedGuest');
        await create(host, '#jam-origin'); await invite(host, guest, '#jam-origin', 'DelayedGuest');
        await create(host, '#jam-current'); await share(host, SECOND); await select(host, '#jam-origin');
        const held = f.holdServerFrames('DelayedHost');
        await host.fill('[data-jam-link]', FIRST); await host.locator('[data-jam-form] button[type="submit"]').click();
        await expect(guest.locator('[data-jam-copy]')).toBeVisible();
        expect(held.frames.some(raw => JSON.parse(raw).ch?.jam?.invitation === FIRST)).toBe(true);
        await select(host, '#jam-current'); await host.fill('[data-jam-link]', DRAFT); held.release();
        await expect.poll(() => host.evaluate(() => __lobby.chans.get('#jam-origin').jam.invitation)).toBe(FIRST);
        await expect(host.locator('[data-chat-context]')).toHaveText('#jam-current');
        await expect(host.locator('[data-jam-link]')).toHaveValue(DRAFT);
        expect(f.inbound.filter(frame => frame.name === 'jamlink' && frame.ch === '#jam-current').map(frame => frame.args)).toEqual([['invitation', SECOND]]);
        await select(host, '#jam-origin'); await expect(host.locator('[data-jam-link]')).toHaveValue('');
        await fallback(host, FIRST);
    } finally { await f.close(); }
});

test('local Stop purges a pending paste before a delayed publication confirmation arrives', async ({ browser, baseURL }) => {
    const f = await community(browser, baseURL);
    try {
        const host = await f.visitor('PendingStopHost', { width: 375, height: 812 }, true), guest = await f.visitor('PendingStopGuest');
        await create(host, '#jam-pendingstop'); await invite(host, guest, '#jam-pendingstop', 'PendingStopGuest');
        const held = f.holdServerFrames('PendingStopHost');
        await host.fill('[data-jam-link]', FIRST); await host.locator('[data-jam-form] button[type="submit"]').click();
        await expect(guest.locator('[data-jam-copy]')).toBeVisible();
        expect(held.frames.some(raw => JSON.parse(raw).ch?.jam?.invitation === FIRST)).toBe(true);
        await host.fill('[data-jam-link]', DRAFT);
        await host.locator('[data-sharing-controls] summary').click();
        await host.click('[data-sharing-stop]'); await host.click('[data-sharing-accept]');
        await expect(host.locator('[data-sharing-status]')).toContainText('could not be confirmed');
        await cleared(host); held.release();
        // A real later chat event is an ordered delivery barrier, without
        // requiring stopped clients to retain the old invitation in memory.
        await command(guest, 'me', ['Synthetic delivery barrier']);
        await expect(host.locator('[data-buffer]')).toContainText('Synthetic delivery barrier');
        await expect(host.locator('[data-jam]')).toBeHidden(); await cleared(host);
        await expect(host.locator('[data-text]')).toBeDisabled();
        expect(await host.evaluate(() => __lobby.localMediaPaused)).toBe(true);
        expect(f.inbound.filter(frame => frame.name === 'jamlink').map(frame => frame.args)).toEqual([['invitation', FIRST]]);
        // The guest already received the capability; local Stop does not
        // revoke a copied invitation or falsely claim server withdrawal.
        await expect(guest.locator('[data-jam-copy]')).toBeVisible();
    } finally { await f.close(); }
});

test('local Stop clears the return option and pending room invitation when confirmation is unavailable', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true });
    try {
        const visitor = await fixture.visitor('StopReturnGuest', { width: 390, height: 844 }, true);
        const host = await fixture.visitor('StopReturnHost');
        await create(visitor, '#jam-stopping');
        expect(await visitor.evaluate(() => JSON.parse(sessionStorage.getItem('hangout-game-return'))?.room)).toBe('#jam-stopping');
        await create(host, '#watch-stopping');
        await host.locator('[data-new-room-invite]').getByRole('button', { name: 'Invite StopReturnGuest', exact: true }).click();
        const offer = visitor.locator('[data-game-offer]');
        await expect(offer).toContainText('StopReturnHost invited you to Watch together.');

        await visitor.locator('[data-sharing-controls] summary').click();
        await visitor.click('[data-sharing-stop]'); await visitor.click('[data-sharing-accept]');
        await expect(visitor.locator('[data-sharing-status]')).toContainText('could not be confirmed');
        await expect(offer).toBeHidden();
        expect(await visitor.evaluate(() => sessionStorage.getItem('hangout-game-return'))).toBeNull();
        expect(fixture.inbound.some(frame => frame.nick === 'StopReturnGuest' && frame.name === 'join' && frame.args[0] === '#watch-stopping')).toBe(false);
    } finally { await fixture.close(); }
});

test('published fallback and unpublished invite disappear on leave while unrelated chat drafts stay tab-local', async ({ browser, baseURL }, testInfo) => {
    const f = await community(browser, baseURL);
    try {
        const host = await f.visitor('FirstHost', { width: 390, height: 844 });
        await host.fill('[data-text]', 'Unrelated lobby chat draft'); await create(host, '#jam-first');
        await share(host, COMPLETE); await fallback(host, COMPLETE); await host.fill('[data-jam-link]', DRAFT);
        await host.click('[data-leave]'); await expect(host.locator('[data-chat-context]')).toHaveText('#lobby');
        await cleared(host); await expect(host.locator('[data-text]')).toHaveValue('Unrelated lobby chat draft');
        await host.screenshot({ path: testInfo.outputPath('invitation-cleanup-390.png'), fullPage: true });
    } finally { await f.close(); }
});

test('switching jam rooms clears the unpublished host draft and never shares it to the other room', async ({ browser, baseURL }) => {
    const f = await community(browser, baseURL);
    try {
        const host = await f.visitor('SwitchHost'); await create(host, '#jam-first'); await share(host, FIRST);
        await host.fill('[data-jam-link]', DRAFT); await create(host, '#jam-second');
        await expect(host.locator('[data-jam-link]')).toHaveValue('');
        await host.locator('[data-jam-form]').evaluate(form => form.requestSubmit());
        expect(f.inbound.filter(frame => frame.name === 'jamlink' && frame.ch === '#jam-second')).toEqual([]);
        await share(host, SECOND); await fallback(host, SECOND);
        await select(host, '#jam-first'); await expect(host.locator('[data-jam-link]')).toHaveValue('');
        await host.click('[data-jam-copy]'); await expect(host.locator('[data-jam-copy-value]')).toHaveValue(FIRST);
        expect(await host.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }))).not.toContain(DRAFT);
    } finally { await f.close(); }
});

test('host-power loss clears only unpublished draft; current members can still copy the current invitation', async ({ browser, baseURL }) => {
    const f = await community(browser, baseURL);
    try {
        const host = await f.visitor('PowerHost'), peer = await f.visitor('PowerPeer');
        await create(host, '#jam-power'); await invite(host, peer, '#jam-power', 'PowerPeer');
        await command(host, 'op', ['PowerPeer']); await share(host, FIRST); await fallback(host, FIRST); await host.fill('[data-jam-link]', DRAFT);
        await command(peer, 'away', ['Synthetic break']);
        await expect(host.locator('[data-jam-link]')).toHaveValue(DRAFT);
        await expect(host.locator('[data-jam-copy-value]')).toHaveValue(FIRST);
        await share(peer, SECOND);
        await expect(host.locator('[data-jam-link]')).toHaveValue(DRAFT);
        await expect(host.locator('[data-jam-copy-value]')).toHaveValue('');
        await fallback(host, SECOND);
        await expect(host.locator('[data-jam-link]')).toHaveValue(DRAFT);
        await command(peer, 'deop', ['PowerHost']); await expect(host.locator('[data-jam-form]')).toBeHidden();
        await expect(host.locator('[data-jam-link]')).toHaveValue(''); await fallback(host, SECOND);
        await host.locator('[data-jam-link]').evaluate((input, value) => { input.value = value; }, DRAFT);
        await host.locator('[data-jam-form]').evaluate(form => form.requestSubmit());
        await expect(host.locator('[data-jam-link]')).toHaveValue('');
        expect(f.inbound.some(frame => frame.name === 'jamlink' && frame.args.includes(DRAFT))).toBe(false);
        await command(peer, 'kick', ['PowerHost', 'Synthetic removal']); await expect(host.locator('[data-chat-context]')).toHaveText('#lobby');
        await cleared(host);
    } finally { await f.close(); }
});

test('disconnect and reconnect remove cached bearer controls and invitation drafts before new admission', async ({ browser, baseURL }) => {
    const f = await community(browser, baseURL);
    try {
        const host = await f.visitor('ReconnectHost'); await create(host, '#jam-reconnect');
        await share(host, FIRST); await fallback(host, FIRST); await host.fill('[data-jam-link]', DRAFT);
        await host.fill('[data-text]', 'Unsent room chat survives the invitation cleanup'); f.disconnect('ReconnectHost');
        await expect(host.locator('[data-connection]')).toHaveText('Offline'); await cleared(host);
        expect(await host.evaluate(() => JSON.stringify([...__lobby.chans.values()]))).not.toContain(FIRST);
        await expect(host.locator('[data-text]')).toHaveValue('Unsent room chat survives the invitation cleanup');
        await host.click('[data-reconnect]'); await expect(host.locator('[data-connection]')).toHaveText('Connected');
        await expect(host.locator('[data-chat-context]')).toHaveText('#lobby'); await cleared(host);
    } finally { await f.close(); }
});

test('replacement, clear, room changes and disconnect suppress delayed clipboard fallbacks from an old capability', async ({ browser, baseURL }) => {
    const f = await community(browser, baseURL);
    try {
        const host = await f.visitor('RaceHost'), guest = await f.visitor('RaceGuest');
        await create(host, '#jam-race'); await invite(host, guest, '#jam-race', 'RaceGuest'); await share(host, FIRST);
        await fallback(guest, FIRST); await share(host, SECOND);
        await expect(guest.locator('[data-jam-copy-value]')).toHaveValue('');
        await guest.evaluate(() => { window.clipboardMode = 'delayed'; }); await guest.click('[data-jam-copy]');
        await select(guest, '#lobby'); await select(guest, '#jam-race');
        await guest.evaluate(() => window.rejectClipboard());
        await expect(guest.locator('[data-jam-copy-value]')).toHaveValue('');
        await guest.click('[data-jam-copy]'); await share(host, FIRST);
        await expect.poll(() => guest.evaluate(() => __lobby.chans.get(__lobby.active).jam.invitation)).toBe(FIRST);
        await guest.evaluate(() => window.rejectClipboard());
        await expect(guest.locator('[data-jam-copy-value]')).toHaveValue('');
        await guest.click('[data-jam-copy]');
        await command(host, 'jamlink', ['clear']); await expect(guest.locator('[data-jam-copy]')).toBeHidden();
        await guest.evaluate(() => window.rejectClipboard()); await cleared(guest);
        await share(host, FIRST); await guest.click('[data-jam-copy]'); f.disconnect('RaceGuest');
        await expect(guest.locator('[data-connection]')).toHaveText('Offline');
        await guest.evaluate(() => window.rejectClipboard()); await cleared(guest);
    } finally { await f.close(); }
});

test('the Game Night starter gives way to another activity and returns in the lobby', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL);
    try {
        const guest = await fixture.visitor('ActivityGuest', { width: 375, height: 667 }, false, true);
        const starter = guest.getByRole('button', { name: 'Start Game Night', exact: true });
        await expect(starter).toBeVisible();
        await guest.locator('.phonetabs [data-show="rooms"]').click();
        await guest.getByRole('button', { name: /^Paint along/ }).click();
        await expect(guest.locator('[data-chat-context]')).toHaveText(/^#bobross-/);
        await expect(starter).toBeHidden();
        await expect(guest.locator('[data-send]')).toBeHidden();
        await guest.getByRole('button', { name: 'Show room chat', exact: true }).click();
        await expect(guest.locator('[data-send]')).toBeInViewport();
        await guest.getByRole('button', { name: 'Leave', exact: true }).click();
        await expect(guest.locator('[data-chat-context]')).toHaveText('#lobby');
        await expect(starter).toBeVisible();
    } finally { await fixture.close(); }
});

test('joining from the private Game Night entrance clears the prompt to start another room', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL);
    try {
        const host = await fixture.visitor('LaunchHost', { width: 1280, height: 850 });
        const guest = await fixture.visitor('LaunchGuest', { width: 390, height: 844 }, false, true);
        const offer = guest.locator('[data-game-offer]');
        await expect(offer.getByRole('button', { name: 'Start Game Night', exact: true })).toBeVisible();
        await host.getByRole('button', { name: 'Multiplayer', exact: true }).click();
        await host.getByRole('region', { name: /Game Night/ }).getByRole('button', { name: 'Invite players' }).click();
        await host.getByRole('button', { name: 'Invite LaunchGuest', exact: true }).click();
        await offer.getByRole('button', { name: 'Join Game Night', exact: true }).click();
        await expect(guest.getByRole('region', { name: /Game Night/ })).toBeVisible();
        await expect(offer).toBeHidden();
        await guest.getByRole('button', { name: 'Show room chat', exact: true }).click();
        await expect(guest.locator('[data-send]')).toBeInViewport();
    } finally { await fixture.close(); }
});

test('Game Night invites players, publishes a Discord handoff and keeps chat usable on phones', async ({ browser, baseURL }, testInfo) => {
    const fixture = await community(browser, baseURL);
    const link = 'https://discord.gg/GameNightFixture';
    try {
        const host = await fixture.visitor('GameHost', { width: 1280, height: 850 });
        const guest = await fixture.visitor('GameGuest', { width: 390, height: 844 });
        const discordRequests = [];
        await guest.context().route(link, route => {
            discordRequests.push(route.request().headers().referer);
            return route.fulfill({ body: 'Synthetic Discord destination' });
        });
        await host.getByRole('button', { name: 'Multiplayer', exact: true }).click();
        await host.getByRole('region', { name: /Game Night/ }).getByRole('button', { name: 'Invite players' }).click();
        await host.getByRole('button', { name: 'Invite GameGuest', exact: true }).click();
        await guest.getByRole('button', { name: 'Join Game Night' }).click();
        const panel = guest.getByRole('region', { name: /Game Night/ });
        const open = panel.getByRole('link', { name: 'Join on Discord' });
        await expect(panel).toBeVisible();
        const arcade = panel.getByRole('link', { name: 'Single-player Arcade', exact: true });
        await expect(arcade).toHaveAttribute('href', 'https://stalemate.band/play/#hub-games');
        await expect(arcade).toHaveAccessibleDescription('Opens in a new tab');
        await expect(open).toHaveCount(0);
        await expect(panel.getByText('Manage Discord voice link')).toBeHidden();
        await expect(guest.locator('[data-cam]')).toBeHidden();

        await host.getByText('Manage Discord voice link').click();
        const input = host.getByLabel('Discord invite or voice channel link');
        await input.fill('https://discord.gg.invalid/example');
        await host.getByRole('button', { name: 'Share link' }).click();
        await expect(host.locator('[data-game-error]')).toContainText('Paste a Discord invite');
        await input.fill(link);
        await host.getByRole('button', { name: 'Share link' }).click();
        await expect(open).toHaveAttribute('href', link);
        await expect(open).toHaveAttribute('target', '_blank');
        await expect(open).toHaveAttribute('referrerpolicy', 'no-referrer');
        expect(discordRequests).toHaveLength(0);
        const [popup] = await Promise.all([guest.waitForEvent('popup'), open.click()]);
        await expect(popup.locator('body')).toHaveText('Synthetic Discord destination');
        expect(discordRequests).toEqual([undefined]);
        await popup.close();
        await guest.getByRole('button', { name: 'Show room chat', exact: true }).click();
        for (const width of [390, 375]) {
            await guest.setViewportSize({ width, height: 844 });
            await expect(guest.locator('[data-send]')).toBeInViewport();
            expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
            await guest.screenshot({ path: testInfo.outputPath(`game-night-${width}.png`), animations: 'disabled' });
        }

        await guest.locator('[data-text]').fill('Anyone up for a round?');
        await guest.locator('[data-send]').click();
        await expect(host.locator('[data-chat-lines]')).toContainText('Anyone up for a round?');
        await guest.getByRole('button', { name: 'Back to game', exact: true }).click();
        await expect(open).toBeVisible();
        await host.getByRole('button', { name: 'Remove link' }).click();
        await expect(guest.locator('[data-game-open]')).not.toHaveAttribute('href', /./);
    } finally {
        await fixture.close();
    }
});

for (const scenario of [
    { room: '#game-123abcx456def', button: 'Join Game Night', reply: 'rate' },
    { room: '#jam-retry', button: 'Join room', reply: 'lost' }
]) {
    test(`${scenario.button} can retry the same invitation after ${scenario.reply === 'rate' ? 'a rate limit' : 'an unanswered request'}`, async ({ browser, baseURL }) => {
        const waiting = 'Please wait 1s before trying again.';
        let attempts = 0;
        const fixture = await community(browser, baseURL, { intercept(nick, frame, socket) {
            if (nick !== 'RetryGuest' || frame.t !== 'cmd' || frame.name !== 'join'
                || frame.args?.[0] !== scenario.room || ++attempts !== 1) return false;
            if (scenario.reply === 'rate') socket.send(JSON.stringify({
                t: 'rate-limit', scope: 'command', retryAfter: 1, text: waiting
            }));
            return true;
        } });
        try {
            const host = await fixture.visitor('RetryHost', { width: 1440, height: 900 });
            const guest = await fixture.visitor('RetryGuest', { width: 390, height: 844 });
            await guest.clock.install();
            await create(host, scenario.room);
            await command(host, 'invite', ['RetryGuest'], scenario.room);
            const offer = guest.locator('[data-game-offer]');
            const join = offer.getByRole('button', { name: scenario.button, exact: true });
            await expect(join).toBeEnabled();
            await join.click();
            if (scenario.reply === 'lost') {
                await expect(join).toBeDisabled();
                await guest.clock.runFor(20_000);
            }
            const status = guest.locator('[data-toast]');
            await expect(status).toContainText(scenario.reply === 'rate' ? waiting : 'The room didn’t open. Try again.');
            await expect(join).toBeEnabled();
            await expect(offer).toBeVisible();
            await expect(guest.locator('[data-chat-context]')).toHaveText('#lobby');
            await join.click();
            await expect(guest.locator('[data-chat-context]')).toHaveText(scenario.room);
            await expect(offer).toBeHidden();
            expect(attempts).toBe(2);
        } finally { await fixture.close(); }
    });
}

for (const width of [390, 1366]) {
    test(`Game Night room address ignores stale copy results across retries and reopen at ${width}px`, async ({ browser, baseURL }) => {
        const fixture = await community(browser, baseURL, { openRooms: true });
        try {
            const host = await fixture.visitor('RoomHost', { width, height: 844 }, false, true);
            await host.getByRole('button', { name: 'Multiplayer', exact: true }).click();
            const open = host.getByRole('button', { name: 'Room address' });
            await open.click();
            const copy = host.getByRole('button', { name: 'Copy Hang Out link' });
            const status = host.locator('[data-game-share-status]');
            const field = host.getByLabel('Room address', { exact: true });
            await host.evaluate(() => {
                let count = 0;
                Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
                    async writeText() {
                        const attempt = ++count;
                        if (attempt === 1 || attempt === 3) await new Promise(resolve => { window.finishRoomCopy = resolve; });
                        if (attempt === 2) throw new DOMException('Refused', 'NotAllowedError');
                    }
                } });
            });
            const finish = () => host.evaluate(() => {
                window.finishRoomCopy();
                delete window.finishRoomCopy;
                return new Promise(requestAnimationFrame);
            });
            await copy.click();
            await copy.click();
            await expect(status).toHaveText('Select and copy the room address.');
            await finish();
            await expect(status).toHaveText('Select and copy the room address.');
            await expect(field).toBeFocused();
            expect(await field.evaluate(input => input.selectionStart === 0 && input.selectionEnd === input.value.length)).toBe(true);
            await copy.click();
            await host.getByRole('button', { name: 'Done', exact: true }).click();
            await open.click();
            await finish();
            await expect(status).toBeEmpty();
            await copy.click();
            await expect(status).toHaveText('Room address copied.');
        } finally { await fixture.close(); }
    });
}

test('two guests can discover Game Night and Paint Along and open separate game and Discord links', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true });
    try {
        const host = await fixture.visitor('OpenHost', { width: 320, height: 568 }, false, true);
        const guest = await fixture.visitor('OpenGuest', { width: 1440, height: 900 });
        await expect(host.getByRole('button', { name: /Activities/ })).toHaveAttribute('aria-current', 'true');
        await expect(host.locator('[data-game-offer]')).toBeHidden();
        await expect(host.locator('[data-gathering]')).toBeHidden();
        await expect(host.locator('[data-creation]')).toBeHidden();
        const play = host.getByRole('button', { name: 'Multiplayer', exact: true });
        await expect(play).toBeInViewport();
        await expect(host.getByRole('button', { name: /^Paint along/ })).toBeInViewport();
        await play.click();
        await expect(host.locator('[data-chat-context]')).toHaveText(/^#game-/);
        const gameRoom = await host.locator('[data-chat-context]').textContent();
        await guest.locator('[data-roomlist] [data-room]').filter({ hasText: gameRoom }).click();
        await expect(guest.locator('[data-game-admission]')).toHaveText('Open to guests');
        await expect(host.locator('[data-modes]')).toContainText('2 of 8 here');
        await expect(host.locator('[data-modes]')).not.toContainText('+t');
        await command(host, 'mode', ['+Q']);
        await expect(host.locator('[data-modes]')).toContainText('Quick messages only');
        await expect(guest.locator('[data-modes]')).toContainText('Quick messages only');
        await command(host, 'mode', ['-Q']);
        await expect(host.locator('[data-modes]')).not.toContainText('Quick messages only');
        await host.getByRole('button', { name: 'Room address' }).click();
        const roomAddress = await host.getByLabel('Room address', { exact: true }).inputValue();
        expect(roomAddress).toContain('/beta/?game-night=1');
        expect(new URLSearchParams(new URL(roomAddress).hash.slice(1)).get("game")).toBe(gameRoom.slice(1));
        await host.getByRole('button', { name: 'Copy Hang Out link' }).click();
        await expect.poll(() => host.evaluate(() => window.copiedInvites)).toEqual([roomAddress]);
        await host.getByRole('button', { name: 'Done', exact: true }).click();
        await host.getByText('Manage Discord voice link', { exact: true }).click();
        await expect(host.locator('[data-game-link-audience]')).toContainText('Anyone who joins this open room');
        const channel = 'https://discord.com/channels/123456789012345678/234567890123456789';
        await host.getByLabel('Discord invite or voice channel link').fill(channel);
        await host.getByRole('button', { name: 'Share link', exact: true }).click();
        await expect(guest.getByRole('link', { name: 'Join on Discord' })).toHaveAttribute('href', channel);
        await expect(guest.locator('[data-game-call-status]')).toContainText('may need to join its server');
        await host.getByText('Play elsewhere', { exact: true }).click();
        const game = host.getByLabel('Game-session link');
        const share = host.getByRole('button', { name: 'Share game link' });
        await game.fill('https://boardgamearena.com.invalid/table?table=1234567');
        await share.click();
        await expect(host.locator('[data-game-outside-error]')).toContainText('Chess.com challenge');
        const table = 'https://boardgamearena.com/table?table=1234567';
        await game.fill(table);
        await share.click();
        const join = guest.getByRole('link', { name: 'Join game on Board Game Arena' });
        await expect(join).toHaveAttribute('href', table);
        await expect(join).toHaveText('Join game on Board Game Arena');
        await expect(join).toHaveAttribute('referrerpolicy', 'no-referrer');
        await guest.context().route(table, route => route.fulfill({ body: 'Synthetic external game' }));
        const [external] = await Promise.all([guest.waitForEvent('popup'), join.click()]);
        await expect(external.locator('body')).toHaveText('Synthetic external game');
        await external.close();
        await expect(guest.locator('[data-chat-context]')).toHaveText(gameRoom);
        const replacement = 'https://www.chess.com/play/Fixture_01';
        await game.fill(replacement);
        await share.click();
        await expect(guest.getByRole('link', { name: 'Join game on Chess.com' })).toHaveAttribute('href', replacement);
        await host.getByRole('button', { name: 'Remove game link' }).click();
        await expect(guest.locator('[data-game-outside-open]')).not.toHaveAttribute('href', /./);
        await expect(guest.getByRole('link', { name: 'Join on Discord' })).toHaveAttribute('href', channel);
        await host.locator('.phonetabs [data-show="rooms"]').click();
        await host.getByRole('button', { name: /^Paint along/ }).click();
        await expect(host.locator('[data-chat-context]')).toHaveText(/^#bobross-/);
        const paintRoom = await host.locator('[data-chat-context]').textContent();
        await guest.locator('[data-roomlist] [data-room]').filter({ hasText: paintRoom }).click();
        await expect(guest.locator('[data-chat-context]')).toHaveText(paintRoom);
        await expect(guest.locator('[data-act-video]')).toBeVisible();
        await expect(guest.locator('[data-game-outside-open]')).not.toHaveAttribute('href', /./);
    } finally {
        await fixture.close();
    }
});

test('Game Night keeps invitations actionable and offers a safe return after a disconnect or refresh', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL);
    try {
        const host = await fixture.visitor('ReturnHost', { width: 1280, height: 850 });
        const guest = await fixture.visitor('ReturnGuest', { width: 390, height: 844 });
        await host.getByRole('button', { name: 'Multiplayer', exact: true }).click();
        const roomTab = guest.getByRole('tab', { name: 'Game Night' });
        const offer = guest.locator('[data-game-offer]');
        const roomSection = guest.getByRole('navigation', { name: 'Sections' }).locator('[data-show="rooms"]');
        await roomSection.click();
        await guest.clock.install();
        const invitePlayer = async () => {
            await host.getByRole('button', { name: 'Invite players' }).click();
            await host.getByRole('button', { name: 'Invite ReturnGuest', exact: true }).click();
            await expect(offer).toContainText('ReturnHost invited you to Game Night.');
        };
        await invitePlayer();
        await guest.getByRole('button', { name: 'Not now', exact: true }).press('Enter');
        await expect(offer).toBeHidden();
        await expect(roomSection).toBeFocused();
        await invitePlayer();
        await guest.clock.runFor(13_000);
        const join = offer.getByRole('button', { name: 'Join Game Night' });
        await expect(join).toBeVisible();
        await join.press('Enter');
        await expect(roomTab).toBeFocused();
        await expect(offer).toBeHidden();
        await expect(guest.getByText('Choose a game to see whether a table is open.', { exact: true })).toBeInViewport();
        fixture.disconnect('ReturnGuest', 1012);
        await expect(offer).toContainText('Game Night disconnected. Return to the room to check your match.');
        await offer.getByRole('button', { name: 'Return to room' }).click();
        await expect(roomTab).toBeFocused();

        await guest.reload();
        await guest.locator('[data-nick]').fill('ReturnGuest');
        await guest.locator('[data-enter]').click();
        await offer.getByRole('button', { name: 'Return to room' }).press('Enter');
        await expect(roomTab).toBeFocused();
        const roomOptions = guest.getByText('Room options', { exact: true });
        await expect(roomOptions).toBeVisible();
        await roomOptions.press('Enter');
        const leave = guest.getByRole('button', { name: 'Leave', exact: true });
        await expect(leave).toBeVisible();
        await leave.press('Enter');
        await expect(guest.getByRole('tab', { name: '#lobby', exact: true })).toBeFocused();
        await expect(roomOptions).toBeHidden();
        await expect(offer).toBeHidden();
        expect(await guest.evaluate(() => sessionStorage.getItem('hangout-game-return'))).toBeNull();
    } finally {
        await fixture.close();
    }
});

test('a fresh room invitation remains reachable beside the Game Night return option', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, roomShare: true });
    try {
        const host = await fixture.visitor('SwitchHost', { width: 1280, height: 850 });
        const guest = await fixture.visitor('SwitchGuest', { width: 390, height: 844 });
        const offer = guest.locator('[data-game-offer]');
        await host.getByRole('button', { name: 'Multiplayer', exact: true }).click();
        await host.getByRole('button', { name: 'Invite players', exact: true }).click();
        await host.getByRole('button', { name: 'Invite SwitchGuest', exact: true }).click();
        await offer.getByRole('button', { name: 'Join Game Night', exact: true }).click();
        await expect(guest.getByRole('tab', { name: 'Game Night', exact: true })).toBeFocused();

        fixture.disconnect('SwitchGuest', 1012);
        const returnRoom = offer.getByRole('button', { name: 'Return to room', exact: true });
        await expect(returnRoom).toBeVisible();
        await expect(guest.locator('[data-connection]')).toHaveText('Connected');
        await returnRoom.focus();

        await host.locator('[data-start="watch"]').click();
        await expect(host.locator('[data-chat-context]')).toHaveText(/^#watch-/);
        const watchRoom = await host.locator('[data-chat-context]').textContent();
        await host.locator('[data-new-room-invite]').getByRole('button', { name: 'Invite SwitchGuest', exact: true }).click();
        const seeInvite = offer.getByRole('button', { name: 'See invitation', exact: true });
        await expect(seeInvite).toBeInViewport();
        await expect(returnRoom).toBeFocused();

        const join = offer.getByRole('button', { name: 'Join room', exact: true });
        await seeInvite.click();
        await expect(offer.getByRole('status')).toHaveText('SwitchHost invited you to Watch together.');
        await expect(join).toBeFocused();
        await offer.getByRole('button', { name: 'See return option', exact: true }).click();
        await expect(returnRoom).toBeFocused();
        await seeInvite.click();
        await join.press('Enter');
        await expect(guest.locator('[data-chat-context]')).toHaveText(watchRoom);
    } finally { await fixture.close(); }
});

test('joining a second Game Night preserves the original return destination', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, roomShare: true });
    try {
        const originalHost = await fixture.visitor('OriginalHost', { width: 1280, height: 850 });
        const otherHost = await fixture.visitor('OtherHost', { width: 1280, height: 850 });
        const guest = await fixture.visitor('ReturnBothGuest', { width: 390, height: 844 });
        const context = guest.locator('[data-chat-context]');
        const offer = guest.locator('[data-game-offer]');
        const joinGame = offer.getByRole('button', { name: 'Join Game Night', exact: true });
        const returnRoom = offer.getByRole('button', { name: 'Return to room', exact: true });
        const openAndInvite = async host => {
            await host.getByRole('button', { name: 'Multiplayer', exact: true }).click();
            const room = host.locator('[data-chat-context]');
            await expect(room).toHaveText(/^#game-/);
            await host.getByRole('button', { name: 'Invite players', exact: true }).click();
            await host.getByRole('button', { name: 'Invite ReturnBothGuest', exact: true }).click();
            return room.textContent();
        };
        const originalRoom = await openAndInvite(originalHost);
        await joinGame.click();
        await expect(context).toHaveText(originalRoom);
        fixture.disconnect('ReturnBothGuest', 1012);
        await expect(context).toHaveText('#lobby');
        await expect(returnRoom).toBeVisible();
        await expect(guest.locator('[data-connection]')).toHaveText('Connected');

        const otherRoom = await openAndInvite(otherHost);
        expect(otherRoom).not.toEqual(originalRoom);
        await offer.getByRole('button', { name: 'See invitation', exact: true }).click();
        await expect(offer.getByRole('status')).toHaveText('OtherHost invited you to Game Night.');
        await joinGame.press('Enter');
        await expect(context).toHaveText(otherRoom);
        const savedReturn = () => guest.evaluate(() => JSON.parse(sessionStorage.getItem('hangout-game-return')));
        await expect.poll(savedReturn).toMatchObject({ room: otherRoom });

        await returnRoom.press('Enter');
        await expect(context).toHaveText(originalRoom);
        await expect(offer).toBeHidden();
        await expect.poll(savedReturn).toMatchObject({ room: originalRoom });
    } finally { await fixture.close(); }
});

for (const [kind, roomPattern] of [
    ['chat', /^#return-hangout$/], ['watch', /^#watch-/], ['bobross', /^#bobross-/]
]) test(`a phone guest can return to the exact ${kind} room after a connection drop`, async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openDemo: true, openRooms: true });
    try {
        const host = await fixture.visitor('ReturnHost');
        const guest = await fixture.visitor('ReturnGuest', { width: 390, height: 844 });
        await host.locator(`[data-start="${kind}"]`).click();
        if (kind === 'chat') {
            const dialog = host.getByRole('dialog', { name: 'Start a Hang Out room' });
            await dialog.getByRole('textbox', { name: 'Room name' }).fill('return-hangout');
            await dialog.getByRole('button', { name: 'Open room', exact: true }).click();
        }
        const hostContext = host.locator('[data-chat-context]');
        await expect(hostContext).toHaveText(roomPattern);
        const room = await hostContext.textContent();
        const instance = await host.evaluate(name => window.__lobby.chans.get(name).keepRef, room);
        const guestContext = guest.locator('[data-chat-context]');
        await command(guest, 'join', [room]);
        await expect(guestContext).toHaveText(room);
        await guest.clock.install();
        await guest.clock.fastForward(45 * 60 * 1000);
        fixture.disconnect('ReturnGuest', 1012);
        await expect(guestContext).toHaveText('#lobby');
        await expect(guest.locator('[data-connection]')).toHaveText('Connected');

        const offer = guest.locator('[data-game-offer]');
        await expect(offer).toContainText(`You were disconnected from ${room}.`);
        expect(fixture.inbound.filter(frame => frame.nick === 'ReturnGuest' && frame.name === 'join' && frame.args[0] === room)).toHaveLength(1);
        await offer.getByRole('button', { name: 'Return to room', exact: true }).press('Enter');
        await expect(guestContext).toHaveText(room);
        await expect(offer).toBeHidden();
        expect(fixture.inbound.filter(frame => frame.nick === 'ReturnGuest' && frame.name === 'join' && frame.args[0] === room).at(-1)).toMatchObject({ roomInstance: instance });
        expect(fixture.inbound.filter(frame => frame.nick === 'ReturnGuest' && frame.t === 'cam' && frame.on)).toEqual([]);

        await guest.locator('[data-leave]').press('Enter');
        await expect(guestContext).toHaveText('#lobby');
        await expect(offer).toBeHidden();
        expect(await guest.evaluate(() => sessionStorage.getItem('hangout-game-return'))).toBeNull();
    } finally { await fixture.close(); }
});

test('a saved open-room return cannot enter a replacement with the same name', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openDemo: true, openRooms: true });
    try {
        const host = await fixture.visitor('ReplacementHost');
        const guest = await fixture.visitor('ReplacementGuest');
        const room = '#return-replacement';
        await create(host, room);
        await command(guest, 'join', [room]);
        await expect(guest.locator('[data-chat-context]')).toHaveText(room);
        const original = await host.evaluate(name => __lobby.chans.get(name).keepRef, room);
        fixture.disconnect('ReplacementGuest', 1012);

        const offer = guest.locator('[data-game-offer]');
        const returnButton = offer.getByRole('button', { name: 'Return to room', exact: true });
        const previousViewport = guest.viewportSize();
        await guest.setViewportSize({ width: 667, height: 375 });
        await expect(returnButton).toBeVisible();
        await expect(guest.locator('[data-connection]')).toHaveText('Connected');
        const dismiss = offer.locator('[data-game-offer-dismiss]');
        const message = await offer.locator('[data-game-offer-status]').innerText();
        expect(message).toContain(room);
        await expect(dismiss).toHaveAccessibleDescription(message);
        await expect(dismiss).toBeVisible();
        expect((await dismiss.boundingBox()).height).toBeGreaterThanOrEqual(44);
        await guest.setViewportSize(previousViewport);
        await command(host, 'close', [], room);
        await expect(host.locator('[data-chat-context]')).toHaveText('#lobby');
        await create(host, room);
        expect(await host.evaluate(name => __lobby.chans.get(name).keepRef, room)).not.toBe(original);

        await returnButton.click();
        await expect(guest.locator('[data-toast]')).toContainText('It may have closed');
        await expect(guest.locator('[data-chat-context]')).toHaveText('#lobby');
        await expect(offer).toBeHidden();
        expect(await guest.evaluate(() => sessionStorage.getItem('hangout-game-return'))).toBeNull();
        const attempt = fixture.inbound.filter(frame => frame.nick === 'ReplacementGuest' && frame.name === 'join' && frame.args[0] === room).at(-1);
        expect(attempt).toMatchObject({ roomInstance: original, roomOfferJoin: expect.stringMatching(/^[a-f0-9]{32}$/) });
    } finally { await fixture.close(); }
});

test('Back shows reconnect when a restored page has a closed socket', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openDemo: true, openRooms: true });
    try {
        const page = await fixture.visitor('RestoredGuest', { width: 390, height: 844 });
        await expect(page.locator('[data-chat-context]')).toHaveText('#lobby');
        await page.evaluate(() => {
            window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
            // Model a restored document that sees CLOSED before its close event.
            Object.defineProperty(window.__lobby.ws, 'readyState', { configurable: true, value: WebSocket.CLOSED });
            window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
        });
        await expect(page.locator('[data-connection]')).toHaveText('Offline');
        const retry = page.locator('[data-reconnect]');
        await expect(retry).toBeVisible();
        await page.evaluate(() => { delete window.__lobby.ws.readyState; });
        await retry.click();
        await expect(page.locator('[data-connection]')).toHaveText('Connected');
        await expect(page.locator('[data-chat-context]')).toHaveText('#lobby');
    } finally { await fixture.close(); }
});

for (const manual of [false, true]) test(`an unanswered open-room invitation is still usable after ${manual ? 'a manual retry' : 'an automatic reconnect'}`, async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openDemo: true, openRooms: true });
    try {
        const host = await fixture.visitor('ReconnectHost');
        const guest = await fixture.visitor('ReconnectGuest', { width: 390, height: 844 });
        await host.locator('[data-start="watch"]').click();
        const hostContext = host.locator('[data-chat-context]');
        await expect(hostContext).toHaveText(/^#watch-/);
        const room = await hostContext.textContent();
        const prompt = host.getByRole('region', { name: 'Invite people to your new room' });
        await prompt.getByRole('button', { name: 'Invite ReconnectGuest', exact: true }).click();
        const offer = guest.locator('[data-game-offer]');
        await expect(offer).toContainText('ReconnectHost invited you to Watch together.');
        if (manual) {
            await guest.evaluate(() => {
                window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
                Object.defineProperty(window.__lobby.ws, 'readyState', { configurable: true, value: WebSocket.CLOSED });
                window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
            });
            await expect(guest.locator('[data-connection]')).toHaveText('Offline');
            await expect(offer).toBeHidden();
            await guest.evaluate(() => { delete window.__lobby.ws.readyState; });
            await guest.locator('[data-reconnect]').click();
        } else fixture.disconnect('ReconnectGuest', 1012);
        await expect.poll(() => fixture.inbound.filter(frame => frame.nick === 'ReconnectGuest' && frame.t === 'hello').length).toBe(2);
        await expect(guest.locator('[data-connection]')).toHaveText('Connected');

        await expect(offer).toContainText('ReconnectHost invited you to Watch together.');
        expect(fixture.inbound.some(frame => frame.nick === 'ReconnectGuest' && frame.name === 'join' && frame.args[0] === room)).toBe(false);
        await offer.getByRole('button', { name: 'Join room', exact: true }).click();
        await expect(guest.locator('[data-chat-context]')).toHaveText(room);
        await expect(offer).toBeHidden();
    } finally { await fixture.close(); }
});

for (const { width, height, keyboardHeight } of [
    { width: 320, height: 568 },
    { width: 320, height: 568, keyboardHeight: 350 },
    { width: 667, height: 375 }
]) {
    test('a room invitation keeps the active Watch Together composer usable at ' + width + '×' + (keyboardHeight || height), async ({ browser, baseURL }) => {
        const fixture = await community(browser, baseURL, { openDemo: true, openRooms: true, openGuestDemo: true });
        try {
            const host = await fixture.visitor('OfferHost');
            const guest = await fixture.visitor('DraftGuest', { width, height });
            await guest.locator('.phonetabs [data-show="rooms"]').click();
            await guest.locator('[data-start="watch"]').click();
            const context = guest.locator('[data-chat-context]');
            await expect(context).toHaveText(/^#watch-/);
            const watchRoom = await context.textContent();
            const showChat = async () => {
                const toggle = guest.locator('[data-room-chat-toggle]');
                if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
            };
            await showChat();
            const draft = 'An unsent message for the Watch room.';
            const composer = guest.getByRole('textbox', { name: 'Message' });
            await composer.fill(draft);
            if (keyboardHeight) await guest.setViewportSize({ width, height: keyboardHeight });
            await expect(composer).toBeFocused();

            await host.locator('[data-start="jam"]').click();
            await expect(host.locator('[data-chat-context]')).toHaveText(/^#jam-/);
            const jamRoom = await host.locator('[data-chat-context]').textContent();
            await host.locator('[data-new-room-invite]').getByRole('button', { name: 'Invite DraftGuest' }).click();
            const join = guest.locator('[data-game-offer]').getByRole('button', { name: 'Join room', exact: true });
            await expect(join).toBeInViewport({ ratio: 1 });
            await expect(composer).toBeFocused();
            await expect(composer).toHaveValue(draft);

            const chat = guest.locator('#chat-pane');
            await expect.poll(() => chat.evaluate(pane => {
                const { top, bottom } = pane.getBoundingClientRect();
                return [...pane.querySelectorAll('[data-text], [data-send]')].every(control => {
                    const rect = control.getBoundingClientRect();
                    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
                    return rect.height > 0 && rect.top >= top && rect.bottom <= bottom + 1 && control.contains(hit);
                });
            })).toBe(true);
            await join.click();
            await expect(context).toHaveText(jamRoom);
            await showChat();
            await expect(composer).toHaveValue('');
            expect(await chat.evaluate(pane => pane.scrollTop)).toBe(0);
            await select(guest, watchRoom.trim());
            await showChat();
            await expect(composer).toHaveValue(draft);
            await expect(join).toBeHidden();
        } finally { await fixture.close(); }
    });
}

for (const width of [375, 390, 1280]) test(`a Jam room invitation stays actionable and a dropped or refreshed bandmate can return at ${width}px`, async ({ browser, baseURL }, testInfo) => {
    const fixture = await community(browser, baseURL);
    try {
        const host = await fixture.visitor('JamHost', { width: 1280, height: 850 });
        const guest = await fixture.visitor('JamGuest', { width, height: width > 500 ? 850 : 667 });
        await host.locator('[data-start="jam"]').click();
        await expect(host.locator('[data-jam]')).toBeVisible();
        const room = await host.locator('[data-chat-context]').textContent();
        const offer = guest.locator('[data-game-offer]'), roomTab = guest.getByRole('tab', { name: room });
        const context = guest.locator('[data-chat-context]');
        // The offer waits for an answer, so it must not cover the composer or
        // widen the page while it is showing.
        const composerClear = () => guest.evaluate(() => {
            const say = document.querySelector('[data-say]').getBoundingClientRect();
            const notices = document.querySelector('.irc-notices').getBoundingClientRect();
            return notices.height > 0 && say.height > 0 && say.bottom <= notices.top && document.documentElement.scrollWidth <= innerWidth;
        });
        const enter = async page => {
            await page.locator('[data-nick]').fill(page === host ? 'JamHost' : 'JamGuest');
            await page.locator('[data-enter]').click();
            await expect(page.locator('[data-connection]')).toHaveText('Connected');
        };
        const inviteGuest = async () => {
            await host.locator('[data-jam-invite-room]').click();
            await host.locator('[data-invite-options]').selectOption({ label: 'JamGuest' });
            await host.locator('[data-invite-person-send]').click();
            await expect(offer).toContainText(`JamHost invited you to ${room}.`);
        };
        await guest.clock.install();
        await inviteGuest();
        // The earlier invitation was a notice that disappeared after twelve
        // seconds, leaving no way into an invite-only room.
        await guest.clock.runFor(13_000);
        const join = offer.getByRole('button', { name: 'Join room', exact: true });
        await expect(join).toBeVisible();
        await expect(guest.locator('[data-toast]')).toBeHidden();
        expect(await composerClear()).toBe(true);
        await guest.screenshot({ path: testInfo.outputPath(`jam-room-invitation-${width}.png`) });
        await join.press('Enter');
        await expect(context).toHaveText(room);
        await expect(roomTab).toBeFocused();
        await expect(offer).toBeHidden();
        await expect(guest.locator('[data-jam]')).toBeVisible();

        // A rehearsal lasts longer than the return window measured from the
        // last tab switch. A late connection drop still offers the room.
        await guest.clock.fastForward(45 * 60 * 1000);
        fixture.disconnect('JamGuest', 1012);
        await expect(offer).toContainText(`You were disconnected from ${room}.`);
        await expect(context).toHaveText('#lobby');
        expect(await composerClear()).toBe(true);
        await guest.screenshot({ path: testInfo.outputPath(`jam-room-return-${width}.png`) });
        await offer.getByRole('button', { name: 'Return to room', exact: true }).press('Enter');
        await expect(context).toHaveText(room);
        await expect(roomTab).toBeFocused();
        await expect(offer).toBeHidden();

        // Leaving on purpose is not a disconnect. A fresh invitation is needed.
        await guest.locator('[data-leave]').press('Enter');
        await expect(context).toHaveText('#lobby');
        await expect(offer).toBeHidden();
        expect(await guest.evaluate(() => sessionStorage.getItem('hangout-game-return'))).toBeNull();
        await inviteGuest();
        await offer.getByRole('button', { name: 'Join room', exact: true }).click();
        await expect(context).toHaveText(room);

        // The host can refresh without losing the room or their bandmate.
        await host.reload();
        await enter(host);
        await host.locator('[data-game-offer]').getByRole('button', { name: 'Return to room', exact: true }).click();
        await expect(host.locator('[data-chat-context]')).toHaveText(room);
        await expect(host.locator('[data-jam-invite-room]')).toBeVisible();

        // A refreshed bandmate is offered the same room. If the host closed it
        // meanwhile, the stale offer says so and goes away.
        await guest.reload();
        await enter(guest);
        const comeBack = offer.getByRole('button', { name: 'Return to room', exact: true });
        await expect(comeBack).toBeVisible();
        await command(host, 'close', [], room);
        await expect(host.locator('[data-chat-context]')).toHaveText('#lobby');
        await comeBack.click();
        await expect(guest.locator('[data-toast]')).toContainText(`Couldn’t join ${room}. It may have closed.`);
        await expect(offer).toBeHidden();
        await expect(context).toHaveText('#lobby');
        expect(await guest.evaluate(() => sessionStorage.getItem('hangout-game-return'))).toBeNull();
    } finally {
        await fixture.close();
    }
});

for (const width of [390, 1366]) {
    test(`a late email invitation copy preserves the latest fallback and draft at ${width}px`, async ({ browser, baseURL }) => {
        const fixture = await community(browser, baseURL, { openRooms: true, roomShare: true });
        try {
            const page = await fixture.visitor('DraftGuest', { width, height: 844 });
            await page.evaluate(() => {
                let attempts = 0;
                Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
                    async writeText() {
                        attempts++;
                        if (attempts === 1) await new Promise(resolve => { window.finishFirstCopy = resolve; });
                        else if (attempts === 2) throw new DOMException('Refused', 'NotAllowedError');
                    }
                } });
            });
            await page.locator('[data-lobby-share]').click();
            await page.locator('[data-room-share-email]').click();
            const email = page.locator('[data-email-invite-address]');
            await email.fill('guest@example.invalid');
            const copy = page.getByRole('button', { name: 'Copy invite link', exact: true });
            const manual = page.locator('[data-email-invite-link]');
            await copy.click();
            await page.waitForFunction(() => typeof window.finishFirstCopy === 'function');
            await copy.click();
            await expect(manual).toBeFocused();
            await page.evaluate(() => { window.finishFirstCopy(); return new Promise(requestAnimationFrame); });
            await expect(manual).toBeVisible();
            await expect(manual).toBeFocused();
            await expect(email).toHaveValue('guest@example.invalid');
            await copy.click();
            await expect(manual).toBeHidden();
            await expect(page.locator('[data-email-invite-status]')).toHaveText('Invite link copied.');
            await expect(email).toHaveValue('guest@example.invalid');
            await page.getByRole('button', { name: 'Back', exact: true }).click();
            await expect(page.locator('[data-email-invite]')).toBeHidden();
        } finally { await fixture.close(); }
    });
}

test('a stale device share cannot overwrite another room invite', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, roomShare: true });
    try {
        const page = await fixture.visitor('SharingGuest', { width: 390, height: 844 });
        await page.evaluate(() => {
            window.nativeRoomShares = [];
            Object.defineProperty(navigator, 'share', { configurable: true, value: data => {
                window.nativeRoomShares.push(data.url);
                return new Promise((resolve, reject) => {
                    window.failNativeRoomShare = () => reject(new DOMException('Synthetic share error', 'NotAllowedError'));
                });
            } });
        });
        const dialog = page.getByRole('dialog', { name: 'Invite to this room' });
        await page.locator('[data-lobby-share]').click();
        await expect(dialog).toBeVisible();
        await dialog.getByRole('button', { name: 'Share link', exact: true }).click();
        await expect.poll(() => page.evaluate(() => window.nativeRoomShares.length)).toBe(1);
        await dialog.locator('[data-room-share-close]').click();
        await create(page, '#second-share');
        await page.locator('[data-room-share]').click();
        const share = dialog.getByRole('button', { name: 'Share link', exact: true });
        const status = dialog.locator('[data-room-share-status]');
        await dialog.getByRole('button', { name: 'Copy link', exact: true }).click();
        await expect(status).toHaveText('Link copied.');
        await page.evaluate(() => window.failNativeRoomShare());
        await expect(share).toBeEnabled();
        await expect(status).toHaveText('Link copied.');
        await share.click();
        await expect(share).toBeDisabled();
        const links = await page.evaluate(() => window.nativeRoomShares);
        expect(links).toHaveLength(2);
        expect(new URL(links[0]).searchParams.has('room')).toBe(false);
        expect(new URL(links[1]).searchParams.get('room')).toBe('#second-share');
        await page.evaluate(() => window.failNativeRoomShare());
        await expect(status).toHaveText('Use Copy link to share it.');
    } finally { await fixture.close(); }
});

test('People puts room invites beside the roster on phones and desktop', async ({ browser, baseURL }, testInfo) => {
    const fixture = await community(browser, baseURL, { openRooms: true, roomShare: true });
    try {
        const page = await fixture.visitor('RosterHost', { width: 320, height: 568 });
        await fixture.visitor('RosterFriend', { width: 393, height: 852 });
        await page.locator('nav [data-show="people"]').click();
        const people = page.getByRole('complementary', { name: 'People', exact: true });
        const invite = people.getByRole('button', { name: 'Invite friends', exact: true });
        const dialog = page.getByRole('dialog', { name: 'Invite to this room' });
        await expect(people.locator('[data-people-room]')).toHaveText('#lobby');
        await expect(people.locator('[data-people-count]')).toHaveText('2 here');
        const guest = people.getByRole('button', { name: 'RosterFriend', exact: true });
        await expect(guest).toHaveAttribute('aria-haspopup', 'dialog');
        await guest.click();
        await expect(page.locator('[data-sheet]')).toHaveAccessibleName('RosterFriend');
        await page.keyboard.press('Escape');
        await fixture.populateLobby(12);
        await expect(people.locator('[data-people-count]')).toHaveText('14 here');
        await expect(people.getByRole('list', { name: 'Room participants' }).getByRole('listitem')).toHaveCount(14);
        await expect(invite).toBeInViewport({ ratio: 1 });
        expect(await invite.evaluate(button => button.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
        await invite.press('Enter');
        await expect(dialog).toBeVisible();
        const link = dialog.getByRole('textbox', { name: 'Room invite link' });
        expect(new URL(await link.inputValue()).search).toBe('');
        await dialog.getByRole('button', { name: 'Done', exact: true }).click();

        await page.setViewportSize({ width: 1440, height: 560 });
        await expect(invite).toBeInViewport({ ratio: 1 });
        await invite.click();
        await expect(dialog).toBeVisible();
        expect(new URL(await link.inputValue()).search).toBe('');
        await dialog.getByRole('button', { name: 'Done', exact: true }).click();

        await page.setViewportSize({ width: 320, height: 568 });
        await create(page, '#people-invite');
        await page.locator('nav [data-show="people"]').click();
        await expect(people.locator('[data-people-room]')).toHaveText('#people-invite');
        await expect(people.locator('[data-people-count]')).toHaveText('1 here');
        await expect(people.getByRole('heading', { name: 'Chat preferences' })).toBeVisible();
        const announcements = people.getByLabel('Announce new chat messages');
        await expect(announcements).toBeChecked();
        await announcements.uncheck();
        await expect(page.locator('[data-buffer]')).toHaveAttribute('aria-live', 'off');
        await announcements.check();
        await expect(page.locator('[data-buffer]')).toHaveAttribute('aria-live', 'polite');
        if (process.env.PEOPLE_MENU_SCREENSHOTS) await page.screenshot({ path: testInfo.outputPath('people-320.png') });
        await invite.click();
        const roomUrl = new URL(await link.inputValue());
        expect(roomUrl.searchParams.get('room')).toBe('#people-invite');
        expect(roomUrl.searchParams.get('room-ref')).toMatch(/^[a-f0-9]{32}$/);
        await dialog.getByRole('button', { name: 'Copy link', exact: true }).click();
        await expect(dialog.locator('[data-room-share-status]')).toHaveText('Link copied.');
        await dialog.getByRole('button', { name: 'Done', exact: true }).click();

        await page.setViewportSize({ width: 1440, height: 900 });
        await expect(invite).toBeInViewport({ ratio: 1 });
        const privateRequests = people.getByLabel('Turn off private message requests');
        await expect(privateRequests).toBeVisible();
        await privateRequests.check();
        await expect(page.locator('[data-toast]')).toHaveText('PMs are off. Nobody can send you requests.');
        await privateRequests.uncheck();
        await expect(page.locator('[data-toast]')).toHaveText('PMs are on (accept-first).');
        expect(await people.evaluate(pane => pane.scrollWidth)).toBeLessThanOrEqual(await people.evaluate(pane => pane.clientWidth));
        if (process.env.PEOPLE_MENU_SCREENSHOTS) await page.screenshot({ path: testInfo.outputPath('people-desktop.png') });
    } finally { await fixture.close(); }
});

test('Activities offers a room-start invite across every mode', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, roomShare: true });
    try {
        const host = await fixture.visitor('OneTapHost', { width: 390, height: 844 });
        const guest = await fixture.visitor('OneTapGuest', { width: 390, height: 844 });
        await create(host, '#invite-waiting');
        await command(guest, 'join', ['#invite-waiting']);
        await expect(guest.locator('[data-chat-context]')).toHaveText('#invite-waiting');
        const dialog = host.getByRole('dialog', { name: 'Invite to this room' });
        const status = dialog.locator('[data-room-invite-status]');
        const offer = guest.locator('[data-game-offer]');
        const prompt = page => page.getByRole('region', { name: 'Invite people to your new room' });
        const hostRoom = host.locator('[data-chat-context]');
        const rooms = [
            ['chat', /^#invite-hangout$/, 'Hang Out room', 'Join room'],
            ['watch', /^#watch-/, 'Watch together', 'Join room'],
            ['bobross', /^#bobross-/, 'Bob Ross paint-along', 'Join room'],
            ['jam', /^#jam-/, 'Jam', 'Join room'],
            ['game', /^#game-[a-f0-9]{6}x[a-f0-9]{6}$/, 'Game Night', 'Join Game Night']
        ];
        for (const [kind, roomName, activity, join] of rooms) {
            await host.locator('nav [data-show="rooms"]').click();
            await host.locator(`[data-start="${kind}"]`).click();
            if (kind === 'chat') {
                const name = host.getByRole('dialog', { name: 'Start a Hang Out room' });
                await name.getByRole('textbox', { name: 'Room name' }).fill('invite-hangout');
                await name.getByRole('button', { name: 'Open room', exact: true }).click();
            }
            await expect(hostRoom).toHaveText(roomName);
            const room = await hostRoom.textContent();
            const inline = prompt(host).getByRole('region', { name: 'People online' });
            const inviteNow = inline.getByRole('button', { name: 'Invite OneTapGuest', exact: true });
            await expect(inviteNow).toBeInViewport();
            await expect(inline.getByRole('button', { name: 'Invite OneTapHost' })).toBeHidden();
            await expect(dialog).toBeHidden();
            await expect(host.locator('[data-leave]')).toBeEnabled();
            await expect(prompt(guest)).toBeHidden();
            expect(fixture.inbound.some(frame => frame.name === 'invite' && frame.ch === room)).toBe(false);
            if (kind === 'watch') {
                await prompt(host).getByRole('button', { name: 'Not now', exact: true }).click();
                await expect(prompt(host)).toBeHidden();
                await expect(dialog).toBeHidden();
                await host.getByRole('button', { name: 'Invite people', exact: true }).click();
                await dialog.getByRole('button', { name: 'Invite OneTapGuest', exact: true }).click();
            } else {
                await inviteNow.click();
                await expect(inline.getByRole('status')).toHaveText('Invitation sent to OneTapGuest.');
                await expect(dialog).toBeHidden();
                await prompt(host).getByRole('button', { name: 'Share link or email', exact: true }).click();
                await expect(dialog.getByRole('button', { name: 'Copy link' })).toBeFocused();
            }
            await expect(dialog.getByRole('heading', { name: 'People online' })).toBeVisible();
            await expect(dialog.getByRole('button', { name: 'Invite OneTapHost' })).toBeHidden();
            await expect(dialog.getByRole('button', { name: 'Copy link' })).toBeVisible();
            await expect(dialog.getByRole('button', { name: 'Invite by email' })).toBeVisible();
            await expect(status).toHaveText('Invitation sent to OneTapGuest.');
            await expect(offer).toContainText(`OneTapHost invited you to ${activity}.`);
            if (kind === 'bobross') {
                await command(guest, 'definitelyunknown');
                await expect(guest.locator('[data-toast]')).toContainText('Unknown command');
                await expect(offer).toBeVisible();
            }
            await offer.getByRole('button', { name: join, exact: true }).click();
            await expect(guest.locator('[data-chat-context]')).toHaveText(room);
            await expect(prompt(guest)).toBeHidden();
            const sent = fixture.inbound.find(frame => frame.nick === 'OneTapHost' && frame.name === 'invite' && frame.ch === room);
            const accepted = fixture.inbound.find(frame => frame.nick === 'OneTapGuest' && frame.name === 'join' && frame.args[0] === room);
            expect(sent).toMatchObject({ personContext: 1, args: ['OneTapGuest', room] });
            expect(sent.personPeer).toMatch(/^socket-OneTapGuest-/);
            expect(sent.roomInstance).toMatch(/^[a-f0-9]{32}$/);
            expect(accepted.roomInstance).toBe(sent.roomInstance);
            await expect(dialog.getByRole('button', { name: 'Invite OneTapGuest', exact: true })).toBeHidden();
            await dialog.getByRole('button', { name: 'Done', exact: true }).click();
            await expect(prompt(host)).toBeHidden();
            if (kind === 'bobross') {
                await host.locator('[data-leave]').click();
                await expect(hostRoom).toHaveText('#lobby');
                await command(host, 'join', [room]);
                await expect(hostRoom).toHaveText(room);
                await expect(host.getByRole('button', { name: 'Invite people', exact: true })).toBeVisible();
                await expect(prompt(host)).toBeHidden();
            }
        }
    } finally { await fixture.close(); }
});

test('a dismissed room invitation can be retried after the cooldown without closing the picker', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, roomShare: true });
    try {
        const host = await fixture.visitor('RetryHost'), guest = await fixture.visitor('RetryGuest');
        const room = '#watch-invite-retry';
        await create(host, room);
        await host.clock.install();
        const inline = host.locator('[data-new-room-invite]');
        const offer = guest.locator('[data-game-offer]');
        const attempts = () => fixture.inbound.filter(frame => frame.nick === 'RetryHost' && frame.name === 'invite' && frame.ch === room);
        const held = fixture.holdServerFrames('RetryHost');
        await inline.getByRole('button', { name: 'Invite RetryGuest', exact: true }).click();
        await expect(offer.getByRole('status')).toContainText('RetryHost invited you');
        await offer.getByRole('button', { name: 'Not now', exact: true }).click();
        await expect(offer).toBeHidden();

        await inline.getByRole('button', { name: 'Not now', exact: true }).click();
        const invitePeople = host.getByRole('button', { name: 'Invite people', exact: true });
        await invitePeople.click();
        const picker = host.getByRole('dialog', { name: 'Invite to this room' });
        const sending = picker.getByRole('button', { name: 'Sending… RetryGuest', exact: true });
        await expect(sending).toBeDisabled();
        await sending.dispatchEvent('click');
        expect(attempts()).toHaveLength(1);
        held.release();
        await expect(picker.locator('[data-room-invite-status]')).toHaveText('Invitation sent to RetryGuest.');
        await picker.getByRole('button', { name: 'Done', exact: true }).click();
        await invitePeople.click();
        const sent = picker.getByRole('button', { name: 'Invited RetryGuest', exact: true });
        await expect(sent).toBeDisabled();
        await sent.dispatchEvent('click');
        expect(attempts()).toHaveLength(1);
        await expect(offer).toBeHidden();

        await host.clock.fastForward(20_000);
        await picker.getByRole('button', { name: 'Invite RetryGuest', exact: true }).click();
        await offer.getByRole('button', { name: 'Join room', exact: true }).click();
        await expect(guest.locator('[data-chat-context]')).toHaveText(room);
        expect(attempts()).toHaveLength(2);
        expect(attempts()[0].roomInstance).toBe(attempts()[1].roomInstance);
    } finally { await fixture.close(); }
});

test('one-tap invites respect visitor blocks and private room membership', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL);
    try {
        const host = await fixture.visitor('QuietHost'), guest = await fixture.visitor('QuietGuest');
        await create(host, '#jam-private-pick');
        const invite = host.getByRole('button', { name: 'Invite people', exact: true });
        const dialog = host.getByRole('dialog', { name: 'Invite to this room' });
        const offer = guest.locator('[data-game-offer]');
        await command(guest, 'block', ['QuietHost'], '#stalemate');
        await expect(guest.locator('[data-chat-context]')).toHaveText('#lobby');
        await expect(host.locator('[data-new-room-invite-action]')).toBeHidden();
        await host.locator('[data-new-room-invite-skip]').click();
        await invite.click();
        await expect(dialog.getByRole('button', { name: 'Copy link' })).toBeHidden();
        await dialog.getByRole('button', { name: 'Invite QuietGuest', exact: true }).click();
        await expect(dialog.locator('[data-room-invite-status]')).toHaveText('Couldn’t invite QuietGuest. You can try again.');
        await expect(offer).toBeHidden();
        await command(guest, 'unblock', ['QuietHost'], '#stalemate');
        await dialog.getByRole('button', { name: 'Invite QuietGuest', exact: true }).click();
        await expect(dialog.locator('[data-room-invite-status]')).toHaveText('Invitation sent to QuietGuest.');
        await offer.getByRole('button', { name: 'Join room', exact: true }).click();
        await expect(guest.locator('[data-chat-context]')).toHaveText('#jam-private-pick');
        await expect(guest.getByRole('button', { name: 'Invite people', exact: true })).toBeHidden();
    } finally { await fixture.close(); }
});

test('an unrelated command error cannot cancel a pending direct room invite', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, roomShare: true });
    try {
        const host = await fixture.visitor('OfferHost'), guest = await fixture.visitor('OfferGuest', { width: 320, height: 568 });
        const room = '#bobross-offer-queue';
        await create(host, room);
        await host.locator('[data-new-room-invite]').getByRole('button', { name: 'Invite OfferGuest', exact: true }).click();
        const offer = guest.locator('[data-game-offer]'), status = offer.getByRole('status');
        await expect(status).toContainText('OfferHost invited you');
        const held = fixture.holdServerFrames('OfferGuest');
        await command(guest, 'definitelyunknown');
        const unrelatedError = frame => frame.t === 'notice' && frame.text.includes('Unknown command');
        await expect.poll(() => held.frames.some(raw => unrelatedError(JSON.parse(raw)))).toBe(true);
        await offer.getByRole('button', { name: 'Join room', exact: true }).click();
        await expect(status).toHaveText('Joining Bob Ross paint-along…');
        await expect.poll(() => held.frames.some(raw => JSON.parse(raw).ch?.name === room)).toBe(true);
        held.releaseThrough(unrelatedError);
        await expect(guest.locator('[data-toast]')).toContainText('Unknown command');
        await expect(status).toHaveText('Joining Bob Ross paint-along…');
        held.release();
        await expect(guest.locator('[data-chat-context]')).toHaveText(room);
        await expect(offer).toBeHidden();
    } finally { await fixture.close(); }
});

test('a stale direct room invite cannot join its replacement', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, roomShare: true });
    try {
        const host = await fixture.visitor('ReopenHost'), guest = await fixture.visitor('ReopenGuest');
        const room = '#bobross-offer-reopen', offer = guest.locator('[data-game-offer]');
        const invite = async () => {
            await host.locator('[data-new-room-invite]').getByRole('button', { name: 'Invite ReopenGuest', exact: true }).click();
            await expect(offer.getByRole('status')).toContainText('ReopenHost invited you');
            await host.locator('[data-new-room-invite-skip]').click();
        };
        const join = offer.getByRole('button', { name: 'Join room', exact: true });
        await create(host, room);
        await invite();
        await command(host, 'close', [], room);
        await expect(host.locator('[data-chat-context]')).toHaveText('#lobby');
        await create(host, room);
        await join.click();
        await expect(guest.locator('[data-toast]')).toContainText('It may have closed');
        await expect(guest.locator('[data-chat-context]')).toHaveText('#lobby');
        await expect(offer).toBeHidden();
        await invite();
        await join.click();
        await expect(guest.locator('[data-chat-context]')).toHaveText(room);
        const attempts = fixture.inbound.filter(frame => frame.nick === 'ReopenGuest' && frame.name === 'join' && frame.args[0] === room);
        expect(attempts.map(frame => frame.roomInstance)).toHaveLength(2);
        expect(attempts[0].roomInstance).not.toBe(attempts[1].roomInstance);
    } finally { await fixture.close(); }
});

test('a fresh protected room link survives a reload before the room join is confirmed', async ({ browser, baseURL }) => {
    const room = '#bobross-protected-reload';
    const guestName = 'ProtectedLinkGuest';
    let interrupted = false;
    const fixture = await community(browser, baseURL, { openRooms: true, roomShare: true,
        intercept(nick, frame) {
            if (interrupted || nick !== guestName || frame.name !== 'join' || frame.args[0] !== room) return false;
            interrupted = true;
            return true;
        }
    });
    try {
        const host = await fixture.visitor('ProtectedLinkHost');
        await create(host, room);
        const ref = await host.evaluate(name => window.__lobby.chans.get(name).keepRef, room);
        const hash = '#' + new URLSearchParams({ room, ref });
        const guest = await fixture.visitor(guestName, { width: 320, height: 568 }, false, false, hash);
        const attempted = () => fixture.inbound.filter(frame => frame.nick === guestName && frame.name === 'join' && frame.args[0] === room);
        await expect.poll(() => attempted().length).toBe(1);
        expect(new URL(guest.url()).hash).toBe(hash);
        await expect(guest.locator('[data-chat-context]')).toHaveText('#lobby');
        await guest.reload();
        await guest.locator('[data-enter]').click();
        await expect(guest.locator('[data-chat-context]')).toHaveText(room);
        expect(new URL(guest.url()).hash).toBe('');
        expect(attempted().map(frame => [frame.roomInstance, frame.roomInvite])).toEqual([[ref, true], [ref, true]]);
    } finally { await fixture.close(); }
});

for (const [legacy, joinAgain] of [[false, false], [false, true], [true, false], [true, true]]) {
    test(`Back before the initial room-link reply ${joinAgain ? 'preserves a newer deliberate join' : 'cancels the exact admission'}${legacy ? ' with an untagged relay' : ''}`, async ({ browser, baseURL }) => {
        const fixture = await community(browser, baseURL, { openRooms: true, openDemo: true,
            mapServerFrame(frame) {
                if (!legacy || !['join', 'room-invite-result'].includes(frame.t)) return frame;
                const untagged = { ...frame };
                delete untagged.roomLinkRetry;
                return untagged;
            }
        });
        try {
            const host = await fixture.visitor('BackLinkHost');
            const nick = 'BackLinkGuest';
            const guest = await fixture.visitor(nick, { width: 390, height: 844 });
            const room = '#bobross-back-link';
            await create(host, room);
            const ref = await host.evaluate(name => __lobby.chans.get(name).keepRef, room);
            const hash = '#' + new URLSearchParams({ room, ref });
            const context = guest.locator('[data-chat-context]');
            const composer = guest.locator('[data-text]');
            const held = fixture.holdServerFrames(nick);

            await guest.evaluate(shared => { location.hash = shared; }, hash);
            const admitted = () => held.frames.map(raw => JSON.parse(raw))
                .find(frame => frame.t === 'join' && frame.ch.name === room && frame.ch.keepRef === ref);
            await expect.poll(admitted).toBeDefined();
            const request = fixture.inbound.find(frame => frame.nick === nick && frame.roomInvite && frame.roomInstance === ref);
            expect(request.roomLinkRetry).toMatch(/^[a-f0-9]{32}$/);
            expect(admitted().roomLinkRetry).toBe(legacy ? undefined : request.roomLinkRetry);
            await guest.goBack();
            await expect.poll(() => new URL(guest.url()).hash).toBe('');
            await expect(context).toHaveText('#lobby');

            if (joinAgain) {
                const line = '/j ' + room;
                await composer.fill(line);
                await guest.locator('[data-send]').click();
                await expect.poll(() => fixture.inbound.some(frame => frame.nick === nick && frame.text === line)).toBe(true);
            } else {
                await composer.fill('Unsent lobby message');
            }
            held.release();

            const departures = () => fixture.inbound.filter(frame => frame.nick === nick && frame.name === 'part');
            if (joinAgain) {
                await expect(context).toHaveText(room);
                expect(departures()).toHaveLength(0);
            } else {
                await expect.poll(departures).toEqual([expect.objectContaining({ ch: room, roomInstance: ref, roomLinkRetry: request.roomLinkRetry })]);
                await expect.poll(() => host.evaluate(name => __lobby.chans.get(name).count, room)).toBe(1);
                await expect(context).toHaveText('#lobby');
                await expect(composer).toHaveValue('Unsent lobby message');
                await expect(guest.locator('[data-tabs] [role="tab"]').filter({ hasText: room })).toHaveCount(0);
            }
        } finally { await fixture.close(); }
    });
}

test('an earlier room join cannot clear a newer link before its hash change is handled', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, openDemo: true });
    try {
        const host = await fixture.visitor('LatestLinkHost');
        const guestName = 'LatestLinkGuest';
        const guest = await fixture.visitor(guestName);
        const first = '#bobross-first-link', next = '#watch-latest-link';
        const roomHash = async room => {
            await create(host, room);
            const ref = await host.evaluate(name => window.__lobby.chans.get(name).keepRef, room);
            return '#' + new URLSearchParams({ room, ref });
        };
        const firstHash = await roomHash(first), nextHash = await roomHash(next);
        const held = fixture.holdServerFrames(guestName);
        const joinsFirst = raw => { const m = JSON.parse(raw); return m.t === 'join' && m.ch.name === first; };
        await guest.evaluate(hash => { location.hash = hash; }, firstHash);
        await expect.poll(() => held.frames.some(joinsFirst)).toBe(true);
        const earlierJoin = held.frames.splice(held.frames.findIndex(joinsFirst), 1)[0];
        // The real earlier server response is ready while the browser still
        // has the latest same-document navigation's hashchange event queued.
        await guest.evaluate(({ hash, data }) => {
            location.hash = hash;
            window.__lobby.ws.onmessage({ data });
        }, { hash: nextHash, data: earlierJoin });
        await expect.poll(() => fixture.inbound.filter(frame => frame.nick === guestName && frame.name === 'join')
            .map(frame => frame.args[0])).toEqual([first, next]);
        held.release();
        await expect(guest.locator('[data-chat-context]')).toHaveText(next);
        expect(new URL(guest.url()).hash).toBe('');
    } finally { await fixture.close(); }
});

test('a replacement room invitation never changes the room instance of the displayed offer', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, roomShare: true });
    try {
        const host = await fixture.visitor('NewRoomHost'), guest = await fixture.visitor('NewRoomGuest');
        const room = '#watch-offer-replace', offer = guest.locator('[data-game-offer]');
        const invite = async () => {
            await create(host, room);
            await host.locator('[data-new-room-invite]').getByRole('button', { name: 'Invite NewRoomGuest', exact: true }).click();
            await expect(host.locator('[data-room-invite-status]')).toHaveText('Invitation sent to NewRoomGuest.');
            await host.locator('[data-new-room-invite-skip]').click();
        };
        const join = offer.getByRole('button', { name: 'Join room', exact: true });
        await invite();
        await expect(join).toBeVisible();
        await command(host, 'close', [], room);
        await expect(host.locator('[data-chat-context]')).toHaveText('#lobby');
        await invite();
        await command(guest, 'definitelyunknown');
        await expect(guest.locator('[data-toast]')).toContainText('Unknown command');

        // The first action still targets the visible original offer; a
        // separately received fresh invitation may then be accepted.
        await join.click();
        await expect(guest.locator('[data-toast]')).toContainText('It may have closed');
        await expect(guest.locator('[data-chat-context]')).toHaveText('#lobby');
        await expect(join).toBeEnabled();
        await join.click();
        await expect(guest.locator('[data-chat-context]')).toHaveText(room);
        const invited = fixture.inbound.filter(frame => frame.nick === 'NewRoomHost' && frame.name === 'invite' && frame.ch === room);
        const joins = fixture.inbound.filter(frame => frame.nick === 'NewRoomGuest' && frame.name === 'join' && frame.args[0] === room);
        expect(invited).toHaveLength(2);
        expect(joins.map(frame => frame.roomInstance)).toEqual(invited.map(frame => frame.roomInstance));
    } finally { await fixture.close(); }
});

test('a burst of room invitations keeps the visible offer stable and dismissal advances the queue', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, roomShare: true });
    try {
        const host = await fixture.visitor('QueueHost'), guest = await fixture.visitor('QueueGuest', { width: 320, height: 568 });
        const rooms = ['#bobross-visible-offer', '#jam-queued-first', '#watch-queued-second', '#watch-queued-third', '#watch-queued-fourth', '#watch-queued-fifth'];
        const offer = guest.locator('[data-game-offer]'), status = offer.getByRole('status');
        const join = offer.getByRole('button', { name: 'Join room', exact: true });
        for (const room of rooms) {
            await create(host, room);
            await host.locator('[data-new-room-invite]').getByRole('button', { name: 'Invite QueueGuest', exact: true }).click();
            await expect(host.locator('[data-room-invite-status]')).toHaveText('Invitation sent to QueueGuest.');
            await host.locator('[data-new-room-invite-skip]').click();
            if (room === rooms[0]) {
                await expect(status).toHaveText('QueueHost invited you to Bob Ross paint-along.');
                await join.focus();
            }
        }
        await command(guest, 'definitelyunknown');
        await expect(guest.locator('[data-toast]')).toContainText('Unknown command');
        await expect(join).toBeFocused();
        await expect(status).toHaveText('QueueHost invited you to Bob Ross paint-along.');
        await join.press('Enter');
        await expect(guest.locator('[data-chat-context]')).toHaveText(rooms[0]);
        await expect(status).toHaveText('QueueHost invited you to Watch together.');
        await offer.getByRole('button', { name: 'Not now', exact: true }).click();
        await join.click();
        await expect(guest.locator('[data-chat-context]')).toHaveText(rooms[3]);
    } finally { await fixture.close(); }
});

test('a standalone share link works in a tab already connected to Hang Out', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, openDemo: true });
    try {
        const host = await fixture.visitor('LinkOwner'), guest = await fixture.visitor('LinkVisitor');
        const room = '#bobross-link-tab';
        await create(host, room);
        await host.locator('[data-new-room-invite-action]').click();
        const link = new URL(await host.getByRole('textbox', { name: 'Room invite link' }).inputValue());
        const openSameTab = async () => guest.evaluate(hash => { location.hash = hash; }, link.hash);
        await openSameTab();
        await expect(guest.locator('[data-chat-context]')).toHaveText(room);
        await expect.poll(() => guest.evaluate(() => location.hash)).toBe('');

        // The second paste switches to the existing exact room without
        // reconnecting or sending a redundant join request.
        await select(guest, '#lobby');
        await openSameTab();
        await expect(guest.locator('[data-chat-context]')).toHaveText(room);
        await expect.poll(() => guest.evaluate(() => location.hash)).toBe('');
        const joins = fixture.inbound.filter(frame => frame.nick === 'LinkVisitor' && frame.name === 'join' && frame.args[0] === room);
        expect(joins).toHaveLength(1);
        expect(joins[0].roomInstance).toMatch(/^[a-f0-9]{32}$/);
    } finally { await fixture.close(); }
});

test('a closed public room link focuses Browse after retry', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, openDemo: true, openGuestDemo: true, limits: { roomMax: 2 } });
    try {
        const host = await fixture.visitor('ClosedRoomHost');
        const seated = await fixture.visitor('ClosedSeatedVisitor');
        const room = '#bobross-closed-link';
        await create(host, room);
        await command(seated, 'join', [room]);
        await expect(seated.locator('[data-chat-context]')).toHaveText(room);
        const ref = await host.evaluate(name => __lobby.chans.get(name).keepRef, room);
        const hash = '#' + new URLSearchParams({ room, ref }).toString();
        const guest = await fixture.visitor('ClosedRetryVisitor', undefined, false, false, hash);
        const invitation = guest.getByRole('region', { name: 'Room invitation' });
        const retry = invitation.getByRole('button', { name: 'Retry join' });
        await expect(invitation.getByRole('status')).toContainText('is full');

        await retry.focus();
        fixture.disconnect('ClosedRetryVisitor', 1012);
        await expect(guest.locator('[data-connection]')).toHaveText('Reconnecting…');
        await expect(retry).toBeFocused();
        await expect(retry).toHaveAttribute('aria-disabled', 'true');
        await expect(guest.locator('[data-connection]')).toHaveText('Connected');

        await command(host, 'close', [], room);
        await expect(seated.locator('[data-chat-context]')).toHaveText('#lobby');
        await retry.press('Enter');
        await expect(invitation.getByRole('status')).toContainText('This room link is no longer available.');
        const browse = invitation.getByRole('button', { name: 'Browse open rooms' });
        await expect(browse).toBeFocused();
        await expect(retry).toBeHidden();
        await expect(guest.locator('[data-chat-context]')).toHaveText('#lobby');
        await browse.press('Enter');
        await expect(guest.locator('[data-room-directory-title]')).toBeFocused();
        await expect(invitation).toBeHidden();
    } finally { await fixture.close(); }
});

test('a full room share link can retry the same room after a seat opens', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, openDemo: true, limits: { roomMax: 2 } });
    try {
        const host = await fixture.visitor('FullRoomHost');
        const seated = await fixture.visitor('SeatedVisitor');
        const room = '#bobross-full-link';
        await create(host, room);
        await command(seated, 'join', [room]);
        await expect(seated.locator('[data-chat-context]')).toHaveText(room);

        const ref = await host.evaluate(name => __lobby.chans.get(name).keepRef, room);
        const hash = '#' + new URLSearchParams({ room, ref }).toString();
        const guest = await fixture.visitor('RetryVisitor', { width: 390, height: 844 }, false, false, hash);
        const invitation = guest.getByRole('region', { name: 'Room invitation' });
        const retry = invitation.getByRole('button', { name: 'Retry join' });
        const attempts = () => fixture.inbound.filter(frame => frame.nick === 'RetryVisitor'
            && frame.name === 'join' && frame.args[0] === room);

        await expect(invitation.getByRole('status')).toContainText('is full');
        await expect(retry).toBeInViewport();
        await expect(guest.locator('[data-chat-context]')).toHaveText('#lobby');
        expect(await guest.evaluate(() => location.hash)).toBe(hash);
        expect(attempts()).toHaveLength(1);

        fixture.disconnect('RetryVisitor', 1012);
        const connection = guest.locator('[data-connection]');
        await expect(connection).toHaveText('Reconnecting…');
        await expect(connection).toHaveText('Connected');
        await expect(retry).toBeEnabled();
        expect(attempts()).toHaveLength(1);

        await command(seated, 'part', [], room);
        await expect(seated.locator('[data-chat-context]')).toHaveText('#lobby');
        const held = fixture.holdServerFrames('RetryVisitor');
        await retry.click();
        await expect(invitation.getByRole('status')).toHaveText('Joining the room…');
        await expect(retry).toHaveAttribute('aria-disabled', 'true');
        await retry.dispatchEvent('click');
        await expect.poll(() => held.frames.some(raw => {
            const frame = JSON.parse(raw);
            return frame.t === 'join' && frame.ch.name === room;
        })).toBe(true);
        expect(attempts().map(frame => frame.roomInstance)).toEqual([ref, ref]);
        held.release();

        await expect(guest.locator('[data-chat-context]')).toHaveText(room);
        await expect(invitation).toBeHidden();
        expect(await guest.evaluate(() => location.hash)).toBe('');
    } finally { await fixture.close(); }
});

for (const joinAgain of [false, true]) {
    test(`dismissing a room link with a late acceptance ${joinAgain ? 'preserves a newer deliberate join' : 'releases the exact seat'}`, async ({ browser, baseURL }) => {
        const fixture = await community(browser, baseURL, { openRooms: true, openDemo: true, limits: { roomMax: 2 }, commandStep: joinAgain ? 5000 : 0 });
        try {
            const host = await fixture.visitor('LateRoomHost');
            const seated = await fixture.visitor('LateSeatedVisitor');
            const room = '#bobross-late-link';
            await create(host, room);
            await command(seated, 'join', [room]);
            await expect(seated.locator('[data-chat-context]')).toHaveText(room);

            const ref = await host.evaluate(name => __lobby.chans.get(name).keepRef, room);
            const hash = '#' + new URLSearchParams({ room, ref }).toString();
            const guest = await fixture.visitor('LateLinkVisitor', { width: 390, height: 844 }, false, false, hash);
            const invitation = guest.getByRole('region', { name: 'Room invitation' });
            const retry = invitation.getByRole('button', { name: 'Retry join' });
            const context = guest.locator('[data-chat-context]');
            const composer = guest.locator('[data-text]');
            await expect(retry).toBeEnabled();

            await command(seated, 'part', [], room);
            await expect(seated.locator('[data-chat-context]')).toHaveText('#lobby');
            if (!joinAgain) for (let index = 0; index < 7; index++) await command(guest, 'who');
            await guest.clock.install();
            const held = fixture.holdServerFrames('LateLinkVisitor');
            await retry.click();
            const acceptance = () => held.frames.map(raw => JSON.parse(raw))
                .find(frame => frame.t === 'join' && frame.ch.name === room);
            await expect.poll(() => acceptance()?.roomLinkRetry).toMatch(/^[a-f0-9]{32}$/);
            const requests = fixture.inbound.filter(frame => frame.nick === 'LateLinkVisitor' && frame.roomInvite && frame.roomInstance === ref);
            expect(requests).toHaveLength(2);
            const [initialRequest, request] = requests;
            expect(initialRequest.roomLinkRetry).toMatch(/^[a-f0-9]{32}$/);
            expect(request.roomLinkRetry).not.toBe(initialRequest.roomLinkRetry);
            expect(acceptance().roomLinkRetry).toBe(request.roomLinkRetry);
            expect(acceptance().ch.keepRef).toBe(ref);

            await guest.clock.fastForward(20_001);
            await invitation.getByRole('button', { name: 'Not now' }).click();
            await expect(invitation).toBeHidden();
            expect(await guest.evaluate(() => location.hash)).toBe('');
            if (joinAgain) {
                const line = '/j ' + room;
                await composer.fill(line);
                await guest.locator('[data-send]').click();
                await expect.poll(() => fixture.inbound.some(frame => frame.nick === 'LateLinkVisitor' && frame.text === line)).toBe(true);
            } else {
                await composer.fill('Unsent lobby message');
            }

            held.release();
            const departures = () => fixture.inbound.filter(frame => frame.nick === 'LateLinkVisitor' && frame.name === 'part');
            if (joinAgain) {
                await expect(context).toHaveText(room);
                expect(departures()).toHaveLength(0);
            } else {
                await expect(guest.locator('[data-toast]')).toContainText('Please wait 1s');
                const exactPart = expect.objectContaining({ ch: room, roomInstance: ref, roomLinkRetry: request.roomLinkRetry });
                expect(departures()).toEqual([exactPart]);
                expect(await host.evaluate(name => __lobby.chans.get(name).count, room)).toBe(2);
                fixture.advance(1000);
                await expect.poll(async () => {
                    await guest.clock.runFor(1000);
                    return departures();
                }).toEqual([exactPart, exactPart]);
                await expect.poll(() => host.evaluate(name => __lobby.chans.get(name).count, room)).toBe(1);
                await expect(context).toHaveText('#lobby');
                await expect(composer).toHaveValue('Unsent lobby message');
                await expect(guest.locator('[data-tabs] [role="tab"]').filter({ hasText: room })).toHaveCount(0);
            }
        } finally { await fixture.close(); }
    });
}

test('an exact room invite survives an exhausted command budget', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, openDemo: true, commandStep: 0 });
    try {
        const host = await fixture.visitor('BudgetRoomHost');
        const guest = await fixture.visitor('BudgetLinkVisitor', { width: 390, height: 844 });
        const room = '#bobross-budget-link';
        await create(host, room);
        const ref = await host.evaluate(name => __lobby.chans.get(name).keepRef, room);
        const hash = '#' + new URLSearchParams({ room, ref }).toString();
        for (let index = 0; index < 9; index++) await command(guest, 'who');
        await guest.evaluate(shared => { location.hash = shared; }, hash);

        const invitation = guest.getByRole('region', { name: 'Room invitation' });
        await expect(invitation.getByRole('status')).toHaveText('Wait a moment, then retry joining ' + room + '.');
        expect(await guest.evaluate(() => location.hash)).toBe(hash);
        await expect(guest.locator('[data-chat-context]')).toHaveText('#lobby');

        fixture.advance(1000);
        await invitation.getByRole('button', { name: 'Retry join' }).click();
        await expect(guest.locator('[data-chat-context]')).toHaveText(room);
        await expect(invitation).toBeHidden();
        expect(await guest.evaluate(() => location.hash)).toBe('');
    } finally { await fixture.close(); }
});

test('a new room link supersedes a late retry before hashchange runs', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, openDemo: true, limits: { roomMax: 2 } });
    try {
        const host = await fixture.visitor('PriorLinkHost');
        const seated = await fixture.visitor('PriorSeatedVisitor');
        const first = '#bobross-prior-link', next = '#watch-new-link';
        const share = async room => {
            await create(host, room);
            const ref = await host.evaluate(name => __lobby.chans.get(name).keepRef, room);
            return { ref, hash: '#' + new URLSearchParams({ room, ref }) };
        };
        const prior = await share(first), latest = await share(next);
        await command(seated, 'join', [first]);
        await expect(seated.locator('[data-chat-context]')).toHaveText(first);
        const guest = await fixture.visitor('NewLinkVisitor', undefined, false, false, prior.hash);
        const retry = guest.getByRole('button', { name: 'Retry join', exact: true });
        await expect(retry).toBeEnabled();
        await command(seated, 'part', [], first);
        await expect(seated.locator('[data-chat-context]')).toHaveText('#lobby');

        const held = fixture.holdServerFrames('NewLinkVisitor');
        await retry.click();
        const firstJoin = raw => {
            const frame = JSON.parse(raw);
            return frame.t === 'join' && frame.ch.name === first && frame.roomLinkRetry;
        };
        await expect.poll(() => held.frames.some(firstJoin)).toBe(true);
        const priorJoin = held.frames.splice(held.frames.findIndex(firstJoin), 1)[0];
        const immediatelyActive = await guest.evaluate(({ hash, data }) => {
            location.hash = hash;
            __lobby.ws.onmessage({ data });
            return document.querySelector('[data-chat-context]').textContent;
        }, { hash: latest.hash, data: priorJoin });
        expect(immediatelyActive).toBe('#lobby');
        await expect.poll(() => fixture.inbound.filter(frame => frame.nick === 'NewLinkVisitor' && frame.name === 'part'))
            .toEqual([expect.objectContaining({ ch: first, roomInstance: prior.ref })]);
        held.release();

        await expect(guest.locator('[data-chat-context]')).toHaveText(next);
        await expect(guest.getByRole('region', { name: 'Room invitation' })).toBeHidden();
        expect(await guest.evaluate(() => location.hash)).toBe('');
    } finally { await fixture.close(); }
});

test('the phone invite sheet returns focus to reconnect when its host goes offline', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, openDemo: true, openGuestDemo: true });
    try {
        const host = await fixture.visitor('OfflineInviteHost', { width: 320, height: 568 });
        await fixture.visitor('AvailableInviteGuest');
        await create(host, '#offline-invite');
        await host.locator('.phonetabs [data-show="people"]').click();
        await host.getByRole('button', { name: 'Invite friends', exact: true }).click();
        const invite = host.getByRole('dialog', { name: 'Invite to this room' });
        await expect(invite.getByRole('button', { name: 'Invite AvailableInviteGuest', exact: true })).toBeFocused();
        fixture.disconnect('OfflineInviteHost', 1000);
        await expect(host.locator('[data-connection]')).toHaveText('Offline');
        await expect(invite).toBeHidden();
        await expect(host.getByRole('button', { name: 'Try again', exact: true })).toBeFocused();
    } finally { await fixture.close(); }
});

test('a busy phone invite list keeps sharing usable and refreshes a reconnected visitor', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, roomShare: true });
    try {
        const host = await fixture.visitor('BusyHost', { width: 320, height: 568 });
        const guest = await fixture.visitor('ZetaGuest', { width: 320, height: 568 });
        await fixture.populateLobby(8);
        await create(host, '#busy-room');
        const inline = host.locator('[data-new-room-invite]');
        const inlineRoster = inline.locator('[data-room-invite-people]');
        await expect(inlineRoster.getByRole('listitem')).toHaveCount(9);
        expect(await inlineRoster.evaluate(list => list.scrollWidth > list.clientWidth)).toBe(true);
        await expect(inline.getByRole('button', { name: 'Share link or email', exact: true })).toBeInViewport({ ratio: 1 });
        await expect(inline.getByRole('button', { name: 'Not now', exact: true })).toBeInViewport({ ratio: 1 });
        await host.locator('[data-new-room-invite-action]').click();
        const dialog = host.getByRole('dialog', { name: 'Invite to this room' });
        const roster = dialog.locator('[data-room-invite-people]');
        const invite = dialog.getByRole('button', { name: 'Invite ZetaGuest', exact: true });
        await expect(roster.getByRole('listitem')).toHaveCount(9);
        expect(await roster.evaluate(list => list.scrollHeight > list.clientHeight)).toBe(true);
        await expect(dialog.getByRole('button', { name: 'Copy link', exact: true })).toBeInViewport();
        await expect(dialog.getByRole('button', { name: 'Invite by email', exact: true })).toBeInViewport();
        const search = dialog.getByRole('searchbox', { name: 'Find a person' });
        await expect(search).toBeVisible();
        await search.fill('unmatched');
        await expect(dialog.getByText('No names match your search.')).toBeVisible();
        await search.fill('zeta');
        await expect(roster.getByRole('listitem')).toHaveCount(1);
        await expect(invite).toBeVisible();

        const held = fixture.holdServerFrames('BusyHost');
        fixture.disconnect('ZetaGuest');
        await expect(guest.locator('[data-connection]')).toHaveText('Offline');
        await guest.locator('[data-reconnect]').click();
        await expect(guest.locator('[data-connection]')).toHaveText('Connected');
        await invite.click();
        await expect.poll(() => held.frames.some(raw => JSON.parse(raw).t === 'room-person-invite-result')).toBe(true);
        held.release();
        await expect(dialog.locator('[data-room-invite-status]')).toHaveText('Couldn’t invite ZetaGuest. You can try again.');
        const offer = guest.locator('[data-game-offer]');
        await expect(offer).toBeHidden();
        await invite.click();
        await expect(dialog.locator('[data-room-invite-status]')).toHaveText('Invitation sent to ZetaGuest.');
        await offer.getByRole('button', { name: 'Join room', exact: true }).click();
        await expect(guest.locator('[data-chat-context]')).toHaveText('#busy-room');
        const attempts = fixture.inbound.filter(frame => frame.nick === 'BusyHost' && frame.name === 'invite');
        expect(attempts).toHaveLength(2);
        expect(attempts[0].personPeer).not.toBe(attempts[1].personPeer);
    } finally { await fixture.close(); }
});

test('Watch sharing stays under the pointer as a guest enters', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, roomShare: true });
    try {
        const viewport = { width: 1280, height: 800 };
        const host = await fixture.visitor('EditingHost', viewport);
        const guest = await fixture.visitor('JoiningGuest', viewport);
        await host.locator('[data-start="watch"]').click();
        const prompt = host.locator('[data-new-room-invite]');
        await expect(prompt).toBeVisible();
        await prompt.getByRole('button', { name: 'Invite JoiningGuest', exact: true }).click();
        const offer = guest.locator('[data-game-offer]').getByRole('button', { name: 'Join room', exact: true });
        await expect(offer).toBeVisible();
        const field = host.locator('[data-act-url]');
        await field.focus();
        await expect(prompt).toBeVisible();
        const video = 'Dws9G6UFyUQ';
        await field.fill(video);
        const invitePeople = host.locator('[data-room-share]');
        await expect(invitePeople).toBeVisible();
        const load = host.locator('[data-act-submit]');
        await load.scrollIntoViewIfNeeded();
        const box = await load.boundingBox();
        await host.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await host.mouse.down();
        try {
            await offer.click();
            await expect(guest.locator('[data-activity]')).toBeVisible();
            await expect(prompt).toBeHidden();
        } finally {
            await host.mouse.up();
        }
        await expect.poll(() => guest.evaluate(() => window.__lobbyRoom.state.room.video?.source.id)).toBe(video);
        const later = await fixture.visitor('LateGuest', viewport);
        await invitePeople.click();
        const sheet = host.getByRole('dialog', { name: 'Invite to this room' });
        await sheet.getByRole('button', { name: 'Invite LateGuest', exact: true }).click();
        await expect(later.locator('[data-game-offer]').getByRole('button', { name: 'Join room', exact: true })).toBeVisible();
    } finally {
        await fixture.close();
    }
});

test('compact public Jam keeps the shared address ahead of optional room audio', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, {
        openRooms: true, openDemo: true,
        mapServerFrame: frame => frame.t === 'hello' ? { ...frame, features: { ...frame.features, arcadeMedia: 1 } } : frame
    });
    try {
        const host = await fixture.visitor('JamMusicHost', { width: 1280, height: 800 });
        const guest = await fixture.visitor('JamMusicGuest', { width: 320, height: 568 });
        await host.getByRole('button', { name: 'Jam', exact: true }).click();
        await host.getByRole('button', { name: 'Invite JamMusicGuest', exact: true }).click();
        await guest.locator('[data-game-offer]').getByRole('button', { name: 'Join room', exact: true }).click();
        const call = guest.getByRole('button', { name: 'Room call', exact: true });
        const offer = guest.getByRole('form', { name: 'Room call (optional)' });
        const mic = offer.getByRole('checkbox', { name: 'Microphone' });
        const camera = offer.getByRole('checkbox', { name: 'Camera' });
        const address = guest.getByRole('textbox', { name: 'Jamulus server address' });
        const copy = guest.getByRole('button', { name: 'Copy server address' });
        const jam = guest.locator('[data-jam]');

        await host.getByLabel('Share a server address').fill('rehearsal.example.test:22124');
        await host.getByRole('button', { name: 'Share Jamulus address' }).click();
        await expect(address).toHaveValue('rehearsal.example.test:22124');
        await expect(address).toBeInViewport({ ratio: 1 });
        await expect(copy).toBeInViewport({ ratio: 1 });
        await expect(call).toBeInViewport({ ratio: 1 });
        expect(await copy.evaluate(button => Boolean(
            button.compareDocumentPosition(document.querySelector('[data-room-media-join]')) & Node.DOCUMENT_POSITION_FOLLOWING
        ))).toBe(true);

        await call.click();
        await expect(mic).toBeFocused();
        await expect(mic).not.toBeChecked();
        await camera.check();
        await expect(offer.getByRole('button', { name: 'Confirm age first' })).toBeDisabled();
        await guest.setViewportSize({ width: 667, height: 375 });
        await jam.evaluate(panel => { panel.scrollTop = 0; });
        await expect(address).toBeInViewport({ ratio: 1 });
        await expect(copy).toBeInViewport({ ratio: 1 });
        await call.click();
        await expect(mic).toBeFocused();
        await expect(camera).toBeChecked();

        await guest.setViewportSize({ width: 320, height: 568 });
        await offer.getByRole('button', { name: 'Skip for now' }).click();
        await expect(offer).toBeHidden();
        await expect(call).toBeFocused();
        await expect(address).toBeInViewport({ ratio: 1 });
        await expect(copy).toBeInViewport({ ratio: 1 });

        await call.click();
        await expect(mic).toBeFocused();
        await guest.getByRole('button', { name: 'Show room chat', exact: true }).click();
        await call.click();
        const chatOffer = guest.locator('#chat-pane > [data-room-media-join]');
        await expect(chatOffer.getByRole('checkbox', { name: 'Microphone' })).toBeFocused();
        await expect(chatOffer.getByRole('checkbox', { name: 'Camera' })).not.toBeChecked();
        await guest.getByRole('button', { name: 'Back to Jam', exact: true }).click();
        await expect(address).toBeInViewport({ ratio: 1 });
        await expect(copy).toBeInViewport({ ratio: 1 });

        // Inspect the first reconnect render. A later welcome or media socket close
        // can otherwise hide a stale call action before the next locator poll.
        await expect(call).toBeVisible();
        await guest.evaluate(() => {
            const status = document.querySelector('[data-connection]');
            const observer = new MutationObserver(() => {
                if (status.dataset.state !== 'reconnecting') return;
                window.jamCallOnDisconnect = ['[data-call-toggle]', '[data-room-media-join]']
                    .map(selector => document.querySelector(selector).hidden);
                observer.disconnect();
            });
            observer.observe(status, { attributes: true, attributeFilter: ['data-state'] });
        });
        fixture.disconnect('JamMusicGuest', 1012);
        await expect.poll(() => guest.evaluate(() => window.jamCallOnDisconnect)).toEqual([true, true]);
        await guest.getByRole('button', { name: 'Return to room', exact: true }).click();
        await expect(call).toBeVisible();
        await call.click();
        await expect(mic).not.toBeChecked();
        await expect(camera).not.toBeChecked();
    } finally { await fixture.close(); }
});


test('a disconnected phone host loses stale Jam talk controls and announcements in chat', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, {
        openRooms: true, openDemo: true, openGuestDemo: true,
        mapServerFrame: frame => frame.t === 'hello' ? { ...frame, features: { ...frame.features, arcadeMedia: 1 } } : frame
    });
    try {
        const host = await fixture.visitor('PausedHost', { width: 390, height: 844 });
        await host.locator('.phonetabs [data-show="rooms"]').click();
        await host.locator('[data-start="jam"]').click();
        await expect(host.locator('[data-chat-context]')).toHaveText(/^#jam-/);
        const skip = host.locator('[data-room-media-join] [data-entry-skip]');
        if (await skip.isVisible()) await skip.click();
        await host.getByRole('button', { name: 'Pause room talk for music', exact: true }).click();
        await host.locator('[data-room-chat-toggle]').click();
        const note = host.locator('[data-jam-chat-audio-note]');
        const resume = host.locator('[data-jam-chat-audio-resume]');
        const announcement = host.locator('[data-jam-audio-announcement]');
        await expect(note).toBeVisible();
        await expect(announcement).toHaveText('Room talk paused for music.');
        await host.setViewportSize({ width: 568, height: 250 });
        const leave = host.locator('[data-leave]');
        await expect(leave).toBeVisible();
        const leaveBox = await leave.boundingBox();
        expect(Math.min(leaveBox.width, leaveBox.height)).toBeGreaterThanOrEqual(44);
        await leave.click({ trial: true });
        await host.setViewportSize({ width: 390, height: 844 });
        await expect(resume).toBeVisible();
        await resume.focus();
        fixture.disconnect('PausedHost', 1000);
        await expect(host.locator('[data-connection]')).toHaveAttribute('data-state', 'offline');
        await expect(resume).toBeHidden();
        await expect(note).toBeHidden();
        await expect(announcement).toHaveText('');
        await expect(host.locator('[data-jam-audio-mode]')).toBeHidden();
        await expect(host.locator('[data-reconnect]')).toBeVisible();
        await expect(host.locator('[data-reconnect]')).toBeFocused();
        await host.keyboard.press('Enter');
        await expect(host.locator('[data-connection]')).toHaveAttribute('data-state', 'connected');
        await expect(host.locator('[data-reconnect]')).toBeHidden();
        await expect(resume).toBeHidden();
        await expect(announcement).toHaveText('');
    } finally { await fixture.close(); }
});

for (const [openRooms, phoneHost] of [[true, true], [false, true], [true, false], [false, false]]) {
    test(`a Jam host can resume room talk from ${phoneHost ? 'chat on a phone' : 'the Jam stage on desktop'} while the guest keeps typing in ${openRooms ? 'an open' : 'a protected'} room`, async ({ browser, baseURL }) => {
        const fixture = await community(browser, baseURL, {
            openRooms, openDemo: openRooms, openGuestDemo: openRooms,
            mapServerFrame: frame => frame.t === 'hello' ? { ...frame, features: { ...frame.features, arcadeMedia: 1 } } : frame
        });
        try {
            const host = await fixture.visitor('AudioNoticeHost', phoneHost ? { width: 320, height: 568 } : { width: 1280, height: 800 });
            const guest = await fixture.visitor('AudioNoticeGuest', { width: 320, height: 568 });
            if (phoneHost) await host.locator('.phonetabs [data-show="rooms"]').click();
            await host.locator('[data-start="jam"]').click();
            const context = host.locator('[data-chat-context]');
            await expect(context).toHaveText(/^#jam-/);
            const room = await context.textContent();
            await invite(host, guest, room.trim(), 'AudioNoticeGuest');
            const toggle = guest.locator('[data-room-chat-toggle]');
            await toggle.click();
            const composer = guest.getByRole('textbox', { name: 'Message' });
            const draft = 'This room chat draft is unsent.';
            await composer.fill(draft);
            await expect(composer).toBeFocused();

            await guest.evaluate(() => {
                const node = document.querySelector('[data-jam-audio-announcement]');
                window.jamAudioAnnouncements = [];
                if (node) new MutationObserver(() => window.jamAudioAnnouncements.push(node.textContent)).observe(node, { childList: true });
            });
            const editor = host.getByLabel('Share a server address');
            if (!await editor.isVisible()) await host.getByText('Jamulus setup', { exact: true }).click();
            const shareAddress = async address => {
                await editor.fill(address);
                await host.getByRole('button', { name: 'Share Jamulus address', exact: true }).click();
                await expect(guest.locator('[data-jam-native-address]')).toHaveValue(address);
            };
            await shareAddress('rehearsal.example.test:22124');
            const skipCall = host.locator('[data-room-media-join] [data-entry-skip]');
            if (await skipCall.isVisible()) await skipCall.click();
            await host.getByRole('button', { name: 'Pause room talk for music', exact: true }).click();
            const explanation = guest.locator('[data-jam-chat-audio-note]');
            await expect(explanation).toHaveText('Room talk paused for music.');
            await expect(explanation).toBeInViewport({ ratio: 1 });
            await expect(composer).toBeFocused();
            await expect(composer).toHaveValue(draft);
            await shareAddress('replacement.example.test:22125');
            await toggle.click();
            await expect(explanation).toBeHidden();
            await expect(guest.locator('[data-jam-audio-current]')).toContainText('Room talk paused.');
            await toggle.click();
            await expect(explanation).toBeInViewport({ ratio: 1 });
            await composer.focus();
            const hostResume = host.locator('[data-jam-chat-audio-resume]');
            await expect(hostResume).toBeHidden();
            await expect(guest.locator('[data-jam-chat-audio-resume]')).toBeHidden();
            const hostCall = host.getByRole('button', { name: 'Room call', exact: true });
            if (phoneHost) {
                await host.locator('[data-room-chat-toggle]').click();
                await expect(hostResume).toBeInViewport({ ratio: 1 });
                expect((await hostResume.boundingBox()).height).toBeGreaterThanOrEqual(44);
                await hostResume.focus();
                await host.keyboard.press('Enter');
                await expect(hostResume).toBeHidden();
                await expect(hostCall).toBeFocused();
            } else {
                await host.getByRole('button', { name: 'Resume room talk', exact: true }).press('Enter');
                await expect(hostCall).toBeVisible();
            }
            await expect(hostCall).toHaveAttribute('aria-expanded', 'false');
            await expect(host.locator('[data-room-media-join]')).toBeHidden();
            await expect(explanation).toBeHidden();
            await expect(composer).toBeFocused();
            await expect(composer).toHaveValue(draft);
            await expect.poll(() => guest.evaluate(() => window.jamAudioAnnouncements))
                .toEqual(['Room talk paused for music.', 'Room talk is available.']);
        } finally { await fixture.close(); }
    });
}

for (const openRooms of [true, false]) {
    test('short landscape Jam keeps the address actions in view in ' + (openRooms ? 'an open' : 'a protected') + ' room', async ({ browser, baseURL }) => {
        const fixture = await community(browser, baseURL, {
            openRooms, openDemo: openRooms, openGuestDemo: openRooms,
            mapServerFrame: frame => frame.t === 'hello' ? { ...frame, features: { ...frame.features, arcadeMedia: 1 } } : frame
        });
        try {
            const landscape = { width: 568, height: 320 };
            const host = await fixture.visitor('ReflowHost', landscape);
            const guest = await fixture.visitor('ReflowGuest', landscape);
            for (const page of [host, guest]) {
                await page.locator('html').evaluate(html => { html.style.fontSize = '200%'; });
            }
            await host.locator('.phonetabs [data-show="rooms"]').click();
            await host.locator('[data-start="jam"]').click();
            const context = host.locator('[data-chat-context]');
            await expect(context).toHaveText(/^#jam-/);
            await invite(host, guest, (await context.textContent()).trim(), 'ReflowGuest');
            const setup = host.locator('[data-jam-native-alternative]');
            if (!openRooms && !await setup.evaluate(panel => panel.open)) await setup.locator('summary').click();

            const initialAction = async (page, button) => {
                await page.locator('[data-jam]').evaluate(stage => {
                    stage.closest('#chat-pane').scrollTop = 0;
                    stage.scrollTop = 0;
                });
                await expect(button).toBeInViewport({ ratio: 1 });
                expect(await button.evaluate(node => {
                    const { x, y, width, height } = node.getBoundingClientRect();
                    return height >= 44 && node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
                })).toBe(true);
            };
            const share = host.getByRole('button', { name: 'Share Jamulus address', exact: true });
            await initialAction(host, share);
            await host.getByRole('checkbox', { name: 'Camera', exact: true }).check();
            await initialAction(host, share);
            await host.getByRole('button', { name: 'Skip for now' }).click();
            await initialAction(host, share);

            const address = 'reflow.example.test:22124';
            const editor = host.getByLabel('Share a server address');
            await editor.fill(address);
            await host.setViewportSize({ width: 320, height: 568 });
            await host.setViewportSize(landscape);
            await expect(editor).toBeFocused();
            await expect(editor).toHaveValue(address);
            await share.click();
            const guestAddress = guest.getByLabel('Jamulus server address');
            await expect(guestAddress).toHaveValue(address);
            const copy = guest.getByRole('button', { name: 'Copy server address', exact: true });
            await initialAction(guest, copy);
            await guest.getByRole('checkbox', { name: 'Camera', exact: true }).check();
            await initialAction(guest, copy);
            await guest.getByRole('button', { name: 'Skip for now' }).click();
            await initialAction(guest, copy);
            const stage = guest.locator('[data-jam]');
            const bounds = await stage.boundingBox();
            await guest.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
            await guest.mouse.wheel(0, 64);
            await expect.poll(() => stage.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
            await initialAction(guest, copy);
            await guest.evaluate(() => { window.clipboardMode = 'blocked'; });
            await copy.click();
            await expect(guestAddress).toBeFocused();
            expect(await guestAddress.evaluate(input => input.value.slice(input.selectionStart, input.selectionEnd))).toBe(address);
        } finally { await fixture.close(); }
    });
}

test('a protected Jam guest can find a newly shared Jamulus address without hunting for it', async ({ browser, baseURL }) => {
    const f = await community(browser, baseURL, {
        mapServerFrame: frame => frame.t === 'hello' ? { ...frame, features: { ...frame.features, arcadeMedia: 1 } } : frame
    });
    try {
        const guestPhone = { width: 320, height: 568 };
        const host = await f.visitor('AddressHost', { width: 1280, height: 800 });
        const guest = await f.visitor('AddressGuest', guestPhone);
        const cohost = await f.visitor('AddressCohost');
        const room = '#jam-address';
        await create(host, room); await invite(host, guest, room, 'AddressGuest');
        await invite(host, cohost, room, 'AddressCohost');
        await command(host, 'op', ['AddressCohost']);
        const music = guest.getByRole('region', { name: 'Join with Jamulus', exact: true });
        const copy = music.getByRole('button', { name: 'Copy server address' });
        const address = music.getByRole('textbox', { name: 'Jamulus server address' });
        const disclosure = guest.locator('[data-jam-native-alternative] > summary');
        await expect(host.getByLabel('Share a server address')).toBeHidden();
        await expect(music).toBeHidden();
        await disclosure.focus();
        await host.getByText('Jamulus setup', { exact: true }).click();
        await host.getByLabel('Share a server address').fill('rehearsal.example.test:22124');
        await host.getByRole('button', { name: 'Share Jamulus address' }).click();
        await expect(disclosure).toBeFocused();
        await expect(address).toHaveValue('rehearsal.example.test:22124');
        await expect(copy).toBeInViewport({ ratio: 1 });
        await expect(guest.locator('[data-jam-wait]')).toBeHidden();
        await guest.setViewportSize({ width: 667, height: 375 });
        await expect(copy).toBeInViewport({ ratio: 1 });
        await guest.setViewportSize(guestPhone);
        await copy.focus();
        await cohost.getByText('Jamulus setup', { exact: true }).click();
        const cohostAddress = cohost.getByLabel('Share a server address');
        const cohostShare = cohost.getByRole('button', { name: 'Share Jamulus address' });
        await cohostAddress.fill('changed.example.test:22124');
        await cohostShare.click();
        await expect(address).toHaveValue('changed.example.test:22124');
        await expect(copy).toBeFocused();

        // Keep both paths available if a compatible WebJam invitation follows.
        await share(host, FIRST);
        await expect(guest.getByRole('button', { name: 'Copy full invitation' })).toBeVisible();
        await expect(copy).toBeFocused();
        const lateGuest = await f.visitor('AddressLateGuest', { width: 390, height: 844 });
        await invite(host, lateGuest, room, 'AddressLateGuest');
        await expect(lateGuest.getByText('Jamulus music', { exact: true })).toBeVisible();
        await expect(lateGuest.getByRole('button', { name: 'Copy server address' })).toBeInViewport({ ratio: 1 });
        await lateGuest.getByText('Jamulus music', { exact: true }).click();
        await expect(lateGuest.getByRole('button', { name: 'Copy full invitation' })).toBeInViewport({ ratio: 1 });
        const chatToggle = guest.getByRole('button', { name: 'Show room chat', exact: true });
        await chatToggle.click();
        const chat = guest.locator('[data-text]');
        await chat.fill('My chat draft stays open.');
        await expect(chat).toBeFocused();
        await cohostAddress.fill('third.example.test:22124');
        await cohostShare.click();
        await expect(guest.locator('#jam-native-address')).toHaveValue('third.example.test:22124');
        await expect(chat).toBeFocused();
        await expect(chat).toHaveValue('My chat draft stays open.');
        await guest.getByRole('button', { name: 'Back to Jam', exact: true }).click();
        await expect(copy).toBeInViewport({ ratio: 1 });
        await copy.focus();
        await cohost.getByRole('button', { name: 'Remove address', exact: true }).click();
        await expect(guest.locator('#jam-native-address')).toHaveValue('');
        await expect(copy).toBeHidden();
        await expect(music.getByRole('heading', { name: 'Join with Jamulus' })).toBeFocused();
        await expect(guest.getByRole('button', { name: 'Copy full invitation' })).toBeVisible();
    } finally { await f.close(); }
});


for (const openRooms of [true, false]) {
    test(`a busy ${openRooms ? 'open' : 'protected'} room invite sheet keeps its primary controls reachable`, async ({ browser, baseURL }) => {
        const f = await community(browser, baseURL, { openRooms, openDemo: openRooms });
        try {
            const host = await f.visitor('InviteSheetHost', { width: 320, height: 568 });
            await host.evaluate(() => { Object.defineProperty(navigator, 'share', { value: async () => {} }); });
            const guest = await f.visitor('InviteSheetGuest', { width: 390, height: 844 });
            await f.populateLobby(8);
            await host.locator('nav [data-show="rooms"]').click();
            await host.locator('[data-start="watch"]').click();
            await expect(host.locator('[data-chat-context]')).toHaveText(/^#watch-/);
            const invite = host.getByRole('button', { name: 'Invite friends', exact: true });
            const dialog = host.getByRole('dialog', { name: 'Invite to this room' });
            const done = dialog.getByRole('button', { name: 'Done', exact: true });
            const copy = dialog.getByRole('button', { name: 'Copy link', exact: true });
            const email = dialog.getByRole('button', { name: 'Invite by email', exact: true });
            const nativeShare = dialog.getByRole('button', { name: 'Share link', exact: true });
            const isTappable = node => {
                const rect = node.getBoundingClientRect();
                return rect.height >= 44 && node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
            };
            for (const [width, height] of [[320, 568], [667, 375], [740, 360], [360, 480], [1440, 900]]) {
                await host.setViewportSize({ width, height });
                if (width < 901) await host.locator('nav [data-show="people"]').click();
                await invite.click();
                await expect(dialog).toBeVisible();
                const search = dialog.getByRole('searchbox', { name: 'Find a person' });
                const list = dialog.locator('[data-room-invite-people]');
                const first = list.getByRole('button', { name: /^Invite / }).first();
                await expect(list.getByRole('listitem')).toHaveCount(9);
                await expect(first).toBeFocused();
                await expect(first).toBeInViewport({ ratio: 1 });
                await expect(done).toBeInViewport({ ratio: 1 });
                expect(await done.evaluate(isTappable)).toBe(true);
                if (openRooms) {
                    for (const action of [copy, email, nativeShare]) {
                        await expect(action).toBeInViewport({ ratio: 1 });
                        expect(await action.evaluate(isTappable)).toBe(true);
                    }
                } else {
                    await expect(copy).toBeHidden();
                    await expect(email).toBeHidden();
                    await expect(nativeShare).toBeHidden();
                    await expect(dialog.locator('[data-room-share-value]')).toHaveValue('');
                }
                await first.press('Shift+Tab');
                await expect(search).toBeFocused();
                await search.press('Shift+Tab');
                await expect(done).toBeFocused();
                await done.press('Enter');
                await expect(dialog).toBeHidden();
                await expect(invite).toBeFocused();
            }
            await invite.click();
            await dialog.getByRole('button', { name: 'Invite InviteSheetGuest', exact: true }).click();
            const accept = guest.locator('[data-game-offer]').getByRole('button', { name: 'Join room', exact: true });
            await accept.click();
            await expect(guest.locator('[data-chat-context]')).toHaveText(await host.locator('[data-chat-context]').innerText());
        } finally { await f.close(); }
    });
}

test('a lobby guest discovers a named room on a phone, joins and returns to a draft', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, openGuestDemo: true, openDemo: true });
    try {
        const guest = await fixture.visitor('LoungeGuest', { width: 390, height: 844 });
        const host = await fixture.visitor('LoungeHost', { width: 1366, height: 768 });
        const shortcut = guest.locator('[data-lobby-rooms]');
        await expect(shortcut).toBeHidden();
        await guest.locator('[data-text]').fill('Still writing this');
        await create(host, '#night-owls');
        await expect(shortcut).toHaveText('1 active room');
        for (const control of [shortcut, guest.locator('[data-lobby-share]'), guest.locator('[data-send]')]) {
            await expect(control).toBeInViewport({ ratio: 1 });
            expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(44);
        }
        // The software keyboard can clip a wrapped row inside the topic scroller.
        for (const [width, height] of [[320, 300], [568, 320], [390, 540], [390, 300]]) {
            await guest.setViewportSize({ width, height });
            for (const control of [shortcut, guest.locator('[data-lobby-share]'), guest.locator('[data-send]')]) {
                await expect(control).toBeInViewport({ ratio: 1 });
                expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(44);
            }
            await expect(guest.locator('[data-text]')).toHaveValue('Still writing this');
            expect(await guest.locator('[data-topic]').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        }
        await shortcut.click();
        await guest.setViewportSize({ width: 390, height: 844 });
        await expect(guest.locator('[data-room-directory-title]')).toBeFocused();
        const input = guest.locator('[data-room-search]');
        const row = guest.locator('[data-room="#night-owls"]');
        for (const query of ['night owls', 'CHAT', 'hang out', 'owls night']) {
            await input.fill(query);
            await expect(row).toBeVisible();
        }
        await input.fill('absent');
        await expect(row).toBeHidden();
        await guest.locator('[data-room-search-clear]').click();
        await row.click();
        await expect(guest.locator('[data-chat-context]')).toHaveText('#night-owls');
        await expect(shortcut).toBeHidden();
        await expect(guest.locator('[data-text]')).toHaveValue('');
        await guest.locator('[data-text]').fill('Ready for practice');
        await guest.locator('[data-send]').click();
        await expect(host.locator('[data-buffer]')).toContainText('Ready for practice');
        await select(guest, '#lobby');
        await expect(guest.locator('[data-text]')).toHaveValue('Still writing this');
        await expect(shortcut).toBeVisible();
        expect(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    } finally { await fixture.close(); }
});

test('a cancelled key never sends a join and a fresh entry uses the selected room only', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { connectionProfiles: { KeyGuest: { role: 'moderator' } } });
    try {
        const host = await fixture.visitor('KeyHost', { width: 1200, height: 800 });
        const visitor = await fixture.visitor('KeyGuest', { width: 390, height: 844 });
        await create(host, '#sound-check');
        await command(host, 'mode', ['+k', 'DemoKey']);
        await visitor.locator('.phonetabs [data-show="rooms"]').click();
        const room = visitor.locator('[data-room="#sound-check"]');
        await expect(room).toContainText('Key required');
        const joins = () => fixture.inbound.filter(f => f.nick === 'KeyGuest' && f.name === 'join');
        await room.click();
        expect(joins()).toHaveLength(0);
        const key = visitor.getByLabel('Room key', { exact: true });
        await expect(key).toHaveAttribute('type', 'password');
        await key.fill('DiscardMe');
        await key.press('Escape');
        await expect(room).toBeFocused();
        await expect(key).toHaveValue('');
        expect(joins()).toHaveLength(0);
        await room.click();
        await key.fill('DemoKey');
        await key.press('Enter');
        await expect(visitor.locator('[data-chat-context]')).toHaveText('#sound-check');
        await expect(key).toHaveValue('');
        expect(joins()).toHaveLength(1);
    } finally { await fixture.close(); }
});

test('lobby invite returns to a visible action when the People sidebar collapses', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, roomShare: true });
    try {
        const page = await fixture.visitor('SidebarGuest', { width: 1366, height: 844 });
        const draft = page.locator('[data-text]');
        await draft.fill('Unsent rehearsal idea');
        const people = page.locator('[data-people-share]');
        await people.focus();
        await page.keyboard.press('Enter');
        await page.locator('[data-room-share-close]').click();
        await expect(people).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(page.locator('[data-room-share-dialog]')).toBeVisible();
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(people).toBeHidden();
        await page.keyboard.press('Escape');
        await expect(page.locator('[data-lobby-share]')).toBeFocused();
        await expect(page.locator('[data-lobby-share]')).toBeInViewport();
        await expect(draft).toHaveValue('Unsent rehearsal idea');
    } finally { await fixture.close(); }
});

test('invite dismissal skips inert actions and respects a newer focus choice', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, roomShare: true });
    try {
        const page = await fixture.visitor('InviteFocusGuest', { width: 1366, height: 844 });
        const people = page.locator('[data-people-share]');
        const link = page.locator('[data-lobby-share]');
        const sheet = page.locator('[data-room-share-dialog]');
        await people.click();
        await expect(sheet).toBeVisible();
        await people.evaluate(button => { button.inert = true; });
        await page.keyboard.press('Escape');
        await expect(link).toBeFocused();

        await link.click();
        await link.evaluate(button => { button.inert = true; });
        await page.keyboard.press('Escape');
        await expect(page.locator('[data-tabs] [data-channel-key]:focus')).toHaveCount(1);

        await link.evaluate(button => { button.inert = false; });
        await link.click();
        await sheet.evaluate(dialog => new Promise(resolve => {
            dialog.addEventListener('close', () => resolve(), { once: true });
            dialog.close();
            document.querySelector('[data-text]').focus();
        }));
        await expect(page.locator('[data-text]')).toBeFocused();
    } finally { await fixture.close(); }
});

for (const kind of ['game', 'room']) {
    test(kind + ' sharing keeps later focus on late denial and recovers on retry', async ({ browser, baseURL }) => {
        const fixture = await community(browser, baseURL, { openRooms: true, roomShare: kind === 'room' });
        try {
            const game = kind === 'game';
            const page = await fixture.visitor('FocusHost', { width: game ? 390 : 1366, height: 844 }, false, game);
            if (game) await page.getByRole('button', { name: 'Multiplayer', exact: true }).click();
            const opener = page.locator(game ? '[data-game-share]' : '[data-lobby-share]');
            await expect(opener).toBeVisible();
            await opener.focus();
            await opener.press('Enter');
            const copy = page.locator('[data-' + kind + '-share-copy]');
            const status = page.locator('[data-' + kind + '-share-status]');
            const field = page.locator('[data-' + kind + '-share-value]');
            const done = page.locator('[data-' + kind + '-share-close]');
            await page.evaluate(() => { window.clipboardMode = 'delayed'; });
            await expect(copy).toBeVisible();
            await copy.press('Enter');
            await expect.poll(() => page.evaluate(() => typeof window.rejectClipboard)).toBe('function');
            await done.focus();
            await page.evaluate(() => window.rejectClipboard());
            await expect(status).toContainText(/copy/i);
            await expect(done).toBeFocused({ timeout: 1000 });
            await page.evaluate(() => { window.clipboardMode = 'blocked'; });
            await copy.press('Enter');
            await expect(field).toBeFocused();
            expect(await field.evaluate(el => el.selectionStart === 0 && el.selectionEnd === el.value.length && el.value.length > 0)).toBe(true);
            await page.evaluate(() => { window.clipboardMode = 'ok'; });
            await copy.press('Enter');
            await expect(status).toContainText('copied.');
            await page.keyboard.press('Escape');
            await expect(opener).toBeFocused();
        } finally { await fixture.close(); }
    });
}

test('native cancellation preserves focus and allows retry without a false success', async ({ browser, baseURL }) => {
    const fixture = await community(browser, baseURL, { openRooms: true, roomShare: true });
    try {
        const page = await fixture.visitor('CancelHost', { width: 390, height: 844 });
        await page.evaluate(() => {
            window.attempts = 0;
            Object.defineProperty(navigator, 'share', { configurable: true, value: () => {
                window.attempts++;
                return new Promise((resolve, reject) => {
                    window.cancelSharing = () => reject(new DOMException('Cancelled', 'AbortError'));
                });
            } });
        });
        await page.locator('[data-lobby-share]').click();
        const share = page.locator('[data-room-share-native]');
        const notice = page.locator('[data-room-share-status]');
        await page.locator('[data-room-share-copy]').click();
        await expect(notice).toHaveText('Link copied.');
        await share.press('Enter');
        await page.keyboard.press('Enter');
        expect(await page.evaluate(() => window.attempts)).toBe(1);
        await page.evaluate(() => window.cancelSharing());
        await expect(share).toBeEnabled();
        await expect(share).toBeFocused({ timeout: 1000 });
        await expect(notice).toBeEmpty();
        await share.press('Enter');
        expect(await page.evaluate(() => window.attempts)).toBe(2);
        await page.evaluate(() => window.cancelSharing());
    } finally { await fixture.close(); }
});
