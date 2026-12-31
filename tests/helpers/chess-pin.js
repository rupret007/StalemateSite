const { expect } = require('@playwright/test');

async function checkPinnedRook({ page, baseURL, hasTouch }) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(new URL('play/chess.html', baseURL).href);
    const moves = [
        'a2a4', 'e7e5', 'a1a3', 'b8c6', 'd2d4', 'g8f6',
        'e2e3', 'h7h6', 'a3d3', 'f8b4', 'd3d2', 'a7a6'
    ];
    await page.evaluate(moves => localStorage.setItem('arcade_chess_save_v1', JSON.stringify({
        version: 1, id: 'pinned-rook-proof', mode: 'local', side: 'w', level: 'casual',
        start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        moves, flipped: false, hints: 0, undos: 0, result: null, updated: 1
    })), moves);
    await page.reload();
    await page.locator('#continue').click();

    // The b4 bishop pins the d2 rook to the e1 king.
    const bishop = page.locator('[data-square=b4]');
    const rook = page.locator('[data-square=d2]');
    const destination = page.locator('[data-square=e2]');
    const savedGame = () => page.evaluate(() => localStorage.getItem('arcade_chess_save_v1'));
    const saved = await savedGame();
    async function expectPosition() {
        await expect(page.locator('#moves button')).toHaveCount(moves.length);
        await expect(bishop).toHaveAccessibleName('b4, Black bishop');
        await expect(page.locator('[data-square=c3]')).toHaveAccessibleName('c3, empty');
        await expect(page.locator('[data-square=e1]')).toHaveAccessibleName('e1, White king');
        await expect(rook).toHaveAccessibleName('d2, White rook');
        await expect(destination).toHaveAccessibleName('e2, empty');
        const rooks = await page.locator('cg-board piece.white.rook').evaluateAll(pieces => pieces.map(piece => piece.cgKey).sort());
        expect(rooks).toEqual(['d2', 'h1']);
        expect(await savedGame()).toBe(saved);
    }
    await expectPosition();
    await rook.scrollIntoViewIfNeeded();
    const from = await rook.boundingBox();
    const to = await destination.boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await page.mouse.up();
    await expect(page.locator('#status')).toContainText('Move cancelled');
    await expectPosition();

    const activate = square => hasTouch ? square.tap() : square.click();
    await activate(rook);
    await expect(rook).toHaveAttribute('aria-pressed', 'true');
    await activate(destination);
    await expect(page.locator('#status')).toContainText('That move is not legal');
    await expectPosition();

    // Replay Black's last turn with ...Be7 instead of ...a6 to lift the pin.
    // The same d2–e2 move must now work through the same controls.
    await page.locator('#undo').click();
    await activate(bishop);
    await activate(page.locator('[data-square=e7]'));
    await expect(page.locator('#turn')).toHaveText('White to move');
    await activate(rook);
    await expect(destination).toHaveAccessibleName('e2, empty, legal move');
    await activate(destination);
    await expect(destination).toHaveAccessibleName('e2, White rook, last move');
    await expect(page.locator('#moves button')).toHaveCount(moves.length + 1);
}

module.exports = { checkPinnedRook };
