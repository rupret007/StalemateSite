const { test, expect } = require('./fixtures');

test('Spades bid controls preserve the hand and announce the current choice after Nil', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdspades.html': true })));
    await page.goto('/play/turdspades.html');
    await page.waitForSelector('#bidChips button[data-bid="3"]', { state: 'attached' });
    const choices = await page.evaluate(() => {
        const hand = document.querySelector('#youCards').firstElementChild;
        const pick = selector => {
            document.querySelector(selector).click();
            return {
                amount: document.querySelector('#bidV').textContent,
                message: document.querySelector('#msg').textContent,
                sameHand: !!hand && hand === document.querySelector('#youCards').firstElementChild,
                active: document.querySelector('#bidChips .active')?.dataset.bid
            };
        };
        return [pick('#bidNil'), pick('#bidUp'), pick('#bidUp'), pick('#bidChips [data-bid="3"]'), pick('#bidDown')];
    });
    expect(choices.map(c => c.amount)).toEqual(['NIL', '1', '2', '3', '2']);
    expect(choices.map(c => c.active)).toEqual(['0', '1', '2', '3', '2']);
    for (const c of choices.slice(1)) expect(c.message).toContain('Bid ' + c.amount + ' selected.');
    expect(choices.every(c => c.sameHand)).toBe(true);
    await page.reload();
    await expect(page.locator('#bidV')).toHaveText('2');
    await expect(page.locator('#bidChips .active')).toHaveAttribute('data-bid', '2');
    const warnings = await page.evaluate(() => {
        const banner = document.querySelector('#tsBagWarn');
        state.bags = [9, 7];
        renderStats();
        const text = banner.textContent;
        const alarm = banner.matches('.show.alarm');
        state.bags = [0, 0];
        renderStats();
        return { text, alarm, cleared: !banner.matches('.show, .alarm') };
    });
    expect(warnings.text).toContain('US BAGS: 9');
    expect(warnings.text).toContain('THEY: 7');
    expect(warnings.alarm && warnings.cleared).toBe(true);
});

test('Rummy score meter uses the current hand immediately and stays quiet between actions', async ({ page }) => {
    await page.goto('/play/turdrummy.html');
    await page.locator('#startRoundBtn').click();
    const skip = page.locator('#coachSkipBtn');
    if (await skip.isVisible()) await skip.click();
    await expect(page.locator('#drawStockBtn')).toBeEnabled();
    const result = await page.evaluate(() => {
        const meter = document.querySelector('#trDeadwoodValue');
        const read = () => meter.textContent === document.querySelector('#deadwoodValue').dataset.counter + ' pts';
        const dealt = read();
        document.querySelector('#drawStockBtn').click();
        const drawn = read();
        return { dealt, drawn, cards: document.querySelectorAll('#playerHand button[data-card-id]').length };
    });
    expect(result).toEqual({ dealt: true, drawn: true, cards: 11 });
    await page.reload();
    const changes = await page.evaluate(async () => {
        const meter = document.querySelector('#trDeadwoodValue');
        const observer = new MutationObserver(records => { count += records.length; });
        let count = 0;
        observer.observe(meter, { childList: true });
        await new Promise(resolve => setTimeout(resolve, 850));
        observer.disconnect();
        return { count, current: meter.textContent === document.querySelector('#deadwoodValue').dataset.counter + ' pts' };
    });
    expect(changes).toEqual({ count: 0, current: true });
});
