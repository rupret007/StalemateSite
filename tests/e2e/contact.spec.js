const { test, expect, tapHeight } = require('./fixtures');

const PAGES = [
    { path: '/', contactHref: /#contact$/ },
    { path: '/404.html', contactHref: /\.\/#contact$/ },
    { path: '/qr/', contactHref: /\.\.\/#contact$/ },
    { path: '/play/', contactHref: /\.\.\/#contact$/ }
];

for (const { path, contactHref } of PAGES) {
    test('Contact in primary nav and footer on ' + path, async ({ page }) => {
        await page.goto(path);
        const header = page.locator('.site-nav, nav[aria-label="Stalemate"]');
        const footer = page.locator('.site-footer, footer').first();
        await expect(header.getByRole('link', { name: 'Contact', exact: true }).first()).toHaveAttribute('href', contactHref);
        await expect(footer.getByRole('link', { name: 'Contact', exact: true })).toHaveAttribute('href', contactHref);
    });
}

const values = {
    name: 'Visitor & Example',
    email: 'visitor+draft@example.invalid',
    message: 'Venue: Loud Hall?\nCity: Plano\nDate: May 24\nEvent type: festival & benefit'
};
const expectedBody = values.message + '\n\nFrom: ' + values.name + '\nEmail: ' + values.email;

async function fillDraft(page) {
    await page.getByLabel('Name', { exact: true }).fill(values.name);
    await page.getByLabel('Email', { exact: true }).fill(values.email);
    await page.getByLabel('Message', { exact: true }).fill(values.message);
}

async function isolateDraftActions(page, clipboardDenied) {
    await page.addInitScript(denied => {
        window.openedDrafts = [];
        window.copiedDrafts = [];
        const click = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () {
            if (this.protocol === 'mailto:') {
                window.openedDrafts.push(this.href);
                return;
            }
            return click.call(this);
        };
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
            async writeText(text) {
                if (denied) throw new DOMException('Clipboard unavailable', 'NotAllowedError');
                window.copiedDrafts.push(text);
            }
        } });
    }, clipboardDenied);
}

test('keyboard opens an editable email draft without posting or exposing its fields', async ({ page }) => {
    await isolateDraftActions(page, false);
    const requests = [];
    page.on('request', request => requests.push([request.method(), request.url(), request.postData()]));
    await page.goto('/?contact=sent#contact');
    const form = page.locator('[data-contact-form]');
    await expect(form).toBeVisible();
    await expect(form).toHaveAttribute('method', 'dialog');
    await expect(form).not.toHaveAttribute('action');
    await expect(page.locator('[data-contact-thanks], #contact-sent')).toHaveCount(0);
    await fillDraft(page);

    const open = page.getByRole('button', { name: 'Open email draft' });
    const copy = page.getByRole('button', { name: 'Copy draft' });
    for (const control of [open, copy, page.getByRole('link', { name: 'stalemate.punk@gmail.com' })]) {
        expect(tapHeight(await control.boundingBox())).toBeGreaterThanOrEqual(44);
    }
    await page.getByLabel('Email', { exact: true }).press('Enter');
    await expect.poll(() => page.evaluate(() => window.openedDrafts.length)).toBe(1);
    const draft = new URL(await page.evaluate(() => window.openedDrafts[0]));
    expect(draft.protocol).toBe('mailto:');
    expect(draft.pathname).toBe('stalemate.punk@gmail.com');
    expect([...draft.searchParams.entries()]).toEqual([
        ['subject', 'Stalemate booking or contact'], ['body', expectedBody.replaceAll('\n', '\r\n')]
    ]);
    await expect(page.locator('[data-contact-status]')).toContainText('Draft prepared');
    await expect(page).toHaveURL(/\?contact=sent#contact$/);

    await copy.click();
    await expect(page.locator('[data-contact-status]')).toHaveText('Draft copied. Paste it into your email app.');
    expect(await page.evaluate(() => window.copiedDrafts[0])).toBe(
        'To: stalemate.punk@gmail.com\nSubject: Stalemate booking or contact\n\n' + expectedBody
    );
    for (const [label, field] of [['Name', 'name'], ['Email', 'email'], ['Message', 'message']]) {
        await expect(page.getByLabel(label, { exact: true })).toHaveValue(values[field]);
    }
    expect(requests.some(([method]) => method !== 'GET' && method !== 'HEAD')).toBe(false);
    expect(JSON.stringify(requests)).not.toMatch(/visitor(?:%2B|\+)draft|loud(?:%20|\+)hall/i);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
});

test('clipboard denial exposes selected draft text without losing the visitor’s input', async ({ page }) => {
    await isolateDraftActions(page, true);
    await page.goto('/#contact');
    await fillDraft(page);
    await page.getByRole('button', { name: 'Copy draft' }).press('Enter');
    const fallback = page.getByLabel('Draft to copy');
    await expect(fallback).toBeFocused();
    await expect(fallback).toHaveValue('To: stalemate.punk@gmail.com\nSubject: Stalemate booking or contact\n\n' + expectedBody);
    expect(await fallback.evaluate(el => [el.selectionStart, el.selectionEnd])).toEqual([0, (await fallback.inputValue()).length]);
    await expect(page.getByLabel('Message', { exact: true })).toHaveValue(values.message);
    await expect(page.locator('#contact').getByRole('link', { name: 'Facebook' })).toBeVisible();
    await page.getByLabel('Message', { exact: true }).fill('A corrected draft');
    await expect(fallback).toBeHidden();
});

test('invalid and whitespace-only fields do not open or copy a draft', async ({ page }) => {
    await isolateDraftActions(page, false);
    await page.goto('/#contact');
    await fillDraft(page);
    const name = page.getByLabel('Name', { exact: true });
    const email = page.getByLabel('Email', { exact: true });
    const message = page.getByLabel('Message', { exact: true });
    await name.fill('   ');
    await message.fill('  \n ');
    await page.getByRole('button', { name: 'Open email draft' }).click();
    await expect(name).toBeFocused();
    expect(await name.evaluate(field => field.validity.customError)).toBe(true);
    await name.fill(values.name);
    await page.getByRole('button', { name: 'Copy draft' }).click();
    await expect(message).toBeFocused();
    await message.fill(values.message);
    await email.fill('broken-email');
    await page.getByRole('button', { name: 'Copy draft' }).click();
    await expect(email).toBeFocused();
    expect(await page.evaluate(() => [window.openedDrafts.length, window.copiedDrafts.length])).toEqual([0, 0]);
});

test('direct email and Facebook remain available when the draft script is blocked', async ({ page }) => {
    await page.route(url => url.pathname.endsWith('/js/contact-form.js'), route => route.abort());
    await page.goto('/#contact');
    await expect(page.locator('[data-contact-form]')).toBeHidden();
    await expect(page.getByRole('link', { name: 'stalemate.punk@gmail.com' })).toHaveAttribute('href', 'mailto:stalemate.punk@gmail.com');
    await expect(page.locator('#contact').getByRole('link', { name: 'Facebook' })).toHaveAttribute('href', 'https://www.facebook.com/stalemate.band/');
});

test('a single direct email and Facebook remain available when both contact scripts are blocked', async ({ page }) => {
    await page.route(url => /\/js\/contact-(?:form|mail)\.js$/.test(url.pathname), route => route.abort());
    await page.goto('/#contact');
    const contact = page.locator('#contact');
    await expect(contact.locator('[data-contact-form]')).toBeHidden();
    const email = contact.getByRole('link', { name: 'stalemate.punk@gmail.com', exact: true });
    await expect(email).toHaveCount(1);
    await expect(email).toBeVisible();
    await expect(email).toHaveAttribute('href', 'mailto:stalemate.punk@gmail.com');
    expect(tapHeight(await email.boundingBox())).toBeGreaterThanOrEqual(44);
    await expect(contact.getByRole('link', { name: 'Facebook' })).toBeVisible();
});

test.describe('contact without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('a direct mailto and Facebook are available without a submittable web form', async ({ page }) => {
        await page.goto('/#contact-sent');
        await expect(page.locator('[data-contact-form]')).toBeHidden();
        await expect(page.locator('[data-contact-thanks], #contact-sent')).toHaveCount(0);
        const email = page.locator('#contact').getByRole('link', { name: 'stalemate.punk@gmail.com', exact: true });
        await expect(email).toHaveCount(1);
        await expect(email).toBeVisible();
        await expect(email).toHaveAttribute('href', 'mailto:stalemate.punk@gmail.com');
        expect(tapHeight(await email.boundingBox())).toBeGreaterThanOrEqual(44);
        await expect(page.locator('#contact').getByRole('link', { name: 'Facebook' })).toBeVisible();
    });
});

test('a delayed clipboard denial cannot restore a private draft after an edit', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: () => new Promise((_, reject) => { window.denyCopy = reject; }) }
    }));
    await page.goto('/#contact');
    await fillDraft(page);
    await page.locator('[data-contact-copy]').click();
    const message = page.locator('#contact-message');
    await message.fill('Corrected booking details');
    await page.evaluate(() => window.denyCopy(new Error('denied')));
    await expect(message).toBeFocused();
    await expect(page.locator('[data-contact-copy-fallback]')).toBeHidden();
    await expect(page.locator('#contact-copy-text')).toHaveValue('');
    await expect(page.locator('[data-contact-status]')).toHaveText('');
});

test('optional show details preserve a fan message and stay inside the draft body', async ({ page }) => {
    await isolateDraftActions(page, false);
    await page.setViewportSize({ width: 390, height: 844 });
    const leaks = [];
    page.on('request', request => {
        if ((request.url() + request.postData()).includes('DemoHall')) leaks.push(request.method());
    });
    await page.goto('/#contact');
    await fillDraft(page);
    const summary = page.locator('.show-details summary');
    await summary.press('Enter');
    await page.getByLabel('Venue', { exact: true }).fill('DemoHall & guests?bcc=no');
    await page.getByLabel('Date or date range').fill('May 1–3');
    await page.getByLabel('City', { exact: true }).fill('   ');
    await summary.click();
    await expect(summary).toContainText('2 included');
    await expect(page.getByLabel('Message', { exact: true })).toHaveValue(values.message);
    await page.getByRole('button', { name: 'Open email draft' }).click();
    const url = new URL(await page.evaluate(() => window.openedDrafts[0]));
    expect([...url.searchParams.keys()]).toEqual(['subject', 'body']);
    expect(url.searchParams.get('body')).toBe(('Venue: DemoHall & guests?bcc=no\nDate: May 1–3\n\n' + expectedBody).replaceAll('\n', '\r\n'));
    await page.getByRole('button', { name: 'Copy draft' }).click();
    expect(await page.evaluate(() => window.copiedDrafts[0])).toContain(url.searchParams.get('body').replaceAll('\r\n', '\n'));
    expect(leaks).toEqual([]);
});

test('correcting show details clears a previously selected manual draft', async ({ page }) => {
    await isolateDraftActions(page, true);
    await page.goto('/#contact');
    await fillDraft(page);
    await page.locator('.show-details summary').click();
    const venue = page.getByLabel('Venue', { exact: true });
    await venue.fill('Old Hall');
    await page.getByRole('button', { name: 'Copy draft' }).click();
    await expect(page.locator('#contact-copy-text')).toBeVisible();
    await venue.fill('New Hall');
    await expect(page.locator('#contact-copy-text')).toHaveValue('');
    await expect(page.locator('#contact-copy-text')).toBeHidden();
});
