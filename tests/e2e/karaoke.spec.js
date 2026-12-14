const { test, expect } = require('@playwright/test');
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(HTMLMediaElement.prototype, 'paused', { get() { return !this._playing; } });
    HTMLMediaElement.prototype.play = function () { this._playing = true; this.dispatchEvent(new Event('play')); return Promise.resolve(); };
    HTMLMediaElement.prototype.pause = function () { this._playing = false; this.dispatchEvent(new Event('pause')); };
  });
});
for (const width of [320, 390, 1280]) test(`sing along at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await page.goto('/#andrea-sing-along');
  const panel = page.locator('#andrea-sing-along');
  await expect(panel.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await expect(panel.getByText('Full mix for now — instrumental coming')).toBeVisible();
  await expect(panel.locator('select option')).toHaveCount(1);
  await panel.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await panel.locator('.karaoke__line').nth(4).click();
  await expect(panel.locator('.karaoke__line').nth(4)).toHaveAttribute('aria-current', 'true');
  await expect(panel.locator('.karaoke__ball')).toBeVisible();
  await panel.getByRole('button', { name: 'Words off' }).click();
  await expect(panel.locator('.karaoke__line').nth(4).locator('.is-blank').first()).toBeVisible();
  await panel.locator('.karaoke__line').nth(4).click();
  await expect(panel.locator('.karaoke__line').nth(4).locator('.is-blank')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});
test('reduced motion disables bounce', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); await page.goto('/#andrea-sing-along');
  await expect(page.locator('.karaoke__ball')).toBeAttached();
  expect(await page.locator('.karaoke__ball').evaluate(el => getComputedStyle(el).animationName)).toBe('none');
});
test('manual mode follows a tapped line when audio fails', async ({ page }) => {
  await page.goto('/#andrea-sing-along');
  const panel = page.locator('#andrea-sing-along');
  await expect(panel.locator('.karaoke__line').first()).toBeVisible();
  await page.evaluate(() => { const audio = document.querySelector('audio[playsinline]:not(#stalemate-site-player)'); audio.dispatchEvent(new Event('error')); });
  await expect(panel.getByText('Audio unavailable. Tap lines to follow along.')).toBeVisible();
  await panel.locator('.karaoke__line').nth(8).click();
  await expect(panel.locator('.karaoke__line').nth(8)).toHaveAttribute('aria-current', 'true');
});
test('unheard lines are hidden and can be included in sync helper', async ({ page }) => {
  await page.goto('/#andrea-sing-along');
  const panel = page.locator('#andrea-sing-along');
  await expect(panel.locator('.karaoke__line')).toHaveCount(40);
  await expect(panel.getByText('We all had our problems', { exact: false })).toHaveCount(0);
  await page.goto('/tools/karaoke-sync.html');
  await page.locator('summary').click();
  const row = page.locator('#line-choices div').filter({ hasText: 'We all had our problems' });
  await expect(row).toContainText('not in recording (tap Include to add)');
  await row.getByRole('button', { name: /^Include:/ }).click();
  await expect(row.getByRole('button', { name: /^Skip:/ })).toBeVisible();
});
for (const [width, height] of [[390,844], [375,667]]) test(`first lyric visible on ${width}x${height}`, async ({page}) => {
  await page.setViewportSize({width,height}); await page.goto('/#andrea-sing-along');
  const row = page.locator('.karaoke__line').first(); await expect(row).toBeVisible();
  const box = await row.boundingBox(); const header = await page.locator('.site-header').boundingBox();
  expect(box.y).toBeLessThan(height); expect(box.y + box.height).toBeGreaterThan(header.height);
});
