const { test, expect } = require('./fixtures');
require('../../play/games/turdrummy-rules');
const { analyzeHand, applyLayoff } = globalThis.TurdRummyRules;

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });

async function setMenu(menu, open) {
    if (await menu.evaluate(details => details.open) !== open) await menu.locator('summary').tap();
}

async function restart(page, game, level) {
    const eights = game === 'crapeights';
    await page.goto('/play/');
    await page.locator(`a.game-card[href="${game}.html"]`).tap();
    await page.locator(eights ? '#quickStartBtn' : '#startRoundBtn').tap();
    if (!eights) await page.locator('#coachSkipBtn').tap();

    const menu = page.locator(eights ? '.mobile-menu details' : 'details.mobile-settings');
    await setMenu(menu, true);
    const difficulty = menu.getByRole('button', { name: level, exact: true });
    await difficulty.tap();
    await setMenu(menu, true);
    await expect(difficulty).toHaveAttribute('aria-pressed', 'true');
    await setMenu(menu, false);

    const hand = page.locator('#playerHand [data-rank]');
    const openingSize = eights ? 7 : 10;
    await page.locator(eights ? '#drawBtn' : '#drawStockBtn').tap();
    await expect(hand).toHaveCount(openingSize + 1);
    await setMenu(menu, true);
    page.once('dialog', dialog => dialog.accept());
    await menu.getByRole('button', { name: eights ? /New Match/ : /Reset Match/ }).tap();
    await expect(hand).toHaveCount(openingSize);
    await expect(page.locator(eights ? '#roundText' : '#roundValue')).toHaveText('1');
    await setMenu(menu, true);
    await expect(difficulty).toHaveAttribute('aria-pressed', 'true');

    await expect(menu.getByRole('button', { name: /pause/i })).toHaveCount(0);
    await menu.getByRole('button', { name: eights ? /Guide/ : /Rules/ }).tap();
    const guide = page.locator(eights ? '#welcomeGuide' : '#guideOverlay');
    await expect(guide).toBeVisible();
    const table = page.locator(eights ? '#playerHand, #turnText, #deckText' : '#playerHand, #turnMeta, #stockValue');
    const before = await table.allTextContents();
    await page.waitForTimeout(1250); // Longer than a bot turn.
    expect(await table.allTextContents()).toEqual(before);
    await guide.getByRole('button', { name: 'Close Guide' }).tap();
    await setMenu(menu, false);
}

async function eightsRound(page) {
    const overlay = page.locator('#roundOverlay');
    const move = page.locator('#smartBtn:enabled');
    while (true) {
        await move.or(page.locator('#roundOverlay:visible')).first().waitFor();
        if (await overlay.isVisible()) break;
        await move.tap();
    }

    const hands = {};
    const receipt = page.locator('.ce-receipt-row');
    await expect(receipt).toHaveCount(3);
    const subtotals = [];
    for (const row of await receipt.all()) {
        const [name, subtotal] = (await row.locator('.ce-receipt-name').innerText()).split(' · ');
        const cards = await row.locator('.ce-receipt-card').allTextContents();
        hands[name] = cards;
        const total = cards.reduce((sum, card) => {
            const rank = card.slice(0, -1);
            return sum + ({ A: 1, J: 10, Q: 10, K: 10, 8: 50 }[rank] ?? Number(rank));
        }, 0);
        expect(subtotal).toBe(total + ' pts');
        subtotals.push(total);
    }
    const points = subtotals.reduce((a, b) => a + b, 0);
    const board = page.locator('#roundScoreboard .round-score');
    await expect(board).toHaveCount(4);
    const names = await board.locator('span').allTextContents();
    const winners = names.filter(name => !(name in hands));
    expect(winners).toHaveLength(1);
    await expect(board.locator('b')).toHaveText(names.map(name => String(name === winners[0] ? points : 0)));
    return { winner: winners[0], points, subtotals, hands };
}

async function rummyHand(page, selector) {
    return page.locator(selector + ' [data-hand-id]').evaluateAll(nodes => nodes.map(({ dataset }) => ({
        rank: ({ A: 1, J: 11, Q: 12, K: 13 })[dataset.rank] ?? Number(dataset.rank),
        suit: dataset.suit, id: dataset.handId
    })));
}

async function rummyRound(page) {
    const draw = page.locator('#drawStockBtn:enabled');
    const revealed = page.locator('#opponentCards [data-hand-id]').first();
    while (true) {
        await draw.or(revealed).first().waitFor();
        if (await revealed.isVisible()) break;
        await draw.tap();
        const hand = await rummyHand(page, '#playerHand');
        expect(hand).toHaveLength(11);
        // Choose a discard using only the player's eleven visible cards.
        const choices = hand.map(card => ({
            card, remaining: analyzeHand(hand.filter(other => other.id !== card.id)).deadwoodScore
        }));
        choices.sort((a, b) => a.remaining - b.remaining || b.card.rank - a.card.rank);
        await page.locator(`button[data-card-id="${choices[0].card.id}"]`).tap();
        const action = choices[0].remaining === 0 ? 'gin' : choices[0].remaining <= 10 ? 'knock' : 'discard';
        await page.locator('#' + action + 'Btn').tap();
    }

    const hands = [await rummyHand(page, '#playerHand'), await rummyHand(page, '#opponentCards')];
    for (const hand of hands) expect(hand).toHaveLength(10);
    const title = await page.locator('#rbTitle').textContent();
    expect(title).toMatch(/knocked|called Gin|Undercut!/);
    const winner = title.includes('You') ? 0 : 1;
    const declarer = title.includes('Undercut!') ? 1 - winner : winner;
    const { deadwoodScore: knock, melds } = analyzeHand(hands[declarer]);
    const defender = hands[1 - declarer];
    const other = knock === 0 ? analyzeHand(defender).deadwoodScore : applyLayoff(defender, melds).deadwoodScore;
    const undercut = knock > 0 && knock >= other;
    expect(winner).toBe(undercut ? 1 - declarer : declarer);
    const points = knock === 0 ? 25 + other : undercut ? 25 + knock - other : other - knock;
    await expect(page.locator('#rbKnockerDw')).toHaveText(String(knock));
    await expect(page.locator('#rbDefenderDw')).toHaveText(String(other));
    await expect(page.locator('#rbPoints')).toHaveText(String(points));
    await expect(page.locator('#playerScoreValue, #aiScoreValue')).toHaveText(
        [0, 1].map(seat => String(seat === winner ? points : 0))
    );
    return { title, knock, other, points, hands: hands.map(hand => hand.map(card => card.rank + card.suit)) };
}

for (const level of ['Easy', 'Normal', 'Sharp']) {
    test.describe(level, () => {
        for (const game of ['crapeights', 'turdrummy']) {
            test(`${game} finishes a restarted phone round with the correct score`, async ({ page }, testInfo) => {
                test.setTimeout(180_000);
                await restart(page, game, level);
                const result = game === 'crapeights' ? await eightsRound(page) : await rummyRound(page);
                await testInfo.attach('Final hands and score', { body: JSON.stringify(result), contentType: 'application/json' });
            });
        }
    });
}
