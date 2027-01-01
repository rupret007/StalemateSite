const { test, expect } = require('@playwright/test');

// Queenside castling only needs the king's own squares to be safe. The black
// knight on d2 attacks b1 and nothing else, so an attack on b1 must not stop
// the move: the king lands on c1 and the rook on d1.
const CASTLING_PROOF_MOVES = ['b1c3', 'b8c6', 'd2d3', 'c6e5', 'e2e4', 'e5c4', 'c1e3', 'c4d2', 'd1e2', 'h7h6'];
const START_POSITION = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const CASTLING_POSITION = 'r1bqkbnr/ppppppp1/7p/8/4P3/2NPB3/PPPnQPPP/R3KBNR w KQkq - 0 6';

test.use({ viewport: { width: 390, height: 844 } });

test('queenside castling stays legal while only b1 is attacked', async ({ page }) => {
    await page.addInitScript(({ moves, start }) => {
        localStorage.setItem('arcade_chess_save_v1', JSON.stringify({
            version: 1, id: 'castling-proof-001', mode: 'local', side: 'w', level: 'casual',
            start, moves, flipped: false, hints: 0, undos: 0, result: null, updated: Date.now()
        }));
    }, { moves: CASTLING_PROOF_MOVES, start: START_POSITION });

    await page.goto('/play/chess.html');
    await page.locator('#continue').click();

    // Pin the position the board is actually showing.
    await expect(page.locator('[data-square=e1]')).toHaveAttribute('aria-label', /White king/);
    await expect(page.locator('[data-square=a1]')).toHaveAttribute('aria-label', /White rook/);
    await expect(page.locator('[data-square=d2]')).toHaveAttribute('aria-label', /Black knight/);
    await expect(page.locator('[data-square=h6]')).toHaveAttribute('aria-label', /Black pawn/);
    for (const square of ['b1', 'c1', 'd1']) {
        await expect(page.locator(`[data-square=${square}]`)).toHaveAttribute('aria-label', /empty/);
    }

    // b1 is attacked; c1, d1 and e1 are not.
    const attacked = await page.evaluate(async ({ fen }) => {
        const { Chess } = await import('/play/assets/chess/chess.js');
        const chess = new Chess(fen);
        return ['b1', 'c1', 'd1', 'e1'].map(square => chess.isAttacked(square, 'b'));
    }, { fen: CASTLING_POSITION });
    expect(attacked).toEqual([true, false, false, false]);

    // Selecting the king offers c1: castling is legal even though b1 is attacked.
    await page.locator('[data-square=e1]').click();
    await expect(page.locator('[data-square=c1]')).toHaveAttribute('aria-label', /legal move/);

    await page.locator('[data-square=c1]').click();

    await expect.poll(() => page.locator('cg-board piece.king.white').evaluateAll(pieces =>
        pieces.some(piece => piece.cgKey === 'c1'))).toBe(true);
    await expect.poll(() => page.locator('cg-board piece.rook.white').evaluateAll(pieces =>
        pieces.some(piece => piece.cgKey === 'd1'))).toBe(true);
    await expect(page.locator('#moves button', { hasText: 'O-O-O' })).toHaveCount(1);
});
