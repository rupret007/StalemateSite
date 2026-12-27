const { expect } = require('@playwright/test');

async function tapVisible(page, element) {
    await expect(element).toBeVisible();
    const point = await element.evaluate(el => {
        const { x, y, width, height } = el.getBoundingClientRect();
        const middle = { x: x + width / 2, y: y + height / 2 };
        const hit = document.elementFromPoint(middle.x, middle.y);
        return { ...middle, receivesTap: el === hit || el.contains(hit) };
    });
    expect(point.receivesTap).toBe(true);
    await page.touchscreen.tap(point.x, point.y);
}

module.exports = { tapVisible };
