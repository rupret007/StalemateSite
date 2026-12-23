const { test, expect } = require('./fixtures');

test('Turdtris reuses only still reduced-motion frames and keeps simulation running', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => {
        localStorage.setItem('turdsuite_guides_seen_v1', JSON.stringify({ 'turdtris.html': true }));
    });
    await page.goto('/play/turdtris.html');
    const play = page.locator('#attractPlay');
    await expect(play).toBeEnabled();
    if (await play.isVisible()) await play.click();
    await page.waitForFunction(() => window.TurdtrisArt && tetromino && !paused);
    const result = await page.evaluate(() => {
        cancelAnimationFrame(rAF);
        const paint = TurdtrisArt.drawBackground;
        let draws = 0;
        TurdtrisArt.drawBackground = (...args) => { draws++; return paint(...args); };
        tetromino = { name: 'T', matrix: [[0,1,0],[1,1,1],[0,0,0]], row: 4, col: 3 };
        spawnAge = 0;
        dropAccumulator = 0;
        lastFrameTime = performance.now();
        function tick() {
            loop(lastFrameTime + 16);
            cancelAnimationFrame(rAF);
        }
        tick();
        const start = runStats.elapsedMs;
        for (let i = 0; i < 5; i++) tick();
        const still = draws;
        const elapsed = runStats.elapsedMs - start;
        const original = canvas.toDataURL();
        tetromino.col++;
        tick();
        const moved = canvas.toDataURL();
        canvas.dispatchEvent(new Event('contextrestored'));
        const prior = draws;
        tick();
        const restored = draws - prior;
        tetromino.matrix = rotateCW(tetromino.matrix);
        tick();
        const rotated = canvas.toDataURL();
        spawnAge = 180;
        const early = draws;
        tick();
        const settled = draws - early;
        playfield[rows - 1][0] = 'T';
        tick();
        const stacked = canvas.toDataURL();
        canvas.width = canvas.width;
        drawPlayfield();
        const matches = stacked === canvas.toDataURL();
        level = 5;
        tick();
        const themed = canvas.toDataURL();
        tetromino.row = getGhostRow();
        tick();
        const before = draws;
        tick();
        return { still, elapsed, changed: original !== moved, matches,
            restored, settled, rotation: moved !== rotated, stack: rotated !== stacked, theme: stacked !== themed, meter: draws - before };
    });
    expect(result).toEqual({ still: 1, elapsed: 80, changed: true, matches: true,
        restored: 1, settled: 1, rotation: true, stack: true, theme: true, meter: 1 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    // WebKit may return from emulateMedia before its existing query has updated.
    await page.waitForFunction(() => !reducedMotion.matches);
    expect(await page.evaluate(() => {
        tetromino.row = 4;
        const paint = TurdtrisArt.drawBackground;
        let draws = 0;
        TurdtrisArt.drawBackground = (...args) => { draws++; return paint(...args); };
        for (let i = 0; i < 3; i++) {
            loop(lastFrameTime + 16);
            cancelAnimationFrame(rAF);
        }
        return draws;
    })).toBe(3);
});
