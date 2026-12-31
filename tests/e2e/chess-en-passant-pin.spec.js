const { test, expect } = require('@playwright/test');

async function move(page, from, to) {
    await page.locator(`[data-square=${from}]`).click();
    await page.locator(`[data-square=${to}]`).click();
}

test('en passant cannot expose the moving side king to the rook on a5 at 390x844', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/play/chess.html');
    // Reach a legal position with White king h5, pawn g5, Black rook a5 and pawn f7,
    // Black to move: 1. g4 a5 2. g5 a4 3. h3 Ra5 4. f4 Nc6 5. Kf2 Nb8 6. Kg3 Nc6
    // 7. Kh4 Nb8 8. Kh5.
    await page.evaluate(() => localStorage.setItem('arcade_chess_save_v1', JSON.stringify({
        version: 1, id: 'ep-pin-proof', mode: 'local', side: 'w', level: 'casual',
        start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        moves: ['g2g4', 'a7a5', 'g4g5', 'a5a4', 'h2h3', 'a8a5', 'f2f4', 'b8c6',
            'e1f2', 'c6b8', 'f2g3', 'b8c6', 'g3h4', 'c6b8', 'h4h5'],
        flipped: false, hints: 0, undos: 0, result: null, updated: 1
    })));
    await page.reload();
    await page.locator('#continue').click();
    await expect(page.locator('#moves button')).toHaveCount(15);
    await expect(page.locator('[data-square=h5]')).toHaveAccessibleName(/^h5, White king/);
    await expect(page.locator('[data-square=g5]')).toHaveAccessibleName(/^g5, White pawn/);
    await expect(page.locator('[data-square=a5]')).toHaveAccessibleName(/^a5, Black rook/);

    await move(page, 'f7', 'f5');
    await expect(page.locator('#moves button')).toHaveCount(16);
    await expect(page.locator('#turn')).toHaveText('White to move');

    // g5xf6 en passant would remove both pawns from the fifth rank and leave
    // the White king on h5 in check from the Black rook on a5.
    await page.locator('[data-square=g5]').click();
    await expect(page.locator('[data-square=f6]')).not.toHaveClass(/\blegal\b/);
    await page.locator('[data-square=f6]').click();
    await expect(page.locator('#moves button')).toHaveCount(16);
    await expect(page.locator('#status')).toContainText('That move is not legal.');
    await expect(page.locator('[data-square=g5]')).toHaveAccessibleName(/^g5, White pawn/);
    await expect(page.locator('[data-square=f5]')).toHaveAccessibleName(/^f5, Black pawn/);
    await expect(page.locator('[data-square=f6]')).toHaveAccessibleName(/^f6, empty/);
});
