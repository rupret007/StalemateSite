const { expect, test } = require('./fixtures');

test.use({ reducedMotion: 'reduce' });

function tableButton(page, action) {
    return page.locator(`#${action}Btn, [data-mobile-action="${action}"]`).filter({ visible: true });
}

async function deal(page, scenario) {
    await page.goto('/play/turdjack.html');
    await page.waitForFunction(() => Boolean(window.__turdjackDev));
    await page.evaluate(name => window.__turdjackDev.prepare(name), scenario);
    const bankroll = page.locator('#bankrollText');
    const start = Number((await bankroll.textContent()).replace(/[^0-9]/g, ''));
    await tableButton(page, 'deal').click();
    return start;
}

const formattedBankroll = balance => new RegExp('^\\$' + String(balance).replace(/(?=(\d{3})+$)(?!^)/g, ',?') + '$');

test('a push at 19 returns the full wager and leaves the saved bankroll intact', async ({ page }) => {
    const start = await deal(page, 'push-19');
    const bankroll = page.locator('#bankrollText');
    await expect(bankroll).toHaveText(formattedBankroll(start - 10));
    await tableButton(page, 'stand').click();

    await expect(page.locator('#pushesText')).toHaveText('1');
    await expect(page.locator('#lossesText')).toHaveText('0');
    await expect(bankroll).toHaveText(formattedBankroll(start));
    await expect(page.locator('#statusText')).toHaveAttribute('data-badge', 'PUSH');
    await expect(page.locator('#statusText')).toContainText('pushes at 19. $10 bet returned.');
    await expect(page.locator('#statusText')).toContainText('Bankroll unchanged.');
    await expect(page.locator('#dealerCards .playing-card').nth(1)).toHaveCSS('animation-name', 'none');

    await page.reload();
    await expect(bankroll).toHaveText(formattedBankroll(start));
});

test('an insured push at 19 explains both wagers after resuming the hand', async ({ page }) => {
    const start = await deal(page, 'insured-push-19');
    await page.getByRole('button', { name: /Yes.*insure/ }).click();
    await expect(page.locator('#bankrollText')).toHaveText(formattedBankroll(start - 15));
    await expect.poll(() => page.evaluate(() => window.Suite.table.load('turdjack.html')?.roundInsuranceLoss)).toBe(5);
    await page.reload();
    await expect(page.locator('#bankrollText')).toHaveText(formattedBankroll(start - 15));
    await tableButton(page, 'stand').click();

    await expect(page.locator('#pushesText')).toHaveText('1');
    await expect(page.locator('#lossesText')).toHaveText('0');
    await expect(page.locator('#bankrollText')).toHaveText(formattedBankroll(start - 5));
    const result = page.locator('#statusText');
    await expect(result).toContainText('pushes at 19. $10 bet returned.');
    await expect(result).toContainText('Insurance lost $5.');
    await expect(result).toContainText('Net this round: -$5.');
});

test('a split push and loss show each hand with the combined bankroll change', async ({ page }) => {
    const start = await deal(page, 'split-push-19');
    await tableButton(page, 'split').click();
    await tableButton(page, 'stand').click();
    await tableButton(page, 'stand').click();

    await expect(page.locator('#pushesText')).toHaveText('1');
    await expect(page.locator('#lossesText')).toHaveText('1');
    await expect(page.locator('#bankrollText')).toHaveText(formattedBankroll(start - 10));
    const result = page.locator('#statusText');
    await expect(result).toHaveAttribute('data-badge', 'SPLIT RESULTS');
    await expect(result).toContainText('Hand 1 pushes at 19. $10 bet returned.');
    await expect(result).toContainText('Hand 2 18 loses to dealer 19.');
    await expect(result).toContainText('Net this round: -$10.');
    await expect(result).toBeInViewport({ ratio: 1 });
});

test('Crapjack settles blackjack without covering the dealer cards', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.addInitScript(() => {
        window.jackSettlementOverlays = [];
        const observer = new MutationObserver(() => {
            for (const overlay of document.querySelectorAll('.suite-hype.show, #momentBanner.show')) {
                if (!window.jackSettlementOverlays.includes(overlay.textContent)) window.jackSettlementOverlays.push(overlay.textContent);
            }
        });
        observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    });
    const start = await deal(page, 'blackjack');
    await expect(page.locator('#statusText')).toContainText('Blackjack! Paid $25 at 3:2.');
    await expect(page.locator('#bankrollText')).toHaveText(formattedBankroll(start + 15));
    await expect(page.locator('#dealerCards .playing-card')).toHaveCount(2);
    await expect(page.locator('#dealerCards')).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => window.jackSettlementOverlays)).toEqual([]);
});

test.describe('Crapjack card motion', () => {
    test.use({ reducedMotion: 'no-preference' });

    test('dealer cards animate when dealt and stay still after a push', async ({ page }) => {
        await deal(page, 'push-19');
        const hole = page.locator('#dealerCards .playing-card').nth(1);
        await expect(hole).toHaveCSS('animation-name', 'dealFromShoe');

        await tableButton(page, 'stand').click();
        await expect(page.locator('#statusText')).toHaveAttribute('data-badge', 'PUSH');
        await expect(hole).toHaveCSS('animation-name', 'none');
    });
});

async function seedBankroll(page, chips) {
    await page.addInitScript(start => {
        if (localStorage.getItem('turdjackBankroll') === null) localStorage.setItem('turdjackBankroll', String(start));
    }, chips);
}

test('a $9 finish survives reload and offers Play again without erasing results', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedBankroll(page, 19);
    await deal(page, 'bust');
    const over = page.locator('#jackGameOver');
    const replay = over.getByRole('button', { name: 'Play again' });
    await expect(over).toBeHidden();
    await tableButton(page, 'hit').click();
    await expect(over).toContainText('Game over');
    await expect(over).toContainText('$9 left · $10 minimum bet');
    await expect(page.locator('#statusText')).toContainText('busts');
    await expect(page.locator('#jack-table')).toHaveAttribute('data-phase', 'over');
    await expect(page.locator('#dealBtn')).toBeDisabled();
    await expect(page.locator('[data-mobile-action="smart"]')).toBeDisabled();
    await expect(page.locator('[data-chip]:enabled')).toHaveCount(0);
    await expect(replay).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('n');
    await page.keyboard.press('b');
    await expect(page.locator('#statusText')).toContainText('busts');
    await expect(page.locator('#bankrollText')).toHaveText('$9');
    await page.reload();
    await expect(replay).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#bankrollText')).toHaveText('$9');
    await expect(page.locator('#lossesText')).toHaveText('1');
    await replay.click();
    await expect(over).toBeHidden();
    await expect(page.locator('#jack-table')).toHaveAttribute('data-phase', 'betting');
    await expect(page.locator('#playerCards .playing-card')).toHaveCount(0);
    await expect(page.locator('#lossesText')).toHaveText('1');
    expect(await page.evaluate(() => Number(localStorage.getItem('turdjackBankroll')))).toBeGreaterThanOrEqual(10);
    await page.locator('#mobileFeltChipRack [data-chip="10"]').click();
    await expect(page.locator('#betText')).toContainText('$10');
    await expect(tableButton(page, 'deal')).toBeEnabled();
});

test('an all-in hand can resume at zero and push back to the minimum', async ({ page }) => {
    await seedBankroll(page, 10);
    await deal(page, 'push-19');
    await expect(page.locator('#bankrollText')).toHaveText('$0');
    await page.reload();
    await expect(page.locator('#jackGameOver')).toBeHidden();
    await expect(page.locator('#bankrollText')).toHaveText('$0');
    await tableButton(page, 'stand').click();
    await expect(page.locator('#pushesText')).toHaveText('1');
    await expect(page.locator('#bankrollText')).toHaveText('$10');
    await expect(page.locator('#jackGameOver')).toBeHidden();
    await expect(tableButton(page, 'deal')).toBeEnabled();
});

test('all-in split hands settle together before checking the table minimum', async ({ page }) => {
    await seedBankroll(page, 20);
    await deal(page, 'split-push-19');
    await tableButton(page, 'split').click();
    await expect(page.locator('#bankrollText')).toHaveText('$0');
    await tableButton(page, 'stand').click();
    await expect(page.locator('#jackGameOver')).toBeHidden();
    await tableButton(page, 'stand').click();
    await expect(page.locator('#bankrollText')).toHaveText('$10');
    await expect(tableButton(page, 'deal')).toBeEnabled();
    await expect(page.locator('#jackGameOver')).toBeHidden();
});

test('dealer blackjack on the last $10 ends the game immediately at zero', async ({ page }) => {
    await seedBankroll(page, 10);
    await deal(page, 'insurance');
    await expect(page.locator('#jackGameOver')).toContainText('$0 left · $10 minimum bet');
    await expect(page.locator('#statusText')).toContainText('Dealer blackjack');
    await expect(page.locator('#jackPlayAgain')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#rebetBtn')).toBeDisabled();
});

test('Crapjack recommends a hit on unsplittable aces against a six', async ({ page }) => {
    await seedBankroll(page, 10);
    await page.goto('/play/turdjack.html');
    await page.waitForFunction(() => Boolean(window.__turdjackDev));
    await page.evaluate(async () => {
        const { TURDJACK_DEV_DEAL_ORDER } = await import('./games/turdjack-dev-scenarios.js');
        const { card } = await import('./games/turdjack-shoe-seed.js');
        TURDJACK_DEV_DEAL_ORDER.split = [card('A', 'H'), card('6', 'D'), card('A', 'S'), card('9', 'C')];
        window.__turdjackDev.prepare('split');
    });
    await tableButton(page, 'deal').click();
    await expect(page.locator('#bankrollText')).toHaveText('$0');
    await expect(page.locator('#hintText')).toContainText('Hint: Hit.');
});
