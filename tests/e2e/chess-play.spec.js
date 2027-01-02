const { test, expect } = require('@playwright/test');

async function start(page, mode = 'computer') {
    await page.goto('/play/chess.html');
    await page.getByRole('radio', { name: mode === 'local' ? /2 players/ : /1 player/ }).check();
    await page.locator('#new-game button[type=submit]').click();
}
async function move(page, from, to) {
    const activate = locator => test.info().project.use.hasTouch ? locator.tap() : locator.click();
    await activate(page.locator(`[data-square=${from}]`));
    await activate(page.locator(`[data-square=${to}]`));
}
async function tap(page, square) {
    const locator = page.locator(`[data-square=${square}]`);
    if (test.info().project.use.hasTouch) { await locator.tap(); } else { await locator.click(); }
}

test('the replacement board drags under Stalemate CSP, serves licensed art and resumes the same game', async ({ page }) => {
    const errors = [], failed = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => { if (response.status() >= 400) failed.push(response.url()); });
    await start(page, 'local');
    await expect(page.locator('#board')).toHaveAttribute('data-renderer', 'chessground');
    const from = await page.locator('[data-square=e2]').boundingBox(), to = await page.locator('[data-square=e4]').boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2); await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await page.mouse.up(); await expect(page.locator('#moves button')).toHaveCount(1);
    await expect.poll(() => page.locator('cg-board piece.pawn.white').evaluateAll(pieces => pieces.some(p => p.cgKey === 'e4'))).toBe(true);
    const piece = page.locator('cg-board piece.pawn.white').first();
    await expect(piece).toHaveCSS('background-image', /royal-flush-pieces\.webp/);
    const license = await page.request.get('/play/assets/chess/Spatial-LICENSE.txt');
    expect(license.status()).toBe(200); expect(await license.text()).toContain('Maurizio Monge');
    const source = await page.request.get('/play/assets/chess/chessground-10.5.0-source.tar.gz'); expect(source.status()).toBe(200);
    await page.route('**/assets/chess/royal-flush-pieces.webp', route => route.abort());
    await page.reload(); await page.locator('#continue').click();
    await expect(piece).toHaveCSS('background-image', /spatial-wp\.svg/);
    await expect(page.locator('#moves button')).toHaveCount(1); await move(page, 'e7', 'e5');
    await expect(page.locator('#moves button')).toHaveCount(2);
    expect(errors).toEqual([]); expect(failed).toEqual([]);
});

for (const asset of ['pieces/spatial-wk.svg', 'chessground.js']) {
    test(`missing ${asset} keeps saved play safe and recovers deliberately`, async ({ page }) => {
        await start(page, 'local'); await move(page, 'e2', 'e4'); await expect(page.locator('#moves button')).toHaveCount(1);
        const saved = await page.evaluate(() => localStorage.getItem('arcade_chess_save_v1'));
        await page.route(`**/assets/chess/${asset}`, route => route.abort()); await page.reload();
        await expect(page.locator('#suite-load-state')).toBeVisible();
        await expect(page.locator('#new-game button[type=submit]')).toBeDisabled();
        expect(await page.evaluate(() => localStorage.getItem('arcade_chess_save_v1'))).toBe(saved);
        await page.unroute(`**/assets/chess/${asset}`); await page.getByRole('button', { name: 'Try again', exact: true }).click();
        await page.locator('#continue').click(); await expect(page.locator('#moves button')).toHaveCount(1);
        await move(page, 'e7', 'e5'); await expect(page.locator('#moves button')).toHaveCount(2);
    });
}

test('chess runs the self-hosted computer under Stalemate CSP and keeps its own save', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/');
    await page.evaluate(() => localStorage.setItem('turdtrisHighScore', '321'));
    await start(page);
    await move(page, 'e2', 'e4');
    await expect(page.locator('#moves button')).toHaveCount(2);
    await page.locator('#hint').click();
    await expect(page.locator('#status')).toHaveText(/^Try /);
    await page.locator('#undo').click();
    await expect(page.locator('#moves button')).toHaveCount(0);
    await move(page, 'd2', 'd4');
    await expect(page.locator('#moves button')).toHaveCount(2);
    await page.locator('#mute').click();
    await page.reload();
    await page.locator('#continue').click();
    await expect(page.locator('#moves button')).toHaveCount(2);
    expect(await page.evaluate(() => Suite.isMuted())).toBe(true);
    expect(await page.evaluate(() => localStorage.getItem('turdtrisHighScore'))).toBe('321');
    await page.locator('.chess-hub').click();
    const chess = page.locator('.game-card[href="chess.html"]');
    await expect(chess.locator('.play')).toContainText('Continue');
    await expect(chess).toHaveAccessibleName('Royal Flush Chess');
    await expect(chess).toHaveAccessibleDescription(/Play the computer or 2 players on one device\./);
    await expect(chess).toHaveAccessibleDescription(/Continue — in progress/);
    await expect(page.locator('.game-card')).toHaveCount(9);
    expect(errors).toEqual([]);
});

test('chess local checkmate, result review and PGN export work without a server opponent', async ({ page }) => {
    await start(page, 'local');
    for (const [from, to] of [['f2', 'f3'], ['e7', 'e5'], ['g2', 'g4'], ['d8', 'h4']]) await move(page, from, to);
    await expect(page.locator('#turn')).toHaveText('Black wins!');
    await expect(page.locator('#status')).toHaveText('Checkmate');
    await page.reload();
    await expect(page.locator('#continue')).toHaveText('Review last game');
    await page.locator('#continue').click();
    await page.locator('#game-options > summary').click();
    const download = page.waitForEvent('download');
    await page.locator('#export').click();
    expect((await download).suggestedFilename()).toBe('royal-flush-chess.pgn');
    const stats = await page.evaluate(() => JSON.parse(localStorage.getItem('arcade_chess_results_v1')));
    expect(stats.local).toBe(1);
    await page.locator('.chess-hub').click();
    const chess = page.locator('.game-card[href="chess.html"]');
    await expect(chess.locator('.play')).not.toContainText('Continue');
    await expect(chess.locator('.suite-hub-stat')).toContainText('1 completed');
    await expect(chess).toHaveAccessibleDescription(/Play again — last played/);
    await expect(chess).toHaveAccessibleDescription(/1 completed/);
    await expect(chess).not.toHaveAccessibleDescription(/Continue/);
});

for (const mime of ['', 'application/octet-stream']) {
    test(`the real computer streams its unchanged binary with ${mime || 'empty'} server MIME metadata`, async ({ page }) => {
        let downloads = 0;
        await page.context().route('**/stockfish-19-lite-single.wasm', async route => {
            downloads++;
            const response = await route.fetch();
            await route.fulfill({ response, headers: { ...response.headers(), 'content-type': mime } });
        });
        await start(page);
        await move(page, 'e2', 'e4'); await expect(page.locator('#moves button')).toHaveCount(2);
        await move(page, 'g1', 'f3'); await expect(page.locator('#moves button')).toHaveCount(4);
        await expect(page.locator('#engine-recovery')).toBeHidden();
        expect(downloads).toBe(1);
    });
}

test('phone visitors can select two players immediately without downloading the computer', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const engine = [];
    page.on('request', request => { if (/stockfish.*\.(js|wasm)/.test(request.url())) engine.push(request.url()); });
    await page.goto('/play/chess.html');
    await expect(page.getByRole('radio', { name: /1 player/ })).toBeVisible();
    await page.getByRole('radio', { name: /2 players/ }).check();
    await expect(page.locator('#computer-options')).toBeHidden();
    const play = page.getByRole('button', { name: 'Play 2-player chess →' });
    const box = await play.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0); expect(box.y + box.height).toBeLessThanOrEqual(568);
    await play.click(); await move(page, 'e2', 'e4'); await move(page, 'e7', 'e5');
    await expect(page.locator('#moves button')).toHaveCount(2);
    await page.reload(); await page.locator('#continue').click();
    await expect(page.locator('#game-label')).toContainText('PASS & PLAY');
    await expect(page.locator('#moves button')).toHaveCount(2);
    expect(engine).toEqual([]);
});

test('the optional visual guide starts at the heading and closes without changing the board', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await start(page, 'local'); await move(page, 'e2', 'e4');
    await page.locator('#game-options > summary').click(); await page.locator('#help').click();
    expect(await page.locator('#guide').evaluate(el => el.scrollTop)).toBe(0);
    await page.locator('#piece-guide summary').click();
    await expect(page.locator('#piece-reference dt')).toHaveCount(6);
    await page.getByRole('button', { name: 'Close how to play' }).click();
    await expect(page.locator('#guide')).not.toBeVisible();
    await expect(page.locator('#moves button')).toHaveCount(1);
    await move(page, 'e7', 'e5'); await expect(page.locator('#moves button')).toHaveCount(2);
});

for (const viewport of [{ width: 320, height: 568 }, { width: 844, height: 390 }, { width: 480, height: 430 }, { width: 440, height: 280 }, { width: 480, height: 320 }, { width: 568, height: 320 }, { width: 667, height: 375 }]) {
    test(`chess board stays square and its controls remain reachable at ${viewport.width}×${viewport.height}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await start(page, 'local');
        const board = await page.locator('#board').boundingBox();
        expect(Math.abs(board.height - board.width)).toBeLessThan(1);
        if (viewport.width > viewport.height) {
            expect(board.y).toBeGreaterThanOrEqual(0);
            expect(board.y + board.height).toBeLessThanOrEqual(viewport.height);
            const table = await page.locator('.chess-table').boundingBox();
            expect(table.y).toBeGreaterThanOrEqual(0);
            expect(table.y + table.height).toBeLessThanOrEqual(viewport.height);
            if (viewport.width >= 640) {
                const header = await page.locator('.chess-header').boundingBox();
                expect(header.x).toBeGreaterThanOrEqual(table.x + table.width);
                expect(board.width).toBeGreaterThan(viewport.height - 90);
            }
        }
        const square = await page.locator('[data-square=e2]').boundingBox();
        expect(Math.abs(square.height - square.width)).toBeLessThan(1);
        await page.locator('[data-square=e2]').focus();
        await page.keyboard.press('Enter');
        await page.keyboard.press('ArrowUp');
        await page.keyboard.press('ArrowUp');
        await page.keyboard.press('Enter');
        await expect(page.locator('#moves button')).toHaveCount(1);
        await page.locator('#game-options > summary').click();
        await page.locator('#suite-arcade-a11y-toggle').click();
        await expect(page.locator('#suite-arcade-a11y-toggle')).toHaveText('Contrast on');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
}

test('computer play keeps both player strips and board visible through rotation and flipping', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await start(page); await move(page, 'e2', 'e4'); await expect(page.locator('#moves button')).toHaveCount(2);
    for (const viewport of [{ width: 440, height: 280 }, { width: 480, height: 320 }, { width: 568, height: 320 }, { width: 667, height: 375 }, { width: 844, height: 390 }]) {
        await page.setViewportSize(viewport);
        for (const flip of [false, true]) {
            if (flip) await page.locator('#flip').click();
            const table = await page.locator('.chess-table').boundingBox();
            expect(table.y).toBeGreaterThanOrEqual(0); expect(table.y + table.height).toBeLessThanOrEqual(viewport.height);
        }
    }
});

test('chess exposes intentional retry when its computer request fails', async ({ page }) => {
    let blocked = 0;
    await page.context().route('**/stockfish-19-lite-single.wasm', route => { blocked++; return route.abort(); });
    await start(page);
    await move(page, 'e2', 'e4');
    await expect(page.locator('#engine-recovery')).toBeVisible({ timeout: 20000 });
    expect(blocked).toBeGreaterThan(0);
    await expect(page.locator('#moves button')).toHaveCount(1);
    await page.context().unroute('**/stockfish-19-lite-single.wasm');
    await page.locator('#retry').click();
    await expect(page.locator('#moves button')).toHaveCount(2);
    await expect(page.locator('#engine-recovery')).toBeHidden();
});

test('a delayed engine reply cannot survive undo or restart', async ({ page }) => {
    let release;
    const ready = new Promise(resolve => { release = resolve; });
    let blocked = 0;
    await page.context().route('**/stockfish-19-lite-single.wasm', async route => {
        blocked++;
        await ready;
        await route.continue().catch(() => {});
    });
    try {
        await start(page);
        await move(page, 'e2', 'e4');
        await expect.poll(() => blocked).toBeGreaterThan(0);
        await page.locator('#undo').click();
        await expect(page.locator('#moves button')).toHaveCount(0);
        release();
        await page.waitForTimeout(800);
        await expect(page.locator('#moves button')).toHaveCount(0);
        await page.context().unroute('**/stockfish-19-lite-single.wasm');
        await move(page, 'd2', 'd4');
        await expect(page.locator('#moves button')).toHaveCount(2);
    } finally { release(); }
});

test('local play works offline and computer failure preserves the position for retry', async ({ page }) => {
    await start(page, 'local');
    await page.context().setOffline(true);
    await move(page, 'e2', 'e4');
    await expect(page.locator('#moves button')).toHaveCount(1);
    await page.context().setOffline(false);
    await page.locator('#game-options > summary').click();
    await page.locator('#new').click();
    await page.locator('input[name=mode][value=computer]').check();
    await page.locator('#new-game button[type=submit]').click();
    await page.locator('#confirm-yes').click();
    await page.context().setOffline(true);
    await move(page, 'd2', 'd4');
    await expect(page.locator('#engine-recovery')).toBeVisible({ timeout: 20000 });
    await expect(page.locator('#moves button')).toHaveCount(1);
    await page.context().setOffline(false);
    await page.locator('#retry').click();
    await expect(page.locator('#moves button')).toHaveCount(2);
});

for (const [width, height] of [[320, 568], [640, 375], [812, 375]]) {
    test(`chess setup keeps Start in view on a ${width} by ${height} phone`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.goto('/play/chess.html');
        await expect(page.getByRole('region', { name: 'Your next move?', exact: true })).toBeVisible();
        const startGame = page.locator('#new-game button[type=submit]');
        await expect(startGame).toBeEnabled();
        await expect(startGame).toBeInViewport({ ratio: 1 });
        const help = page.getByRole('button', { name: 'How to play', exact: true });
        await expect(help).toBeInViewport({ ratio: 1 });
        const [startBox, helpBox] = await Promise.all([startGame.boundingBox(), help.boundingBox()]);
        expect(startBox.x + startBox.width).toBeLessThanOrEqual(helpBox.x);
        await expect(page.getByRole('combobox', { name: 'Opponent' })).toBeInViewport({ ratio: 1 });
        await expect(page.getByRole('combobox', { name: 'Your pieces' })).toBeInViewport({ ratio: 1 });

        await page.getByRole('radio', { name: /2 players/ }).check();
        await expect(page.getByText(/White goes first. Pass the device/)).toBeVisible();
        await expect(startGame).toBeInViewport({ ratio: 1 });
        await startGame.click();
        await expect(page.locator('#board')).toBeVisible();
        await move(page, 'e2', 'e4');
        await expect(page.locator('#moves button')).toHaveCount(1);
        await page.reload();
        const resume = page.getByRole('button', { name: 'Continue game', exact: true });
        await expect(resume).toBeInViewport({ ratio: 1 });
        await resume.click();
        await expect(page.locator('#moves button')).toHaveCount(1);
    });
}

test('Chess skip link targets the visible setup or board', async ({ page }) => {
    await page.goto('/play/chess.html');
    const setupSkip = page.getByRole('link', { name: 'Skip to match setup', exact: true });
    const boardSkip = page.getByRole('link', { name: 'Skip to chessboard', exact: true });
    await expect(setupSkip).toHaveAttribute('href', '#new-game');
    await expect(boardSkip).toHaveCount(0);
    await setupSkip.focus();
    await expect(setupSkip).toBeInViewport({ ratio: 1 });
    await setupSkip.press('Enter');
    await expect(page.locator('#new-game')).toBeFocused();

    await page.getByRole('radio', { name: /2 players/ }).check();
    await page.locator('#new-game button[type=submit]').click();
    await expect(setupSkip).toHaveCount(0);
    await expect(boardSkip).toHaveAttribute('href', '#board');
    await boardSkip.focus();
    await expect(boardSkip).toBeInViewport({ ratio: 1 });
    await boardSkip.press('Enter');
    await expect(page.locator('#board')).toBeFocused();
});

test('the Arcade skips chess modules until there is a saved game to check', async ({ page }) => {
    const chessRequests = [];
    page.on('request', request => {
        const path = new URL(request.url()).pathname;
        if (path.endsWith('/games/chess-core.js') || path.endsWith('/assets/chess/chess.js')) {
            chessRequests.push(path);
        }
    });
    await page.goto('/play/', { waitUntil: 'networkidle' });
    await expect(page.locator('.game-card[href="chess.html"]')).toBeVisible();
    expect(chessRequests).toEqual([]);
});

test('shows captured Chess pieces in play, review and a recovered game', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await start(page, 'local');
    for (const [from, to] of [['e2', 'e4'], ['d7', 'd5'], ['e4', 'd5'], ['c7', 'c6'], ['d5', 'c6']]) {
        await move(page, from, to);
    }
    const shelf = page.locator('#bottom-captured');
    await expect(shelf.locator('.capture-tray svg')).toHaveCount(1);
    await expect(shelf.locator('.capture-tray b')).toHaveText('×2');
    await expect(shelf.locator('.capture-detail')).toHaveText('Captured: 2 pawns');
    const previous = page.locator('#previous');
    if (!await previous.isVisible()) await page.locator('#moves-panel > summary').click();
    await previous.click();
    await expect(shelf.locator('.capture-detail')).toHaveText('Captured: 1 pawn');
    await expect(shelf.locator('.capture-tray b')).toHaveCount(0);
    await page.locator('#live').click();
    await expect(shelf.locator('.capture-tray b')).toHaveText('×2');
    await page.reload();
    await page.locator('#continue').click();
    await expect(shelf.locator('.capture-detail')).toHaveText('Captured: 2 pawns');
});

test('mobile Chess keeps shaded artwork without filtering every resting piece', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await start(page, 'local');
    const pieces = page.locator('#board piece:not(.ghost)');
    await expect(pieces).toHaveCount(32);
    await expect.poll(() => pieces.evaluateAll(nodes => nodes.every(node => {
        const style = getComputedStyle(node);
        return style.filter === 'none' && style.backgroundImage.includes('royal-flush-pieces.webp')
            && style.backgroundImage.includes('blob:');
    }))).toBe(true);
    // Each of the twelve cells must carry a visible shadow, even on WebKit.
    const shaded = await page.evaluate(async () => {
        const image = new Image();
        image.src = document.body.style.getPropertyValue('--chess-rest-shadow').split('"')[1];
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0);
        return Array.from({ length: 12 }, (_, i) => {
            const pixels = ctx.getImageData(i % 6 * 80, i < 6 ? 0 : 80, 80, 80).data;
            return pixels.some((value, index) => index % 4 === 3 && value > 128
                && (i < 6 ? pixels[index - 3] < 64 : pixels[index - 3] > 192));
        });
    });
    expect(shaded).toEqual(Array(12).fill(true));
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(pieces.first()).toHaveCSS('filter', /drop-shadow/);
});

test('Chess retains both original outlines when shadow caching is unavailable', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
        const encode = HTMLCanvasElement.prototype.toBlob;
        HTMLCanvasElement.prototype.toBlob = function (...args) {
            if (this.width === 480 && this.height === 160) throw new Error('Canvas export unavailable');
            return encode.apply(this, args);
        };
    });
    await start(page, 'local');
    for (const color of ['black', 'white']) {
        const piece = page.locator('#board piece.' + color).first();
        await expect(piece).toHaveCSS('background-image', /royal-flush-pieces\.webp/);
        await expect(piece).toHaveCSS('filter', /drop-shadow.*drop-shadow/);
    }
    await expect(page.locator('body')).not.toHaveAttribute('data-chess-shadows', '');
});

test('capturing an undefended checking piece ends check on a phone board', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await start(page, 'local');
    // 1. b4 a5 2. a3 axb4 3. axb4 Ra2 4. c3 h6 5. d3 h5 6. e4 Re2+ leaves a
    // lone black rook on e2 checking Ke1, with nothing defending it.
    for (const [from, to] of [['b2', 'b4'], ['a7', 'a5'], ['a2', 'a3'], ['a5', 'b4'], ['a3', 'b4'], ['a8', 'a2'],
        ['c2', 'c3'], ['h7', 'h6'], ['d2', 'd3'], ['h6', 'h5'], ['e2', 'e4'], ['a2', 'e2']]) {
        await move(page, from, to);
    }
    await expect(page.locator('#turn')).toHaveText('White to move · CHECK');
    await move(page, 'e1', 'e2');
    await expect(page.locator('#moves button').last()).toHaveText('Kxe2');
    await expect(page.locator('#turn')).toHaveText('Black to move');
    await expect(page.locator('#status')).not.toHaveText(/check/i);
    await expect(page.locator('#board .checked')).toHaveCount(0);
    await expect(page.locator('[data-square=e2]')).toHaveAttribute('aria-label', /^e2, White king/);
});

test('double check allows only the legal king escape at 390x844', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const save = {
        version: 1, id: 'double-check-proof-1230', mode: 'local', side: 'w', level: 'casual',
        start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        moves: ['d2d4', 'e7e5', 'e2e3', 'g8f6', 'f1e2', 'f6e4', 'a2a3', 'e4d2', 'a3a4', 'f8b4', 'h2h3', 'd2f3'],
        flipped: false, hints: 0, undos: 0, result: null, updated: 1767100000000
    };
    const saved = JSON.stringify(save);
    await page.addInitScript(value => localStorage.setItem('arcade_chess_save_v1', value), saved);
    await page.goto('/play/chess.html');
    await page.locator('#continue').click();
    const moves = page.locator('#moves button');
    await expect(moves).toHaveCount(12);
    const before = await page.evaluate(() => localStorage.getItem('arcade_chess_save_v1'));
    await expect(page.locator('[data-square=e1]')).toHaveAttribute('aria-label', /in check/);
    await expect(page.locator('#turn')).toContainText('CHECK');
    const activate = locator => test.info().project.use.hasTouch ? locator.tap({ force: true }) : locator.click();
    // White is double-checked by the bishop on b4 and the knight on f3. c2-c3
    // would block the bishop but leaves the knight check, so it is illegal.
    await activate(page.locator('[data-square=c2]'));
    await expect(page.locator('[data-square=c2]')).toHaveClass(/selected/);
    await expect(page.locator('[data-square=c3]')).not.toHaveClass(/legal/);
    await activate(page.locator('[data-square=c3]'));
    await expect(moves).toHaveCount(12);
    await expect(page.locator('[data-square=c2]')).toHaveAttribute('aria-label', /White pawn/);
    await expect(page.locator('[data-square=c3]')).toHaveAttribute('aria-label', /empty/);
    expect(await page.evaluate(() => localStorage.getItem('arcade_chess_save_v1'))).toBe(before);
    // Only the king may move; e1-f1 is the single legal escape.
    await activate(page.locator('[data-square=e1]'));
    await expect(page.locator('[data-square].legal')).toHaveCount(1);
    await expect(page.locator('[data-square=f1]')).toHaveClass(/legal/);
    await expect(page.locator('[data-square=f1]')).toHaveAttribute('aria-label', /legal move/);
    await activate(page.locator('[data-square=f1]'));
    await expect(moves).toHaveCount(13);
    await expect(moves.last()).toHaveText('Kf1');
    await expect(page.locator('[data-square=f1]')).toHaveAttribute('aria-label', /White king/);
    await expect(page.locator('[data-square=e1]')).toHaveAttribute('aria-label', /empty/);
    await expect.poll(() => page.locator('cg-board piece.king.white').evaluateAll(pieces =>
        pieces.some(piece => piece.cgKey === 'f1'))).toBe(true);
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem('arcade_chess_save_v1')));
    expect(after.moves).toHaveLength(13);
    expect(after.moves[12]).toBe('e1f1');
});

test('rooks cannot cross occupied squares horizontally or vertically at 390x844', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // 1. a4 b5 2. a5 b4 3. Ra4 a6: the a4 rook is blocked horizontally by
    // Black's b4 pawn and vertically by White's a5 pawn, while the blockers
    // themselves stay capturable.
    await page.addInitScript(() => {
        try {
            localStorage.setItem('arcade_chess_save_v1', JSON.stringify({
                version: 1, id: 'rook-obstruction-proof', mode: 'local', side: 'w', level: 'casual',
                start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
                moves: ['a2a4', 'b7b5', 'a4a5', 'b5b4', 'a1a4', 'a7a6'],
                flipped: false, hints: 0, undos: 0, result: null, updated: 1
            }));
        } catch {}
    });
    await page.goto('/play/chess.html');
    await page.locator('#continue').click();
    await expect(page.locator('#board')).toHaveAttribute('data-renderer', 'chessground');
    const saved = await page.evaluate(() => localStorage.getItem('arcade_chess_save_v1'));
    const moves = () => page.locator('#moves button').count();
    const rooks = () => page.locator('cg-board piece.white.rook').evaluateAll(pieces => pieces.map(piece => piece.cgKey).sort());
    await expect(page.locator('#moves button')).toHaveCount(6);
    expect(await rooks()).toEqual(['a4', 'h1']);
    const press = locator => test.info().project.use.hasTouch ? locator.tap() : locator.click();
    const clear = () => page.locator('#board').dispatchEvent('keydown', { key: 'Escape' });
    const drag = async (from, to) => {
        const a = await page.locator(`[data-square=${from}]`).boundingBox();
        const b = await page.locator(`[data-square=${to}]`).boundingBox();
        await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down();
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        await page.mouse.up();
    };
    // Selecting the rook marks the adjacent blockers and open squares, not squares beyond either blocker.
    const rook = page.locator('[data-square=a4]');
    await press(rook);
    // Chessground delivers pointer selection asynchronously.
    await expect(rook).toHaveAttribute('aria-pressed', 'true');
    const labels = await page.locator('#board').evaluate(board => Object.fromEntries(
        ['b4', 'c4', 'd4', 'a3', 'a6', 'a8'].map(sq => [sq, board.querySelector(`[data-square="${sq}"]`).getAttribute('aria-label')])));
    expect(labels).toEqual({
        b4: 'b4, Black pawn, legal capture', c4: 'c4, empty', d4: 'd4, empty',
        a3: 'a3, empty, legal move', a6: 'a6, Black pawn, last move', a8: 'a8, Black rook'
    });
    await clear();
    // Horizontal (past b4) and vertical (past a5) drags through occupied squares are refused.
    await drag('a4', 'c4');
    await drag('a4', 'a6');
    // Taps on those same squares through the accessible square buttons are refused too.
    await clear();
    await move(page, 'a4', 'c4');
    await move(page, 'a4', 'a6');
    await clear();
    expect(await moves()).toBe(6);
    expect(await rooks()).toEqual(['a4', 'h1']);
    expect(await page.evaluate(() => localStorage.getItem('arcade_chess_save_v1'))).toBe(saved);
    // Capturing the adjacent blocker remains legal, proving ordinary rook moves still work.
    await move(page, 'a4', 'b4');
    await expect(page.locator('#moves button')).toHaveCount(7);
    await expect(page.locator('#moves button').last()).toHaveText('Rxb4');
    expect(await rooks()).toEqual(['b4', 'h1']);
});

test('an intervening friendly piece blocks kingside castling while a clear path allows it at 390x844', async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width: 390, height: 844 });
    await start(page, 'local');
    for (const [from, to] of [['e2', 'e4'], ['e7', 'e5'], ['g1', 'f3'], ['b8', 'c6']]) await move(page, from, to);
    const square = name => page.locator(`[data-square=${name}]`);
    const activate = locator => test.info().project.use.hasTouch ? locator.tap() : locator.click();
    // f1 is occupied by White's own bishop, so the king cannot pass through it.
    await expect(square('f1')).toHaveAttribute('aria-label', /white bishop/i);
    await activate(square('e1'));
    await expect(square('g1')).not.toHaveClass(/\blegal\b/);
    await activate(square('g1'));
    await expect(page.locator('#moves button')).toHaveCount(4);
    await expect(square('e1')).toHaveAttribute('aria-label', /white king/i);
    await expect(square('f1')).toHaveAttribute('aria-label', /white bishop/i);
    // Clear f1 by developing the bishop; after Black's reply, kingside castling is legal.
    await move(page, 'f1', 'c4');
    await move(page, 'd7', 'd6');
    await expect(square('f1')).toHaveAttribute('aria-label', /empty/i);
    await activate(square('e1'));
    await expect(square('g1')).toHaveClass(/\blegal\b/);
    await activate(square('g1'));
    await expect(page.locator('#moves button')).toHaveCount(7);
    await expect(page.locator('#moves button').last()).toHaveText('O-O');
    await expect(square('g1')).toHaveAttribute('aria-label', /white king/i);
    await expect(square('f1')).toHaveAttribute('aria-label', /white rook/i);
    await expect(square('e1')).toHaveAttribute('aria-label', /empty/i);
    await expect(square('h1')).toHaveAttribute('aria-label', /empty/i);
});

// A king in check cannot castle. White still holds kingside castling rights
// here, but the black queen on e6 attacks e1, so the castle square must never
// be offered and neither the king nor the rook may move.
const CHECKED_CASTLE_SAVE = {
    version: 1, id: 'checked-castle-position', mode: 'local', side: 'w', level: 'casual',
    start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    // 1.e4 d5 2.exd5 Qxd5 3.Nf3 Nf6 4.Bd3 Qe6+
    moves: ['e2e4', 'd7d5', 'e4d5', 'd8d5', 'g1f3', 'g8f6', 'f1d3', 'd5e6'],
    flipped: false, hints: 0, undos: 0, result: null, updated: 1735689600000
};

test('a king in check cannot castle on the phone board', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(([key, save]) => { localStorage.setItem(key, save); },
        ['arcade_chess_save_v1', JSON.stringify(CHECKED_CASTLE_SAVE)]);
    await page.goto('/play/chess.html');
    await page.locator('#continue').click();
    await expect(page.locator('#turn')).toHaveText(/CHECK/);
    const kingSquare = () => page.locator('cg-board piece.king.white').evaluateAll(pieces => pieces.map(piece => piece.cgKey));
    const rookSquares = () => page.locator('cg-board piece.rook.white').evaluateAll(pieces => pieces.map(piece => piece.cgKey).sort());
    await expect.poll(kingSquare).toEqual(['e1']);
    await expect.poll(rookSquares).toEqual(['a1', 'h1']);
    const plies = await page.locator('#moves button').count();
    // The castle square is not a legal destination while the king is in check.
    await tap(page, 'e1');
    await expect(page.locator('[data-square=g1]')).not.toHaveAttribute('aria-label', /legal/);
    // The king can still step away, so the board is not refusing every move.
    await expect(page.locator('[data-square=f1]')).toHaveAttribute('aria-label', /legal move/);
    // Tapping the castle square must not move the king or the rook.
    await tap(page, 'g1');
    await expect(page.locator('#status')).toHaveText(/king is in check/);
    // Dragging the king onto the castle square must be refused as well.
    const from = await page.locator('[data-square=e1]').boundingBox();
    const to = await page.locator('[data-square=g1]').boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
    await page.mouse.up();
    await expect.poll(kingSquare).toEqual(['e1']);
    await expect.poll(rookSquares).toEqual(['a1', 'h1']);
    expect(await page.locator('#moves button').count()).toBe(plies);
    expect(errors).toEqual([]);
});
