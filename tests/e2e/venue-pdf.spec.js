const { test, expect } = require('./fixtures');

test('the saved venue PDF links back to music and booking on the public site', async ({ page }) => {
    // Let Chromium export the sheet instead of opening the native print dialog.
    await page.addInitScript(() => { window.print = () => {}; });
    await page.goto('/#contact');
    await page.getByRole('link', { name: 'Band info for venues' }).click();
    await page.getByRole('button', { name: 'Print band info' }).click();

    // Fragment-only annotations point at sections omitted from this one-sheet PDF.
    const pdf = (await page.pdf()).toString('latin1');
    const links = Array.from(pdf.matchAll(/\/URI\s*\(([^)]+)\)/g), match => match[1]);
    expect(links).toEqual(expect.arrayContaining([
        'https://stalemate.band/index.html#manic-video',
        'https://stalemate.band/index.html#andrea',
        'https://stalemate.band/index.html#contact'
    ]));
    await expect(page.getByRole('link', { name: 'Booking inquiries', exact: true })).toHaveAttribute('href', '#contact');
});
