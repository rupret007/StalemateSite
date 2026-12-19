const { test, expect } = require('./fixtures');
const { readFile } = require('node:fs/promises');

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

test('booking keeps edited draft, long Unicode and header-like text local', async ({ page }) => {
    const leaks = [];
    page.on('request', request => {
        if ((request.url() + request.postData()).includes('DemoVenue')) leaks.push(request.method());
    });
    await page.goto('/#contact');
    await page.evaluate(() => {
        window.drafts = [];
        const click = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () {
            if (this.protocol === 'mailto:') window.drafts.push(this.href);
            else click.call(this);
        };
        document.addEventListener('click', event => {
            const a = event.target.closest('a[href^="mailto:"]');
            if (a && !event.defaultPrevented) {
                event.preventDefault();
                window.drafts.push(a.href);
            }
        });
    });
    await page.fill('#contact-name', 'Test Fan');
    await page.fill('#contact-email', 'fan@example.invalid');
    const message = page.locator('#contact-message');
    const status = page.locator('[data-contact-status]');
    const ending = '\n\nFrom: Test Fan\nEmail: fan@example.invalid';
    const open = page.getByRole('button', { name: 'Open email draft' });
    const download = page.locator('[data-download-draft]');
    const text = 'DemoVenue &bcc=ignored? #50% + café\n第二行 🎶';
    await message.fill(text);
    await open.press('Enter');
    const draft = new URL(await page.evaluate(() => window.drafts[0]));
    expect(draft.protocol).toBe('mailto:');
    expect(draft.pathname).toBe('stalemate.punk@gmail.com');
    expect([...draft.searchParams.entries()]).toEqual([
        ['subject', 'Stalemate booking or contact'], ['body', (text + ending).replaceAll('\n', '\r\n')]
    ]);
    const long = text + '🎶'.repeat(200);
    await message.fill(long);
    await open.click();
    await expect(status).toContainText('keep every line');
    expect(await page.evaluate(() => window.drafts.length)).toBe(1);
    expect((await download.boundingBox()).height).toBeGreaterThanOrEqual(44);
    const pending = page.waitForEvent('download');
    await download.click();
    const file = await pending;
    expect(file.suggestedFilename()).toBe('stalemate-inquiry.txt');
    expect(await readFile(await file.path(), 'utf8')).toBe('To: stalemate.punk@gmail.com\nSubject: Stalemate booking or contact\n\n' + long + ending);
    await expect(message).toHaveValue(long);
    await message.fill('DemoVenue revised');
    await expect(status).toBeEmpty();
    await open.click();
    const revised = new URL(await page.evaluate(() => window.drafts[1]));
    expect(revised.searchParams.get('body')).toBe(('DemoVenue revised' + ending).replaceAll('\n', '\r\n'));
    expect(await page.evaluate(() => [location.href, JSON.stringify(localStorage), JSON.stringify(sessionStorage)].join(' '))).not.toContain('DemoVenue');
    expect(leaks).toEqual([]);
});
