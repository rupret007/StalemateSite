/* Thank-you state after FormSubmit redirect; keep _next aligned with the live origin. */
(function () {
    'use strict';
    var form = document.querySelector('[data-contact-form]');
    if (!form) return;

    var nextInput = form.querySelector('input[name="_next"]');
    if (nextInput) {
        var returnUrl = new URL(window.location.href);
        returnUrl.search = '?contact=sent';
        returnUrl.hash = '#contact';
        nextInput.value = returnUrl.href;
    }

    var textFields = form.querySelectorAll('[name="name"], [name="message"]');
    textFields.forEach(function (field) {
        field.addEventListener('input', function () {
            field.setCustomValidity('');
        });
    });

    form.addEventListener('submit', function (event) {
        for (var field of textFields) {
            if (field.value.trim()) continue;
            event.preventDefault();
            field.setCustomValidity(field.name === 'name' ? 'Enter your name.' : 'Enter a message.');
            field.reportValidity();
            return;
        }
    });

    var params = new URLSearchParams(window.location.search);
    if (params.get('contact') !== 'sent') return;

    var thanks = document.querySelector('[data-contact-thanks]');
    var panel = document.querySelector('[data-contact-panel]');
    if (thanks) thanks.hidden = false;
    if (panel) panel.hidden = true;
    if (thanks) {
        thanks.focus({ preventScroll: true });
        // Initial fragment navigation can focus the section after this deferred script runs.
        window.addEventListener('load', function () {
            if (document.activeElement === document.getElementById('contact')) {
                thanks.focus({ preventScroll: true });
            }
        }, { once: true });
    }
}());
