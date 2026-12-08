const { test, expect } = require('./fixtures');

test('Turdanoid pause keeps keyboard focus on the pause choices', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('turdanoid_v3_coach_v1', '1'));
    await page.goto('/play/TurdAnoid.html');
    await page.locator('#btnStart').click();
    await expect(page.locator('#titleScreen')).toHaveAttribute('aria-hidden', 'true');
    await page.locator('#btnPause').focus();
    await page.keyboard.press('p');
    const pause = page.locator('#pauseScreen');
    const resume = pause.getByRole('button', { name: 'RESUME' });
    const quit = pause.getByRole('button', { name: 'QUIT TO MENU' });
    const board = page.locator('#game');
    await expect(pause).toBeVisible();
    await expect(resume).toBeFocused();
    await expect(pause).toHaveRole('dialog');
    expect(await board.evaluate(el => !!el.closest('[inert]'))).toBe(true);
    await page.keyboard.press('Tab');
    await expect(quit).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(resume).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(pause).toBeHidden();
    expect(await board.evaluate(el => !!el.closest('[inert]'))).toBe(false);
    await expect(page.locator('#btnPause')).toBeFocused();
});

test('Turdanoid keeps keyboard focus with the title, help, and live playfield', async ({ page }) => {
    await page.goto('/play/TurdAnoid.html');
    const board = page.locator('#game');
    const start = page.locator('#btnStart');
    const instructions = page.locator('#btnHowTo');
    const back = page.locator('#btnHowBack');
    await expect(start).toBeEnabled();
    await page.keyboard.press('Tab');
    await expect(board).not.toBeFocused();
    expect(await page.evaluate(() => {
        const target = document.activeElement;
        const box = target.getBoundingClientRect();
        return target !== document.body && target.contains(document.elementFromPoint(
            box.x + box.width / 2, box.y + box.height / 2
        ));
    })).toBe(true);

    const sound = page.locator('#btnSound');
    const previousSound = await sound.getAttribute('aria-pressed');
    await sound.click();
    await expect(sound).not.toHaveAttribute('aria-pressed', previousSound);

    await instructions.focus();
    await page.keyboard.press('Enter');
    await expect(back).toBeFocused();
    expect(await board.evaluate(node => node.inert)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(instructions).toBeFocused();

    await start.focus();
    await page.keyboard.press('Enter');
    await expect(board).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.locator('#mobileLaunch')).not.toHaveClass(/\bshow\b/);

    await page.keyboard.press('p');
    const quit = page.locator('#btnQuit');
    await expect(quit).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(quit).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(start).toBeFocused();
    expect(await board.evaluate(node => node.inert)).toBe(true);
});

test.describe('Turdanoid landscape launch', () => {
    test.use({ viewport: { width: 568, height: 320 }, hasTouch: true });

    for (const viewport of [{ width: 568, height: 320 }, { width: 440, height: 280 }]) {
        test(`keeps the bricks and paddle clear at ${viewport.width} by ${viewport.height}`, async ({ page }) => {
            await page.setViewportSize(viewport);
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await page.goto('/play/TurdAnoid.html');
            await page.locator('#btnStart').tap();
            const launch = page.getByRole('button', { name: 'Launch ball' });
            await expect(launch).toBeVisible();
            await expect.poll(() => launch.evaluate(button => {
                const game = window.__turdanoid;
                const canvas = document.querySelector('#game').getBoundingClientRect();
                const action = button.getBoundingClientRect();
                const firstBrick = canvas.top + game.bricks[0].y * canvas.height / game.H;
                const hit = document.elementFromPoint(action.left + action.width / 2, action.top + action.height / 2);
                return action.bottom <= firstBrick && action.height >= 44 && button.contains(hit);
            })).toBe(true);

            await launch.tap();
            await expect(launch).toBeHidden();
            await expect.poll(() => page.evaluate(() => window.__turdanoid.waitingLaunch)).toBe(false);
        });
    }
});

test.describe('Turdanoid rotation', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('keeps an active pickup in its lane through both phone rotations', async ({ page }) => {
        await page.addInitScript(() => localStorage.setItem('turdanoid_v3_coach_v1', '1'));
        await page.goto('/play/TurdAnoid.html');
        await page.locator('#btnStart').tap();
        await expect(page.locator('#titleScreen')).toHaveAttribute('aria-hidden', 'true');
        expect(await page.evaluate(() => window.__turdanoid.qaSpawnCapsule('enlarge', 0.72, 0.82))).toBe(true);

        const readCourt = () => page.evaluate(() => {
            const { W, H, paddle, powerups, state } = window.__turdanoid;
            const pickup = powerups.find(item => item.t === 'enlarge' && item._qa);
            return { width: W, height: H, paddleY: paddle.y, pickup, state };
        });
        const start = await readCourt();
        expect(start.pickup).toBeDefined();
        for (const viewport of [{ width: 844, height: 390 }, { width: 390, height: 844 }]) {
            await page.setViewportSize(viewport);
            await expect.poll(async () => {
                const { width, height } = await readCourt();
                return width > height;
            }).toBe(viewport.width > viewport.height);
            await expect(page.locator('#pauseScreen')).toHaveAttribute('aria-hidden', 'false');
            const rotated = await readCourt();
            expect(rotated.state).toBe('paused');
            expect(rotated.pickup).toBeDefined();
            expect(rotated.pickup.x / rotated.width).toBeCloseTo(start.pickup.x / start.width, 3);
            expect(rotated.pickup.y / rotated.paddleY).toBeCloseTo(start.pickup.y / start.paddleY, 3);
            expect(rotated.pickup.vy).toBe(start.pickup.vy);
            await page.locator('#btnResume').tap();
            await expect.poll(async () => (await readCourt()).state).toBe('playing');
        }
    });
});
