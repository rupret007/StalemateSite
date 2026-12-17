// Family-alpha acceptance: the four graded Game Night games must have no dead
// ends for a stranger on a phone (390x844).
//
// Real lobby client in real browsers, the production lobby engine
// (lobby-core.mjs) and the production match transport (arcade-transport.mjs,
// game-night-sockets.mjs, game-night-table.mjs and each game's rules). Only the
// Durable Object shell is synthetic: storage is an in-memory map, the page's
// WebSockets are routed to those engines in this process, and the protected
// shell marker is added the same way lobby-invitation-lifecycle.spec.js adds it.
// tests/runtime/arcade-transport.mjs runs the same code inside workerd.
const { ensureOnline } = require('../support/loopback-browser.cjs');
const { randomBytes, randomUUID } = require('node:crypto');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { hangoutRelayWsBase } = require('../../scripts/lib/e2e-test-server.cjs');
const { ownsArcadePresentation } = require('../../scripts/lib/arcade-presentation-overlay.cjs');

const PHONE = { width: 390, height: 844 };
const LOBBY = '/r/45662413410ed051/lobby/';
const PREVIEW = 'local-preview-key-0001';
const WAIT_FOR_HOST = /wait(ing)? for (the )?host/i;
const arcadeFeatures = { arcadeChess: 1, arcadeCrapeights: 1, arcadeTurdRummy: 1, arcadeTurdJack: 1, arcadeTurdtris: 1, arcadeTurdomania: 1, arcadeTurdRush: 1, arcadeTurdSpades: 1, arcadeTurdanoid: 1 };

async function gameNight(browser, baseURL) {
    const { createLobby } = await import('../../hangout-worker/src/lobby-core.mjs');
    const { arcadeGame, arcadeRoomRequest, createArcadeTransport } = await import('../../hangout-worker/src/arcade-transport.mjs');
    const contexts = [], lobbySockets = new Map(), people = new Map(), matchSockets = [], departures = [], records = new Map();
    let matchClockOffset = 0;
    let at = 1800000000000, alarm = null, upgrading = null, queue = Promise.resolve();
    // A Durable Object handles one event at a time.
    const serial = task => { const run = queue.then(task); queue = run.catch(() => {}); return run; };
    const storage = {
        getAlarm: async () => alarm, setAlarm: async value => { alarm = value; },
        get: async key => structuredClone(records.get(key)),
        put: async (key, value) => { for (const [name, record] of typeof key === 'string' ? [[key, value]] : Object.entries(key)) records.set(name, structuredClone(record)); },
        delete: async key => { for (const name of [key].flat()) records.delete(name); },
        list: async ({ prefix = '', limit = Infinity } = {}) => new Map([...records].filter(([key]) => key.startsWith(prefix)).slice(0, limit))
    };
    const state = { storage, getWebSockets: () => matchSockets, acceptWebSocket: socket => { matchSockets.push(socket); } };
    const connection = id => [...people.values()].find(person => person.identity?.id === id);
    const engine = createLobby({ gameNight: true, now: () => at, limits: { defaultSlow: 0 }, send: (id, frame) => {
        const person = connection(id);
        // lobby-do.mjs retires a match seat when its player parts the room.
        if (frame.t === 'part' && person) {
            const ref = engine.arcadeRoomRef(frame.ch, false);
            if (ref) departures.push({ scope: { room: frame.ch, ref }, subject: person.sid, voluntary: frame.voluntary === true });
        }
        const sent = frame.t === 'hello' ? { ...frame, features: { ...frame.features, ...arcadeFeatures } } : frame;
        lobbySockets.get(id)?.send(JSON.stringify(sent));
    } });
    const names = ['chess', 'crapeights', 'turdrummy', 'turdjack', 'turdtris', 'turdomania', 'turdrush', 'turdspades', 'turdanoid'];
    const transports = new Map(names.map(name => [name, createArcadeTransport({
        name, state, now: () => Date.now() + matchClockOffset,
        current: scope => {
            const person = connection(scope.actor);
            if (!person || !lobbySockets.has(scope.actor)) return null;
            const member = engine.arcadeActor(scope, false);
            return member ? { ...person.identity, ...member, socket: person } : null;
        },
        active: async () => true, charge: async () => true, allowed: () => true,
        approve: async actor => (await engine.approveArcade(actor))?.ok === true
    })]));
    // lobby-do.mjs reconcileArcade(): runs after every lobby event.
    async function reconcile() {
        for (const departure of departures.splice(0)) for (const transport of transports.values()) await transport.revoke(departure.scope, departure.subject, { voluntary: departure.voluntary });
        for (const transport of transports.values()) transport.reconcile();
    }
    // arcade-transport.mjs is written for workerd. The upgrade accepts this pair's
    // server end, then builds a 101 response that only workerd can construct.
    globalThis.WebSocketPair = class { constructor() { this[0] = {}; this[1] = upgrading; } };
    const retire = async (socket, transport) => {
        if (socket.readyState !== 1) return;
        const scope = socket.deserializeAttachment();
        socket.serializeAttachment({ ...scope, retired: true });
        socket.readyState = 3;
        await transport.presenceChanged(scope);
    };

    async function phone(nick, { viewport = PHONE, staff = false } = {}) {
        const sid = randomUUID(), session = { betaSid: sid, betaInviteVersion: '1' };
        const person = { nick, sid, identity: null, matches: new Map(), matchFrames: [] };
        people.set(nick, person);
        const context = await browser.newContext({ viewport, hasTouch: true });
        contexts.push(context);
        const origin = new URL(baseURL).origin;
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        // Game Night serves the Worker's pinned browser modules. Ordinary site
        // tests still get the solo Arcade from the public site's play directory.
        const arcadeAssets = path.resolve(__dirname, '../../hangout-worker/arcade-browser');
        await context.route(url => url.origin === origin && /^\/play\/(?:games|assets)\//.test(url.pathname), route => {
            const assetPath = new URL(route.request().url()).pathname.slice('/play/'.length);
            if (ownsArcadePresentation(assetPath)) return route.continue();
            return route.fulfill({ path: path.join(arcadeAssets, assetPath) });
        });
        await context.route(url => url.pathname === LOBBY, async route => {
            const response = await route.fetch();
            await route.fulfill({ response, body: (await response.text()).replace('<head>', '<head><script src="/beta/bootstrap.js"></script>') });
        });
        await context.route('**/beta/bootstrap.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.HangoutBootstrap={};' }));
        await context.route(url => /-ticket$/.test(url.pathname) && !!arcadeGame(url.pathname), async route => {
            const game = arcadeGame(new URL(route.request().url()).pathname), scope = arcadeRoomRequest(route.request().postDataJSON());
            if (!transports.has(game) || !scope) return route.fulfill({ status: 404, json: { error: 'not found' } });
            const response = await serial(() => transports.get(game).issue(scope, session));
            await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() });
        });
        const page = await context.newPage();
        await ensureOnline(page);
        person.page = page;
        person.errors = [];
        page.on('pageerror', error => person.errors.push(error.message));
        await page.routeWebSocket(url => url.pathname.endsWith('/lobby'), socket => {
            const identity = { id: 'c' + randomBytes(16).toString('hex'), dev: `device-${nick}`, iph: `ip-${nick}`,
                role: staff ? 'owner' : 'fan', account: '', admin: staff, ...session };
            person.identity = identity;
            lobbySockets.set(identity.id, socket);
            socket.onMessage(raw => { at += 5000; void serial(async () => { await engine.message(identity.id, String(raw)); await reconcile(); }); });
            socket.onClose(() => { lobbySockets.delete(identity.id); void serial(async () => { await engine.disconnect(identity.id); await reconcile(); }); });
            engine.connect(identity);
        });
        await page.routeWebSocket(url => /-match$/.test(url.pathname) && transports.has(arcadeGame(url.pathname)), route => {
            const game = arcadeGame(new URL(route.url()).pathname), transport = transports.get(game);
            let attachment = null;
            const socket = { readyState: 1, serializeAttachment: value => { attachment = value; }, deserializeAttachment: () => attachment,
                send: raw => {
                    if (socket.readyState !== 1) return;
                    route.send(raw);
                    // This buffer observes only frames forwarded by the routed socket fixture.
                    person.matchFrames.push(String(raw));
                },
                close: (code = 1000, reason = '') => { if (socket.readyState !== 1) return; socket.readyState = 3; void route.close({ code, reason }); } };
            route.onMessage(raw => void serial(() => transport.receive(socket, String(raw))));
            route.onClose(() => void serial(() => retire(socket, transport)));
            void serial(async () => {
                upgrading = socket;
                try {
                    const refused = await transport.upgrade(route.protocols().join(', '), session);
                    socket.readyState = 3;
                    await route.close({ code: 1008, reason: `upgrade refused ${refused.status}` });
                } catch (error) {
                    if (!(error instanceof RangeError) || !matchSockets.includes(socket)) throw error;
                    person.matches.set(game, socket);
                } finally { upgrading = null; }
            });
        });
        await page.goto(`${LOBBY}?preview=${PREVIEW}&relay=${encodeURIComponent(hangoutRelayWsBase(baseURL, 'family-alpha-gate'))}`);
        await enter(page, nick);
        return page;
    }
    const table = name => transports.get(name);
    const hostTable = (nick, game, match) => {
        const person = people.get(nick);
        const { room, ref } = person.matches.get(game).deserializeAttachment();
        return { room, ref, match, host: person.sid };
    };
    return {
        phone, people,
        advanceMatchClock: milliseconds => { matchClockOffset += milliseconds; },
        // The live table as the server sees it for one phone.
        view: (nick, game) => people.get(nick).matches.get(game),
        // Send one match command as this phone's seat, exactly as its socket would.
        act: (nick, game, frame) => serial(() => table(game).receive(people.get(nick).matches.get(game), JSON.stringify({ version: 1, ...frame }))),
        holdSeat: (nick, game, match, holder) => serial(() => table(game).roomGrants.hold(hostTable(nick, game, match),
            { holder, until: Date.now() + matchClockOffset + 60_000, write: {} })),
        claimSeat: (nick, recipient, game, match, holder) => serial(() => table(game).roomGrants.seat(hostTable(nick, game, match),
            { subject: people.get(recipient).sid, holder, until: Date.now() + matchClockOffset + 60_000, write: {} })),
        // The network takes the match socket without a goodbye.
        dropMatch: (nick, game) => serial(async () => {
            const socket = people.get(nick).matches.get(game);
            const scope = socket.deserializeAttachment();
            socket.serializeAttachment({ ...scope, retired: true });
            socket.close(1012, 'Synthetic network loss');
            await table(game).presenceChanged(scope);
        }),
        // The network takes the lobby socket too.
        dropLobby: (nick, code = 1012, reason = 'Synthetic network loss') => serial(async () => {
            const { id } = people.get(nick).identity, socket = lobbySockets.get(id);
            lobbySockets.delete(id);
            await engine.disconnect(id);
            await socket.close({ code, reason });
            await reconcile();
        }),
        record: async game => [...(await storage.list({ prefix: game === 'chess' ? 'game-night-match:' : `game-night-${game}:` })).values()][0],
        errors: () => [...people.values()].flatMap(person => person.errors.map(error => `${person.nick}: ${error}`)),
        close: () => Promise.all(contexts.map(context => context.close()))
    };
}

async function enter(page, nick) {
    const field = page.locator('[data-nick]');
    if (nick && await field.inputValue() !== nick) await field.fill(nick);
    await page.click('[data-enter]');
    await expect(page.locator('[data-connection]')).toHaveText('Connected');
}

// The host opens Game Night and each guest accepts a person-bound invitation.
async function room(fixture, nicks, hostViewport) {
    const pages = await Promise.all(nicks.map((nick, index) => fixture.phone(nick, { viewport: index === 0 ? hostViewport : undefined })));
    const [host, ...guests] = pages;
    const start = host.getByRole('button', { name: 'Multiplayer', exact: true });
    if (!await start.isVisible()) await host.locator('.phonetabs [data-show="rooms"]').click();
    const solo = host.getByRole('button', { name: 'Single player', exact: true });
    await expect(solo).toHaveAccessibleDescription('Play on your own.');
    await expect(solo).toHaveAttribute('aria-expanded', 'false');
    await expect(start).toHaveAccessibleDescription('Game Night with friends or computers.');
    await start.click();
    await expect(host.getByRole('region', { name: /Game Night/ })).toBeVisible();
    await expect(host.getByRole('combobox', { name: 'Switch game', exact: true })).toBeVisible();
    const compact = await host.evaluate(() => matchMedia('(max-width: 560px) and (orientation: portrait)').matches);
    if (compact) {
        await expect(host.getByRole('heading', { name: 'Choose a game', exact: true })).toBeVisible();
    }
    await expect(host.getByText('Choose a game, then invite friends or add computer players.', { exact: true })).toBeVisible();
    for (const [index, guest] of guests.entries()) await invite(host, guest, nicks[index + 1]);
    return pages;
}
async function invite(host, guest, nick) {
    await host.getByRole('button', { name: 'Invite players' }).click();
    await host.getByRole('button', { name: `Invite ${nick}`, exact: true }).click();
    await guest.locator('[data-game-offer]').getByRole('button', { name: 'Join Game Night' }).click();
    await expect(guest.getByRole('region', { name: /Game Night/ })).toBeVisible();
    if (await host.locator('[data-invite-dialog][open]').count()) await host.keyboard.press('Escape');
}

const GAMES = {
    chess: {
        label: 'Chess', game: 'chess', status: '[data-chess-status]', seats: 2,
        open: host => host.getByRole('button', { name: 'Open Chess match' }).click(),
        join: guest => guest.getByRole('button', { name: 'Join as Black' }).click(),
        live: [/^You’re White · Your turn/, /^You’re Black · White to move/],
        watching: /^Watching · White to move/,
        finished: /wins · /,
        rematch: /rematch/i,
        board: '.arcade-chess-board'
    },
    partners: {
        label: 'partners Spades', game: 'turdspades', status: '[data-spades-status]', seats: 2,
        open: host => host.getByRole('button', { name: 'Open 2-player Spades' }).click(),
        join: guest => guest.getByRole('button', { name: 'Join West' }).click(),
        live: [/computer partner|Round 1/, /computer partner|Waiting for the host to bid|Round 1/],
        watching: /Round 1/,
        finished: / win by resignation\./,
        rematch: /Spades rematch/,
        board: '[data-spades-table]'
    },
    three: {
        label: 'three-player Spades with a computer partner', game: 'turdspades', status: '[data-spades-status]', seats: 3,
        open: host => host.getByRole('button', { name: 'Open 3-player Spades' }).click(),
        join: async (guest, index) => {
            const table = guest.locator('details', { has: guest.locator('[data-spades-status]') });
            await expect(table).toContainText('West + East CPU');
            await expect(table.getByRole('button', { name: 'Join East', exact: true })).toBeHidden();
            await table.getByRole('button', { name: ['Join West', 'Join North'][index], exact: true }).click();
        },
        live: [/^Round 1 · /, /^Round 1 · /, /^Round 1 · /],
        watching: /^Round 1 · /,
        finished: / win by resignation\./,
        rematch: /Spades rematch/,
        board: '[data-spades-table]'
    },
    four: {
        label: 'four-player Spades', game: 'turdspades', status: '[data-spades-status]', seats: 4,
        open: host => host.getByRole('button', { name: 'Open 4-player Spades' }).click(),
        join: (guest, index) => guest.getByRole('button', { name: `Join ${['West', 'North', 'East'][index]}` }).click(),
        live: [/^Round 1 · /, /^Round 1 · /, /^Round 1 · /, /^Round 1 · /],
        watching: /^Round 1 · /,
        finished: / win by resignation\./,
        rematch: /Spades rematch/,
        board: '[data-spades-table]'
    },
    turdanoid: {
        label: 'Turdanoid', game: 'turdanoid', status: '[data-brick-status]', seats: 2,
        open: host => host.getByRole('button', { name: 'Open Turdanoid race' }).click(),
        join: guest => guest.getByRole('button', { name: 'Join Turdanoid race' }).click(),
        live: [/\S/, /\S/],
        watching: /\S/,
        finished: /forfeit/,
        rematch: /Turdanoid rematch/,
        board: '[data-brick-match]'
    }
};
const status = (page, game) => page.locator(game.status);
const panel = (page, game) => page.locator('details', { has: page.locator(game.status) });
const showTable = async (page, game) => {
    const picker = page.getByRole('combobox', { name: 'Switch game' });
    await expect(picker.locator(`option[value="${game.game}"]`)).toBeEnabled();
    await picker.selectOption(game.game);
    await expect(status(page, game)).toBeVisible();
};

// Everyone seated and the first deal, board or wall on screen.
async function seated(fixture, game, nicks, hostViewport) {
    const pages = await room(fixture, nicks, hostViewport);
    await Promise.all(pages.map(page => showTable(page, game)));
    await game.open(pages[0]);
    for (const [index, guest] of pages.slice(1, game.seats).entries()) await game.join(guest, index);
    for (const [index, page] of pages.slice(0, game.seats).entries()) {
        await expect(page.locator(game.board)).toBeVisible();
        await expect(status(page, game)).toHaveText(game.live[index]);
    }
    return pages;
}
// Records every status line a phone shows, so a transient dead-end message is caught.
async function watchStatus(page, game) {
    await page.evaluate(selector => {
        const node = document.querySelector(selector);
        window.__statusSeen = [node.textContent];
        new MutationObserver(() => window.__statusSeen.push(node.textContent)).observe(node, { childList: true, characterData: true, subtree: true });
    }, game.status);
    return () => page.evaluate(() => window.__statusSeen);
}

test('Game Night keeps the game picker disabled until there is a game to open', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    let finishLoading;
    const loading = new Promise(resolve => { finishLoading = resolve; });
    try {
        const host = await fixture.phone('LoadingHost', { staff: true });
        await host.context().route(url => /\/lobby\/arcade-[\w-]+\.mjs$/.test(url.pathname), async route => {
            await loading;
            await route.continue();
        });
        await host.locator('.phonetabs [data-show="rooms"]').tap();
        await host.getByRole('button', { name: 'Multiplayer', exact: true }).tap();
        const games = host.getByRole('combobox', { name: 'Switch game', exact: true });
        await expect(games).toBeVisible();
        await expect(games).toBeDisabled();
        await expect(host.getByText('Loading games…', { exact: true })).toBeVisible();

        finishLoading();
        await expect(games).toBeEnabled();
        await expect(games.locator('option[value="chess"]')).toBeEnabled();
        const spades = host.locator('.arcade-spades > summary');
        await expect(spades).toBeVisible();
        expect((await spades.boundingBox()).height).toBeGreaterThanOrEqual(44);
        await games.selectOption('chess');
        await expect(host.getByRole('button', { name: 'Open Chess match', exact: true })).toBeInViewport();
        await expect(host.locator('.arcade-chess > summary')).toBeFocused();
        await expect(spades).toBeHidden();
        await expect(host.locator('[data-game-waiting]')).toBeHidden();
        await games.selectOption('turdspades');
        await expect(spades).toBeFocused();
        await expect(host.locator('.arcade-chess > summary')).toBeHidden();
        await host.evaluate(() => __lobby.cmd('shield'));
        await expect(games).toBeDisabled();
        await expect(host.getByText('Games are paused while Shield is on.', { exact: true })).toBeVisible();
        await host.evaluate(() => __lobby.cmd('shieldoff'));
        await expect(games).toBeEnabled();
        expect(fixture.errors()).toEqual([]);
    } finally {
        finishLoading();
        await fixture.close();
    }
});

test('invite-only Game Night keeps the full Chess board and room chat one tap apart on phones', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    try {
        const [host, guest] = await seated(fixture, GAMES.chess, ['BoardHost', 'BoardGuest'], { width: 1440, height: 900 });
        const board = guest.locator('.arcade-chess-board');
        const offerDraw = guest.getByRole('button', { name: 'Offer draw', exact: true });
        const resign = guest.getByRole('button', { name: 'Resign', exact: true });
        const roomChat = guest.locator('[data-room-chat-toggle]');
        const composer = guest.locator('[data-text]');
        const sound = guest.getByRole('button', { name: 'Game sound', exact: true });
        await expect(host.locator('.arcade-chess-board')).toBeVisible();
        await expect(host.locator('[data-say]')).toBeVisible();
        await expect(guest.locator('#chat-pane')).toHaveAttribute('data-activity-view', 'stage');
        await expect(guest.locator('[data-say]')).toBeHidden();
        for (const viewport of [{ width: 390, height: 760 }, { width: 375, height: 667 }, { width: 320, height: 568 }]) {
            await guest.setViewportSize(viewport);
            await expect(board).toBeInViewport({ ratio: 1 });
            if (viewport.height === 667) expect((await board.boundingBox()).width).toBeGreaterThanOrEqual(250);
            await expect(offerDraw).toBeInViewport({ ratio: 1 });
            await expect(resign).toBeInViewport({ ratio: 1 });
            await expect(roomChat).toHaveText('Room chat');
            await expect(roomChat).toHaveAccessibleName('Show room chat');
            await expect(roomChat).toBeInViewport({ ratio: 1 });
            expect(await roomChat.evaluate(button => button.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
            await expect(sound).toBeInViewport({ ratio: 1 });
            expect(await sound.evaluate(button => button.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
        }

        await expect(sound).toHaveAttribute('aria-pressed', 'true');
        await sound.tap();
        await expect(sound).toHaveAttribute('aria-pressed', 'false');
        await expect(board).toBeInViewport({ ratio: 1 });
        await roomChat.tap();
        await expect(roomChat).toHaveText('Back to game');
        await expect(guest.locator('[data-send]')).toBeInViewport();
        await expect(board).toBeHidden();
        await guest.setViewportSize({ width: 650, height: 345 });
        const landscapeSend = guest.locator('[data-send]');
        await expect(landscapeSend).toBeInViewport({ ratio: 1 });
        const landscapeTarget = await landscapeSend.boundingBox();
        expect(landscapeTarget.width).toBeGreaterThanOrEqual(44);
        expect(landscapeTarget.height).toBeGreaterThanOrEqual(44);
        await guest.setViewportSize({ width: 320, height: 568 });
        await composer.fill('I can see the board.');
        await host.locator('[data-square="e2"]').click();
        await host.locator('[data-square="e4"]').click();
        await roomChat.tap();
        await expect(roomChat).toBeFocused();
        await expect(board).toBeInViewport({ ratio: 1 });
        await expect(guest.getByRole('button', { name: 'e4, White pawn' })).toBeVisible();
        await roomChat.tap();
        await expect(composer).toHaveValue('I can see the board.');
        await guest.locator('[data-send]').tap();
        await expect(host.locator('[data-chat-lines]')).toContainText('I can see the board.');
        await roomChat.tap();
        await expect(roomChat).toHaveText('Room chat');
        await expect(board).toBeInViewport({ ratio: 1 });
        await guest.getByRole('combobox', { name: 'Switch game', exact: true }).selectOption('turdspades');
        const savedSeat = guest.getByRole('button', { name: 'Back to my seat', exact: true });
        await expect(savedSeat).toHaveAccessibleDescription('Royal Flush Chess');
        await expect(savedSeat).toBeInViewport({ ratio: 1 });
        await savedSeat.tap();
        await expect(guest.getByRole('button', { name: 'e4, White pawn' })).toBeVisible();
        await expect(board).toBeInViewport({ ratio: 1 });
        await expect(savedSeat).toBeHidden();
        await guest.getByRole('tab', { name: '#lobby', exact: true }).tap();
        await expect(sound).toBeHidden();
        expect(fixture.errors()).toEqual([]);
    } finally { await fixture.close(); }
});
const finish = async (fixture, game, nick) => {
    const record = await fixture.record(game.game), saved = record[game.game];
    await fixture.act(nick, game.game, { action: 'resign', id: saved.id, revision: saved.match.revision ?? saved.match.state?.revision ?? 0 });
};

test('Brick Race reveals the phone result and rematch without interrupting room chat', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    const game = GAMES.turdanoid;
    try {
        const [host, guest] = await seated(fixture, game, ['FinishHost', 'FinishGuest']);
        await guest.setViewportSize({ width: 320, height: 440 });
        const result = status(guest, game);
        const board = guest.getByRole('region', { name: 'Turdanoid playfield' });
        const surface = guest.locator('[data-game-night]');
        await board.focus();
        await surface.evaluate(node => { node.scrollTop = node.scrollHeight; });
        await expect(board).toBeFocused();
        await expect(result).not.toBeInViewport();

        await host.getByRole('button', { name: 'Show room chat', exact: true }).tap();
        const hostDraft = host.locator('[data-text]');
        await hostDraft.fill('Talking between races');
        await hostDraft.focus();
        await finish(fixture, game, 'FinishHost');

        await expect(result).toHaveText('You win · forfeit');
        await expect(result).toBeInViewport({ ratio: 1 });
        await expect(result).toBeFocused();
        await expect(guest.getByRole('button', { name: 'Request Turdanoid rematch', exact: true })).toBeInViewport({ ratio: 1 });
        await expect(hostDraft).toBeFocused();
        await expect(hostDraft).toHaveValue('Talking between races');
        expect(fixture.errors()).toEqual([]);
    } finally { await fixture.close(); }
});

test('Chess computer cover plays Black’s turn and hands the same board back to the phone', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    const game = { game: 'chess', status: '[data-chess-status]' };
    try {
        const [host, guest] = await room(fixture, ['CoverHost', 'CoverGuest'], { width: 1440, height: 900 });
        await Promise.all([host, guest].map(page => showTable(page, game)));
        await host.getByRole('button', { name: 'Open with computer backup', exact: true }).click();
        await guest.getByRole('button', { name: 'Join as Black', exact: true }).click();
        await host.locator('[data-square="e2"]').click();
        await host.locator('[data-square="e4"]').click();
        await expect(status(guest, game)).toContainText('Your turn');
        const original = fixture.view('CoverGuest', game.game);
        const before = (await fixture.record(game.game)).chess;
        await guest.context().setOffline(true);
        await fixture.dropMatch('CoverGuest', game.game);
        await expect(status(host, game)).toContainText('A computer is playing for Black.');
        await expect(status(host, game)).toContainText('Your turn');
        expect((await fixture.record(game.game)).chess.match.moves).toHaveLength(2);

        await guest.context().setOffline(false);
        await ensureOnline(guest);
        await expect.poll(() => fixture.view('CoverGuest', game.game) !== original
            && fixture.view('CoverGuest', game.game).deserializeAttachment().seat).toBe('b');
        await host.locator('[data-square="g1"]').click();
        await host.locator('[data-square="f3"]').click();
        await expect(status(guest, game)).toContainText('Your turn');
        await expect(status(host, game)).not.toContainText('A computer is playing');
        const resumed = (await fixture.record(game.game)).chess;
        expect(resumed.id).toBe(before.id);
        expect(resumed.match.moves).toHaveLength(3);

        await host.getByRole('button', { name: 'Offer draw', exact: true }).click();
        const acceptDraw = guest.getByRole('button', { name: 'Accept draw', exact: true });
        await expect(acceptDraw).toBeVisible();
        await host.getByRole('button', { name: 'Leave match', exact: true }).click();
        await host.getByRole('dialog', { name: 'Leave match?' }).getByRole('button', { name: 'Leave match', exact: true }).click();
        await expect(guest.locator('[data-clock-side="w"] [data-clock-label]')).toHaveText('White · Computer');
        await expect(acceptDraw).toBeHidden();
        await expect(guest.getByRole('button', { name: 'Decline draw', exact: true })).toBeHidden();
        await expect(guest.getByRole('button', { name: 'Offer draw', exact: true })).toBeHidden();
        const continued = (await fixture.record(game.game)).chess;
        expect(continued.id).toBe(before.id);
        expect(continued.match.moves).toEqual(resumed.match.moves);
        expect(fixture.errors()).toEqual([]);
    } finally { await fixture.close(); }
});

test('the room host can start a fresh Chess table after the last handed-off player closes it', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    const game = GAMES.chess;
    try {
        const [host, guest] = await room(fixture, ['OriginalHost', 'LastPlayer'], { width: 1440, height: 900 });
        await Promise.all([host, guest].map(page => showTable(page, game)));
        await host.getByRole('button', { name: 'Open with computer backup', exact: true }).click();
        await guest.getByRole('button', { name: 'Join as Black', exact: true }).click();
        await expect(status(host, game)).toContainText('Your turn');
        const before = (await fixture.record(game.game)).chess;

        for (const player of [host, guest]) {
            await player.getByRole('button', { name: 'Leave match', exact: true }).click();
            await player.getByRole('dialog', { name: 'Leave match?' }).getByRole('button', { name: 'Leave match', exact: true }).click();
        }
        await expect(status(guest, game)).toHaveText('Waiting for the host to open a match.');
        await host.getByRole('button', { name: 'Open Chess match', exact: true }).click();
        await expect(status(host, game)).toHaveText('You’re White · Waiting for an opponent.');
        const fresh = (await fixture.record(game.game)).chess;
        expect(fresh.tableId).not.toBe(before.tableId);
        expect(fresh.id).not.toBe(before.id);
        expect(fixture.errors()).toEqual([]);
    } finally { await fixture.close(); }
});

test('flexible Turd Rush steers a disconnected phone runner through obstacles and returns controls', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    const game = { game: 'turdrush', status: '[data-race-status]' };
    try {
        const [host, guest] = await room(fixture, ['RushHost', 'RushGuest'], { width: 1440, height: 900 });
        await Promise.all([host, guest].map(page => showTable(page, game)));
        await host.getByRole('button', { name: 'Set up with computers', exact: true }).click();
        await guest.getByRole('button', { name: 'Join Turd Rush race', exact: true }).click();
        await host.getByRole('button', { name: 'Start race', exact: true }).click();
        const jump = guest.getByRole('button', { name: 'Jump', exact: true });
        await expect(jump).toBeEnabled();
        const original = fixture.view('RushGuest', game.game);
        const before = (await fixture.record(game.game)).turdrush;
        await guest.context().setOffline(true);
        await fixture.dropMatch('RushGuest', game.game);
        await expect(status(host, game)).toContainText('A computer is covering your rival’s seat.');
        await expect(host.locator('[data-race-score="b"]')).toContainText('Computer cover');
        fixture.advanceMatchClock(12500);
        await expect.poll(async () => (await fixture.record(game.game)).turdrush.match.racers.b.run.distance)
            .toBeGreaterThan(140);

        await guest.context().setOffline(false);
        await ensureOnline(guest);
        await expect.poll(() => fixture.view('RushGuest', game.game) !== original
            && fixture.view('RushGuest', game.game).deserializeAttachment().seat).toBe('b');
        await expect(jump).toBeEnabled();
        await jump.tap();
        await expect(guest.locator('[data-race-match]')).toHaveAttribute('data-sequence', '1');
        expect((await fixture.record(game.game)).turdrush.id).toBe(before.id);
        await expect(host.locator('[data-race-score="b"]')).toContainText('Rival');
        expect(fixture.errors()).toEqual([]);
    } finally { await fixture.close(); }
});

test('flexible Turdomania keeps playing when a phone guest loses connection and returns the progressed puzzle', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    const game = { game: 'turdomania', status: '[data-mania-status]' };
    try {
        const [host, guest] = await room(fixture, ['ManiaHost', 'ManiaGuest'], { width: 1440, height: 900 });
        await Promise.all([host, guest].map(page => showTable(page, game)));
        await host.getByRole('button', { name: 'Set up with computers', exact: true }).click();
        await guest.getByRole('button', { name: 'Join Turdomania duel', exact: true }).click();
        await host.getByRole('button', { name: 'Start duel', exact: true }).click();
        const board = guest.locator('[data-mania-match]');
        await expect(board).toHaveAttribute('data-phase', 'play');
        const original = fixture.view('ManiaGuest', game.game);
        const before = (await fixture.record(game.game)).turdomania;
        await guest.context().setOffline(true);
        await fixture.dropMatch('ManiaGuest', game.game);
        await expect(status(host, game)).toContainText('A computer is covering your opponent’s seat.');
        const score = host.locator('[data-mania-score="b"]');
        await expect(score).toContainText('Computer cover');
        await expect(score.locator('small')).not.toHaveText('36 left', { timeout: 12000 });

        await guest.context().setOffline(false);
        await ensureOnline(guest);
        await expect.poll(() => fixture.view('ManiaGuest', game.game) !== original
            && fixture.view('ManiaGuest', game.game).deserializeAttachment().seat).toBe('b');
        const resumed = (await fixture.record(game.game)).turdomania;
        expect(resumed.id).toBe(before.id);
        expect(resumed.match.picks.b.length).toBeGreaterThan(0);
        await expect(board).toHaveAttribute('data-move', String(resumed.match.picks.b.length));
        await expect(score).toContainText('Opponent');
        const legalTile = await guest.locator('[data-mania-board="self"] [data-mania-tile]').evaluateAll(tiles => {
            const cells = new Map(tiles.map(node => [node.dataset.col + ',' + node.dataset.row, node]));
            const tile = tiles.find(node => {
                const col = Number(node.dataset.col), row = Number(node.dataset.row);
                return [[col + 1, row], [col, row + 1]].some(cell => cells.get(cell.join(','))?.dataset.kind === node.dataset.kind);
            });
            return tile.dataset.maniaTile;
        });
        await guest.locator('[data-mania-board="self"] [data-mania-tile="' + legalTile + '"]').tap();
        await expect(board).toHaveAttribute('data-move', String(resumed.match.picks.b.length + 1));
        expect(fixture.errors()).toEqual([]);
    } finally { await fixture.close(); }
});

test('flexible Turdtris keeps a disconnected phone board moving and gives it back', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    const game = { game: 'turdtris', status: '[data-tris-status]' };
    try {
        const [host, guest] = await room(fixture, ['TrisHost', 'TrisGuest'], { width: 1440, height: 900 });
        await Promise.all([host, guest].map(page => showTable(page, game)));
        await host.getByRole('button', { name: 'Set up with computers', exact: true }).click();
        await guest.getByRole('button', { name: 'Join Turdtris race', exact: true }).click();
        await host.getByRole('button', { name: 'Start race', exact: true }).click();
        const drop = guest.getByRole('button', { name: 'Hard drop', exact: true });
        await expect(drop).toBeEnabled();
        const previousViewport = guest.viewportSize();
        try {
            const controls = guest.locator('.tris-controls button');
            const rivalBoard = guest.locator('.tris-rival canvas');
            for (const width of [320, 375]) {
                await guest.setViewportSize({ width, height: 740 });
                await expect(rivalBoard).toBeInViewport({ ratio: 1 });
                expect((await rivalBoard.boundingBox()).width).toBeGreaterThanOrEqual(60);
                for (const control of await controls.all()) {
                    await expect(control).toBeInViewport({ ratio: 1 });
                    const { width, height } = await control.boundingBox();
                    expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
                }
            }
        } finally { await guest.setViewportSize(previousViewport); }
        await drop.tap();
        const board = guest.locator('[data-tris-match]');
        await expect(board).toHaveAttribute('data-sequence', '1');

        const original = fixture.view('TrisGuest', game.game);
        const before = (await fixture.record(game.game)).turdtris;
        await guest.context().setOffline(true);
        await fixture.dropMatch('TrisGuest', game.game);
        await expect(status(host, game)).toContainText('A computer is covering your opponent’s seat.');
        await expect(host.locator('[data-tris-rival]')).toContainText('Computer cover');
        await expect.poll(async () => (await fixture.record(game.game)).turdtris.match.boards.b.score, { timeout: 12_000 })
            .toBeGreaterThan(before.match.boards.b.score);

        await guest.context().setOffline(false);
        await ensureOnline(guest);
        await expect.poll(() => fixture.view('TrisGuest', game.game) !== original
            && fixture.view('TrisGuest', game.game).deserializeAttachment().seat).toBe('b');
        await expect(board).toHaveAttribute('data-sequence', '1');
        await drop.tap();
        await expect(board).toHaveAttribute('data-sequence', '2');
        expect((await fixture.record(game.game)).turdtris.id).toBe(before.id);
        await expect(host.locator('[data-tris-rival]')).toContainText('Opponent');
        expect(fixture.errors()).toEqual([]);
    } finally { await fixture.close(); }
});

test('flexible Crapjack settles a round when a phone guest disconnects before betting', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    const game = { game: 'turdjack', status: '[data-jack-status]' };
    try {
        const [host, guest, watcher] = await room(fixture, ['JackHost', 'JackGuest', 'JackWatcher'], { width: 1440, height: 900 });
        await Promise.all([host, guest, watcher].map(page => showTable(page, game)));
        await host.getByRole('button', { name: 'Set up with computers', exact: true }).click();
        await guest.getByRole('button', { name: 'Join Seat 2', exact: true }).click();
        await host.getByRole('button', { name: 'Start with 2 computers', exact: true }).click();
        await expect(host.locator('[data-jack-players]')).toContainText('Seat 3 (computer) · 10 chips');
        await expect(watcher.locator('[data-jack-hands]')).toBeEmpty();
        await host.getByLabel('Play chips', { exact: true }).selectOption('10');
        await host.getByRole('button', { name: 'Ready', exact: true }).click();
        await expect(host.getByRole('button', { name: 'Update wager', exact: true })).toBeVisible();
        const previous = fixture.view('JackGuest', game.game);
        const record = await fixture.record(game.game);
        await guest.context().setOffline(true);
        await fixture.dropMatch('JackGuest', game.game);
        await expect(status(host, game)).toContainText('Computer cover for Seat 2.');
        const stand = host.getByRole('button', { name: 'Stand', exact: true });
        const insurance = host.getByRole('button', { name: 'Decline insurance', exact: true });
        const next = host.getByRole('button', { name: 'Next round', exact: true });
        await expect(stand.or(insurance).or(next)).toBeVisible();
        if (await insurance.isVisible()) await insurance.click();
        await expect(stand.or(next)).toBeVisible();
        if (await stand.isVisible()) await stand.click();
        await expect(next).toBeVisible();
        const finished = (await fixture.record(game.game))[game.game];
        expect(finished.id).toBe(record[game.game].id);
        expect(finished.match).toMatchObject({ round: 1, phase: 'settled', seats: { two: { wager: 10 } } });

        await guest.context().setOffline(false);
        await ensureOnline(guest);
        await expect.poll(() => fixture.view('JackGuest', game.game) !== previous
            && fixture.view('JackGuest', game.game).deserializeAttachment().seat).toBe('two');
        await expect(guest.locator('[data-jack-hands]')).not.toBeEmpty();
        await expect(watcher.locator('[data-jack-hands]')).toBeEmpty();
        expect(fixture.errors()).toEqual([]);
    } finally { await fixture.close(); }
});

test('flexible Rummy covers a phone guest’s interrupted discard and restores their hand', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    const game = { game: 'turdrummy', status: '[data-rummy-status]' };
    try {
        const [host, guest, watcher] = await room(fixture, ['RummyHost', 'RummyGuest', 'RummyWatcher'], { width: 1440, height: 900 });
        await Promise.all([host, guest, watcher].map(page => showTable(page, game)));
        await host.getByRole('button', { name: 'Set up with computers', exact: true }).click();
        await guest.getByRole('button', { name: 'Join Rummy table', exact: true }).click();
        await host.getByRole('button', { name: 'Start match', exact: true }).click();
        await guest.getByRole('button', { name: /^Take / }).click();
        await expect(status(guest, game)).toHaveText('Round 1 · Choose your discard');
        const previous = fixture.view('RummyGuest', game.game);
        await guest.context().setOffline(true);
        await fixture.dropMatch('RummyGuest', game.game);
        await expect(status(host, game)).toContainText('A computer is playing for Seat 2. Their seat is saved.');
        await expect.poll(async () => (await fixture.record(game.game))[game.game].match.revision).toBe(2);
        await expect(watcher.locator('[data-rummy-hand] button')).toHaveCount(0);
        await guest.context().setOffline(false);
        await ensureOnline(guest);
        await expect.poll(() => fixture.view('RummyGuest', game.game) !== previous
            && fixture.view('RummyGuest', game.game).deserializeAttachment().seat).toBe('b');
        await expect(guest.locator('[data-rummy-hand] button')).toHaveCount(10);

        await guest.getByRole('button', { name: 'Leave table', exact: true }).click();
        const dialog = guest.getByRole('dialog', { name: 'Leave this table?' });
        await expect(dialog).toContainText('A computer takes your seat and the match continues.');
        await dialog.getByRole('button', { name: 'Leave table', exact: true }).click();
        await expect(host.locator('[data-rummy-score="b"]')).toContainText('Computer opponent');
        await expect(watcher.locator('[data-rummy-score="b"]')).toContainText('Seat 2 (computer)');
        await expect(guest.locator('[data-rummy-hand] button')).toHaveCount(0);
        expect(fixture.errors()).toEqual([]);
    } finally { await fixture.close(); }
});

test('four-seat Eights fills empty seats and lets a phone guest reclaim their hand', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    const game = { game: 'crapeights', status: '[data-eights-status]' };
    try {
        const [host, guest, watcher] = await room(fixture, ['EightsHost', 'EightsGuest', 'EightsWatcher'], { width: 1440, height: 900 });
        await Promise.all([host, guest, watcher].map(page => showTable(page, game)));
        await host.getByRole('button', { name: 'Set up four seats', exact: true }).click();
        await guest.getByRole('button', { name: 'Join Seat 2', exact: true }).click();
        await host.getByRole('button', { name: 'Start with 2 computers', exact: true }).click();
        await expect(host.locator('[data-eights-score="c"]')).toContainText('Seat 3 (computer)');
        await expect(watcher.locator('[data-eights-hand] button')).toHaveCount(0);

        await host.getByRole('button', { name: /^Draw ·/ }).click();
        await expect(host.getByRole('button', { name: 'Pass', exact: true }).or(host.getByText(/^Round 1 · Seat 2 to play/))).toBeVisible();
        const pass = host.getByRole('button', { name: 'Pass', exact: true });
        if (await pass.isVisible()) {
            const desktop = host.viewportSize();
            for (const viewport of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
                await host.setViewportSize(viewport);
                const drawBox = await host.locator('[data-eights-action="draw"]').boundingBox();
                const passBox = await pass.boundingBox();
                expect(Math.min(drawBox.width, drawBox.height, passBox.width, passBox.height)).toBeGreaterThanOrEqual(44);
                expect(Math.abs(drawBox.y - passBox.y)).toBeLessThan(1);
            }
            await host.setViewportSize(desktop);
            await pass.click();
        }
        await expect(status(guest, game)).toHaveText('Round 1 · Your turn');
        const previous = fixture.view('EightsGuest', game.game);
        const record = await fixture.record(game.game);
        await guest.context().setOffline(true);
        await fixture.dropMatch('EightsGuest', game.game);
        await expect(status(host, game)).toContainText('Their seats are saved.');
        await expect.poll(async () => (await fixture.record(game.game))[game.game].match.revision)
            .toBeGreaterThan(record[game.game].match.revision);

        await guest.context().setOffline(false);
        await ensureOnline(guest);
        await expect.poll(() => fixture.view('EightsGuest', game.game) !== previous
            && fixture.view('EightsGuest', game.game).deserializeAttachment().seat).toBe('b');
        await expect(guest.locator('[data-eights-hand-label]')).toContainText('Your hand');
        await expect(watcher.locator('[data-eights-hand] button')).toHaveCount(0);
        await guest.getByRole('button', { name: 'Leave table', exact: true }).click();
        const leave = guest.getByRole('dialog', { name: 'Leave this table?' });
        await expect(leave).toContainText('A computer takes your seat and the match continues.');
        await leave.getByRole('button', { name: 'Leave table', exact: true }).click();
        await expect(host.locator('[data-eights-score="b"]')).toContainText('Seat 2 (computer)');
        await expect.poll(async () => (await fixture.record(game.game))[game.game].id).toBe(record[game.game].id);
        await expect(guest.locator('[data-eights-hand] button')).toHaveCount(0);
        expect(fixture.errors()).toEqual([]);
    } finally { await fixture.close(); }
});

test('flexible Turdanoid launches and scores for a disconnected phone and then returns the paddle', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    const game = GAMES.turdanoid;
    try {
        const [host, guest] = await room(fixture, ['BrickHost', 'BrickGuest'], { width: 1440, height: 900 });
        await Promise.all([host, guest].map(page => showTable(page, game)));
        await host.getByRole('button', { name: 'Set up with computers', exact: true }).click();
        await guest.getByRole('button', { name: 'Join Turdanoid race', exact: true }).click();
        await host.getByRole('button', { name: 'Start race', exact: true }).click();
        await expect(guest.locator('[data-brick-serve]')).toBeEnabled();

        const original = fixture.view('BrickGuest', game.game);
        const before = (await fixture.record(game.game)).turdanoid;
        await guest.context().setOffline(true);
        await fixture.dropMatch('BrickGuest', game.game);
        await expect(status(host, game)).toContainText('A computer is covering your rival’s seat.');
        await expect(host.locator('[data-brick-score="b"]')).toContainText('Computer cover');
        fixture.advanceMatchClock(8500);
        await expect.poll(async () => (await fixture.record(game.game)).turdanoid.match.racers.b.run.score).toBeGreaterThan(0);

        await guest.context().setOffline(false);
        await ensureOnline(guest);
        await expect.poll(() => fixture.view('BrickGuest', game.game) !== original
            && fixture.view('BrickGuest', game.game).deserializeAttachment().seat).toBe('b');
        const track = guest.locator('[data-brick-match]');
        await expect(track).toHaveAttribute('data-sequence', '0');
        await guest.getByRole('region', { name: 'Turdanoid playfield' }).tap({ position: { x: 75, y: 80 } });
        await expect(track).toHaveAttribute('data-sequence', '1');
        expect((await fixture.record(game.game)).turdanoid.id).toBe(before.id);
        await expect(host.locator('[data-brick-score="b"]')).toContainText('Rival');
        expect(fixture.errors()).toEqual([]);
    } finally { await fixture.close(); }
});

test('a phone host can race the Turdanoid computer while another guest watches', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    try {
        const [host, watcher] = await room(fixture, ['BrickHost', 'BrickWatcher']);
        await Promise.all([host, watcher].map(page => showTable(page, GAMES.turdanoid)));
        await host.getByRole('button', { name: 'Race the computer', exact: true }).click();
        await expect(watcher.locator('[data-brick-score="b"] b')).toHaveText('Computer');
        await expect(watcher.getByRole('button', { name: 'Join Turdanoid race', exact: true })).toBeHidden();

        const launch = host.getByRole('button', { name: 'Launch ball', exact: true });
        await expect(launch).toBeEnabled();
        await launch.tap();
        await expect.poll(async () => (await fixture.record('turdanoid')).turdanoid.match.racers.a.run.serves).toBeGreaterThan(0);
        await expect.poll(async () => (await fixture.record('turdanoid')).turdanoid.match.racers.b.run.serves).toBeGreaterThan(0);
        const game = GAMES.turdanoid;
        const { id } = (await fixture.record(game.game))[game.game];
        const previous = fixture.view('BrickHost', game.game);
        await fixture.dropMatch('BrickHost', game.game);
        await expect.poll(() => fixture.view('BrickHost', game.game) !== previous
            && fixture.view('BrickHost', game.game).deserializeAttachment().seat).toBe('a');
        await host.getByRole('button', { name: 'Leave race', exact: true }).click();
        await host.getByRole('dialog', { name: 'Leave this race?' }).getByRole('button', { name: 'Leave race', exact: true }).click();
        await expect(status(watcher, game)).toHaveText('Computer wins · forfeit');
        await host.getByRole('button', { name: 'Race again', exact: true }).click();
        await expect.poll(async () => (await fixture.record(game.game))[game.game].id).not.toBe(id);
        await expect(watcher.locator('[data-brick-score="b"] b')).toHaveText('Computer');
        expect(fixture.errors()).toEqual([]);
    } finally { await fixture.close(); }
});

test('a desktop host plays Chess against the computer while a phone guest watches', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    const game = GAMES.chess;
    try {
        const [host, guest] = await room(fixture, ['ChessHost', 'ChessWatcher'], { width: 1440, height: 900 });
        await Promise.all([host, guest].map(page => showTable(page, game)));
        await host.getByRole('button', { name: 'Play the computer', exact: true }).click();
        await expect(host.locator('[data-clock-side="b"] [data-clock-label]')).toHaveText('Black · Computer');
        await expect(guest.locator(game.board)).toBeVisible();
        await expect(guest.getByRole('button', { name: 'Join as Black', exact: true })).toBeHidden();
        await expect(panel(guest, game).locator('[data-next-game]')).toBeHidden();

        await host.locator('[data-square="e2"]').click();
        await host.locator('[data-square="e4"]').click();
        await expect.poll(async () => (await fixture.record('chess')).chess.match.moves)
            .toEqual(['e2e4', expect.any(String)]);
        await expect(guest.getByRole('button', { name: 'e4, White pawn', exact: true })).toBeVisible();
        const prior = fixture.view('ChessHost', 'chess');
        await fixture.dropMatch('ChessHost', 'chess');
        await expect.poll(() => fixture.view('ChessHost', 'chess') !== prior
            && fixture.view('ChessHost', 'chess').deserializeAttachment().seat).toBe('w');
        await expect(host.getByRole('button', { name: 'e4, White pawn', exact: true })).toBeVisible();

        await host.getByRole('button', { name: 'Resign', exact: true }).click();
        await host.getByRole('dialog').getByRole('button', { name: 'Resign', exact: true }).click();
        await expect(status(guest, game)).toHaveText(/Black wins.*Resignation/);
        await host.getByRole('button', { name: 'Play again', exact: true }).click();
        await expect(host.getByRole('button', { name: 'e2, White pawn', exact: true })).toBeVisible();
        await expect(guest.getByRole('button', { name: 'e2, White pawn', exact: true })).toBeVisible();
        expect(fixture.errors()).toEqual([]);
    } finally { await fixture.close(); }
});

test('a flexible Spades table plays a disconnected phone seat and returns it when the guest reconnects', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    const game = GAMES.three;
    try {
        const [host, guest] = await room(fixture, ['FlexibleHost', 'FlexibleGuest'], { width: 1440, height: 900 });
        await Promise.all([host, guest].map(page => showTable(page, game)));
        const firstTableAction = panel(host, game).locator('.arcade-card-actions').first().getByRole('button').first();
        await expect(firstTableAction).toHaveText('Set up Spades for 1–4 people');
        await expect(status(host, game)).toHaveText('Invite up to three friends. Computers can fill empty seats and cover a disconnect.');
        await firstTableAction.click();
        await guest.getByRole('button', { name: 'Join West', exact: true }).click();
        await host.getByRole('button', { name: 'Start with 2 computers', exact: true }).click();
        await expect(guest.getByRole('button', { name: 'Place bid', exact: true })).toBeVisible();
        const previous = fixture.view('FlexibleGuest', game.game);
        await guest.context().setOffline(true);
        await fixture.dropMatch('FlexibleGuest', game.game);
        await expect(status(host, game)).toContainText('Computer playing for West. Their seat is saved.');
        await expect.poll(async () => (await fixture.record(game.game))[game.game].match.bids.west).not.toBeNull();
        await host.getByRole('button', { name: 'Place bid', exact: true }).click();
        await expect.poll(async () => (await fixture.record(game.game))[game.game].match.played.map(card => card.seat))
            .toEqual(['west', 'north', 'east']);
        await guest.context().setOffline(false);
        await ensureOnline(guest);
        await expect.poll(() => fixture.view('FlexibleGuest', game.game) !== previous
            && fixture.view('FlexibleGuest', game.game).deserializeAttachment().seat).toBe('west');
        await expect(status(host, game)).not.toContainText('Computer playing for West');
        await expect(guest.locator('[data-spades-hand] button')).toHaveCount(12);
        expect(fixture.errors()).toEqual([]);
    } finally { await fixture.close(); }
});

test('a Spades spectator stays in line when a seated phone loses both connections', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    const game = GAMES.three;
    try {
        const [host, west, watcher] = await room(fixture, ['QueueHost', 'QueueWest', 'QueueWatcher']);
        await Promise.all([host, west, watcher].map(page => showTable(page, game)));
        await host.getByRole('button', { name: 'Set up Spades for 1–4 people', exact: true }).click();
        await west.getByRole('button', { name: 'Join West', exact: true }).click();
        await host.getByRole('button', { name: 'Start with 2 computers', exact: true }).click();
        await watcher.getByRole('button', { name: 'Join next game', exact: true }).tap();
        const queueNotice = panel(watcher, game).locator('[data-next-game]');
        await expect(queueNotice).toHaveText('You’re in line for the next game.');
        const record = async () => (await fixture.record(game.game))[game.game];
        const { nextGameOptIn, id } = await record();
        expect(nextGameOptIn).toHaveLength(1);

        await west.context().setOffline(true);
        await fixture.dropLobby('QueueWest', 4403);
        await fixture.dropMatch('QueueWest', game.game);
        await expect(status(host, game)).toContainText('Computer playing for West. Their seat is saved.');
        await host.getByRole('button', { name: 'Place bid', exact: true }).click();
        await expect.poll(async () => (await record()).nextGameOptIn).toEqual(nextGameOptIn);
        await expect(watcher.locator('[data-spades-hand] button')).toHaveCount(0);

        await west.context().setOffline(false);
        await ensureOnline(west);
        await expect.poll(() => fixture.view('QueueWest', game.game).deserializeAttachment().seat).toBe('west');
        await expect(queueNotice).toHaveText('You’re in line for the next game.');
        await expect(watcher.locator('[data-spades-hand] button')).toHaveCount(0);
        await host.getByRole('button', { name: 'Resign', exact: true }).click();
        await host.getByRole('dialog', { name: 'Resign for your team?' }).getByRole('button', { name: 'Resign', exact: true }).click();
        await host.getByRole('button', { name: 'Request Spades rematch', exact: true }).click();
        await west.getByRole('button', { name: 'Accept Spades rematch', exact: true }).click();
        await expect.poll(async () => (await record()).id).not.toBe(id);
        await expect(watcher.locator('[data-spades-hand] button')).toHaveCount(13);
        expect(fixture.errors()).toEqual([]);
    } finally { await fixture.close(); }
});

test('flexible Spades continues after a player leaves the table and after the host leaves the room', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    const game = GAMES.three;
    try {
        const [host, west, north] = await room(fixture, ['DepartureHost', 'DepartureWest', 'DepartureNorth'], { width: 1440, height: 900 });
        await Promise.all([host, west, north].map(page => showTable(page, game)));
        await host.getByRole('button', { name: 'Set up Spades for 1–4 people', exact: true }).click();
        await west.getByRole('button', { name: 'Join West', exact: true }).click();
        await north.getByRole('button', { name: 'Join North', exact: true }).click();
        await host.getByRole('button', { name: 'Start with 1 computer', exact: true }).click();
        const id = (await fixture.record(game.game))[game.game].id;
        await panel(west, game).getByRole('button', { name: 'Leave table', exact: true }).click();
        const dialog = west.getByRole('dialog', { name: 'Leave this table?' });
        await expect(dialog).toContainText('A computer takes your seat and the match continues.');
        await dialog.getByRole('button', { name: 'Leave table', exact: true }).click();
        await expect(panel(west, game).locator('[data-spades-hand-label]')).toHaveText('Watching · hands are private');
        await expect(panel(west, game).locator('[data-next-game]')).toBeHidden();
        await expect(north.getByRole('button', { name: 'Place bid', exact: true })).toBeVisible();

        await host.locator('[data-leave]').click();
        await expect(host.getByRole('region', { name: /Game Night/ })).toBeHidden();
        await north.getByRole('button', { name: 'Place bid', exact: true }).click();
        await expect.poll(async () => (await fixture.record(game.game))[game.game]).toMatchObject({
            id, seats: { south: null, west: null, north: expect.any(String), east: null }, match: { phase: 'play', turn: 'north' }
        });
        const hand = north.locator('[data-spades-hand] button');
        await expect(hand).toHaveCount(13);
        await north.locator('[data-spades-card]:enabled').first().click();
        await expect(hand).toHaveCount(12);
        const rematch = async () => {
            await north.getByRole('button', { name: 'Resign', exact: true }).click();
            await north.getByRole('dialog', { name: 'Resign for your team?' }).getByRole('button', { name: 'Resign', exact: true }).click();
            const playAgain = north.getByRole('button', { name: 'Play again', exact: true });
            await expect(north.getByRole('button', { name: 'Start rematch now', exact: true })).toBeHidden();
            await expect(status(north, game)).not.toContainText('ready for a rematch');
            await playAgain.click();
            await expect(north.locator('[data-spades-hand] button')).toHaveCount(13);
        };
        await rematch();
        await expect(panel(west, game).locator('[data-spades-hand-label]')).toHaveText('Watching · hands are private');
        await expect(west.getByRole('button', { name: 'Join next game', exact: true })).toBeVisible();
        await rematch();
        await expect(panel(west, game).locator('[data-spades-hand-label]')).toHaveText('Watching · hands are private');
        const joinNext = west.getByRole('button', { name: 'Join next game', exact: true });
        expect((await joinNext.boundingBox()).height).toBeGreaterThanOrEqual(44);
        await joinNext.tap();
        await expect(panel(west, game).locator('[data-next-game]')).toBeVisible();
        await expect(panel(west, game).locator('[data-next-game]')).toHaveText('You’re in line for the next game.');
        const leaveWaitlist = west.getByRole('button', { name: 'Leave waitlist', exact: true });
        await expect(leaveWaitlist).toBeVisible();
        expect((await leaveWaitlist.boundingBox()).height).toBeGreaterThanOrEqual(44);
        await leaveWaitlist.tap();
        await expect(panel(west, game).locator('[data-next-game]')).toBeHidden();
        await expect(joinNext).toBeVisible();
        await rematch();
        await expect(panel(west, game).locator('[data-spades-hand-label]')).toHaveText('Watching · hands are private');
        await joinNext.tap();
        await expect(leaveWaitlist).toBeVisible();
        await rematch();
        await expect(west.locator('[data-spades-hand] button')).toHaveCount(13);
        await expect(leaveWaitlist).toBeHidden();
        expect(fixture.errors()).toEqual([]);
    } finally { await fixture.close(); }
});

test('a desktop host and two phone guests bid and play a trick with a computer partner', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    try {
        const [host, west, north] = await seated(fixture, GAMES.three, ['DesktopHost', 'PhoneWest', 'PhoneNorth'],
            { width: 1440, height: 900 });
        for (const page of [west, north, host]) {
            await page.getByLabel('Your bid', { exact: true }).selectOption('2');
            await page.getByRole('button', { name: 'Place bid', exact: true }).click();
        }
        await expect.poll(async () => (await fixture.record('turdspades')).turdspades.match.bids)
            .toEqual({ south: 2, west: 2, north: 2, east: expect.any(Number) });
        await west.setViewportSize({ width: 320, height: 568 });
        const narrowHand = west.locator('[data-spades-hand] button');
        await expect(narrowHand).toHaveCount(13);
        const smallestTarget = await narrowHand.evaluateAll(cards => Math.min(...cards.map(card => {
            const { width, height } = card.getBoundingClientRect();
            return Math.min(width, height);
        })));
        expect(smallestTarget).toBeGreaterThanOrEqual(44);
        for (const page of [west, north, host]) {
            await page.locator('[data-spades-card]:enabled').first().click();
        }
        const playedSeats = async () => (await fixture.record('turdspades')).turdspades.match.played.map(card => card.seat);
        await expect.poll(async () => (await playedSeats()).slice(0, 4)).toEqual(['west', 'north', 'east', 'south']);
        // If East won, the computer may already have led the second trick.
        const nextTrick = (await playedSeats()).slice(4);
        expect(nextTrick).toEqual(nextTrick.length ? ['east'] : []);
        expect(fixture.errors()).toEqual([]);
    } finally { await fixture.close(); }
});

test('flexible Spades offers a held seat only to its invited guest', async ({ browser, baseURL }) => {
    const fixture = await gameNight(browser, baseURL);
    const game = GAMES.three;
    try {
        const [host, invited, visitor] = await room(fixture, ['HoldHost', 'HoldGuest', 'HoldVisitor'], { width: 1440, height: 900 });
        await Promise.all([host, invited, visitor].map(page => showTable(page, game)));
        await host.getByRole('button', { name: 'Set up Spades for 1–4 people', exact: true }).click();
        const join = (page, seat) => page.getByRole('button', { name: 'Join ' + seat, exact: true });
        const startSolo = host.getByRole('button', { name: 'Start with 3 computers', exact: true });
        await expect(startSolo).toBeVisible();
        await expect(join(visitor, 'West')).toBeVisible();
        const { id } = (await fixture.record(game.game))[game.game];
        const holder = 'fixture-reserved-west';
        expect(await fixture.holdSeat('HoldHost', game.game, id, holder)).toBe(true);
        await expect(startSolo).toBeHidden();
        await expect(join(visitor, 'West')).toBeHidden();
        await expect(join(visitor, 'North')).toBeVisible();
        await expect(join(invited, 'West')).toBeHidden();

        expect(await fixture.claimSeat('HoldHost', 'HoldGuest', game.game, id, holder)).toBe('west');
        await expect(join(invited, 'West')).toBeVisible();
        await expect(join(invited, 'North')).toBeHidden();
        await expect(join(invited, 'East')).toBeHidden();
        await expect(join(visitor, 'West')).toBeHidden();
        await join(visitor, 'North').click();
        await expect(status(visitor, game)).toContainText('You’re North');
        await join(invited, 'West').click();
        await expect(status(invited, game)).toContainText('You’re West');

        await host.getByRole('button', { name: 'Start with 1 computer', exact: true }).click();
        await expect(invited.getByRole('button', { name: 'Place bid', exact: true })).toBeVisible();
        await invited.getByRole('button', { name: 'Place bid', exact: true }).click();
        await expect(visitor.getByRole('button', { name: 'Place bid', exact: true })).toBeVisible();
        expect(fixture.errors()).toEqual([]);
    } finally { await fixture.close(); }
});

for (const game of Object.values(GAMES)) {
    const nicks = ['HostExample', 'GuestWest', 'GuestNorth', 'GuestEast'].slice(0, game.seats);
    const last = nicks.at(-1);

    test.describe(`${game.label} on phones`, () => {
        // Up to five phone browsers share one worker.
        test.beforeEach(() => test.slow());

        test(`2. one phone too many can see it is waiting for an open seat`, async ({ browser, baseURL }) => {
            const fixture = await gameNight(browser, baseURL);
            try {
                const pages = await seated(fixture, game, nicks);
                const extra = await fixture.phone('ExtraPhone');
                await invite(pages[0], extra, 'ExtraPhone');
                await showTable(extra, game);
                await expect(extra.locator(game.board)).toBeVisible();
                await expect(panel(extra, game).locator('[data-next-game]')).toBeVisible();
                await expect(panel(extra, game).locator('[data-next-game]')).toHaveText(
                    'Table full. You’re in line for the next open seat.');
            } finally { await fixture.close(); }
        });

        test(`2a. one phone too many still gets the live table, with no seat button and no "wait for host"`, async ({ browser, baseURL }) => {
            const fixture = await gameNight(browser, baseURL);
            try {
                const pages = await seated(fixture, game, nicks);
                const extra = await fixture.phone('ExtraPhone');
                await invite(pages[0], extra, 'ExtraPhone');
                await showTable(extra, game);
                await expect(extra.locator(game.board)).toBeVisible();
                await expect(status(extra, game)).toHaveText(game.watching);
                await expect(status(extra, game)).not.toHaveText(WAIT_FOR_HOST);
                await expect(panel(extra, game).getByRole('button', { name: /^Join /, includeHidden: false })).toHaveCount(0);
                expect(fixture.view('ExtraPhone', game.game).deserializeAttachment().seat).toBeNull();
                await extra.getByRole('button', { name: 'Show room chat', exact: true }).tap();
                await expect(extra.locator('[data-send]')).toBeInViewport();
                expect(await extra.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);
            } finally { await fixture.close(); }
        });

        test(`1. a phone that loses signal shows Reconnecting… then its own seat, never "wait for host"`, async ({ browser, baseURL }) => {
            const fixture = await gameNight(browser, baseURL);
            try {
                const pages = await seated(fixture, game, nicks);
                const guest = pages.at(-1), host = pages[0];
                const before = fixture.view(last, game.game).deserializeAttachment().seat;
                expect(before).toBeTruthy();
                const seen = await watchStatus(guest, game);
                const pill = panel(guest, game).locator('.arcade-reconnect');
                await guest.context().setOffline(true);
                await expect(pill).toBeVisible();
                await expect(pill).toHaveText('Reconnecting…');
                await expect(status(host, game)).toContainText('link still works');
                await guest.context().setOffline(false);
                await ensureOnline(guest);
                await expect(pill).toBeHidden();
                await expect(status(guest, game)).toHaveText(game.live.at(-1));
                await expect(guest.locator(game.board)).toBeVisible();
                await expect.poll(() => fixture.view(last, game.game).deserializeAttachment().seat).toBe(before);
                await expect(status(host, game)).not.toContainText('link still works');
                expect((await seen()).filter(text => WAIT_FOR_HOST.test(text) && !/to bid/.test(text))).toEqual([]);
                expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);
                expect(fixture.errors()).toEqual([]);
            } finally { await fixture.close(); }
        });

        test('1b. a match socket cut by the network comes back on its own', async ({ browser, baseURL }) => {
            const fixture = await gameNight(browser, baseURL);
            try {
                const pages = await seated(fixture, game, nicks);
                const guest = pages.at(-1);
                const before = fixture.view(last, game.game);
                const seat = before.deserializeAttachment().seat;
                const seen = await watchStatus(guest, game);
                await fixture.dropMatch(last, game.game);
                await expect.poll(() => fixture.view(last, game.game) !== before && fixture.view(last, game.game).deserializeAttachment().seat).toBe(seat);
                await expect(status(guest, game)).toHaveText(game.live.at(-1));
                expect((await seen()).filter(text => WAIT_FOR_HOST.test(text) && !/to bid/.test(text))).toEqual([]);
            } finally { await fixture.close(); }
        });

        test('1c. a reloaded phone returns to its own seat after one tap', async ({ browser, baseURL }) => {
            const fixture = await gameNight(browser, baseURL);
            try {
                const pages = await seated(fixture, game, nicks);
                const guest = pages.at(-1);
                const seat = fixture.view(last, game.game).deserializeAttachment().seat;
                await guest.reload();
                await expect(guest.locator('[data-nick]')).toHaveValue(last);
                await enter(guest);
                await expect(status(guest, game)).toHaveText(game.live.at(-1));
                await expect(guest.locator(game.board)).toBeVisible();
                await expect.poll(() => fixture.view(last, game.game).deserializeAttachment().seat).toBe(seat);
                await expect(status(guest, game)).not.toHaveText(/Waiting for the host to open/);
            } finally { await fixture.close(); }
        });

        // Both sockets die while the page stays up. dropLobby(4403) is the lobby
        // close; reconcile then closes the match with 4403 because membership
        // cannot be confirmed. The phone must show Reconnecting… and sit down
        // again on its own. A ban still uses this code with reason "banned".
        test('1d. total signal loss, including a 4403 close, shows Reconnecting… then its own seat', async ({ browser, baseURL }) => {
            const fixture = await gameNight(browser, baseURL);
            try {
                const pages = await seated(fixture, game, nicks);
                const guest = pages.at(-1);
                const before = fixture.view(last, game.game).deserializeAttachment().seat;
                expect(before).toBeTruthy();
                const seen = await watchStatus(guest, game);
                const pill = panel(guest, game).locator('.arcade-reconnect');
                await fixture.dropLobby(last, 4403);
                await expect(pill).toBeVisible();
                await expect(pill).toHaveText('Reconnecting…');
                await expect(pill).toBeHidden();
                await expect(status(guest, game)).toHaveText(game.live.at(-1));
                await expect(guest.locator(game.board)).toBeVisible();
                await expect(guest.locator('[data-connection]')).toHaveText('Connected');
                await expect(guest.locator('[data-game-offer]')).toBeHidden();
                await expect.poll(() => fixture.view(last, game.game)?.deserializeAttachment()?.seat).toBe(before);
                const lines = await seen();
                expect(lines.filter(text => WAIT_FOR_HOST.test(text) && !/to bid/.test(text))).toEqual([]);
                expect(lines.filter(text => /Return to your Game Night room|couldn.t reconnect|Ask your host/i.test(text))).toEqual([]);
                expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);
                expect(fixture.errors()).toEqual([]);
            } finally { await fixture.close(); }
        });

        if (game.game === 'chess') {
            for (const [code, reason] of [[4003, 'banned'], [4403, 'banned'], [4001, 'kicked']]) {
                test(`1e. a seated phone stops retrying after being ${reason} (${code})`, async ({ browser, baseURL }) => {
                    const fixture = await gameNight(browser, baseURL);
                    try {
                        const pages = await seated(fixture, game, nicks);
                        const guest = pages.at(-1);
                        const prior = fixture.view(last, game.game);
                        expect(prior.deserializeAttachment().seat).toBeTruthy();
                        const tickets = [];
                        guest.on('request', request => {
                            if (new URL(request.url()).pathname.endsWith('/arcade-ticket')) tickets.push(request);
                        });
                        await fixture.dropLobby(last, code, reason);
                        await expect(guest.locator('[data-connection]')).toHaveText('Session ended');
                        await expect(guest.locator('[data-session-reason]')).toContainText('You were removed from this session.');
                        await expect(guest.getByRole('button', { name: 'Back to my seat' })).toBeHidden();
                        await expect(guest.locator(game.board)).toBeHidden();
                        await guest.clock.fastForward(20_000);
                        expect(fixture.view(last, game.game)).toBe(prior);
                        expect(tickets).toHaveLength(0);
                        expect(await guest.evaluate(() => sessionStorage.getItem('hangout-game-return'))).toBeNull();
                    } finally { await fixture.close(); }
                });
            }
        }

        test('4. a finished game offers the host a one-tap rematch that seats everyone again', async ({ browser, baseURL }) => {
            const fixture = await gameNight(browser, baseURL);
            try {
                const pages = await seated(fixture, game, nicks);
                const seats = nicks.map(nick => fixture.view(nick, game.game).deserializeAttachment().seat);
                const first = (await fixture.record(game.game))[game.game].id;
                await finish(fixture, game, last);
                for (const page of pages) await expect(status(page, game)).toHaveText(game.finished);
                // Every seated phone has a visible, tappable rematch control.
                for (const page of pages) {
                    const ask = panel(page, game).getByRole('button', { name: game.rematch })
                        .and(panel(page, game).locator('[data-command="rematch"]'));
                    await expect(ask).toBeVisible();
                    await expect(ask).toBeInViewport();
                }
                const startNow = panel(pages[0], game).getByRole('button', { name: 'Start rematch now', exact: true });
                await expect(startNow).toBeVisible();
                await startNow.tap();
                await expect.poll(async () => (await fixture.record(game.game))[game.game].id).not.toBe(first);
                for (const [index, page] of pages.entries()) {
                    await expect(status(page, game)).toHaveText(game.live[index]);
                    await expect(page.locator(game.board)).toBeVisible();
                    expect(fixture.view(nicks[index], game.game).deserializeAttachment().seat).toBe(seats[index]);
                }
                expect(fixture.errors()).toEqual([]);
            } finally { await fixture.close(); }
        });

        test('6. every room control on the host phone is at least a 44x44 tap target', async ({ browser, baseURL }) => {
            const fixture = await gameNight(browser, baseURL);
            try {
                const [host] = await seated(fixture, game, nicks);
                const checkControls = async selectors => {
                    for (const selector of selectors) {
                        const found = host.locator(selector).filter({ visible: true });
                        expect(await found.count(), `${selector} is on the host phone`).toBeGreaterThan(0);
                        for (const box of await Promise.all((await found.all()).map(control => control.boundingBox()))) {
                            expect(Math.min(box.width, box.height), `${selector} is ${box.width}x${box.height}`).toBeGreaterThanOrEqual(44);
                        }
                    }
                };
                const optionsSelector = '[data-game-room-options] > summary';
                const controls = ['.tabs button', optionsSelector, '[data-room-chat-toggle]', '[data-arcade-game]',
                    '[data-game-sound]', '[data-game-invite]', '[data-game-share]'];
                if (game.game === 'chess') controls.push('.arcade-chess-square');
                await checkControls(controls);
                const options = host.locator(optionsSelector);
                await options.tap();
                await checkControls(['[data-roomtools]', '[data-leave]']);
                await options.tap();
                // Launch ball only shows while a ball waits, so check its phone floor directly.
                if (game.game === 'turdanoid') expect(await host.locator('[data-brick-serve]').evaluate(serve =>
                    parseFloat(getComputedStyle(serve).minHeight))).toBeGreaterThanOrEqual(44);
                expect(await host.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);
                await host.getByRole('button', { name: 'Show room chat', exact: true }).tap();
                await checkControls(['[data-palette-open]', '[data-send]']);
                await expect(host.locator('[data-send]')).toBeInViewport();
                await host.getByRole('button', { name: 'Back to game', exact: true }).tap();
                await expect(host.locator(game.board)).toBeVisible();
            } finally { await fixture.close(); }
        });

        test('5. a late joiner can watch the game', async ({ browser, baseURL }) => {
            const fixture = await gameNight(browser, baseURL);
            try {
                const pages = await seated(fixture, game, nicks);
                const late = await fixture.phone('LateWatcher');
                await invite(pages[0], late, 'LateWatcher');
                await showTable(late, game);
                await expect(late.locator(game.board)).toBeVisible();
                await expect(status(late, game)).toHaveText(game.watching);
                await expect(status(late, game)).not.toHaveText(WAIT_FOR_HOST);
                expect(fixture.view('LateWatcher', game.game).deserializeAttachment().seat).toBeNull();
                if (game.game === 'turdspades') {
                    await expect(late.locator('[data-spades-hand-label]')).toHaveText('Watching · hands are private');
                    await expect(late.locator('[data-spades-hand] button')).toHaveCount(0);
                    const frames = fixture.people.get('LateWatcher').matchFrames;
                    const views = frames.map(raw => JSON.parse(raw)).filter(frame => frame.state?.match);
                    expect(views.length).toBeGreaterThan(0);
                    for (const view of views) { expect(view.state.match.hand).toEqual([]); expect(view.state.match.hands).toBeUndefined(); }
                    expect(frames.join('\n')).not.toMatch(/"playable"/);
                }
                expect(await late.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);
            } finally { await fixture.close(); }
        });
    });
}
