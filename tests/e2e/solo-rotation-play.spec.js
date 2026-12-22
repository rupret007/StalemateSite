const { test, expect } = require('@playwright/test');

test.beforeEach(async ({ context }) => {
    await context.route('**/*goatcounter.com/**', route => route.abort());
});

async function rotatePhone(page) {
    const size = page.viewportSize();
    await page.setViewportSize({ width: Math.max(size.height, 568), height: Math.min(size.width, 390) });
}

test('Turdtris Run Menu keeps all three difficulty options separate from movement settings', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.click();
    await page.locator('.mobile-menu summary').click();
    const menu = page.locator('.mobile-menu-actions');
    const options = menu.locator('.suite-difficulty-btn');
    await expect(options).toHaveCount(3);
    await options.last().scrollIntoViewIfNeeded();
    const fit = await menu.evaluate(panel => {
        const settings = panel.querySelector('.run-settings').getBoundingClientRect();
        const buttons = [...panel.querySelectorAll('.suite-difficulty-btn')];
        return {
            noOverflow: panel.scrollWidth <= panel.clientWidth,
            clear: buttons.every(button => {
                const r = button.getBoundingClientRect();
                return r.width >= 44 && r.height >= 44 && (r.bottom <= settings.top || r.top >= settings.bottom)
                    && button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
            }),
            selectors: [...panel.querySelectorAll('.run-settings select')].map(select => select.getBoundingClientRect().height >= 44)
        };
    });
    expect(fit).toEqual({ noOverflow: true, clear: true, selectors: [true, true, true, true] });
    await options.last().click();
    await expect(options.last()).toHaveAttribute('aria-pressed', 'true');
});

test('Turdtris auto-pauses on rotation and resumes the same piece', async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.click();
    await expect(page.locator('#game')).toBeVisible();
    await expect.poll(() => page.evaluate(() => tetromino && tetromino.name)).toBeTruthy();
    const piece = await page.evaluate(() => tetromino.name);
    const board = page.locator('#game');
    // Changing the backing dimensions clears every pixel. Even a delayed
    // next animation frame must not expose an empty board to the player.
    const resize = await board.evaluate(canvas => {
        const piece = tetromino;
        fitBoardBackingStore();
        const target = canvas.width;
        canvas.width = target - 1;
        fitBoardBackingStore();
        const alpha = canvas.getContext('2d').getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data[3];
        return { samePiece: piece === tetromino, sized: canvas.width === target, drawn: alpha > 0, running: !paused && !gameOver };
    });
    expect(resize).toEqual({ samePiece: true, sized: true, drawn: true, running: true });
    await board.focus();
    // Mobile Chromium can dispatch this before the landscape viewport has settled.
    await page.evaluate(() => window.dispatchEvent(new Event('orientationchange')));
    expect(await page.evaluate(() => paused)).toBe(false);
    await rotatePhone(page);
    const pause = page.getByRole('dialog', { name: 'Paused', exact: true });
    const resume = pause.getByRole('button', { name: 'Resume', exact: true });
    await expect(pause).toBeVisible();
    await expect(pause).toHaveAttribute('aria-modal', 'true');
    await expect.poll(() => page.evaluate(() => paused)).toBe(true);
    expect(await page.evaluate(() => tetromino && tetromino.name)).toBe(piece);
    await expect(resume).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(resume).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => paused)).toBe(false);
    await expect(board).toBeFocused();
    expect(await page.evaluate(() => tetromino && tetromino.name)).toBe(piece);
});

test('Turdtris keyboard pause moves focus to Resume and returns it to the board', async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.click();
    const board = page.locator('#game');
    await expect.poll(() => page.evaluate(() => tetromino && tetromino.name)).toBeTruthy();
    await board.focus();
    await board.press('p');
    const dialog = page.getByRole('dialog', { name: 'Paused', exact: true });
    const resume = dialog.getByRole('button', { name: 'Resume', exact: true });
    await expect(resume).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(resume).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(board).toBeFocused();
});

test('Turdanoid auto-pauses on rotation and keeps the live ball', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('turdanoid_v3_coach_v1', '1'));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/play/TurdAnoid.html');
    await page.locator('#btnStart').click();
    await expect(page.locator('#titleScreen')).toHaveAttribute('aria-hidden', 'true');
    const before = await page.evaluate(() => ({
        state: window.__turdanoid.state,
        balls: window.__turdanoid.balls.length,
        lives: window.__turdanoid.lives
    }));
    expect(before.state).toBe('playing');
    await rotatePhone(page);
    await expect(page.locator('#pauseScreen')).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__turdanoid.state)).toBe('paused');
    expect(await page.evaluate(() => ({
        balls: window.__turdanoid.balls.length,
        lives: window.__turdanoid.lives
    }))).toEqual({ balls: before.balls, lives: before.lives });
    await page.locator('#btnResume').click();
    await expect.poll(() => page.evaluate(() => window.__turdanoid.state)).toBe('playing');
});

test('Spades keeps all thirteen cards usable before and after rotation', async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdspades.html': true }));
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/play/turdspades.html');
    const close = page.locator('#closeGuide');
    if (await close.isVisible()) await close.click();
    const hand = page.locator('#youCards');
    const cards = hand.locator('.card');
    const coarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);

    async function expectHand() {
        await expect(cards).toHaveCount(13);
        await expect(hand).not.toHaveClass(/mobile-hand/);
        const boxes = await cards.evaluateAll(elements => elements.map(card => {
            const { x, y, width, height } = card.getBoundingClientRect();
            return { x, y, width, height, position: getComputedStyle(card).position };
        }));
        expect(new Set(boxes.map(box => `${box.x},${box.y}`)).size).toBe(13);
        for (const box of boxes) {
            expect(box.position).toBe(coarse ? 'relative' : 'absolute');
            expect(box.width).toBeGreaterThanOrEqual(44);
            expect(box.height).toBeGreaterThanOrEqual(44);
        }
        if (coarse) {
            for (const [i, a] of boxes.entries()) {
                const overlaps = boxes.slice(i + 1).some(b =>
                    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height);
                expect(overlaps).toBe(false);
            }
        }
    }

    await expectHand();
    await rotatePhone(page);
    await expectHand();
});

test('Turdtris landscape menu receives taps through the paused dock', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    if (await play.isVisible()) await play.click();
    const menu = page.locator('.mobile-menu summary');
    await menu.click();
    for (const id of ['mobileControls', 'touchButtonsMain', 'touchButtonsMeta']) {
        await expect(page.locator('#' + id)).toHaveCSS('pointer-events', 'none');
    }
    await page.locator('#touchButtonsToggle').click();
    await menu.click();
    await expect(page.locator('#touchButtonsMain')).toBeHidden();
    await menu.click();
    await page.locator('#touchButtonsToggle').click();
    await menu.click();
    await expect(page.locator('#touchButtonsMain button').first()).toBeVisible();
    await page.locator('#touchButtonsMain button').first().click({ trial: true });
});

test('Turdtris avoids costly blur layers over the active phone board', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    if (await play.isVisible()) await play.click();
    await expect(page.locator('body')).toHaveClass(/board-focus/);
    const backdrop = page.locator('.suite-bg');
    await expect(backdrop.locator('.suite-bg-wisp').first()).toBeAttached();
    expect(await backdrop.evaluate(layer => layer.getAnimations({ subtree: true }).length)).toBe(0);
    const filters = await page.evaluate(() => [
        getComputedStyle(document.body, '::before').filter,
        getComputedStyle(document.body, '::after').filter,
        getComputedStyle(document.querySelector('.topbar h1')).filter,
        ...['.layout', '.suite-back-pill'].map(selector => {
            const style = getComputedStyle(document.querySelector(selector));
            return style.backdropFilter || style.webkitBackdropFilter;
        })
    ]);
    expect(filters).toEqual(Array(5).fill('none'));
});

test('Turdtris gives the short portrait playfield room without covering controls', async ({ page, hasTouch }) => {
    test.skip(!hasTouch, 'This layout is for phones with touch controls.');
    await page.setViewportSize({ width: 393, height: 660 });
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    if (await play.isVisible()) await play.tap();

    const board = page.locator('#game');
    await expect(board).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => (await board.boundingBox()).width).toBeGreaterThanOrEqual(220);
    const well = await board.boundingBox();
    expect(well.height / well.width).toBeCloseTo(2, 1);
    const controls = page.locator('#touchButtonsMain button, #touchButtonsMeta button');
    await expect(controls).toHaveCount(7);
    for (const control of await controls.all()) {
        await expect(control).toBeInViewport({ ratio: 1 });
        const target = await control.boundingBox();
        expect(target.width).toBeGreaterThanOrEqual(44);
        expect(target.height).toBeGreaterThanOrEqual(44);
        expect(target.x + target.width <= well.x || target.x >= well.x + well.width).toBe(true);
        await control.tap({ trial: true });
    }

    const left = controls.filter({ hasText: /^Left$/ });
    const right = controls.filter({ hasText: /^Right$/ });
    const column = await page.evaluate(() => tetromino.col);
    await left.tap();
    await expect.poll(() => page.evaluate(() => tetromino.col)).toBe(column - 1);

    // A touch-generated compatibility click can have the same count as a keyboard click.
    await left.evaluate(button => button.dispatchEvent(new PointerEvent('click', {
        bubbles: true,
        pointerType: 'touch',
        detail: 0
    })));
    expect(await page.evaluate(() => tetromino.col)).toBe(column - 1);
    await right.tap();
    await expect.poll(() => page.evaluate(() => tetromino.col)).toBe(column);
    await left.press('Enter');
    await expect.poll(() => page.evaluate(() => tetromino.col)).toBe(column - 1);
    await right.press('Enter');
    await expect.poll(() => page.evaluate(() => tetromino.col)).toBe(column);

    const drop = controls.filter({ hasText: /^Drop$/ });
    const score = async () => Number((await page.locator('#score').textContent()).replace(/\D/g, ''));
    const startScore = await score();
    await drop.focus();
    await page.keyboard.down('Enter');
    try {
        await expect.poll(score).toBeGreaterThan(startScore);
        const afterFirstDrop = await score();
        await page.keyboard.down('Enter');
        expect(await score(), 'held Enter cannot drop the following piece').toBe(afterFirstDrop);
    } finally {
        await page.keyboard.up('Enter');
    }
    const beforeFreshDrop = await score();
    await page.keyboard.press('Enter');
    await expect.poll(score).toBeGreaterThan(beforeFreshDrop);

    await controls.filter({ hasText: /^Pause$/ }).tap();
    const pause = page.locator('#pauseOverlay');
    await expect(pause).toBeVisible();
    await pause.getByRole('button', { name: 'Resume', exact: true }).tap();
    await expect(pause).toBeHidden();

    await page.locator('.mobile-menu summary').tap();
    await page.getByRole('button', { name: 'Hide touch buttons' }).tap();
    await page.locator('.mobile-menu summary').tap();
    await expect(controls.first()).toBeHidden();
    await expect(board).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => (await board.boundingBox()).width).toBeGreaterThanOrEqual(well.width);
    await expect(page.getByRole('button', { name: 'Hold piece', exact: true })).toBeInViewport({ ratio: 1 });
});

for (const [width, height] of [[568, 320], [844, 390]]) {
    test(`Turdtris keeps the well and touch rail usable at ${width}×${height}`, async ({ page, hasTouch }) => {
        test.skip(!hasTouch, 'This layout is for phones with touch controls.');
        await page.setViewportSize({ width, height });
        await page.addInitScript(() => {
            localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
        });
        await page.goto('/play/turdtris.html');
        const play = page.locator('#attractPlay');
        if (await play.isVisible()) await play.click();
        const board = page.locator('#game');
        await expect(board).toBeInViewport({ ratio: 1 });
        const box = await board.boundingBox();
        expect(box.width).toBeGreaterThanOrEqual(115);
        expect(box.height / box.width).toBeCloseTo(2, 1);
        const contrast = page.locator('#suite-arcade-a11y-toggle');
        const pause = page.locator('#touchButtonsMeta [data-action="pause"]');
        await expect(contrast).toBeInViewport({ ratio: 1 });
        const contrastBox = await contrast.boundingBox();
        const pauseBox = await pause.boundingBox();
        const dock = await page.locator('#mobileControls').boundingBox();
        const overlap = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x
            && a.y < b.y + b.height && a.y + a.height > b.y;
        expect(overlap(contrastBox, pauseBox), 'contrast and Pause overlap').toBe(false);
        expect(overlap(contrastBox, box), 'contrast covers part of the board').toBe(false);
        expect(overlap(dock, box), 'touch dock covers part of the board').toBe(false);
        for (const control of await page.locator('#touchButtonsMain button, #touchButtonsMeta button').all()) {
            await expect(control).toBeInViewport({ ratio: 1 });
            const target = await control.boundingBox();
            expect(target.width).toBeGreaterThanOrEqual(44);
            expect(target.height).toBeGreaterThanOrEqual(44);
        }
    });
}

test('Spades keeps the whole hand above the dock in compact landscape', async ({ page, hasTouch }) => {
    test.skip(!hasTouch, 'This layout is for touch controls.');
    await page.setViewportSize({ width: 480, height: 320 });
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdspades.html': true }));
    });
    await page.goto('/play/turdspades.html');
    const bidPreview = page.locator('#tsFeltBid #bidContractPreview');
    await expect(bidPreview).toBeVisible();
    await expect(bidPreview).toHaveText(/North hasn’t bid yet|Team target: \d+ tricks?/);
    await page.locator('#lockBid').tap();
    await expect(bidPreview).toBeHidden();
    await expect(page.locator('body')).toHaveAttribute('data-turn', 'you');

    const cards = page.locator('#youCards .card');
    await expect(cards).toHaveCount(13);
    const dock = await page.locator('.dock').boundingBox();
    for (const card of await cards.all()) {
        await expect(card).toBeInViewport({ ratio: 1 });
        const target = await card.boundingBox();
        expect(target.width).toBeGreaterThanOrEqual(44);
        expect(target.height).toBeGreaterThanOrEqual(44);
        expect(target.y + target.height).toBeLessThanOrEqual(dock.y);
    }
    for (const seat of await page.locator('.table :is(.seat-west, .seat-north, .seat-east)').all()) {
        const bounds = await seat.boundingBox();
        for (const readout of await seat.locator('.name, .seat-count').all()) {
            const box = await readout.boundingBox();
            expect(box.x).toBeGreaterThanOrEqual(bounds.x);
            expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width);
        }
    }
    await page.locator('#youCards .card:enabled').first().tap();
    await expect(page.locator('#playBtn')).toBeEnabled();
    await page.locator('#playBtn').tap();
    await expect(cards).toHaveCount(12);
});

for (const viewport of [{ width: 390, height: 670 }, { width: 480, height: 320 }, { width: 440, height: 280 }]) {
    test(`Rummy keeps all eleven drawn cards reachable above the dock at ${viewport.width}px`, async ({ page, hasTouch }) => {
        test.skip(!hasTouch, 'This layout is for touch controls.');
        await page.setViewportSize(viewport);
        await page.addInitScript(() => {
            // Use a real shuffled hand that stays open after the tested discard.
            const randomized = crypto.getRandomValues.bind(crypto);
            let seed = 0x524d5931;
            crypto.getRandomValues = values => {
                if (!(values instanceof Uint32Array) || values.length !== 1) return randomized(values);
                seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
                values[0] = seed;
                return values;
            };
        });
        await page.goto('/play/turdrummy.html');
        await page.locator('#startRoundBtn').tap();
        const skip = page.locator('#coachSkipBtn');
        if (await skip.isVisible()) await skip.tap();
        await page.locator('#drawStockBtn').tap();
        const hand = page.locator('#playerHand button[data-card-id]:visible');
        const dock = page.locator('.action-dock');
        await expect(hand).toHaveCount(11);
        if (viewport.width === 390) {
            const tableArea = await page.locator('.table').boundingBox();
            for (const area of await page.locator('.zone--center, .zone--hand').all()) {
                const bounds = await area.boundingBox();
                expect(bounds.x - tableArea.x).toBeLessThanOrEqual(8);
                expect(tableArea.x + tableArea.width - bounds.x - bounds.width).toBeLessThanOrEqual(8);
                expect(bounds.width).toBeGreaterThan(viewport.width * 0.9);
            }
        }
        for (const card of await hand.all()) {
            if (viewport.width === 440) await card.scrollIntoViewIfNeeded();
            const box = await card.boundingBox();
            const actions = await dock.boundingBox();
            expect(box.width).toBeGreaterThanOrEqual(44);
            expect(box.height).toBeGreaterThanOrEqual(44);
            expect(box.y + box.height).toBeLessThanOrEqual(actions.y);
            expect(await card.evaluate((node) => {
                const r = node.getBoundingClientRect();
                return node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
            })).toBe(true);
        }
        await hand.last().tap();
        await expect(page.locator('#discardBtn')).toBeEnabled();
        await page.locator('#discardBtn').tap();
        await expect(hand).toHaveCount(10);
    });
}

test('Crap Eights phone hand pages use full-size touch controls', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.addInitScript(() => {
        // Keep the first playable opening card on the first page.
        const randomized = crypto.getRandomValues.bind(crypto);
        let seed = 0x45494748;
        crypto.getRandomValues = values => {
            if (!(values instanceof Uint32Array) || values.length !== 1) return randomized(values);
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            values[0] = seed;
            return values;
        };
    });
    await page.goto('/play/crapeights.html');
    const start = page.getByRole('button', { name: 'Quick Start', exact: true });
    if (await start.isVisible()) await start.click();
    const pager = page.getByRole('navigation', { name: 'Browse your hand' });
    const previous = pager.getByRole('button', { name: 'Previous cards' });
    const next = pager.getByRole('button', { name: 'Next cards' });
    await expect(pager).toBeVisible();
    for (const button of [previous, next]) {
        const box = await button.boundingBox();
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
    }
    await expect(previous).toBeDisabled();
    const first = page.locator('#playerHand button:visible').first();
    const firstName = await first.getAttribute('aria-label');
    await next.click();
    await expect(previous).toBeEnabled();
    await expect(first).not.toHaveAttribute('aria-label', firstName);
    await previous.click();
    await expect(first).toHaveAttribute('aria-label', firstName);
});

test('Crap Eights keeps its hand inside a compact landscape viewport', async ({ page }) => {
    const width = 480;
    await page.setViewportSize({ width, height: 320 });
    await page.goto('/play/crapeights.html');
    const start = page.getByRole('button', { name: 'Quick Start', exact: true });
    if (await start.isVisible()) await start.click();
    const hand = page.locator('#playerHand');
    await expect(hand).toBeVisible();
    await expect.poll(async () => {
        const size = await hand.boundingBox();
        return size?.x + size?.width;
    }).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(hand.locator('button:visible').last()).toBeInViewport();
});

test('Spades Nil can be turned off to restore the prior bid after a reload', async ({ page, hasTouch }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdspades.html': true }));
    });
    await page.goto('/play/turdspades.html');
    const activate = id => hasTouch ? page.locator(id).tap() : page.locator(id).click();
    const nil = page.getByRole('button', { name: 'Bid Nil', exact: true });
    const amount = page.locator('#bidV');
    await activate('#bidUp');
    await expect(amount).toHaveText('5');
    await activate('#bidNil');
    await expect(nil).toHaveAttribute('aria-pressed', 'true');
    await expect(amount).toHaveText('NIL');
    await page.reload();
    await expect(amount).toHaveText('NIL');
    await activate('#bidNil');
    await expect(nil).toHaveAttribute('aria-pressed', 'false');
    await expect(amount).toHaveText('5');
    await expect(page.getByText('Nil selected. Lock it when ready.', { exact: false })).toHaveCount(0);

    await activate('#bidNil');
    await activate('#bidUp');
    await expect(nil).toHaveAttribute('aria-pressed', 'false');
    await expect(amount).toHaveText('1');
    await expect(page.getByText('Nil selected. Lock it when ready.', { exact: false })).toHaveCount(0);
    await activate('#lockBid');
    await expect(page.locator('body')).toHaveAttribute('data-turn', 'you');
});

test.describe('Turdtris short landscape', () => {
    test.use({ hasTouch: true, reducedMotion: 'reduce' });

    test('keeps the well and all seven touch controls usable at 440 by 280', async ({ page }) => {
        await page.setViewportSize({ width: 440, height: 280 });
        await page.goto('/play/turdtris.html');
        await page.locator('#attractPlay').tap();
        const well = page.locator('#game');
        await expect(well).toBeInViewport({ ratio: 1 });
        expect((await well.boundingBox()).height).toBeGreaterThanOrEqual(120);

        const controls = page.locator('#touchButtonsMain button, #touchButtonsMeta button');
        await expect(controls).toHaveCount(7);
        for (const control of await controls.all()) {
            const target = await control.evaluate(button => {
                const { x, y, width, height } = button.getBoundingClientRect();
                const usable = [y + 2, y + height / 2, y + height - 2]
                    .every(at => button.contains(document.elementFromPoint(x + width / 2, at)));
                return { width, height, usable };
            });
            expect(target.width).toBeGreaterThanOrEqual(44);
            expect(target.height).toBeGreaterThanOrEqual(44);
            expect(target.usable).toBe(true);
        }
        await page.locator('#touchButtonsMeta [data-action="pause"]').tap();
        await expect(page.locator('#pauseOverlay')).toBeVisible();
    });
});

test('Turdtris builds only visited theme boards and reuses their full-size artwork', async ({ page }) => {
    await page.goto('/play/turdtris.html');
    const counts = await page.evaluate(async () => {
        const { createTurdtrisArt } = await import('/play/games/turdtris-art.js');
        const layers = [];
        const art = createTurdtrisArt(() => {
            const canvas = document.createElement('canvas');
            layers.push(canvas);
            return canvas;
        });
        const target = document.createElement('canvas');
        target.width = 320;
        target.height = 640;
        const ctx = target.getContext('2d');
        const boards = () => layers.filter(c => c.width === 320 && c.height === 640).length;
        const initial = boards();
        const history = [1, 4, 5, 9, 13, 1].map(level => {
            art.drawBackground(ctx, { level, reducedMotion: true });
            return [boards(), ctx.getImageData(160, 320, 1, 1).data[3]];
        });
        return { initial, history };
    });
    expect(counts.initial).toBe(1); // Shared danger vignette only.
    expect(counts.history).toEqual([2, 2, 3, 4, 5, 5].map(count => [count, 255]));
});
