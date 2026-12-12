const { test, expect } = require('@playwright/test');
const { runnerFlow, readyRunner } = require('../helpers/runner-flows');

for (const path of ['/play/turdrush.html', '/StalemateSite/play/turdrush.html']) test('Turd Rush native controls, deliberate resume and imported modules at ' + path, async ({ page }) => {
    await runnerFlow(page, test, path);
});

test('holding Enter on a lane button moves only once until released', async ({ page }) => {
    await readyRunner(page, test, '/play/turdrush.html?seed=paper88');
    const lane = () => page.evaluate(() => __turdrush.state.player.lane);
    const laneReady = target => page.waitForFunction(expected => {
        const state = __turdrush.state;
        return state.player.lane === expected && state._laneCooldown <= 0;
    }, target);
    await page.keyboard.press('ArrowLeft');
    await laneReady(0);
    const right = page.getByRole('button', { name: 'Dodge right' });
    await right.focus();
    await expect(right).toBeFocused();
    await page.keyboard.down('Enter');
    try {
        await laneReady(1);
        await page.keyboard.down('Enter');
        expect(await lane()).toBe(1);
    } finally {
        await page.keyboard.up('Enter');
    }
    await page.keyboard.press('Enter');
    expect(await lane()).toBe(2);
});

test('Turd Rush handles denied storage without losing its controls', async ({ page }) => {
    await page.addInitScript(() => { Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('Denied', 'SecurityError'); } }); });
    const errors = await readyRunner(page, test, '/play/turdrush.html');
    await page.locator('[data-rush-action=right]').click();
    await expect.poll(() => page.evaluate(() => __turdrush.state.player.lane)).toBe(2);
    expect(errors).toEqual([]);
});

for (const width of [390, 420, 440]) {
    test(`short landscape keeps the racing surface and all four actions usable at ${width} by 280`, async ({ page }) => {
        await page.setViewportSize({ width, height: 280 });
        await readyRunner(page, test, '/play/turdrush.html');
        const field = page.locator('#rush-canvas');
        await expect(field).toBeInViewport({ ratio: 1 });
        const fieldBox = await field.boundingBox();
        expect(fieldBox.height).toBeGreaterThanOrEqual(120);
        for (const button of await page.locator('.rush-pad button').all()) {
            const box = await button.boundingBox();
            expect(box.width).toBeGreaterThanOrEqual(44);
            expect(box.height).toBeGreaterThanOrEqual(44);
            expect(box.x).toBeGreaterThanOrEqual(fieldBox.x + fieldBox.width);
            expect(await button.evaluate(element => {
                const { x, y, width, height } = element.getBoundingClientRect();
                return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
            })).toBe(true);
        }
        await page.locator('[data-rush-action="right"]').click();
        await expect.poll(() => page.evaluate(() => __turdrush.state.player.lane)).toBe(2);
        await page.locator('#rush-pause').click();
        await expect(page.locator('#rush-resume')).toBeVisible();
    });
}

test('Turd Rush keeps its course and controls when WebGL is unavailable', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...options) {
            return kind === 'webgl2' ? null : getContext.call(this, kind, ...options);
        };
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/play/turdrush.html');
    await expect(page.locator('#rush-start')).toBeEnabled();
    await expect(page.locator('#rush-unavailable')).toBeHidden();
    const field = page.locator('#rush-canvas');
    await expect(field).toBeInViewport({ ratio: 1 });
    expect(await field.evaluate(canvas => {
        const ctx = canvas.getContext('2d');
        if (!ctx) return false;
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const palette = new Set();
        for (let i = 0; i < pixels.length; i += 4 * 67) {
            if (pixels[i + 3] === 255) palette.add((pixels[i] << 16) + (pixels[i + 1] << 8) + pixels[i + 2]);
        }
        return palette.size >= 64;
    })).toBe(true);
    await page.locator('#rush-start').click();
    await expect(field).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => page.evaluate(() => __turdrush.state.player.lane)).toBe(0);
    await expect.poll(() => page.evaluate(() => __turdrush.state.player.x)).toBe(-2.4);
    await page.locator('[data-rush-action=right]').click();
    await expect.poll(() => page.evaluate(() => __turdrush.state.player.lane)).toBe(1);
    await page.locator('[data-rush-action=jump]').click();
    await expect.poll(() => page.evaluate(() => __turdrush.state.player.y)).toBeGreaterThan(0);
    await page.locator('#rush-pause').click();
    await expect(page.locator('#rush-resume')).toBeVisible();
    const distance = await page.evaluate(() => __turdrush.state.distance);
    await page.locator('#rush-resume').click();
    await expect.poll(() => page.evaluate(() => __turdrush.state.distance)).toBeGreaterThan(distance);
    expect(errors).toEqual([]);
});

test('Turd Rush keeps the current run if its graphics context is lost', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Exercise the browser’s real WEBGL_lose_context extension in Chromium.');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/play/turdrush.html');
    const body = page.locator('body');
    await expect(body).toHaveAttribute('data-rush-renderer', '3d');
    await page.locator('#rush-start').click();
    await expect.poll(() => page.evaluate(() => __turdrush.state.distance)).toBeGreaterThan(0);
    const field = page.locator('#rush-canvas');
    const before = await field.evaluate(canvas => {
        const context = canvas.getContext('webgl2');
        const extension = context.getExtension('WEBGL_lose_context');
        if (!extension) throw new Error('The native context-loss extension is unavailable');
        const distance = __turdrush.state.distance;
        extension.loseContext();
        return distance;
    });
    await expect(body).toHaveAttribute('data-rush-renderer', '2d');
    await expect(body).toHaveAttribute('data-rush-phase', 'running');
    await expect(field).toBeFocused();
    expect(await field.evaluate(canvas => Boolean(canvas.getContext('2d')))).toBe(true);
    await expect.poll(() => page.evaluate(() => __turdrush.state.distance)).toBeGreaterThan(before);
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => page.evaluate(() => __turdrush.state.player.lane)).toBe(2);
});

test('Turd Rush preserves an active run when sustained slow 3D selects the lighter artwork', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Exercise adaptive quality on a native WebGL renderer.');
    await page.setViewportSize({ width: 640, height: 480 });
    await page.addInitScript(() => {
        const pendingFrames = new Map();
        let frameId = 0;
        let simulatedTime = performance.now();
        // Drive the real renderer at a controlled cadence without depending on
        // the machine's refresh rate or software WebGL throughput.
        window.requestAnimationFrame = callback => {
            pendingFrames.set(++frameId, callback);
            return frameId;
        };
        window.cancelAnimationFrame = id => { pendingFrames.delete(id); };
        window.stepRushFrames = (count, interval) => {
            for (let frame = 0; frame < count; frame++) {
                simulatedTime += interval;
                for (const id of [...pendingFrames.keys()]) {
                    const callback = pendingFrames.get(id);
                    pendingFrames.delete(id);
                    callback?.(simulatedTime);
                }
            }
        };
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/play/turdrush.html');
    const body = page.locator('body');
    const field = page.locator('#rush-canvas');
    await expect(body).toHaveAttribute('data-rush-renderer', '3d');
    await page.locator('#rush-start').click();
    const diagnostics = () => page.evaluate(() => __turdrush.diagnostics);
    const distance = () => page.evaluate(() => __turdrush.state.distance);
    const opening = await diagnostics();
    await page.evaluate(() => window.stepRushFrames(40, 31));
    await expect.poll(async () => (await diagnostics()).renderedFrames).toBeGreaterThan(opening.renderedFrames + 38);
    await expect(body).toHaveAttribute('data-rush-renderer', '3d');
    const before = await distance();
    await page.evaluate(() => window.stepRushFrames(24, 58));
    await expect.poll(async () => (await diagnostics()).pixelRatio).toBeLessThan(opening.pixelRatio);
    // High-density phones can need several buffer reductions before switching.
    await page.evaluate(() => {
        for (let batch = 0; batch < 9 && document.body.dataset.rushRenderer === '3d'; batch++) {
            window.stepRushFrames(10, 58);
        }
    });
    await expect(body).toHaveAttribute('data-rush-renderer', '2d');
    await expect(body).toHaveAttribute('data-rush-phase', 'running');
    await expect(field).toBeFocused();
    await expect.poll(distance).toBeGreaterThan(before);
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => page.evaluate(() => __turdrush.state.player.lane)).toBe(2);
});

test('Turd Rush follows device contrast changes during the same run', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Exercise Chromium’s forced system palette emulation.');
    await page.addInitScript(() => {
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...options) {
            return kind === 'webgl2' ? null : getContext.call(this, kind, ...options);
        };
    });
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'none' });
    await page.goto('/play/turdrush.html');
    const body = page.locator('body');
    const field = page.locator('#rush-canvas');
    const quiet = [17, 25, 31];
    const art = () => field.evaluate(canvas => Array.from(
        canvas.getContext('2d').getImageData(5, Math.round(canvas.height * .65), 1, 1).data
    ).slice(0, 3));
    await expect(body).toHaveAttribute('data-rush-renderer', '2d');
    await expect.poll(art).not.toEqual(quiet);
    await page.locator('#rush-start').click();
    const distance = () => page.evaluate(() => __turdrush.state.distance);
    const before = await distance();
    await page.emulateMedia({ forcedColors: 'active', colorScheme: 'dark' });
    await expect(body).toHaveAttribute('data-rush-contrast', 'on');
    await expect.poll(art).toEqual(quiet);
    await expect(field).toBeFocused();
    await page.emulateMedia({ forcedColors: 'none' });
    await expect(body).toHaveAttribute('data-rush-contrast', 'off');
    await expect.poll(art).not.toEqual(quiet);
    await expect(body).toHaveAttribute('data-rush-phase', 'running');
    await expect.poll(distance).toBeGreaterThan(before);
});
