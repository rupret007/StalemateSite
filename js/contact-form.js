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


    // Keep personal text out of page URLs and persistent DOM links.
    function draftLink(recipient, subject, body) {
        const fields = new URLSearchParams({ subject, body: body.replace(/\r?\n/g, '\r\n') });
        return 'mailto:' + recipient + '?' + fields.toString().replace(/\+/g, '%20');
    }

    function downloadDraft(text, status) {
        try {
            const file = new Blob([text], { type: 'text/plain;charset=utf-8' });
            const url = URL.createObjectURL(file);
            // Give the browser time to hand the file to its download manager.
            setTimeout(() => URL.revokeObjectURL(url), 60000);
            const link = document.createElement('a');
            link.href = url;
            link.download = 'stalemate-inquiry.txt';
            link.click();
            status.textContent = 'Check Downloads for your draft. Nothing was sent.';
        } catch {
            status.textContent = 'Download unavailable. Use Copy draft instead.';
        }
    }

    function fullDraft(body) {
        return 'To: ' + recipient + '\nSubject: ' + subject + '\n\n' + body;
    }

    form.querySelector('[data-download-draft]')?.addEventListener('click', () => {
        retireCopy();
        const body = draftBody();
        if (body !== null) downloadDraft(fullDraft(body), status);
    });

    let revision = 0;
    let copyTimer;
    function retireCopy() {
        revision++;
        clearTimeout(copyTimer);
        copy.removeAttribute('aria-disabled');
        fallback.hidden = true;
        copyText.value = '';
        status.textContent = '';
    }
    window.addEventListener('pagehide', retireCopy);

    function draftBody() {
        name.setCustomValidity(name.value.trim() ? '' : 'Enter your name.');
        message.setCustomValidity(message.value.trim() ? '' : 'Enter a message.');
        if (!form.reportValidity()) return null;
        const details = [];
        for (const field of form.querySelectorAll('[data-show-field]')) {
            const value = field.value.trim();
            if (value) details.push(field.dataset.showField + ': ' + value);
        }
        const intro = details.length ? details.join('\n') + '\n\n' : '';
        return intro + message.value.trim() + '\n\nFrom: ' + name.value.trim() + '\nEmail: ' + email.value.trim();
    }

    form.addEventListener('input', function (event) {
        if (event.target.matches('[data-show-field]')) {
            const count = [...form.querySelectorAll('[data-show-field]')].filter(field => field.value.trim()).length;
            form.querySelector('.show-details summary').textContent = count
                ? 'Show details (' + count + ' included)' : 'Add show details (optional)';
        } else if (event.target !== name && event.target !== email && event.target !== message) return;
        retireCopy();
        event.target.setCustomValidity('');
    });

    form.addEventListener('submit', function (event) {
        event.preventDefault();
        retireCopy();
        const body = draftBody();
        if (body === null) return;
        const href = draftLink(recipient, subject, body);
        // Conservative handoff budget. Mail apps have different limits.
        if (href.length > 1800) {
            status.textContent = 'Long draft. Use Copy draft or Download .txt to keep every line, then paste it into your email app.';
            copy.focus();
            return;
        }
        const link = document.createElement('a');
        link.href = href;
        status.textContent = 'Draft prepared. Send it from your email app. If it didn’t open, use Copy draft.';
        link.click();
    });

    copy.addEventListener('click', async function () {
        if (copy.hasAttribute('aria-disabled')) return;
        const body = draftBody();
        if (body === null) return;
        const attempt = ++revision;
        const focus = document.activeElement;
        const draft = fullDraft(body);
        function manualCopy() {
            if (attempt !== revision) return;
            retireCopy();
            copyText.value = draft;
            fallback.hidden = false;
            status.textContent = 'Select the draft below and copy it into your email app.';
            if (document.activeElement === focus && !window.getSelection()?.toString()) {
                copyText.focus();
                copyText.select();
                status.textContent = 'Copy the selected draft and paste it into your email app.';
            }
        }
        copy.setAttribute('aria-disabled', 'true');
        status.textContent = 'Copying draft…';
        copyTimer = setTimeout(manualCopy, 4000);
        try {
            await navigator.clipboard.writeText(draft);
            if (attempt !== revision) return;
            retireCopy();
            status.textContent = 'Draft copied. Paste it into your email app.';
        } catch {
            manualCopy();
        }
    });

    form.hidden = false;
}());
