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

// Read the table the way a screen reader does: Chromium's accessibility tree,
// not the DOM. Text that has faded out or been clipped away is still exposed
// here, which is exactly how a stale receipt or play announcement survives.
async function accessibleTable(page) {
    const cdp = await page.context().newCDPSession(page);
    try {
        await cdp.send('Accessibility.enable');
        await cdp.send('DOM.enable');
        const { nodes } = await cdp.send('Accessibility.getFullAXTree');
        const byId = new Map(nodes.map(node => [node.nodeId, node]));
        const squash = text => text.replace(/\s+/g, ' ').trim();
        const texts = id => {
            const node = byId.get(id);
            if (!node) return [];
            if (!node.ignored && node.role?.value === 'StaticText') return [node.name?.value || ''];
            return (node.childIds || []).flatMap(texts);
        };
        const main = nodes.find(node => !node.ignored && node.role?.value === 'main');
        if (!main) throw new Error('The Spades table has no main landmark in the accessibility tree');
        // Status regions under main, in document order.
        const statuses = [];
        const walk = id => {
            const node = byId.get(id);
            if (!node) return;
            if (!node.ignored && node.role?.value === 'status') {
                statuses.push(squash(texts(id).join(' ')));
                return;
            }
            for (const child of node.childIds || []) walk(child);
        };
        walk(main.nodeId);
        // The regions that carry a play, a score or a celebration, which a
        // deal has to start without.
        const region = async selector => {
            const { result } = await cdp.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})` });
            if (!result.objectId) return '';
            const { node } = await cdp.send('DOM.describeNode', { objectId: result.objectId });
            const { nodes: regionNodes } = await cdp.send('Accessibility.queryAXTree', { backendNodeId: node.backendNodeId });
            return squash(regionNodes.filter(n => !n.ignored && n.role?.value === 'StaticText').map(n => n.name?.value || '').join(' '));
        };
        return {
            statuses,
            announcer: await region('#tsTableAnnouncer'),
            receipt: await region('#tsReceiptOverlay'),
            botHint: await region('#tsBotHint'),
            trophy: await region('#tsTrophy')
        };
    } finally {
        await cdp.detach();
    }
}

const BIDDING_TURN = 'Status: Set your bid and lock it.';

// Give every seat all four suits on the opening deal. If East breaks spades,
// the trump announcement immediately replaces the play these tests check.
async function openTableWithEastFollowingSuit(page) {
    await page.addInitScript(() => {
        const random = crypto.getRandomValues.bind(crypto);
        // Always swapping with index zero rotates the suit-ordered deck by one.
        crypto.getRandomValues = values => values instanceof Uint32Array && values.length === 1
            ? values.fill(0) : random(values);
        window.addEventListener('turdspades:round-dealt', () => {
            delete crypto.getRandomValues;
        }, { once: true });
    });
    await page.goto('/play/turdspades.html');
}

async function startNextRound(page) {
    await page.locator('#nextRoundDock').tap();
    await expect(page.locator('#lockBid')).toBeEnabled();
    await expect(page.locator('#roundV')).toHaveText('2');
}

// Phones tap the menu; the desktop table clicks it.
async function startNewMatch(page, tap = true) {
    const press = tap ? 'tap' : 'click';
    await page.locator('#tsTableMenu summary')[press]();
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#newMatchBtn')[press]();
    await expect(page.locator('#lockBid')).toBeEnabled();
    await expect(page.locator('#roundV')).toHaveText('1');
}

// A restart must leave the table as a fresh deal presents it: the table's own
// status line first, and nothing left in the play, score and celebration regions.
async function expectFreshDeal(page, fresh) {
    expect(fresh.statuses[0]).toBe(BIDDING_TURN);
    await expect.poll(() => accessibleTable(page)).toMatchObject({ announcer: '', receipt: '', botHint: '', trophy: '' });
    const table = await accessibleTable(page);
    expect(table.statuses[0]).toBe(fresh.statuses[0]);
}

async function playPhoneHand(page, tricks = 13) {
    for (let trick = 0; trick < tricks; trick += 1) {
        await expect(page.locator('#handGuidance')).toContainText('Your turn');
        // Tap the exposed rank in the overlapping phone hand.
        await page.locator('#youCards button:enabled').first().tap({ position: { x: 8, y: 12 } });
        await page.locator('#playBtn').tap();
    }
}

test.describe('New Match resets the accessible table', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });

    test('a scored hand leaves no scoring status or receipt behind', async ({ page }) => {
        test.setTimeout(120_000);
        await page.goto('/play/turdspades.html');
        await page.locator('#quickStart').tap();
        const lockBid = page.locator('#lockBid');
        await expect(lockBid).toBeEnabled();
        const fresh = await accessibleTable(page);

        await lockBid.tap();
        await playPhoneHand(page);
        await expect(page.locator('#nextRoundDock')).toBeEnabled();

        // The previous hand really is exposed before the restart.
        const stale = await accessibleTable(page);
        expect(stale.announcer).toMatch(/^Round scored\. Your team [+-]\d+\.$/);
        expect(stale.receipt).toContain('Round total:');

        // Leaving the scored hand, by either route, starts the next deal clean.
        await startNextRound(page);
        await expectFreshDeal(page, fresh);
        await startNewMatch(page);
        await expectFreshDeal(page, fresh);
    });

    test('a trick in progress leaves no last-play announcement behind', async ({ page }) => {
        test.setTimeout(120_000);
        await openTableWithEastFollowingSuit(page);
        await page.locator('#quickStart').tap();
        const lockBid = page.locator('#lockBid');
        await expect(lockBid).toBeEnabled();
        const fresh = await accessibleTable(page);

        // West leads, then North and East play: the table waits on your card.
        await lockBid.tap();
        await expect(page.locator('#handGuidance')).toContainText('Your turn');
        const stale = await accessibleTable(page);
        expect(stale.announcer).toMatch(/^East plays /);

        await startNewMatch(page);
        await expectFreshDeal(page, fresh);
    });

    test('a won match leaves no trophy or match status behind', async ({ page }) => {
        test.setTimeout(120_000);
        await page.goto('/play/turdspades.html');
        await page.locator('#quickStart').tap();
        const lockBid = page.locator('#lockBid');
        await expect(lockBid).toBeEnabled();
        const fresh = await accessibleTable(page);

        await lockBid.tap();
        await playPhoneHand(page, 12);
        // Put the match beyond reach of any final delta so the last trick settles it.
        await expect(page.locator('#handGuidance')).toContainText('Your turn');
        await page.evaluate(() => { window.state.scores[0] = 500; });
        await page.locator('#youCards button:enabled').first().tap({ position: { x: 8, y: 12 } });
        await page.locator('#playBtn').tap();
        await expect(page.locator('#msg')).toContainText('Match complete');

        const stale = await accessibleTable(page);
        expect(stale.announcer).toMatch(/^Match over\. Your team [+-]\d+ this round\.$/);
        // The receipt and trophy headings are uppercased by CSS, which the accessibility tree reflects.
        expect(stale.receipt).toMatch(/match settled/i);
        expect(stale.trophy).toMatch(/sewer royalty!/i);

        await startNewMatch(page);
        await expectFreshDeal(page, fresh);
    });
});

test.describe('New Match resets the accessible desktop table', () => {
    test('a trick in progress leaves no bot hint behind', async ({ page }) => {
        await openTableWithEastFollowingSuit(page);
        await page.locator('#quickStart').click();
        const lockBid = page.locator('#lockBid');
        await expect(lockBid).toBeEnabled();
        const fresh = await accessibleTable(page);

        // The phone layout hides the bot hint, so only a wide table exposes it.
        await lockBid.click();
        await expect(page.locator('#handGuidance')).toContainText('Your turn');
        const stale = await accessibleTable(page);
        expect(stale.announcer).toMatch(/^East plays /);
        expect(stale.botHint).toMatch(/^East /);

        await startNewMatch(page, false);
        await expectFreshDeal(page, fresh);
    });
});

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
