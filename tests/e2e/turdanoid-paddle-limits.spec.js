const { test, expect } = require('./fixtures');

test.describe('Turdanoid paddle limits', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('keeps the paddle inside the playfield when dragged past both edges', async ({ page }) => {
        await page.addInitScript(() => localStorage.setItem('turdanoid_v3_coach_v1', '1'));
        await page.goto('/play/TurdAnoid.html');
        await expect(page.locator('#btnStart')).toBeEnabled();
        await page.locator('#btnStart').tap();
        await expect(page.locator('#titleScreen')).toHaveAttribute('aria-hidden', 'true');
        await expect.poll(() => page.evaluate(() => window.__turdanoid?.state)).toBe('playing');

        const cdp = await page.context().newCDPSession(page);
        const box = await page.locator('#game').evaluate(canvas => {
            const r = canvas.getBoundingClientRect();
            return { left: r.left, top: r.top, width: r.width, height: r.height };
        });
        const touchY = box.top + box.height * 0.8;
        const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: type === 'touchEnd' ? [] : [{ x, y: touchY, id: 1 }]
        });
        const readPaddle = () => page.evaluate(() => {
            const game = window.__turdanoid;
            const { x, w, aimX } = game.paddle;
            return { x, w, aimX, W: game.W, left: x - w / 2, right: x + w / 2, aimLeft: aimX - w / 2, aimRight: aimX + w / 2, state: game.state };
        });

        await touch('touchStart', box.left + box.width / 2);
        // Drag well beyond the left edge of the playfield.
        await touch('touchMove', box.left - 60);
        await expect.poll(async () => {
            const p = await readPaddle();
            return p.state === 'playing' && p.left >= -0.01 && p.aimLeft >= -0.01 && p.left <= 0.5;
        }).toBe(true);
        const atLeft = await readPaddle();
        expect(atLeft.left).toBeGreaterThanOrEqual(-0.01);
        expect(atLeft.aimLeft).toBeGreaterThanOrEqual(-0.01);
        expect(atLeft.right).toBeLessThanOrEqual(atLeft.W + 0.01);

        // Drag well beyond the right edge of the playfield.
        await touch('touchMove', box.left + box.width + 60);
        await expect.poll(async () => {
            const p = await readPaddle();
            return p.state === 'playing' && p.right <= p.W + 0.01 && p.aimRight <= p.W + 0.01 && p.right >= p.W - 0.5;
        }).toBe(true);
        const atRight = await readPaddle();
        expect(atRight.right).toBeLessThanOrEqual(atRight.W + 0.01);
        expect(atRight.aimRight).toBeLessThanOrEqual(atRight.W + 0.01);
        expect(atRight.left).toBeGreaterThanOrEqual(-0.01);
        expect(atRight.W).toBe(await page.locator('#game').evaluate(canvas => canvas.getBoundingClientRect().width));

        await touch('touchEnd', box.left + box.width + 60);
    });
});
