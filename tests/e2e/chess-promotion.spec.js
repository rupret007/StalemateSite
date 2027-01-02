const { test, expect } = require('./fixtures');

// A normal version-one computer save with eight legal half-moves: White's pawn
// on b7 can capture-promote on a8, and Black's g2 pawn is a quiet waiting move.
const PRE_PROMOTION_SAVE = {
    version: 1,
    id: 'promotion-computer-1',
    mode: 'computer',
    side: 'w',
    level: 'friendly',
    start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    moves: ['a2a4', 'h7h5', 'a4a5', 'h5h4', 'a5a6', 'h4h3', 'a6b7', 'h3g2'],
    flipped: false,
    hints: 0,
    undos: 0,
    result: null,
    updated: 1766550000000
};

test('pawn promotion completes before the computer makes one reply', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let releaseEngine;
    const engineReady = new Promise(resolve => { releaseEngine = resolve; });
    await page.context().route('**/stockfish-19-lite-single.wasm', async route => {
        await engineReady;
        await route.continue().catch(() => {});
    });
    try {
        await page.setViewportSize({ width: 375, height: 812 });
        await page.addInitScript(save => localStorage.setItem('arcade_chess_save_v1', JSON.stringify(save)), PRE_PROMOTION_SAVE);
        await page.goto('/play/chess.html');
        await page.locator('#continue').click();
        await expect(page.locator('#moves button')).toHaveCount(8);

        await page.locator('[data-square=b7]').click();
        await page.locator('[data-square=a8]').click();
        await expect(page.locator('#promotion')).toBeVisible();
        await expect(page.locator('#promotion-title')).toHaveText('White pawn promotion');

        await page.locator('[data-promote=q]').click();
        await expect(page.locator('#promotion')).not.toBeVisible();

        // The promotion is committed, and its queen is on the board, before the
        // computer has had a chance to move.
        await expect(page.locator('#moves button')).toHaveCount(9);
        const promotion = page.locator('#moves button').nth(8);
        await expect(promotion).toHaveText('bxa8=Q');
        await expect(promotion).toHaveAttribute('aria-label', 'Review move 5, White: bxa8=Q');
        await expect(page.locator('[data-square=a8]')).toHaveAttribute('aria-label', 'a8, White queen, last move');
        const whiteQueens = () => page.locator('cg-board piece.white.queen').evaluateAll(
            pieces => pieces.map(piece => piece.cgKey)
        );
        await expect.poll(whiteQueens).toEqual(expect.arrayContaining(['a8']));
        expect(await whiteQueens()).toHaveLength(2);
        await expect(page.locator('#turn')).toHaveText('Black to move');
        await expect(page.locator('#status')).toHaveText('Computer thinking…');

        // One opponent turn: the computer replies once, then play returns to White.
        releaseEngine();
        await expect(page.locator('#moves button')).toHaveCount(10, { timeout: 20000 });
        await expect(page.locator('#moves button').nth(9)).toHaveAttribute('aria-label', /^Review move 5, Black: /);
        await expect(page.locator('[data-square=a8]')).toHaveAttribute('aria-label', /^a8, White queen/);
        await expect.poll(whiteQueens).toEqual(expect.arrayContaining(['a8']));
        expect(await whiteQueens()).toHaveLength(2);
        await expect(page.locator('#turn')).toHaveText(/^White to move/);
        await page.waitForTimeout(500);
        await expect(page.locator('#moves button')).toHaveCount(10);
        expect(errors).toEqual([]);
    } finally {
        releaseEngine();
        await page.context().unroute('**/stockfish-19-lite-single.wasm');
    }
});
