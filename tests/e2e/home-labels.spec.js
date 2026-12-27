const { test, expect } = require('./fixtures');

test.use({ viewport: { width: 390, height: 844 } });

async function homeLabelIssues(page) {
    return page.evaluate(() => {
        const norm = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        const hidden = (el) => el.closest('[hidden], [aria-hidden="true"]')
            || getComputedStyle(el).display === 'none'
            || getComputedStyle(el).visibility === 'hidden';
        const visibleText = (el) => {
            const parts = [];
            const walk = (node) => {
                if (node.nodeType === Node.TEXT_NODE) {
                    parts.push(node.textContent);
                    return;
                }
                if (node.nodeType !== Node.ELEMENT_NODE) return;
                if (node.getAttribute('aria-hidden') === 'true' || node.hasAttribute('hidden')) return;
                const style = getComputedStyle(node);
                if (style.display === 'none' || style.visibility === 'hidden') return;
                for (const child of node.childNodes) walk(child);
            };
            walk(el);
            return parts.join(' ').replace(/\s+/g, ' ').trim();
        };
        const missingHref = [];
        const mismatches = [];
        for (const el of document.querySelectorAll('a, button')) {
            if (el.tagName === 'A' && !el.getAttribute('href')) {
                missingHref.push(el.outerHTML.slice(0, 180));
            }
            if (hidden(el)) continue;
            const visible = visibleText(el);
            if (!visible) continue;
            const labelledBy = (el.getAttribute('aria-labelledby') || '')
                .split(/\s+/)
                .filter(Boolean)
                .map((id) => document.getElementById(id)?.innerText || '')
                .join(' ');
            const accessible = el.getAttribute('aria-label') || labelledBy || visible;
            const visibleNorm = norm(visible);
            const accessibleNorm = norm(accessible);
            if (visibleNorm && !visibleNorm.split(' ').every((word) => accessibleNorm.includes(word))) {
                mismatches.push({ visible, accessible });
            }
        }
        return { missingHref, mismatches };
    });
}

test('every home page link has an address', async ({ page }) => {
    await page.goto('/');
    const issues = await homeLabelIssues(page);
    expect(issues.missingHref, 'links without an address').toEqual([]);
});

test('home page accessible names include the visible words', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('[data-site-play="andrea"]')).toBeVisible();
    const issues = await homeLabelIssues(page);
    expect(issues.mismatches, 'accessible names missing visible words').toEqual([]);
});

for (const route of ['/', '/qr/']) {
    test('the brand link keeps its visible phrase together on ' + route, async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto(route);
        const brand = page.locator('.site-header .brand');
        await expect(brand.locator('.brand__text')).toBeVisible();
        await expect(brand).toHaveAccessibleName('Stalemate Punk rock home');
    });
}
