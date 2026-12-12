/* Prepare email locally. This form never submits to a server. */
(function () {
    'use strict';
    const form = document.querySelector('[data-contact-form]');
    if (!form) return;

    const name = form.querySelector('#contact-name');
    const email = form.querySelector('#contact-email');
    const message = form.querySelector('#contact-message');
    const copy = form.querySelector('[data-contact-copy]');
    const status = form.querySelector('[data-contact-status]');
    const fallback = form.querySelector('[data-contact-copy-fallback]');
    const copyText = form.querySelector('#contact-copy-text');
    const recipient = 'stalemate.punk@gmail.com';
    const subject = 'Stalemate booking or contact';

    function draftBody() {
        name.setCustomValidity(name.value.trim() ? '' : 'Enter your name.');
        message.setCustomValidity(message.value.trim() ? '' : 'Enter a message.');
        if (!form.reportValidity()) return null;
        return message.value.trim() + '\n\nFrom: ' + name.value.trim() + '\nEmail: ' + email.value.trim();
    }

    form.addEventListener('input', function (event) {
        if (event.target !== name && event.target !== email && event.target !== message) return;
        event.target.setCustomValidity('');
        fallback.hidden = true;
        copyText.value = '';
        status.textContent = '';
    });

    form.addEventListener('submit', function (event) {
        event.preventDefault();
        const body = draftBody();
        if (body === null) return;
        const fields = new URLSearchParams({ subject, body });
        const link = document.createElement('a');
        link.href = 'mailto:' + recipient + '?' + fields.toString().replace(/\+/g, '%20');
        status.textContent = 'Draft prepared. Send it from your email app. If it didn’t open, use Copy draft.';
        link.click();
    });

    copy.addEventListener('click', async function () {
        const body = draftBody();
        if (body === null) return;
        const draft = 'To: ' + recipient + '\nSubject: ' + subject + '\n\n' + body;
        try {
            await navigator.clipboard.writeText(draft);
            status.textContent = 'Draft copied. Paste it into your email app.';
        } catch {
            copyText.value = draft;
            fallback.hidden = false;
            copyText.focus();
            copyText.select();
            status.textContent = 'Copy the selected draft and paste it into your email app.';
        }
    });

    form.hidden = false;
}());
