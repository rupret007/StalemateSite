const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('../helpers/media-diagnostics');

test.use({ trace: 'retain-on-failure' });

const ROOT = path.join(__dirname, '..', '..');

test('the Arcade playlist and Listen to Manic never play over each other', async ({ page }) => {
    await page.goto('/play/');
    await page.locator('.stalemate-strip [data-music-toggle]').click();
    const next = page.getByRole('button', { name: 'Next song', exact: true });
    const manic = page.locator('.sm-listen');
    const playing = () => page.evaluate(async () => {
        const arcade = (await window.Suite.music()).audioElement;
        const site = document.getElementById('stalemate-site-player');
        return { arcade: !arcade.paused, site: Boolean(site && !site.paused) };
    });
    await next.click();
    await expect.poll(playing).toEqual({ arcade: true, site: false });
    await manic.click();
    await expect(manic).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(playing).toEqual({ arcade: false, site: true });
    await manic.click();
    await expect(manic).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(playing).toEqual({ arcade: false, site: false });
    await manic.click();
    await expect(manic).toHaveAttribute('aria-pressed', 'true');
    await next.click();
    await expect.poll(playing).toEqual({ arcade: true, site: false });
});

test('/play/ is discoverable and hosts same-origin games that remain noindex', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/play/');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'index,follow');
    await expect(page.locator('iframe')).toHaveCount(0);
    const strip = page.locator('nav.stalemate-strip');
    await expect(strip.locator('a.sm-home')).toHaveAttribute('href', '../');
    await expect(strip.locator('button.sm-listen')).toContainText('Listen to Manic');
    await strip.locator('button.sm-listen').click();
    await expect.poll(() => page.evaluate(() => {
        const el = document.getElementById('stalemate-site-player');
        return el && el.src.includes('/play/stalemate/manic.m4a');
    })).toBe(true);
    await expect(strip.locator('button.sm-listen')).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => localStorage.getItem('stalemate.music'))).toBeNull();
    const card = page.locator('a.game-card[href="TurdAnoid.html"]');
    await expect(card).toBeVisible();
    await card.click();
    await expect(page).toHaveURL(/\/play\/TurdAnoid\.html$/);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex,nofollow');
    const canvas = page.locator('canvas#game');
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box.width).toBeGreaterThan(200);
    const vp = page.viewportSize();
    expect(box.x + box.width).toBeLessThanOrEqual(vp.width + 1);
    // The game scripts load after the title markup; tap Start once the page has finished loading.
    await page.waitForLoadState('load');
    await page.locator('#btnStart').click();
    await expect(page.locator('#btnStart')).toBeHidden();
    if (test.info().project.use.hasTouch) {
        await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height * 0.8);
    } else {
        await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.8);
        await page.keyboard.press('Space');
    }
    await page.waitForTimeout(600);
    // Game gestures only start music after an explicit opt-in.
    await expect(page.locator('html')).toHaveAttribute('data-stalemate-music', 'paused');
    await expect(page.locator('#suite-music-toggle')).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => localStorage.getItem('stalemate.music'))).toBeNull();
    await page.locator('#suite-music-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-stalemate-music', 'playing');
    expect(await page.evaluate(async () => (await window.Suite.music()).audioElement.src)).toMatch(/\/play\/assets\/stalemate\/manic\.m4a$/);
    expect(await page.evaluate(async () => (await window.Suite.music()).audioElement.loop)).toBe(false);
    await page.locator('#btnSound').dispatchEvent('click');
    await expect(page.locator('html')).toHaveAttribute('data-stalemate-music', 'paused');
    await page.locator('#btnSound').dispatchEvent('click');
    await expect(page.locator('html')).toHaveAttribute('data-stalemate-music', 'playing');
    expect(errors).toEqual([]);
});

for (const [title, game] of [
    ['Turdanoid', 'TurdAnoid.html'],
    ['Spades', 'turdspades.html'],
    ['Chess', 'chess.html'],
    ['Turdtris', 'turdtris.html']
]) {
    test(title + ' keeps one full-size solo music control', async ({ page, isMobile }) => {
        await page.goto('/play/' + game);
        if (title === 'Spades') await page.locator('#closeGuide').click();

        const music = page.locator('#suite-music-toggle');
        await expect(music).toBeVisible();
        await expect(page.locator('[data-music-toggle], #musicToggle')).toHaveCount(0);
        const button = await music.boundingBox();
        expect(button.width).toBeGreaterThanOrEqual(44);
        expect(button.height).toBeGreaterThanOrEqual(44);
        if (title === 'Turdanoid' && isMobile) {
            const score = await page.locator('#hudScore').boundingBox();
            expect(button.y + button.height).toBeLessThanOrEqual(score.y);
        }
    });
}

test('solo music preference stays in sync with the band site and Arcade hub', async ({ page, hasTouch }) => {
    await page.goto('/play/chess.html');
    const native = page.locator('#suite-music-toggle');
    await expect(native).toHaveAttribute('aria-pressed', 'false');
    if (hasTouch) await native.tap();
    else await native.click();
    await expect(native).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => localStorage.getItem('stalemate.music'))).toBe('on');
    if (hasTouch) await native.tap();
    else await native.click();
    await expect(native).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => localStorage.getItem('stalemate.music'))).toBe('off');

    await page.goto('/play/');
    const hub = page.locator('.stalemate-strip [data-music-toggle]');
    await expect(hub).toHaveAttribute('aria-pressed', 'false');
    if (hasTouch) await hub.tap();
    else await hub.click();
    await expect(hub).toHaveAttribute('aria-pressed', 'true');
    await page.goto('/');
    await expect(page.locator('header [data-music-toggle]')).toHaveAttribute('aria-pressed', 'true');
});

test('solo pages keep the site music fallback when Suite is unavailable', async ({ page }) => {
    await page.route('**/assets/turdsuite.js*', route => route.abort());
    await page.goto('/play/chess.html');
    await expect(page.locator('#suite-music-toggle')).toHaveCount(0);
    const fallback = page.getByRole('button', { name: 'Site music on or off' });
    await expect(fallback).toHaveAttribute('aria-pressed', 'false');
    await fallback.click();
    await expect(fallback).toHaveAttribute('aria-pressed', 'true');
    await fallback.click();
    await expect(fallback).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => localStorage.getItem('stalemate.music'))).toBe('off');
});

test('shared music advances once per track, persists preferences, and pauses in hidden tabs', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/play/TurdAnoid.html');
    const html = page.locator('html');
    expect(await page.evaluate(async () => { const player = await window.Suite.music(); return { armed: player.armed, paused: player.audioElement.paused }; })).toEqual({ armed: false, paused: true });
    await page.locator('#btnStart').click();
    await page.locator('#suite-music-toggle').click();
    await expect(html).toHaveAttribute('data-stalemate-music', 'playing');
    const titles = ['Andrea', 'It’s Only Been 18', 'Wham Bam', 'Planet of the Flakes', 'Manic'];
    for (const title of titles) {
        await page.evaluate(async () => (await window.Suite.music()).audioElement.dispatchEvent(new Event('ended')));
        await expect(html).toHaveAttribute('data-stalemate-track', title);
        expect(await page.evaluate(async () => (await window.Suite.music()).audioElement.loop)).toBe(false);
    }
    await page.locator('#suite-music-toggle').click();
    await expect(html).toHaveAttribute('data-stalemate-music', 'paused');
    expect(await page.evaluate(() => localStorage.getItem('stalemate.music'))).toBe('off');
    await page.goto('/play/turdomania.html');
    await page.locator('#board').click();
    await expect(html).toHaveAttribute('data-stalemate-music', 'paused');
    await page.evaluate(async () => {
        const audio = (await Suite.music()).audioElement;
        const play = audio.play.bind(audio);
        window.__unmutePlayCalls = 0;
        window.__unmuteEvents = [];
        for (const event of ['playing', 'waiting', 'stalled', 'loadedmetadata', 'canplay', 'seeking', 'seeked', 'timeupdate', 'pause', 'error']) {
            audio.addEventListener(event, () => {
                window.__unmuteEvents.push({ event, time: audio.currentTime, paused: audio.paused, ready: audio.readyState, seeking: audio.seeking });
                if (window.__unmuteEvents.length > 64) window.__unmuteEvents.shift();
            });
        }
        audio.play = () => { window.__unmutePlayCalls++; return play(); };
    });
    await page.locator('#suite-music-toggle').click();
    await expect(html).toHaveAttribute('data-stalemate-music', 'playing');
    expect(await page.evaluate(() => window.__unmutePlayCalls)).toBe(1);
    const resumedAt = await page.evaluate(async () => (await Suite.music()).audioElement.currentTime);
    await expect.poll(() => page.evaluate(async () => (await Suite.music()).audioElement.currentTime)).toBeGreaterThan(resumedAt + 0.25);
    await expect(html).toHaveAttribute('data-stalemate-music', 'playing');
    await expect(page.locator('.suite-music-title')).not.toContainText('Loading');
    await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(html).toHaveAttribute('data-stalemate-music', 'paused');
    await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
        document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(html).toHaveAttribute('data-stalemate-music', 'playing');
    expect(await page.evaluate(() => typeof window.StalematePlaylist)).toBe('undefined');
    expect(errors).toEqual([]);
});

test('homepage Games links reach the hub, with individual games excluded from search', async ({ page }) => {
    // Pin the rotating pick so the complete link inventory stays deterministic.
    await page.clock.setFixedTime(new Date('2026-12-18T19:00:00-06:00'));
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Primary navigation', exact: true });
    const navLinks = nav.getByRole('link');
    await expect(navLinks.last()).toHaveText('Arcade');
    await expect(navLinks.last()).toHaveAttribute('href', 'play/#hub-games');
    const games = page.locator('#games');
    await expect(games.locator('.board-square')).toHaveText('Stalemate Arcade');
    await expect(games).toContainText('Nine free games and optional Stalemate songs.');
    await expect(games).toContainText('Pick another round.');
    await expect(games.locator('.games-card__thumb')).toBeVisible();
    const play = games.getByRole('link', { name: 'Open Stalemate Arcade' });
    await expect(play).toHaveAttribute('href', 'play/');
    await expect(games.getByRole('heading', { level: 2 })).toHaveText('Nine free arcade games. Zero dignity.');
    await expect(games.getByRole('link', { name: 'Play Turdanoid' })).toHaveAttribute('href', 'play/TurdAnoid.html');
    const gamePreviews = games.locator('.games-card__shots');
    await expect(gamePreviews.getByRole('link', { name: 'Turdanoid', exact: true })).toHaveAttribute('href', 'play/TurdAnoid.html');
    await expect(gamePreviews.getByRole('link', { name: 'Turdomania', exact: true })).toHaveAttribute('href', 'play/turdomania.html');
    for (const img of await games.locator('.games-shot img').all()) {
        await img.scrollIntoViewIfNeeded();
        await expect(img).toBeVisible();
        await expect.poll(() => img.evaluate((i) => i.complete && i.naturalWidth)).toBe(480);
        await expect(img).toHaveAttribute('loading', 'lazy');
        expect(await img.evaluate((i) => i.complete && i.naturalWidth)).toBe(480);
    }
    const box = await games.locator('.games-card').boundingBox();
    // Phone limit raised 700 -> 740 (Oct 2026, PR #22): the eight game names are now real 44px
    // tap chips with 8px gaps (Karen: no overlapping hit areas), which wrap to extra rows on phones.
    // Desktop still fits the original 480.
    expect(box.height).toBeLessThan((page.viewportSize().width <= 760) ? 740 : 480);
    // Keep the hero first and surface the new Hang Out entry above the Arcade.
    expect(await page.locator('main > section').evaluateAll((s) => s.map((e) => e.id))).toEqual(['home', 'hang-out', 'games', 'listen', 'about', 'contact']);
    await expect(page.locator('#hang-out').getByRole('link', { name: 'Play solo', exact: true })).toHaveAttribute('href', 'play/#hub-games');
    await expect(page.locator('#home').getByRole('link', { name: 'Multiplayer', exact: true }))
        .toHaveAttribute('href', 'https://stalemate-hangout-demo.jeffstory007.workers.dev/multiplayer/?via=stalemate&from=home');
    expect(await page.locator('a[href*="play"]').evaluateAll((a) => a.map((e) => e.getAttribute('href')))).toEqual([
        'play/#hub-games',
        'https://stalemate-hangout-demo.jeffstory007.workers.dev/multiplayer/?via=stalemate&from=home',
        'play/#hub-games',
        'https://stalemate-hangout-demo.jeffstory007.workers.dev/multiplayer/?via=stalemate&from=home',
        'play/#hub-games',
        'play/chess.html', // Daily pick
        'play/TurdAnoid.html',
        'play/turdomania.html',
        'play/turdtris.html',
        'play/turdjack.html',
        'play/turdrummy.html',
        'play/turdspades.html',
        'play/crapeights.html',
        'play/chess.html',
        'play/turdrush.html',
        'play/',
        'play/TurdAnoid.html',
        'play/TurdAnoid.html',
        'play/turdomania.html',
        'play/#hub-games'
    ]);
    await expect(page.locator('#home a[href="#games"]')).toHaveCount(0);
    await expect(page.locator('#listen .listen-games-link a')).toHaveAttribute('href', '#games');
    const pkg = fs.readFileSync(path.join(ROOT, 'scripts/package-pages.cjs'), 'utf8');
    expect(pkg).not.toMatch(/play\//);
    for (const f of fs.readdirSync(path.join(ROOT, 'play')).filter((n) => n.endsWith('.html'))) {
        expect(fs.readFileSync(path.join(ROOT, 'play', f), 'utf8'), f).toContain(`<meta name="robots" content="${f === 'index.html' ? 'index,follow' : 'noindex,nofollow'}">`);
    }
});

test('/play/ has a share image', async ({ page, request }) => {
    for (const p of ['/play/', '/play/TurdAnoid.html']) {
        await page.goto(p);
        await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', 'https://stalemate.band/play/stalemate/og-play.png');
    }
    const img = await request.get('/play/stalemate/og-play.png');
    expect(img.status()).toBe(200);
    expect(img.headers()['content-type']).toContain('image/png');
});

test('game over offers Listen to Manic, the Oct 24 show and Share score next to Play again', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.clock.setFixedTime(new Date('2026-10-16T12:00:00-05:00'));
    // Returning player: first-run coach already seen, so it can't cover the end screen.
    await page.addInitScript(() => localStorage.setItem('turdanoid_v3_coach_v1', '1'));
    await page.goto('/play/TurdAnoid.html');
    await page.locator('#btnStart').click();
    await expect(page.locator('#btnCoachNext')).toBeHidden();
    await page.evaluate(() => window.gameOver(false));
    const end = page.locator('#endScreen');
    await expect(end.locator('#btnRestart')).toBeVisible();
    const extra = end.locator('.stalemate-end');
    await expect(extra.getByRole('link', { name: 'Listen to Manic' })).toHaveAttribute('href', '../#home');
    await expect(extra).toContainText('Oct 24');
    await expect(extra.getByRole('link', { name: 'Come see us live, Oct 24' })).toHaveAttribute('href', 'https://rockinoctober.com');
    const share = end.locator('.suite-result-share').getByRole('button', { name: 'Share score' });
    await expect(end.getByRole('button', { name: 'Share score' })).toHaveCount(1);
    await expect(extra.locator('#stalemateShare')).toHaveCount(0);
    await expect(share).toBeVisible();
    await extra.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)).then(() => {}));
    const h = await share.boundingBox();
    expect(h.height).toBeGreaterThanOrEqual(44);
    await page.evaluate(() => {
        window.__shared = null;
        navigator.canShare = () => false;
        navigator.share = (d) => {
            window.__shared = d;
            return Promise.resolve();
        };
    });
    await share.click();
    const shared = await page.evaluate(() => window.__shared);
    expect(shared.text).toMatch(/^Turdanoid · Classic: [\d,]+ points\./);
    expect(shared.title).toBe('Turdanoid · Stalemate Arcade');
    expect(shared.url).toBe(new URL('/play/TurdAnoid.html?mode=classic', page.url()).href);
    await page.clock.setFixedTime(new Date('2026-10-24T16:45:00-05:00'));
    await expect(extra.locator('[data-next-show]')).toBeHidden();
    await page.reload();
    await page.locator('#btnStart').click();
    await page.evaluate(() => window.gameOver(false));
    await expect(page.locator('#endScreen #btnRestart')).toBeVisible();
    await expect(page.locator('.stalemate-end [data-next-show]')).toBeHidden();
    expect(errors).toEqual([]);
});
test('Turdtris Ultra shortcut opens the actual mode and Play honors a changed selection', async ({ page }) => {
    await page.goto('/play/');
    const shortcut = page.getByRole('link', { name: 'Turdtris · 2-minute Ultra →', exact: true });
    await expect(shortcut).toHaveAttribute('href', 'turdtris.html?mode=ultra');
    expect(await shortcut.evaluate((a) => a.closest('.game-card'))).toBeNull();
    await shortcut.click();
    const modePicker = page.locator('#attractModeSetting');
    await expect(modePicker).toHaveValue('ultra');
    await expect(modePicker).toHaveCSS('appearance', 'none');
    await expect(modePicker).toHaveCSS('background-color', 'rgb(25, 42, 41)');
    await expect(page.locator('.hud[data-mode="ultra"]')).toHaveCount(1);
    await modePicker.selectOption('sprint');
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(page.locator('.hud[data-mode="sprint"]')).toHaveCount(1);
    await expect(page.locator('#welcomeGuide')).toBeHidden();
    await expect(page.locator('#highLabel')).toHaveText('Best time');
    await page.evaluate(() => { score = 123; showWelcomeGuide(); });
    await page.getByRole('button', { name: 'Resume run', exact: true }).click();
    expect(await page.evaluate(() => ({ mode: runMode, score }))).toEqual({ mode: 'sprint', score: 123 });
    await page.goto('/play/turdtris.html?mode=invalid');
    await expect(page.locator('#attractModeSetting')).toHaveValue('classic');
});

test('Turdtris keeps keyboard focus in the start guide and moves it to the board when play starts', async ({ page }) => {
    await page.goto('/play/turdtris.html');
    const guide = page.getByRole('dialog', { name: 'Start Turdtris' });
    const play = guide.getByRole('button', { name: 'Play', exact: true });
    await expect(play).toBeEnabled();
    await expect(guide).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(play).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(guide.locator('#attractModeSetting')).toBeFocused();
    await play.focus();
    await page.keyboard.press('Enter');
    await expect(guide).toBeHidden();
    await expect(page.locator('#game')).toBeFocused();
    await expect(page.locator('.layout')).not.toHaveAttribute('inert');
});

test('the branded Arcade puts one music control row above the games without covering the grid', async ({ page }) => {
    const touch = test.info().project.use.hasTouch;
    const activate = control => touch ? control.tap() : control.click();
    await page.setViewportSize(touch ? { width: 320, height: 568 } : { width: 1440, height: 900 });
    await page.goto('/play/');
    const strip = page.getByRole('navigation', { name: 'Stalemate', exact: true });
    const home = strip.getByRole('link', { name: 'Stalemate', exact: true });
    const contact = strip.getByRole('link', { name: 'Contact', exact: true });
    const music = strip.getByRole('button', { name: 'Site music on or off', exact: true });
    const manic = strip.getByRole('button', { name: 'Play Manic here', exact: true });
    await expect(strip).toHaveCSS('position', 'static');
    await expect(strip).toBeInViewport({ ratio: 1 });
    const navBox = await strip.boundingBox();
    const mainBox = await page.getByRole('main').boundingBox();
    expect(navBox.y + navBox.height).toBeLessThanOrEqual(mainBox.y);
    expect(navBox.height).toBeLessThanOrEqual(52);
    for (const control of [home, contact, music, manic]) {
        await expect(control).toBeInViewport({ ratio: 1 });
        const { width, height } = await control.boundingBox();
        expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
    }
    await expect(page.locator('#suite-music-toggle')).toHaveCount(1);
    await expect(page.locator('#suite-music-toggle')).toBeHidden();
    await expect(page.locator('#suite-listen-manic')).toHaveCount(1);
    await expect(page.locator('#suite-listen-manic')).toBeHidden();
    await home.focus();
    await page.keyboard.press('Tab');
    await expect(contact).toBeFocused();

    await expect(music).toHaveAttribute('aria-pressed', 'false');
    await activate(music);
    await expect(music).toHaveAttribute('aria-pressed', 'true');
    await activate(music);
    await expect(music).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => localStorage.getItem('stalemate.music'))).toBe('off');
    await page.reload();
    await expect(music).toHaveAttribute('aria-pressed', 'false');
    await activate(music);
    await expect(music).toHaveAttribute('aria-pressed', 'true');
    const effects = page.locator('#suite-hub-mute');
    await activate(effects);
    await expect(effects).toHaveAttribute('aria-pressed', 'true');
    await activate(effects);
    await expect(effects).toHaveAttribute('aria-pressed', 'false');

    const songs = page.getByRole('button', { name: 'Songs', exact: true });
    await activate(songs);
    const picker = page.getByRole('dialog', { name: 'Choose a Stalemate song', exact: true });
    await expect(picker.getByRole('combobox', { name: 'Choose a song' })).toBeFocused();
    await expect(picker.getByRole('option', { name: 'Manic', exact: true })).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
    await expect(songs).toBeFocused();
});

test('hub records remain complete and accessible with mode and difficulty context', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.addInitScript(() => {
        localStorage.setItem('turdtrisHighScore', '1234567');
        localStorage.setItem('turdtrisSprint40BestMs_v1', '61234');
        localStorage.setItem('turdtrisUltra120Best_v1', '98765');
        localStorage.setItem('turdomania_best_v1', JSON.stringify({ v: 1, best: { easy: 7777, normal: 123456, hard: 99 } }));
    });
    await page.goto('/play/');
    for (const [href, name, text] of [
        ['turdtris.html', 'Turdtris', 'Classic best 1,234,567 · Sprint best 1:01.2 · Ultra best 98,765'],
        ['turdomania.html', 'Turdomania', 'Easy best 7,777 · Normal best 123,456 · Hard best 99']
    ]) {
        const card = page.locator(`.game-card[href="${href}"]`);
        await card.evaluate(el => el.scrollIntoView({ block: 'center' }));
        await expect(card.locator('.suite-hub-stat')).toHaveText(text);
        await expect(card).toHaveAccessibleDescription(new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
        await expect(card).toHaveAccessibleName(name);
        const fits = await card.locator('.suite-hub-stat').evaluate((el) => ({ width: el.scrollWidth <= el.clientWidth + 1, height: el.scrollHeight <= el.clientHeight + 1, overflow: getComputedStyle(el).textOverflow }));
        expect(fits).toEqual({ width: true, height: true, overflow: 'clip' });
        const badge = card.locator('.suite-hub-stat');
        await expect(badge).toBeInViewport({ ratio: 1 });
        expect(await badge.evaluate(el => {
            const { x, y, width, height } = el.getBoundingClientRect();
            return el.closest('a').contains(document.elementFromPoint(x + width / 2, y + height / 2));
        })).toBe(true);
        await card.focus();
        await expect(card).toBeFocused();
        await expect(badge).toBeInViewport({ ratio: 1 });
    }
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('turdomania_best_v1')).best.normal)).toBe(123456);
    await page.evaluate(async () => {
        const { decorateHubStatBadges } = await import('/play/assets/suite-hub-stats.js');
        for (const key of ['turdtrisHighScore', 'turdtrisSprint40BestMs_v1', 'turdtrisUltra120Best_v1']) localStorage.setItem(key, '0');
        decorateHubStatBadges(document, localStorage);
    });
    const zero = page.locator('.game-card[href="turdtris.html"]');
    await expect(zero.locator('.suite-hub-stat')).toHaveCount(0);
    await expect(zero).toHaveAttribute('aria-describedby', 'solo-description-turdtris');
    await expect(zero).toHaveAccessibleDescription('Stack blocks. Clear lines.');
});

test('shared music displays the actual track, confirmed links, mute and visibility state', async ({ page }) => {
    await page.goto('/play/turdomania.html?seed=42');
    const toggle = page.locator('#suite-music-toggle');
    await expect(page.locator('.suite-music-title')).toHaveText('Music off');
    await toggle.click();
    await page.evaluate(async () => { const player = await Suite.music(); player.playTrackAt(1); });
    const status = page.locator('#suite-music-status');
    const title = status.locator('.suite-music-title');
    await expect(status).toContainText('Now playing: Andrea');
    await expect(status.getByRole('link')).toHaveAttribute('href', 'https://music.apple.com/us/album/andrea/1718463871?i=1718463872');
    await page.evaluate(async () => { (await Suite.music()).advanceForTest(); });
    await expect(status).toContainText('Now playing: It’s Only Been 18');
    await expect(status.getByRole('link')).toHaveAttribute('href', 'https://music.apple.com/us/album/its-been-only-18/1718464113?i=1718464114');
    // Controlled visibility transition exercises the real shared player callback.
    await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(status).toContainText('Paused: It’s Only Been 18');
    await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
        document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(status).toContainText('Now playing: It’s Only Been 18');
    await page.evaluate(async () => { (await Suite.music()).advanceForTest(); });
    await expect(title).toHaveText('Now playing: Wham Bam');
    await expect(status.getByRole('link')).toHaveCount(0);
    await toggle.click();
    await expect(title).toHaveText('Music off');
    await page.reload();
    await expect(title).toHaveText('Music off');
    expect(await page.evaluate(() => localStorage.getItem('stalemate.music'))).toBe('off');
});

test('Turdomania keeps the top-right tile and music control tappable at 320px', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Exercises real phone taps.');
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/play/turdomania.html?level=normal&seed=1&reducedMotion=1');
    await page.evaluate(() => document.fonts.ready);

    const music = page.locator('#suite-music-toggle');
    await expect(music).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('button', { name: 'Site music on or off' })).toBeHidden();

    const tile = page.locator('.tile[data-col="7"][data-row="11"]');
    await expect(tile).toBeVisible();
    const box = await tile.boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => page.evaluate(() => window.__turdomania.state.moves)).toBe(1);
    await expect(music).toHaveAttribute('aria-pressed', 'false');
    await music.tap();
    await expect(music).toHaveAttribute('aria-pressed', 'true');
    await music.tap();
    await expect(music).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.suite-music-title')).toHaveText('Music off');
});

test('Turdomania first-play hint clears landscape controls and persists after a real pop', async ({ page, isMobile }) => {
    await page.goto('/play/turdomania.html?seed=42&reducedMotion=1');
    await expect(page.locator('#startHint')).toBeVisible();
    await page.setViewportSize({ width: 568, height: 320 });
    await page.evaluate(() => document.fonts.ready);
    await expect.poll(() => page.evaluate(() => {
        const hint = document.getElementById('startHint').getBoundingClientRect();
        return [...document.querySelectorAll('#board, header.hud .stat, .dock button, .dock summary')].filter(el => {
            if (!el.getClientRects().length) return false;
            const b = el.getBoundingClientRect();
            return hint.left < b.right && hint.right > b.left && hint.top < b.bottom && hint.bottom > b.top;
        }).map(el => el.id || el.textContent);
    })).toEqual([]);
    await page.setViewportSize({ width: 320, height: 568 });
    const move = await page.evaluate(() => {
        const { state, Core } = window.__turdomania;
        for (let c = 0; c < state.board.length; c++) for (let r = 0; r < state.board[c].length; r++) {
            if (Core.findGroup(state.board, c, r).length >= 2) return [c, r];
        }
    });
    const tile = page.locator(`.tile[data-col="${move[0]}"][data-row="${move[1]}"]`);
    if (isMobile) {
        const box = await tile.boundingBox();
        await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    } else await tile.click();
    await expect.poll(() => page.evaluate(() => window.__turdomania.state.moves)).toBe(1);
    await expect(page.locator('#startHint')).toBeHidden();
    await page.locator('#undoBtn').click();
    await page.reload();
    await expect(page.locator('#startHint')).toBeHidden();
});

test('desktop Turdanoid keeps Sound and Pause within reach across cabinet layouts', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Exercise desktop cabinet sizes with pointer and keyboard.');
    await page.addInitScript(() => localStorage.setItem('turdanoid_v3_coach_v1', '1'));
    for (const viewport of [{ width: 981, height: 900 }, { width: 980, height: 900 }, { width: 1000, height: 900 }, { width: 1280, height: 850 }]) {
        await test.step(`${viewport.width}×${viewport.height}`, async () => {
            await page.setViewportSize(viewport);
            await page.goto('/play/TurdAnoid.html');
            await page.locator('#btnStart').click();
            await expect(page.locator('#titleScreen')).toHaveAttribute('aria-hidden', 'true');
            const controls = page.locator('#playShell .topbtns-icons');
            const sound = page.locator('#btnSound');
            const pause = page.getByRole('button', { name: 'Pause game' });
            await expect(controls).toBeInViewport({ ratio: 1 });

            const lives = await page.locator('#playShell .hud .col.right').boundingBox();
            const toolbar = await controls.boundingBox();
            expect(toolbar.x, 'Sound and Pause clear the Lives display').toBeGreaterThanOrEqual(lives.x + lives.width);

            await expect(sound).toHaveAttribute('aria-pressed', 'false');
            await sound.click();
            await expect(sound).toHaveAttribute('aria-pressed', 'true');
            await sound.focus();
            await expect(sound).toBeFocused();
            await page.keyboard.press('Space');
            await expect(sound).toHaveAttribute('aria-pressed', 'false');
            await expect(sound).toBeFocused();
            await pause.click();
            await expect(page.getByRole('button', { name: /^resume$/i })).toBeVisible();
            await page.getByRole('button', { name: /^resume$/i }).click();
            await expect(pause).toBeVisible();
        });
    }
});
