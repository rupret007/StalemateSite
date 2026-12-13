const { test, expect } = require('@playwright/test');

test.skip(({ browserName, hasTouch }) => browserName !== 'chromium' || !hasTouch,
    'Two native touch pointers are sent through Chromium DevTools.');

async function openGame(page, context) {
    await context.route('**/*goatcounter.com/**', route => route.abort());
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.click();
    await expect.poll(() => page.evaluate(() => tetromino?.name)).toBeTruthy();
}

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
// Set up two thumbs before the piece can hit a wall. Resume real time for
// each repeat assertion so a broken ownership transfer still fails.
const freeze = async page => page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));

test('Turdtris keeps repeating a held direction after a second thumb taps Rotate', async ({ page, context }) => {
    await page.clock.install();
    await openGame(page, context);
    const touch = await touchControls(page, context);
    const right = await touch.point('right', 1);
    const rotate = await touch.point('rotate', 2);
    await freeze(page);
    const start = await piece(page);
    await touch.dispatch('touchStart', right);
    await expect(touch.button('right')).toHaveClass(pressed);
    await page.clock.runFor(60);
    expect(await column(page)).toBe(start.column + 1);
    await touch.dispatch('touchStart', rotate);
    const rotated = await piece(page);
    expect(rotated.column).toBeGreaterThan(start.column);
    expect(rotated.rotation).toBe((start.rotation + 1) % 4);

    // Chromium can release one identified touch and keep the first thumb down.
    await touch.dispatch('touchEnd', rotate);
    await page.clock.resume();
    await expect.poll(() => column(page)).toBeGreaterThan(rotated.column);
    await expect(touch.button('right')).toHaveClass(pressed);
    await expect(touch.button('rotate')).not.toHaveClass(pressed);
    expect((await piece(page)).rotation).toBe(rotated.rotation);
    // Also check a genuinely held direction on the real, unpaused clock.
    // The release event is the boundary, not the earlier round trip to Node.
    await page.evaluate(() => {
        document.addEventListener('pointerup', () => { window.releaseColumn = tetromino.col; },
            { once: true, capture: true });
    });
    await touch.dispatch('touchEnd');
    await expect(touch.button('right')).not.toHaveClass(pressed);
    const release = await page.evaluate(() => window.releaseColumn);
    expect(Number.isInteger(release)).toBe(true);
    await page.waitForTimeout(300);
    expect(await column(page)).toBe(release);
});

test('Turdtris transfers repeat ownership and stops on release, cancel, and pause', async ({ page, context }) => {
    await page.clock.install();
    await openGame(page, context);
    const touch = await touchControls(page, context);
    const left = await touch.point('left', 1);
    const right = await touch.point('right', 2);
    const pause = await touch.point('pause', 3);

    await freeze(page);
    const initial = await column(page);
    await touch.dispatch('touchStart', left);
    await page.clock.runFor(60);
    expect(await column(page)).toBe(initial - 1);
    await touch.dispatch('touchStart', right);
    const transferred = await column(page);
    expect(transferred).toBe(initial);
    await touch.dispatch('touchEnd', left);
    await page.clock.resume();
    await expect.poll(() => column(page)).toBeGreaterThan(transferred);
    await expect(touch.button('right')).toHaveClass(pressed);
    await touch.dispatch('touchEnd');
    await expect(touch.button('right')).not.toHaveClass(pressed);

    // Keep native touches but give a short tap its real duration. On a busy
    // runner, two serial CDP calls can otherwise span the 200 ms repeat delay.
    // Advance the full repeat window after release, then check in real time too.
    for (const event of ['touchEnd', 'touchCancel']) {
        await freeze(page);
        const before = await column(page);
        await touch.dispatch('touchStart', left);
        await page.clock.runFor(60);
        const stopped = await column(page);
        expect(stopped).toBe(before - 1);
        await touch.dispatch(event);
        await page.clock.runFor(300);
        expect(await column(page)).toBe(stopped);
        await page.clock.resume();
        await expect(touch.button('left')).not.toHaveClass(pressed);
        await page.waitForTimeout(300);
        expect(await column(page)).toBe(stopped);
    }

    await freeze(page);
    const beforePause = await column(page);
    await touch.dispatch('touchStart', right);
    await page.clock.runFor(60);
    const pausedAt = await column(page);
    expect(pausedAt).toBe(beforePause + 1);
    await touch.dispatch('touchStart', pause);
    await touch.dispatch('touchEnd', pause);
    await page.clock.runFor(300);
    expect(await column(page)).toBe(pausedAt);
    await page.clock.resume();
    const dialog = page.getByRole('dialog', { name: 'Paused', exact: true });
    await expect(dialog).toBeVisible();
    await expect(touch.button('right')).not.toHaveClass(pressed);
    await dialog.getByRole('button', { name: 'Resume', exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.waitForTimeout(300);
    expect(await column(page)).toBe(pausedAt);
    await touch.dispatch('touchEnd');
});
