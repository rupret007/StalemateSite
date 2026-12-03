import assert from 'node:assert/strict';
import { join } from 'node:path';

export async function verifySideBySideCardControls(page, game, evidence, engine) {
    const surface = page.locator('[data-game-night]');
    const original = page.viewportSize();
    const scroll = await surface.evaluate(node => node.scrollTop);
    const pileSelectors = game === 'eights'
        ? ['.arcade-card-discard', '[data-eights-action="draw"]']
        : ['[data-rummy-action="draw-stock"]', '[data-rummy-action="draw-discard"]'];
    const handSelector = `[data-${game}-card]`;
    const selectors = [...pileSelectors, handSelector];
    if (game === 'rummy') {
        for (const action of ['discard', 'knock', 'gin']) selectors.push(`[data-rummy-action="${action}"]`);
    }
    try {
        for (const [width, height] of [[667, 375], [620, 360]]) {
            await page.setViewportSize({ width, height });
            const layout = await surface.evaluate((node, { game, pileSelectors, handSelector, selectors }) => {
                const court = node.querySelector(`[data-${game}-table]`);
                const piles = court.querySelector('.arcade-cards-piles');
                const hand = court.querySelector('.arcade-card-hand');
                const controls = selectors.flatMap(selector => [...court.querySelectorAll(selector)]);
                const clip = node.getBoundingClientRect();
                const bounds = control => control.getBoundingClientRect();
                const insideStage = box => box.top >= clip.top - 1 && box.bottom <= clip.bottom + 1;
                node.scrollTop = 0;
                const startingPiles = pileSelectors.every(selector => insideStage(bounds(court.querySelector(selector))));
                const startingHand = [...court.querySelectorAll(handSelector)].filter(control => insideStage(bounds(control))).length;
                const top = Math.min(...controls.map(control => bounds(control).top));
                node.scrollTop = Math.max(0, top - clip.top - 2);
                const targets = controls.map(control => {
                    const box = bounds(control);
                    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
                    return { width: box.width, height: box.height, reachable: insideStage(box) && control.contains(hit) };
                });
                return {
                    startingPiles,
                    startingHand,
                    stageHeight: clip.height,
                    targets,
                    columnsFit: bounds(piles).right < bounds(hand).left && document.documentElement.scrollWidth <= innerWidth,
                };
            }, { game, pileSelectors, handSelector, selectors });
            const label = `${game} ${width}×${height}`;
            assert.ok(layout.columnsFit, `${label} shows the piles alongside the hand`);
            if (width === 667) {
                assert.ok(layout.startingPiles && layout.startingHand >= (game === 'eights' ? 7 : 6),
                    `${label} shows the piles and the first row of cards when the stage opens`
                    + ` (stage ${layout.stageHeight}px, piles visible: ${layout.startingPiles}, cards visible: ${layout.startingHand})`);
            }
            assert.equal(layout.targets.length, game === 'eights' ? 9 : 16, `${label} checks every pile, hand card, and turn action`);
            for (const target of layout.targets) {
                assert.ok(target.width >= 44 && target.height >= 44, `${label} has a 44px tap target`);
                assert.ok(target.reachable, `${label} keeps the piles, hand, and turn actions reachable together`);
            }
            if (width === 667 && evidence) {
                await page.screenshot({ path: join(evidence, `${game}-${engine}-landscape-table.png`) });
            }
        }
        await page.setViewportSize({ width: 568, height: 320 });
        for (const selector of selectors) {
            const target = surface.locator(selector).last();
            const reachable = await target.evaluate(control => {
                control.scrollIntoView({ block: 'center' });
                const box = control.getBoundingClientRect();
                const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
                return box.width >= 44 && box.height >= 44 && control.contains(hit);
            });
            assert.ok(reachable, `${game} retains scroll access to ${selector} at 568×320`);
        }
    } finally {
        await page.setViewportSize(original);
        await surface.evaluate((node, offset) => { node.scrollTop = offset; }, scroll);
    }
}
