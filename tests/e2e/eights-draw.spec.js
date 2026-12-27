const { test, expect } = require('./fixtures');

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });

test('an unmatched draw keeps a previously playable card available', async ({ page }) => {
    await page.goto('/play/crapeights.html');
    await page.locator('#quickStartBtn').tap();
    // The only match sorts last. Drawing a spade pushes it onto the next page at 390px.
    const id = await page.evaluate(() => {
        const hand = players[0].hand;
        const piles = [deck, discard, ...players.map(player => player.hand)];
        function put(target, index, rank, suit) {
            const predicate = card => card.rank === rank && card.suit === suit;
            const source = piles.find(pile => pile.some(predicate));
            const at = source.findIndex(predicate);
            [target[index], source[at]] = [source[at], target[index]];
        }
        put(discard, discard.length - 1, '5', 'C');
        activeSuit = topCard().suit;
        put(hand, 0, 'K', 'C');
        ['A', '2', '3', '4', '6', '7'].forEach((rank, i) => put(hand, i + 1, rank, 'S'));
        put(deck, deck.length - 1, '9', 'S');
        updateAll();
        return hand[0].id;
    });
    const match = page.locator('#playerHand [data-card-id="' + id + '"]');
    await expect(match).toBeVisible();
    await expect(match).toHaveAccessibleName('K of Clubs, playable');
    await page.locator('#drawBtn').tap();
    await expect(page.locator('#playerHand button')).toHaveCount(8);
    // Wait beyond the automatic pass delay for hands with no legal play.
    await page.waitForTimeout(650);
    await expect(page.locator('#turnText')).toHaveText('You', { timeout: 500 });
    await expect(page.locator('#passBtn')).toBeEnabled();
    await page.getByRole('button', { name: 'Next cards' }).tap();
    await expect(match).toBeVisible();
    await match.tap();
    await page.locator('#playBtn').tap();
    await expect(match).toHaveCount(0);
});
