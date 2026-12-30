const { test, expect } = require('./fixtures');

test.describe.configure({ timeout: 45000 });

async function skipGuide(page) {
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdspades.html': true }));
    });
}

async function waitForPlayerBid(page) {
    await expect(page.locator('#lockBid')).toBeEnabled();
    await expect.poll(() => page.evaluate(() => window.state.phase === 'bidding' && window.state.bidTurn === 0)).toBe(true);
}

async function waitForPlayerTurnWithTwoLegalCards(page) {
    for (let i = 0; i < 80; i += 1) {
        const info = await page.evaluate(() => ({
            phase: window.state.phase,
            turn: window.state.currentPlayer,
            legal: window.state.phase === 'play' ? window.legalCards(0).map(card => card.id) : []
        }));
        if (info.phase === 'play' && info.turn === 0 && info.legal.length >= 2) return;
        if (info.phase === 'play' && info.turn === 0 && info.legal.length === 1) {
            await page.evaluate(id => {
                window.state.selected = id;
                window.render();
                document.querySelector('#playBtn').click();
            }, info.legal[0]);
        }
        await page.waitForTimeout(250);
    }
    const last = await page.evaluate(() => ({
        phase: window.state.phase,
        turn: window.state.currentPlayer,
        bidTurn: window.state.bidTurn,
        legal: window.state.phase === 'play' ? window.legalCards(0).length : 0
    }));
    throw new Error('Timed out waiting for a Spades turn with two legal cards: ' + JSON.stringify(last));
}

async function lockDefaultBidAndWaitForTurn(page) {
    await waitForPlayerBid(page);
    await page.locator('#lockBid').click();
    await waitForPlayerTurnWithTwoLegalCards(page);
}

test('Quick Start then Enter on a focused hand card does not lock the default bid', async ({ page }) => {
    await page.goto('/play/turdspades.html');
    await page.locator('#quickStart').click();
    await expect(page.locator('#guide')).toBeHidden();
    await waitForPlayerBid(page);

    const card = page.locator('#youCards button[data-id]').first();
    await card.focus();
    await expect(card).toBeFocused();
    await page.keyboard.press('Enter');

    await expect.poll(() => page.evaluate(() => ({
        phase: window.state.phase,
        bid: window.state.bids[0],
        choice: window.state.bidChoice,
        turn: window.state.bidTurn
    }))).toEqual({ phase: 'bidding', bid: null, choice: 4, turn: 0 });
    await expect(page.locator('#lockBid')).toBeEnabled();
});

test('Enter plays the focused legal card after Tab moves off the arrow-selected card', async ({ page }) => {
    await skipGuide(page);
    await page.goto('/play/turdspades.html');
    await lockDefaultBidAndWaitForTurn(page);

    await page.keyboard.press('ArrowRight');
    const selectedA = await page.evaluate(() => window.state.selected);
    expect(selectedA).toBeTruthy();
    await expect(page.locator(`#youCards button[data-id="${selectedA}"]`)).toBeFocused();

    let focusedB = null;
    for (let i = 0; i < 16 && (!focusedB || focusedB === selectedA); i += 1) {
        await page.keyboard.press('Tab');
        focusedB = await page.evaluate(() => document.activeElement?.dataset?.id || null);
    }
    expect(focusedB).toBeTruthy();
    expect(focusedB).not.toBe(selectedA);

    const before = await page.evaluate(() => window.state.hands[0].map(card => card.id));
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => window.state.hands[0].map(card => card.id))).not.toEqual(before);

    const after = await page.evaluate(() => window.state.hands[0].map(card => card.id));
    expect(after).not.toContain(focusedB);
    expect(after).toContain(selectedA);
});

test('Lock Bid and Enter away from the hand still commit the chosen bid', async ({ page }) => {
    await skipGuide(page);
    await page.goto('/play/turdspades.html');
    await waitForPlayerBid(page);
    await page.locator('#bidUp').click();
    await expect(page.locator('#bidV')).toHaveText('5');
    await page.locator('#lockBid').focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => window.state.bids[0])).toBe(5);
});

test('Arrow keys still move the selected hand card on your turn', async ({ page }) => {
    await skipGuide(page);
    await page.goto('/play/turdspades.html');
    await lockDefaultBidAndWaitForTurn(page);

    await page.keyboard.press('ArrowRight');
    const first = await page.evaluate(() => window.state.selected);
    await page.keyboard.press('ArrowRight');
    const second = await page.evaluate(() => window.state.selected);
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    await expect(page.locator(`#youCards button[data-id="${second}"]`)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(id => window.state.hands[0].some(card => card.id === id), second)).toBe(false);
});

test('Space on a focused hand card does not lock a bid or play a different card', async ({ page }) => {
    await skipGuide(page);
    await page.goto('/play/turdspades.html');
    await waitForPlayerBid(page);
    const bidCard = page.locator('#youCards button[data-id]').first();
    await bidCard.focus();
    await page.keyboard.press('Space');
    await expect.poll(() => page.evaluate(() => window.state.bids[0])).toBeNull();

    await page.locator('#lockBid').click();
    await waitForPlayerTurnWithTwoLegalCards(page);
    await page.keyboard.press('ArrowRight');
    const selectedA = await page.evaluate(() => window.state.selected);
    let focusedB = null;
    for (let i = 0; i < 16 && (!focusedB || focusedB === selectedA); i += 1) {
        await page.keyboard.press('Tab');
        focusedB = await page.evaluate(() => document.activeElement?.dataset?.id || null);
    }
    expect(focusedB).toBeTruthy();
    expect(focusedB).not.toBe(selectedA);
    const before = await page.evaluate(() => window.state.hands[0].map(card => card.id));
    await page.keyboard.press('Space');
    const after = await page.evaluate(() => ({
        hand: window.state.hands[0].map(card => card.id),
        selected: window.state.selected
    }));
    expect(after.hand).toEqual(before);
    expect(after.hand).toContain(selectedA);
    expect(after.selected === focusedB || after.selected === selectedA || after.selected === null).toBe(true);
});

test('Tap still selects a card and Play Selected plays it', async ({ page }) => {
    await skipGuide(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/play/turdspades.html');
    await lockDefaultBidAndWaitForTurn(page);

    const legalId = await page.evaluate(() => window.legalCards(0)[0].id);
    await page.locator(`#youCards button[data-id="${legalId}"]`).click();
    await expect.poll(() => page.evaluate(() => window.state.selected)).toBe(legalId);
    await page.locator('#playBtn').click();
    await expect.poll(() => page.evaluate(id => window.state.hands[0].some(card => card.id === id), legalId)).toBe(false);
});

test.describe('Spades guide on a short phone', () => {
    test.use({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });

    test('keeps the rules guide inside the 375x667 viewport', async ({ page }) => {
        await page.goto('/play/turdspades.html');
        const guide = page.locator('#guide');
        const card = page.locator('#guide .guide-card');
        await expect(guide).toBeVisible();
        await expect(page.locator('#quickStart')).toBeVisible();

        const metrics = await page.evaluate(() => {
            const root = document.documentElement;
            const overlay = document.querySelector('#guide');
            const panel = document.querySelector('#guide .guide-card');
            const start = document.querySelector('#quickStart');
            const close = document.querySelector('#closeGuide');
            const box = panel.getBoundingClientRect();
            const startBox = start.getBoundingClientRect();
            const closeBox = close.getBoundingClientRect();
            return {
                pageOverflowX: root.scrollWidth - root.clientWidth,
                overlayOverflowX: overlay.scrollWidth - overlay.clientWidth,
                panelOverflowX: panel.scrollWidth - panel.clientWidth,
                panelLeft: box.left,
                panelRight: box.right,
                panelTop: box.top,
                panelBottom: box.bottom,
                startVisible: startBox.bottom > 0 && startBox.top < innerHeight && startBox.width >= 44 && startBox.height >= 44,
                closeReachable: closeBox.width >= 44 && closeBox.height >= 44,
                overflowingKids: [...panel.querySelectorAll('*')].filter(el => {
                    const r = el.getBoundingClientRect();
                    return r.right > box.right + 1 || r.left < box.left - 1;
                }).map(el => el.id || el.className || el.tagName),
                viewport: { width: innerWidth, height: innerHeight }
            };
        });

        expect(metrics.viewport).toEqual({ width: 375, height: 667 });
        expect(metrics.pageOverflowX).toBeLessThanOrEqual(1);
        expect(metrics.overlayOverflowX).toBeLessThanOrEqual(1);
        expect(metrics.panelOverflowX).toBeLessThanOrEqual(1);
        expect(metrics.overflowingKids).toEqual([]);
        expect(metrics.panelLeft).toBeGreaterThanOrEqual(-1);
        expect(metrics.panelRight).toBeLessThanOrEqual(376);
        expect(metrics.panelTop).toBeGreaterThanOrEqual(-1);
        expect(metrics.startVisible).toBe(true);
        expect(metrics.closeReachable).toBe(true);

        await page.locator('#quickStart').scrollIntoViewIfNeeded();
        await expect(page.locator('#quickStart')).toBeInViewport();
        await page.locator('#closeGuide').scrollIntoViewIfNeeded();
        await expect(page.locator('#closeGuide')).toBeInViewport();
    });
});

async function startTurdanoid(page, mode) {
    await page.addInitScript(() => localStorage.setItem('turdanoid_v3_coach_v1', '1'));
    await page.goto('/play/TurdAnoid.html');
    if (mode === 'boss') await page.locator('#btnBoss').click();
    else await page.locator('#btnStart').click();
    await expect(page.locator('#titleScreen')).toHaveAttribute('aria-hidden', 'true');
    await expect.poll(() => page.evaluate(() => window.__turdanoid.state)).toBe('playing');
    await expect.poll(() => page.evaluate(() => window.__turdanoid.gameMode)).toBe(mode);
}

async function sendKey(page, key, repeat) {
    await page.evaluate(({ key, repeat }) => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true }));
    }, { key, repeat });
}

for (const mode of ['classic', 'boss']) {
    test(`Turdanoid ${mode} ignores held P and R key repeat`, async ({ page }) => {
        await startTurdanoid(page, mode);

        await sendKey(page, 'p', false);
        await expect.poll(() => page.evaluate(() => window.__turdanoid.state)).toBe('paused');
        await sendKey(page, 'p', true);
        await expect.poll(() => page.evaluate(() => window.__turdanoid.state)).toBe('paused');

        await sendKey(page, 'p', false);
        await expect.poll(() => page.evaluate(() => window.__turdanoid.state)).toBe('playing');

        await page.evaluate(() => { window.__turdanoid.score = 77; });
        await sendKey(page, 'r', false);
        await expect.poll(() => page.evaluate(() => window.__turdanoid.score)).toBe(0);
        await page.evaluate(() => { window.__turdanoid.score = 77; });
        await sendKey(page, 'r', true);
        await sendKey(page, 'R', true);
        await expect.poll(() => page.evaluate(() => window.__turdanoid.score)).toBe(77);
    });
}

test.describe('New Match after a scored phone hand', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });

    test('Spades clears the scores and opens bidding with the fresh bid', async ({ page }) => {
        test.setTimeout(120_000);
        await page.goto('/play/turdspades.html');
        await page.locator('#quickStart').tap();

        const lockBid = page.locator('#lockBid');
        const bid = page.locator('#bidV');
        const nil = page.locator('#bidNil');
        const scores = page.locator('#teamAV, #teamBV');
        await expect(lockBid).toBeEnabled();
        const freshBid = await bid.innerText();
        const freshScores = await scores.allTextContents();

        await page.locator('#bidUp').tap();
        await nil.tap();
        await lockBid.tap();
        for (let trick = 0; trick < 13; trick++) {
            await expect(page.locator('#handGuidance')).toContainText('Your turn');
            const card = page.locator('#youCards button:enabled').first();
            // Tap the exposed rank in the overlapping phone hand.
            await card.tap({ position: { x: 8, y: 12 } });
            await page.locator('#playBtn').tap();
        }
        await expect(page.locator('#nextRoundDock')).toBeEnabled();
        await expect(scores).not.toHaveText(freshScores);

        await page.locator('#tsTableMenu summary').tap();
        page.once('dialog', dialog => dialog.accept());
        await page.locator('#newMatchBtn').tap();
        await expect(lockBid).toBeEnabled();
        await expect(scores).toHaveText(freshScores);
        await expect(page.locator('#roundV')).toHaveText('1');
        await expect(page.locator('#youCards button')).toHaveCount(13);
        await expect(bid).toHaveText(freshBid);
        await expect(nil).toHaveAttribute('aria-pressed', 'false');
    });
});
