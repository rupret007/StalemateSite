const { test, expect } = require('./fixtures');

test('Turdanoid projectiles reach the top wall on tall playfields', async ({ page }) => {
    await page.setViewportSize({ width: 540, height: 1250 });
    await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
    await page.goto('/play/TurdAnoid.html');
    await expect(page.locator('#btnStart')).toBeEnabled();
    const result = await page.evaluate(() => {
        const game = window.__turdanoid;
        const frame = 1000 / 60;
        const tested = {};
        for (const power of ['laser', 'paper', 'hotdog']) {
            game.quitToMenu();
            game.qaJumpLevel(4);
            const brick = { x: 10, y: 24, w: game.W - 20, h: 8, hp: 10, c1: '#aaa', c2: '#bbb' };
            game.bricks = [brick];
            game.qaActivatePower(power);
            game.fireAll();
            for (let step = 0; step < 180; step++) game.step(frame);
            tested[power] = 10 - brick.hp;
        }
        return { travel: game.paddle.y - 32, tested };
    });
    expect(result.travel).toBeGreaterThan(720);
    expect(result.tested).toEqual({ laser: 2, paper: 2, hotdog: 4 });
});

test('Turdanoid shots hit the nearest steel and award the correct score', async ({ page }) => {
    await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
    await page.goto('/play/TurdAnoid.html');
    await expect(page.locator('#btnStart')).toBeEnabled();
    const outcomes = await page.evaluate(() => {
        const game = window.__turdanoid;
        game.qaJumpLevel(4);
        const brick = { x: 80, y: 120, w: 40, h: 6, hp: 8, c1: '#abc', c2: '#def' };
        const steel = { ...brick, y: 142, h: 4, indestructible: true };
        const shot = { x: 100, y: 172, vy: -24, r: 6 };
        game.bricks = [steel, brick];
        game.lasers = [{ ...shot }];
        game.step(33);
        const steelBlocked = { steelHP: steel.hp, brickHP: brick.hp, score: game.score, shots: game.lasers.length };

        game.bricks = [brick];
        game.lasers = [{ ...shot }];
        game.step(33);
        const ordinary = { hp: brick.hp, score: game.score };
        game.qaActivatePower('gold');
        game.lasers = [{ ...shot }];
        game.step(33);
        const gold = { hp: brick.hp, score: game.score };
        game.qaActivatePower('gold');
        game.activePowers.gold = 1;
        game.step(1000 / 60);
        return { steelBlocked, ordinary, gold, originalColors: [brick.c1, brick.c2] };
    });
    expect(outcomes.steelBlocked).toEqual({ steelHP: 8, brickHP: 8, score: 0, shots: 0 });
    expect(outcomes.ordinary).toEqual({ hp: 7, score: 20 });
    expect(outcomes.gold).toEqual({ hp: 6, score: 60 });
    expect(outcomes.originalColors).toEqual(['#abc', '#def']);
});

test('Turdanoid area and size powers work independently on tall courts', async ({ page }) => {
    await page.setViewportSize({ width: 540, height: 1250 });
    await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
    await page.goto('/play/TurdAnoid.html');
    await expect(page.locator('#btnStart')).toBeEnabled();
    const outcomes = await page.evaluate(() => {
        const game = window.__turdanoid;
        const frame = 1000 / 60;
        game.qaJumpLevel(8);
        const center = game.paddle.x;
        const brick = { x: center - 18, w: 36, y: 48, h: 8, hp: 40, c1: '#abc', c2: '#def' };
        const steel = { ...brick, x: center + 24, y: 105, indestructible: true };
        game.bricks = [brick, steel];
        game.qaActivatePower('bomb');
        const bomb = { hp: brick.hp, shockY: game.particles.find(p => p.shock).y };
        game.qaActivatePower('skunk');
        for (let step = 0; step < 120; step++) game.step(frame);
        const cloud = { hp: brick.hp, steelHP: steel.hp };
        game.qaActivatePower('flush');
        const wipe = { steelStays: game.bricks.includes(steel), softBrickCleared: !game.bricks.includes(brick) };

        game.quitToMenu();
        game.qaJumpLevel(8);
        const base = game.paddle.baseW;
        game.qaActivatePower('enlarge');
        game.qaActivatePower('shrink');
        const overlap = game.paddle.w;
        game.activePowers.shrink = 1;
        game.step(frame);
        const justWide = game.paddle.w;
        game.qaActivatePower('shrink');
        game.activePowers.big = 1;
        game.step(frame);
        const justShort = game.paddle.w;
        game.activePowers.shrink = 1;
        game.step(frame);
        return { bomb, cloud, wipe, base, overlap, justWide, justShort, restored: game.paddle.w };
    });
    expect(outcomes.bomb).toEqual({ hp: 38, shockY: 52 });
    expect(outcomes.cloud.hp).toBeLessThan(38);
    expect(outcomes.cloud.steelHP).toBe(40);
    expect(outcomes.wipe).toEqual({ steelStays: true, softBrickCleared: true });
    expect(outcomes.overlap).toBeCloseTo(outcomes.base * 1.18 * .65);
    expect(outcomes.justWide).toBeCloseTo(outcomes.base * 1.18);
    expect(outcomes.justShort).toBeCloseTo(outcomes.base * .65);
    expect(outcomes.restored).toBe(outcomes.base);
});
