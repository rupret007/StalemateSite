/* Remember explicit music choices. Arcade background music defaults to off. */
(function (global) {
    'use strict';

    var KEY = 'stalemate.music';
    var SITE_AUDIO_SELECTOR = '#stalemate-site-player, [data-stalemate-site-audio], [data-qr-audio]';
    var arcade = global.location && /(?:^|\/)play(?:\/|$)/.test(global.location.pathname);
    var playPatched = false;
    var temporaryPreference = null;

    function readChoice() {
        if (temporaryPreference !== null) return temporaryPreference;
        try {
            var value = global.localStorage.getItem(KEY);
            return value === 'on' || value === 'off' ? value : null;
        } catch (e) {
            return null;
        }
    }

    function read() {
        return readChoice() || (arcade ? 'off' : 'on');
    }

    // Selecting a specific band track is distinct from enabling background music.
    function canPlayOnDemand() {
        return readChoice() !== 'off';
    }

    function write(next) {
        var value = next === 'off' ? 'off' : 'on';
        try {
            global.localStorage.setItem(KEY, value);
            temporaryPreference = null;
        } catch (e) {
            // Storage may be unavailable even when existing values can be read.
            temporaryPreference = value;
        }
    }

    function isOn() {
        return read() === 'on';
    }

    function syncDocument() {
        if (global.document && global.document.documentElement) {
            global.document.documentElement.dataset.stalemateMusicPref = read();
        }
    }

    function isSiteBackgroundMedia(el) {
        if (!el || !el.matches) return false;
        return el.matches(SITE_AUDIO_SELECTOR);
    }

    function pauseSiteBackgroundMedia() {
        if (!global.document) return;
        global.document.querySelectorAll(SITE_AUDIO_SELECTOR).forEach(function (el) {
            try { el.pause(); } catch (e) { /* */ }
        });
    }

    function patchSiteAutoplay() {
        if (playPatched || !global.HTMLMediaElement) return;
        playPatched = true;
        var nativePlay = global.HTMLMediaElement.prototype.play;
        global.HTMLMediaElement.prototype.play = function patchedPlay() {
            if (!isOn() && isSiteBackgroundMedia(this) &&
                !(this.hasAttribute('data-site-on-demand') && canPlayOnDemand())) {
                try { this.pause(); } catch (e) { /* */ }
                return Promise.resolve();
            }
            return nativePlay.apply(this, arguments);
        };
    }

    function renderToggle(button) {
        var on = isOn();
        button.setAttribute('aria-pressed', on ? 'true' : 'false');
        button.textContent = on ? 'Music on' : 'Music off';
    }

    function bindToggle(button) {
        if (button.dataset.musicToggleBound === '1') return;
        button.dataset.musicToggleBound = '1';
        renderToggle(button);
        button.addEventListener('click', function () {
            write(isOn() ? 'off' : 'on');
            syncDocument();
            renderToggle(button);
            if (!isOn()) pauseSiteBackgroundMedia();
            global.dispatchEvent(new CustomEvent('stalemate-music-change', { detail: { on: isOn() } }));
        });
        button.hidden = false;
    }

    function init() {
        patchSiteAutoplay();
        syncDocument();
        if (!isOn()) pauseSiteBackgroundMedia();
        if (!global.document) return;
        global.document.querySelectorAll('[data-music-toggle]').forEach(bindToggle);
        global.addEventListener('storage', function (event) {
            if (event.key !== KEY && event.key !== null) return;
            temporaryPreference = null;
            syncDocument();
            global.document.querySelectorAll('[data-music-toggle]').forEach(renderToggle);
            if (!isOn()) pauseSiteBackgroundMedia();
            global.dispatchEvent(new CustomEvent('stalemate-music-change', { detail: { on: isOn() } }));
        });
        global.addEventListener('stalemate-music-change', function () {
            syncDocument();
            global.document.querySelectorAll('[data-music-toggle]').forEach(renderToggle);
            if (!isOn()) pauseSiteBackgroundMedia();
        });
    }

    function bindToggles() {
        if (!global.document) return;
        global.document.querySelectorAll('[data-music-toggle]').forEach(bindToggle);
    }

    global.StalemateMusicPref = Object.freeze({
        KEY: KEY,
        read: read,
        write: write,
        isOn: isOn,
        canPlayOnDemand: canPlayOnDemand,
        pauseAllMedia: pauseSiteBackgroundMedia,
        bindToggles: bindToggles,
        init: init
    });

    patchSiteAutoplay();
    syncDocument();

    if (global.document) {
        if (global.document.readyState === 'loading') {
            global.document.addEventListener('DOMContentLoaded', init);
        } else {
            init();
        }
    }
}(typeof globalThis === 'undefined' ? window : globalThis));
