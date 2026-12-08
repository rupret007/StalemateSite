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
