// Run after npm run package:beta. Two made-up players join each of the first four
// unchecked Game Night tables by invitation on loopback and finish one round.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium, expect as playwrightExpect } from '@playwright/test';
import undici from './durable-records/node_modules/undici/index.js';
import { openDemoFixture } from './support/open-demo-fixture.mjs';
import { GAME_NIGHT_LOBBY_ORDER, arcadeLobbyPanelSelector, gameNightLabels } from '../../r/45662413410ed051/lobby/game-night.mjs';

const app = fileURLToPath(new URL('../../', import.meta.url));
const expect = playwrightExpect.configure({ timeout: 15000 });
const TABLES = ['turdspades', 'turdanoid', 'crapeights', 'turdrummy'];
assert.deepEqual(GAME_NIGHT_LOBBY_ORDER.slice(1, 5), TABLES, 'the four tables are the first unchecked ones in catalog order');

const offMachine = new Set();
const network = new undici.MockAgent();
network.enableNetConnect(host => {
    if (/^127\.0\.0\.1(?::\d+)?$/.test(host)) return true;
    offMachine.add(host);
    return false;
});
undici.setGlobalDispatcher(network);

const fixture = await openDemoFixture(app, true);
const browser = await chromium.launch();
const errors = [];
try {
    const origin = (await fixture.ready).origin;
    assert.equal(new URL(origin).hostname, '127.0.0.1');
    assert.deepEqual([...offMachine], [], 'fixture startup attempted an off-machine request');

    async function player(nick) {
        const context = await browser.newContext({ viewport: { width: 1366, height: 850 }, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
        await context.route('**/*', route => {
            const url = new URL(route.request().url());
            if (url.origin === origin) return route.continue();
            offMachine.add(url.origin);
            return route.abort();
        });
        const socketOrigin = origin.replace(/^https:/, 'wss:');
        await context.routeWebSocket(url => url.origin !== socketOrigin, socket => {
            offMachine.add(new URL(socket.url()).origin);
            return socket.close();
        });
        const page = await context.newPage();
        page.on('pageerror', error => errors.push(`${nick}: ${error.message}`));
        await page.goto(origin + '/?via=stalemate');
        await page.getByLabel('Your nickname').fill(nick);
        await page.locator('[data-enter]').click();
        await expect(page.locator('[data-connection]')).toHaveText('Connected');
        return page;
    }

    const host = await player('NightHost');
    const guest = await player('NightGuest');
    const pages = [host, guest];
    const panel = (page, game) => page.locator(arcadeLobbyPanelSelector(game));
    const tap = async locator => {
        try { await locator.first().click({ timeout: 1500 }); return true; } catch { return false; }
    };
    const live = async locator => (await locator.count()) > 0 && await locator.first().isVisible() && await locator.first().isEnabled();
    const text = async (page, selector) => (await page.locator(selector).first().textContent()).trim();
    const perspective = (value, self, other) => value.replace(/You/g, self).replace(/Rival|Opponent/g, other);
    const scores = (page, selector) => page.locator(selector).evaluateAll(nodes => Object.fromEntries(nodes
        .map(node => [Object.values(node.dataset)[0], node.textContent.replace(/\s+/g, ' ').trim()])));

    async function openPanel(page, game) {
        const shelf = panel(page, game);
        await expect(shelf).toBeAttached();
        if (!await shelf.evaluate(node => node.open)) {
            // With a table already open the other cards collapse behind the game picker.
            const picker = page.getByRole('combobox', { name: 'Switch game' });
            if (await picker.isVisible()) await picker.selectOption(game);
            else await shelf.locator(':scope > summary').click();
        }
        await expect(shelf).toHaveJSProperty('open', true);
    }

    // The host opens the table and invites the guest; the guest accepts the seat offer.
    async function seatGuest(game, open) {
        await openPanel(host, game);
        await open();
        const invite = panel(host, game).getByRole('button', { name: 'Invite a friend', exact: true });
        await expect(invite).toBeVisible();
        await invite.click();
        const dialog = host.getByRole('dialog', { name: 'Invite a guest' });
        await dialog.getByRole('button', { name: 'Invite NightGuest', exact: true }).click();
        // Sending the invitation can close the dialog by itself.
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click({ timeout: 1500 }).catch(() => {});
        const play = guest.locator('[data-game-offer]').getByRole('button', { name: `Play ${gameNightLabels[game]}`, exact: true });
        await expect(play).toBeVisible();
        await play.click();
        await expect(guest.locator('[data-chat-context]')).toHaveText(room);
        await openPanel(guest, game);
    }

    // Drive both seats with the rendered controls until both show the same finished round.
    async function untilSettled(statusSelector, settled, act, limit) {
        const deadline = Date.now() + limit;
        while (Date.now() < deadline) {
            const shown = await Promise.all(pages.map(page => text(page, statusSelector)));
            if (shown.every(settled)) return shown;
            for (const page of pages) await act(page);
            await host.waitForTimeout(60);
        }
        throw new Error('the round did not finish in time: ' + (await Promise.all(pages.map(page => text(page, statusSelector)))).join(' | '));
    }

    async function agree(game, shown, own, scoreSelector) {
        const named = [];
        for (const [index, page] of pages.entries()) {
            const self = own[index], other = own[1 - index];
            const seats = await scores(page, scoreSelector);
            named.push({
                status: perspective(shown[index].replace(/\bwins\b/g, 'win'), self, other),
                scores: Object.fromEntries(Object.entries(seats).map(([seat, value]) => [seat, perspective(value, self, other)]))
            });
        }
        assert.deepEqual(named[0], named[1], `${game}: both players see the same result`);
        console.log(`PASS ${gameNightLabels[game]} · ${named[0].status} · ${JSON.stringify(named[0].scores)}`);
    }

    await host.getByRole('button', { name: 'Multiplayer', exact: true }).click();
    await expect(host.locator('[data-game-admission]')).toHaveText('Open to guests');
    const room = await host.locator('[data-chat-context]').textContent();
    const prompt = host.getByRole('region', { name: 'Invite people to your new room' });
    const people = prompt.getByRole('region', { name: 'People online' });
    await people.getByRole('button', { name: 'Invite NightGuest', exact: true }).click();
    await expect(people.getByRole('status')).toHaveText('Invitation sent to NightGuest.');
    await prompt.getByRole('button', { name: 'Not now', exact: true }).click();
    await guest.locator('[data-game-offer]').getByRole('button', { name: 'Join Game Night', exact: true }).click();
    await expect(guest.locator('[data-chat-context]')).toHaveText(room);

    // 1. TurdSpades: host and guest on opposite teams, a computer partner each.
    await seatGuest('turdspades', () => host.locator('[data-spades-partners]').click());
    await expect(host.locator('[data-spades-table]')).toBeVisible();
    await expect(guest.locator('[data-spades-table]')).toBeVisible();
    const spades = await untilSettled('[data-spades-status]', value => value.includes('CPU') && value.includes(' / '), async page => {
        if (await live(page.locator('[data-spades-action="bid"]'))) return tap(page.locator('[data-spades-action="bid"]'));
        const card = page.locator('[data-spades-hand] [data-legal-play]');
        if (await live(card)) return tap(card);
    }, 60000);
    await agree('turdspades', spades, ['South', 'West'], '[data-spades-score]');

    // 2. Turdanoid Brick Race: both players launch their balls and the race runs to its end.
    await seatGuest('turdanoid', () => host.locator('[data-brick-main]').click());
    await expect(host.locator('[data-brick-match]')).toBeVisible();
    const guestMatch = guest.locator('[data-brick-match]');
    await expect(guestMatch).toBeVisible();
    // The card labels differ even when the two runs are identical.
    const brickRun = seat => host.locator(`[data-brick-score="${seat}"]`).evaluate(card => ({
        bricks: card.querySelector('[data-brick-broken]').textContent,
        points: card.querySelector('[data-brick-points]').textContent,
        balls: card.querySelector('[data-brick-balls]').textContent
    }));
    assert.deepEqual(await brickRun('a'), await brickRun('b'), 'turdanoid: both runs start equal before either player launches');
    // Different paddle positions can still produce identical scores (e.g. seed 7).
    await expect(guestMatch).toHaveAttribute('data-phase', 'play');
    const paddleX = () => guestMatch.evaluate(table => Number(table.dataset.paddle));
    const startX = await paddleX();
    await guest.locator('[data-brick-board]').focus();
    await guest.keyboard.down('ArrowLeft');
    await expect.poll(paddleX, 'turdanoid: guest paddle moves left before launch').toBeLessThan(startX);
    await expect(guestMatch).toHaveAttribute('data-sequence', /^[1-9]\d*$/);
    await guest.keyboard.up('ArrowLeft');
    await expect(guestMatch).toHaveAttribute('data-stuck', 'true');
    await expect(host.locator('[data-brick-match]')).toHaveAttribute('data-paddle', String(startX));
    const race = await untilSettled('[data-brick-status]', value => /(wall cleared|time limit|out of balls|forfeit)$/.test(value), async page => {
        const launch = page.locator('[data-brick-serve]');
        if (await live(launch)) return tap(launch);
    }, 110000);
    await agree('turdanoid', race, ['Seat 1', 'Seat 2'], '[data-brick-score]');

    // 3. Crappy Eights: play a legal card, draw, or pass until the round is scored.
    await seatGuest('crapeights', () => host.locator('[data-eights-main]').click());
    await expect(host.locator('[data-eights-table]')).toBeVisible();
    await expect(guest.locator('[data-eights-table]')).toBeVisible();
    const eights = await untilSettled('[data-eights-status]', value => /won round \d+ for \d+ points\.|Round tied\.|won the match/.test(value), async page => {
        const suit = page.locator('[data-eights-suits] button');
        if (await live(suit)) return tap(suit);
        const card = page.locator('[data-eights-hand] [data-legal-play]');
        if (await live(card)) return tap(card);
        const draw = page.locator('[data-eights-action="draw"]');
        if (await live(draw)) return tap(draw);
        const pass = page.locator('[data-eights-action="pass"]');
        if (await live(pass)) return tap(pass);
    }, 90000);
    await agree('crapeights', eights, ['Seat 1', 'Seat 2'], '[data-eights-score]');

    // 4. TurdRummy: draw from stock, drop the highest deadwood card, knock or gin when allowed.
    await seatGuest('turdrummy', () => host.locator('[data-rummy-main]').click());
    await expect(host.locator('[data-rummy-table]')).toBeVisible();
    await expect(guest.locator('[data-rummy-table]')).toBeVisible();
    const rummy = await untilSettled('[data-rummy-status]', value => /^(Gin|Knock|Undercut) · |won the match/.test(value), async page => {
        if (await live(page.locator('[data-rummy-action="draw-stock"]'))) return tap(page.locator('[data-rummy-action="draw-stock"]'));
        const cards = page.locator('[data-rummy-hand] [data-rummy-card]:enabled');
        if (!await cards.count()) return;
        const id = await cards.evaluateAll(nodes => {
            const rank = { A: 1, J: 11, Q: 12, K: 13 };
            const value = node => Number(rank[node.getAttribute('aria-label').split(' ')[0]] ?? node.getAttribute('aria-label').split(' ')[0]);
            const loose = nodes.filter(node => !node.hasAttribute('data-meld') && !node.hasAttribute('data-held-discard'));
            const pick = (loose.length ? loose : nodes).sort((a, b) => value(b) - value(a))[0];
            return pick?.dataset.rummyCard ?? null;
        });
        if (id === null) return;
        await page.locator(`[data-rummy-card="${id}"]`).click({ timeout: 1500 }).catch(() => {});
        const deadwood = Number((await text(page, '[data-rummy-deadwood]')).split(' ')[0]);
        const action = deadwood === 0 ? 'gin' : deadwood <= 10 ? 'knock' : 'discard';
        await tap(page.locator(`[data-rummy-action="${action}"]`));
    }, 120000);
    await agree('turdrummy', rummy, ['Seat 1', 'Seat 2'], '[data-rummy-score]');

    assert.deepEqual(errors, [], 'no page errors');
    assert.deepEqual([...offMachine], [], 'no request left the machine');
    console.log('PASS four Game Night tables joined by invite and finished on 127.0.0.1 with zero off-machine requests.');
} finally {
    try { await browser.close(); } finally { await fixture.dispose(); }
}
