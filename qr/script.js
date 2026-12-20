/* Stalemate QR landing: cue Manic, count the scan. */
(function () {
    'use strict';

    function countScan() {
        var gc = window.goatcounter;
        if (gc && typeof gc.count === 'function') {
            gc.count({ path: 'qr-scan', title: 'QR keychain scan', event: true });
            return true;
        }
        return false;
    }

    function init() {
        var audio = document.querySelector('[data-qr-audio]');
        var button = document.querySelector('[data-qr-play]');
        var status = document.querySelector('[data-qr-status]');
        if (!audio || !button) return;
        var failed = false;
        var generation = 0;
        var scanTimer = null;
        var pref = window.StalemateMusicPref;

        function render() {
            var playing = !audio.paused && !audio.ended && !audio.error;
            button.textContent = playing ? '❚❚ Pause Manic' : (failed || audio.error ? '↻ Retry Manic' : '▶ Play Manic');
            button.setAttribute('aria-pressed', playing ? 'true' : 'false');
        }

        function showFailure(event) {
            if (!status || !failed) return;
            if (pref && !pref.isOn()) {
                status.textContent = 'Music is off. Turn it on, then retry Manic.';
                return;
            }
            if (event && event.type === 'online') {
                status.textContent = 'Connection may be back. Tap Retry Manic to listen.';
                return;
            }
            status.textContent = window.navigator.onLine === false
                ? 'You may be offline. Reconnect, then retry Manic.'
                : 'Can’t load Manic. Check your connection, then retry.';
        }
        window.addEventListener('offline', showFailure);
        window.addEventListener('online', showFailure);

        function loadFailed() {
            failed = true;
            showFailure();
            render();
        }

        function start(userInitiated) {
            var request = ++generation;
            function rejected(error) {
                var errorName = error && error.name;
                if (request !== generation || errorName === 'AbortError') return;
                if (!audio.error && errorName === 'NotAllowedError') {
                    if (status) status.textContent = userInitiated ? 'Playback was blocked. Try Play Manic again.' : 'Press Play Manic to listen.';
                    render();
                } else loadFailed();
            }
            try {
                // Omit the source on a muted landing. WebKit may fetch it even with preload="none".
                if (!audio.hasAttribute('src')) audio.src = audio.dataset.src;
                // Reset a failed resource only from the retry tap, preserving the
                // gesture for play() and avoiding automatic network retry loops.
                if (userInitiated && (failed || audio.error)) audio.load();
                failed = false;
                render();
                var attempt = audio.play();
                if (attempt && typeof attempt.catch === 'function') attempt.catch(rejected);
            } catch (error) {
                rejected(error);
            }
        }

        button.addEventListener('click', function () {
            if (!audio.paused && !audio.ended && !audio.error) {
                generation += 1;
                audio.pause();
                return;
            }
            if (pref && !pref.isOn()) {
                if (status) status.textContent = 'Music is off. Turn it on, then press Play.';
                return;
            }
            if (status) status.textContent = '';
            start(true);
        });
        audio.addEventListener('play', render);
        audio.addEventListener('pause', render);
        const more = document.querySelector('[data-qr-more]');
        audio.addEventListener('ended', function () {
            render();
            if (more) {
                more.href = '../#andrea';
                more.textContent = 'Next: Andrea →';
            }
        });
        audio.addEventListener('playing', function () {
            if (more) {
                more.href = '../#listen';
                more.textContent = 'More tracks';
            }
            failed = false;
            if (status) status.textContent = '';
            render();
        });
        audio.addEventListener('error', function () { generation += 1; loadFailed(); });

        if (pref) {
            window.addEventListener('stalemate-music-change', function (event) {
                showFailure();
                if (event.detail && !event.detail.on) {
                    generation += 1;
                    audio.pause();
                    render();
                }
            });
        }

        function stopScanRetry() {
            if (scanTimer === null) return;
            window.clearInterval(scanTimer);
            scanTimer = null;
        }

        window.addEventListener('pagehide', function () {
            stopScanRetry();
            generation += 1;
            audio.pause();
            render();
        });
        audio.controls = false;
        button.hidden = false;

        var performance = window.performance;
        var navigation = performance && typeof performance.getEntriesByType === 'function'
            ? performance.getEntriesByType('navigation')[0] : null;
        var freshLanding = !navigation || navigation.type === 'navigate';
        var musicAllowed = !pref || pref.isOn();
        // Reload and history return should stay quiet, including on WebKit
        // where attaching a source can fetch media even with preload="none".
        if (freshLanding && musicAllowed) {
            // Warm only the front-loaded index when autoplay is blocked. Respect Data Saver.
            if (!window.navigator.connection?.saveData) audio.preload = 'metadata';
            start();
        }

        if (freshLanding && !countScan()) {
            var tries = 0;
            scanTimer = window.setInterval(function () {
                tries += 1;
                if (countScan() || tries > 20) stopScanRetry();
            }, 500);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
}());
