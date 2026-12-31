const { test, expect } = require('./fixtures');

test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });

test('rapidly double-tapping one playable card consumes exactly one move', async ({ page }) => {
    await page.clock.install();
    await page.goto('/play/crapeights.html');
    // Deal from the game's own cards. Each opponent's only match is the next spade.
    await page.evaluate(() => {
        const cards = new Map([...deck, ...discard, ...players.flatMap(player => player.hand)]
            .map(card => [card.rank + card.suit, card]));
        function take(face) {
            const card = cards.get(face);
            if (!cards.delete(face)) throw new Error(`Missing or repeated fixture card: ${face}`);
            return card;
        }
        const hands = [
            ['3S', 'AH', '4H', '5H', '6H', '7H', '9H'],
            ['4S', 'AD', '5D', '6D', '7D', '9D', '10D'],
            ['5S', 'AC', '3C', '6C', '7C', '9C', '10C'],
            ['6S', '3H', '10H', 'KH', '3D', '4D', 'KD']
        ];
        players.forEach((player, seat) => { player.hand = hands[seat].map(take); });
        discard = [take('KS')];
        activeSuit = topCard().suit;
        deck = [...cards.values()];
        // As in startRound, reveal this deal's match even if the shuffle opened page two.
        ui.playerHand.setAttribute('data-reveal-opening-play', '');
        updateAll();
    });
    await page.locator('#quickStartBtn').tap();
    await expect(page.locator('#playerHand button')).toHaveCount(7);

    const before = await page.evaluate(() => ({
        hand: players[0].hand.length,
        discard: discard.length,
        plays: historyLog.filter(line => line.includes('You played')).length,
        currentPlayer
    }));
    expect(before).toEqual({ hand: 7, discard: 1, plays: 0, currentPlayer: 0 });

    const card = page.locator('#playerHand [data-rank="3"][data-suit="S"]');
    await expect(card).toBeVisible();
    await expect(card).toHaveAccessibleName('3 of Spades, playable');
    await card.scrollIntoViewIfNeeded();
    // Hold the AI timer until the intermediate turn has been checked.
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 1000));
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
    await page.clock.resume();
    await expect.poll(() => page.evaluate(() => currentPlayer), { timeout: 12000 }).toBe(0);
    const afterRoundTrip = await page.evaluate(() => ({
        hand: players[0].hand.length,
        plays: historyLog.filter(line => line.includes('You played')).length,
        discard: discard.map(card => card.rank + card.suit),
        opponentHands: players.slice(1).map(player => player.hand.length)
    }));
    expect(afterRoundTrip.hand).toBe(6);
    expect(afterRoundTrip.plays).toBe(1);
    expect(afterRoundTrip.discard).toEqual(['KS', '3S', '4S', '5S', '6S']);
    expect(afterRoundTrip.opponentHands).toEqual([6, 6, 6]);
    await expect(page.locator('#playTable')).toHaveAttribute('data-table-mode', 'match');
});
