const { test, expect } = require('./fixtures');

test('Neon Arkanoid keeps keyboard focus inside the guide and restores game input', async ({ page }) => {
    await page.goto('/play/neon-arkanoid.html');
    await page.waitForLoadState('load');
    const guide = page.locator('#howToPlay');
    const quickStart = guide.getByRole('button', { name: 'Quick Start', exact: true });
    await expect(quickStart).toBeFocused();
    const closeGuide = guide.getByRole('button', { name: 'Close Guide', exact: true });
    const shell = page.locator('.game-shell');
    await expect(guide).toHaveRole('dialog');
    await expect(guide).toHaveAccessibleName('Neon Arkanoid');
    await expect(shell).toHaveJSProperty('inert', true);
    await page.keyboard.press('Tab');
    await expect(closeGuide).toBeFocused();
    await page.keyboard.press('Tab');
    const rules = guide.locator('.mobile-guide-details > summary');
    if (await rules.isVisible()) {
        await expect(rules).toBeFocused();
        await page.keyboard.press('Tab');
    }
    await expect(quickStart).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(guide).toBeHidden();
    await expect(shell).toHaveJSProperty('inert', false);
    await expect(page.locator('#gameCanvas')).toBeFocused();

    const mobileMenu = shell.locator('.mobile-menu');
    let opener = shell.getByRole('button', { name: /How To Play/ });
    if (await mobileMenu.isVisible()) {
        const menuSummary = mobileMenu.locator('summary');
        await menuSummary.focus();
        await page.keyboard.press('Enter');
        opener = mobileMenu.getByRole('button', { name: /Guide/ });
        await expect(opener).toBeVisible();
    }
    await opener.focus();
    await page.keyboard.press('Enter');
    await expect(quickStart).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(guide).toBeHidden();
    await expect(opener).toBeFocused();
});

test('Neon Arkanoid holds the court still with reduced motion and keeps its phone controls readable', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/play/neon-arkanoid.html');
    const guide = page.locator('#howToPlay');
    await expect(guide.getByRole('button', { name: 'Quick Start', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    const field = page.locator('#gameCanvas');
    await expect(field).toBeInViewport({ ratio: 1 });
    const contrast = page.locator('#suite-arcade-a11y-toggle');
    await expect(contrast).toBeVisible();
    expect(await contrast.evaluate(button => {
        const text = document.createRange();
        text.selectNodeContents(button);
        const label = text.getBoundingClientRect(), face = button.getBoundingClientRect();
        return face.width >= 44 && face.height >= 44 && label.left >= face.left && label.right <= face.right;
    })).toBe(true);
    const frame = () => page.evaluate(() => window.gameInstance.frame);
    const sample = () => field.evaluate(canvas => {
        const data = canvas.getContext('2d').getImageData(44, 275, 360, 120).data;
        let hash = 2166136261;
        for (const value of data) hash = Math.imul(hash ^ value, 16777619);
        return hash;
    });
    const before = await frame();
    const quiet = await sample();
    await expect.poll(frame).toBeGreaterThan(before + 12);
    expect(await sample()).toBe(quiet);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect.poll(sample).not.toBe(quiet);
    await page.getByRole('button', { name: 'Launch', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.gameInstance.awaitingLaunch)).toBe(false);
});

test('Neon Arkanoid redraws its cached wall when a brick breaks', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/play/neon-arkanoid.html');
    await expect(page.getByRole('button', { name: 'Quick Start', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    const outcome = await page.evaluate(() => {
        const game = window.gameInstance;
        const index = game.blocks.findIndex(block => block.type === 'normal');
        if (index < 0) throw new Error('The starting level has no standard brick');
        const { x, y, health } = game.blocks[index];
        const measured = () => Array.from(game.ctx.getImageData(Math.round(x + 5), Math.round(y + 4), 1, 1).data);
        game.render();
        const before = measured(), count = game.blocks.length;
        const score = game.score;
        game.damageBlock(index, 'ball', health);
        game.render();
        return { before, after: measured(), count, remaining: game.blocks.length, score, nextScore: game.score };
    });
    expect(outcome.after).not.toEqual(outcome.before);
    expect(outcome.remaining).toBe(outcome.count - 1);
    expect(outcome.nextScore).toBeGreaterThan(outcome.score);
});

test('Neon Arkanoid touch labels stay inside their controls at 200% text', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, hasTouch: true, viewport: { width: 320, height: 568 } });
    try {
        const origin = new URL(baseURL).origin;
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        const page = await context.newPage();
        await page.goto('/play/neon-arkanoid.html');
        await page.locator('html').evaluate(html => { html.style.fontSize = '200%'; });
        await page.getByRole('button', { name: 'Quick Start', exact: true }).tap();
        const palette = page.getByRole('button', { name: 'High contrast colors and suit patterns', exact: true });
        const actions = page.locator('#mobileControls').getByRole('button');
        await expect(actions).toHaveCount(3);
        for (const button of [palette, ...await actions.all()]) {
            await expect(button).toBeInViewport({ ratio: 1 });
            expect(await button.evaluate(node => {
                const face = node.getBoundingClientRect();
                const range = document.createRange();
                range.selectNodeContents(node);
                const title = range.getBoundingClientRect();
                return face.width >= 44 && face.height >= 44 &&
                    title.left >= face.left && title.right <= face.right &&
                    node.contains(document.elementFromPoint(face.x + face.width / 2, face.y + face.height / 2));
            })).toBe(true);
        }
        await palette.tap();
        await expect(palette).toHaveAttribute('aria-pressed', 'true');
        await actions.getByText('Launch', { exact: true }).tap();
        await expect.poll(() => page.evaluate(() => window.gameInstance.awaitingLaunch)).toBe(false);
    } finally {
        await context.close();
    }
});

for (const [viewport, minimumCourtWidth] of [
    [{ width: 568, height: 320 }, 290],
    [{ width: 667, height: 375 }, 350]
]) {
    test(`Neon Arkanoid widens the landscape court at ${viewport.width}×${viewport.height}`, async ({ browser, baseURL }) => {
        const context = await browser.newContext({
            baseURL,
            hasTouch: true,
            isMobile: true,
            viewport,
            reducedMotion: 'reduce'
        });
        try {
            const origin = new URL(baseURL).origin;
            await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
            const page = await context.newPage();
            await page.goto('/play/neon-arkanoid.html');
            await page.getByRole('button', { name: 'Close Guide', exact: true }).tap();
            const court = page.locator('#gameCanvas');
            await expect(court).toBeInViewport({ ratio: 1 });
            await expect.poll(async () => (await court.boundingBox()).width).toBeGreaterThanOrEqual(minimumCourtWidth);
            const field = await court.boundingBox();
            expect(field.width / field.height).toBeCloseTo(1.5, 2);

            const buttons = page.locator('#mobileControls').getByRole('button');
            await expect(buttons).toHaveCount(3);
            for (const button of await buttons.all()) {
                await expect(button).toBeInViewport({ ratio: 1 });
                const target = await button.boundingBox();
                expect(target.x).toBeGreaterThanOrEqual(field.x + field.width);
                expect(target.width).toBeGreaterThanOrEqual(44);
                expect(target.height).toBeGreaterThanOrEqual(44);
                await button.tap({ trial: true });
                for (const stat of await page.locator('.hud-grid .stat-card:visible').all()) {
                    await expect(stat).toBeInViewport({ ratio: 1 });
                    const tile = await stat.boundingBox();
                    expect(tile.y + tile.height).toBeLessThanOrEqual(target.y);
                }
            }

            await buttons.getByText('Launch', { exact: true }).tap();
            await expect.poll(() => page.evaluate(() => window.gameInstance.awaitingLaunch)).toBe(false);
        } finally {
            await context.close();
        }
    });
}

test('Neon Arkanoid keeps desktop Arcade and music controls outside the playfield', async ({ browser, baseURL }) => {
    const page = await browser.newPage({ baseURL, viewport: { width: 1280, height: 800 } });
    try {
        await page.goto('/play/neon-arkanoid.html');
        await page.getByRole('button', { name: 'Close Guide', exact: true }).click();
        await expect(page.locator('.title-row .actions').getByRole('button', { name: 'Hub' })).toBeVisible();
        await expect(page.locator('.suite-back-nav')).toBeHidden();
        const field = page.locator('#gameCanvas');
        const player = page.locator('#suite-music-status');
        await expect(field).toBeInViewport({ ratio: 1 });
        await expect(player).toBeVisible();
        const board = await field.boundingBox();
        const music = await player.boundingBox();
        expect(music.y).toBeGreaterThanOrEqual(board.y + board.height);
    } finally {
        await page.close();
    }
});
