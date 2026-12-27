const { test, expect } = require('@playwright/test');

test('venue directions use the verified address and the October calendar file is gone', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-10-21T23:00:00Z') });
    await page.goto('/StalemateSite/');
    await expect(page.getByRole('link', { name: 'Save to calendar' })).toHaveCount(0);
    const directions = page.getByRole('link', { name: /Venue directions to Los Amigo/ });
    await expect(directions).toBeVisible();
    const box = await directions.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    const maps = new URL(await directions.getAttribute('href'));
    expect(maps.searchParams.get('destination')).toContain('8604 Preston Rd Suite 100, Plano TX 75024');
    const stale = await page.request.get('/events/stalemate-rockin-october-2026.ics');
    expect(stale.status()).toBe(404);
});

test('expired show actions disappear with the existing show cutoff', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-10-24T21:45:01Z') });
    await page.goto('/');
    await expect(page.locator('[data-track="show-calendar"]')).toHaveCount(0);
    await expect(page.locator('[data-track="show-directions"]')).toBeHidden();
    await expect(page.locator('.header-cta')).toHaveText('Follow the band');
});
