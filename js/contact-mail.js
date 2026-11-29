/* Assemble the band inbox mailto without leaving a scrape-friendly href in HTML. */
(function () {
    'use strict';
    var email = document.querySelector('[data-contact-email]');
    var link = email && email.querySelector('[data-contact-mailto]');
    if (!link) return;
    var local = 'stalemate.punk';
    var host = ['gmail', 'com'].join('.');
    var addr = local + '@' + host;
    link.href = 'mailto:' + addr;
    link.textContent = addr;
    email.hidden = false;
}());
