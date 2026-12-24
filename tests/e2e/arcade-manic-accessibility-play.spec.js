const { test, expect } = require('@playwright/test');

test('Arcade music command exposes the visible action throughout playback and recovery', async ({ page }) => {
    await page.route('**/*.m4a', route => route.abort());
    await page.addInitScript(() => {
        const state = new WeakMap();
        Object.defineProperty(HTMLMediaElement.prototype, 'paused', { configurable: true, get() { return !state.get(this); } });
        HTMLMediaElement.prototype.play = function () {
            if (window.rejectTestPlayback) return Promise.reject(new Error('Synthetic playback failure'));
            state.set(this, true);
            this.dispatchEvent(new Event('play'));
            if (window.holdTestPlayback) return new Promise(resolve => { window.resolveTestPlayback = resolve; });
            return Promise.resolve();
        };
        HTMLMediaElement.prototype.pause = function () {
            state.set(this, false);
            this.dispatchEvent(new Event('pause'));
        };
        HTMLMediaElement.prototype.load = function () {};
    });
    await page.goto('/play/');
    const command = page.locator('.sm-listen');
    await expect(command).toHaveAccessibleName('Listen to Manic');
    await expect(command).not.toHaveAttribute('aria-pressed');
    await page.evaluate(() => { window.holdTestPlayback = true; });
    await command.click();
    await expect(command).toHaveAccessibleName('Opening…');
    await expect(command).not.toHaveAttribute('aria-pressed');
    await page.evaluate(() => { window.holdTestPlayback = false; window.resolveTestPlayback(); });
    await expect(command).toHaveAccessibleName('Pause Manic');
    await expect(command).not.toHaveAttribute('aria-pressed');
    await command.click();
    await expect(command).toHaveAccessibleName('Listen to Manic');
    await expect(command).not.toHaveAttribute('aria-pressed');
    await page.evaluate(() => { window.rejectTestPlayback = true; });
    await command.click();
    await expect(command).toHaveAccessibleName('Reload player');
    await expect(command).not.toHaveAttribute('aria-pressed');
    await page.evaluate(() => { window.rejectTestPlayback = false; });
    await command.click();
    await expect(command).toHaveAccessibleName('Pause Manic');
    await page.evaluate(() => {
        const audio = document.getElementById('stalemate-site-player');
        audio.pause();
        audio.dispatchEvent(new Event('ended'));
    });
    await expect(command).toHaveAccessibleName('Listen to Manic');
    await expect(command).not.toHaveAttribute('aria-pressed');
});
