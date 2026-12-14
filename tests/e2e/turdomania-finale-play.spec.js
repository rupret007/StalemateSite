const { test, expect } = require('@playwright/test');

test('Turdomania undo and replay does not claim a second record for a tie', async ({ page }) => {
    await page.goto('/play/turdomania.html?level=normal&seed=1937471283&fullsize=1&reducedMotion=1');
    await page.waitForFunction(() => !!window.__turdomania);
    const last = await page.evaluate(() => {
        let move;
        for (let i = 0; i < 60; i++) {
            const { state, Core } = window.__turdomania;
            if (state.over) return move;
            let row;
            const col = state.board.findIndex((column, c) => {
                row = column.findIndex((_, r) => Core.findGroup(state.board, c, r).length >= 2);
                return row >= 0;
            });
            if (col < 0) throw new Error('Active board has no playable group');
            move = [col, row];
            window.__turdomaniaPop(col, row);
        }
        throw new Error('Board did not finish');
    });
    await expect(page.locator('#overText')).toContainText('New best!');
    const score = await page.locator('#score').textContent();
    await page.locator('#overUndoBtn').click();
    await expect(page.locator('#overlay')).not.toHaveClass(/show/);
    await page.evaluate(([col, row]) => window.__turdomaniaPop(col, row), last);
    await expect(page.locator('#overlay')).toHaveClass(/show/);
    await expect(page.locator('#score')).toHaveText(score);
    await expect(page.locator('#overText')).not.toContainText('New best!');
});
