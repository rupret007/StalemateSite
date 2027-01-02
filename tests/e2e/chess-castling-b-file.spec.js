const { test, expect } = require('@playwright/test');

// Queenside castling needs b1, c1 and d1 to be empty. Here the knight never
// left b1, so b1 is the only piece between the rook on a1 and the king on e1.
// The castle must be refused and both pieces must stay where they are.
const BLOCKED_CASTLING_MOVES = ['d2d3', 'a7a6', 'c1e3', 'a6a5', 'd1d2', 'a5a4'];
const START_POSITION = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const BLOCKED_POSITION = 'rnbqkbnr/1ppppppp/8/8/p7/3PB3/PPPQPPPP/RN2KBNR w KQkq - 0 4';

test.use({ viewport: { width: 390, height: 844 } });

test('a piece on b1 prevents queenside castling and leaves the king and rook unmoved', async ({ page }) => {
    await page.addInitScript(({ moves, start }) => {
        localStorage.setItem('arcade_chess_save_v1', JSON.stringify({
            version: 1, id: 'castling-b-file-001', mode: 'local', side: 'w', level: 'casual',
            start, moves, flipped: false, hints: 0, undos: 0, result: null, updated: Date.now()
        }));
    }, { moves: BLOCKED_CASTLING_MOVES, start: START_POSITION });

    await page.goto('/play/chess.html');
    await page.locator('#continue').click();

    // Pin the position: only b1 is occupied between the king and the rook.
    await expect(page.locator('[data-square=e1]')).toHaveAttribute('aria-label', /White king/);
    await expect(page.locator('[data-square=a1]')).toHaveAttribute('aria-label', /White rook/);
    await expect(page.locator('[data-square=b1]')).toHaveAttribute('aria-label', /White knight/);
    for (const square of ['c1', 'd1']) {
        await expect(page.locator(`[data-square=${square}]`)).toHaveAttribute('aria-label', /empty/);
    }

    // The rules agree: c1 is not a king destination while b1 is occupied.
    const kingDestinations = await page.evaluate(async ({ fen }) => {
        const { Chess } = await import('/play/assets/chess/chess.js');
        const chess = new Chess(fen);
        return chess.moves({ square: 'e1', verbose: true }).map(move => move.to);
    }, { fen: BLOCKED_POSITION });
    expect(kingDestinations).not.toContain('c1');

    // Selecting the king does not offer the castling square.
    await page.locator('[data-square=e1]').click();
    await expect(page.locator('[data-square=c1]')).not.toHaveClass(/\blegal\b/);
    await expect(page.locator('[data-square=c1]')).not.toHaveAttribute('aria-label', /legal move/);

    // Trying to castle anyway changes nothing.
    await page.locator('[data-square=c1]').click();
    await expect(page.locator('#status')).toContainText(/not legal/i);
    await expect(page.locator('#moves button')).toHaveCount(BLOCKED_CASTLING_MOVES.length);
    await expect(page.locator('#moves button', { hasText: 'O-O-O' })).toHaveCount(0);
    await expect(page.locator('[data-square=e1]')).toHaveAttribute('aria-label', /White king/);
    await expect(page.locator('[data-square=a1]')).toHaveAttribute('aria-label', /White rook/);
    await expect(page.locator('[data-square=b1]')).toHaveAttribute('aria-label', /White knight/);
    await expect.poll(() => page.locator('cg-board piece.king.white').evaluateAll(pieces =>
        pieces.some(piece => piece.cgKey === 'e1'))).toBe(true);
    await expect.poll(() => page.locator('cg-board piece.rook.white').evaluateAll(pieces =>
        pieces.some(piece => piece.cgKey === 'a1'))).toBe(true);
});
