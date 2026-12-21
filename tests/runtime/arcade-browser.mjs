import { makeDemoInvite } from '../../hangout-worker/src/beta-auth.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium, webkit } from 'playwright';
import { expect } from '@playwright/test';
import { verifySideBySideCardControls } from './arcade-browser-landscape-cards.mjs';
import { suggestSpadesBid } from '../../hangout-worker/arcade-browser/games/turdspades-engine.js';
import { findDuelSolution } from '../../hangout-worker/arcade/games/turdomania-duel.js';
import { unpackRushRacer } from '../../hangout-worker/arcade/games/turdrush-race.js';
import '../../hangout-worker/arcade/games/turdrummy-rules.js';

const runProcess = promisify(execFile);
const isMatchView = frame => frame.t === 'snapshot' || frame.t === 'match-state';
const pageEngine = page => page.context().browser().browserType().name();

// Dispatching a DOM event alone does not change the network hint. In an
// offline runner the loopback server stays reachable throughout the test.
// Drive the hint and event together without touching the actual match socket.
async function signalNetwork(page, online, persisted = false) {
    const result = await page.evaluate(({ online, persisted, loopback }) => {
        delete navigator.onLine;
        const native = navigator.onLine;
        if (!online || (loopback && !native)) {
            Object.defineProperty(navigator, 'onLine', { configurable: true, value: online });
        }
        window.dispatchEvent(new Event(online ? 'online' : 'offline'));
        if (persisted) window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
        return { native, delivered: navigator.onLine };
    }, { online, persisted, loopback: process.env.ARCADE_TEST_LOOPBACK === '1' });
    assert.equal(result.delivered, online, 'the simulated event agrees with navigator.onLine');
    if (online && !result.native) console.log('Loopback browser reported offline during simulated network recovery.');
}

async function revealRoomLeave(page) {
    const options = page.locator('[data-game-room-options]');
    if (await options.isVisible() && !(await options.evaluate(menu => menu.open))) {
        const summary = options.locator('summary');
        await expect(summary).toHaveText('Room options');
        await summary.click();
    }
    const leave = page.locator('[data-leave]');
    await expect(leave).toBeVisible();
    await expect(leave).toHaveAccessibleName('Leave');
    return leave;
}

export async function runArcadeBrowser(engine, origin, invitation, evidence, entrances, media, relay = false, options = {}) {
    const mixed = options.previousClient || options.previousWorker ? options : null;
    const launch = name => ({ chromium, webkit })[name].launch({
        headless: !(name === 'webkit' && process.env.ARCADE_WEBKIT_DISPLAY === '1'),
        ...(name === 'chromium' ? { executablePath: process.env.HANGOUT_MATRIX_CHROMIUM || undefined,
            args: ['--enable-unsafe-swiftshader',
            // An offline test container has only loopback. Keep the real ICE and RTP path.
            ...(media && !relay && process.env.ARCADE_TEST_LOOPBACK === '1'
                ? ['--allow-loopback-in-peer-connection', '--disable-features=WebRtcHideLocalIpsWithMdns'] : []),
            ...(media ? ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] : [])] } : {})
    });
    const browser = await launch(engine);
    let phoneBrowser = browser;
    const errors = [];
    const naturalBrickRace = process.env.ARCADE_BRICK_FULL_RACE === '1';
    const longRoomTrace = [];
    async function enterFromShell(page, name, game = false) {
        await page.getByRole('link', { name: game ? /Enter Game Night/ : /Choose a nickname and join/ }).click();
        await page.getByLabel('Your nick').fill(name);
        await page.locator('[data-enter]').click();
        await expect(page.locator('[data-connection]')).toHaveText('Connected');
    }
    async function guest(source, name, viewport, hasTouch = false, gameUrl = null, previousClient = false) {
        const context = await (hasTouch ? phoneBrowser : browser).newContext({ viewport, hasTouch, reducedMotion: 'reduce', serviceWorkers: 'block', ignoreHTTPSErrors: true,
            ...(previousClient ? { extraHTTPHeaders: { 'X-Fixture-Previous-Lobby': '1' } } : {}) });
        // Fake capture alone does not expose loopback ICE candidates in headless Chromium.
        if (media && !relay && process.env.ARCADE_TEST_LOOPBACK === '1' && context.browser().browserType().name() === 'chromium') {
            assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname));
            await context.grantPermissions(['microphone', 'camera'], { origin });
        }
        if (hasTouch) await context.addInitScript(() => {
            const native = HTMLCanvasElement.prototype.getContext;
            HTMLCanvasElement.prototype.getContext = function (type, ...options) {
                if (type === 'webgl2' && this.hasAttribute('data-race-3d')) return null;
                return native.call(this, type, ...options);
            };
        });
        if (media) await context.addInitScript(forceRelay => {
            window.testPeers = [];
            window.testLocalTracks = [];
            window.RTCPeerConnection = class extends RTCPeerConnection {
                constructor(config) {
                    super(forceRelay ? { ...config, iceTransportPolicy: 'relay' } : config);
                    window.testPeers.push(this);
                }
            };
            const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
            navigator.mediaDevices.getUserMedia = async (...args) => {
                if (window.testDenyDevice) {
                    window.testDenyDevice = false;
                    throw new DOMException('Denied by the test', 'NotAllowedError');
                }
                const stream = await capture(...args);
                window.testLocalTracks.push(...stream.getTracks());
                return stream;
            };
        }, relay);
        const entrance = entrances?.[source];
        await context.route('**/*', route => {
            const url = route.request().url();
            if (new URL(url).origin === origin) return route.continue();
            if (url === entrance?.url && route.request().isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: entrance.html });
            return route.abort('blockedbyclient');
        });
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        page.on('pageerror', error => errors.push(`${name}: ${error.message}`));
        if (naturalBrickRace && name === 'ChessGuest') page.on('websocket', socket => {
            if (new URL(socket.url()).pathname !== '/lobby') return;
            for (const direction of ['framesent', 'framereceived']) socket.on(direction, ({ payload }) => {
                try {
                    const { t, name, kind, text } = JSON.parse(payload.toString());
                    if (!['part', 'closed', 'notice', 'rate-limit'].includes(t) && !(t === 'cmd' && name === 'part')) return;
                    longRoomTrace.push({ direction, t, name, kind, text });
                    if (longRoomTrace.length > 16) longRoomTrace.shift();
                } catch { /* Preserve structured fixture diagnostics only. */ }
            });
            socket.on('close', () => longRoomTrace.push({ t: 'socket closed' }));
        });
        const protectedBoard = await context.request.get(origin + '/play/games/chess-core.js');
        assert.ok((mixed?.previousWorker ? [401, 404] : [401]).includes(protectedBoard.status()), 'anonymous match asset stays protected');
        const destination = `${origin}/beta/?via=${source}`;
        if (gameUrl) await page.goto(gameUrl);
        else if (entrance) {
            await page.goto(entrance.url);
            const entry = page.getByRole('link', { name: entrance.linkName || 'Play online with friends' });
            await expect(entry).toHaveAttribute('href', destination);
            await Promise.all([
                page.waitForRequest(request => request.isNavigationRequest() && request.url() === destination),
                entry.click()
            ]);
        } else await page.goto(destination);
        await page.getByLabel('Invitation code').fill(invitation);
        await page.getByRole('button', { name: 'Enter the community' }).click();
        await enterFromShell(page, name, !!gameUrl);
        const label = source === 'rad-dad' ? 'via Rad Dad' : 'via Stalemate';
        await expect(page.locator('[data-entry-label]').first()).toHaveText(label);
        return page;
    }
    async function sendGameInvite(host, nick, capture) {
        await host.getByRole('button', { name: 'Invite players' }).click();
        const dialog = host.locator('[data-invite-dialog]');
        await expect(dialog.locator('form')).toBeHidden();
        if (capture) await capture();
        await dialog.getByRole('button', { name: `Invite ${nick}`, exact: true }).click();
    }
    async function inviteToGame(host, guest, nick) {
        await sendGameInvite(host, nick);
        const offer = guest.locator('[data-game-offer]');
        await offer.getByRole('button', { name: 'Join Game Night', exact: true }).click();
        await expect(offer).toBeHidden();
    }
    async function verifyMixedVersions({ previousClient, previousWorker, previousArcade }) {
        const host = await guest('stalemate', previousWorker ? 'OldWorkerHost' : 'CurrentHost', { width: 1280, height: 900 });
        const nick = previousWorker ? 'OldWorkerGuest' : 'PreviousClient';
        const player = await guest('rad-dad', nick, { width: 375, height: 667 }, true, null, previousClient);
        await host.getByRole('button', { name: 'Multiplayer', exact: true }).click();
        await inviteToGame(host, player, nick);
        if (previousArcade) {
            for (const page of [host, player]) {
                await page.getByRole('combobox', { name: 'Switch game' }).selectOption('chess');
            }
            await host.getByRole('button', { name: 'Open Chess match' }).click();
            await player.getByRole('button', { name: 'Join as Black' }).tap();
            for (const square of ['e2', 'e4']) await host.locator(`[data-square="${square}"]`).click();
            await expect(player.getByRole('button', { name: 'e4, White pawn' })).toBeVisible();
        } else {
            await expect(player.locator('[data-arcade-game]')).toHaveCount(previousClient ? 0 : 1);
            await expect(player.getByRole('combobox', { name: 'Switch game' })).toBeHidden();
            await expect(player.locator('[data-call-toggle]')).toBeHidden();
            if (previousWorker) {
                await expect(host.getByRole('combobox', { name: 'Switch game' })).toBeHidden();
                await expect(host.locator('[data-call-toggle]')).toBeHidden();
            } else {
                if (media) await expect(host.locator('[data-call-toggle]')).toBeVisible();
                await host.getByRole('combobox', { name: 'Switch game' }).selectOption('chess');
                await host.getByRole('button', { name: 'Open Chess match' }).click();
                await expect(host.locator('[data-chess-status]')).toContainText('Waiting');
            }
        }
        const gameView = !previousClient || previousArcade ? await showRoomChat(player) : false;
        for (const [sender, recipient, message] of [[player, host, 'Hello from Rad Dad'], [host, player, 'Hello from Stalemate']]) {
            await sender.locator('[data-text]').fill(message);
            await sender.locator('[data-send]').click();
            await expect(recipient.getByRole('log', { name: 'Conversation' })).toContainText(message);
        }
        if (gameView) await backToGame(player);
        console.log(`Passed ${engine} ${previousWorker ? 'current client with previous Worker' : 'previous and current clients together'}, invitation and two-way room chat.`);
    }
    async function captureArcadeInvite(page, viewport, step, mask = []) {
        const output = process.env.ARCADE_INVITE_EVIDENCE || evidence;
        if (!output) return;
        await mkdir(output, { recursive: true });
        const visible = await page.locator('body').innerText();
        assert.ok(!visible.includes(invitation));
        assert.doesNotMatch(visible, /(?:instance=[a-f0-9]+|\b[a-f0-9]{32,}\b)/i);
        const textNodes = await page.evaluateHandle(() => {
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), changes = [];
            while (walker.nextNode()) {
                const node = walker.currentNode, original = node.textContent;
                const cleaned = original.replace(/#?game-[a-f0-9]{6}x[a-f0-9]{6}/gi, 'Game Night');
                if (cleaned !== original) { changes.push([node, original]); node.textContent = cleaned; }
            }
            return changes;
        });
        try {
            await page.screenshot({ path: join(output, `${engine}-${viewport.width}x${viewport.height}-${step}.png`),
                animations: 'disabled', mask });
        } finally {
            await textNodes.evaluate(changes => { for (const [node, original] of changes) node.textContent = original; });
            await textNodes.dispose();
        }
    }
    async function expectUncoveredControl(control) {
        await expect(control).toBeInViewport({ ratio: 1 });
        assert.ok(await control.evaluate(button => {
            const rect = button.getBoundingClientRect();
            const navigation = document.querySelector('.phonetabs')?.getBoundingClientRect();
            const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
            return button.contains(hit) && (!navigation?.height || rect.bottom <= navigation.top);
        }), 'the full control stays above the mobile sections and receives the pointer');
    }
    async function showRoomChat(page) {
        const { width, height } = page.viewportSize();
        if (width > 900 && (width > 980 || height > 450)) return false;
        await expect(page.locator('[data-game-night]')).toBeVisible();
        await expect(page.locator('[data-send]')).toBeHidden();
        const show = page.getByRole('button', { name: 'Show room chat', exact: true });
        await expect(show).toHaveAttribute('aria-expanded', 'false');
        await show.click();
        await expect(page.getByRole('button', { name: 'Back to game', exact: true })).toHaveAttribute('aria-expanded', 'true');
        await expect(page.locator('[data-game-night]')).toBeHidden();
        return true;
    }
    async function backToGame(page) {
        const back = page.getByRole('button', { name: 'Back to game', exact: true });
        await back.click();
        await expect(page.getByRole('button', { name: 'Show room chat', exact: true })).toHaveAttribute('aria-expanded', 'false');
        await expect(page.locator('[data-game-night]')).toBeVisible();
        await expect(page.locator('[data-send]')).toBeHidden();
    }
    async function expectGameChatControl(page, check) {
        const gameView = await showRoomChat(page);
        await check(page.locator('[data-send]'));
        if (gameView) await backToGame(page);
    }
    async function reopenGameNight(host, viewport, phone, savedRoomRef) {
        const original = host.viewportSize();
        const before = savedRoomRef ?? await host.evaluate(() => window.__lobby.chans.get(window.__lobby.active)?.keepRef);
        assert.ok(/^[a-f0-9]{32}$/.test(before || ''), 'the host has a live room');
        try {
            await host.setViewportSize(viewport);
            // A lost connection preserves the table. An explicit Leave intentionally retires its seat.
            await host.goto(origin + '/r/45662413410ed051/lobby/?via=rad-dad');
            await host.getByLabel('Your nick').fill('LinkHost');
            await host.locator('[data-enter]').click();
            await expect(host.locator('[data-connection]')).toHaveText('Connected');
            await expect(host.locator('[data-game-night]')).toBeHidden();
            if (phone) await host.locator('.phonetabs [data-show="rooms"]').click();
            await host.locator('[data-start="game"]').click();
            await expect(host.locator('[data-game-night]')).toBeVisible();
            assert.ok(await host.evaluate(ref => window.__lobby.chans.get(window.__lobby.active)?.keepRef === ref, before),
                'opening Game Night returns the host to the same room instance');
            await host.getByRole('combobox', { name: 'Switch game' }).selectOption('chess');
            await expect(host.locator('[data-chess-status]')).toContainText('Waiting for an opponent');
            await captureArcadeInvite(host, viewport, 'reopened-00-host-waiting');
        } finally { await host.setViewportSize(original); }
    }
    async function verifyArcadeInvites(host) {
        for (const phone of [true, false]) {
            const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
            const nick = phone ? 'InviteGuestPhone' : 'InviteGuestDesktop';
            const friend = await guest(phone ? 'stalemate' : 'rad-dad', nick, viewport, phone);
            const game = phone ? 'chess' : 'turdspades';
            const label = phone ? 'Royal Flush Chess' : 'TurdSpades';
            try {
                await host.getByRole('combobox', { name: 'Switch game' }).selectOption(game);
                await host.getByRole('button', { name: phone ? 'Open Chess match' : 'Open 4-player Spades' }).click();
                await expect(host.locator(phone ? '[data-chess-status]' : '[data-spades-status]')).toContainText(phone ? 'Waiting for an opponent' : '1/4 seated');
                const hostViewport = host.viewportSize();
                await host.setViewportSize(viewport);
                try { await sendGameInvite(host, nick, () => captureArcadeInvite(host, viewport, '00-host-invite')); }
                finally { await host.setViewportSize(hostViewport); }
                const offer = friend.locator('[data-game-offer]');
                await expect(offer).toContainText(`LinkHost invited you to play ${label}.`);
                await expect(friend.locator('[data-game-night]')).toBeHidden();
                await captureArcadeInvite(friend, viewport, '01-accept');
                const accept = offer.getByRole('button', { name: 'Play ' + label, exact: true });
                if (phone) await accept.tap(); else await accept.click();
                await expect(offer).toBeHidden();
                if (phone) {
                    await expect(friend.locator('[data-chess-status]')).toHaveText('You’re Black · White to move');
                    await moveByKeyboard(host, 'e2', 'ArrowUp', 2);
                    await expect(friend.getByRole('button', { name: 'e4, White pawn' })).toBeAttached();
                    await expect(friend.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
                    await fit(friend, 'direct invitation');
                } else {
                    await expect(friend.locator('[data-spades-status]')).toHaveText(/2\/4 seated · You’re West/);
                    await expect(host.locator('[data-spades-status]')).toContainText('2/4 seated');
                    await expect(friend.getByRole('button', { name: 'Join West' })).toBeHidden();
                }
                await captureArcadeInvite(friend, viewport, '02-seated');
                console.log(`Passed ${engine} ${viewport.width}x${viewport.height} ${label} invitation, one guest tap to the same table.`);
                await (await revealRoomLeave(friend)).click();
                await expect(friend.locator('[data-game-night]')).toBeHidden();
                if (phone) {
                    await host.getByRole('button', { name: 'Open Chess match' }).click();
                    await expect(host.locator('[data-chess-status]')).toContainText('Waiting for an opponent');
                    await sendGameInvite(host, nick);
                    await expect(accept).toBeVisible();
                    await host.getByRole('button', { name: 'Close waiting match' }).click();
                    await host.getByRole('button', { name: 'Open Chess match' }).click();
                    await expect(host.locator('[data-chess-status]')).toContainText('Waiting for an opponent');
                    await accept.tap();
                    await expect(friend.getByText('This game invitation no longer has an open seat. Ask the host for a fresh invitation.')).toBeVisible();
                    await expect(host.locator('[data-chess-status]')).toContainText('Waiting for an opponent');
                    await (await revealRoomLeave(friend)).click();
                    await expect(friend.locator('[data-game-night]')).toBeHidden();
                    await host.getByRole('button', { name: 'Close waiting match' }).click();
                } else {
                    await expect(host.locator('[data-spades-status]')).toContainText('1/4 seated');
                    await host.getByRole('button', { name: 'Close table', exact: true }).click();
                }
            } finally {
                await friend.context().close();
            }
        }
    }
    async function shareGameNightLink(host, viewport, step, capturePicker, useClipboard = false) {
        const original = host.viewportSize();
        await host.bringToFront();
        await host.evaluate(copy => {
            window.testGameInvitation = '';
            if (copy) {
                Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
                Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: async url => {
                    if (window.delayGameCopy) {
                        window.delayGameCopy = false;
                        await new Promise(resolve => { window.releaseGameCopy = resolve; });
                        return;
                    }
                    if (!window.allowTestGameInvitationCopy) throw new DOMException('Clipboard unavailable', 'NotAllowedError');
                    window.testGameInvitation = url;
                } });
                return;
            }
            Object.defineProperty(navigator, 'share', { configurable: true, value: async ({ url }) => { window.testGameInvitation = url; } });
        }, useClipboard);
        try {
            await host.setViewportSize(viewport);
            await host.getByRole('button', { name: 'Invite players' }).click();
            const newGuest = host.getByRole('button', { name: /^Invite a friend to / });
            await expect(newGuest).toBeFocused();
            if (capturePicker) await capturePicker(newGuest);
            await newGuest.click();
            const deliver = host.getByRole('button', { name: useClipboard ? 'Copy invite' : 'Share invite' });
            await expect(deliver).toBeFocused();
            await expect(host.locator('[data-game-invite-link-status]')).toContainText('This link is for one guest. Send it now while your table has a seat available.');
            await captureArcadeInvite(host, viewport, step);
            if (useClipboard) {
                await host.evaluate(() => { window.delayGameCopy = true; });
                await deliver.click();
                await host.waitForFunction(() => typeof window.releaseGameCopy === 'function');
            }
            await deliver.click();
            if (useClipboard) {
                const status = host.locator('[data-game-invite-link-status]');
                await expect(status).toHaveText('Couldn’t copy the invitation. You can still use Email invite.');
                await host.evaluate(() => {
                    window.releaseGameCopy();
                    delete window.releaseGameCopy;
                    delete window.delayGameCopy;
                });
                await expect(status).toHaveText('Couldn’t copy the invitation. You can still use Email invite.');
                await expect(host.getByRole('button', { name: 'Email invite' })).toBeVisible();
                await host.evaluate(() => { window.allowTestGameInvitationCopy = true; });
                await deliver.click();
                await expect(status).toContainText('Invitation copied.');
                await host.getByRole('button', { name: 'Cancel' }).click();
            }
            const link = new URL(await host.evaluate(() => window.testGameInvitation));
            assert.ok(link.origin === origin && link.pathname === '/beta/game-night/guest' && /^#invite=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(link.hash), 'the delivery action receives one private game invitation');
            return link;
        } finally {
            await host.evaluate(copy => {
                delete window.testGameInvitation;
                delete navigator.share;
                if (copy) {
                    delete navigator.clipboard.writeText;
                    delete window.allowTestGameInvitationCopy;
                }
            }, useClipboard);
            await host.setViewportSize(original);
        }
    }
    async function openGameNightLink(page, link) {
        // Keep the invitation out of browser automation navigation logs.
        await page.addInitScript(({ path, hash }) => {
            if (location.pathname === path) history.replaceState(null, '', path + hash);
        }, { path: link.pathname, hash: link.hash });
        await page.goto(origin + link.pathname);
    }
    async function tapGameNightLink(page, link, phone) {
        const entry = origin + '/_fixture/invite-tap';
        await page.route(entry, route => route.fulfill({ contentType: 'text/html',
            body: '<meta name="viewport" content="width=device-width"><a href="#">Open invitation</a>' }));
        await page.goto(entry);
        await page.evaluate(url => { document.querySelector('a').href = url; }, link.href);
        const area = await page.getByRole('link', { name: 'Open invitation' }).boundingBox();
        assert.ok(area);
        const x = area.x + area.width / 2, y = area.y + area.height / 2;
        if (phone) await page.touchscreen.tap(x, y);
        else await page.mouse.click(x, y);
    }
    async function verifyHostAwayInvitation(scenario) {
        assert.ok(['retry', 'classic', 'flex', 'closed'].includes(scenario));
        const viewport = { width: 390, height: 844 };
        const host = await guest('rad-dad', 'LinkHost', viewport, true, origin + '/beta/?game-night=1&via=rad-dad');
        await host.getByRole('button', { name: 'Start Game Night', exact: true }).tap();
        await host.getByRole('combobox', { name: 'Switch game' }).selectOption('chess');
        await host.getByRole('button', { name: scenario === 'flex' ? 'Open Chess with computer cover' : 'Open Chess match', exact: true }).tap();
        const link = await shareGameNightLink(host, viewport, 'host-away-invite');
        const ref = await host.evaluate(() => window.__lobby.chans.get(window.__lobby.active)?.keepRef);
        assert.match(ref, /^[a-f0-9]{32}$/);
        const context = await phoneBrowser.newContext({ viewport, hasTouch: true, ignoreHTTPSErrors: true });
        const friend = await context.newPage();
        const join = friend.getByRole('button', { name: 'Join game', exact: true });
        const terminal = 'This invite is no longer available. Ask your host for a new one.';
        try {
            await tapGameNightLink(friend, link, true);
            await expect(join).toBeEnabled();
            if (scenario === 'retry') {
                await host.goto('about:blank');
                const freshContext = await phoneBrowser.newContext({ viewport, hasTouch: true, ignoreHTTPSErrors: true });
                const fresh = await freshContext.newPage();
                const [details] = await Promise.all([
                    fresh.waitForResponse(response => new URL(response.url()).pathname.endsWith('/invitation/details')),
                    tapGameNightLink(fresh, link, true)
                ]);
                // The host's transport has closed. The held link should still
                // open after the host returns, using this same history entry.
                assert.equal(details.status(), 503, 'a valid current link remains retryable while the host is away');
                const status = 'Your host is away right now. Try again when they’re back.';
                await expect(fresh.getByRole('status')).toHaveText(status);
                await expect(fresh.getByRole('button', { name: 'Join game', exact: true })).toBeHidden();
                await expect(fresh.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
                await fresh.reload();
                await expect(fresh.getByRole('status')).toHaveText(status);
                await join.tap();
                await expect(friend.getByRole('status')).toHaveText(status);
                await expect(join).toBeEnabled();
                assert.equal((await context.cookies()).length, 0, 'no guest cookie is issued while the host is away');
                assert.equal((await freshContext.cookies()).length, 0, 'checking a retained link grants no guest cookie');
                await reopenGameNight(host, viewport, true, ref);
                await fresh.getByRole('button', { name: 'Try again', exact: true }).tap();
                await expect(fresh.getByRole('button', { name: 'Join game', exact: true })).toBeEnabled();
                await join.tap();
                await expect(friend.locator('[data-chess-status]')).toHaveText('You’re Black · White to move');
                await fresh.getByRole('button', { name: 'Join game', exact: true }).tap();
                await expect(fresh.getByRole('status')).toHaveText(terminal);
                await expect(fresh.getByRole('button', { name: 'Try again', exact: true })).toBeHidden();
                assert.equal((await freshContext.cookies()).length, 0, 'a consumed link grants no guest cookie');
                await freshContext.close();
            } else if (scenario === 'closed') {
                await host.getByRole('button', { name: 'Close waiting match', exact: true }).tap();
                await expect(host.getByRole('button', { name: 'Open Chess match', exact: true })).toBeVisible();
                await host.goto('about:blank');
                await friend.reload();
                await expect(friend.getByRole('status')).toHaveText(terminal);
                await expect(friend.getByRole('button', { name: 'Try again', exact: true })).toBeHidden();
                await expect(join).toBeHidden();
                assert.equal((await context.cookies()).length, 0, 'a closed table grants no guest cookie');
            } else {
                await join.tap();
                const chessStatus = friend.locator('[data-chess-status]');
                await expect(chessStatus).toHaveText('You’re Black · White to move');
                for (const square of ['e2', 'e4']) await host.locator(`[data-square="${square}"]`).tap();
                await expect(friend.getByRole('button', { name: 'e4, White pawn' })).toBeVisible();
                await host.goto('about:blank');
                await friend.reload();
                await expect(chessStatus, 'the returning guest keeps Black without the host').toContainText('You’re Black · Your turn');
                await expect(friend.getByRole('button', { name: 'e4, White pawn' })).toBeVisible();
            }
            console.log(`Passed ${engine} touch host and guest Game Night host-away ${scenario}.`);
        } finally {
            await context.close();
            await host.context().close();
        }
    }
    async function verifyFirstVisit(host) {
        for (const phone of [true, false]) {
            const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
            await host.getByRole('combobox', { name: 'Switch game' }).selectOption('chess');
            await host.getByRole('button', { name: 'Open Chess match' }).click();
            await expect(host.locator('[data-chess-status]')).toContainText('Waiting for an opponent');
            const link = await shareGameNightLink(host, viewport, 'first-visit-00-host-share');
            const inviteFromTable = host.locator('.arcade-chess').getByRole('button', { name: 'Invite a friend', exact: true });
            if (phone) {
                await expect(inviteFromTable).toBeVisible();
                await signalNetwork(host, false);
                await expect(host.locator('[data-chess-status]')).toContainText('Reconnecting');
                await expect(inviteFromTable).toBeHidden();
                await signalNetwork(host, true);
                await expect(inviteFromTable).toBeVisible();
            }
            await inviteFromTable.click();
            const picker = host.getByRole('dialog', { name: 'Invite a guest' });
            await expect(picker.getByRole('button', { name: 'Invite a friend to Royal Flush Chess' })).toBeFocused();
            await picker.press('Escape');
            await expect(inviteFromTable).toBeFocused();
            const context = await browser.newContext({ viewport, hasTouch: phone, reducedMotion: 'reduce', ignoreHTTPSErrors: true });
            try {
                const guest = await context.newPage();
                guest.setDefaultTimeout(10000);
                guest.on('pageerror', error => errors.push(`First visit: ${error.message}`));
                await guest.addInitScript(() => {
                    window.gameNightWakeLocks = { acquired: 0, released: 0 };
                    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: {
                        async request(type) {
                            if (type !== 'screen') throw Error('Unexpected wake lock type');
                            window.gameNightWakeLocks.acquired++;
                            const lock = new EventTarget();
                            lock.release = async () => {
                                window.gameNightWakeLocks.released++;
                                lock.dispatchEvent(new Event('release'));
                            };
                            return lock;
                        }
                    } });
                    const NativeAudio = window.AudioContext || window.webkitAudioContext;
                    if (!NativeAudio) return;
                    window.gameAudioContexts = 0;
                    window.gameAudioCues = 0;
                    window.AudioContext = class extends NativeAudio {
                        constructor() {
                            super();
                            window.gameAudioContexts++;
                            const bufferSource = this.createBufferSource.bind(this);
                            this.createBufferSource = (...args) => {
                                const source = bufferSource(...args);
                                const start = source.start.bind(source);
                                source.start = (...values) => { window.gameAudioCues++; return start(...values); };
                                return source;
                            };
                        }
                    };
                });
                assert.equal((await context.cookies()).length, 0, 'guest starts with an empty browser profile');
                const unconfirmed = await context.request.post(origin + '/beta/game-night/invitation/accept', {
                    headers: { Origin: origin }, data: { code: new URLSearchParams(link.hash.slice(1)).get('invite'), age13: false }
                });
                assert.equal(unconfirmed.status(), 400, 'the guest must confirm the age and house rules');
                assert.equal((await context.cookies()).length, 0, 'an unconfirmed invitation grants no access');
                await openGameNightLink(guest, link);
                await expect(guest.getByRole('heading', { name: 'Royal Flush Chess' })).toBeVisible();
                assert.deepEqual(await guest.evaluate(() => window.gameNightWakeLocks), { acquired: 0, released: 0 });
                await expect(guest.getByText('LinkHost invited you to play.')).toBeVisible();
                const expires = guest.locator('[data-guest-expiry] time');
                await expect(expires).toBeVisible();
                assert.ok(Date.parse(await expires.getAttribute('datetime')) > Date.now());
                await expect(guest.getByRole('textbox')).toHaveCount(0);
                await expect(guest.getByRole('button')).toHaveCount(1);
                assert.equal(new URL(guest.url()).hash, '');
                assert.equal(await guest.evaluate(() => window.gameAudioContexts), 0, 'opening the invite does not unlock sound');
                const joiningAudio = [];
                await guest.exposeFunction('recordJoinAudio', sample => { joiningAudio.push(sample); });
                await guest.evaluate(() => document.querySelector('[data-guest-join]').addEventListener('click', () =>
                    window.recordJoinAudio({ contexts: window.gameAudioContexts, cues: window.gameAudioCues })));
                await captureArcadeInvite(guest, viewport, 'first-visit-01-guest-accept');
                await reopenGameNight(host, viewport, phone);
                const join = guest.getByRole('button', { name: 'Join game', exact: true });
                await expect(join).toBeInViewport({ ratio: 1 });
                await expect(join).toHaveAccessibleDescription(/13\+ and agree to the house rules/);
                assert.ok((await join.boundingBox()).height >= 44, 'the first action is a full touch target');
                let legacyViewSent = false, releaseHello, matchRoom, interruptedJoin = false;
                const holdHello = new Promise(resolve => { releaseHello = resolve; });
                if (phone) {
                    let connections = 0;
                    await guest.routeWebSocket(url => url.pathname === '/lobby', socket => {
                        if (++connections > 1) socket.connectToServer();
                    });
                    await guest.routeWebSocket(url => url.pathname === '/beta/arcade-match', socket => {
                        const server = socket.connectToServer();
                        socket.onMessage(async payload => {
                            const frame = typeof payload === 'string' ? JSON.parse(payload) : {};
                            if (frame.t === 'hello' && !legacyViewSent) {
                                socket.send(JSON.stringify({ t: 'match-state', version: 1, room: matchRoom, state: null, canOpen: false }));
                                legacyViewSent = true;
                                await holdHello;
                            }
                            if (frame.action === 'join' && !interruptedJoin) {
                                interruptedJoin = true;
                                await Promise.all([socket.close({ code: 1011 }), server.close({ code: 1011 })]);
                                return;
                            }
                            server.send(payload);
                        });
                    });
                }
                let ticketRequested = false, releaseTicket;
                const holdTicket = new Promise(resolve => { releaseTicket = resolve; });
                await guest.route(url => url.pathname === '/beta/arcade-ticket' && url.searchParams.get('game-guest') === '1', async route => {
                    ticketRequested = true;
                    matchRoom = route.request().postDataJSON().room;
                    await holdTicket;
                    await route.continue();
                }, { times: 1 });
                // The loader retries one transient failure. Exhaust both requests to test manual recovery.
                const blockedModules = [];
                await guest.route(url => url.pathname.endsWith('/lobby/arcade-chess.mjs'), route => {
                    blockedModules.push(new URL(route.request().url()).searchParams.get('retry'));
                    return route.abort();
                }, { times: 2 });
                // Exercise the normal artwork on the phone and the licensed SVG
                // fallback on desktop with the sprite sheet deliberately unavailable.
                let sheetBlocked = false;
                if (!phone) await guest.route('**/assets/chess/royal-flush-pieces.webp', route => {
                    sheetBlocked = true;
                    return route.abort();
                });
                try {
                    if (phone) {
                        await join.tap();
                        const joining = guest.locator('[data-game-guest-connecting]');
                        await expect(joining.getByRole('status')).toHaveText('Still connecting to your game…', { timeout: 9000 });
                        const retry = joining.getByRole('button', { name: 'Try again', exact: true });
                        await expectUncoveredControl(retry);
                        await retry.tap();
                        await expect(retry).toBeHidden();
                    } else {
                        await expect(join).toBeFocused();
                        await guest.keyboard.press('Enter');
                    }
                    const retryGame = guest.getByRole('button', { name: 'Try again', exact: true });
                    await expect(guest.locator('[data-game-guest-status]')).toHaveText('Royal Flush Chess could not load. Try again.');
                    assert.deepEqual(blockedModules, [null, '1']);
                    await expect(retryGame).toBeFocused();
                    await expectUncoveredControl(retryGame);
                    await captureArcadeInvite(guest, viewport, 'first-visit-01-game-load-retry');
                    if (phone) await retryGame.tap();
                    else await guest.keyboard.press('Enter');
                    await expect.poll(() => ticketRequested).toBe(true);
                    const joining = guest.locator('[data-game-guest-connecting]');
                    await expect(joining.getByRole('heading', { name: 'Royal Flush Chess', exact: true })).toBeVisible();
                    await expect(joining.getByRole('status')).toHaveText('Connecting…');
                    await expect(guest.locator('[data-app]')).toBeHidden();
                    await expect(guest.locator('.titlebar')).toBeHidden();
                    const shell = await context.request.get(guest.url());
                    assert.ok(shell.ok());
                    const html = await shell.text();
                    assert.match(html, /<main class="gate" data-gate hidden>/);
                    assert.match(html, /<main class="gate" data-game-guest-connecting>/);
                    assert.match(html, /<h1 data-game-guest-title>Royal Flush Chess<\/h1>/);
                    assert.match(html, /data-game-guest-status role="status">Connecting…/);
                    await captureArcadeInvite(guest, viewport, 'first-visit-01-finding-seat');
                } finally {
                    releaseTicket();
                }
                if (phone) {
                    try {
                        await expect.poll(() => legacyViewSent).toBe(true);
                        await expect(guest.locator('[data-game-guest-status]')).toHaveText('Connecting…');
                        await expect(guest.locator('[data-app]')).toBeHidden();
                    } finally { releaseHello(); }
                }
                await expect(guest.locator('[data-chess-status]')).toHaveText('You’re Black · White to move');
                if (phone) assert.equal(interruptedJoin, true, 'the phone automatically retries its first Join on a new socket');
                await expect(guest.locator('[data-game-guest-connecting]')).toBeHidden();
                await expect(guest.locator('details.arcade-chess > summary')).toBeFocused();
                assert.deepEqual(joiningAudio, [{ contexts: 1, cues: 0 }], 'Join unlocks without playing a cue');
                const pieces = guest.locator('.arcade-chess [data-square] img');
                await expect(pieces).toHaveCount(32);
                const figures = guest.locator('.arcade-chess [data-square] .chess-piece-figure');
                await expect(figures).toHaveCount(32);
                await expect(guest.locator('.arcade-chess [data-square] .chess-piece-figure:visible')).toHaveCount(32);
                if (phone) {
                    await expect(figures.first()).toHaveCSS('background-image', /royal-flush-pieces\.webp/);
                    await expect.poll(() => figures.evaluateAll(nodes => nodes.every(node => {
                        const style = getComputedStyle(node);
                        return style.backgroundImage.includes('royal-flush-pieces.webp') &&
                            style.backgroundSize === '600% 200%' && style.visibility === 'visible';
                    }))).toBe(true);
                    await expect(pieces.first()).toBeHidden();
                } else {
                    await expect.poll(() => sheetBlocked).toBe(true);
                    await expect(pieces.first()).toBeVisible();
                    await expect(guest.locator('.arcade-chess [data-square] img:visible')).toHaveCount(32);
                    await expect.poll(() => pieces.evaluateAll(images => images.every(
                        image => image.complete && image.naturalWidth > 0 && image.naturalHeight > 0))).toBe(true);
                }
                await expect(guest.getByLabel('Your nick')).toBeHidden();
                await expect(guest.getByRole('combobox', { name: 'Switch game' })).toBeHidden();
                await expect(guest.locator('[data-call-toggle]')).toBeHidden();
                await expect(guest.getByRole('tab', { name: '#stalemate' })).toHaveCount(0);
                await expect(guest.getByRole('tab', { name: '#lobby' })).toHaveCount(0);
                assert.equal((await context.request.get(origin + '/beta/state')).status(), 401, 'room guest lacks community access');
                assert.equal((await context.request.post(origin + '/beta/arcade-turdanoid-ticket?game-guest=1', {
                    headers: { Origin: origin }, data: {}
                })).status(), 403, 'room guest lacks permission for a different game');
                await moveByKeyboard(host, 'e2', 'ArrowUp', 2);
                await expect(guest.getByRole('button', { name: 'e4, White pawn' })).toBeAttached();
                await expect(guest.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
                await expect.poll(() => guest.evaluate(() => window.gameNightWakeLocks)).toEqual({ acquired: 1, released: 0 });
                if (phone) {
                    const ticketPath = '/beta/arcade-ticket';
                    let reconnects = 0;
                    const countReconnects = request => {
                        if (new URL(request.url()).pathname === ticketPath) reconnects++;
                    };
                    guest.on('request', countReconnects);
                    await guest.evaluate(() => {
                        window.simulateMatchWake = dropPing => {
                            const now = Date.now;
                            const send = WebSocket.prototype.send;
                            try {
                                Object.defineProperty(document, 'hidden', { configurable: true, value: true });
                                document.dispatchEvent(new Event('visibilitychange'));
                                Date.now = () => now() + 120_000;
                                Object.defineProperty(document, 'hidden', { configurable: true, value: false });
                                WebSocket.prototype.send = function (raw) {
                                    if (typeof raw === 'string' && JSON.parse(raw).action === 'ping') {
                                        if (dropPing) return;
                                        this.addEventListener('message', function recordPong(event) {
                                            if (JSON.parse(event.data).t !== 'pong') return;
                                            window.matchWakePong = true;
                                            this.removeEventListener('message', recordPong);
                                        });
                                    }
                                    send.call(this, raw);
                                };
                                document.dispatchEvent(new Event('visibilitychange'));
                            } finally {
                                WebSocket.prototype.send = send;
                                Date.now = now;
                                delete document.hidden;
                            }
                        };
                        window.simulateMatchWake(false);
                    });
                    await guest.waitForFunction(() => window.matchWakePong === true);
                    await expect.poll(() => guest.evaluate(() => window.gameNightWakeLocks)).toEqual({ acquired: 2, released: 1 });
                    assert.equal(reconnects, 0, 'a healthy socket handles the foreground probe');
                    const ticket = guest.waitForRequest(request => new URL(request.url()).pathname === ticketPath);
                    await guest.evaluate(() => window.simulateMatchWake(true));
                    await ticket;
                    await expect(guest.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
                    await expect(guest.getByRole('button', { name: 'e4, White pawn' })).toBeAttached();
                    assert.equal(reconnects, 1, 'the missing pong triggers one reconnect');

                    guest.off('request', countReconnects);
                }
                await captureArcadeInvite(guest, viewport, 'first-visit-02-seated');
                const leaveMatch = guest.getByRole('button', { name: 'Leave match', exact: true });
                await expectUncoveredControl(leaveMatch);
                await expectGameChatControl(guest, expectUncoveredControl);
                if (phone) {
                    await guest.setViewportSize({ width: 390, height: 664 });
                    try {
                        await guest.locator('[data-game-night]').evaluate(surface => { surface.scrollTop = 0; });
                        await expectUncoveredControl(guest.getByRole('group', { name: 'Chessboard' }));
                        const actions = guest.locator('.arcade-chess-actions button:visible');
                        for (const action of await actions.all()) {
                            await expectUncoveredControl(action);
                            assert.ok((await action.boundingBox()).height >= 44, 'the short-phone match action is at least 44px tall');
                        }
                        await expectGameChatControl(guest, expectUncoveredControl);
                        await captureArcadeInvite(guest, guest.viewportSize(), 'phone-short-03-controls');
                    } finally { await guest.setViewportSize(viewport); }
                } else await expect(guest.getByLabel('Announce new chat messages')).toBeVisible();
                await guest.reload();
                await expect(guest.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
                if (phone) {
                    const ticketPath = '/beta/arcade-ticket';
                    let requests = 0;
                    const countTicket = request => {
                        if (new URL(request.url()).pathname === ticketPath) requests++;
                    };
                    guest.on('request', countTicket);
                    try {
                        await signalNetwork(guest, false, true);
                        await expect(guest.locator('[data-chess-status]')).toContainText('Reconnecting');
                        const reconnectPill = guest.locator('details.arcade-chess summary .arcade-reconnect');
                        await expect(reconnectPill).toHaveText('Reconnecting…');
                        await expect(reconnectPill).toBeInViewport({ ratio: 1 });
                        assert.equal(requests, 0, 'a restored page does not request a ticket while offline');
                        const recovered = guest.waitForRequest(request => new URL(request.url()).pathname === ticketPath);
                        await signalNetwork(guest, true);
                        await recovered;
                        await expect(guest.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
                        await expect(guest.getByRole('button', { name: 'e4, White pawn' })).toBeVisible();
                        await expect(reconnectPill).toBeHidden();
                        assert.equal(requests, 1, 'coming online restores the seat with one ticket');

                        const restored = guest.waitForRequest(request => new URL(request.url()).pathname === ticketPath);
                        const restoreTickets = await guest.evaluate(() => {
                            const now = Date.now, fetch = window.fetch;
                            let tickets = 0;
                            window.fetch = (...args) => {
                                if (new URL(args[0], location.href).pathname === '/beta/arcade-ticket') tickets++;
                                return fetch(...args);
                            };
                            try {
                                Object.defineProperty(document, 'hidden', { configurable: true, value: true });
                                document.dispatchEvent(new Event('visibilitychange'));
                                Date.now = () => now() + 120_000;
                                Object.defineProperty(document, 'hidden', { configurable: true, value: false });
                                window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
                                document.dispatchEvent(new Event('visibilitychange'));
                                return tickets;
                            } finally {
                                Date.now = now;
                                delete document.hidden;
                                window.fetch = fetch;
                            }
                        });
                        assert.equal(restoreTickets, 1, 'history and foreground events share one in-flight ticket');
                        await restored;
                        await expect(guest.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
                        await expect(guest.getByRole('button', { name: 'e4, White pawn' })).toBeVisible();
                        assert.equal(requests, 2, 'a restored history entry refreshes the match once');
                        await guest.evaluate(() => {
                            window.simulateMatchWake = (dropPing, away = 120_000, restoreAfterWake = false) => {
                                const now = Date.now, hiddenAt = now();
                                const send = WebSocket.prototype.send;
                                let probes = 0;
                                try {
                                    Date.now = () => hiddenAt;
                                    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
                                    document.dispatchEvent(new Event('visibilitychange'));
                                    Date.now = () => hiddenAt + away;
                                    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
                                    WebSocket.prototype.send = function (raw) {
                                        if (typeof raw === 'string' && JSON.parse(raw).action === 'ping') {
                                            probes++;
                                            if (dropPing) return;
                                            this.addEventListener('message', function recordPong(event) {
                                                if (JSON.parse(event.data).t !== 'pong') return;
                                                window.receivedMatchPong = true;
                                                this.removeEventListener('message', recordPong);
                                            });
                                        }
                                        return send.call(this, raw);
                                    };
                                    document.dispatchEvent(new Event('visibilitychange'));
                                    if (restoreAfterWake) window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
                                    return probes;
                                } finally {
                                    WebSocket.prototype.send = send;
                                    Date.now = now;
                                    delete document.hidden;
                                }
                            };
                        });
                        assert.equal(await guest.evaluate(() => window.simulateMatchWake(false, 5000)), 0, 'five seconds hidden needs no probe');
                        assert.equal(await guest.evaluate(() => window.simulateMatchWake(false, 5001)), 1, 'just over five seconds sends one probe');
                        await guest.waitForFunction(() => window.receivedMatchPong);
                        assert.equal(requests, 2, 'a healthy match answers the foreground probe without a new ticket');
                        const refreshed = guest.waitForRequest(request => new URL(request.url()).pathname === ticketPath);
                        await guest.evaluate(() => window.simulateMatchWake(true));
                        await refreshed;
                        await expect(guest.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
                        await expect(guest.getByRole('button', { name: 'e4, White pawn' })).toBeVisible();
                        assert.equal(requests, 3, 'a missing pong triggers one new match connection');

                        let legacyReady = 0;
                        await guest.routeWebSocket(url => url.pathname === '/beta/arcade-match', route => {
                            const server = route.connectToServer();
                            server.onMessage(message => {
                                const frame = JSON.parse(message.toString());
                                if (frame.t !== 'match-ready') return route.send(message);
                                delete frame.ping;
                                legacyReady++;
                                route.send(JSON.stringify(frame));
                            });
                        });
                        const legacyTicket = guest.waitForRequest(request => new URL(request.url()).pathname === ticketPath);
                        await guest.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
                        await legacyTicket;
                        await expect(guest.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
                        assert.equal(legacyReady, 1, 'the replacement socket advertised the legacy handshake');
                        const legacyWakeTicket = guest.waitForRequest(request => new URL(request.url()).pathname === ticketPath);
                        const legacyRestore = await guest.evaluate(() => {
                            const fetch = window.fetch;
                            let tickets = 0;
                            window.fetch = (...args) => {
                                if (new URL(args[0], location.href).pathname === '/beta/arcade-ticket') tickets++;
                                return fetch(...args);
                            };
                            try { return { probes: window.simulateMatchWake(false, 120_000, true), tickets }; }
                            finally { window.fetch = fetch; }
                        });
                        assert.deepEqual(legacyRestore, { probes: 0, tickets: 1 }, 'legacy visibility then history restore uses one ticket');
                        await legacyWakeTicket;
                        await expect(guest.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
                        await expect(guest.getByRole('button', { name: 'e4, White pawn' })).toBeVisible();
                        assert.equal(legacyReady, 2);
                        assert.equal(requests, 5, 'legacy wake restores the same seat with exactly one new ticket');
                    } finally { guest.off('request', countTicket); }
                }
                const gameView = await showRoomChat(guest);
                await guest.locator('[data-text]').fill('First visit from the game invite');
                await guest.locator('[data-send]').click();
                await expect(host.getByRole('log', { name: 'Conversation' })).toContainText('First visit from the game invite');
                if (gameView) {
                    await backToGame(guest);
                    await expect(guest.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
                    await expect(guest.getByRole('button', { name: 'e4, White pawn' })).toBeVisible();
                }
                const reused = await browser.newPage({ viewport, hasTouch: phone, ignoreHTTPSErrors: true });
                await openGameNightLink(reused, link);
                await expect(reused.getByRole('status')).toHaveText('This invite is no longer available. Ask your host for a new one.');
                await expect(reused.getByRole('button', { name: 'Join game' })).toBeHidden();
                await reused.close();
                if (phone) {
                    const tableId = new URL(guest.url()).searchParams.get('table');
                    assert.ok(tableId, 'a fresh admission identifies the table in the lobby address');
                    assert.equal(await guest.evaluate(id => /^[a-f0-9]{64}$/.test(localStorage.getItem('gn:pass:' + id) || ''), tableId), true);
                    const resume = guest.waitForResponse(response => new URL(response.url()).pathname === '/beta/game-night/invitation/resume');
                    await context.clearCookies({ name: /^__Host-hangout-game-guest(?:-|$)/ });
                    await guest.reload();
                    assert.equal((await resume).status(), 200, 'the saved table pass restores the private session');
                    await expect(guest.getByRole('button', { name: 'e4, White pawn' })).toBeVisible();
                    await expect(guest.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
                    const originalLink = await context.newPage();
                    await openGameNightLink(originalLink, link);
                    await expect(originalLink.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
                    await originalLink.close();
                    await guest.reload();
                    await expect(guest.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
                    await host.getByRole('button', { name: 'Leave match', exact: true }).click();
                    await host.getByRole('dialog', { name: 'Leave match?' }).getByRole('button', { name: 'Leave match', exact: true }).click();
                    await expect(host.getByRole('button', { name: 'Open Chess match', exact: true })).toBeVisible();
                    const closedTableResume = guest.waitForResponse(response => new URL(response.url()).pathname === '/beta/game-night/invitation/resume');
                    await context.clearCookies({ name: /^__Host-hangout-game-guest(?:-|$)/ });
                    await guest.reload();
                    assert.equal((await closedTableResume).status(), 200, 'the table pass still works between matches');
                    await expect(guest.locator('[data-game-guest-status]')).toHaveText('Waiting for the host to open the table. This link still works.');
                    await host.getByRole('button', { name: 'Open Chess match', exact: true }).click();
                    await expect(guest.locator('[data-game-guest-connecting]')).toBeHidden();
                    await expect(guest.locator('[data-chess-status]')).toContainText('You’re Black · White to move');
                    await moveByKeyboard(host, 'e2', 'ArrowUp', 2);
                    await expect(guest.getByRole('button', { name: 'e4, White pawn' })).toBeAttached();
                    const secondTab = await context.newPage();
                    await secondTab.goto(guest.url());
                    await expect(secondTab.locator('[data-chess-status]')).toContainText('You’re Black · Your turn');
                    await expect(guest.locator('[data-chess-status]')).toContainText('This match is open in another tab');
                    await guest.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
                    await expect(guest.locator('[data-chess-status]')).toContainText('This match is open in another tab');
                    await secondTab.getByRole('button', { name: 'Resign', exact: true }).click();
                    await secondTab.getByRole('dialog', { name: 'Resign match?' }).getByRole('button', { name: 'Resign', exact: true }).click();
                    await expect(host.getByRole('button', { name: 'Start rematch now', exact: true })).toBeVisible();
                    await host.getByRole('button', { name: 'Request rematch', exact: true }).click();
                    await secondTab.close();
                    await expect(host.locator('[data-chess-status]')).toHaveText('You’re White · Your turn · Waiting for Black, link still works.');
                    await guest.reload();
                    await expect(guest.locator('[data-chess-status]')).toHaveText('You’re Black · White to move');
                    await expect(guest.getByRole('button', { name: 'e2, White pawn' })).toBeVisible();
                    console.log(`Passed ${engine} same-seat Chess reopen, newest-tab takeover and rematch after the phone closes.`);
                }
                if (!phone) {
                    const sound = guest.getByRole('button', { name: 'Game sound', exact: true });
                    await expect(sound).toBeInViewport({ ratio: 1 });
                    await expect(sound).toHaveAttribute('aria-pressed', 'true');
                    await expect(sound).toHaveText('Game sound On');
                    assert.equal(await guest.evaluate(() => window.gameAudioCues), 0, 'joining and receiving a snapshot stay quiet');
                    await tapSquare(guest, 'e7', phone);
                    // Select and move only from the guest's own board.
                    await tapSquare(guest, 'e5', phone);
                    await expect(host.getByRole('button', { name: 'e5, Black pawn' })).toBeAttached();
                    await expect.poll(() => guest.evaluate(() => window.gameAudioCues)).toBeGreaterThan(0);
                    await sound.click();
                    await expect(sound).toHaveAttribute('aria-pressed', 'false');
                    await expect(sound).toHaveText('Game sound Off');
                    const cuesBeforeMute = await guest.evaluate(() => window.gameAudioCues);
                    await tapSquare(host, 'g1', false);
                    await tapSquare(host, 'f3', false);
                    await expect(guest.getByRole('button', { name: 'f3, White knight' })).toBeAttached();
                    assert.equal(await guest.evaluate(() => window.gameAudioCues), cuesBeforeMute, 'muting stops gameplay cues');
                    await sound.click();
                }
                await context.request.post(origin + '/beta/game-night/invitation/leave', { headers: { Origin: origin }, data: { sessionRef: '0'.repeat(64) } });
                assert.equal((await context.request.get(origin + '/beta/state?game-guest=1')).status(), 200, 'an obsolete tab cannot close a different invitation');
                if (!phone) await guest.route('**/beta/game-night/invitation/leave', route => route.fulfill({ status: 503 }), { times: 1 });
                await (await revealRoomLeave(guest)).click();
                await expect(guest.locator('[data-game-night]')).toBeHidden();
                if (!phone) await guest.getByRole('button', { name: 'Retry closing invitation', exact: true }).click();
                await expect.poll(async () => (await context.request.get(origin + '/beta/state?game-guest=1')).status()).toBe(401);
                await expect(guest.locator('[data-session-reason]')).toHaveText('You left Game Night. Ask your host for a fresh invitation.');
                await expect.poll(() => guest.evaluate(() => {
                    const { acquired, released } = window.gameNightWakeLocks;
                    return acquired > 0 && acquired === released;
                })).toBe(true);
                await captureArcadeInvite(guest, viewport, 'first-visit-04-left');
                await guest.reload();
                await expect(guest.locator('[data-game-night]')).toHaveCount(0);
                console.log(`Passed ${engine} ${viewport.width}x${viewport.height} first-visit Chess, host room reopened, one tap to the same game, move, reload, room chat and replay refusal.`);
            } finally { await context.close(); }
        }
    }
    async function verifyGuestJoinRetry(host) {
        const message = 'The invitation could not be confirmed. Try again.';
        for (const phone of [true, false]) {
            const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
            await host.getByRole('combobox', { name: 'Switch game' }).selectOption('chess');
            await host.getByRole('button', { name: 'Open Chess match' }).click();
            await expect(host.locator('[data-chess-status]')).toContainText('Waiting for an opponent');
            const link = await shareGameNightLink(host, viewport, 'guest-retry-00-share', undefined, !phone);
            const context = await browser.newContext({ viewport, hasTouch: phone, reducedMotion: 'reduce', ignoreHTTPSErrors: true });
            try {
                const friend = await context.newPage();
                await openGameNightLink(friend, link);
                await friend.route('**/beta/game-night/invitation/accept', route => route.fulfill({
                    status: 503, json: { error: message }
                }), { times: 1 });
                const join = friend.getByRole('button', { name: 'Join game', exact: true });
                const activate = () => phone ? join.tap() : friend.keyboard.press('Enter');
                if (!phone) await expect(join).toBeFocused();
                await activate();
                await expect(friend.locator('[data-guest-status]')).toHaveText(message);
                await expect(join).toBeEnabled();
                await captureArcadeInvite(friend, viewport, 'guest-retry-01-error');
                if (!phone) await expect(join).toBeFocused();
                // Interrupt the match server four times while the guest remains
                // online. Isolated containers have no default route. A browser
                // reporting offline must pause after the first failed handshake,
                // which is covered separately from this reconnect exercise.
                if (phone && process.env.ARCADE_TEST_LOOPBACK === '1') {
                    await friend.addInitScript(() => {
                        if (!navigator.onLine) Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
                    });
                }
                let interrupted = 0;
                if (phone) await friend.routeWebSocket(url => url.pathname === '/beta/arcade-match', socket => {
                    if (interrupted >= 4) {
                        socket.connectToServer();
                        return;
                    }
                    interrupted++;
                    void socket.close({ code: 1011 });
                });
                await activate();
                if (phone) {
                    const gate = friend.locator('[data-game-guest-connecting]');
                    await expect(gate.getByRole('status')).toHaveText('Reconnecting…');
                    assert.equal(await friend.evaluate(() => navigator.onLine), true, 'the browser is online during server interruptions');
                    await expect(friend.locator('[data-app]')).toBeHidden();
                    await captureArcadeInvite(friend, viewport, 'guest-retry-02-reconnecting');
                }
                await expect(friend.locator('[data-chess-status]')).toHaveText('You’re Black · White to move', { timeout: 15000 });
                if (phone) assert.equal(interrupted, 4, 'the seat reconnects automatically after four interruptions');
                await captureArcadeInvite(friend, viewport, 'guest-retry-02-seated');
                await (await revealRoomLeave(friend)).click();
                await expect(friend.locator('[data-game-night]')).toBeHidden();
                console.log(`Passed ${engine} ${viewport.width}x${viewport.height} Game Night Join retry after a temporary server error.`);
            } finally { await context.close(); }
        }
    }
    async function verifySpadesPartners(host) {
        const desktop = { width: 1440, height: 900 }, phone = { width: 390, height: 844 };
        const original = host.viewportSize();
        const context = await browser.newContext({ viewport: phone, hasTouch: true, reducedMotion: 'reduce', ignoreHTTPSErrors: true });
        const friend = await context.newPage();
        friend.on('pageerror', error => errors.push(`Spades partners: ${error.message}`));
        const matchView = watchCardMatch(friend, 'turdspades');
        const sounds = [];
        const completed = () => Object.values(matchView().match.tricks).reduce((sum, count) => sum + count, 0);
        await friend.exposeFunction('recordSpadesSound', event => { sounds.push(event); });
        await friend.route('**/play/assets/suite-sound.js', async route => {
            const response = await route.fetch();
            const source = (await response.text()).replace('export function createStudioAudio', 'function createStudioAudio');
            await route.fulfill({ response, body: source + `
                export { observeStudioAudio as createStudioAudio };
                function observeStudioAudio(options) {
                    const player = createStudioAudio(options);
                    return { ...player, playEvent(event) {
                        window.recordSpadesSound(event);
                        return player.playEvent(event);
                    }};
                }
            ` });
        });
        const status = page => page.locator('[data-spades-status]');
        const cards = page => page.locator('[data-spades-card]');
        const table = page => page.locator('[data-spades-table]');
        try {
            await host.setViewportSize(desktop);
            await host.getByRole('combobox', { name: 'Switch game' }).selectOption('turdspades');
            await host.getByRole('button', { name: 'Open 2-player Spades' }).click();
            await expect(status(host)).toContainText('1/2 seated');
            const link = await shareGameNightLink(host, desktop, 'spades-00-host-share');
            await openGameNightLink(friend, link);
            await expect(friend.getByRole('heading', { name: 'TurdSpades', exact: true })).toBeVisible();
            await captureArcadeInvite(friend, phone, 'spades-01-guest-accept');
            await friend.getByRole('button', { name: 'Join game', exact: true }).tap();
            await expect(table(friend)).toHaveAttribute('data-mode', 'partners');
            await expect(status(friend)).toHaveText('You and a computer partner vs the host and a computer · place your bid');
            const initialTable = new URL(friend.url()).searchParams.get('table');
            await host.locator('[data-spades-action="leave"]').click();
            await host.getByRole('dialog', { name: 'Leave this table?' }).getByRole('button', { name: 'Leave table', exact: true }).click();
            const reopen = host.getByRole('button', { name: 'Reopen 2-player Spades', exact: true });
            await expect(reopen).toBeVisible();
            await expect(host.getByRole('button', { name: 'Open 4-player Spades', exact: true })).toBeHidden();
            await reopen.click();
            await expect(table(friend)).toHaveAttribute('data-mode', 'partners');
            await expect(status(friend)).toContainText('place your bid');
            assert.equal(new URL(friend.url()).searchParams.get('table'), initialTable);
            await expect(friend.locator('.arcade-card-score')).toBeHidden();
            for (const player of [host, friend]) await expect(cards(player)).toHaveCount(13);
            const suitOf = { Spades: 'S', Hearts: 'H', Diamonds: 'D', Clubs: 'C' };
            const guestHand = (await friend.locator('[data-spades-card]').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label'))))
                .map(label => {
                    const [rank, , suitName] = label.split(' ');
                    return { rank, suit: suitOf[suitName] };
                });
            await expect(friend.locator('#spades-bid')).toHaveValue(String(suggestSpadesBid(guestHand)));
            await friend.getByRole('button', { name: 'Place bid' }).tap();
            await host.getByRole('button', { name: 'Place bid' }).click();
            await expect(table(host)).toHaveAttribute('data-phase', 'play');
            await expect(friend.locator('[data-spades-trick]')).toContainText('North (CPU)');
            await expect(friend.locator('[data-spades-trick]')).toContainText('East (CPU)');
            await expect(status(friend)).toHaveText(/Your play · tap a card/);
            await captureArcadeInvite(host, desktop, 'spades-02-playing');
            await captureArcadeInvite(friend, phone, 'spades-02-playing');

            const players = [host, friend], remaining = [13, 13];
            await expect(friend.locator('[data-spades-trick]')).toContainText(/West \(you\) · Bid (?:Nil|\d+) · 0 tricks/);
            let checkedUnavailableCard = false;
            let tricksAtReload;
            for (let play = 0; play < 26; play++) {
                let turn;
                await expect.poll(async () => {
                    const messages = await Promise.all(players.map(page => status(page).textContent()));
                    turn = messages.flatMap((message, index) => message.startsWith('Round 1 · Your play') ? [index] : []);
                    return turn.length;
                }).toBe(1);
                const index = turn[0], page = players[index], card = page.locator('[data-spades-card]:enabled').first();
                const unavailable = page.locator('[data-spades-card]:disabled');
                if (!checkedUnavailableCard && await unavailable.count()) {
                    // Retain a visual cue without dimming the card's rank and suit.
                    await expect(unavailable.first()).toHaveAttribute('data-cannot-follow', '');
                    await expect(unavailable.first()).toHaveCSS('border-top-style', 'dashed');
                    await expect(unavailable.first()).toHaveCSS('opacity', '1');
                    const contrast = await unavailable.first().evaluate(button => {
                        const luminance = color => color.match(/\d+/g).slice(0, 3).map(Number)
                            .map(n => n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
                            .reduce((sum, n, i) => sum + n * [.2126, .7152, .0722][i], 0);
                        const text = luminance(getComputedStyle(button.querySelector('b')).color);
                        const paper = luminance(getComputedStyle(button).backgroundColor);
                        return (Math.max(text, paper) + .05) / (Math.min(text, paper) + .05);
                    });
                    expect(contrast).toBeGreaterThanOrEqual(4.5);
                    await expect(unavailable.first()).toHaveAccessibleName(/cannot play this turn$/);
                    await expect(card).not.toHaveAttribute('data-cannot-follow');
                    checkedUnavailableCard = true;
                }
                if (play === 0) {
                    await card.tap();
                    await expect(status(friend)).not.toContainText('tap a card');
                } else await card.click();
                await expect(cards(page)).toHaveCount(--remaining[index]);
                if (play === 1) {
                    const scores = friend.locator('.arcade-card-score');
                    await expect(scores).toBeVisible();
                    const totals = await scores.locator('span').allTextContents();
                    assert.equal(totals.length, 2);
                    for (const total of totals) assert.match(total, /\/250 · \d+ bags/);
                }
                if (play === 5) {
                    tricksAtReload = completed();
                    await expect.poll(() => sounds.filter(event => event === 'spades.trick').length).toBe(tricksAtReload);
                    await friend.reload();
                    await expect(cards(friend)).toHaveCount(remaining[1]);
                    // A tap on the hand label resumes audio without closing the table.
                    await friend.locator('[data-spades-hand-label]').tap();
                    await expect(friend.locator('details.arcade-spades')).toHaveAttribute('open', '');
                }
            }
            assert.ok(checkedUnavailableCard, 'the scored round exercises a card that cannot follow suit');
            for (const page of players) await expect(table(page)).toHaveAttribute('data-phase', 'round-end');
            assert.ok(tricksAtReload > 0 && tricksAtReload < 13);
            assert.equal(completed(), 13);
            await expect.poll(() => sounds.filter(event => event === 'spades.trick').length,
                { message: 'each completed trick uses exactly one cue across the reload' }).toBe(completed());
            assert.deepEqual(await host.locator('[data-spades-score]').allTextContents(), await friend.locator('[data-spades-score]').allTextContents());
            await friend.locator('[data-spades-action="resign"]').click();
            await friend.getByRole('dialog', { name: 'Resign for your team?' }).getByRole('button', { name: 'Resign', exact: true }).click();
            await host.getByRole('button', { name: 'Request Spades rematch' }).click();
            await expect(status(friend)).toContainText('1/2 ready for a rematch');
            await friend.getByRole('button', { name: 'Accept Spades rematch' }).click();
            await expect(cards(friend)).toHaveCount(13);
            await (await revealRoomLeave(friend)).click();
            await expect(friend.locator('[data-game-night]')).toBeHidden();
            console.log(`Passed ${engine} 2-player TurdSpades, one tap to the original table, two computer partners, a scored round, reload and two-player rematch.`);
        } finally {
            await context.close();
            await host.setViewportSize(original);
        }
    }
    async function verifyWebJamShare() {
        for (const webShare of [true, false]) {
            const viewport = webShare ? { width: 390, height: 844 } : { width: 1440, height: 900 };
            const host = await guest('stalemate', webShare ? 'ShareHost' : 'EmailHost', viewport, webShare,
                origin + '/beta/?game-night=1&table=chess&deliver=share&via=stalemate');
            let issues = 0;
            try {
                host.on('request', request => {
                    if (new URL(request.url()).pathname === '/beta/game-night/invitation/issue') issues++;
                });
                await host.evaluate(supported => {
                    window.testGameShares = 0;
                    window.testInviteCopies = 0;
                    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
                        writeText: async url => {
                            if (new URL(url).pathname !== '/beta/game-night/guest') {
                                throw new DOMException('Unexpected destination', 'DataError');
                            }
                            window.testInviteCopies++;
                            window.testCopiedInvite = url;
                        }
                    } });
                    Object.defineProperty(navigator, 'share', { configurable: true, value: supported ? async ({ title, url }) => {
                        window.testGameShares++;
                        if (!navigator.userActivation.isActive) throw new DOMException('No activation', 'NotAllowedError');
                        if (title !== 'Join me for Royal Flush Chess' || new URL(url).pathname !== '/beta/game-night/guest')
                            throw new DOMException('Unexpected destination', 'DataError');
                        if (window.testGameShares === 1) throw new DOMException('Canceled', 'AbortError');
                    } : undefined });
                }, webShare);
                await host.getByRole('button', { name: 'Start Game Night', exact: true }).click();
                const open = host.getByRole('button', { name: 'Open Chess match', exact: true });
                await expect(open).toBeVisible();
                assert.equal(issues, 0, 'the host opens a waiting match before preparing its invitation');
                const deadline = Date.UTC(2031, 3, 6, 18, 15);
                const legacyDeadline = Date.UTC(2031, 3, 7, 18, 15);
                await host.route('**/beta/game-night/invitation/issue', async route => {
                    const response = await route.fetch();
                    await route.fulfill({ response, json: {
                        ...(await response.json()), until: legacyDeadline, inviteExpiresAt: deadline
                    } });
                }, { times: 1 });
                await open.click();
                const share = host.getByRole('button', { name: webShare ? 'Share invite' : 'Email invite', exact: true });
                await expect(share).toBeFocused();
                await expect(share).toBeEnabled();
                const localized = await host.evaluate(expires => new Intl.DateTimeFormat(undefined, {
                    dateStyle: 'medium', timeStyle: 'short'
                }).format(expires), deadline);
                const expiry = host.locator('[data-game-invite-expiry]');
                const copy = host.getByRole('button', { name: 'Copy invite', exact: true });
                await expect(expiry).toBeVisible();
                await expect(expiry).toHaveText(`Expires ${localized}.`);
                await expect(expiry.locator('time')).toHaveAttribute('datetime', new Date(deadline).toISOString());
                const liveStatus = host.getByRole('dialog').getByRole('status').filter({ has: expiry });
                await expect(liveStatus).toHaveAttribute('aria-atomic', 'true');
                if (webShare) await copy.tap();
                else await copy.click();
                await expect(liveStatus).toContainText('Invitation copied.');
                await expect(liveStatus).toContainText(`Expires ${localized}.`);
                await expect(expiry).toBeVisible();
                await expect(expiry).toHaveText(`Expires ${localized}.`);
                assert.equal(issues, 1, 'the WebJam handoff prepares exactly one invitation');
                const email = host.getByRole('button', { name: webShare ? 'Invite by email' : 'Email invite', exact: true });
                await host.evaluate(() => {
                    document.addEventListener('click', event => {
                        const link = event.target.closest('[data-email-invite-launch]');
                        if (link?.protocol !== 'mailto:') return;
                        event.preventDefault();
                        window.testEmailDraft = link.href;
                    });
                });
                await email.click();
                const draft = host.getByRole('dialog', { name: 'Invite by email' });
                await draft.getByRole('textbox', { name: 'Recipient email' }).fill('friend+chess@example.test');
                await draft.getByRole('button', { name: 'Open email draft' }).click();
                assert.equal(await host.evaluate(() => {
                    const url = new URL(window.testEmailDraft);
                    return url.protocol === 'mailto:' && decodeURIComponent(url.pathname) === 'friend+chess@example.test'
                        && url.searchParams.get('subject') === 'Join me for Royal Flush Chess'
                        && url.searchParams.get('body').endsWith(window.testCopiedInvite);
                }), true, 'the addressed draft uses the same single-use invitation as Copy');
                await draft.getByRole('button', { name: 'Back' }).click();
                await expect(email).toBeFocused();
                assert.equal(issues, 1, 'emailing a prepared invitation does not generate a second one');
                assert.equal(await host.evaluate(() => window.testGameShares), 0, 'table readiness never invokes Web Share');
                assert.ok(!new URL(host.url()).searchParams.has('deliver'), 'the handoff is removed from the address');

                await host.evaluate(at => {
                    window.realInviteClock = Date.now;
                    Date.now = () => at;
                }, deadline);
                if (webShare) await share.tap();
                else await copy.click();
                const renew = host.locator('[data-game-invite-new]');
                await expect(renew).toBeFocused();
                await expect(share).toBeHidden();
                await expect(copy).toBeHidden();
                await expect(expiry).toBeHidden();
                await expect(host.locator('[data-game-invite-link-status]')).toHaveText('This invitation expired. Create a new one to share.');
                assert.deepEqual(await host.evaluate(() => [window.testGameShares, window.testInviteCopies]), [0, 1]);
                assert.equal(issues, 1, 'no background invitation is issued');
                await host.evaluate(() => { Date.now = window.realInviteClock; });
                await renew.click();
                await expect(share).toBeEnabled();
                await expect(expiry).toBeVisible();
                await expect(expiry.locator('time')).not.toHaveAttribute('datetime', new Date(deadline).toISOString());
                assert.equal(issues, 2, 'the host requested a fresh invitation');
                if (webShare) {
                    await share.click();
                    await expect(share).toBeVisible();
                    await share.click();
                    await expect(share).toBeHidden();
                    assert.equal(await host.evaluate(() => window.testGameShares), 2, 'both share calls came from trusted clicks');
                }
                assert.equal(issues, 2, 'sharing an already prepared invitation issues no extra link');
            } finally { await host.context().close(); }
        }
    }
    async function verifyGuestTableIsolation() {
        const desktop = { width: 1440, height: 900 }, phone = { width: 390, height: 844 };
        const context = await browser.newContext({ viewport: phone, hasTouch: true, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
        const hosts = [];
        try {
            const games = [];
            for (const [brand, name, whiteMove, blackMove] of [
                ['stalemate', 'TableOneHost', ['e2', 'e4'], ['e7', 'e5']],
                ['rad-dad', 'TableTwoHost', ['d2', 'd4'], ['d7', 'd5']]
            ]) {
                const host = await guest(brand, name, desktop, false, origin + '/beta/?game-night=1&via=' + brand);
                hosts.push(host);
                await host.getByRole('button', { name: 'Start Game Night', exact: true }).click();
                await host.getByRole('combobox', { name: 'Switch game' }).selectOption('chess');
                await host.getByRole('button', { name: 'Open Chess match' }).click();
                await expect(host.locator('[data-chess-status]')).toContainText('Waiting for an opponent');
                const link = await shareGameNightLink(host, desktop, 'two-tables-' + brand);
                const player = await context.newPage();
                player.setDefaultTimeout(10000);
                player.on('pageerror', error => errors.push(`${brand} scoped Chess: ${error.message}`));
                await openGameNightLink(player, link);
                await player.getByRole('button', { name: 'Join game', exact: true }).tap();
                await expect(player.locator('[data-chess-status]')).toHaveText('You’re Black · White to move');
                for (const square of whiteMove) await tapSquare(host, square, false);
                await expect(player.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
                for (const square of blackMove) await tapSquare(player, square, true);
                await expect(host.getByRole('button', { name: blackMove[1] + ', Black pawn' })).toBeVisible();
                const table = new URL(player.url()).searchParams.get('table');
                assert.ok(table && await player.evaluate(id => !!localStorage.getItem('gn:pass:' + id), table));
                games.push({ player, table, pawn: blackMove[1] + ', Black pawn' });
            }
            const [first, second] = games;
            assert.notEqual(first.table, second.table, 'two games retain distinct table identities');
            const refresh = async ({ player, pawn }) => {
                await player.reload();
                await expect(player.locator('[data-chess-status]')).toHaveText('You’re Black · White to move');
                await expect(player.getByRole('button', { name: pawn })).toBeVisible();
            };
            await refresh(first);
            await context.clearCookies();
            await refresh(first);
            await refresh(second);
            const leaving = first.player.waitForResponse(response =>
                new URL(response.url()).pathname === '/beta/game-night/invitation/leave' && response.ok());
            await (await revealRoomLeave(first.player)).tap();
            await leaving;
            await expect(first.player.locator('[data-game-night]')).toBeHidden();
            await refresh(second);
            await context.clearCookies();
            await refresh(second);
            console.log(`Passed ${engine} two Game Night seats in one phone profile with independent pass recovery and Leave.`);
        } finally {
            await context.close();
            for (const host of hosts) await host.context().close();
        }
    }
    async function verifyGameNightEntry() {
        const host = await guest('rad-dad', 'LinkHost', { width: 1280, height: 900 }, false, origin + '/beta/?game-night=1&via=rad-dad');
        await host.getByRole('button', { name: 'Start Game Night', exact: true }).click();
        await verifyArcadeInvites(host);
        if (!mixed) {
            await verifyFirstVisit(host);
            await verifyGuestJoinRetry(host);
            await verifySpadesPartners(host);
        }
        await host.getByRole('button', { name: 'Room address' }).click();
        const share = host.getByRole('dialog', { name: 'Game Night room address' });
        const link = new URL(await share.getByLabel('Room address').inputValue());
        assert.equal(link.origin, origin);
        assert.equal(link.pathname, '/beta/');
        assert.equal(link.search, '?game-night=1&via=rad-dad');
        assert.match(link.hash, /^#game=game-[a-f0-9]{6}x[a-f0-9]{6}&instance=[a-f0-9]{32}$/);
        if (evidence) await host.screenshot({ path: join(evidence, `webjam-room-link-${engine}.png`),
            mask: [share.getByLabel('Room address')] });
        await share.getByRole('button', { name: 'Done' }).click();
        const player = await guest('rad-dad', 'LinkGuest', { width: 390, height: 844 }, true, link.href);
        const joinOffer = player.locator('[data-game-offer]').getByRole('button', { name: 'Join Game Night', exact: true });
        async function expectRefusal() {
            await joinOffer.click();
            await expect(player.getByText('Couldn’t join Game Night. Ask the host for a fresh invitation.', { exact: true })).toBeVisible();
            await expect(player.locator('[data-game-night]')).toBeHidden();
        }
        assert.equal(new URL(player.url()).hash, '');
        await expectRefusal();
        await sendGameInvite(host, 'LinkGuest');
        await expect(player.locator('[data-game-offer-status]')).toHaveText('LinkHost invited you to Game Night.');
        const stale = new URL(link);
        stale.hash = stale.hash.slice(0, -1) + (stale.hash.endsWith('0') ? '1' : '0');
        await player.goto(stale.href);
        await enterFromShell(player, 'LinkGuest', true);
        await expectRefusal();
        await player.goto(link.href);
        await enterFromShell(player, 'LinkGuest', true);
        await joinOffer.click();
        await expect(player.locator('[data-game-night]')).toBeVisible();
        await expect(player.getByRole('button', { name: 'Room address' })).toBeHidden();
        await expect(player.locator('[data-entry-return][href]')).toHaveCount(0);
        await expect(host.locator('[data-entry-return][href]')).toHaveCount(0);
        if (media && !relay) {
            // Use native connections so the lobby can navigate away without
            // racing late frames against Playwright's page-wide socket shim.
            await player.evaluate(() => {
                const sockets = window.arcadeRecoverySockets = { match: [], call: [], withheldViews: 0 };
                window.WebSocket = class extends WebSocket {
                    constructor(url, protocols) {
                        super(url, protocols);
                        const path = new URL(this.url).pathname;
                        if (path === '/beta/game-night-media') sockets.call.push(this);
                        if (path !== '/beta/arcade-match') return;
                        sockets.match.push(this);
                        if (sockets.match.length !== 2) return;
                        this.addEventListener('message', event => {
                            // Deliver match-ready and withhold confirmed board updates on the retry.
                            if (typeof event.data !== 'string') return;
                            const frame = JSON.parse(event.data);
                            if (frame.t !== 'snapshot' && frame.t !== 'match-state') return;
                            sockets.withheldViews++;
                            event.stopImmediatePropagation();
                        });
                    }
                };
            });
        }
        const playerGame = player.getByRole('combobox', { name: 'Switch game' });
        await host.getByRole('combobox', { name: 'Switch game' }).selectOption('chess');
        await expect(host.locator('details.arcade-chess > summary')).toBeFocused();
        await expectUncoveredControl(host.getByRole('button', { name: 'Open Chess match' }));
        if (media && !relay) await player.route('**/beta/arcade-ticket', route => route.fulfill({ status: 403 }), { times: 1 });
        await playerGame.selectOption('chess');
        if (media && !relay) {
            await expect(player.locator('[data-chess-status]')).toHaveText('Return to your Game Night room and try again.');
            await expect(player.getByRole('button', { name: 'Reconnect to Chess' })).toBeHidden();
            await playerGame.selectOption('crapeights');
            await playerGame.selectOption('chess');
        }
        await host.getByRole('button', { name: 'Open Chess match' }).click();
        await expect(host.locator('[data-chess-status]')).toContainText('You’re White · Waiting for an opponent');
        await expect(player.locator('[data-chess-status]')).toHaveText('Black is open. Join to play.');
        await player.getByRole('button', { name: 'Join as Black' }).click();
        await expect(host.locator('[data-chess-status]')).toHaveText('You’re White · Your turn');
        await expect(host.locator('[data-clock-side="w"] [data-clock-label]')).toHaveText('White · You');
        await expect(player.locator('[data-clock-side="b"] [data-clock-label]')).toHaveText('Black · You');
        await expect(host.locator('[data-clock-side="w"]')).toHaveAttribute('aria-current', 'true');
        await moveByKeyboard(host, 'e2', 'ArrowUp', 2);
        await expect(player.getByRole('button', { name: 'e4, White pawn' })).toBeAttached();
        await showRoomChat(player);
        await player.locator('[data-text]').fill('Meet me at the chess board');
        await player.locator('[data-send]').tap();
        await expect(host.getByRole('log', { name: 'Conversation' }).getByRole('listitem')
            .filter({ hasText: 'Meet me at the chess board' })).toBeVisible();
        await backToGame(player);
        await expect(player.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
        await expect(player.getByRole('button', { name: 'e4, White pawn' })).toBeVisible();
        if (!media && !relay) {
            const waiting = player.locator('[data-game-waiting]');
            const status = player.locator('[data-chess-status]');
            await expect(waiting).toBeHidden();
            await signalNetwork(player, false);
            await expect(status).toContainText('Reconnecting');
            await expect(waiting).toBeHidden();
            await signalNetwork(player, true);
            await expect(status).toHaveText('You’re Black · Your turn');
            await expect(player.getByRole('button', { name: 'e4, White pawn' })).toBeVisible();
            await expect(waiting).toBeHidden();
        }
        if (!media && !relay) {
            const panel = player.locator('details.arcade-chess');
            const summary = panel.locator('summary');
            await summary.tap();
            await expect(panel).not.toHaveAttribute('open', '');
            await expect(player.locator('[data-game-waiting]')).toBeHidden();
            const returnButton = player.locator('[data-game-seat-return]');
            await expect(returnButton).toBeInViewport({ ratio: 1 });
            await expectUncoveredControl(returnButton);
            await captureArcadeInvite(player, player.viewportSize(), 'chess-collapsed-seat');
            await returnButton.tap();
            await expect(returnButton).toBeHidden();
            await expect(summary).toBeFocused();
            await expect(player.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
            await expect(player.getByRole('button', { name: 'e4, White pawn' })).toBeInViewport();
            await captureArcadeInvite(player, player.viewportSize(), 'chess-returned-seat');
            await summary.tap();
            await expect(returnButton).toBeVisible();
            assert.equal(await player.evaluate(() => JSON.parse(sessionStorage.getItem('hangout-game-return')).game), 'chess');
            await player.addInitScript(() => {
                const focus = HTMLElement.prototype.focus;
                HTMLElement.prototype.focus = function (options) {
                    if (this.matches('details.arcade-chess > summary')) window.returnFocusOptions = options;
                    return focus.call(this, options);
                };
            });
            await player.reload();
            await player.getByLabel('Your nick').fill('LinkGuest');
            await player.locator('[data-enter]').click();
            await expect(player.locator('[data-connection]')).toHaveText('Connected');
            const back = player.getByRole('button', { name: 'Back to my seat', exact: true });
            await expect(player.locator('[data-game-offer-status]')).toHaveText('You disconnected. Return to your game to check your seat.');
            await back.tap();
            await expect(panel).toHaveAttribute('open', '');
            await expect(summary).toBeFocused();
            assert.equal(await player.evaluate(() => window.returnFocusOptions?.preventScroll), true);
            await expect(player.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
            await expect(player.getByRole('button', { name: 'e4, White pawn' })).toBeAttached();
            console.log(`Passed ${engine} collapsed phone Chess return to the same seat and board without scrolling.`);
        }
        if (media && !relay) {
            await verifyTransportRecovery(host, player);
            await player.goto(link.href);
            await enterFromShell(player, 'LinkGuest', true);
            await expectRefusal();
            console.log('Passed Chromium kicked guest cannot reuse the old Game Night link.');
        }
        console.log(`Passed ${engine} protected Game Night launch, invite-only room link, stale instance refusal, shared Chess move and chat.`);
    }
    async function verifyPrivateSiteEntry() {
        for (const phone of [true, false]) {
            const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
            const context = await browser.newContext({ viewport, hasTouch: phone, reducedMotion: 'reduce', ignoreHTTPSErrors: true });
            try {
                await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
                const page = await context.newPage();
                page.on('pageerror', error => errors.push(`Stalemate preview: ${error.message}`));
                await page.goto(origin + '/site/');
                await expect(page.getByRole('heading', { name: 'Stalemate', exact: true })).toBeVisible();
                await expect(page.getByRole('region', { name: 'Hang Out & Arcade' }).getByRole('link', { name: 'Multiplayer', exact: true })).toBeInViewport({ ratio: 1 });
                await expect(page.locator('video[title="Manic lyric video"]')).toBeAttached();
                await captureArcadeInvite(page, viewport, 'site-00-home');
                await page.getByRole('link', { name: 'Arcade', exact: true }).first().click();
                assert.equal(new URL(page.url()).pathname, '/site/play/');
                const arcadeOnline = page.getByRole('link', { name: 'Multiplayer online', exact: true });
                await expect(arcadeOnline).toBeInViewport({ ratio: 1 });
                assert.ok((await arcadeOnline.boundingBox()).height >= 44, 'the Arcade online action is a full touch target');
                await expect(page.getByText('Your records stay on this device.')).toBeVisible();
                await captureArcadeInvite(page, viewport, 'site-01-arcade');
                await page.getByRole('link', { name: /Royal Flush Chess/ }).click();
                assert.equal(new URL(page.url()).pathname, '/site/play/chess.html');
                const shared = page.getByRole('link', { name: 'Play chess online with a friend' });
                await expect(shared).toBeInViewport({ ratio: 1 });
                assert.ok((await shared.boundingBox()).height >= 44, 'the Chess online action is a full touch target');
                await expect(page.getByText('Share this device', { exact: true })).toBeVisible();
                await captureArcadeInvite(page, viewport, 'site-02-chess');
                const [entry] = await Promise.all([
                    page.waitForRequest(request => request.isNavigationRequest() && new URL(request.url()).pathname === '/beta/'),
                    phone ? shared.tap() : shared.click()
                ]);
                assert.equal(new URL(entry.url()).searchParams.get('table'), 'chess');
                await expect(page.getByLabel('Invitation code')).toBeVisible();
                if (!phone) {
                    await page.getByLabel('Invitation code').fill(invitation);
                    await page.getByRole('button', { name: 'Enter the community' }).click();
                    await enterFromShell(page, 'PreviewHost', true);
                    await expect(page.locator('[data-game-offer-status]')).toContainText('Royal Flush Chess');
                    await page.getByRole('button', { name: 'Start Game Night', exact: true }).click();
                    await page.getByRole('button', { name: 'Open Chess match' }).click();
                    await expect(page.locator('[data-chess-status]')).toContainText('Waiting for an opponent');
                    await captureArcadeInvite(page, viewport, 'site-03-shared-chess');
                }
                console.log(`Passed ${engine} ${viewport.width}x${viewport.height} Stalemate preview home, Arcade, solo Chess and private shared Chess entrance.`);
            } finally { await context.close(); }
        }
    }
    async function verifyBrandGuestEntry(source) {
        const radDad = source === 'rad-dad';
        const brand = radDad ? 'Rad Dad' : 'Stalemate';
        const root = radDad ? '/site/rad-dad/' : '/site/';
        for (const phone of [true, false]) {
            const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
            async function openProfile() {
                const context = await browser.newContext({ viewport, hasTouch: phone, reducedMotion: 'reduce',
                    serviceWorkers: 'block', ignoreHTTPSErrors: true });
                await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
                const page = await context.newPage();
                page.setDefaultTimeout(10000);
                page.on('pageerror', error => errors.push(`${brand} guest entry: ${error.message}`));
                return page;
            }
            const host = await openProfile();
            const friend = await openProfile();
            const step = label => `${source}-${label}`;
            try {
                await host.goto(origin + root);
                await expect(host.getByRole('heading', { level: 1, name: new RegExp(brand) })).toBeVisible();
                await host.getByRole('link', { name: radDad ? /^Enter the arcade$/ : /^Arcade$/ }).first().click();
                assert.equal(new URL(host.url()).pathname, root + 'play/');
                await host.waitForLoadState('domcontentloaded');
                const online = host.getByRole('link', { name: 'Multiplayer online', exact: true });
                try {
                    await expectUncoveredControl(online);
                } catch (error) {
                    console.error('Arcade entry state', await host.evaluate(() => ({
                        ready: document.readyState, title: document.title, width: innerWidth, height: innerHeight,
                        labels: Array.from(document.querySelectorAll('a')).map(link => link.ariaLabel || link.innerText.trim()).slice(0, 12)
                    })));
                    throw error;
                }
                await captureArcadeInvite(host, viewport, step('00-arcade'));
                await online.click();
                assert.equal(new URL(host.url()).pathname, '/beta/');
                assert.equal(new URL(host.url()).searchParams.get('via'), source);
                await expect(host.getByLabel('Invitation code')).toBeVisible();
                const demoUrl = new URL(host.url());
                demoUrl.search = new URLSearchParams({ 'game-night': '1', via: source });
                demoUrl.hash = new URLSearchParams({ invite: await makeDemoInvite(options.demoSigningKey, '1', Date.now() - 72 * 60 * 60_000) });
                await host.goto('about:blank');
                await host.goto(demoUrl.href);
                await expect(host.getByRole('status').first()).toContainText('Ask your host for a new one.');
                assert.equal(new URL(host.url()).hash, '');
                assert.equal((await host.context().cookies()).length, 0);
                demoUrl.hash = new URLSearchParams({ invite: await makeDemoInvite(options.demoSigningKey, '1') });
                await host.goto('about:blank');
                await host.goto(demoUrl.href);
                await expect(host.getByRole('link', { name: /Enter Game Night/ })).toHaveCount(1);
                assert.equal(new URL(host.url()).hash, '');
                await captureArcadeInvite(host, viewport, step('01-game-night-entry'));
                await enterFromShell(host, radDad ? 'RadDadHost' : 'PreviewHost', true);
                await expect(host.locator('[data-entry-label]').first()).toHaveText(`via ${brand}`);
                await host.getByRole('button', { name: 'Start Game Night', exact: true }).click();
                const gamePicker = host.getByRole('combobox', { name: 'Switch game' });
                await expect(gamePicker.locator('option:not([disabled])')).toHaveText([
                    'Choose game', 'Royal Flush Chess', 'TurdSpades', 'Turdanoid Brick Race', 'Crappy Eights', 'TurdRummy',
                    'Crapjack 21', 'Turdtris Sprint', 'Turdomania Duel', 'Turd Rush Race'
                ]);
                const roomUrl = host.url();
                const tabs = host.context().pages().length;
                await expect(host.locator('[data-game-arcade-external]')).not.toHaveAttribute('href', /./);
                await expectUncoveredControl(gamePicker);
                await gamePicker.focus();
                await expect(gamePicker).toBeFocused();
                assert.deepEqual(await gamePicker.selectOption('chess'), ['chess']);
                await expect(host.locator('.arcade-chess > summary')).toBeFocused();
                const openChess = host.getByRole('button', { name: 'Open Chess match', exact: true });
                await expect(openChess).toBeInViewport();
                await expect(openChess).toBeEnabled();
                assert.equal(host.url(), roomUrl);
                assert.equal(host.context().pages().length, tabs);
                const closed = new URL('/beta/game-night/guest', origin);
                closed.hash = 'invite=invalid-local-fixture';
                await friend.goto(closed.href);
                const unavailable = friend.locator('[data-guest-status]');
                await expect(unavailable).toHaveText('This invite is no longer available. Ask your host for a new one.');
                await expect(unavailable).toBeFocused();
                await expect(friend.getByRole('button', { name: 'Join game', exact: true })).toBeHidden();
                assert.equal(new URL(friend.url()).hash, '');
                const invitePlayers = host.getByRole('button', { name: 'Invite players', exact: true });
                await invitePlayers.click();
                const invitePicker = host.locator('[data-invite-dialog]');
                await expect(invitePicker.getByText('Open a game with a free seat to invite a friend.')).toBeVisible();
                await expect(invitePicker.getByRole('button', { name: /^Invite a friend/ })).toHaveCount(0);
                await captureArcadeInvite(host, viewport, step('02a-open-a-table'));
                await invitePicker.getByRole('button', { name: 'Cancel' }).click();
                await host.getByRole('button', { name: 'Room address', exact: true }).click();
                const address = host.getByRole('dialog', { name: 'Game Night room address' });
                await expect(address.getByText('Players with a room invitation can use this address.', { exact: false })).toBeVisible();
                await captureArcadeInvite(host, viewport, step('02b-room-address'), [address.getByLabel('Room address')]);
                await address.getByRole('button', { name: 'Done' }).click();
                await openChess.click();
                await expect(host.locator('[data-chess-status]')).toContainText('Waiting for an opponent');
                const link = await shareGameNightLink(host, viewport, step('02-share'), async newGuest => {
                    await expect(newGuest).toHaveAccessibleName('Invite a friend to Royal Flush Chess');
                    await expect(invitePicker.getByText('Nobody else is in Hang Out yet.')).toHaveCount(0);
                    await captureArcadeInvite(host, viewport, step('02c-invite-picker'));
                });
                assert.equal((await friend.context().cookies()).length, 0, 'the invited profile is completely new');
                const attempts = [];
                const acceptPath = '/beta/game-night/invitation/accept';
                friend.on('request', request => {
                    if (new URL(request.url()).pathname === acceptPath && request.method() === 'POST')
                        attempts.push(request.postDataJSON().attempt);
                });
                const gameTitle = friend.getByRole('heading', { name: 'Royal Flush Chess' });
                await tapGameNightLink(friend, link, phone);
                await expect(gameTitle).toBeVisible();
                assert.equal(new URL(friend.url()).hash, '', 'the invitation stays out of the address');
                await friend.reload();
                await expect(gameTitle).toBeVisible();
                assert.equal(attempts.length, 0, 'refresh before confirmation must not attempt to join');
                assert.equal((await friend.context().cookies()).length, 0, 'refresh before confirmation grants no access');
                await expect(friend.getByRole('textbox')).toHaveCount(0);
                await expect(friend.getByRole('button')).toHaveCount(1);
                const joinGame = friend.getByRole('button', { name: 'Join game', exact: true });
                await expectUncoveredControl(joinGame);
                await captureArcadeInvite(friend, viewport, step('03-accept-after-refresh'));
                let firstStatus;
                await friend.route(url => url.pathname === acceptPath, async route => {
                    const response = await route.fetch();
                    firstStatus = response.status();
                    await response.dispose();
                    await friend.context().clearCookies();
                    await route.abort();
                }, { times: 1 });
                await (phone ? joinGame.tap() : joinGame.click());
                await expect(friend.locator('[data-chess-status]')).toContainText('You’re Black');
                assert.equal(firstStatus, 200, 'the server accepted the invitation before its response was dropped');
                assert.equal(attempts.length, 2, 'one retry recovers the seat without another tap or a reload');
                assert.equal(attempts[0], attempts[1], 'the retry reuses the original admission attempt');
                assert.ok(await friend.evaluate(() => !history.state?.gameNightInvite), 'the seated page retains no invitation state');
                await moveByKeyboard(host, 'e2', 'ArrowUp', 2);
                await expect(friend.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
                await tapSquare(friend, 'd7', phone);
                await expect(friend.locator('[data-square="d5"]')).toHaveAttribute('data-legal', '');
                await tapSquare(friend, 'd5', phone);
                await expect(host.getByRole('button', { name: 'd5, Black pawn' })).toBeAttached();
                if (!phone) {
                    const closedGames = host.locator('[data-game-night] > details:not([open]):not([hidden]) > summary');
                    await expect(host.locator('[data-game-night] > details:not([open]) > summary:visible')).toHaveCount(0);
                    await expect.poll(async () => closedGames.evaluateAll(nodes => nodes.map(node =>
                        Array.from(node.childNodes).filter(child => child.nodeType === Node.TEXT_NODE)
                            .map(child => child.textContent).join('').trim()))).toEqual([
                        'TurdSpades', 'Turdanoid Brick Race', 'Crappy Eights', 'TurdRummy',
                        'Crapjack 21', 'Turdtris Sprint', 'Turdomania Duel', 'Turd Rush Race'
                    ]);
                    await expect(gamePicker).toBeEnabled();
                    await captureArcadeInvite(host, viewport, step('04-active-chess-lineup'));
                }
                await expect(friend.locator('[data-square][data-legal]')).toHaveCount(0);
                await captureArcadeInvite(friend, viewport, step('04-playing'));
                assert.equal((await friend.context().request.get(origin + '/beta/state')).status(), 401, 'the guest has only game access');
                console.log(`Passed ${engine} ${viewport.width}x${viewport.height} ${brand} invitation refresh, interrupted acceptance, and first move.`);
            } finally {
                await friend.context().close();
                await host.context().close();
            }
        }
    }
    async function verifyTransportRecovery(host, player) {
        const count = type => player.evaluate(type => window.arcadeRecoverySockets[type].length, type);
        const interrupt = type => player.evaluate(type => {
            const socket = window.arcadeRecoverySockets[type][0];
            if (socket.readyState !== WebSocket.OPEN) throw new Error('The recovery fixture requires an open socket.');
            socket.close(4000, 'fixture connection interrupted');
        }, type);
        for (const page of [host, player]) {
            await page.getByRole('button', { name: 'Room call', exact: true }).click();
            await page.getByRole('button', { name: 'Join call', exact: true }).click();
            await expect(page.locator('[data-call-toggle]')).toHaveText('Call joined');
            await page.getByRole('button', { name: 'Unmute mic' }).click();
            await expect(page.getByRole('button', { name: 'Mute mic' })).toBeVisible();
        }
        await waitForPackets(host, 'audio');
        await waitForPackets(player, 'audio');
        const before = await packetCount(player, 'audio');
        assert.equal(await count('match'), 1);
        assert.equal(await count('call'), 1);
        // Only the match socket fails here. A route-less test container can
        // deliver real calls and games over loopback while reporting offline.
        // An actual offline hint deliberately pauses the next unconfirmed retry.
        if (process.env.ARCADE_TEST_LOOPBACK === '1') await signalNetwork(player, true);
        assert.equal(await player.evaluate(() => navigator.onLine), true, 'only the match transport is interrupted');
        await interrupt('match');
        await expect.poll(() => count('match')).toBe(2);
        const recoveringStatus = await player.locator('[data-chess-status]').textContent();
        const confirmedBoardVisible = await player.getByRole('button', { name: 'e4, White pawn' }).isVisible();
        await expect.poll(() => count('match'), { timeout: 12000, message: 'Chess retries a socket that never confirms its board' }).toBe(3);
        assert.ok(await player.evaluate(() => window.arcadeRecoverySockets.withheldViews > 0));
        assert.match(recoveringStatus, /Reconnecting to Chess/);
        assert.equal(confirmedBoardVisible, true);
        await expect(player.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
        await expect(player.getByRole('button', { name: 'e4, White pawn' })).toBeAttached();
        await expect(player.locator('[data-connection]')).toHaveText('Connected');
        await expect(player.locator('[data-call-toggle]')).toHaveText('Call joined');
        await waitForPackets(player, 'audio', before);
        assert.equal(await count('call'), 1);
        assert.equal(await player.evaluate(() => window.testPeers.length), 1);

        await interrupt('call');
        await expect(player.locator('[data-call-status]')).toHaveText('The call ended. Chat and games are still available.');
        await expect.poll(() => player.evaluate(() => window.testLocalTracks.map(track => track.readyState))).toEqual(['ended']);
        await expect(host.locator('[data-call-toggle]')).toHaveText('Call joined');
        await tapSquare(player, 'd7');
        await tapSquare(player, 'd5');
        await expect(host.getByRole('button', { name: 'd5, Black pawn' })).toBeAttached();
        assert.equal(await count('match'), 3);
        await showRoomChat(player);
        await player.locator('[data-text]').fill('The board and chat stayed connected');
        await player.locator('[data-send]').tap();
        await expect(host.getByRole('log', { name: 'Conversation' })).toContainText('The board and chat stayed connected');
        await backToGame(player);
        await expect(player.getByRole('button', { name: 'd5, Black pawn' })).toBeVisible();
        assert.equal(await count('match'), 3);

        await player.getByRole('button', { name: 'Join call', exact: true }).click();
        await expect(player.locator('[data-call-toggle]')).toHaveText('Call joined');
        await expect(player.getByRole('button', { name: 'Unmute mic' })).toBeVisible();
        await waitForPackets(player, 'audio');
        assert.equal(await count('call'), 2);
        assert.deepEqual(await player.evaluate(() => window.testLocalTracks.map(track => track.readyState)), ['ended']);
        console.log('Passed Chromium separate match and call connection failures, same Chess seat, continued chat and explicit receive-only call rejoin.');

        await player.getByRole('button', { name: 'Unmute mic' }).click();
        await expect(player.getByRole('button', { name: 'Mute mic' })).toBeVisible();
        await host.getByRole('button', { name: 'Allow room cameras' }).click();
        await player.getByLabel('I am 18 or older').check();
        await player.evaluate(() => { window.testDenyDevice = true; });
        await player.getByRole('button', { name: 'Turn camera on' }).click();
        await expect(player.locator('[data-call-status]')).toContainText('Check browser permissions');
        await expect(player.locator('[data-call-toggle]')).toHaveText('Call joined');
        await host.getByRole('button', { name: 'Hide call controls' }).click();
        await moveByKeyboard(host, 'e4', 'ArrowUp', 1);
        await expect(player.getByRole('button', { name: 'e5, White pawn' })).toBeAttached();
        await player.getByRole('button', { name: 'Turn camera on' }).click();
        await waitForPackets(host, 'video');
        await host.locator('[data-call-toggle]').click();
        await host.getByRole('button', { name: 'Actions for LinkGuest' }).click();
        await host.locator('[data-sheet]').getByRole('button', { name: 'Kick', exact: true }).click();
        await expect(player.locator('[data-game-night]')).toBeHidden();
        await expect(player.locator('[data-connection]')).toHaveText('Connected');
        await expect.poll(() => player.evaluate(() => window.testLocalTracks.map(track => track.readyState)))
            .toEqual(['ended', 'ended', 'ended']);
        await expect(host.locator('[data-call-peers] li')).toHaveCount(0);
        await expect(host.getByRole('button', { name: 'Open Chess match' })).toBeVisible();
        await host.getByRole('button', { name: 'Leave call', exact: true }).click();
        console.log('Passed Chromium host room revocation retires the Chess seat and stops guest microphone and camera capture.');
    }
    async function moveByKeyboard(page, from, arrow, count) {
        await page.locator(`[data-square="${from}"]`).focus();
        await page.keyboard.press('Enter');
        for (let n = 0; n < count; n++) await page.keyboard.press(arrow);
        await page.keyboard.press('Enter');
    }
    async function tapSquare(page, square, touch = true) {
        const locator = page.locator(`[data-square="${square}"]`);
        await locator.scrollIntoViewIfNeeded();
        const box = await locator.boundingBox();
        assert.ok(box?.width > 22 && box?.height > 22);
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        if (touch) await page.touchscreen.tap(x, y);
        else await page.mouse.click(x, y);
    }
    async function fitLandscape(page, scrollTarget, ...controls) {
        const portrait = page.viewportSize();
        await page.setViewportSize({ width: 667, height: 375 });
        await scrollTarget.evaluate(element => element.scrollIntoView({ block: 'center' }));
        for (const control of controls) await expect(control).toBeInViewport({ ratio: 1 });
        await page.setViewportSize(portrait);
        await controls[0].scrollIntoViewIfNeeded();
    }
    async function fitPortraitArena(page, game, playfield, controls, size, minimum) {
        const viewport = page.viewportSize();
        try {
            await page.setViewportSize({ width: 375, height: 667 });
            await expect(playfield).toBeInViewport({ ratio: 1 });
            await expect(controls).toBeInViewport({ ratio: 1 });
            const box = await playfield.boundingBox();
            assert.ok(box?.[size] >= minimum, `${game} portrait playfield measures ${box?.[size]}px in ${size}`);
            if (evidence) await page.screenshot({ path: join(evidence, `${game}-${engine}-portrait-play.png`) });
        } finally {
            await page.setViewportSize(viewport);
        }
    }
    async function fitDesktopCardTable(page, selector) {
        const table = page.locator(selector);
        await expect(table).toBeVisible();
        const box = await table.boundingBox();
        assert.ok(box?.width >= 460, `The desktop card table measures ${box?.width}px wide`);
        await expect(page.getByRole('combobox', { name: 'Switch game' })).toBeEnabled();
        await expect(page.locator('[data-game-night] > :is(.arcade-card-table, .arcade-chess):not([open]):visible')).toHaveCount(0);
    }
    async function fit(page, label) {
        try {
            await expect(page.locator('.arcade-chess-board')).toBeInViewport({ ratio: 1 });
            await expectGameChatControl(page, send => expect(send).toBeInViewport());
            assert.ok(await page.locator('[data-clock-side]').evaluateAll(clocks =>
                clocks.every(clock => clock.scrollWidth <= clock.clientWidth)), 'seat labels and times fit inside both clocks');
        } catch (error) {
            if (evidence) {
                await mkdir(evidence, { recursive: true });
                await page.screenshot({ path: join(evidence, `fit-failure-${engine}-${label}.png`) });
            }
            console.error('Chess fit', label, await page.evaluate(() => Object.fromEntries(
                ['.titlebar', '.tabs', '.roombar', '.game-night', '.arcade-chess', '.arcade-chess-board', '.buffer', '.say', '.phonetabs']
                    .map(selector => {
                        const node = document.querySelector(selector), rect = node.getBoundingClientRect();
                        return [selector, { top: rect.top, bottom: rect.bottom, height: rect.height, scrollTop: node.scrollTop }];
                    }))));
            throw error;
        }
    }
    async function verifyCardLandscape(page, game, viewport, ...controls) {
        const original = page.viewportSize(), surface = page.locator('[data-game-night]');
        const scroll = await surface.evaluate(node => node.scrollTop);
        try {
            await page.setViewportSize(viewport);
            await expect.poll(() => page.evaluate(() => {
                const tabs = document.querySelector('.channel-switcher').getBoundingClientRect();
                const toolbar = document.querySelector('.roombar').getBoundingClientRect();
                const table = document.querySelector('[data-game-night]').getBoundingClientRect();
                return tabs.top === toolbar.top && table.top >= Math.max(tabs.bottom, toolbar.bottom);
            })).toBe(true);
            for (const control of controls) {
                await control.evaluate(node => node.scrollIntoView({ block: 'center' }));
                await expect(control).toBeInViewport({ ratio: 1 });
                const box = await control.boundingBox();
                assert.ok(box?.width >= 44 && box?.height >= 44, `${game} landscape control measures ${box?.width}×${box?.height}`);
            }
            await expectGameChatControl(page, send => expect(send).toBeInViewport({ ratio: 1 }));
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), game + ' landscape fits horizontally');
            await page.locator('.phonetabs [data-show="people"]').click();
            await expect(page.locator('#people-pane')).toBeVisible();
            await expect(page.locator('#chat-pane')).toBeHidden();
            await page.locator('.phonetabs [data-show="chat"]').click();
            await expect(surface).toBeVisible();
            if (evidence) await page.screenshot({ path: join(evidence, game + '-' + engine + '-landscape.png') });
            console.log('Passed ' + engine + ' ' + game + ' landscape touch targets and chat composer.');
        } finally {
            await page.setViewportSize(original);
            await surface.evaluate((node, offset) => { node.scrollTop = offset; }, scroll);
        }
    }
    async function verifyChessDrawClaim(white, black) {
        const claim = page => page.getByRole('button', { name: 'Claim draw', exact: true });
        const cycle = [[white, 'g1', 'f3'], [black, 'g8', 'f6'], [white, 'f3', 'g1'], [black, 'f6', 'g8']];
        for (const [page, from, to] of [...cycle, ...cycle.slice(0, 3)]) {
            await expect(page.locator('[data-chess-status]')).toContainText('Your turn');
            await expect(claim(page)).toBeHidden();
            for (const square of [from, to]) await page.locator(`[data-square="${square}"]`).press('Enter');
        }
        await expect(claim(white)).toBeHidden();
        await expect(claim(black)).toBeVisible();
        await claim(black).tap();
        const intended = black.getByRole('dialog', { name: 'Claim a draw' });
        await expect(intended).toContainText('Choose the move that qualifies for a draw.');
        await intended.getByRole('button', { name: /Ng8.*Threefold repetition/ }).tap();
        const rematch = async () => {
            for (const page of [white, black]) await expect(page.locator('[data-chess-status]')).toContainText('Draw · Threefold repetition');
            await white.getByRole('button', { name: 'Request rematch' }).click();
            await black.getByRole('button', { name: 'Accept rematch' }).click();
            await expect(white.locator('[data-chess-status]')).toHaveText('You’re White · Your turn');
            await expect(claim(white)).toBeHidden();
        };
        await rematch();

        for (const [page, from, to] of [...cycle, ...cycle]) {
            await expect(page.locator('[data-chess-status]')).toContainText('Your turn');
            for (const square of [from, to]) await page.locator(`[data-square="${square}"]`).press('Enter');
        }
        await expect(claim(black)).toBeHidden();
        await claim(white).click();
        const current = white.getByRole('dialog', { name: 'Claim a draw' });
        await expect(current).toContainText('Confirm the draw based on the current position.');
        await current.getByRole('button', { name: 'Threefold repetition', exact: true }).click();
        await rematch();
        console.log(`Passed ${engine} Chess claim visibility and both threefold draw paths.`);
    }

    async function playChessCheckmate(black, white) {
        const before = media ? await packetCount(white, 'audio') : 0;
        for (const [page, from, to] of [
            [white, 'e2', 'e4'], [black, 'e7', 'e5'], [white, 'd1', 'h5'], [black, 'b8', 'c6'],
            [white, 'f1', 'c4'], [black, 'g8', 'f6'], [white, 'h5', 'f7']
        ]) {
            await expect(page.locator('[data-chess-status]')).toContainText('Your turn');
            if (page === black) {
                await tapSquare(page, from);
                await expect(page.locator(`[data-square="${to}"]`)).toHaveAttribute('data-legal', '');
                await tapSquare(page, to);
            } else {
                await page.locator(`[data-square="${from}"]`).press('Enter');
                const target = page.locator(`[data-square="${to}"]`);
                if (to === 'f7') {
                    const darkCapture = page.locator('[data-square="e5"]');
                    await expect(target).toHaveAttribute('data-capture', '');
                    await expect(target).not.toHaveAttribute('data-dark');
                    await expect(darkCapture).toHaveAttribute('data-capture', '');
                    await expect(darkCapture).toHaveAttribute('data-dark', '');
                    const ring = square => square.evaluate(node => {
                        const style = getComputedStyle(node, '::after');
                        return { inset: style.inset, border: style.borderTopColor, shadow: style.boxShadow };
                    });
                    const light = await ring(target);
                    const dark = await ring(darkCapture);
                    assert.deepEqual([light.inset, dark.inset], ['6px', '6px']);
                    assert.equal(light.border, 'rgb(23, 53, 56)');
                    assert.equal(dark.border, 'rgb(228, 255, 175)');
                    assert.match(light.shadow, /rgb\(228, 255, 175\)/);
                    assert.match(dark.shadow, /rgb\(23, 53, 56\)/);
                }
                await target.press('Enter');
            }
        }
        for (const page of [black, white]) {
            await expect(page.locator('[data-chess-status]')).toHaveText('White wins · Checkmate');
            await expect(page.getByRole('button', { name: 'f7, White queen' })).toBeAttached();
            const king = page.getByRole('button', { name: 'e8, Black king' });
            await expect(king).toHaveAttribute('data-check', '');
            await expect(king).toHaveCSS('background-image', /radial-gradient/);
            await expect(king.locator('.arcade-chess-check-label')).toHaveText('CHECK');
        }
        if (media) {
            await waitForPackets(white, 'audio', before);
            await expectOriginalPeer(white);
        }
        await black.getByRole('button', { name: 'Request rematch' }).click();
        await white.getByRole('button', { name: 'Accept rematch' }).click();
        await expect(black.locator('[data-chess-status]')).toHaveText('You’re Black · White to move');
        for (const [page, from, to] of [[white, 'd2', 'd4'], [black, 'e7', 'e5'], [white, 'h2', 'h3'], [black, 'f8', 'b4']]) {
            await expect(page.locator('[data-chess-status]')).toContainText('Your turn');
            for (const square of [from, to]) await page.locator(`[data-square="${square}"]`).press('Enter');
        }
        for (const page of [black, white]) {
            await expect(page.locator('[data-chess-status]')).toContainText('White is in check');
            await expect(page.locator('[data-square="e1"][data-dark][data-check]')).toHaveCSS('background-image', /radial-gradient/);
            await expect(page.locator('[data-square="e1"] .arcade-chess-check-label')).toBeVisible();
        }
        if (evidence) {
            const desktop = black.viewportSize();
            const phone = white.viewportSize();
            try {
                await black.setViewportSize({ width: 1440, height: 900 });
                await white.setViewportSize({ width: 390, height: 844 });
                await captureArcadeInvite(black, black.viewportSize(), 'chess-check');
                await captureArcadeInvite(white, white.viewportSize(), 'chess-check');
            } finally {
                await black.setViewportSize(desktop);
                await white.setViewportSize(phone);
            }
        }
        console.log(`Passed ${engine} Royal Flush Chess from first move to checkmate, matching results and rematch${media ? ' during the same call' : ''}.`);
    }
    async function expectCameraBesideGame(page, playArea) {
        const camera = page.locator('[data-call-peers] video:not([hidden])');
        await expect(camera).toBeInViewport({ ratio: 1 });
        await expect(playArea).toBeInViewport({ ratio: 1 });
        await expect(page.locator('[data-call-mic]')).toBeInViewport({ ratio: 1 });
        const call = page.locator('[data-game-night] [aria-labelledby="game-night-call-title"]');
        expect(await call.evaluate(panel => panel.scrollWidth - panel.clientWidth)).toBeLessThanOrEqual(1);
        const gameBox = await playArea.boundingBox();
        const cameraBox = await camera.boundingBox();
        assert.ok(cameraBox.x >= gameBox.x + gameBox.width, 'the remote camera is beside the desktop game');
    }
    async function joinCalls(a, b) {
        for (const page of [a, b]) {
            await page.getByRole('button', { name: 'Room call', exact: true }).click();
            await page.getByRole('button', { name: 'Join call', exact: true }).click();
            await expect(page.locator('[data-call-toggle]')).toHaveText('Call joined');
            assert.deepEqual(await page.evaluate(() => window.testLocalTracks.map(track => track.kind)), []);
        }
        await expect(a.getByRole('button', { name: 'Actions for ChessGuest' })).toBeVisible();
        await expect(b.getByRole('button', { name: 'Actions for ChessHost' })).toBeVisible();
        await a.getByRole('button', { name: 'Unmute mic' }).click();
        await expect(a.getByRole('button', { name: 'Mute mic' })).toBeVisible();
        await b.getByRole('button', { name: 'Unmute mic' }).click();
        await expect(b.getByRole('button', { name: 'Mute mic' })).toBeVisible();
        for (const page of [a, b]) await waitForPackets(page, 'audio');
        if (relay) for (const page of [a, b]) {
            const [selected] = await selectedPairStats(page);
            assert.deepEqual(selected.candidates, ['relay', 'relay']);
        }
        if (relay) console.log('Verified both browsers selected TURN relay candidates and received audio over the relay.');
        await b.getByRole('button', { name: 'Mute mic' }).click();
        await expect(b.getByRole('button', { name: 'Unmute mic' })).toBeVisible();
        assert.deepEqual(await b.evaluate(() => window.testLocalTracks.map(track => track.readyState)), ['ended']);
        await expect(a.locator('[data-call-peers] audio')).toHaveJSProperty('muted', true);
        await b.evaluate(() => { window.testDenyDevice = true; });
        await b.getByRole('button', { name: 'Unmute mic' }).click();
        await expect(b.locator('[data-call-status]')).toContainText('Check browser permissions');
        await expect(b.locator('[data-call-toggle]')).toHaveText('Call joined');
        assert.deepEqual(await b.evaluate(() => window.testLocalTracks.map(track => track.readyState)), ['ended']);
        await b.getByRole('button', { name: 'Unmute mic' }).click();
        await expect(b.getByRole('button', { name: 'Mute mic' })).toBeVisible();
        await expect(a.locator('[data-call-peers] audio')).toHaveJSProperty('muted', false);
        await a.getByRole('button', { name: 'Allow room cameras' }).click();
        await expect(b.getByRole('button', { name: 'Turn camera on' })).toBeDisabled();
        await b.getByLabel('I am 18 or older').check();
        await b.getByRole('button', { name: 'Turn camera on' }).click();
        await expect(b.getByRole('button', { name: 'Turn camera off' })).toBeVisible();
        await waitForPackets(a, 'video');
        await expect.poll(() => a.locator('[data-call-peers] video').evaluate(video => video.videoWidth)).toBeGreaterThan(0);
        const board = a.locator('.arcade-chess #board');
        if (a.viewportSize().width >= 1100 && await board.isVisible()) {
            await expectCameraBesideGame(a, board);
            const actions = a.locator('.arcade-chess-actions');
            if (a.viewportSize().width >= 1250 && a.viewportSize().height <= 940 && await actions.locator('button:visible').count()) {
                await expect(actions).toBeInViewport({ ratio: 1 });
                const [boardBox, actionsBox] = await Promise.all([board.boundingBox(), actions.boundingBox()]);
                assert.ok(boardBox && actionsBox && actionsBox.x >= boardBox.x + boardBox.width,
                    'desktop Chess controls fit beside the board while the call remains visible');
            }
            if (evidence) await a.screenshot({ path: join(evidence, 'chess-desktop-with-call.png') });
            const viewport = a.viewportSize();
            try {
                await a.setViewportSize({ ...viewport, width: 1100 });
                await expectCameraBesideGame(a, board);
                await a.setViewportSize({ ...viewport, width: 1024 });
                await expect(a.locator('[data-game-night]')).toHaveCSS('display', 'flex');
                await expect(a.locator('[data-call-mic]')).toBeVisible();
            } finally { await a.setViewportSize(viewport); }
        }
        await a.getByRole('button', { name: 'Disable room cameras' }).click();
        await expect(b.getByRole('button', { name: 'Turn camera off' })).toBeHidden();
        assert.deepEqual(await b.evaluate(() => window.testLocalTracks.filter(track => track.kind === 'video').map(track => track.readyState)), ['ended']);
        await expect(a.locator('[data-call-peers] video')).toBeHidden();
        for (const page of [a, b]) await page.locator('[data-call-toggle]').click();
    }
    function selectedPairStats(page) {
        return page.evaluate(async () => {
            const active = window.testPeers.filter(peer => peer.connectionState !== 'closed');
            return Promise.all(active.map(async peer => {
                const stats = await peer.getStats();
                const transport = [...stats.values()].find(row => row.type === 'transport' && row.selectedCandidatePairId);
                const pair = stats.get(transport?.selectedCandidatePairId);
                return { candidates: [pair?.localCandidateId, pair?.remoteCandidateId].map(id => stats.get(id)?.candidateType),
                    bytesSent: pair?.bytesSent, bytesReceived: pair?.bytesReceived, rttMs: pair?.currentRoundTripTime * 1000 };
            }));
        });
    }
    function packetCounts(page, kind) {
        return page.evaluate(async expected => {
            const active = window.testPeers.filter(peer => peer.connectionState !== 'closed');
            return Promise.all(active.map(async peer => {
                const stats = await peer.getStats();
                return [...stats.values()].filter(stat => stat.type === 'inbound-rtp' && stat.kind === expected)
                    .reduce((total, stat) => total + stat.packetsReceived, 0);
            }));
        }, kind);
    }
    async function packetCount(page, kind) { return (await packetCounts(page, kind)).at(-1) ?? 0; }
    async function waitForPackets(page, kind, after = 5) {
        await expect.poll(() => packetCount(page, kind)).toBeGreaterThan(after);
    }
    async function expectOriginalPeer(page) {
        assert.deepEqual(await page.evaluate(() => window.testPeers.flatMap((peer, index) =>
            peer.connectionState === 'closed' ? [] : [index])), [0]);
    }
    async function compareHostsDuringCall(voicePeers, cameraPeers) {
        const packetSamples = [...voicePeers.map(page => [page, 'audio']), ...cameraPeers.map(page => [page, 'video'])];
        const before = await Promise.all(packetSamples.map(([page, kind]) => packetCounts(page, kind)));
        const initialPairs = (await Promise.all(voicePeers.map(selectedPairStats))).flat();
        const benchmark = fileURLToPath(new URL('./turdtris-host-compare.mjs', import.meta.url));
        const start = performance.now();
        const { stdout } = await runProcess(process.execPath, [benchmark], { timeout: 30000 });
        const seconds = (performance.now() - start) / 1000;
        const finalPairs = (await Promise.all(voicePeers.map(selectedPairStats))).flat();
        const after = await Promise.all(packetSamples.map(([page, kind]) => packetCounts(page, kind)));
        for (const [index, [, kind]] of packetSamples.entries()) {
            assert.equal(after[index].length, 3);
            const advanced = after[index].filter((count, peer) => count > before[index][peer]).length;
            assert.equal(advanced, kind === 'audio' ? 3 : 1, `${kind} carried packets during the host comparison`);
        }
        assert.equal(initialPairs.length, 12);
        assert.equal(finalPairs.length, initialPairs.length);
        const bytesReceived = finalPairs.reduce((total, pair, index) => total + pair.bytesReceived - initialPairs[index].bytesReceived, 0);
        assert.ok(bytesReceived > 0);
        const result = JSON.parse(stdout);
        console.log('Turdtris host comparison during a four-person loopback call:', JSON.stringify({
            ...result, call: { relayed: relay, seconds: Number(seconds.toFixed(2)), browserPairBytesReceived: bytesReceived }
        }));
    }
    async function submitCallReport(page, reason, capture = false) {
        const dialog = page.getByRole('dialog', { name: 'Report call participant' });
        const description = dialog.getByLabel('What happened?'), send = dialog.getByRole('button', { name: 'Send report' });
        await expect(dialog).toBeInViewport({ ratio: 1 });
        await expect(description).toBeFocused();
        await description.fill(reason);
        await expect(send).toBeDisabled();
        await dialog.getByLabel('Share these details with community staff').check();
        await expect(send).toBeEnabled();
        if (capture && evidence) await page.screenshot({ path: join(evidence, 'call-report-chromium-phone.png') });
        await send.tap();
        await expect(dialog).toBeHidden();
        await expect(page.locator('[data-call-status]')).toHaveText('Queued for review when a moderator is available.');
    }
    function watchCardMatch(page, game) {
        let current;
        page.on('websocket', socket => {
            if (!new URL(socket.url()).pathname.endsWith(`/arcade-${game}-match`)) return;
            socket.on('framereceived', ({ payload }) => {
                const frame = JSON.parse(payload.toString());
                if (isMatchView(frame)) current = frame.state;
            });
        });
        return () => current;
    }
    async function holdMatchReconnect(page, game) {
        const connections = [];
        let heldState, released = false;
        await page.routeWebSocket(url => url.pathname === `/beta/arcade-${game}-match`, route => {
            const server = route.connectToServer();
            connections.push([route, server]);
            if (connections.length === 2) server.onMessage(message => {
                if (!released && typeof message === 'string' && isMatchView(JSON.parse(message))) heldState = message;
                else route.send(message);
            });
        });
        return async () => {
            await Promise.all(connections[0].map(route => route.close({ code: 1011, reason: 'fixture connection interrupted' })));
            await expect.poll(() => typeof heldState).toBe('string');
            return () => { released = true; connections[1][0].send(heldState); };
        };
    }
    async function playEightsToTarget(players, views) {
        const suitLabels = { S: '♠ Spades', H: '♥ Hearts', D: '♦ Diamonds', C: '♣ Clubs' };
        const fastPoll = { intervals: [10, 25, 50, 100] };
        await expect.poll(() => views.map(read => read()?.match?.revision), fastPoll).toEqual([0, 0]);
        const first = views[0]();
        assert.equal(views[1]().match.id, first.match.id);
        const startingAudio = media ? await packetCount(players[1], 'audio') : 0;
        async function expectOutcomeAction(name) {
            for (const page of players) {
                const action = page.getByRole('button', { name });
                await expect(page.locator('[data-eights-status]')).toBeInViewport({ ratio: 1 });
                await expect(action).toBeInViewport({ ratio: 1 });
                assert.ok((await action.boundingBox())?.height >= 44, 'phone-sized Eights outcome action');
            }
        }
        let commands = 0, table = first.match;
        while (!table.result && commands < 1500) {
            const index = views.findIndex(read => read().seat === table.turn);
            assert.ok(index >= 0, 'the active seat has a connected client');
            const page = players[index], match = views[index]().match;
            if (match.roundResult) {
                await expectOutcomeAction('Next round');
                await page.getByRole('button', { name: 'Next round' }).click();
            } else {
                const card = match.hand.find(card => card.playable && card.rank !== '8') || match.hand.find(card => card.playable);
                if (!card) {
                    await page.locator(`[data-eights-action="${match.canPass ? 'pass' : 'draw'}"]`).click();
                } else {
                    if (match.hand.length === 1) await players[1 - index].locator('[data-eights-table]').evaluate(table => {
                        const surface = table.closest('.game-night');
                        surface.scrollTop = surface.scrollHeight;
                    });
                    await page.locator(`[data-eights-card="${card.id}"]`).click();
                    if (card.rank === '8') {
                        const remaining = match.hand.filter(card => card.rank !== '8');
                        const count = suit => remaining.filter(card => card.suit === suit).length;
                        const suit = Object.keys(suitLabels).sort((a, b) => count(b) - count(a))[0];
                        await page.locator('[data-eights-suits]').getByRole('button', { name: suitLabels[suit], exact: true }).click();
                    }
                }
            }
            const nextRevision = table.revision + 1;
            await expect.poll(() => views.map(read => read()?.match?.revision), fastPoll).toEqual([nextRevision, nextRevision]);
            table = views[0]().match;
            commands++;
        }
        assert.equal(table.result?.reason, 'score', 'complete a match by earning points');
        assert.equal(table.target, 200);
        assert.ok(table.score[table.result.winner] >= table.target);
        assert.deepEqual(views[1]().match.score, table.score);
        assert.deepEqual(views[1]().match.result, table.result);
        const winner = views.findIndex(read => read().seat === table.result.winner);
        await expect(players[winner].locator('[data-eights-status]')).toHaveText('You won the match.');
        await expect(players[1 - winner].locator('[data-eights-status]')).toHaveText(/^Seat [12] won the match\.$/);
        for (const page of players) for (const seat of ['a', 'b']) {
            await expect(page.locator(`[data-eights-score="${seat}"]`)).toContainText(`· ${table.score[seat]}/200 pts ·`);
        }
        if (evidence) await players[1].screenshot({ path: join(evidence, `eights-${engine}-score-finish.png`) });
        await expectOutcomeAction('Request Eights rematch');
        await players[winner].getByRole('button', { name: 'Request Eights rematch' }).click();
        await players[1 - winner].getByRole('button', { name: 'Accept Eights rematch' }).click();
        for (const page of players) {
            await expect(page.locator('[data-eights-card]')).toHaveCount(7);
            for (const seat of ['a', 'b']) await expect(page.locator(`[data-eights-score="${seat}"]`)).toContainText('· 0/200 pts ·');
        }
        assert.notEqual(views[0]().match.id, table.id);
        if (media) {
            await waitForPackets(players[1], 'audio', startingAudio);
            await expectOriginalPeer(players[1]);
        }
        console.log(`Passed ${engine} Crappy Eights scored match and fresh rematch after ${table.round} rounds and ${commands} commands, final score ${table.score.a}–${table.score.b}.`);
    }
    async function playEights(a, b) {
        const before = media ? await packetCount(b, 'audio') : 0;
        const views = process.env.ARCADE_EIGHTS_FULL_MATCH === '1' ? [a, b].map(page => watchCardMatch(page, 'crapeights')) : null;
        const pauseReconnect = media && !relay ? await holdMatchReconnect(b, 'crapeights') : null;
        for (const page of [a, b]) await page.getByRole('combobox', { name: 'Switch game' }).selectOption('crapeights');
        await a.getByRole('button', { name: 'Open Eights table' }).click();
        await b.getByRole('button', { name: 'Join Eights table' }).click();
        const aCards = a.locator('[data-eights-card]'), bCards = b.locator('[data-eights-card]');
        await expect(aCards).toHaveCount(7);
        await expect(bCards).toHaveCount(7);
        await fitDesktopCardTable(a, '[data-eights-table]');
        await expect(b.locator('[data-eights-top].arcade-cards-pile-face')).toBeVisible();
        try {
            await expect(b.locator('[data-eights-hand]')).toBeInViewport({ ratio: 1 });
            await expectGameChatControl(b, send => expect(send).toBeInViewport({ ratio: 1 }));
        } catch (error) {
            if (evidence) {
                await mkdir(evidence, { recursive: true });
                await b.screenshot({ path: join(evidence, `eights-${engine}-fit-failure.png`) });
            }
            throw error;
        }
        const aHand = await aCards.evaluateAll(buttons => buttons.map(button => button.dataset.eightsCard));
        const bHand = await bCards.evaluateAll(buttons => buttons.map(button => button.dataset.eightsCard));
        assert.ok(aHand.every(id => !bHand.includes(id)));
        if (pauseReconnect) {
            const returnHand = await pauseReconnect();
            await expect(b.locator('[data-eights-status]')).toHaveText('Reconnecting to the table… Your hand is paused.');
            await expect(b.locator('[data-eights-card]:enabled')).toHaveCount(0);
            assert.deepEqual(await bCards.evaluateAll(buttons => buttons.map(button => button.dataset.eightsCard)), bHand);
            returnHand();
            await expect(b.locator('[data-eights-status]')).not.toContainText('Reconnecting');
            assert.deepEqual(await bCards.evaluateAll(buttons => buttons.map(button => button.dataset.eightsCard)), bHand);
        }
        await verifyCardLandscape(b, 'Crappy Eights', { width: 667, height: 375 }, bCards.first(), b.locator('[data-eights-action="draw"]'));
        await verifyCardLandscape(b, 'Crappy Eights wide', { width: 932, height: 430 }, bCards.first(), b.locator('[data-eights-action="draw"]'));
        await verifySideBySideCardControls(b, 'eights', evidence, engine);
        const playable = a.locator('[data-eights-card]:enabled').first();
        if (await playable.count()) {
            const wild = (await playable.getAttribute('aria-label')).includes('Wild');
            await playable.press('Enter');
            if (wild) {
                const suits = a.locator('[data-eights-suits]');
                await expect(a.locator('[data-eights-card]:enabled')).toHaveCount(0);
                await expect(a.locator('[data-eights-action="draw"]')).toBeDisabled();
                await suits.getByRole('button', { name: '♥ Hearts', exact: true }).click();
            }
            await expect(aCards).toHaveCount(6);
        } else {
            await a.getByRole('button', { name: /Draw ·/ }).click();
            await expect(aCards).toHaveCount(8);
        }
        await expect(b.locator('[data-eights-score="a"]')).toContainText(`${await aCards.count()} cards`);
        if (media) {
            await waitForPackets(b, 'audio', before);
            await expectOriginalPeer(b);
        } else {
            const hand = await bCards.evaluateAll(buttons => buttons.map(button => button.dataset.eightsCard));
            await b.reload();
            await b.locator('[data-enter]').click();
            await expect(b.locator('[data-eights-table]')).toBeVisible();
            assert.deepEqual(await bCards.evaluateAll(buttons => buttons.map(button => button.dataset.eightsCard)), hand);
            await expect(b.getByRole('link', { name: 'Back to Rad Dad' })).toHaveCount(0);
        }
        await b.getByRole('button', { name: 'Resign', exact: true }).click();
        await b.getByRole('dialog', { name: 'Resign this match?' }).getByRole('button', { name: 'Resign', exact: true }).click();
        await expect(a.locator('[data-eights-status]')).toContainText('You won the match by resignation');
        await a.getByRole('button', { name: 'Request Eights rematch' }).click();
        await b.getByRole('button', { name: 'Accept Eights rematch' }).click();
        await expect(a.locator('[data-eights-status]')).toContainText('Round 1 · Your turn');
        await expect(bCards).toHaveCount(7);
        if (views) await playEightsToTarget([a, b], views);
        if (evidence) {
            await mkdir(evidence, { recursive: true });
            await a.screenshot({ path: join(evidence, `eights-${engine}-desktop.png`) });
            await b.screenshot({ path: join(evidence, `eights-${engine}-phone.png`) });
        }
        console.log(`Passed ${engine} Crappy Eights private hands, a played turn, ${media ? 'same call during a game switch' : 'full reload and seat recovery'}, and rematch.`);
    }
    async function playRummyToTarget(players, views) {
        const { analyzeHand, cardDeadwoodValue } = globalThis.TurdRummyRules;
        const fastPoll = { intervals: [10, 25, 50, 100] };
        const startingAudio = media ? await packetCount(players[1], 'audio') : 0;
        await expect.poll(() => views.map(read => read()?.match?.revision), fastPoll).toEqual([0, 0]);
        let match = views[0]().match, commands = 0;
        const id = match.id, totals = { a: 0, b: 0 };
        assert.equal(views[1]().match.id, id);
        function bestDiscard(hand, blocked) {
            return hand.filter(card => card.id !== blocked).map(card => ({ card,
                deadwood: analyzeHand(hand.filter(other => other.id !== card.id)).deadwoodScore }))
                .sort((a, b) => a.deadwood - b.deadwood || cardDeadwoodValue(b.card) - cardDeadwoodValue(a.card))[0];
        }
        async function expectOutcome(action) {
            for (const [index, page] of players.entries()) {
                try {
                    const button = page.getByRole('button', { name: action });
                    await expect(page.locator('[data-rummy-status]')).toBeInViewport({ ratio: 1 });
                    await expect(button).toBeInViewport({ ratio: 1 });
                    assert.ok((await button.boundingBox())?.height >= 44, 'phone-sized Rummy outcome action');
                } catch (error) {
                    if (evidence) await page.screenshot({ path: join(evidence, `rummy-${engine}-${index}-outcome-failure.png`) });
                    throw error;
                }
            }
        }
        while (!match.result && commands < 1500) {
            const index = views.findIndex(read => read().seat === match.turn);
            assert.ok(index >= 0, 'the active Rummy seat has a connected client');
            const page = players[index], own = views[index]().match;
            if (own.roundResult) {
                await expectOutcome('Next round');
                await page.getByRole('button', { name: 'Next round' }).click();
            } else if (own.phase === 'draw') {
                const deadwood = analyzeHand(own.hand).deadwoodScore;
                const takeDiscard = own.canTakeDiscard && (!own.canDrawStock ||
                    bestDiscard([...own.hand, { ...own.top, id: -1 }], -1).deadwood < deadwood);
                await page.locator(`[data-rummy-action="${takeDiscard ? 'draw-discard' : 'draw-stock'}"]`).click();
            } else {
                const { card, deadwood } = bestDiscard(own.hand, own.blocked);
                const action = deadwood === 0 ? 'gin' : deadwood <= own.knockLimit ? 'knock' : 'discard';
                if (action !== 'discard') await players[1 - index].locator('[data-rummy-table]').evaluate(table => {
                    const surface = table.closest('.game-night');
                    surface.scrollTop = surface.scrollHeight;
                });
                await page.locator(`[data-rummy-card="${card.id}"]`).click();
                await page.locator(`[data-rummy-action="${action}"]`).click();
            }
            const revision = match.revision + 1;
            await expect.poll(() => views.map(read => read()?.match?.revision), fastPoll).toEqual([revision, revision]);
            match = views[0]().match;
            if (match.roundResult) totals[match.roundResult.winner] += match.roundResult.points;
            for (const read of views) assert.deepEqual(read().match.score, totals);
            commands++;
        }
        assert.equal(match.result?.reason, 'score', 'complete a Rummy match by earning points');
        assert.equal(match.target, 100);
        assert.ok(totals[match.result.winner] >= match.target);
        assert.deepEqual(views[1]().match.result, match.result);
        const winner = views.findIndex(read => read().seat === match.result.winner);
        await expect(players[winner].locator('[data-rummy-status]')).toHaveText('You won the match.');
        // Seated players see relative names. Only spectators see numbered seats.
        await expect(players[1 - winner].locator('[data-rummy-status]')).toHaveText('Opponent won the match.');
        for (const [index, player] of players.entries()) {
            for (const seat of ['a', 'b']) {
                const label = views[index]().seat === seat ? 'You' : 'Opponent';
                await expect(player.locator(`[data-rummy-score="${seat}"]`))
                    .toHaveText(`${label} · ${totals[seat]}/100 pts · ${match.counts[seat]} cards`);
            }
        }
        await expectOutcome('Request Rummy rematch');
        if (evidence) await players[1].screenshot({ path: join(evidence, `rummy-${engine}-score-finish.png`) });
        await players[winner].getByRole('button', { name: 'Request Rummy rematch' }).click();
        await players[1 - winner].getByRole('button', { name: 'Accept Rummy rematch' }).click();
        for (const page of players) {
            await expect(page.locator('[data-rummy-card]')).toHaveCount(10);
            for (const seat of ['a', 'b']) await expect(page.locator(`[data-rummy-score="${seat}"]`)).toContainText('· 0/100 pts ·');
        }
        assert.notEqual(views[0]().match.id, id);
        if (media) {
            await waitForPackets(players[1], 'audio', startingAudio);
            await expectOriginalPeer(players[1]);
        }
        console.log(`Passed ${engine} TurdRummy scored match and fresh rematch after ${match.round} rounds and ${commands} commands, final score ${totals.a}–${totals.b}.`);
    }
    async function playRummy(a, b) {
        const before = media ? await packetCount(b, 'audio') : 0;
        const views = process.env.ARCADE_RUMMY_FULL_MATCH === '1' ? [a, b].map(page => watchCardMatch(page, 'turdrummy')) : null;
        const pauseReconnect = media && !relay ? await holdMatchReconnect(b, 'turdrummy') : null;
        for (const page of [a, b]) {
            await expect(page.locator('[data-arcade-game] option[value="turdrummy"]')).toBeEnabled();
            await page.getByRole('combobox', { name: 'Switch game' }).selectOption('turdrummy');
        }
        await a.getByRole('button', { name: 'Open Rummy table' }).click();
        await b.getByRole('button', { name: 'Join Rummy table' }).click();
        const aCards = a.locator('[data-rummy-card]'), bCards = b.locator('[data-rummy-card]');
        const ids = cards => cards.evaluateAll(buttons => buttons.map(button => button.dataset.rummyCard));
        await expect(aCards).toHaveCount(10);
        await expect(bCards).toHaveCount(10);
        await fitDesktopCardTable(a, '[data-rummy-table]');
        const aHand = await ids(aCards), bHand = await ids(bCards);
        assert.ok(aHand.every(id => !bHand.includes(id)));
        await expect(b.locator('[data-rummy-status]')).toContainText('Draw a card');
        await expect(b.locator('[data-rummy-status]')).toHaveAttribute('data-arcade-your-turn', '');
        await expect(b.locator('[data-rummy-discard-face]')).toBeVisible();
        await expect(b.locator('[data-rummy-hand]')).toBeInViewport({ ratio: 1 });
        await expectGameChatControl(b, send => expect(send).toBeInViewport({ ratio: 1 }));
        await b.locator('[data-rummy-action="draw-discard"]').click();
        await expect(bCards).toHaveCount(11);
        const drawn = b.locator('[data-rummy-card][data-drawn="true"]');
        await expect(drawn).toBeDisabled();
        await expect(drawn).toHaveAttribute('aria-label', /taken from discard/);
        if (!media) {
            const hand = await ids(bCards);
            await b.reload();
            await b.locator('[data-enter]').click();
            await expect(b.locator('[data-rummy-table]')).toBeVisible();
            assert.deepEqual(await ids(bCards), hand);
            await expect(drawn).toBeDisabled();
            await expect(b.getByRole('link', { name: 'Back to Rad Dad' })).toHaveCount(0);
        }
        const card = b.locator('[data-rummy-card]:enabled').first();
        const discarded = await card.getAttribute('aria-label');
        await card.scrollIntoViewIfNeeded();
        const box = await card.boundingBox();
        assert.ok(box?.width >= 44 && box?.height >= 44, 'phone-sized card button');
        await b.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
        await expect(card).toHaveAttribute('aria-pressed', 'true');
        await expect(b.locator('[data-rummy-hand-label]')).toContainText('deadwood after discard');
        if (pauseReconnect) {
            const hand = await ids(bCards);
            const returnHand = await pauseReconnect();
            await expect(b.locator('[data-rummy-status]')).toHaveText('Reconnecting to the table… Your hand is paused.');
            await expect(b.locator('[data-rummy-card]:enabled')).toHaveCount(0);
            await expect(b.getByRole('button', { name: 'Discard', exact: true })).toBeDisabled();
            assert.deepEqual(await ids(bCards), hand);
            returnHand();
            await expect(card).toHaveAttribute('aria-pressed', 'true');
            await expect(drawn).toBeDisabled();
        }
        await verifyCardLandscape(b, 'TurdRummy', { width: 667, height: 375 }, card, b.getByRole('button', { name: 'Discard', exact: true }));
        await verifySideBySideCardControls(b, 'rummy', evidence, engine);
        await b.getByRole('button', { name: 'Discard', exact: true }).click();
        await expect(bCards).toHaveCount(10);
        await expect(a.getByRole('button', { name: `Take ${discarded}`, exact: true })).toBeEnabled();
        if (media) {
            await waitForPackets(b, 'audio', before);
            await expectOriginalPeer(b);
        }
        await b.locator('[data-rummy-action="resign"]').click();
        await b.getByRole('dialog', { name: 'Resign this match?' }).getByRole('button', { name: 'Resign', exact: true }).click();
        await expect(a.locator('[data-rummy-status]')).toContainText('You won the match by resignation');
        await a.getByRole('button', { name: 'Request Rummy rematch' }).click();
        await b.getByRole('button', { name: 'Accept Rummy rematch' }).click();
        await expect(b.locator('[data-rummy-status]')).toContainText('Round 1 · Draw a card');
        await expect(bCards).toHaveCount(10);
        if (views) await playRummyToTarget([a, b], views);
        if (evidence) {
            await mkdir(evidence, { recursive: true });
            await a.screenshot({ path: join(evidence, `rummy-${engine}-desktop.png`) });
            await b.screenshot({ path: join(evidence, `rummy-${engine}-phone.png`) });
        }
        console.log(`Passed ${engine} TurdRummy private hands, discard pickup, touch selection, ${media ? 'same call during a game switch' : 'full reload mid-draw'}, and rematch.`);
    }
    async function finishSpadesRound(players, commands) {
        const status = page => page.locator('[data-spades-status]');
        const cards = page => page.locator('[data-spades-card]');
        const scores = page => page.locator('[data-spades-score]');
        const remaining = players.map(() => 12);
        for (let play = 4; play < 52; play++) {
            let turn;
            await expect.poll(async () => {
                const messages = await Promise.all(players.map(page => status(page).textContent()));
                turn = messages.flatMap((message, index) => message.startsWith('Round 1 · Your play') ? [index] : []);
                return turn.length;
            }).toBe(1);
            const index = turn[0], page = players[index];
            await page.locator('[data-spades-card]:enabled').first().click();
            try {
                await expect(cards(page)).toHaveCount(--remaining[index]);
            } catch (error) {
                console.error('Spades play was not confirmed:', { play, index,
                    status: await status(page).textContent(), error: await page.locator('[data-spades-error]').textContent(),
                    command: commands[index] });
                throw error;
            }
        }
        assert.deepEqual(remaining, [0, 0, 0, 0]);
        const host = players[0];
        await expect(status(host)).toHaveText(/^South \+ North [+-]?\d+.* \/ West \+ East [+-]?\d+/);
        const summary = await status(host).textContent();
        const scored = await scores(host).allTextContents();
        const deltas = summary.split(' / ').map(team => Number(team.match(/ ([+-]?\d+)(?: ·|$)/)[1]));
        for (const [index, score] of scored.entries()) {
            assert.equal(Number(score.match(/ · (-?\d+)\/250 · /)[1]), deltas[index]);
        }
        for (const page of players) {
            await expect(page.locator('[data-spades-table]')).toHaveAttribute('data-phase', 'round-end');
            await expect(status(page)).toHaveText(summary);
            await expect(scores(page)).toHaveText(scored);
        }
        await host.getByRole('button', { name: 'Next round' }).click();
        await expect(status(players[2])).toHaveText('Round 2 · Your bid');
        for (const page of players) {
            await expect(cards(page)).toHaveCount(13);
            await expect(scores(page)).toHaveText(scored);
        }
        console.log(`Passed ${engine} TurdSpades 13 tricks, matching partnership scores and dealer rotation.`);
    }
    async function playSpades(a, b) {
        const north = await guest('stalemate', 'SpadesNorth', { width: 1280, height: 900 });
        const east = await guest('rad-dad', 'SpadesEast', { width: 390, height: 844 }, true);
        const pauseReconnect = media && !relay ? await holdMatchReconnect(b, 'turdspades') : null;
        await inviteToGame(a, north, 'SpadesNorth');
        await inviteToGame(a, east, 'SpadesEast');
        const players = [a, b, north, east];
        const commands = players.map(page => {
            const last = {};
            page.on('websocket', socket => {
                if (!new URL(socket.url()).pathname.endsWith('/arcade-turdspades-match')) return;
                socket.on('framesent', ({ payload }) => { last.sent = JSON.parse(payload.toString()); });
                socket.on('framereceived', ({ payload }) => {
                    const frame = JSON.parse(payload.toString());
                    if (frame.t === 'match-error') last.reason = frame.reason;
                    if (isMatchView(frame)) {
                        last.revision = frame.state?.match?.revision;
                        last.state = frame.state;
                    }
                });
            });
            return last;
        });
        for (const page of players) {
            await expect(page.locator('[data-arcade-game] option[value="turdspades"]')).toBeEnabled();
            await page.getByRole('combobox', { name: 'Switch game' }).selectOption('turdspades');
        }
        await a.getByRole('button', { name: 'Open 4-player Spades' }).click();
        for (const [index, [page, seat]] of [[b, 'West'], [north, 'North'], [east, 'East']].entries()) {
            await page.getByRole('button', { name: 'Join ' + seat }).click();
            if (index < 2) await expect(a.locator('[data-spades-status]')).toContainText(`${index + 2}/4 seated`);
        }
        for (const page of players) await expect(page.locator('[data-spades-card]')).toHaveCount(13);
        await fitDesktopCardTable(a, '[data-spades-table]');
        const tableId = commands[0].state?.tableId;
        const matchId = commands[0].state?.match?.id;
        assert.ok(tableId && matchId);
        await a.locator('[data-spades-action="leave"]').click();
        await a.getByRole('dialog', { name: 'Leave this table?' }).getByRole('button', { name: 'Leave table', exact: true }).click();
        const reopen = a.getByRole('button', { name: 'Reopen 4-player Spades', exact: true });
        await expect(reopen).toBeVisible();
        await expect(a.getByRole('button', { name: 'Open 2-player Spades', exact: true })).toBeHidden();
        await reopen.click();
        await expect.poll(() => commands.map(({ state }) =>
            state?.match?.id && state.match.id !== matchId ? state.seat : null)).toEqual(['south', 'west', 'north', 'east']);
        for (const { state } of commands) {
            assert.equal(state.tableId, tableId);
            assert.ok(state.match?.id && state.match.id !== matchId);
        }
        const allHands = [];
        for (const page of players) {
            const hand = page.locator('[data-spades-card]');
            await expect(hand).toHaveCount(13);
            allHands.push(...await hand.evaluateAll(buttons => buttons.map(button => button.dataset.spadesCard)));
        }
        assert.equal(new Set(allHands).size, 52);
        const portrait = b.viewportSize();
        try {
            for (const height of [portrait.height, 661]) {
                await b.setViewportSize({ ...portrait, height });
                await expect(b.locator('[data-spades-hand]')).toBeInViewport({ ratio: 1 });
                await expectGameChatControl(b, send => expect(send).toBeInViewport({ ratio: 1 }));
            }
        } catch (error) {
            if (evidence) {
                await mkdir(evidence, { recursive: true });
                await b.screenshot({ path: join(evidence, `spades-${engine}-fit-failure.png`) });
            }
            throw error;
        } finally {
            await b.setViewportSize(portrait);
        }
        let audioBeforeTrick;
        if (media) {
            await joinSpadesCall(players);
            audioBeforeTrick = await Promise.all(players.map(page => packetCounts(page, 'audio')));
        }
        await b.getByLabel('Your bid').selectOption('0');
        await expect(b.locator('[data-spades-target]')).toHaveText('Partner yet to bid');
        await expect(b.locator('[data-spades-target]')).toBeVisible();
        await verifyCardLandscape(b, 'TurdSpades bid', { width: 667, height: 375 }, b.getByLabel('Your bid'), b.getByRole('button', { name: 'Place bid' }));
        if (pauseReconnect) {
            const cards = b.locator('[data-spades-card]');
            const hand = await cards.evaluateAll(buttons => buttons.map(button => button.dataset.spadesCard));
            const returnHand = await pauseReconnect();
            await expect(b.locator('[data-spades-status]')).toHaveText('Reconnecting to the table… Your hand is paused.');
            await expect(b.getByLabel('Your bid')).toBeDisabled();
            await expect(b.getByRole('button', { name: 'Place bid' })).toBeDisabled();
            assert.deepEqual(await cards.evaluateAll(buttons => buttons.map(button => button.dataset.spadesCard)), hand);
            returnHand();
            await expect(b.getByLabel('Your bid')).toBeEnabled();
            await expect(b.getByLabel('Your bid')).toHaveValue('0');
        }
        for (const page of [b, north]) await page.getByRole('button', { name: 'Place bid' }).click();
        const partnerBid = east.getByLabel('Your bid');
        await expect(partnerBid).toBeEnabled();
        const originalBid = await partnerBid.inputValue();
        await partnerBid.selectOption('1');
        await expect(east.locator('[data-spades-target]')).toHaveText('Team: 1 trick');
        await partnerBid.selectOption('4');
        await expect(east.locator('[data-spades-target]')).toHaveText('Team: 4 tricks');
        await partnerBid.selectOption(originalBid);
        for (const page of [east, a]) await page.getByRole('button', { name: 'Place bid' }).click();
        await expect(east.locator('[data-spades-target]')).toBeHidden();
        await expect(a.locator('[data-spades-trick]')).toContainText('West · Bid Nil · 0 tricks');
        const lead = b.locator('[data-spades-card]:enabled').first();
        await verifyCardLandscape(b, 'TurdSpades', { width: 667, height: 375 }, lead, b.locator('[data-spades-action="resign"]'));
        await lead.scrollIntoViewIfNeeded();
        const box = await lead.boundingBox();
        assert.ok(box?.width >= 44 && box?.height >= 44, 'phone-sized Spades card button');
        await b.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
        await expect(b.locator('[data-spades-card]')).toHaveCount(12);
        if (!media) {
            const ids = page => page.locator('[data-spades-card]').evaluateAll(buttons => buttons.map(button => button.dataset.spadesCard));
            const hand = await ids(b);
            const events = [];
            function observeReload(socket) {
                for (const type of ['framesent', 'framereceived']) socket.on(type, ({ payload }) => {
                    if (events.length >= 80) return;
                    try {
                        const { t, name, action, reason, state } = JSON.parse(payload.toString());
                        events.push({ type, t, name, action, reason, seat: state?.seat, cards: state?.match?.hand?.length });
                    } catch { /* Record only structured lobby and match frames. */ }
                });
                socket.on('close', () => events.push({ type: 'close' }));
            }
            b.on('websocket', observeReload);
            try {
                await b.reload();
                await b.locator('[data-enter]').click();
                await expect(b.locator('[data-connection]')).toHaveText('Connected');
                await expect(b.locator('[data-spades-card]')).toHaveCount(12);
            } catch (error) {
                if (evidence) await b.screenshot({ path: join(evidence, `spades-${engine}-reload-failure.png`) });
                console.error('Spades reload events:', JSON.stringify(events));
                throw error;
            } finally { b.off('websocket', observeReload); }
            assert.deepEqual(await ids(b), hand);
            await expect(b.getByRole('link', { name: 'Back to Rad Dad' })).toHaveCount(0);
        }
        for (const page of [north, east, a]) {
            await page.locator('[data-spades-card]:enabled').first().click();
            await expect(page.locator('[data-spades-card]')).toHaveCount(12);
        }
        await expect(a.locator('[data-spades-status]')).toContainText('won the last trick');
        await finishSpadesRound(players, commands);
        await b.locator('[data-spades-action="resign"]').click();
        await b.getByRole('dialog', { name: 'Resign for your team?' }).getByRole('button', { name: 'Resign', exact: true }).click();
        await expect(a.locator('[data-spades-status]')).toContainText('South + North win by resignation');
        await a.getByRole('button', { name: 'Request Spades rematch' }).click();
        const votes = east.locator('[data-spades-status]');
        await expect(votes).toContainText('1/4 ready');
        await b.getByRole('button', { name: 'Accept Spades rematch' }).click();
        await expect(votes).toContainText('2/4 ready');
        await north.getByRole('button', { name: 'Accept Spades rematch' }).click();
        await expect(votes).toContainText('3/4 ready');
        await east.getByRole('button', { name: 'Accept Spades rematch' }).click();
        await expect(b.locator('[data-spades-status]')).toContainText('Round 1 · Your bid');
        await expect(b.locator('[data-spades-card]')).toHaveCount(13);
        if (media) {
            for (const [index, page] of players.entries()) {
                await expect.poll(async () => (await packetCounts(page, 'audio'))
                    .map((count, peer) => count > audioBeforeTrick[index][peer])).toEqual([true, true, true]);
            }
            if (relay) {
                const stats = (await Promise.all(players.map(selectedPairStats))).flat();
                assert.equal(stats.length, 12);
                for (const sample of stats) {
                    assert.deepEqual(sample.candidates, ['relay', 'relay']);
                    assert.ok(sample.bytesSent > 0 && sample.bytesReceived > 0);
                }
                console.log('Selected loopback TURN pairs during four-player Spades:', JSON.stringify(stats));
            }
            for (const page of [east, north]) {
                await page.locator('[data-call-toggle]').click();
                await page.getByRole('button', { name: 'Leave call', exact: true }).click();
                assert.ok(await page.evaluate(() => window.testLocalTracks.every(track => track.readyState === 'ended')));
            }
            for (const page of [a, b]) {
                await expect(page.locator('[data-call-peers] li')).toHaveCount(1);
                await expectOriginalPeer(page);
            }
            console.log('Passed Chromium four-player Spades round and rematch during a shared call, all 12 audio paths, camera delivery to three peers and cleanup on leave.');
        }
        if (evidence) {
            await mkdir(evidence, { recursive: true });
            await a.screenshot({ path: join(evidence, `spades-${engine}-desktop.png`) });
            await b.screenshot({ path: join(evidence, `spades-${engine}-phone.png`) });
        }
        console.log(`Passed ${engine} TurdSpades four independent guests, bidding, a scored round, ${media ? 'same call during a game switch' : 'full reload mid-trick'}, and unanimous rematch.`);
        return north;
    }
    async function joinSpadesCall([host, west, north, east]) {
        for (const page of [north, east]) {
            await page.getByRole('button', { name: 'Room call', exact: true }).click();
            await page.getByRole('button', { name: 'Join call', exact: true }).click();
            await expect(page.locator('[data-call-toggle]')).toHaveText('Call joined');
            assert.deepEqual(await page.evaluate(() => window.testLocalTracks.map(track => track.kind)), []);
            await page.getByRole('button', { name: 'Unmute mic' }).click();
            await expect(page.getByRole('button', { name: 'Mute mic' })).toBeVisible();
        }
        for (const page of [host, west, north, east]) {
            await expect(page.locator('[data-call-peers] li')).toHaveCount(3);
            await expect.poll(async () => (await packetCounts(page, 'audio')).map(count => count > 5)).toEqual([true, true, true]);
        }
        await host.locator('[data-call-toggle]').click();
        await host.getByRole('button', { name: 'Allow room cameras' }).click();
        await east.getByLabel('I am 18 or older').check();
        await east.getByRole('button', { name: 'Turn camera on' }).click();
        for (const page of [host, west, north]) {
            await expect.poll(async () => (await packetCounts(page, 'video')).filter(count => count > 5).length).toBe(1);
        }
        await expectCameraBesideGame(host, host.locator('[data-spades-score="0"]'));
        if (evidence) await host.screenshot({ path: join(evidence, 'spades-desktop-with-call.png') });
        if (process.env.ARCADE_COMPARE_HOSTS === '1') await compareHostsDuringCall([host, west, north, east], [host, west, north]);
        await expect(west.locator('[data-spades-hand]')).toBeInViewport({ ratio: 1 });
        await west.locator('[data-call-toggle]').tap();
        await expect(west.getByRole('button', { name: 'Mute mic' })).toBeVisible();
        const hide = west.getByRole('button', { name: 'Hide call controls' });
        await expect(hide).toBeInViewport({ ratio: 1 });
        assert.ok((await hide.boundingBox()).height >= 44);
        if (evidence) await west.screenshot({ path: join(evidence, 'spades-phone-call-controls-fixed.png') });
        await hide.tap();
        await expect(west.locator('[data-spades-hand]')).toBeInViewport({ ratio: 1 });
        await expect(west.locator('[data-call-toggle]')).toHaveText('Call joined');
        await expect(west.locator('[data-call-toggle]')).toBeFocused();
        await west.locator('[data-call-toggle]').press('Enter');
        await expect(hide).toBeFocused();
        await hide.press('Escape');
        await expect(west.locator('[data-spades-hand]')).toBeInViewport({ ratio: 1 });
        await expectGameChatControl(west, send => expect(send).toBeInViewport());
        if (evidence) await west.screenshot({ path: join(evidence, 'spades-phone-call-dismissed.png') });
        for (const page of [host, north, east]) await page.locator('[data-call-toggle]').click();
    }
    async function playJack(a, b, spectator) {
        const before = media ? await packetCount(b, 'audio') : 0;
        const pauseReconnect = media && !relay ? await holdMatchReconnect(b, 'turdjack') : null;
        for (const page of [a, b, spectator]) {
            await page.getByRole('combobox', { name: 'Switch game' }).selectOption('turdjack');
        }
        const table = a.locator('[data-jack-table]');
        const privateCards = page => page.locator('[data-jack-hands] .jack-face');
        await a.getByRole('button', { name: 'Open Crapjack table' }).click();
        await b.getByRole('button', { name: 'Join Seat 2' }).click();
        await a.getByRole('button', { name: 'Start table' }).click();
        await fitDesktopCardTable(a, '[data-jack-table]');
        await expect(spectator.locator('[data-jack-status]')).toHaveText('Round 1 · Waiting for stakes · 0/2 ready');
        await expect(b.locator('[data-jack-bank]')).toHaveText('1000 play chips');
        await b.getByLabel('Play chips').selectOption('20');
        await a.getByRole('button', { name: 'Ready', exact: true }).click();
        await expect(b.locator('[data-jack-status]')).toHaveText('Round 1 · Choose a stake · 1/2 ready');
        await expect(a.locator('[data-jack-status]')).toHaveText('Round 1 · Waiting for stakes · 1/2 ready');
        await expect(b.getByLabel('Play chips')).toHaveValue('20');
        const ready = b.getByRole('button', { name: 'Ready', exact: true });
        await verifyCardLandscape(b, 'Crapjack 21', { width: 667, height: 375 }, b.getByLabel('Play chips'), ready);
        await ready.scrollIntoViewIfNeeded();
        const box = await ready.boundingBox();
        assert.ok(box?.width >= 44 && box?.height >= 44, 'phone-sized Crapjack Ready button');
        await b.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
        await expect(table).toHaveAttribute('data-phase', /^(play|insurance|settled)$/);
        for (const page of [a, b]) await expect(privateCards(page)).toHaveCount(2);
        await expect(spectator.locator('[data-jack-bank]')).toHaveText('Watching · hands are private');
        await expect(privateCards(spectator)).toHaveCount(0);
        if (await table.getAttribute('data-phase') !== 'settled') {
            await expect(spectator.locator('[data-jack-dealer] [aria-label="Hidden dealer card"]')).toBeVisible();
        }
        if (pauseReconnect) {
            const hand = await privateCards(b).allTextContents();
            const returnHand = await pauseReconnect();
            await expect(b.locator('[data-jack-status]')).toHaveText('Reconnecting to the table… Your hand is paused.');
            await expect(b.locator('[data-jack-table] button:visible:enabled')).toHaveCount(0);
            assert.deepEqual(await privateCards(b).allTextContents(), hand);
            returnHand();
            await expect(b.locator('[data-jack-status]')).not.toContainText('Reconnecting');
            assert.deepEqual(await privateCards(b).allTextContents(), hand);
        }
        if (!media) {
            const hand = await privateCards(b).allTextContents();
            await b.reload();
            await b.locator('[data-enter]').click();
            await expect(privateCards(b)).toHaveCount(2);
            assert.deepEqual(await privateCards(b).allTextContents(), hand);
            await expect(b.getByRole('link', { name: 'Back to Rad Dad' })).toHaveCount(0);
        }
        if (evidence) {
            await mkdir(evidence, { recursive: true });
            await a.screenshot({ path: join(evidence, `jack-${engine}-desktop.png`) });
            await b.screenshot({ path: join(evidence, `jack-${engine}-phone.png`) });
        }
        await expect(b.locator('[data-jack-hands]')).toBeInViewport({ ratio: 1 });
        await expectGameChatControl(b, send => expect(send).toBeInViewport({ ratio: 1 }));
        if (await table.getAttribute('data-phase') === 'insurance') {
            await a.getByRole('button', { name: 'Decline insurance' }).click();
            await expect(b.locator('[data-jack-players] li').first()).toContainText('Ready');
            await b.getByRole('button', { name: 'Decline insurance' }).click();
            await expect(table).toHaveAttribute('data-phase', /^(play|settled)$/);
        }
        const active = a.locator('[data-jack-players] [data-active="true"]');
        for (let index = 0; index < 2 && await table.getAttribute('data-phase') === 'play'; index++) {
            const label = await active.textContent();
            const page = label.startsWith('You') ? a : b;
            await page.getByRole('button', { name: 'Stand', exact: true }).click();
            await expect.poll(async () => (await active.allTextContents())[0]).not.toBe(label);
        }
        await expect(table).toHaveAttribute('data-phase', 'settled');
        await expect(spectator.locator('[data-jack-dealer] .jack-face').nth(1)).toBeVisible();
        await expect(spectator.locator('[data-jack-players] li').nth(1)).toContainText(/20 chips · (Win|Loss|Blackjack|Push)/);
        if (media) {
            await waitForPackets(b, 'audio', before);
            await expectOriginalPeer(b);
        }
        await a.getByRole('button', { name: 'Next round' }).click();
        await expect(b.locator('[data-jack-status]')).toContainText('Round 2');
        await a.getByRole('button', { name: 'End session' }).click();
        await a.getByRole('dialog', { name: 'End this session?' }).getByRole('button', { name: 'End session' }).click();
        await a.getByRole('button', { name: 'Request fresh session' }).click();
        await b.getByRole('button', { name: 'Accept fresh session' }).click();
        await expect(b.locator('[data-jack-status]')).toContainText('Round 1');
        await expect(b.locator('[data-jack-bank]')).toHaveText('1000 play chips');
        console.log(`Passed ${engine} Crapjack two independent players, touch wager, spectator privacy, settlement, ${media ? 'same call during a game switch' : 'full reload after the deal'}, and fresh session.`);
    }
    async function playTurdtris(a, b, spectator) {
        const before = media ? await packetCount(b, 'audio') : 0;
        const pauseReconnect = media && !relay ? await holdMatchReconnect(a, 'turdtris') : null;
        if (media) {
            await b.routeWebSocket(/\/beta\/arcade-turdtris-match$/, route => {
                const server = route.connectToServer();
                route.onMessage(message => {
                    const isInput = typeof message === 'string' && JSON.parse(message).action === 'input';
                    if (isInput) setTimeout(() => server.send(message), 220);
                    else server.send(message);
                });
            });
        }
        for (const page of [a, b, spectator]) {
            await page.getByRole('combobox', { name: 'Switch game' }).selectOption('turdtris');
        }
        const table = page => page.locator('[data-tris-match]');
        const score = page => page.locator('[data-tris-score]');
        const board = page => page.locator('[data-tris-playfield] canvas');
        await a.getByRole('button', { name: 'Open Turdtris race' }).click();
        const joinButton = b.getByRole('button', { name: 'Join Turdtris race' });
        await expect(joinButton).toBeEnabled();
        // The clocks start together. A slow host must not mask a missed
        // countdown on the phone, or make us sample it only after play starts.
        await Promise.all([
            joinButton.click(),
            expect(table(a)).toHaveAttribute('data-phase', 'countdown'),
            expect(table(b)).toHaveAttribute('data-phase', 'countdown'),
            ...[a, b].map(page => expect(page.locator('[data-tris-countdown]')).toBeVisible()),
        ]);
        assert.equal(await a.locator('[data-tris-preview]').textContent(), await b.locator('[data-tris-preview]').textContent());
        const preview = b.locator('[data-tris-preview]');
        await expect(preview).toContainText(/Hold .*Next /);
        await expect(preview.locator('canvas')).toBeVisible();
        await expect(spectator.locator('[data-tris-controls]')).toBeHidden();
        await expect(table(b)).toHaveAttribute('data-phase', 'play');
        await expect.poll(() => board(b).evaluate(canvas => {
            const bottom = Math.floor(canvas.height * .7);
            const pixels = canvas.getContext('2d').getImageData(0, bottom, canvas.width, canvas.height - bottom).data;
            for (let index = 0; index < pixels.length; index += 4) {
                if (pixels[index] === 165 && pixels[index + 1] === 255 && pixels[index + 2] === 241 && pixels[index + 3] === 255) return true;
            }
            return false;
        }), { message: 'Turdtris displays the high-contrast landing marker before input' }).toBe(true);
        await fitPortraitArena(b, 'Turdtris', board(b), b.locator('[data-tris-controls]'), 'width', 120);
        if (evidence) {
            await mkdir(evidence, { recursive: true });
            await b.screenshot({ path: join(evidence, `tris-${engine}-before-input.png`) });
        }
        await fitLandscape(b, b.locator('.tris-arena'), board(b), b.locator('[data-tris-controls]'));
        await expect(board(b)).toBeInViewport({ ratio: 1 });
        await expect(b.locator('[data-tris-controls]')).toBeInViewport({ ratio: 1 });
        const phoneViewport = b.viewportSize();
        try {
            for (const viewport of [{ width: 568, height: 320 }, { width: 320, height: 740 }]) {
                await b.setViewportSize(viewport);
                await b.locator('.tris-arena').evaluate(arena => arena.scrollIntoView({ block: 'center' }));
                const buttons = b.locator('[data-tris-controls] button');
                await expect(buttons).toHaveCount(7);
                const targets = await buttons.evaluateAll(buttons => buttons.map(button => {
                    const { x, y, width, height } = button.getBoundingClientRect();
                    const hit = document.elementFromPoint(x + width / 2, y + height / 2);
                    return { label: button.getAttribute('aria-label'), width, height, hit: button.contains(hit) };
                }));
                for (const { label, width, height, hit } of targets) {
                    assert.ok(width >= 44 && height >= 44 && hit,
                        `${viewport.width}×${viewport.height} Turdtris ${label} is a reachable 44px touch target`);
                }
                await expect(board(b)).toBeInViewport({ ratio: 1 });
                await expect(b.locator('[data-tris-controls]')).toBeInViewport({ ratio: 1 });
            }
        } finally {
            await b.setViewportSize(phoneViewport);
            await board(b).scrollIntoViewIfNeeded();
        }
        await expectGameChatControl(b, send => expect(send).toBeInViewport({ ratio: 1 }));
        assert.equal(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        if (pauseReconnect) {
            const returnBoard = await pauseReconnect();
            await expect(a.locator('[data-tris-status]')).toHaveText('Reconnecting · race clock keeps running');
            try {
                await expect(board(a)).toBeInViewport({ ratio: 1 });
            } catch (error) {
                if (evidence) await a.screenshot({ path: join(evidence, `tris-${engine}-fit-reconnect.png`) });
                throw error;
            }
            await expect(a.getByRole('button', { name: 'Hard drop' })).toBeDisabled();
            await board(a).press('Space');
            returnBoard();
            await expect(a.getByRole('button', { name: 'Hard drop' })).toBeEnabled();
            await expect(table(a)).toHaveAttribute('data-sequence', '0');
        }
        await board(a).focus();
        await a.keyboard.press('ArrowLeft');
        await a.keyboard.press('Space');
        await expect(score(a)).toContainText(/· [1-9]\d* pts/);
        await expect(a.locator('[data-tris-clock]')).toBeInViewport({ ratio: 1 });
        await expect(a.locator('[data-tris-controls]')).toBeInViewport({ ratio: 1 });
        const drop = b.getByRole('button', { name: 'Hard drop' });
        const box = await drop.boundingBox();
        assert.ok(box?.width >= 44 && box?.height >= 44, 'phone-sized Turdtris drop button');
        await b.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await b.mouse.down();
        await expect(table(b)).toHaveAttribute('data-sequence', '0');
        await b.mouse.move(box.x + box.width / 2, box.y - 12);
        await b.mouse.up();
        await expect(table(b)).toHaveAttribute('data-sequence', '0');
        await expect(score(b)).toContainText('0 pts');
        const accepted = media ? b.evaluate(async () => {
            // Record a paint before server acknowledgement while its frame is delayed.
            const canvas = document.querySelector('[data-tris-playfield] canvas');
            const before = canvas.toDataURL();
            const table = document.querySelector('[data-tris-match]');
            const sequence = table.dataset.sequence;
            const start = performance.now();
            while (performance.now() - start < 300) {
                await new Promise(requestAnimationFrame);
                if (table.dataset.sequence !== sequence) return false;
                if (canvas.toDataURL() !== before) return true;
            }
            return false;
        }) : null;
        await b.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
        if (accepted) assert.equal(await accepted, true, 'Turdtris paints locally before the delayed server acknowledgement');
        await expect(table(b)).toHaveAttribute('data-sequence', '1');
        await expect(score(b)).toContainText(/· [1-9]\d* pts/);
        if (media) {
            await waitForPackets(b, 'audio', before);
            await expectOriginalPeer(b);
        } else {
            const recorded = await score(b).textContent();
            await b.reload();
            await b.locator('[data-enter]').click();
            await expect(table(b)).toHaveAttribute('data-sequence', '1');
            await expect(score(b)).toHaveText(recorded);
            await expect(b.getByRole('link', { name: 'Back to Rad Dad' })).toHaveCount(0);
        }
        const hold = b.getByRole('button', { name: 'Hold piece', exact: true });
        await expect(hold).toBeEnabled();
        await hold.tap();
        await expect(hold).toBeDisabled();
        await expect(table(b)).toHaveAttribute('data-sequence', '2');
        await drop.tap();
        await expect(table(b)).toHaveAttribute('data-sequence', '3');
        await expect(hold).toBeEnabled();
        if (evidence) {
            await a.screenshot({ path: join(evidence, `tris-${engine}-desktop.png`) });
            await b.screenshot({ path: join(evidence, `tris-${engine}-phone.png`) });
        }
        await b.getByRole('button', { name: 'Leave race' }).click();
        await b.getByRole('dialog', { name: 'Leave this race?' }).getByRole('button', { name: 'Leave race' }).click();
        await expect(a.locator('[data-tris-status]')).toHaveText('You win · forfeit');
        await a.getByRole('button', { name: 'Request Turdtris rematch' }).click();
        await b.getByRole('button', { name: 'Accept Turdtris rematch' }).click();
        await expect(table(b)).toHaveAttribute('data-phase', 'countdown');
        await expect(table(b)).toHaveAttribute('data-sequence', '0');
        console.log(`Passed ${engine} Turdtris same countdown and bag, keyboard and 44px phone touch input, ${media ? 'local prediction with 220 ms input delay and the same call' : 'full reload mid-race'}, spectator and rematch.`);
    }
    async function playTurdomania(a, b, spectator) {
        const before = media ? await packetCount(b, 'audio') : 0;
        const pauseReconnect = media && !relay ? await holdMatchReconnect(a, 'turdomania') : null;
        if (media) {
            await b.routeWebSocket(/\/beta\/arcade-turdomania-match$/, route => {
                const server = route.connectToServer();
                route.onMessage(message => {
                    const pop = typeof message === 'string' && JSON.parse(message).action === 'pop';
                    if (pop) setTimeout(() => server.send(message), 220);
                    else server.send(message);
                });
            });
        }
        for (const page of [a, b, spectator]) {
            await page.getByRole('combobox', { name: 'Switch game' }).selectOption('turdomania');
        }
        const table = page => page.locator('[data-mania-match]');
        const board = page => page.getByRole('grid', { name: 'Your puzzle' });
        const tile = (page, id) => board(page).locator(`[data-mania-tile="${id}"]`);
        const current = page => board(page).getByRole('gridcell').evaluateAll(nodes => {
            const stacks = Array.from({ length: 6 }, () => []);
            for (const { dataset } of nodes) {
                stacks[Number(dataset.col)][Number(dataset.row)] = { id: Number(dataset.maniaTile), kind: Number(dataset.kind) };
            }
            return stacks.filter(stack => stack.length);
        });
        await a.getByRole('button', { name: 'Open Turdomania duel' }).click();
        const joinButton = b.getByRole('button', { name: 'Join Turdomania duel' });
        await expect(joinButton).toBeEnabled();
        // The clocks start together. A slow host must not mask a missed
        // countdown on the phone, or make us sample it only after play starts.
        await Promise.all([
            joinButton.click(),
            expect(table(a)).toHaveAttribute('data-phase', 'countdown'),
            expect(table(b)).toHaveAttribute('data-phase', 'countdown'),
        ]);
        const opening = await current(a);
        assert.deepEqual(await current(b), opening);
        const path = findDuelSolution(opening);
        assert.ok(path.length >= 5);
        await expect(spectator.getByRole('img', { name: 'Player 1 puzzle' }).locator('[data-mania-tile]')).toHaveCount(36);
        await expect(spectator.getByRole('img', { name: 'Player 2 puzzle' }).locator('[data-mania-tile]')).toHaveCount(36);
        await expect(spectator.getByRole('grid')).toHaveCount(0);
        await expect(table(b)).toHaveAttribute('data-phase', 'play');
        if (evidence) {
            await mkdir(evidence, { recursive: true });
            await b.screenshot({ path: join(evidence, `mania-${engine}-phone.png`) });
            await a.screenshot({ path: join(evidence, `mania-${engine}-desktop.png`) });
        }
        const maniaPhone = b.viewportSize();
        try {
            await b.setViewportSize({ width: 320, height: 568 });
            const compactTiles = await board(b).getByRole('gridcell').evaluateAll(cells => cells.map(cell => {
                const { x, y, width, height } = cell.getBoundingClientRect();
                return { width, height, reachable: cell.contains(document.elementFromPoint(x + width / 2, y + height / 2)) };
            }));
            assert.equal(compactTiles.length, 36);
            const unreachable = compactTiles.filter(({ width, height, reachable }) => width < 44 || height < 44 || !reachable);
            if (unreachable.length && evidence) {
                await b.screenshot({ path: join(evidence, `mania-${engine}-compact-fit-failure.png`) });
            }
            assert.equal(unreachable.length, 0,
                `all 36 tiles are reachable 44px tap targets on a compact portrait phone: ${JSON.stringify(unreachable[0])}`);
            await expect(board(b)).toBeInViewport({ ratio: 1 });
            await expect(b.locator('.mania-hud')).toBeInViewport({ ratio: 1 });
            if (evidence) await b.screenshot({ path: join(evidence, `mania-${engine}-compact-portrait.png`) });
        } finally {
            await b.setViewportSize(maniaPhone);
        }
        await fitLandscape(b, b.locator('.mania-playfield'), board(b), b.locator('[data-mania-clock]'));
        await expect(board(b)).toBeInViewport({ ratio: 1 });
        await expect(b.locator('[data-mania-clock]')).toBeInViewport({ ratio: 1 });
        await expectGameChatControl(b, send => expect(send).toBeInViewport({ ratio: 1 }));
        assert.equal(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        const first = tile(a, path[0]);
        if (pauseReconnect) {
            const returnPuzzle = await pauseReconnect();
            await expect(a.locator('[data-mania-status]')).toHaveText('Reconnecting · duel clock keeps running');
            await expect(board(a)).toBeInViewport({ ratio: 1 });
            await expect(first).toBeDisabled();
            await first.press('Enter');
            assert.deepEqual(await current(a), opening);
            returnPuzzle();
            await expect(first).toBeEnabled();
            await expect(table(a)).toHaveAttribute('data-move', '0');
        }
        await first.focus();
        const highlighted = await board(a).locator('.mania-group').evaluateAll(tiles => tiles.map(({ dataset }) => ({
            col: Number(dataset.col), row: Number(dataset.row), edges: dataset.groupEdges.split(' ').filter(Boolean)
        })));
        assert.ok(highlighted.length > 1, 'focusing a match previews the connected tiles');
        for (const { col, row, edges } of highlighted) {
            for (const [side, dx, dy] of [['top', 0, 1], ['right', 1, 0], ['bottom', 0, -1], ['left', -1, 0]]) {
                const joins = highlighted.some(tile => tile.col === col + dx && tile.row === row + dy);
                assert.equal(edges.includes(side), !joins, 'group preview lights only the exposed ' + side + ' edge');
            }
        }
        const row = Number(await first.getAttribute('data-row'));
        await a.keyboard.press(row === 5 ? 'ArrowDown' : 'ArrowUp');
        await expect(first).not.toBeFocused();
        await a.keyboard.press(row === 5 ? 'ArrowUp' : 'ArrowDown');
        await expect(first).toBeFocused();
        await a.keyboard.press('Enter');
        await expect(table(a)).toHaveAttribute('data-move', '1');
        await expect(a.locator('[data-mania-feedback]')).toHaveText(/^\+[1-9]\d* points$/);
        assert.deepEqual(await current(b), opening);
        const touch = tile(b, path[0]);
        const box = await touch.boundingBox();
        assert.ok(box?.width >= 44 && box?.height >= 44, 'phone-sized Turdomania tile');
        const prediction = media ? b.evaluate(async id => {
            const table = document.querySelector('[data-mania-match]');
            const target = document.querySelector('[data-mania-board="self"] [data-mania-tile="' + id + '"]');
            const start = performance.now();
            while (performance.now() - start < 350) {
                await new Promise(requestAnimationFrame);
                if (table.dataset.move !== '0') return false;
                if (!target.isConnected) return true;
            }
            return false;
        }, path[0]) : null;
        await b.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
        if (prediction) assert.equal(await prediction, true, 'the local tile disappears before the delayed server confirmation');
        await expect(table(b)).toHaveAttribute('data-move', '1');
        assert.deepEqual(await current(b), await current(a));
        if (!media) {
            const prior = await current(b);
            await b.reload();
            await b.locator('[data-enter]').click();
            await expect(table(b)).toHaveAttribute('data-move', '1');
            assert.deepEqual(await current(b), prior);
            await expect(b.getByRole('link', { name: 'Back to Rad Dad' })).toHaveCount(0);
        }
        for (const [move, id] of path.entries()) {
            if (!move) continue;
            await tile(a, id).click();
            await tile(b, id).click();
            await expect(table(a)).toHaveAttribute('data-move', String(move + 1));
            await expect(table(b)).toHaveAttribute('data-move', String(move + 1));
        }
        for (const page of [a, b, spectator]) {
            await expect(table(page)).toHaveAttribute('data-phase', 'finished');
            await expect(page.locator('[data-mania-status]')).toHaveText('Draw');
            await expect(page.getByText('Cleared', { exact: true })).toHaveCount(2);
        }
        if (media) {
            await waitForPackets(b, 'audio', before);
            await expectOriginalPeer(b);
        }
        await a.getByRole('button', { name: 'Request Turdomania rematch' }).click();
        await b.getByRole('button', { name: 'Accept Turdomania rematch' }).click();
        await expect(table(b)).toHaveAttribute('data-phase', 'countdown');
        await expect(table(b)).toHaveAttribute('data-move', '0');
        await expect(board(b).getByRole('gridcell')).toHaveCount(36);
        console.log(`Passed ${engine} Turdomania two complete puzzles, keyboard and 44px phone touch input, ${media ? 'local prediction with 220 ms input delay and the same call' : 'full reload mid-duel'}, spectator and rematch.`);
    }
    async function playTurdRush(a, b, spectator) {
        const before = media ? await packetCount(b, 'audio') : 0;
        const pauseReconnect = media && !relay ? await holdMatchReconnect(a, 'turdrush') : null;
        if (media) {
            await b.routeWebSocket(/\/beta\/arcade-turdrush-match$/, route => {
                const server = route.connectToServer();
                route.onMessage(message => {
                    const action = typeof message === 'string' && JSON.parse(message).action === 'input';
                    if (action) setTimeout(() => server.send(message), 220);
                    else server.send(message);
                });
            });
        }
        let opening;
        a.on('websocket', socket => {
            if (!socket.url().endsWith('/beta/arcade-turdrush-match')) return;
            socket.on('framereceived', ({ payload }) => {
                if (typeof payload !== 'string') return;
                const match = JSON.parse(payload).state?.match;
                if (match && !opening) opening = match;
            });
        });
        for (const page of [a, b, spectator]) {
            await page.getByRole('combobox', { name: 'Switch game' }).selectOption('turdrush');
        }
        const race = page => page.locator('[data-race-match]');
        const track = page => page.getByRole('region', { name: 'Turd Rush race track' });
        const clock = page => page.locator('[data-race-clock]');
        await a.getByRole('button', { name: 'Open Turd Rush race' }).click();
        // Both devices enter countdown together. Observe the host's 3D frames
        // immediately, even when checking the guest's layout takes several frames.
        // A slow host may already have adapted by the time WebKit finishes.
        async function checkGuestCountdown() {
            await expect(race(b)).toHaveAttribute('data-phase', 'countdown');
            await expect(clock(b)).toHaveText('0:45');
            await expect(clock(b)).toBeInViewport();
            await expect(race(b)).toHaveAttribute('data-renderer', '2d');
        }
        async function checkHostRenderer() {
            if (engine === 'chromium') {
                await expect(race(a)).toHaveAttribute('data-renderer', '3d');
                // Sample the host in one browser task chain. A driver round trip
                // between stalls can let a busy GPU adapt before the next stall
                // is injected. Leave the game's own frame scheduler untouched.
                const frames = await a.evaluate(() => new Promise((resolve, reject) => {
                    const match = document.querySelector('[data-race-match]');
                    const modes = [match.dataset.renderer];
                    let frame;
                    const timeout = setTimeout(() => {
                        cancelAnimationFrame(frame);
                        reject(new Error('Turd Rush did not schedule another frame'));
                    }, 5000);
                    function stall() {
                        const until = performance.now() + 200;
                        while (performance.now() < until) { /* Simulate a stalled frame. */ }
                        // The race already queued its next draw. Read the result
                        // immediately after that draw, before another slow frame.
                        frame = requestAnimationFrame(() => {
                            modes.push(match.dataset.renderer);
                            if (modes.length < 6 && modes.at(-1) === '3d') return stall();
                            clearTimeout(timeout);
                            resolve(modes);
                        });
                    }
                    stall();
                }));
                assert.deepEqual(frames.slice(0, 2), ['3d', '3d'], 'A single stalled frame must stay in 3D');
                assert.ok(frames.length >= 3 && frames.length <= 6, 'The race must receive one stall and up to four more');
                assert.equal(frames.at(-1), '2d', 'Repeated stalled frames must trigger the fallback');
                await expect(race(a)).toHaveAttribute('data-renderer', '2d');
            }
        }
        await Promise.all([
            b.getByRole('button', { name: 'Join Turd Rush race' }).click(),
            checkGuestCountdown(),
            checkHostRenderer()
        ]);
        await expect(spectator.locator('[data-race-controls]')).toBeHidden();
        await expect.poll(() => !!opening).toBe(true);
        const danger = unpackRushRacer(opening.runner).run.entities
            .find(entity => entity.at === 100 && entity.lane !== 1 && ['crate', 'beam', 'barrier'].includes(entity.kind)).lane;
        const direction = danger === 0 ? 'left' : 'right';
        // One live race, two devices. A host can focus the course while the
        // phone rotates. Neither player moves until both are ready.
        async function checkPhoneLayout() {
            const originalViewport = b.viewportSize();
            try {
                for (const viewport of [{ width: 375, height: 667 }, { width: 667, height: 375 }]) {
                    await b.setViewportSize(viewport);
                    await expect.poll(() => b.locator('[data-race-2d]').evaluate(canvas => {
                        const { width, height } = canvas.getBoundingClientRect();
                        return width > 0 && height > 0 && Math.abs(canvas.height - canvas.width * height / width) <= 1;
                    }), { message: '2D canvas matches the display at ' + viewport.width + '×' + viewport.height }).toBe(true);
                }
            } finally {
                await b.setViewportSize(originalViewport);
            }
            await fitPortraitArena(b, 'Turd-Rush', track(b), b.locator('[data-race-controls]'), 'height', 220);
            await fitLandscape(b, track(b), track(b), b.locator('[data-race-controls]'));
            await expect(track(b)).toBeInViewport({ ratio: 1 });
            await expect(b.locator('[data-race-controls]')).toBeInViewport({ ratio: 1 });
            await expectGameChatControl(b, send => expect(send).toBeInViewport({ ratio: 1 }));
            assert.equal(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
            await expect(race(b)).toHaveAttribute('data-phase', 'play');
            const control = b.getByRole('button', { name: 'Move ' + direction });
            const controlBox = await control.boundingBox();
            assert.ok(controlBox?.width >= 44 && controlBox.height >= 44, 'phone-sized Turd Rush control');
            return controlBox;
        }
        async function prepareKeyboard() {
            await track(a).focus();
            await expect(race(a)).toHaveAttribute('data-phase', 'play');
            if (pauseReconnect) {
                const returnTrack = await pauseReconnect();
                await expect(a.locator('[data-race-status]')).toHaveText('Reconnecting · the course keeps moving');
                await expect(track(a)).toBeInViewport({ ratio: 1 });
                await expect(a.getByRole('button', { name: 'Move left' })).toBeDisabled();
                await track(a).press('ArrowLeft');
                returnTrack();
                await expect(a.getByRole('button', { name: 'Move left' })).toBeEnabled();
                await expect(race(a)).toHaveAttribute('data-lane', '1');
                await expect(race(a)).toHaveAttribute('data-sequence', '0');
            }
            // Set up both devices before either player moves. WebKit can take
            // several frames to position a pointer on a moving WebGL course.
            await expect(a.locator('[data-race-leave]')).toBeVisible();
            await a.locator('[data-race-leave]').focus();
            await expect(a.locator('[data-race-leave]')).toBeFocused();
            await track(a).click();
            await expect(track(a)).toBeFocused();
        }
        const [controlBox] = await Promise.all([checkPhoneLayout(), prepareKeyboard()]);
        // The opening center trail is at 18, 30 and 42 m. If the phone moves
        // just before a pick and the keyboard just after, 99 m is not a draw.
        // Wait for the authoritative scoreboard on both seats before moving.
        await Promise.all(['a', 'b'].map(seat => expect(
            a.locator('[data-race-score="' + seat + '"]')).toContainText('3 picks')));
        const prediction = media ? b.evaluate(async expectedLane => {
            const table = document.querySelector('[data-race-match]');
            const start = performance.now();
            while (performance.now() - start < 400) {
                await new Promise(requestAnimationFrame);
                if (table.dataset.sequence !== '0') return false;
                if (table.dataset.lane === expectedLane) return true;
            }
            return false;
        }, String(danger)) : null;
        if (pageEngine(b) === 'chromium') {
            const connection = await b.context().newCDPSession(b);
            try {
                const box = await track(b).boundingBox();
                assert.ok(box);
                const x = box.x + box.width / 2, y = box.y + box.height * .66;
                await connection.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
                await connection.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (danger === 0 ? -75 : 75), y }] });
                await connection.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            } finally { await connection.detach(); }
        } else await b.touchscreen.tap(controlBox.x + controlBox.width / 2, controlBox.y + controlBox.height / 2);
        await expect(track(a)).toBeFocused();
        await a.keyboard.press(danger === 0 ? 'ArrowLeft' : 'ArrowRight');
        if (prediction) assert.equal(await prediction, true, 'native phone swipe moves locally before delayed confirmation');
        for (const page of [a, b]) {
            await expect(race(page)).toHaveAttribute('data-sequence', '1');
            await expect(race(page)).toHaveAttribute('data-lane', String(danger));
        }
        await expect.poll(async () => {
            const meters = await b.locator('[data-race-score] progress').evaluateAll(bars => bars.map(bar => bar.value));
            return meters[0] > 0 && meters[0] === meters[1];
        }).toBe(true);
        if (!media) {
            await b.reload();
            await b.locator('[data-enter]').click();
            await expect(race(b)).toHaveAttribute('data-sequence', '1');
            await expect(race(b)).toHaveAttribute('data-lane', String(danger));
            await expect(b.getByRole('link', { name: 'Back to Rad Dad' })).toHaveCount(0);
        }
        if (evidence) {
            await mkdir(evidence, { recursive: true });
            await a.screenshot({ path: join(evidence, `rush-${engine}-desktop.png`) });
            await b.screenshot({ path: join(evidence, `rush-${engine}-phone.png`) });
        }
        for (const page of [a, b, spectator]) {
            await expect(race(page)).toHaveAttribute('data-phase', 'finished', { timeout: 14000 });
            await expect(page.locator('[data-race-score="a"]')).toContainText(/99 m .*Out/);
            await expect(page.locator('[data-race-score="a"]')).toContainText('3 picks');
            await expect(page.locator('[data-race-score="b"]')).toContainText(/99 m .*Out/);
            await expect(page.locator('[data-race-score="b"]')).toContainText('3 picks');
            await expect(clock(page)).toHaveText(/^Final · 0:\d{2}$/);
            await expect(clock(page)).toHaveText(await clock(a).textContent());
            await expect(page.locator('[data-race-status]')).toHaveText('Draw · both runners out');
        }
        if (media) {
            await waitForPackets(b, 'audio', before);
            await expectOriginalPeer(b);
        }
        await a.getByRole('button', { name: 'Request Turd Rush rematch' }).click();
        await b.getByRole('button', { name: 'Accept Turd Rush rematch' }).click();
        await expect(race(b)).toHaveAttribute('data-phase', 'countdown');
        await expect(race(b)).toHaveAttribute('data-sequence', '0');
        console.log(`Passed ${engine} Turd Rush shared course and collision, keyboard, ${media ? 'native swipe with 220 ms delay and active call' : '44px phone touch and full reload'}, 2D fallback, spectator and rematch.`);
    }
    async function verifyBrickRaceFinish(a, b, spectator) {
        const pages = [a, b, spectator];
        const status = page => page.locator('[data-brick-status]');
        const match = page => page.locator('[data-brick-match]');
        const scoreboard = page => page.locator('[data-brick-score]').evaluateAll(rows => rows.map(row => ({
            seat: row.dataset.brickScore,
            bricks: row.children[1].textContent,
            score: row.children[2].textContent
        })));
        const audioBeforeWait = media ? await packetCount(b, 'audio') : 0;
        await showRoomChat(b);
        await a.locator('[data-text]').fill('Playing this brick race to the buzzer');
        await a.locator('[data-send]').click();
        await expect(b.locator('[data-buffer]')).toContainText('Playing this brick race to the buzzer');
        await backToGame(b);
        await expect(match(a)).toHaveAttribute('data-phase', 'finished', { timeout: 82000 });
        for (const page of pages) {
            await expect(match(page)).toHaveAttribute('data-phase', 'finished');
            await expect(page.locator('[data-brick-clock]')).toHaveText('Final');
        }
        const scores = await scoreboard(spectator);
        assert.deepEqual(scores.map(score => score.seat), ['a', 'b']);
        const [first, second] = scores;
        const lead = parseInt(first.bricks, 10) - parseInt(second.bricks, 10) || parseInt(first.score, 10) - parseInt(second.score, 10);
        const publicResult = await status(spectator).textContent();
        const [, reason] = publicResult.split(' · ');
        assert.ok(['time limit', 'wall cleared', 'out of balls'].includes(reason), publicResult);
        const labels = lead > 0 ? ['You win', 'Rival wins', 'Player 1 wins']
            : lead < 0 ? ['Rival wins', 'You win', 'Player 2 wins'] : ['Draw', 'Draw', 'Draw'];
        for (const [index, page] of pages.entries()) {
            await expect(status(page)).toHaveText(`${labels[index]} · ${reason}`);
            assert.deepEqual(await scoreboard(page), scores);
        }
        await expect(b.getByRole('button', { name: 'Request Turdanoid rematch' })).toBeInViewport({ ratio: 1 });
        await expect(spectator.getByRole('button', { name: /Turdanoid rematch/ })).toBeHidden();
        if (media) {
            await waitForPackets(b, 'audio', audioBeforeWait);
            await expectOriginalPeer(b);
        }
        if (evidence) await b.screenshot({ path: join(evidence, `brick-${engine}-natural-finish.png`) });
        console.log(`Passed ${engine} natural Turdanoid finish and matching player/spectator scores (${publicResult}).`);
    }
    async function playTurdanoid(a, b, spectator) {
        const before = media ? await packetCount(b, 'audio') : 0;
        const pauseReconnect = media && !relay ? await holdMatchReconnect(a, 'turdanoid') : null;
        const launchFrames = [], keyboardAxes = [];
        let sentServes = 0, confirmedKeyboard;
        function observeKeyboard(socket) {
            if (!new URL(socket.url()).pathname.endsWith('/arcade-turdanoid-match')) return;
            socket.on('framesent', ({ payload }) => {
                const frame = JSON.parse(payload.toString());
                if (frame.action === 'input') for (const [tick, action, value] of frame.inputs) {
                    if (action === 'axis') keyboardAxes.push({ tick, value, sequence: frame.sequence });
                }
            });
            socket.on('framereceived', ({ payload }) => {
                const runner = JSON.parse(payload.toString()).state?.match?.runner;
                if (runner) confirmedKeyboard = runner;
            });
        }
        a.on('websocket', observeKeyboard);
        function observeLaunch(socket) {
            if (!new URL(socket.url()).pathname.endsWith('/arcade-turdanoid-match')) return;
            for (const direction of ['framesent', 'framereceived']) socket.on(direction, ({ payload }) => {
                const { action, inputs, sequence, reason, state } = JSON.parse(payload.toString());
                const runner = state?.match?.runner;
                if (action !== 'input' && !reason && !runner) return;
                if (direction === 'framesent' && action === 'input') sentServes += inputs.filter(([, control]) => control === 'serve').length;
                launchFrames.push({ direction, action, inputs, sequence, reason,
                    at: state?.match?.at, tick: runner?.tick, confirmed: runner?.sequence, serves: runner?.run?.serves });
                if (launchFrames.length > 24) launchFrames.shift();
            });
        }
        b.on('websocket', observeLaunch);
        if (media) {
            const forceLateAim = process.env.ARCADE_BRICK_LATE_AIM === '1';
            let delayFirstAim = forceLateAim;
            await b.routeWebSocket(/\/beta\/arcade-turdanoid-match$/, route => {
                const server = route.connectToServer();
                let waitingForRejection = false;
                server.onMessage(message => {
                    if (waitingForRejection && typeof message === 'string' && JSON.parse(message).reason === 'late-input') {
                        waitingForRejection = false;
                    }
                    route.send(message);
                });
                route.onMessage(message => {
                    const frame = typeof message === 'string' ? JSON.parse(message) : null;
                    if (frame?.action !== 'input') return server.send(message);
                    if (delayFirstAim && frame.inputs?.some(([, action]) => action === 'aim')) {
                        delayFirstAim = false;
                        waitingForRejection = true;
                        setTimeout(() => server.send(message), 520);
                    } else if (forceLateAim) {
                        if (!waitingForRejection) server.send(message);
                    }
                    else setTimeout(() => server.send(message), 220);
                });
            });
        }
        for (const page of [a, b, spectator]) {
            await page.getByRole('combobox', { name: 'Switch game' }).selectOption('turdanoid');
        }
        const match = page => page.locator('[data-brick-match]');
        const board = page => page.getByRole('region', { name: 'Turdanoid playfield' });
        const serve = page => page.getByRole('button', { name: 'Launch ball' });
        const launchWait = page => page.locator('[data-brick-launch-wait]');
        await a.getByRole('button', { name: 'Open Turdanoid race' }).click();
        await b.getByRole('button', { name: 'Join Turdanoid race' }).click();
        await expect(match(b)).toHaveAttribute('data-phase', 'countdown');
        await expect(serve(b)).toBeDisabled();
        await expect(launchWait(b)).toHaveText('Launch is not active yet. The countdown is still running.');
        await expect(launchWait(spectator)).toBeHidden();
        await expect(board(spectator)).toBeVisible();
        await expect(serve(spectator)).toBeHidden();
        const brickPhone = b.viewportSize();
        try {
            await b.setViewportSize({ width: 320, height: 568 });
            const unused = await b.locator('.brick-race-layout').evaluate(layout => {
                const field = layout.querySelector('.brick-race-board').getBoundingClientRect();
                const rail = layout.querySelector('.brick-race-rail').getBoundingClientRect();
                return layout.clientWidth - field.width - rail.width - parseFloat(getComputedStyle(layout).columnGap);
            });
            assert.ok(unused <= 2, `the compact portrait court fills its track; ${unused}px unused`);
            await expect(board(b)).toBeInViewport({ ratio: 1 });
            await expect(serve(b)).toBeInViewport({ ratio: 1 });
            const compactLaunch = await serve(b).boundingBox();
            assert.ok(compactLaunch?.width >= 44 && compactLaunch.height >= 44, 'compact portrait Launch is a 44px touch target');
            const compactScores = await b.locator('[data-brick-score]').evaluateAll(cards => cards.map(card => {
                const bounds = card.getBoundingClientRect();
                return Array.from(card.querySelectorAll('.brick-race-progress, [data-brick-points], [data-brick-balls]'), metric => {
                    const range = card.ownerDocument.createRange();
                    range.selectNodeContents(metric);
                    const text = range.getBoundingClientRect();
                    const lineHeight = parseFloat(getComputedStyle(metric).lineHeight);
                    return text.width > 0 && text.left >= bounds.left && text.right <= bounds.right
                        && text.height <= lineHeight + 3;
                });
            }));
            assert.deepEqual(compactScores, [[true, true, true], [true, true, true]], 'all six compact score metrics fit on one line each');
            if (evidence) await b.screenshot({ path: join(evidence, `brick-${engine}-compact-portrait.png`) });
        } finally {
            await b.setViewportSize(brickPhone);
        }
        await fitLandscape(b, b.locator('.brick-race-layout'), board(b), serve(b));
        await expect(board(b)).toBeInViewport({ ratio: 1 });
        await expect(serve(b)).toBeInViewport({ ratio: 1 });
        await expectUncoveredControl(serve(b));
        await expectGameChatControl(b, send => expect(send).toBeInViewport({ ratio: 1 }));
        const field = await board(b).boundingBox(), launch = await serve(b).boundingBox();
        assert.ok(field && launch);
        assert.ok(launch.width >= 44 && launch.height >= 44, 'phone-sized Turdanoid Launch button');
        assert.ok(launch.x >= field.x + field.width, 'Launch button does not cover the playfield or paddle');
        assert.equal(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await expect(serve(b)).toBeEnabled();
        await expect(serve(a)).toBeEnabled();
        await expect(launchWait(b)).toBeHidden();
        if (pauseReconnect) {
            const returnBoard = await pauseReconnect();
            await expect(a.locator('[data-brick-status]')).toHaveText('Reconnecting · race clock keeps running');
            await expect(board(a)).toBeInViewport({ ratio: 1 });
            await expect(serve(a)).toBeDisabled();
            await board(a).press('Space');
            returnBoard();
            await expect(serve(a)).toBeEnabled();
            await expect(match(a)).toHaveAttribute('data-stuck', 'true');
            await expect(match(a)).toHaveAttribute('data-sequence', '0');
        }
        const x = field.x + field.width * .5, y = field.y + field.height * .85;
        const prediction = media && process.env.ARCADE_BRICK_LATE_AIM !== '1' ? b.evaluate(async () => {
            const table = document.querySelector('[data-brick-match]');
            const start = performance.now();
            while (performance.now() - start < 400) {
                await new Promise(requestAnimationFrame);
                if (table.dataset.sequence !== '0') return false;
                if (Number(table.dataset.paddle) > 250) return true;
            }
            return false;
        }) : null;
        if (pageEngine(b) === 'chromium') {
            const connection = await b.context().newCDPSession(b);
            try {
                await connection.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
                await connection.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + field.width * .075, y }] });
                await connection.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            } finally { await connection.detach(); }
        } else await b.touchscreen.tap(x + field.width * .075, y);
        try {
            if (prediction) assert.equal(await prediction, true, 'phone drag moves paddle before delayed server confirmation');
            await expect.poll(async () => Number(await match(b).getAttribute('data-paddle'))).toBeGreaterThan(260);
            await expect(match(b)).toHaveAttribute('data-stuck', 'true');
            await expect(match(b)).toHaveAttribute('data-sequence', /^[1-9]\d*$/);
            if (process.env.ARCADE_BRICK_LATE_AIM === '1') {
                assert.ok(launchFrames.some(frame => frame.reason === 'late-input'), 'the server rejected the delayed aim');
                await expect.poll(async () => Number(await match(b).getAttribute('data-paddle'))).toBeGreaterThan(260);
                console.log('Passed Turdanoid late phone aim resync and authoritative retry.');
            }
        } catch (error) {
            const feedback = await b.locator('[data-brick-error]').textContent();
            console.error('Turdanoid phone drag:', JSON.stringify({ feedback, launchFrames }));
            throw error;
        }
        await expect(a.locator('[data-brick-leave]')).toBeVisible();
        await a.locator('[data-brick-leave]').focus();
        await expect(a.locator('[data-brick-leave]')).toBeFocused();
        await board(a).click();
        await expect(board(a)).toBeFocused();
        await a.keyboard.down('ArrowRight');
        await expect.poll(async () => Number(await match(a).getAttribute('data-paddle'))).toBeGreaterThan(248);
        await a.keyboard.up('ArrowRight');
        if (evidence) {
            await a.screenshot({ path: join(evidence, `brick-${engine}-desktop.png`) });
            await b.screenshot({ path: join(evidence, `brick-${engine}-phone.png`) });
        }
        await a.keyboard.press('Space');
        await b.bringToFront();
        const sequenceBeforeLaunch = Number(await match(b).getAttribute('data-sequence'));
        await expect(serve(b)).toBeInViewport({ ratio: 1 });
        const launchEvents = await b.evaluateHandle(suppressClick => {
            const events = [], controller = new AbortController();
            for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click']) document.addEventListener(type, event => {
                const button = event.target.closest?.('[data-brick-serve]');
                events.push({ type, trusted: event.isTrusted, pointer: event.pointerType, onLaunch: !!button, disabled: button?.disabled });
                // Match the hosted Chromium trace where only native touch pointer events reached Launch.
                if (button && type === 'click' && suppressClick) event.stopImmediatePropagation();
            }, { capture: true, signal: controller.signal });
            return { events, controller };
        }, pageEngine(b) === 'chromium');
        try {
            await serve(b).tap();
            const events = await launchEvents.evaluate(trace => trace.events);
            assert.ok(events.some(event => event.type === 'pointerup' && event.trusted && event.pointer === 'touch' && event.onLaunch));
            await expect(match(b)).toHaveAttribute('data-stuck', 'false');
            await expect.poll(async () => Number(await match(b).getAttribute('data-sequence'))).toBeGreaterThan(sequenceBeforeLaunch);
            await expect.poll(() => launchFrames.some(frame => frame.serves === 1)).toBe(true);
            assert.equal(sentServes, 1, 'one phone tap produces one serve command');
        } catch (error) {
            const events = await launchEvents.evaluate(trace => trace.events);
            const feedback = await b.locator('[data-brick-error]').textContent();
            console.error('Turdanoid phone launch', JSON.stringify({ sequenceBeforeLaunch, events, feedback, launchFrames }));
            if (evidence) await b.screenshot({ path: join(evidence, `brick-${engine}-launch-failure.png`) });
            throw error;
        } finally {
            b.off('websocket', observeLaunch);
            await launchEvents.evaluate(trace => trace.controller.abort());
            await launchEvents.dispose();
        }
        for (const page of [a, b, spectator]) {
            for (const seat of ['a', 'b']) {
                await expect(page.locator(`[data-brick-score="${seat}"]`)).toContainText(/[1-9]\d* pts/);
            }
        }
        if (evidence) {
            // Both balls are in play and both players have scored.
            await a.screenshot({ path: join(evidence, `brick-${engine}-active-desktop.png`) });
            await b.screenshot({ path: join(evidence, `brick-${engine}-active-phone.png`) });
        }
        if (!media) {
            const sequence = await match(b).getAttribute('data-sequence');
            await b.reload();
            await b.locator('[data-enter]').click();
            await expect(match(b)).toHaveAttribute('data-sequence', sequence);
            await expect(b.locator('[data-brick-score="b"]')).toContainText(/[1-9]\d* pts/);
            await expect(b.getByRole('link', { name: 'Back to Rad Dad' })).toHaveCount(0);
        }
        if (naturalBrickRace) await verifyBrickRaceFinish(a, b, spectator);
        else {
            await b.getByRole('button', { name: 'Leave race' }).click();
            await b.getByRole('dialog', { name: 'Leave this race?' }).getByRole('button', { name: 'Leave race' }).click();
            await expect(a.locator('[data-brick-status]')).toHaveText('You win · forfeit');
        }
        await a.getByRole('button', { name: 'Request Turdanoid rematch' }).click();
        await b.getByRole('button', { name: 'Accept Turdanoid rematch' }).click();
        await expect(match(b)).toHaveAttribute('data-phase', 'countdown');
        await expect(match(b)).toHaveAttribute('data-sequence', '0');
        await expect(launchWait(b)).toHaveText('Launch is not active yet. The countdown is still running.');
        await expect(serve(a)).toBeEnabled();
        await expect(launchWait(b)).toBeHidden();
        await expect(match(b)).toHaveAttribute('data-stuck', 'true');
        const beforeBallTap = Number(await match(b).getAttribute('data-sequence'));
        const ballTap = await board(b).evaluate(element => {
            const canvas = element.querySelector('canvas');
            const rect = element.getBoundingClientRect();
            const paddle = Number(element.closest('[data-brick-match]').dataset.paddle);
            return {
                x: rect.left + (paddle / canvas.width) * rect.width,
                y: rect.top + ((canvas.height - 32) / canvas.height) * rect.height
            };
        });
        await b.touchscreen.tap(ballTap.x, ballTap.y);
        await expect(match(b)).toHaveAttribute('data-stuck', 'false');
        await expect.poll(async () => Number(await match(b).getAttribute('data-sequence'))).toBeGreaterThan(beforeBallTap);
        const axesAt = keyboardAxes.length;
        await board(a).evaluate(element => {
            // Put one launch and seven axis changes in the same render frame.
            // The last release arrives when the unsent input buffer is full.
            for (const [type, key] of [
                ['keydown', ' '], ['keydown', 'ArrowLeft'], ['keydown', 'ArrowRight'], ['keyup', 'ArrowLeft'],
                ['keydown', 'ArrowLeft'], ['keyup', 'ArrowRight'], ['keydown', 'ArrowRight'],
                ['keyup', 'ArrowLeft'], ['keyup', 'ArrowRight']
            ]) element.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true }));
        });
        await expect.poll(() => {
            const final = keyboardAxes.length > axesAt ? keyboardAxes.at(-1) : null;
            return final?.value === 0 && confirmedKeyboard?.sequence >= final.sequence &&
                confirmedKeyboard.tick >= final.tick && confirmedKeyboard.run.axis === 0;
        }, { message: 'Turdanoid confirms the final keyboard release after the input burst' }).toBe(true);
        a.off('websocket', observeKeyboard);
        if (media) {
            await waitForPackets(b, 'audio', before);
            await expectOriginalPeer(b);
        }
        console.log(`Passed ${engine} Turdanoid same wall, keyboard launch, ${media ? 'native phone drag with 220 ms delay and active call' : 'native phone tap and full reload'}, visible paddle and Launch, both scores, spectator and rematch.`);
    }
    async function verifyGuestEntrances() {
        await verifyGameNightEntry();
        await verifyPrivateSiteEntry();
    }
    async function verifySpadesWatchInvitation(brand) {
        const desktop = { width: 1440, height: 900 }, phone = { width: 390, height: 844 };
        const host = await guest(brand, 'FullTableHost', desktop, false, origin + '/beta/?game-night=1&via=' + brand);
        await host.getByRole('button', { name: 'Start Game Night', exact: true }).click();
        let confirmOpen;
        await host.routeWebSocket(url => url.pathname === '/beta/arcade-turdspades-match', route => {
            const server = route.connectToServer();
            server.onMessage(message => {
                const frame = JSON.parse(message);
                if (isMatchView(frame) && frame.state?.waiting && frame.state.occupied?.length === 1 && !confirmOpen) {
                    confirmOpen = () => route.send(message);
                    return;
                }
                route.send(message);
            });
        });
        await host.getByRole('combobox', { name: 'Switch game' }).selectOption('turdspades');
        await host.getByRole('button', { name: 'Open 4-player Spades' }).click();
        await expect.poll(() => typeof confirmOpen).toBe('function');
        await host.getByRole('button', { name: 'Invite players', exact: true }).click();
        const picker = host.locator('[data-invite-dialog]');
        const cancel = picker.getByRole('button', { name: 'Cancel', exact: true });
        await expect(picker.getByText('Open a game with a free seat to invite a friend.')).toBeVisible();
        await expect(cancel).toBeFocused();
        confirmOpen();
        await expect(picker.getByRole('button', { name: 'Invite a friend to TurdSpades', exact: true })).toBeVisible();
        await expect(cancel).toBeFocused();
        await cancel.click();
        const players = [host];
        for (const [index, seat] of ['West','North','East'].entries()) {
            const link = await shareGameNightLink(host, desktop, brand + '-seat-' + seat.toLowerCase());
            const context = await browser.newContext({ viewport: phone, hasTouch: true, ignoreHTTPSErrors: true });
            const player = await context.newPage();
            await openGameNightLink(player, link);
            await player.getByRole('button', { name: 'Join game', exact: true }).tap();
            players.push(player);
            if (index < 2) await expect(host.locator('[data-spades-status]')).toContainText((index + 2) + '/4 seated');
        }
        for (const player of players) await expect(player.locator('[data-spades-card]')).toHaveCount(13);
        await host.evaluate(() => {
            Object.defineProperty(navigator, 'share', { configurable: true, value: async ({ url }) => { window.testWatchLink = url; } });
        });
        await host.getByRole('button', { name: 'Invite players', exact: true }).click();
        const watchInvite = host.getByRole('button', { name: 'Invite a friend to watch' });
        await expect(watchInvite).toBeFocused();
        await captureArcadeInvite(host, desktop, brand + '-watch-picker');
        await watchInvite.click();
        await expect(host.locator('[data-game-invite-link-status]')).toHaveText('This link lets one friend watch this table.');
        await host.getByRole('button', { name: 'Share invite', exact: true }).click();
        const link = new URL(await host.evaluate(() => window.testWatchLink));
        const extra = await browser.newContext({ viewport: phone, hasTouch: true, ignoreHTTPSErrors: true });
        const page = await extra.newPage();
        const read = watchCardMatch(page, 'turdspades');
        let upstream;
        const rejections = [];
        await page.routeWebSocket(url => url.pathname === '/beta/arcade-turdspades-match', route => {
            upstream = route.connectToServer();
            upstream.onMessage(message => {
                const frame = JSON.parse(message);
                if (frame.t === 'match-error') rejections.push(frame.reason);
                route.send(message);
            });
        });
        await openGameNightLink(page, link);
        const watch = page.getByRole('button', { name: 'Watch game', exact: true });
        await expect(watch).toBeVisible();
        await expect(watch).toHaveAccessibleDescription(/By choosing Watch game/);
        const expires = page.locator('[data-guest-expiry] time');
        await expect(expires).toBeVisible();
        assert.ok(Date.parse(await expires.getAttribute('datetime')) > Date.now());
        await captureArcadeInvite(page, phone, brand + '-watch-consent');
        await watch.tap();
        await expect(page.locator('[data-spades-table]')).toHaveAttribute('data-phase', 'bid');
        await expect(page.locator('[data-spades-hand-label]')).toBeVisible();
        await expect(page.locator('[data-spades-hand-label]')).toHaveText('Watching · hands are private');
        await expect(page.getByText('Discord calls are unavailable in this session. You can still watch and chat.')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Place bid' })).toBeHidden();
        await expect(page.locator('[data-spades-card]')).toHaveCount(0);
        await expect.poll(() => read()?.watchOnly).toBe(true);
        assert.ok(!read().seat);
        assert.deepEqual(read().match.hand, []);
        assert.equal(read().match.canBid, false);
        const before = read().match;
        upstream.send(JSON.stringify({ version: 1, action: 'join', id: before.id, seat: 'next' }));
        upstream.send(JSON.stringify({ version: 1, action: 'bid', id: before.id, revision: before.revision, bid: 1 }));
        await expect.poll(() => rejections).toEqual(['unavailable', 'unavailable']);
        assert.equal(read().match.revision, before.revision);
        await players[1].getByLabel('Your bid').selectOption('1');
        await players[1].getByRole('button', { name: 'Place bid' }).tap();
        await expect(page.locator('[data-spades-trick]')).toContainText('West · Bid 1 · 0 tricks');
        await captureArcadeInvite(page, phone, brand + '-watch-live');
        // A room disconnect redacts the table for an observer until everyone
        // is present again. A reconnect must restore the same read-only view.
        const eastUrl = new URL(players[3].url());
        await players[3].goto('about:blank');
        await expect(page.locator('[data-spades-status]')).toHaveText(
            'Waiting for the table to become visible. You can stay here.');
        await expect(page.locator('[data-spades-table]')).toBeHidden();
        await page.reload();
        await expect(page.locator('[data-game-guest-connecting] [role="status"]')).toHaveText(
            'Waiting for the table to become visible. You can stay here.');
        await players[3].goto(origin + eastUrl.pathname + eastUrl.search);
        await expect(players[3].locator('[data-spades-card]')).toHaveCount(13);
        await expect(page.locator('[data-spades-hand-label]')).toBeVisible();
        await expect(page.locator('[data-spades-trick]')).toContainText('West · Bid 1 · 0 tricks');
        assert.equal(read().match.id, before.id);
        assert.equal(read().watchOnly, true);
        assert.deepEqual(read().match.hand, []);
        const passKey = await page.evaluate(() => 'gn:pass:' + window.HangoutBootstrap.gameGuest.tableId);
        const originalPass = await page.evaluate(key => localStorage.getItem(key), passKey);
        assert.match(originalPass, /^[a-f0-9]{64}$/);
        await page.evaluate(key => localStorage.setItem(key, '0'.repeat(64)), passKey);
        await page.reload();
        await expect(page.locator('[data-spades-hand-label]')).toBeVisible();
        await expect(page.locator('[data-spades-trick]')).toContainText('West · Bid 1 · 0 tricks');
        assert.equal(await page.evaluate(key => localStorage.getItem(key), passKey), null);
        await page.evaluate(({ key, pass }) => localStorage.setItem(key, pass), { key: passKey, pass: originalPass });
        for (const player of players) await expect(player.locator('[data-spades-card]')).toHaveCount(13);
        const previousMatch = read().match.id;
        await players[1].locator('[data-spades-action="resign"]').tap();
        await players[1].getByRole('dialog', { name: 'Resign for your team?' })
            .getByRole('button', { name: 'Resign', exact: true }).tap();
        await expect(page.locator('[data-spades-status]')).toContainText('win by resignation');
        await expect(page.getByRole('button', { name: /Spades rematch|Start rematch now|Start now/ })).toBeHidden();
        await host.getByRole('button', { name: 'Request Spades rematch' }).click();
        for (const player of players.slice(1)) await player.getByRole('button', { name: 'Accept Spades rematch' }).tap();
        await expect.poll(() => read()?.match?.id === previousMatch ? null : read()?.match?.id).toBeTruthy();
        await expect(page.locator('[data-spades-table]')).toHaveAttribute('data-phase', 'bid');
        await expect(page.locator('[data-spades-card]')).toHaveCount(0);
        assert.equal(read().watchOnly, true);
        assert.ok(!read().seat);
        assert.deepEqual(read().match.hand, []);
        for (const player of players) await expect(player.locator('[data-spades-card]')).toHaveCount(13);
        await extra.clearCookies();
        await page.reload();
        await expect(page.locator('[data-spades-hand-label]')).toBeVisible();
        await expect(page.locator('[data-spades-trick]')).toContainText('West · No bid yet');
        await host.locator('[data-spades-action="leave"]').click();
        await host.getByRole('dialog', { name: 'Leave this table?' }).getByRole('button', { name: 'Leave table', exact: true }).click();
        await host.getByRole('button', { name: 'Reopen 4-player Spades', exact: true }).click();
        await expect(page.locator('[data-spades-table]')).toHaveAttribute('data-phase', 'bid');
        await expect(page.locator('[data-spades-hand-label]')).toBeVisible();
        await expect(page.locator('[data-spades-trick]')).toContainText('West · No bid yet');
        await expect(page.locator('[data-spades-card]')).toHaveCount(0);
        await players[1].locator('[data-spades-action="resign"]').tap();
        await players[1].getByRole('dialog', { name: 'Resign for your team?' })
            .getByRole('button', { name: 'Resign', exact: true }).tap();
        await players[1].locator('[data-spades-action="leave"]').tap();
        const release = players[1].getByRole('dialog', { name: 'Leave this table?' });
        await expect(release).toContainText('You’ll free your seat. The table stays open.');
        await release.getByRole('button', { name: 'Leave table', exact: true }).tap();
        await expect(page.locator('[data-spades-status]')).toHaveText(
            /^3\/4 seated.*Stay here to watch when the next hand starts\.$/);
        await expect(page.getByRole('button', { name: /^Join / })).toHaveCount(0);
        const lobbyAddress = new URL(page.url());
        await (await revealRoomLeave(page)).tap();
        await expect(page.locator('[data-session-reason]')).toHaveText('You left Game Night. Ask your host for a fresh invitation.');
        assert.equal((await extra.request.get(origin + '/beta/state' + lobbyAddress.search)).status(), 401);
        await page.reload();
        await expect(page.locator('[data-spades-table]')).toBeHidden();
        await expect(host.locator('[data-spades-status]')).toContainText('3/4 seated');
        await extra.close();
        console.log(`Passed ${engine} ${brand} full Spades table watch link, read-only commands, rematch, table pass, host reopen and Leave.`);
    }
    try {
        if (options.guestBrowser) {
            phoneBrowser = await launch(options.guestBrowser);
            console.log(`Mixed browser fixture: desktop ${engine} ${browser.version()}, touch guest ${options.guestBrowser} ${phoneBrowser.version()}.`);
        }
        if (process.env.ARCADE_GUEST_HOST_AWAY) {
            await verifyHostAwayInvitation(process.env.ARCADE_GUEST_HOST_AWAY);
            assert.deepEqual(errors, []);
            return;
        }
        if (process.env.ARCADE_SPADES_WATCH_BRAND) {
            const brand = process.env.ARCADE_SPADES_WATCH_BRAND;
            assert.ok(['stalemate', 'rad-dad'].includes(brand));
            await verifySpadesWatchInvitation(brand);
            assert.deepEqual(errors, []);
            return;
        }
        if (process.env.ARCADE_GUEST_TABLE_ISOLATION_ONLY === '1') {
            await verifyGuestTableIsolation();
            assert.deepEqual(errors, []);
            return;
        }
        if (process.env.ARCADE_GUEST_RECOVERY_ONLY === '1') {
            await verifyGuestEntrances();
            assert.deepEqual(errors, []);
            return;
        }
        if (process.env.ARCADE_BRICK_DRAG_ONLY === '1') {
            const host = await guest('stalemate', 'ChessHost', { width: 1440, height: 900 });
            const player = await guest('rad-dad', 'ChessGuest', { width: 390, height: 844 }, true);
            const watcher = await guest('stalemate', 'BrickDragWatcher', { width: 1280, height: 900 });
            await host.getByRole('button', { name: 'Multiplayer', exact: true }).click();
            await inviteToGame(host, player, 'ChessGuest');
            await inviteToGame(host, watcher, 'BrickDragWatcher');
            if (media) await joinCalls(host, player);
            await playTurdanoid(host, player, watcher);
            assert.deepEqual(errors, []);
            return;
        }
        if (options.webJamShare) {
            await verifyWebJamShare();
            assert.deepEqual(errors, []);
            console.log('Passed prepared Game Night invitation and trusted WebJam share.');
            return;
        }
        if (options.siteGuest) {
            await verifyBrandGuestEntry(options.siteGuest);
            assert.deepEqual(errors, []);
            return;
        }
        if (mixed) {
            await verifyMixedVersions(mixed);
            assert.deepEqual(errors, []);
            return;
        }
        const a = await guest('stalemate', 'ChessHost', { width: 1280, height: 900 });
        await expect(a.locator('[data-entry-return][href]')).toHaveCount(0);
        const b = await guest('rad-dad', 'ChessGuest', { width: 375, height: 667 }, true);
        if (options.guestBrowser) {
            assert.equal(pageEngine(a), engine);
            assert.equal(pageEngine(b), options.guestBrowser);
        }
        await a.getByRole('button', { name: 'Multiplayer', exact: true }).click();
        await inviteToGame(a, b, 'ChessGuest');
        await expect(b.getByRole('combobox', { name: 'Switch game', exact: true })).toBeVisible();
        await expect(b.locator('[data-game-arcade-external]')).not.toHaveAttribute('href', /./);
        for (const page of [a, b]) {
            await page.getByRole('combobox', { name: 'Switch game' }).selectOption('chess');
        }
        await a.getByRole('button', { name: 'Open Chess match' }).click();
        await b.getByRole('button', { name: 'Join as Black' }).click();
        await expect(a.locator('[data-chess-status]')).toHaveText('You’re White · Your turn');
        await fit(a, 'desktop');
        const phoneChessboard = b.locator('.arcade-chess-board');
        await fitLandscape(b, phoneChessboard, phoneChessboard);
        await fit(b, 'phone');
        for (const [page, square, file] of [[a, 'a1', 'a'], [b, 'h8', 'h']]) {
            const cell = page.locator(`[data-square="${square}"]`);
            await expect(cell.locator('.arcade-chess-coordinate.file')).toHaveText(file);
            await expect(cell.locator('.arcade-chess-coordinate.rank')).toHaveText(square[1]);
        }
        await moveByKeyboard(a, 'e2', 'ArrowUp', 2);
        await expect(b.getByRole('button', { name: 'e4, White pawn' })).toBeAttached();
        await tapSquare(b, 'e7');
        await tapSquare(b, 'e5');
        await expect(a.getByRole('button', { name: 'e5, Black pawn' })).toBeAttached();
        await showRoomChat(b);
        await b.locator('[data-text]').fill('Good game from Rad Dad');
        await b.locator('[data-send]').click();
        await expect(a.locator('[data-buffer]')).toContainText('Good game from Rad Dad');
        await backToGame(b);
        await expect(b.locator('[data-chess-status]')).toHaveText('You’re Black · White to move');
        await expect(b.getByRole('button', { name: 'e5, Black pawn' })).toBeVisible();
        await b.reload();
        await expect(b.getByLabel('Your nick')).toHaveValue('ChessGuest');
        await b.locator('[data-enter]').click();
        await expect(b.locator('[data-chess-status]')).toHaveText('You’re Black · White to move');
        await expect(b.getByRole('button', { name: 'e5, Black pawn' })).toBeVisible();
        await expect(a.getByRole('button', { name: 'e5, Black pawn' })).toBeVisible();
        await expect(b.getByRole('link', { name: 'Back to Rad Dad' })).toHaveCount(0);
        await showRoomChat(b);
        await expect(b.locator('[data-buffer]')).not.toContainText('Good game from Rad Dad');
        await backToGame(b);
        if (media) await joinCalls(a, b);
        else await expect(b.locator('[data-call-toggle]')).toBeHidden();
        const beforeSwitch = media ? await packetCount(b, 'audio') : 0;
        await b.getByRole('combobox', { name: 'Switch game' }).selectOption('crapeights');
        await expect(b.locator('.arcade-eights')).toHaveAttribute('open', '');
        await expect(b.locator('.arcade-chess')).not.toHaveAttribute('open', '');
        await b.getByRole('combobox', { name: 'Switch game' }).selectOption('chess');
        await expect(b.getByRole('button', { name: 'e5, Black pawn' })).toBeVisible();
        await expect(b.locator('.arcade-eights')).not.toHaveAttribute('open', '');
        if (media) {
            await expect(b.locator('[data-call-toggle]')).toHaveText('Call joined');
            await waitForPackets(b, 'audio', beforeSwitch);
            await expectOriginalPeer(b);
        }
        await showRoomChat(b);
        await b.locator('[data-text]').fill('Back at the same board');
        await b.locator('[data-send]').click();
        await expect(a.locator('[data-buffer]')).toContainText('Back at the same board');
        await backToGame(b);
        await expect(b.getByRole('button', { name: 'e5, Black pawn' })).toBeVisible();
        await a.getByRole('button', { name: 'Offer draw', exact: true }).click();
        await b.getByRole('button', { name: 'Accept draw', exact: true }).click();
        await expect(a.locator('[data-chess-status]')).toContainText('Draw by agreement');
        await a.getByRole('button', { name: 'Request rematch' }).click();
        await b.getByRole('button', { name: 'Accept rematch' }).click();
        await expect(b.locator('[data-chess-status]')).toHaveText('You’re Black · White to move');
        await expect(b.getByRole('button', { name: 'e2, White pawn' })).toBeAttached();
        await fit(a, 'desktop-rematch');
        await fit(b, 'phone-rematch');
        assert.equal(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        if (evidence) {
            await mkdir(evidence, { recursive: true });
            await a.screenshot({ path: join(evidence, `chess-${engine}-desktop.png`) });
            await b.screenshot({ path: join(evidence, `chess-${engine}-phone.png`) });
        }
        await b.setViewportSize({ width: 390, height: 844 });
        await fit(b, 'phone-tall');
        await b.setViewportSize({ width: 375, height: 667 });
        await verifyChessDrawClaim(a, b);
        await playChessCheckmate(b, a);
        await playEights(a, b);
        await playRummy(a, b);
        const spectator = await playSpades(a, b);
        await playJack(a, b, spectator);
        await playTurdtris(a, b, spectator);
        await playTurdomania(a, b, spectator);
        await playTurdRush(a, b, spectator);
        await playTurdanoid(a, b, spectator);
        if (relay) {
            const stats = (await Promise.all([selectedPairStats(a), selectedPairStats(b)])).flat();
            assert.equal(stats.length, 2);
            for (const sample of stats) {
                assert.deepEqual(sample.candidates, ['relay', 'relay']);
                assert.ok(sample.bytesReceived > 0 && sample.bytesSent > 0);
            }
            console.log('Selected loopback relay pair after all nine arcade journeys:', JSON.stringify(stats));
        }
        if (media) {
            const beforeReport = await packetCount(b, 'audio');
            await b.locator('[data-call-toggle]').tap();
            const flag = b.getByRole('button', { name: 'Report ChessHost from this call' });
            const hitArea = await flag.boundingBox();
            assert.ok(hitArea?.height >= 44);
            await flag.tap();
            const report = b.getByRole('dialog', { name: 'Report call participant' });
            await report.getByRole('button', { name: 'Cancel' }).tap();
            await expect(flag).toBeFocused();
            await flag.tap();
            const preservedFocus = await report.getByRole('button', { name: 'Cancel' }).evaluate(cancel => new Promise(resolve => {
                const dialog = cancel.closest('dialog');
                const leave = document.querySelector('[data-leave]');
                dialog.addEventListener('close', () => resolve(document.activeElement === leave), { once: true });
                cancel.click();
                // The compact layout puts Leave in a disclosure. Open it in
                // this same task, before the browser delivers dialog.close.
                const menu = leave.closest('[data-game-room-options]');
                if (menu && !menu.open) menu.querySelector('summary').click();
                leave.focus();
            }));
            assert.equal(preservedFocus, true, 'the queued dialog close event respects a later focus change');
            await flag.tap();
            await report.getByLabel('What happened?').press('Escape');
            await expect(report).toBeHidden();
            await expect(flag).toBeFocused();
            await flag.tap();
            await submitCallReport(b, 'Synthetic phone report while both players are still in the call.', true);
            await waitForPackets(b, 'audio', beforeReport);
            await a.locator('[data-call-toggle]').click();
            await a.getByRole('button', { name: 'Actions for ChessGuest' }).click();
            await a.locator('[data-sheet]').getByRole('button', { name: 'Block', exact: true }).click();
            for (const page of [a, b]) {
                await expect(page.locator('[data-call-peers] li')).toHaveCount(0);
                assert.equal(await page.evaluate(() => window.testPeers[0].connectionState), 'closed');
            }
            await b.getByText('Report a recent call participant', { exact: true }).tap();
            await b.getByRole('button', { name: 'Report ChessHost', exact: true }).tap();
            await submitCallReport(b, 'Synthetic report after a peer was blocked.');
            console.log('Passed Chromium phone report consent, accessible cancel and focus, durable acknowledgement, continued audio and reporting a recently blocked peer.');
        }
        const leaveRoom = await revealRoomLeave(b);
        await leaveRoom.focus();
        await expect(leaveRoom).toBeFocused();
        await leaveRoom.press('Enter');
        try {
            await expect(b.locator('[data-game-night]')).toBeHidden();
        } catch (error) {
            if (naturalBrickRace) {
                const state = await leaveRoom.evaluate(button => ({ disabled: button.disabled,
                    focused: document.activeElement === button, connection: document.querySelector('[data-connection]').textContent }));
                console.error('Leave after full brick race', JSON.stringify({ state, longRoomTrace }));
                if (evidence) await b.screenshot({ path: join(evidence, `brick-${engine}-leave-failure.png`) });
            }
            throw error;
        }
        await expect(b.getByRole('tab', { name: '#lobby', exact: true })).toBeFocused();
        if (media) {
            await expect.poll(() => b.evaluate(() => window.testLocalTracks.every(track => track.readyState === 'ended'))).toBe(true);
            await expect(a.locator('[data-call-peers] li')).toHaveCount(0);
            await a.getByRole('button', { name: 'Leave call', exact: true }).click();
            assert.equal(await a.evaluate(() => window.testLocalTracks.every(track => track.readyState === 'ended')), true);
            console.log('Passed protected two-brand browser voice and video with Chromium synthetic devices, camera revocation, game switching and track cleanup.');
        }
        await b.reload();
        await b.locator('[data-enter]').click();
        await expect(b.locator('[data-connection]')).toHaveText('Connected');
        await expect(b.locator('[data-game-night]')).toBeHidden();
        if (process.env.ARCADE_SEPARATE_GUEST_RECOVERY !== '1') await verifyGuestEntrances();
        assert.deepEqual(errors, []);
        if (options.guestBrowser) console.log(`Passed all nine online games with desktop ${engine} and touch guest ${options.guestBrowser}.`);
        console.log(`Passed ${engine} ${entrances ? 'both generated arcade entry links' : 'protected entry with both brand contexts'}, invitation, keyboard/touch Chess, room chat, draw and rematch.`);
    } finally {
        if (phoneBrowser === browser) await browser.close();
        else await Promise.all([browser.close(), phoneBrowser.close()]);
    }
}
