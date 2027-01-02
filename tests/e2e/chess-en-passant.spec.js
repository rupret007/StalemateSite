const { test, expect } = require('./fixtures');

async function startLocal(page) {
    await page.goto('/play/chess.html');
    await page.getByRole('radio', { name: /2 players/ }).check();
    await page.locator('#new-game button[type=submit]').click();
    if (await page.locator('#confirm-yes').isVisible()) await page.locator('#confirm-yes').click();
}
async function move(page, from, to) {
    await page.locator(`[data-square=${from}]`).click();
    await page.locator(`[data-square=${to}]`).click();
}

test('en passant is legal only on the immediately following turn at 390x844', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    // 1. e4 a6 2. e5 d5 — White may capture on d6 en passant right away.
    await startLocal(page);
    for (const [from, to] of [['e2', 'e4'], ['a7', 'a6'], ['e4', 'e5'], ['d7', 'd5']]) await move(page, from, to);
    await expect(page.locator('#moves button')).toHaveCount(4);
    await page.locator('[data-square=e5]').click();
    await expect(page.locator('[data-square=d6]')).toHaveClass(/\blegal capture\b/);
    await expect(page.locator('[data-square=d6]')).toHaveAttribute('aria-label', 'd6, empty, legal capture');
    await page.locator('[data-square=d6]').click();
    await expect(page.locator('#moves button')).toHaveCount(5);
    await expect(page.locator('#moves button').last()).toHaveText('exd6');
    await expect(page.locator('[data-square=d5]')).toHaveAttribute('aria-label', 'd5, empty');
    await expect(page.locator('[data-square=d6]')).toHaveAttribute('aria-label', /d6, White pawn/);

    // Expired: 1. e4 a6 2. e5 d5 3. a3 a5 — waiting a turn removes the right.
    await page.reload();
    await startLocal(page);
    for (const [from, to] of [['e2', 'e4'], ['a7', 'a6'], ['e4', 'e5'], ['d7', 'd5'], ['a2', 'a3'], ['a6', 'a5']]) await move(page, from, to);
    await expect(page.locator('#moves button')).toHaveCount(6);
    await page.locator('[data-square=e5]').click();
    await expect(page.locator('[data-square=d6]')).not.toHaveClass(/\blegal\b/);
    await expect(page.locator('[data-square=d6]')).toHaveAttribute('aria-label', 'd6, empty');
    await page.locator('[data-square=d6]').click();
    await expect(page.locator('#moves button')).toHaveCount(6);
    await expect(page.locator('#status')).toContainText('That move is not legal.');
    await expect(page.locator('[data-square=d5]')).toHaveAttribute('aria-label', /d5, Black pawn/);
    await expect(page.locator('[data-square=d6]')).toHaveAttribute('aria-label', 'd6, empty');
});
