// Run after npm run package:beta.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium, devices, expect as playwrightExpect, webkit } from '@playwright/test';
import { openDemoFixture } from './support/open-demo-fixture.mjs';
import { GAME_NIGHT_LOBBY_ORDER, arcadeLobbyPanelSelector, gameNightDescriptions, gameNightLabels, multiplayerCover } from '../../r/45662413410ed051/lobby/game-night.mjs';

const app = fileURLToPath(new URL('../../', import.meta.url));
const phone = process.argv.includes('--webkit');
const engine = phone ? webkit : chromium;
const expect = playwrightExpect.configure({ timeout: 15000 });
const fixture = await openDemoFixture(app, true);
let browser;

try {
    const origin = (await fixture.ready).origin;
    browser = await engine.launch({ headless: !(phone && process.env.ARCADE_WEBKIT_DISPLAY === '1') });
    async function freshPage() {
        const context = await browser.newContext({
            ...(phone ? devices['iPhone SE (3rd gen)'] : { viewport: { width: 1280, height: 800 } }),
            ignoreHTTPSErrors: true
        });
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        return context.newPage();
    }

    if (phone) {
        const lobby = await freshPage();
        await lobby.setViewportSize({ width: 320, height: 568 });
        let releaseChess;
        const waitingForChess = new Promise(resolve => { releaseChess = resolve; });
        await lobby.route('**/arcade-chess.mjs*', async route => {
            await waitingForChess;
            await route.fallback();
        });
        try {
            await lobby.goto(origin + '/?via=stalemate');
            await lobby.getByLabel('Your nickname').fill('PicturePickerHost');
            await lobby.locator('[data-enter]').click();
            await lobby.locator('.phonetabs [data-show="rooms"]').tap();
            const solo = lobby.getByRole('button', { name: 'Single player', exact: true });
            await solo.tap();
            const soloGames = lobby.getByRole('region', { name: 'Single-player games', exact: true });
            await expect(soloGames.getByRole('heading')).toBeFocused();
            const chess = soloGames.getByRole('link', { name: 'Royal Flush Chess', exact: true });
            await expect(chess).toBeInViewport({ ratio: 1 });
            const closeSolo = soloGames.getByRole('button', { name: 'Close single-player games', exact: true });
            await soloGames.getByRole('link', { name: 'Turd Rush', exact: true }).scrollIntoViewIfNeeded();
            await expect(closeSolo).toBeInViewport({ ratio: 1 });
            await closeSolo.tap();
            await expect(solo).toBeFocused();
            await lobby.getByRole('button', { name: 'Multiplayer', exact: true }).tap();
            const stage = lobby.locator('[data-game-night]');
            const chooser = stage.and(lobby.locator('[data-choose-game]'));
            const picker = lobby.getByRole('combobox', { name: 'Switch game' });
            const eightShelf = stage.locator('.arcade-eights > summary');
            await expect(eightShelf).toBeAttached();
            await expect(eightShelf).toBeHidden();
            await expect(stage.locator('[data-game-waiting]')).toHaveText('Loading games…');
            await expect(picker).toBeHidden();
            releaseChess();
            await expect(chooser).toBeVisible();
            await expect(picker).toBeHidden();
            const art = chooser.locator('summary img');
            await expect(art).toHaveCount(GAME_NIGHT_LOBBY_ORDER.length);
            assert.deepEqual(await art.evaluateAll(async covers => {
                await Promise.all(covers.map(cover => cover.decode()));
                return covers.map(cover => new URL(cover.src).pathname);
            }), GAME_NIGHT_LOBBY_ORDER.map(multiplayerCover));
            const eights = stage.locator('summary[aria-label="Crappy Eights"]');
            await expect(eights).toHaveAccessibleName(gameNightLabels.crapeights);
            await expect(eights).toHaveAccessibleDescription(gameNightDescriptions.crapeights);
            await eights.focus();
            await eights.press('Enter');
            await expect(lobby.locator('.arcade-eights')).toHaveAttribute('open', '');
            const seats = lobby.getByRole('button', { name: 'Set up four seats', exact: true });
            // Visible alone allows controls outside the stage's scroll viewport.
            // The first action must be tappable without an extra swipe.
            await expect(seats).toBeInViewport({ ratio: 1 });
            await expect(eights).toBeFocused();
            await expect(picker).toBeVisible();
            await picker.focus();
            await eights.evaluate(summary => { summary.parentElement.open = false; });
            await expect(chooser).toBeVisible();
            await expect(picker).toBeHidden();
            await expect(chooser.locator('.arcade-chess > summary')).toBeFocused();
            const activities = lobby.locator('.phonetabs [data-show="rooms"]');
            const roomChat = lobby.locator('[data-room-chat-toggle]');
            await activities.tap();
            await solo.tap();
            await expect(chooser).toBeHidden();
            await roomChat.tap();
            await expect(soloGames).toBeHidden();
            await expect(lobby.locator('[data-buffer]')).toBeInViewport();
            await roomChat.tap();
            await expect(chooser).toBeVisible();

            await activities.tap();
            await solo.tap();
            await lobby.locator('[data-call-toggle]').tap();
            await expect(soloGames).toBeHidden();
            await expect(lobby.locator('[data-entry-mic]')).toBeVisible();
        } finally {
            releaseChess();
            await lobby.context().close();
        }
    }

    const inviteObserver = await freshPage();
    const soloChessHost = await freshPage();
    try {
        await inviteObserver.goto(origin + '/?via=stalemate');
        await inviteObserver.getByLabel('Your nickname').fill('InviteVisitor');
        await inviteObserver.locator('[data-enter]').click();
        await expect(inviteObserver.locator('[data-connection]')).toHaveText('Connected');
        await soloChessHost.setViewportSize({ width: 568, height: 320 });
        await soloChessHost.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
            document.documentElement.style.fontSize = '200%';
        }));
        await soloChessHost.goto(origin + '/multiplayer/?via=rad-dad&table=chess');
        await soloChessHost.getByLabel('Your nickname').fill('ArcadeComputerHost');
        await soloChessHost.getByRole('button', { name: 'I’m 13+ · Start game' }).press('Enter');
        const prompt = soloChessHost.getByRole('region', { name: 'Invite people to your new room' });
        await expect(prompt.getByRole('button', { name: 'Invite InviteVisitor' })).toBeVisible();
        await soloChessHost.getByRole('button', { name: 'Play the computer', exact: true }).press('Enter');
        await expect(soloChessHost.getByRole('group', { name: 'Chessboard', exact: true })).toBeVisible();
        await expect(prompt).toBeHidden();
        const options = soloChessHost.getByText('Room options', { exact: true });
        await options.press('Enter');
        await soloChessHost.locator('[data-room-share]').press('Enter');
        const invite = soloChessHost.locator('[data-room-share-dialog]');
        await expect(invite.getByRole('button', { name: 'Invite InviteVisitor' })).toBeVisible();
        await invite.getByRole('button', { name: 'Done', exact: true }).press('Enter');
        await expect(prompt).toBeHidden();
        await expect(soloChessHost.locator('[data-room-share-dialog]')).toBeHidden();
        const board = soloChessHost.getByRole('group', { name: 'Chessboard', exact: true });
        const clocks = soloChessHost.getByLabel('Chess clocks');
        const resign = soloChessHost.getByRole('button', { name: 'Resign', exact: true });
        for (const viewport of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
            await soloChessHost.setViewportSize(viewport);
            // Headed mobile WebKit may paint the previous orientation until the resize settles.
            await expect.poll(() => soloChessHost.evaluate(() => ({
                width: document.documentElement.clientWidth, height: document.documentElement.clientHeight
            })), { message: 'Chess renders at the requested viewport' }).toEqual(viewport);
            for (const fontSize of ['100%', '200%']) {
                await soloChessHost.locator('html').evaluate((root, size) => { root.style.fontSize = size; }, fontSize);
                await soloChessHost.locator('[data-game-night]').evaluate(stage => { stage.scrollTop = 0; });
                await board.locator('[data-square="e2"]').focus();
                const context = 'Chess with ' + fontSize + ' text at ' + viewport.width + 'px';
                await expect(board, context + ' shows the full position').toBeInViewport({ ratio: 1 });
                await expect(clocks, context + ' keeps both clocks visible').toBeInViewport({ ratio: 1 });
                const seats = clocks.locator('[data-clock-side]');
                await expect(seats).toHaveCount(2);
                for (const seat of await seats.all()) {
                    const side = await seat.boundingBox();
                    for (const item of [seat.locator('[data-clock-label]'), seat.locator('[data-clock]')]) {
                        await expect(item, context + ' shows the complete player and time').toBeInViewport({ ratio: 1 });
                        const rect = await item.boundingBox();
                        assert.ok(rect.x >= side.x && rect.x + rect.width <= side.x + side.width,
                            context + ' keeps the player and time inside their own clock');
                    }
                }
                if (viewport.width > viewport.height) {
                    const heading = soloChessHost.locator('.arcade-chess > summary');
                    const status = soloChessHost.locator('[data-chess-status]');
                    const titleBounds = await heading.boundingBox();
                    const statusBounds = await status.boundingBox();
                    const clockBounds = await clocks.boundingBox();
                    assert.ok(titleBounds.y + titleBounds.height <= statusBounds.y, context + ' separates heading and status');
                    assert.ok(statusBounds.y + statusBounds.height <= clockBounds.y, context + ' separates status and clocks');
                    await expect(resign, context + ' keeps landscape match controls visible').toBeInViewport({ ratio: 1 });
                }
                await soloChessHost.keyboard.press('Tab');
                await expect(resign).toBeFocused();
                await expect(resign).toBeInViewport({ ratio: 1 });
            }
        }
        await board.locator('[data-square="e2"]').press('Enter');
        await board.locator('[data-square="e4"]').press('Enter');
        await expect(board.getByRole('button', { name: 'e4, White pawn', exact: true })).toBeVisible();
        console.log('PASS compact Chess keeps the board and clocks visible at default and double text, with working keyboard controls.');
        console.log('PASS confirmed direct Chess dismisses its first invite prompt and keeps manual invites.');
    } finally {
        await inviteObserver.context().close();
        await soloChessHost.context().close();
    }

    for (const game of GAME_NIGHT_LOBBY_ORDER) {
        const host = await freshPage();
        const brand = game === 'chess' ? 'rad-dad' : 'stalemate';
        const label = gameNightLabels[game];
        await host.goto(origin + '/multiplayer/?via=' + brand);
        await expect(host.getByRole('heading', { name: 'Multiplayer Arcade' })).toBeVisible();
        await expect(host.locator('.multiplayer-picker li a')).toHaveCount(GAME_NIGHT_LOBBY_ORDER.length);
        const back = host.getByRole('link', { name: 'Single-player games', exact: true });
        await expect(back).toHaveAttribute('href', brand === 'rad-dad'
            ? 'https://raddadband.com/play/#hub-games' : 'https://stalemate.band/play/#hub-games');
        if (game === 'chess') {
            const covers = host.locator('.multiplayer-picker li img');
            assert.deepEqual(await covers.evaluateAll(async images => {
                await Promise.all(images.map(image => image.decode()));
                return images.map(image => new URL(image.src).pathname);
            }), GAME_NIGHT_LOBBY_ORDER.map(game => '/multiplayer/art/' + game + '.svg'));
            assert.equal(await host.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        }
        const card = host.getByRole('link', { name: label, exact: true });
        await expect(card.locator('.game-card-description')).toBeVisible();
        await expect(card).toHaveAccessibleDescription(/\S/);
        await card.click();
        await expect(host.getByRole('heading', { name: label, exact: true })).toBeVisible();
        if (game === 'chess') await host.getByLabel('Your nickname').fill('ArcadeChessHost');
        if (game === 'turdspades') {
            await host.reload();
            await expect(host.getByRole('heading', { name: label, exact: true })).toBeVisible();
        }
        await host.getByRole('button', { name: 'I’m 13+ · Start game' }).click();

        const stage = host.locator('[data-game-night]');
        const table = stage.locator(arcadeLobbyPanelSelector(game));
        await expect(table).toHaveAttribute('open', '');
        await expect(table).toBeVisible();
        await expect(host.getByRole('tab', { name: '#lobby' })).toHaveCount(0);
        await expect(host.getByRole('tab', { name: 'Game room' })).toBeVisible();
        await expect(host.locator('.phonetabs [data-show="rooms"]')).toBeHidden();
        if (phone) {
            await expect(host.locator('.phonetabs button:visible')).toHaveCount(2);
            await expect(host.locator('.phonetabs [data-show="chat"]')).toHaveText('🎮 Game');
        }
        await expect(host.locator('[data-gate]')).toBeHidden();
        await expect(host.locator('.game-heading').getByRole('combobox', { name: 'Switch game' })).toBeVisible();
        const controls = host.getByRole('group', { name: 'Room controls' });
        await expect(controls.getByRole('combobox')).toHaveCount(0);
        await expect(controls.getByRole('button', { name: 'Room call', exact: true })).toBeVisible();
        await expect(host.getByRole('form', { name: 'Join room audio' })).toBeHidden();

        if (game === 'turdjack') {
            await host.getByRole('button', { name: 'Invite players', exact: true }).click();
            await host.getByRole('dialog', { name: 'Invite a guest' }).getByRole('button', { name: 'Share room link', exact: true }).click();
            const share = host.getByRole('dialog', { name: 'Invite to this room' });
            const address = new URL(await share.getByRole('textbox', { name: 'Room invite link' }).inputValue());
            const fragment = new URLSearchParams(address.hash.slice(1));
            assert.equal(fragment.get('table'), game);
            const guest = await freshPage();
            try {
                await guest.goto(address.href);
                await expect(guest.locator('[data-gate-copy]')).toHaveText('Choose a nickname to join Crapjack 21.');
                await guest.getByLabel('Your nickname').fill('ArcadeJackFriend');
                await guest.locator('[data-enter]').click();
                await expect(guest.locator('[data-chat-context]')).toHaveText(fragment.get('room'));
                const guestStage = guest.locator('[data-game-night]');
                await expect(guestStage.locator(arcadeLobbyPanelSelector(game))).toHaveAttribute('open', '');
                await expect(guestStage.locator(arcadeLobbyPanelSelector('chess'))).not.toHaveAttribute('open', '');
            } finally {
                await guest.context().close();
            }
        }

        if (game === 'chess') {
            if (phone) {
                const chat = controls.getByRole('button', { name: 'Show room chat', exact: true });
                await expect(chat).toHaveText('Room chat');
                await chat.click();
                await controls.getByRole('button', { name: 'Back to game', exact: true }).click();
                await expect(table).toBeVisible();
            }

            await host.getByRole('button', { name: 'Room address', exact: true }).click();
            const addressDialog = host.getByRole('dialog', { name: 'Game Night room address' });
            await expect(addressDialog.locator('[data-game-share-audience]')).toContainText('doesn’t reserve a seat');
            const roomAddress = await addressDialog.getByRole('textbox', { name: 'Room address' }).inputValue();
            await addressDialog.getByRole('button', { name: 'Done', exact: true }).click();

            const invitePlayers = host.getByRole('button', { name: 'Invite players', exact: true });
            await invitePlayers.click();
            const gameInviteDialog = host.getByRole('dialog', { name: 'Invite a guest' });
            const shareRoom = gameInviteDialog.getByRole('button', { name: 'Share room link', exact: true });
            await expect(shareRoom).toHaveAccessibleDescription(/without reserving a seat/);
            await shareRoom.click();
            const share = host.getByRole('dialog', { name: 'Invite to this room' });
            await expect(share.getByRole('button', { name: 'Copy link', exact: true })).toBeFocused();
            const address = new URL(await share.getByRole('textbox', { name: 'Room invite link' }).inputValue());
            assert.equal(address.href, roomAddress);
            assert.equal(address.origin, origin);
            assert.equal(address.searchParams.get('via'), 'rad-dad');
            assert.equal(new URLSearchParams(address.hash.slice(1)).get('table'), 'chess');
            await share.getByRole('button', { name: 'Done', exact: true }).click();
            await expect(invitePlayers).toBeFocused();
            const openMatch = table.getByRole('button', { name: 'Open Chess match', exact: true });
            await expect(openMatch).toBeEnabled();
            await openMatch.focus();
            await host.keyboard.press('Shift+Tab');
            await host.keyboard.press('Tab');
            await expect(openMatch).toBeFocused();
            await host.keyboard.press('Enter');
            const hostStatus = table.locator('[data-chess-status]');
            await expect(hostStatus).toHaveText('You’re White · Waiting for an opponent.');
            await expect(hostStatus).toBeFocused();

            const guest = await freshPage();
            try {
                await guest.goto(address.href);
                await guest.getByLabel('Your nickname').fill('ArcadeChessFriend');
                await guest.locator('[data-enter]').click();
                await expect(guest.locator('[data-chat-context]')).toHaveText(new URLSearchParams(address.hash.slice(1)).get('room'));
                await expect(guest.locator('[data-chess-status]')).toHaveText('Black is open. Join to play.');
                await table.getByRole('button', { name: 'Invite a friend', exact: true }).click();
                const invite = host.getByRole('dialog', { name: 'Invite a guest' });
                await invite.getByRole('button', { name: 'Invite ArcadeChessFriend', exact: true }).click();
                await guest.getByRole('button', { name: 'Play Royal Flush Chess', exact: true }).click();
                await expect(guest.locator('[data-chess-status]')).toHaveText('You’re Black · White to move');
                for (const square of ['e2', 'e4']) await table.locator('[data-square="' + square + '"]').click();
                await expect(guest.getByRole('button', { name: 'e4, White pawn', exact: true })).toBeVisible();
                if (!phone) {
                    const board = table.locator('#board');
                    const chat = host.locator('[data-buffer]');
                    await expect(board).toBeInViewport({ ratio: 1 });
                    await expect(table.locator('.arcade-chess-actions')).toBeInViewport({ ratio: 1 });
                    const arena = await stage.boundingBox();
                    const conversation = await chat.boundingBox();
                    assert.ok(conversation.x >= arena.x + arena.width - 1 && Math.abs(conversation.y - arena.y) <= 1,
                        'desktop Arcade keeps chat beside the active board');
                    await host.locator('[data-text]').fill('Direct Arcade desk check');
                    const send = host.locator('[data-send]');
                    await expect(send).toBeInViewport({ ratio: 1 });
                    await send.click();
                    await expect(chat).toContainText('Direct Arcade desk check');
                    await expect(table.getByRole('button', { name: 'e4, White pawn', exact: true })).toBeVisible();
                    const picker = stage.getByRole('combobox', { name: 'Switch game' });
                    await picker.selectOption('turdrummy');
                    await expect(stage.locator(arcadeLobbyPanelSelector('turdrummy'))).toHaveAttribute('open', '');
                    await expect(send).toBeInViewport({ ratio: 1 });
                    await picker.selectOption('chess');
                    await expect(board).toBeInViewport({ ratio: 1 });
                    await expect(table.getByRole('button', { name: 'e4, White pawn', exact: true })).toBeVisible();
                    await expect(chat).toContainText('Direct Arcade desk check');
                } else {
                    const portrait = host.viewportSize();
                    try {
                        await host.setViewportSize({ width: 568, height: 320 });
                        const board = table.locator('#board');
                        const options = controls.getByText('Room options', { exact: true });
                        const sections = host.locator('.phonetabs');
                        await expect(options).toBeInViewport({ ratio: 1 });
                        assert.ok((await options.boundingBox()).height >= 44, 'Room options stays easy to tap in short landscape');
                        await expect(controls.getByRole('button', { name: 'Room call', exact: true })).toBeInViewport({ ratio: 1 });
                        await expect(host.locator('[data-game-sound]')).toBeInViewport({ ratio: 1 });
                        await expect(board).toBeInViewport({ ratio: 1 });
                        const stageBox = await stage.boundingBox(), sectionsBox = await sections.boundingBox();
                        assert.ok(sectionsBox.x >= stageBox.x + stageBox.width, 'short landscape navigation sits beside the game');
                        await options.click();
                        await expect(controls.locator('[data-game-room-options-panel] [data-room-share]')).toBeInViewport({ ratio: 1 });
                        await options.press('Escape');
                        await expect(options).toBeFocused();
                        await sections.locator('[data-show="people"]').click();
                        await expect(host.locator('#people-pane')).toBeVisible();
                        await sections.locator('[data-show="chat"]').click();
                        await expect(board).toBeInViewport({ ratio: 1 });
                        await expect(table.getByRole('button', { name: 'e4, White pawn', exact: true })).toBeVisible();
                    } finally {
                        await host.setViewportSize(portrait);
                    }
                }
            } finally {
                await guest.context().close();
            }

            await host.reload();
            await host.getByLabel('Your nickname').fill('ArcadeChessHost');
            await host.getByRole('button', { name: 'I’m 13+ · Return to game' }).click();
            await expect(table).toHaveAttribute('open', '');
            await expect(host.getByRole('tab', { name: '#lobby' })).toHaveCount(0);
            if (phone) await host.getByText('Room options', { exact: true }).click();
            await host.getByRole('button', { name: 'Leave', exact: true }).click();
            await host.waitForURL(origin + '/multiplayer/?via=rad-dad');
            await expect(host.locator('.multiplayer-picker')).toBeVisible();
        }
        if (game === 'turdrush') {
            await host.setViewportSize({ width: 568, height: 320 });
            await table.getByRole('button', { name: 'Set up with computers', exact: true }).click();
            await table.getByRole('button', { name: 'Start with computer', exact: true }).click();
            const race = table.locator('[data-race-match]');
            if (phone) {
                await expect(race).toHaveAttribute('data-phase', 'countdown');
                await expect(race).toHaveAttribute('data-renderer', '2d');
                await expect(race.locator('[data-race-2d]')).toBeVisible();
                await expect(race.locator('[data-race-overlay]')).toBeInViewport();
            }
            await expect(race).toHaveAttribute('data-phase', 'play');
            const track = race.getByRole('region', { name: 'Turd Rush race track', exact: true });
            const left = race.getByRole('button', { name: 'Move left', exact: true });
            const right = race.getByRole('button', { name: 'Move right', exact: true });
            const jump = race.getByRole('button', { name: 'Jump', exact: true });
            for (const fontSize of ['100%', '200%']) {
                await host.locator('html').evaluate((root, size) => { root.style.fontSize = size; }, fontSize);
                await stage.evaluate(node => { node.scrollTop = 0; });
                await left.focus();
                await host.keyboard.press('Tab');
                await expect(right).toBeFocused();
                await expect(right).toBeInViewport({ ratio: 1 });
                const button = await right.boundingBox();
                const leave = await table.getByRole('button', { name: 'Leave race', exact: true }).boundingBox();
                assert.ok(button.y >= leave.y + leave.height || button.x + button.width <= leave.x, 'Leave race must not cover Move right');
                await host.keyboard.press('Tab');
                await expect(jump).toBeFocused();
                await expect(jump).toBeInViewport({ ratio: 1 });
                await expect(track).toBeInViewport({ ratio: 1 });
            }
            await host.keyboard.press('Enter');
            await expect(race).toHaveAttribute('data-sequence', '1');
            await left.press('Enter');
            await expect(race).toHaveAttribute('data-sequence', '2');
            await expect(race).toHaveAttribute('data-lane', '0');

            const confirmedTick = async () => Number(await race.getAttribute('data-confirmed-tick'));
            async function waitForLaneLock() {
                const tick = await confirmedTick();
                await expect.poll(confirmedTick).toBeGreaterThan(tick + 8);
            }
            await waitForLaneLock();
            await right.focus();
            const activations = await right.evaluateHandle(button => {
                const sequence = [];
                button.addEventListener('keydown', event => {
                    if (event.key === 'Enter' && event.isTrusted) sequence.push(event.repeat ? 'repeat' : 'press');
                });
                button.addEventListener('click', event => { if (event.isTrusted) sequence.push('click'); });
                return sequence;
            });
            await host.keyboard.down('Enter');
            try {
                await expect(race).toHaveAttribute('data-sequence', '3');
                await expect(race).toHaveAttribute('data-lane', '1');
                await waitForLaneLock();
                await host.keyboard.down('Enter');
                assert.deepEqual(await activations.jsonValue(), ['press', 'click', 'repeat']);
                await expect(race).toHaveAttribute('data-lane', '1');
            } finally {
                await host.keyboard.up('Enter');
            }
            await host.keyboard.press('Enter');
            await expect(race).toHaveAttribute('data-sequence', '4');
            await expect(race).toHaveAttribute('data-lane', '2');
            assert.deepEqual(await activations.jsonValue(), ['press', 'click', 'repeat', 'press', 'click']);
            await activations.dispose();
            console.log('PASS Turd Rush fits both text sizes and moves one lane per fresh Enter press.');
        }
        if (game === 'turdtris') {
            await host.setViewportSize({ width: 320, height: 568 });
            await table.getByRole('button', { name: 'Set up with computers', exact: true }).click();
            await table.getByRole('button', { name: 'Start with computer', exact: true }).click();
            const race = table.locator('[data-tris-match]');
            await expect(race).toHaveAttribute('data-phase', 'play');
            const board = race.locator('[data-tris-playfield] canvas');
            const softDrop = race.getByRole('button', { name: 'Soft drop', exact: true });
            const hardDrop = race.getByRole('button', { name: 'Hard drop', exact: true });
            for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 667 }]) {
                await host.setViewportSize(viewport);
                for (const fontSize of ['100%', '200%']) {
                    await host.locator('html').evaluate((root, size) => { root.style.fontSize = size; }, fontSize);
                    await stage.evaluate(node => { node.scrollTop = 0; });
                    await softDrop.focus();
                    await host.keyboard.press('Tab');
                    await expect(hardDrop).toBeFocused();
                    await expect(hardDrop).toBeInViewport({ ratio: 1 });
                    await expect(board, 'Sprint bottom rows stay visible with ' + fontSize + ' text at ' + viewport.width + 'px').toBeInViewport({ ratio: 1 });
                }
            }
            const dropClicks = await hardDrop.evaluateHandle(button => {
                const clicks = [];
                button.addEventListener('click', event => clicks.push(event.detail));
                return clicks;
            });
            await host.keyboard.down('Enter');
            try {
                await expect(race).toHaveAttribute('data-sequence', '1');
                await host.keyboard.down('Enter');
                assert.deepEqual(await dropClicks.jsonValue(), [0], 'held Enter activates Hard drop only once');
            } finally {
                await host.keyboard.up('Enter');
            }
            await host.keyboard.press('Enter');
            await expect(race).toHaveAttribute('data-sequence', '2');
            assert.deepEqual(await dropClicks.jsonValue(), [0, 0], 'a fresh Enter still drops the next piece');
            await dropClicks.dispose();
            console.log('PASS Sprint fits default and double text on short phones and drops only once per Enter press.');
        }
        if (game === 'turdomania') {
            await host.setViewportSize({ width: 320, height: 568 });
            await host.locator('html').evaluate(root => { root.style.fontSize = '200%'; });
            await table.getByRole('button', { name: 'Set up with computers', exact: true }).click();
            await table.getByRole('button', { name: 'Start with computer', exact: true }).click();
            const duel = table.locator('[data-mania-match]');
            const puzzle = duel.getByRole('grid', { name: 'Your puzzle', exact: true });
            const clock = duel.getByRole('timer');
            const scores = duel.locator('[data-mania-score]');
            const heading = table.locator('summary');
            await expect(scores).toHaveCount(2);
            const leave = table.getByRole('button', { name: 'Leave duel', exact: true });
            await expect(duel).toHaveAttribute('data-phase', 'countdown');
            await expect(puzzle).toBeInViewport({ ratio: 1 });
            const countdown = await puzzle.boundingBox();
            await expect(duel).toHaveAttribute('data-phase', 'play');
            await expect(puzzle).toBeInViewport({ ratio: 1 });
            const started = await puzzle.boundingBox();
            assert.deepEqual(started, countdown, 'the puzzle stays in place when play starts');
            for (const viewport of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
                await host.setViewportSize(viewport);
                for (const fontSize of ['100%', '200%']) {
                    await host.locator('html').evaluate((root, size) => { root.style.fontSize = size; }, fontSize);
                    await stage.evaluate(node => { node.scrollTop = 0; });
                    const cell = puzzle.locator('[tabindex="0"]');
                    await leave.focus();
                    await host.keyboard.press('Shift+Tab');
                    await expect(heading).toBeFocused();
                    await host.keyboard.press('Tab');
                    await expect(leave).toBeFocused();
                    await host.keyboard.press('Tab');
                    await expect(cell).toBeFocused();
                    const label = 'Turdomania with ' + fontSize + ' text at ' + viewport.width + 'px';
                    await expect(puzzle, label + ' shows every row').toBeInViewport({ ratio: 1 });
                    await expect(clock, label + ' keeps the clock visible').toBeInViewport({ ratio: 1 });
                    if (viewport.width > viewport.height) {
                        const readout = await clock.evaluate(timer => {
                            const text = document.createRange();
                            text.selectNodeContents(timer);
                            return { lines: text.getClientRects().length, overflow: timer.scrollWidth - timer.clientWidth };
                        });
                        assert.deepEqual(readout, { lines: 1, overflow: 0 }, label + ' keeps the time readable on one line');
                    }
                    await expect(scores.nth(0), label + ' keeps the first score visible').toBeInViewport({ ratio: 1 });
                    await expect(scores.nth(1), label + ' keeps the second score visible').toBeInViewport({ ratio: 1 });
                    await expect(leave, label + ' keeps Leave duel visible').toBeInViewport({ ratio: 1 });
                    if (viewport.width === 320) {
                        const target = await cell.boundingBox();
                        const boardBox = await puzzle.boundingBox();
                        const leaveBox = await leave.boundingBox();
                        assert.ok(target.width >= 44 && target.height >= 44, 'portrait tiles remain easy to tap');
                        assert.ok(leaveBox.y + leaveBox.height <= boardBox.y + 0.5, label + ' keeps Leave above the first row');
                    }
                }
            }
            const playable = puzzle.locator('[aria-description*="matching tiles"]');
            const before = await puzzle.getByRole('gridcell').count();
            await playable.first().press('Enter');
            await expect(duel).toHaveAttribute('data-move', '1');
            await expect.poll(() => puzzle.getByRole('gridcell').count()).toBeLessThan(before);
            console.log('PASS compact Turdomania countdown, full puzzle, clock, Leave and confirmed keyboard pop at both text sizes.');
        }

        await host.context().close();
        console.log('PASS direct entry and room controls for ' + label);
    }
} finally {
    try { await browser?.close(); }
    finally { await fixture.dispose(); }
}
