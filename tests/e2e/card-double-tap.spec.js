const { test, expect } = require('./fixtures');

test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });

test('rapidly double-tapping one playable card consumes exactly one move', async ({ page }) => {
    await page.goto('/play/crapeights.html');
    await page.locator('#quickStartBtn').tap();
    await expect(page.locator('#playerHand button')).toHaveCount(7);

    // Put a matching non-wild card in the fan without duplicating any card.
    const id = await page.evaluate(() => {
        const hand = players[0].hand;
        const playable = (card) => isPlayable(card) && card.rank !== '8';
        if (!playable(hand[0])) {
            const piles = [deck, ...players.map(player => player.hand)];
            const source = piles.find(pile => pile.some(playable));
            const at = source.findIndex(playable);
            [hand[0], source[at]] = [source[at], hand[0]];
        }
        updateAll();
        return hand[0].id;
    });

    const before = await page.evaluate(() => ({
        hand: players[0].hand.length,
        discard: discard.length,
        plays: historyLog.filter(line => line.includes('You played')).length,
        currentPlayer
    }));
    expect(before).toEqual({ hand: 7, discard: 1, plays: 0, currentPlayer: 0 });

    const card = page.locator(`#playerHand [data-card-id="${id}"]`);
    const box = await card.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.touchscreen.tap(x, y);
    await page.touchscreen.tap(x, y);

    // Exactly one card left the hand and entered the discard on the human's one move.
    await expect(page.locator('#playerHand button')).toHaveCount(6);
    await expect(card).toHaveCount(0);
    const afterDoubleTap = await page.evaluate(() => ({
        hand: players[0].hand.length,
        discard: discard.length,
        plays: historyLog.filter(line => line.includes('You played')).length,
        currentPlayer
    }));
    expect(afterDoubleTap).toEqual({ hand: 6, discard: 2, plays: 1, currentPlayer: 1 });
    await expect(page.locator('#statusText')).toContainText('You played');

    // Turn progression continues normally: the AI seats play, then it is the human's turn again
    // with the same 6-card hand and no second human move.
    await expect.poll(() => page.evaluate(() => currentPlayer), { timeout: 12000 }).toBe(0);
    const afterRoundTrip = await page.evaluate(() => ({
        hand: players[0].hand.length,
        plays: historyLog.filter(line => line.includes('You played')).length,
        discard: discard.length,
        status: document.getElementById('statusText').textContent
    }));
    expect(afterRoundTrip.hand).toBe(6);
    expect(afterRoundTrip.plays).toBe(1);
    expect(afterRoundTrip.discard).toBeGreaterThan(2);
    await expect(page.locator('#playTable')).toHaveAttribute('data-table-mode', 'match');
});
