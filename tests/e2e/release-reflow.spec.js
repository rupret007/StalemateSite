const { test, expect } = require('./fixtures');

test.use({ reducedMotion: 'reduce' });

for (const path of ['/', '/qr/', '/404.html']) {
    test('enlarged navigation stays readable and leaves room to scroll on ' + path, async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 640 });
        await page.goto(path);
        const header = page.locator('.site-header');
        await expect(header).toBeVisible();
        await page.keyboard.press('Tab');
        await expect(page.locator('.skip-link')).toBeFocused();
        await expect(page.locator('.skip-link')).toBeInViewport();
        const zoom = await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
        await page.evaluate(() => document.fonts.ready);
        for (const width of [320, 390]) {
            await page.setViewportSize({ width, height: 640 });
            await expect.poll(() => header.evaluate(el =>
                el.offsetHeight <= innerHeight * 0.4 || getComputedStyle(el).position === 'static'
            )).toBe(true);
            const errors = await page.evaluate(() => {
                const failures = [];
                if (document.documentElement.scrollWidth > innerWidth) failures.push('page');
                const targets = document.querySelectorAll(
                    '.site-nav a, .site-header .brand, .games-card__list a, .games-shot, .qr-games .qr-links a, .footer-brand'
                );
                for (const el of targets) {
                    const rect = el.getBoundingClientRect();
                    if (!rect.width) continue;
                    if (rect.left < -1 || rect.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 2) {
                        failures.push(el.textContent.trim().slice(0, 32));
                    }
                    if (el.matches('.site-nav a') && rect.height < 44) failures.push('small target');
                }
                const logo = document.querySelector('.site-header .brand').getBoundingClientRect();
                for (const link of document.querySelectorAll('.site-header nav a')) {
                    const r = link.getBoundingClientRect();
                    if (r.width && r.left < logo.right && r.right > logo.left &&
                        r.top < logo.bottom && r.bottom > logo.top) failures.push('logo overlap');
                }
                return failures;
            });
            expect(errors).toEqual([]);
        }
        await zoom.evaluate(el => el.remove());
        await page.setViewportSize({ width: 1366, height: 900 });
        await expect(header).not.toHaveAttribute('data-tall', '');
    });
}
