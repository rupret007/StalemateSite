const { test, expect } = require('@playwright/test');

test.skip(({ browserName, hasTouch }) => browserName !== 'chromium' || !hasTouch,
    'Two native touch pointers are sent through Chromium DevTools.');

test.beforeEach(async ({ page, context }) => {
    await context.route('**/*goatcounter.com/**', route => route.abort());
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.click();
    await expect.poll(() => page.evaluate(() => tetromino?.name)).toBeTruthy();
});

async function touchControls(page, context) {
    const session = await context.newCDPSession(page);
    const button = action => page.locator('.mobile-controls [data-action="' + action + '"]');
    return {
        button,
        async point(action, id) {
            const control = button(action);
            await expect(control).toBeVisible();
            const { x, y, width, height } = await control.boundingBox();
            return { x: x + width / 2, y: y + height / 2, id };
        },
        dispatch: (type, ...touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints })
    };
}

const piece = page => page.evaluate(() => ({ column: tetromino.col, rotation: tetromino.rotation }));
const column = async page => (await piece(page)).column;
const pressed = /is-pressed/;

test('Turdtris keeps repeating a held direction after a second thumb taps Rotate', async ({ page, context }) => {
    const touch = await touchControls(page, context);
    const right = await touch.point('right', 1);
    const rotate = await touch.point('rotate', 2);
    const start = await piece(page);
    await touch.dispatch('touchStart', right);
    await expect(touch.button('right')).toHaveClass(pressed);
    await touch.dispatch('touchStart', rotate);
    const rotated = await piece(page);
    expect(rotated.column).toBeGreaterThan(start.column);
    expect(rotated.rotation).toBe((start.rotation + 1) % 4);

    // Chromium can release one identified touch and keep the first thumb down.
    await touch.dispatch('touchEnd', rotate);
    await expect.poll(() => column(page)).toBeGreaterThan(rotated.column);
    await expect(touch.button('right')).toHaveClass(pressed);
    await expect(touch.button('rotate')).not.toHaveClass(pressed);
    expect((await piece(page)).rotation).toBe(rotated.rotation);
    await touch.dispatch('touchEnd');
});

test('Turdtris transfers repeat ownership and stops on release, cancel, and pause', async ({ page, context }) => {
    const touch = await touchControls(page, context);
    const left = await touch.point('left', 1);
    const right = await touch.point('right', 2);
    const pause = await touch.point('pause', 3);

    await touch.dispatch('touchStart', left);
    await touch.dispatch('touchStart', right);
    const transferred = await column(page);
    await touch.dispatch('touchEnd', left);
    await expect.poll(() => column(page)).toBeGreaterThan(transferred);
    await expect(touch.button('right')).toHaveClass(pressed);
    await touch.dispatch('touchEnd');
    await expect(touch.button('right')).not.toHaveClass(pressed);

    // Test ending the owning touch promptly, with room for several more left moves.
    for (const event of ['touchEnd', 'touchCancel']) {
        await touch.dispatch('touchStart', left);
        const stopped = await column(page);
        await touch.dispatch(event);
        await expect(touch.button('left')).not.toHaveClass(pressed);
        await page.waitForTimeout(300);
        expect(await column(page)).toBe(stopped);
    }

    await touch.dispatch('touchStart', right);
    const pausedAt = await column(page);
    await touch.dispatch('touchStart', pause);
    await touch.dispatch('touchEnd', pause);
    const dialog = page.getByRole('dialog', { name: 'Paused', exact: true });
    await expect(dialog).toBeVisible();
    await expect(touch.button('right')).not.toHaveClass(pressed);
    await dialog.getByRole('button', { name: 'Resume', exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.waitForTimeout(300);
    expect(await column(page)).toBe(pausedAt);
    await touch.dispatch('touchEnd');
});
