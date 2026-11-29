const { test, expect } = require('@playwright/test');

const paths = ['/', '/404.html', '/qr/', '/play/', '/play/TurdAnoid.html'];

function toggle(page) {
    return page.locator('[data-music-toggle]').first();
}

test.describe('site music toggle', () => {
    test.beforeEach(async ({ page }) => {
        await page.addInitScript(() => {
            try { localStorage.removeItem('stalemate.music'); } catch (e) { /* */ }
        });
    });

    for (const path of paths) {
        test(`toggle is visible on ${path}`, async ({ page }) => {
            await page.goto(path);
            const solo = path === '/play/TurdAnoid.html';
            const control = solo ? page.locator('#suite-music-toggle') : toggle(page);
            await expect(control).toBeVisible();
            const box = await control.boundingBox();
            expect(box.height).toBeGreaterThanOrEqual(44);
            await expect(control).toHaveAttribute('aria-pressed', 'true');
            if (solo) {
                expect(box.width).toBeGreaterThanOrEqual(44);
                await expect(control).toHaveAccessibleName('Stalemate music on, tap to turn music off');
                await expect(page.locator('[data-music-toggle]')).toHaveCount(0);
            } else {
                await expect(control).toHaveText('Music on');
            }
        });
    }

    test('QR autoplay stays quiet when music is off', async ({ page }) => {
        await page.addInitScript(() => {
            localStorage.setItem('stalemate.music', 'off');
            window.__qrAutoplayPlayCalls = 0;
            const nativePlay = HTMLMediaElement.prototype.play;
            HTMLMediaElement.prototype.play = function patchedPlay() {
                if (this.matches && this.matches('[data-qr-audio]')) {
                    window.__qrAutoplayPlayCalls += 1;
                }
                return nativePlay.apply(this, arguments);
            };
        });
        await page.goto('/qr/');
        const audio = page.locator('[data-qr-audio]');
        await page.waitForTimeout(400);
        expect(await audio.evaluate((node) => node.paused)).toBe(true);
        expect(await page.evaluate(() => window.__qrAutoplayPlayCalls)).toBe(0);
    });
});

test('site music defaults to on and persists off across reload', async ({ page }) => {
    await page.goto('/');
    const control = toggle(page);
    await expect(control).toHaveAttribute('aria-pressed', 'true');
    await control.click();
    await expect(control).toHaveAttribute('aria-pressed', 'false');
    await expect(control).toHaveText('Music off');
    await expect(page.locator('html')).toHaveAttribute('data-stalemate-music-pref', 'off');
    await page.reload();
    await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(toggle(page)).toHaveText('Music off');
    await expect.poll(() => page.evaluate(() => localStorage.getItem('stalemate.music'))).toBe('off');
});


test('QR refresh stays paused and does not count a second landing', async ({ page }) => {
    await page.addInitScript(() => {
        window.qrScanCount = 0;
        window.qrPlayCount = 0;
        window.goatcounter = { count: event => {
            if (event.path === 'qr-scan') window.qrScanCount++;
        } };
        HTMLMediaElement.prototype.play = function () {
            if (this.hasAttribute('data-qr-audio')) window.qrPlayCount++;
            return Promise.resolve();
        };
    });
    await page.goto('/qr/');
    await expect.poll(() => page.evaluate(() => [window.qrScanCount, window.qrPlayCount])).toEqual([1, 1]);
    await page.reload();
    await expect(page.locator('[data-qr-play]')).toBeVisible();
    expect(await page.evaluate(() => [window.qrScanCount, window.qrPlayCount])).toEqual([0, 0]);
    await page.locator('[data-qr-play]').click();
    expect(await page.evaluate(() => window.qrPlayCount)).toBe(1);
});

test('QR audio can still be paused after playback resumes outside the page controls', async ({ page }) => {
    await page.goto('/qr/');
    await toggle(page).click();
    await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
    const audio = page.locator('[data-qr-audio]');
    await audio.evaluate(node => {
        Object.defineProperty(node, 'paused', { configurable: true, writable: true, value: false });
        node.pause = () => {
            node.paused = true;
            node.dispatchEvent(new Event('pause'));
        };
        node.dispatchEvent(new Event('play'));
    });
    const pause = page.getByRole('button', { name: 'Pause Manic' });
    await pause.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => audio.evaluate(node => node.paused)).toBe(true);
    await expect(page.getByRole('button', { name: 'Play Manic' })).toBeVisible();
});

test('a muted QR visit defers the song download until Play is tapped', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('stalemate.music', 'off'));
    const audioRequests = [];
    page.on('request', request => {
        if (new URL(request.url()).pathname.endsWith('/play/stalemate/manic.m4a')) audioRequests.push(request);
    });

    await page.goto('/qr/', { waitUntil: 'networkidle' });
    await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
    expect(audioRequests).toHaveLength(0);

    await toggle(page).click();
    await page.getByRole('button', { name: 'Play Manic' }).click();
    await expect.poll(() => audioRequests.length).toBeGreaterThan(0);
});
