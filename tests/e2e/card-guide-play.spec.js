const { test, expect } = require('./fixtures');

const guides = [
    { game: 'Crapjack', path: 'turdjack.html', dialog: '#welcomeGuide', card: '.welcome-card', button: '#quickGuideBtn', ready: '#playerCards .playing-card' },
    { game: 'Rummy', path: 'turdrummy.html', dialog: '#guideOverlay', card: '.overlay-card', button: '#startRoundBtn', ready: '#playerHand' },
    { game: 'Spades', path: 'turdspades.html', dialog: '#guide', card: '.guide-card', button: '#quickStart', ready: '#lockBid' }
];

for (const { game, path, dialog, card, button, ready } of guides) {
    test(`${game} starts when the guide finishes opening under the pointer`, async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.addInitScript(cardSelector => {
            const observer = new MutationObserver(() => {
                const animation = document.querySelector(cardSelector)?.getAnimations()
                    .find(item => item instanceof CSSAnimation);
                if (!animation) return;
                animation.pause();
                animation.currentTime = 15;
                observer.disconnect();
            });
            observer.observe(document, { attributes: true, attributeFilter: ['style', 'class'], subtree: true });
        }, `${dialog} ${card}`);
        await page.goto(`/play/${path}`);
        const guide = page.locator(dialog);
        const start = guide.locator(button);
        await expect(start).toBeVisible();
        const point = await start.evaluate(element => {
            const box = element.getBoundingClientRect();
            const x = box.x + box.width / 2;
            const y = box.y + box.height / 2;
            return { x, y, onButton: element.contains(document.elementFromPoint(x, y)) };
        });
        expect(point.onButton).toBe(true);

        await page.mouse.move(point.x, point.y);
        await guide.locator(card).evaluate(element => {
            for (const animation of element.getAnimations()) animation.finish();
        });
        await page.mouse.click(point.x, point.y);
        await expect(guide).toBeHidden();
        await expect(page.locator(ready).first()).toBeVisible();
    });
}

test.describe('Rummy coach in phone landscape', () => {
    test.use({
        viewport: { width: 568, height: 320 },
        screen: { width: 568, height: 320 },
        hasTouch: true
    });

    test.beforeEach(async ({ page }) => {
        await page.addInitScript(() => {
            // Use a real shuffled hand that stays open after the computer's first turn.
            const randomized = crypto.getRandomValues.bind(crypto);
            let seed = 0x524d5931;
            crypto.getRandomValues = values => {
                if (!(values instanceof Uint32Array) || values.length !== 1) return randomized(values);
                seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
                values[0] = seed;
                return values;
            };
        });
    });

    test('keeps Next and Skip fully tappable without scrolling', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/play/turdrummy.html');
        await page.locator('#startRoundBtn').press('Enter');

        const next = page.locator('#coachNextBtn');
        const skip = page.locator('#coachSkipBtn');
        await expect(next).toBeFocused();
        for (const button of [next, skip]) {
            const target = await button.evaluate(element => {
                const { left, top, width, height } = element.getBoundingClientRect();
                const x = left + width / 2;
                const y = top + height / 2;
                const hittable = [top + 2, y, top + height - 2]
                    .every(point => element.contains(document.elementFromPoint(x, point)));
                return { x, y, width, height, hittable };
            });
            expect(target.width).toBeGreaterThanOrEqual(44);
            expect(target.height).toBeGreaterThanOrEqual(44);
            expect(target.hittable).toBe(true);
            await page.touchscreen.tap(target.x, target.y);
        }

        await expect(page.locator('#coachCard')).toBeHidden();
        const draw = page.locator('#drawStockBtn');
        await expect(draw).toBeEnabled();
    });

    test('keeps a readable coach at 440 by 280 and starts the next step at the top', async ({ page }) => {
        await page.setViewportSize({ width: 440, height: 280 });
        await page.goto('/play/turdrummy.html');
        await page.locator('#startRoundBtn').press('Enter');
        const coach = page.getByRole('group', { name: 'Coach instructions' });
        const next = page.locator('#coachNextBtn');
        await expect(next).toBeFocused();
        expect((await coach.boundingBox()).height).toBeGreaterThanOrEqual(32);
        const scroll = await coach.evaluate(element => {
            element.scrollTop = element.scrollHeight;
            return element.scrollTop;
        });
        expect(scroll).toBeGreaterThan(0);
        await page.keyboard.press('Enter');
        await expect(coach.getByRole('heading')).not.toHaveText('Start your turn');
        await expect(coach).toHaveJSProperty('scrollTop', 0);
    });

    test('keyboard can skip the coach and draw without tabbing back to the game', async ({ page }) => {
        await page.goto('/play/turdrummy.html');
        await page.locator('#startRoundBtn').press('Enter');
        await expect(page.locator('#coachNextBtn')).toBeFocused();

        await expect(page.locator('#drawStockBtn')).toBeEnabled();
        await page.locator('#coachSkipBtn').press('Enter');
        await expect(page.locator('#coachCard')).toBeHidden();
        await expect(page.locator('#drawStockBtn')).toBeFocused();

        await page.keyboard.press('Enter');
        await expect(page.locator('#playerHand .card-button')).toHaveCount(11);
    });

    test('keeps keyboard focus at the table while the computer goes first', async ({ page }) => {
        await page.clock.install({ time: new Date('2026-12-04T20:00:00Z') });
        await page.clock.pauseAt(new Date('2026-12-04T20:00:01Z'));
        await page.goto('/play/turdrummy.html');
        await page.locator('#startRoundBtn').press('Enter');
        await expect(page.locator('#coachNextBtn')).toBeFocused();
        await expect(page.locator('#drawStockBtn')).toBeDisabled();

        await page.locator('#coachSkipBtn').press('Enter');
        await expect(page.locator('#coachCard')).toBeHidden();
        await expect(page.locator('#roundActions')).toBeFocused();

        await page.clock.runFor(1200);
        await expect(page.locator('#drawStockBtn')).toBeEnabled();
        await page.keyboard.press('Tab');
        await expect(page.locator('#drawStockBtn')).toBeFocused();

        await page.keyboard.press('Enter');
        await expect(page.locator('#playerHand .card-button')).toHaveCount(11);
    });
});

test.describe('Rummy coach in phone portrait', () => {
    test.use({
        viewport: { width: 375, height: 667 },
        screen: { width: 375, height: 667 },
        hasTouch: true
    });

    test('keeps the full opening hand above the action dock while coaching', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/play/turdrummy.html');
        await page.locator('#startRoundBtn').tap();
        await expect(page.locator('#coachNextBtn')).toBeVisible();

        const hand = page.locator('#playerHand .card');
        await expect(hand).toHaveCount(10);
        await expect.poll(() => hand.evaluateAll(cards => {
            const dock = document.querySelector('.action-dock').getBoundingClientRect();
            return cards.filter(card => {
                const { bottom, left, top, width, height } = card.getBoundingClientRect();
                return bottom > dock.top || width < 44 || height < 44
                    || !card.contains(document.elementFromPoint(left + width / 2, top + height / 2));
            }).length;
        })).toBe(0);

        await page.locator('#coachSkipBtn').tap();
        await expect(page.locator('#coachCard')).toBeHidden();
    });
});

test.describe('Crapjack menu on a narrow phone', () => {
    test.use({ viewport: { width: 320, height: 568 }, hasTouch: true });

    test('shows session stats inside the menu without shrinking the table', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/play/turdjack.html');
        await page.waitForFunction(() => Boolean(window.__turdjackDev));
        await page.evaluate(() => window.__turdjackDev.prepare('split'));
        await page.locator('#dealBtn, [data-mobile-action="deal"]').filter({ visible: true }).tap();
        await expect(page.locator('#statusText')).toContainText('Round live');
        await expect(page.locator('#jackConfirmOverlay')).toBeHidden();
        await page.evaluate(() => document.fonts.ready);
        const surface = page.locator('#jack-table');
        const summary = page.getByText('Crapjack menu', { exact: true });
        const stats = page.getByRole('group', { name: 'Session stats' });
        async function checkMenu(pushes) {
            // Rotation changes the music footer before its observer updates the table's reserved space.
            // Wait for this independent resize before measuring the effect of opening the menu.
            await expect.poll(() => page.evaluate(() => {
                const footerHeight = [...document.querySelectorAll('.stalemate-strip, #suite-music-status')]
                    .reduce((height, part) => height + part.getBoundingClientRect().height, 0);
                const reserved = document.documentElement.style.getPropertyValue('--mobile-footer');
                return parseFloat(reserved) === footerHeight;
            })).toBe(true);
            const before = await surface.boundingBox();
            await summary.tap();
            await expect(stats).toBeVisible();
            expect(await stats.evaluate(panel => {
                const menu = panel.closest('.mobile-menu-actions');
                return menu.scrollWidth - menu.clientWidth;
            })).toBe(0);
            if (pushes !== undefined) {
                await expect(stats.locator('[data-jack-mirror="pushesText"]')).toHaveText(pushes);
                const lastStat = stats.locator('[data-jack-mirror="disciplineText"]');
                await lastStat.scrollIntoViewIfNeeded();
                await expect(lastStat).toBeInViewport({ ratio: 1 });
            }
            const after = await surface.boundingBox();
            expect(after.y).toBe(before.y);
            expect(after.height).toBe(before.height);
            expect(await summary.evaluate(button => {
                const { x, y, width, height } = button.getBoundingClientRect();
                return height >= 44 && button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
            })).toBe(true);
            await summary.tap();
            await expect(stats).toBeHidden();
            await expect(surface).toBeVisible();
        }

        await checkMenu('0');
        await page.evaluate(() => window.__turdjackDev.prepare('push-19'));
        await page.locator('#dealBtn, [data-mobile-action="deal"]').filter({ visible: true }).tap();
        await page.locator('#standBtn, [data-mobile-action="stand"]').filter({ visible: true }).tap();
        await expect(page.locator('#statusText')).toHaveAttribute('data-badge', 'PUSH');
        await expect(page.locator('body')).toHaveClass(/jack-phone-compact-hud/);
        await checkMenu('1');
        for (const viewport of [{ width: 393, height: 852 }, { width: 430, height: 932 }, { width: 568, height: 320 }]) {
            await page.setViewportSize(viewport);
            await expect(page.locator('.shell > .hud [data-jack-stat-tier="session"]').first()).toBeHidden();
            await checkMenu('1');
        }

    });
});

test.describe('Crappy Eights opening hand', () => {
    test.use({ hasTouch: true });

    for (const viewport of [{ width: 320, height: 568 }, { width: 667, height: 375 }]) {
        test(`shows the only playable card on a new hand at ${viewport.width}px`, async ({ page }) => {
            await page.setViewportSize(viewport);
            await page.addInitScript(() => {
                const randomized = crypto.getRandomValues.bind(crypto);
                let seed = 0x524d5931;
                crypto.getRandomValues = values => {
                    if (!(values instanceof Uint32Array) || values.length !== 1) return randomized(values);
                    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
                    values[0] = seed;
                    return values;
                };
            });
            await page.goto('/play/crapeights.html');
            await page.getByRole('button', { name: 'Quick Start' }).tap();

            const hand = page.getByRole('group', { name: /^Your cards/ });
            const legal = hand.getByRole('button', { name: 'K of Clubs, playable' });
            const pager = page.getByRole('navigation', { name: 'Browse your hand' });
            await expect(legal).toBeInViewport({ ratio: 1 });
            await expect(pager).toContainText('7–7 / 7');

            await pager.getByRole('button', { name: 'Previous cards' }).press('Enter');
            await expect(legal).toBeHidden();
            const first = hand.getByRole('button').first();
            await first.tap();
            await expect(first).toHaveAttribute('aria-pressed', 'true');
            await expect(legal).toBeHidden();

            await first.press('End');
            await expect(legal).toBeFocused();
            await legal.press('Enter');
            await page.getByRole('button', { name: 'Play Selected', exact: true }).tap();
            await expect(hand.locator('[data-card-id="52"]')).toHaveCount(0);
        });
    }
});

test.describe('Rummy first deal after the guide', () => {
    test.use({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        reducedMotion: 'reduce'
    });

    test('closing or skipping the guide deals a hand instead of a false stock draw', async ({ page }) => {
        await page.goto('/play/turdrummy.html');
        await page.locator('#closeGuideBtn').tap();
        await expect(page.locator('#guideOverlay')).toBeHidden();
        await expect(page.locator('#playerHand .card-button')).toHaveCount(10);
        await expect(page.locator('#drawStockBtn')).toBeEnabled();
        await page.locator('#drawStockBtn').tap();
        await expect(page.locator('#playerHand .card-button')).toHaveCount(11);
        await expect(page.locator('#messageBox')).not.toContainText('Stock exhausted');

        await page.evaluate(() => {
            localStorage.removeItem('turdsuite_continue_v1');
            localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdrummy.html': true }));
        });
        await page.goto('/play/turdrummy.html');
        await expect(page.locator('#guideOverlay')).toBeHidden();
        await expect(page.locator('#playerHand .card-button')).toHaveCount(10);
        await expect(page.locator('#messageBox')).not.toContainText('Press Start Round to begin');
    });
});
