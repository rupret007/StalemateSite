import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const html = readFileSync('index.html', 'utf8');
const source = readFileSync('js/contact-form.js', 'utf8');
const formHtml = html.match(/<form[^>]*data-contact-form[^>]*>[\s\S]*?<\/form>/)[0];

describe('local contact draft', () => {
    beforeEach(() => { document.body.innerHTML = formHtml; });
    afterEach(() => {
        vi.restoreAllMocks();
        Reflect.deleteProperty(window.navigator, 'clipboard');
        document.body.replaceChildren();
    });

    function setup() {
        window.eval(source);
        const form = document.querySelector('[data-contact-form]');
        const name = form.querySelector('#contact-name');
        const email = form.querySelector('#contact-email');
        const message = form.querySelector('#contact-message');
        name.value = 'Test & Fan';
        email.value = 'fan+booking@example.invalid';
        message.value = 'Venue? Downtown\n50% & more';
        return { form, name, email, message };
    }

    it('prepares one editable mailto draft without navigating or serializing form fields', () => {
        const click = vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        const { form, name, email, message } = setup();
        expect(form.hidden).toBe(false);
        expect(form.getAttribute('method')).toBe('dialog');
        expect(new FormData(form).entries().next().done).toBe(true);
        const submit = new Event('submit', { bubbles: true, cancelable: true });
        form.dispatchEvent(submit);
        expect(submit.defaultPrevented).toBe(true);
        expect(click).toHaveBeenCalledOnce();
        const draft = new URL(click.mock.instances[0].href);
        expect(draft.protocol).toBe('mailto:');
        expect(draft.pathname).toBe('stalemate.punk@gmail.com');
        expect([...draft.searchParams.keys()]).toEqual(['subject', 'body']);
        expect(draft.searchParams.get('body')).toBe(
            'Venue? Downtown\r\n50% & more\r\n\r\nFrom: Test & Fan\r\nEmail: fan+booking@example.invalid'
        );
        expect([name.value, email.value, message.value]).toEqual(['Test & Fan', 'fan+booking@example.invalid', 'Venue? Downtown\n50% & more']);
        expect(form.querySelector('[role="status"]').textContent).toContain('Draft prepared');
    });

    it('keeps whitespace-only fields local until they are corrected', () => {
        const click = vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        const { form, name, message } = setup();
        name.value = ' ';
        message.value = ' \n ';
        form.dispatchEvent(new Event('submit', { cancelable: true }));
        expect([name.validationMessage, message.validationMessage]).toEqual(['Enter your name.', 'Enter a message.']);
        expect(click).not.toHaveBeenCalled();
        name.value = 'Fan';
        name.dispatchEvent(new Event('input', { bubbles: true }));
        message.value = 'Booking';
        message.dispatchEvent(new Event('input', { bubbles: true }));
        form.dispatchEvent(new Event('submit', { cancelable: true }));
        expect(click).toHaveBeenCalledOnce();
    });

    it('shows and selects a complete manual draft if copying is unavailable', async () => {
        Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: {
            writeText: vi.fn().mockRejectedValue(new Error('clipboard unavailable'))
        } });
        const { form, message } = setup();
        form.querySelector('[data-contact-copy]').click();
        await Promise.resolve();
        const copy = form.querySelector('#contact-copy-text');
        expect(copy.parentElement.hidden).toBe(false);
        expect(document.activeElement).toBe(copy);
        expect(copy.selectionEnd).toBe(copy.value.length);
        expect(copy.value).toContain('To: stalemate.punk@gmail.com\nSubject: Stalemate booking or contact');
        expect(copy.value).toContain(message.value);
        message.value = 'Updated booking';
        message.dispatchEvent(new Event('input', { bubbles: true }));
        expect(copy.parentElement.hidden).toBe(true);
        expect(copy.value).toBe('');
    });
});
