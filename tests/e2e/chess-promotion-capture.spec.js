const { test, expect } = require('@playwright/test');

// A normal version-one local save with eight legal half-moves. White's f-pawn
// has taken the g7 pawn, so a White pawn sits on g7 in front of the Black rook
// on h8 and it is White's turn.
const PROMOTION_CAPTURE_SAVE = {
    version: 1,
    id: 'promotion-capture-local-1',
    mode: 'local',
    side: 'w',
    level: 'friendly',
    start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    moves: ['f2f4', 'a7a6', 'f4f5', 'a6a5', 'f5f6', 'a5a4', 'f6g7', 'a4a3'],
    flipped: false,
    hints: 0,
    undos: 0,
    result: null,
    updated: 1766550000000
};

test('a diagonal promotion capture promotes the pawn and removes the captured rook', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(save => localStorage.setItem('arcade_chess_save_v1', JSON.stringify(save)), PROMOTION_CAPTURE_SAVE);
    await page.goto('/play/chess.html');
    await page.locator('#continue').click();
    await expect(page.locator('#moves button')).toHaveCount(8);
    await expect(page.locator('[data-square=g7]')).toHaveAttribute('aria-label', /White pawn/);
    await expect(page.locator('[data-square=h8]')).toHaveAttribute('aria-label', /Black rook/);

    await page.locator('[data-square=g7]').click();
    await page.locator('[data-square=h8]').click();
    await expect(page.locator('#promotion')).toBeVisible();
    await expect(page.locator('#promotion-title')).toHaveText('White pawn promotion');
    await page.locator('[data-promote=q]').click();
    await expect(page.locator('#promotion')).not.toBeVisible();

    await expect(page.locator('#moves')).toContainText('gxh8=Q');
    await expect(page.locator('[data-square=h8]')).toHaveAttribute('aria-label', /White queen/);
    await expect(page.locator('#bottom-captured .capture-detail')).toHaveText('Captured: 1 rook, 1 pawn');
    const onH8 = () => page.locator('cg-board piece').evaluateAll(nodes => nodes
        .filter(node => node.cgKey === 'h8')
        .map(node => node.className));
    // The captured rook fades out of the board before it leaves the artwork.
    await expect.poll(async () => (await onH8()).length).toBe(1);
    expect((await onH8())[0]).toContain('white');
    expect((await onH8())[0]).toContain('queen');
    expect((await onH8()).some(name => name.includes('rook'))).toBe(false);
    expect(errors).toEqual([]);
});
