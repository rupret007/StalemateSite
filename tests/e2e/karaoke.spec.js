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
  await expect(panel.locator('.karaoke__ball--lead')).toBeVisible();
  await panel.getByRole('button', { name: 'Words off' }).click();
  const blankRow = panel.locator('.karaoke__line').nth(4);
  await expect(blankRow.locator('.is-blank').first()).toBeVisible();
  await expect(blankRow.locator('.is-blank').first()).toHaveAttribute('aria-hidden', 'true');
  await expect(blankRow).toHaveAttribute('aria-label', /^Line 5, words hidden$/);
  const blankName = await blankRow.evaluate(el => el.getAttribute('aria-label'));
  expect(blankName).not.toContain('We all had our problems');
  await expect(panel.getByRole('button', { name: 'Line 5, words hidden' })).toBeVisible();
  await panel.locator('.karaoke__line').nth(4).click();
  await expect(panel.locator('.karaoke__line').nth(4).locator('.is-blank')).toHaveCount(0);
  await expect(panel.locator('.karaoke__line').nth(4)).not.toHaveAttribute('aria-label', /words hidden/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});
test('wake lock requests are released, refreshed and cleared on sentinel release', async ({ page }) => {
  await page.addInitScript(() => {
    window.wakeLockState = { requests: 0, releases: 0, sentinels: [] };
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request() {
      const state = window.wakeLockState; state.requests++;
      const listeners = {};
      const sentinel = { addEventListener(type, fn) { listeners[type] = fn; }, release() { state.releases++; return Promise.resolve(); }, fireRelease() { if (listeners.release) listeners.release(); } };
      state.sentinels.push(sentinel); return Promise.resolve(sentinel);
    } } });
  });
  await page.goto('/#andrea-sing-along');
  const panel = page.locator('#andrea-sing-along');
  await panel.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => page.evaluate(() => wakeLockState.requests)).toBe(1);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => page.evaluate(() => wakeLockState.requests)).toBe(2);
  await expect.poll(() => page.evaluate(() => wakeLockState.releases)).toBe(1);
  await page.evaluate(() => wakeLockState.sentinels[1].fireRelease());
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => page.evaluate(() => wakeLockState.requests)).toBe(3);
  await expect.poll(() => page.evaluate(() => wakeLockState.releases)).toBe(1);
  await panel.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(() => page.evaluate(() => wakeLockState.releases)).toBe(2);
});
test('starting karaoke pauses other page media', async ({ page }) => {
  await page.goto('/#andrea-sing-along');
  await page.evaluate(() => { const other = document.createElement('audio'); other.id = 'other-playing-audio'; other._playing = true; document.body.appendChild(other); });
  await page.locator('#andrea-sing-along').getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => page.locator('#other-playing-audio').evaluate(el => el.paused)).toBe(true);
});
test('reduced motion disables bounce', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); await page.goto('/#andrea-sing-along');
  await expect(page.locator('.karaoke__ball--lead')).toBeAttached();
  expect(await page.locator('.karaoke__ball--lead').evaluate(el => getComputedStyle(el).animationName)).toBe('none');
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

test('ball tracks the audio clock through a hop, a rest, and a reverse seek', async ({page}) => {
  await page.goto('/#andrea-sing-along');
  const ball = page.locator('.karaoke__ball--lead');
  await expect(ball).toBeAttached();
  const marks = await page.evaluate(async () => {
    const data = await (await fetch('/assets/karaoke/andrea.json')).json();
    const entries = KaraokeEngine.recordedLines(data);
    const lead = t => KaraokeEngine.cuesAt(entries, t).find(cue => cue.voice === 'lead');
    let start = null, mid = null, next = null, rest = null;
    entries.forEach((entry, index) => {
      if (start != null || KaraokeEngine.voiceOf(entry.line) !== 'lead') return;
      const units = KaraokeEngine.units(entry.line);
      if (units.length < 2 || units[1].t - units[0].t < .12 || units[1].t - units[0].t > .5) return;
      for (let t = units[0].t; t < units[1].t; t += .01) {
        const cue = lead(t);
        if (cue && cue.line === index && cue.sounding && cue.hop > .45 && cue.hop < .55) {
          start = units[0].t; mid = t; next = units[1].t;
          return;
        }
      }
    });
    for (let t = 0; t < data.durationHint && rest == null; t += .05) if (lead(t) && !lead(t).sounding) rest = t;
    return { start, mid, next, rest };
  });
  expect(marks.start).not.toBeNull();
  expect(marks.rest).not.toBeNull();
  const sample = t => ball.evaluate((el, time) => {
    const audio = document.querySelector('audio[playsinline]:not(#stalemate-site-player)');
    Object.defineProperty(audio, 'currentTime', {configurable:true, value:time});
    audio.dispatchEvent(new Event('seeked'));
    const center = node => { const r = node.getBoundingClientRect(); return r.x + r.width/2; };
    return {x:center(el), target:center(el.parentElement), hidden:el.hidden};
  }, t);
  await page.emulateMedia({ reducedMotion:'no-preference' });
  const first = await sample(marks.start), mid = await sample(marks.mid), next = await sample(marks.next);
  expect(Math.abs(first.x-first.target)).toBeLessThan(1);
  expect(next.x).toBeGreaterThan(first.x);
  expect(Math.abs(mid.x-(first.x+next.x)/2)).toBeLessThan(1.5);
  expect((await sample(marks.rest)).hidden).toBe(true);
  expect((await sample(marks.start)).x).toBeCloseTo(first.x, 0);
  await page.emulateMedia({ reducedMotion:'reduce' });
  expect((await sample(marks.mid)).x).toBeCloseTo(first.x, 0);
});
