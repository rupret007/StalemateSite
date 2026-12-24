/* Shared on-site audio player (same-origin AAC under play/stalemate/). Honors stalemate.music. */
(function (global) {
    'use strict';

    var TRACKS = Object.freeze({
        manic: { file: 'manic.m4a', title: 'Manic' },
        andrea: { file: 'andrea.m4a', title: 'Andrea' },
        'only-been-18': { file: 'only-been-18.m4a', title: 'It\u2019s Only Been 18' }
    });

    var LOAD_DEADLINE_MS = 10000;
    var PLAYBACK_CONFIRMATION_SECONDS = 0.15;
    var audio = null;
    var currentId = null;
    var bound = false;
    var statusEl = null;
    var musicOffStatus = null;
    var loadAttempt = null;
    var rowStatusCount = 0;
    var playButtonNames = new WeakMap();

    function pref() {
        return global.StalemateMusicPref;
    }

    function musicOn() {
        var p = pref();
        if (!p) return true;
        return typeof p.canPlayOnDemand === 'function' ? p.canPlayOnDemand() : p.isOn();
    }

    function mediaRoot() {
        var site = global.StalemateSite;
        if (site && site.join && site.currentBase) {
            return site.join(site.currentBase(), 'play/stalemate/');
        }
        return '/play/stalemate/';
    }

    function trackSrc(id) {
        var track = TRACKS[id];
        if (!track) return '';
        return mediaRoot() + track.file;
    }

    function getStatusEl() {
        if (!statusEl && global.document) {
            statusEl = global.document.getElementById('stalemate-site-play-status');
            if (!statusEl) {
                statusEl = global.document.createElement('p');
                statusEl.id = 'stalemate-site-play-status';
                statusEl.setAttribute('role', 'status');
                statusEl.setAttribute('aria-live', 'polite');
                statusEl.hidden = true;
                global.document.body.appendChild(statusEl);
            }
        }
        return statusEl;
    }

    function getRowStatus(button) {
        if (!button || !global.document) return getStatusEl();
        var row = button.closest ? button.closest('[data-listen-track], figcaption') : null;
        if (!row) return getStatusEl();
        var el = row.querySelector('[data-site-play-status]');
        if (!el) {
            el = global.document.createElement('p');
            el.setAttribute('data-site-play-status', '');
            el.setAttribute('role', 'status');
            el.id = 'stalemate-site-play-status-' + (++rowStatusCount);
            el.hidden = true;
            row.appendChild(el);
            button.setAttribute('aria-describedby', el.id);
        }
        return el;
    }

    function clearMusicOffStatus() {
        if (!musicOffStatus) return;
        musicOffStatus.hidden = true;
        musicOffStatus.textContent = '';
        musicOffStatus = null;
    }

    function showMusicOffStatus(button) {
        clearMusicOffStatus();
        var el = getRowStatus(button);
        if (!el) return;
        el.textContent = 'Site music is off. Turn it on with the Music toggle.';
        el.hidden = false;
        musicOffStatus = el;
        if (button) el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }

    function getAudio() {
        if (!audio && global.document) {
            audio = global.document.createElement('audio');
            audio.preload = 'none';
            audio.setAttribute('playsinline', '');
            audio.id = 'stalemate-site-player';
            audio.setAttribute('data-site-on-demand', '');
            audio.setAttribute('data-stalemate-site-audio', '');
            global.document.body.appendChild(audio);
            audio.addEventListener('play', syncButtons);
            audio.addEventListener('pause', syncButtons);
            audio.addEventListener('ended', syncButtons);
        }
        return audio;
    }

    function playing() {
        if (!audio) return false;
        return !audio.paused && !audio.ended;
    }

    function clearLoadAttempt() {
        if (!loadAttempt) return;
        var attempt = loadAttempt;
        loadAttempt = null;
        global.clearTimeout(attempt.timer);
        attempt.el.removeEventListener('error', attempt.onError);
        attempt.el.removeEventListener('timeupdate', attempt.onProgress);
        if (attempt.button) attempt.button.removeAttribute('aria-disabled');
        attempt.status.hidden = true;
        attempt.status.textContent = '';
    }

    function settleLoadFailure(message, button) {
        clearLoadAttempt();
        var el = getAudio();
        try { el.pause(); } catch (e) { /* */ }
        try {
            el.removeAttribute('src');
            el.load();
        } catch (e2) { /* */ }
        if (button) {
            var track = TRACKS[button.getAttribute('data-site-play')];
            button.textContent = 'Reload player';
            button.setAttribute('data-site-play-reload', 'true');
            if (!button.hasAttribute('data-site-play-command')) button.setAttribute('aria-label', track ? ('Reload ' + track.title + ' here') : 'Reload player');
            button.removeAttribute('aria-disabled');
            if (!button.hasAttribute('data-site-play-command')) button.setAttribute('aria-pressed', 'false');
        }
        var status = button ? getRowStatus(button) : getStatusEl();
        status.textContent = message;
        status.hidden = false;
    }

    function pauseSiteAudio() {
        if (!audio) {
            syncButtons();
            return;
        }
        if (loadAttempt) {
            clearLoadAttempt();
            try {
                audio.removeAttribute('src');
                audio.load();
            } catch (e) { /* */ }
        }
        try { audio.pause(); } catch (e2) { /* */ }
        syncButtons();
    }

    function resetLoadUi() {
        clearLoadAttempt();
        if (!global.document) return;
        global.document.querySelectorAll('[data-site-play]').forEach(function (button) {
            button.removeAttribute('data-site-play-reload');
            button.removeAttribute('aria-disabled');
            var label = button.getAttribute('data-site-play-label');
            if (label) button.textContent = label;
        });
        global.document.querySelectorAll('[data-site-play-status], #stalemate-site-play-status').forEach(function (el) {
            el.hidden = true;
            el.textContent = '';
        });
    }

    function beginLoadWatch(id, button) {
        clearLoadAttempt();
        var el = getAudio();
        var status = button ? getRowStatus(button) : getStatusEl();
        if (button) {
            if (!playButtonNames.has(button)) playButtonNames.set(button, button.getAttribute('aria-label'));
            button.setAttribute('aria-disabled', 'true');
            button.textContent = 'Opening\u2026';
            if (!button.hasAttribute('data-site-play-command')) button.setAttribute('aria-label', 'Opening ' + (TRACKS[id] ? TRACKS[id].title : 'track'));
        }
        status.hidden = false;
        status.textContent = 'Opening the player. You can also use the streaming links.';

        var token = {
            button: button,
            status: status,
            el: el,
            timer: null,
            onError: null,
            onProgress: null,
            startSeconds: el.currentTime
        };
        loadAttempt = token;

        token.onError = function () {
            if (loadAttempt !== token) return;
            settleLoadFailure('The track could not be opened. Reload it or use the streaming links.', button);
        };
        // WebKit can advance the media clock on resume without resolving play().
        token.onProgress = function () {
            if (loadAttempt === token && !el.paused && !el.ended && !el.seeking &&
                    el.currentSrc && el.currentSrc === el.src &&
                    el.currentTime >= token.startSeconds + PLAYBACK_CONFIRMATION_SECONDS) {
                clearLoadAttempt();
                syncButtons();
            }
        };
        token.timer = global.setTimeout(function () {
            if (loadAttempt !== token) return;
            settleLoadFailure('The track is taking longer than expected. Reload it or use the streaming links.', button);
        }, LOAD_DEADLINE_MS);

        el.addEventListener('error', token.onError);
        el.addEventListener('timeupdate', token.onProgress);
        syncButtons();
    }

    function syncButtons() {
        if (!global.document) return;
        global.document.querySelectorAll('[data-site-play]').forEach(function (button) {
            if (button.getAttribute('data-site-play-reload') === 'true') {
                if (!button.hasAttribute('data-site-play-command')) button.setAttribute('aria-pressed', 'false');
                return;
            }
            if (button.getAttribute('aria-disabled') === 'true') return;
            if (playButtonNames.has(button)) {
                var name = playButtonNames.get(button);
                if (name === null) button.removeAttribute('aria-label');
                else button.setAttribute('aria-label', name);
            }
            var id = button.getAttribute('data-site-play');
            var active = playing() && currentId === id;
            if (!button.hasAttribute('data-site-play-command')) button.setAttribute('aria-pressed', active ? 'true' : 'false');
            var label = button.getAttribute('data-site-play-label');
            if (label) {
                var pauseLabel = button.getAttribute('data-site-pause-label');
                button.textContent = active ? (pauseLabel || label.replace(/^▶\s*/, '\u275a\u275a ')) : label;
            }
        });
    }

    function pauseOthers() {
        if (!global.document) return;
        global.document.querySelectorAll('audio, video').forEach(function (el) {
            if (el === getAudio()) return;
            try { el.pause(); } catch (e) { /* */ }
        });
    }

    function play(id, button) {
        var track = TRACKS[id];
        if (!track) return Promise.resolve();
        if (!musicOn()) {
            showMusicOffStatus(button);
            syncButtons();
            return Promise.resolve();
        }
        var el = getAudio();
        var src = trackSrc(id);
        pauseOthers();
        var needsLoad = currentId !== id || el.getAttribute('src') !== src;
        if (needsLoad) {
            el.src = src;
            currentId = id;
        }
        beginLoadWatch(id, button || null);
        el.setAttribute('aria-label', track.title);
        var attempt = loadAttempt;
        return el.play().then(function () {
            if (attempt && loadAttempt === attempt) clearLoadAttempt();
            syncButtons();
        }).catch(function () {
            if (attempt && loadAttempt === attempt) {
                settleLoadFailure('The track could not be opened. Reload it or use the streaming links.', attempt.button);
            }
            return undefined;
        });
    }

    function toggle(id, button) {
        if (playing() && currentId === id) {
            clearLoadAttempt();
            getAudio().pause();
            syncButtons();
            return Promise.resolve();
        }
        return play(id, button);
    }

    function bind() {
        if (!global.document || bound) return;
        bound = true;
        global.document.addEventListener('click', function (event) {
            var button = event.target && event.target.closest ? event.target.closest('[data-site-play]') : null;
            if (!button || button.tagName !== 'BUTTON') return;
            event.preventDefault();
            var id = button.getAttribute('data-site-play');
            if (!musicOn()) {
                showMusicOffStatus(button);
                syncButtons();
                return;
            }
            if (button.getAttribute('aria-disabled') === 'true') return;
            if (button.getAttribute('data-site-play-reload') === 'true') {
                button.removeAttribute('data-site-play-reload');
                var label = button.getAttribute('data-site-play-label');
                if (label) button.textContent = label;
                toggle(id, button);
                return;
            }
            toggle(id, button);
        });
        global.addEventListener('stalemate-music-change', function (event) {
            if (event.detail && !event.detail.on) pauseSiteAudio();
            else {
                clearMusicOffStatus();
                syncButtons();
            }
        });
        global.document.addEventListener('play', function (event) {
            if (event.target !== audio) pauseSiteAudio();
        }, true);
        global.addEventListener('pagehide', function () {
            clearMusicOffStatus();
            clearLoadAttempt();
            if (audio) {
                try { audio.pause(); } catch (e) { /* */ }
            }
            resetLoadUi();
            syncButtons();
        });
        syncButtons();
        global.document.querySelectorAll('button[data-site-play][hidden]').forEach(function (button) {
            if (TRACKS[button.getAttribute('data-site-play')]) button.hidden = false;
        });
    }

    function init() {
        bind();
    }

    global.StalemateSitePlayer = Object.freeze({
        TRACKS: TRACKS,
        trackSrc: trackSrc,
        play: function (id) { return play(id, null); },
        toggle: function (id) { return toggle(id, null); },
        currentId: function () { return currentId; },
        init: init
    });

    if (global.document) {
        if (global.document.readyState === 'loading') {
            global.document.addEventListener('DOMContentLoaded', init);
        } else {
            init();
        }
    }
}(typeof globalThis === 'undefined' ? window : globalThis));
