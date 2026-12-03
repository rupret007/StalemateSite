/* /play/ music toggle chrome — injected by scripts/sync-turdanoid.sh */
(function () {
    'use strict';
    var pref = window.StalemateMusicPref;
    if (!pref) return;

    function coordinateHubMusic() {
        var suite = window.Suite;
        if (!document.querySelector('body[data-arcade-game="hub"] .sm-listen') ||
            !suite || typeof suite.setMusicGameBlocked !== 'function') return;

        function siteTrackActive() {
            var audio = document.getElementById('stalemate-site-player');
            return Boolean(audio && !audio.paused && !audio.ended);
        }

        function pauseSiteTrack() {
            var player = window.StalemateSitePlayer;
            if (player && siteTrackActive()) player.toggle(player.currentId());
        }

        suite.setMusicGameBlocked(siteTrackActive);
        // The Arcade playlist's detached audio element is outside the site
        // player's document media controls.
        document.addEventListener('play', function (event) {
            if (event.target.id === 'stalemate-site-player') suite.setMusicGameBlocked(siteTrackActive);
        }, true);
        document.addEventListener('click', function (event) {
            if (event.target.closest?.('#suite-music-next, #suite-music-retry')) pauseSiteTrack();
        }, true);
        document.addEventListener('change', function (event) {
            if (event.target.id === 'suite-song-select') pauseSiteTrack();
        }, true);
    }

    function ensureToggle() {
        coordinateHubMusic();
        if (document.getElementById('suite-music-toggle')) {
            var menuToggle = document.querySelector('body[data-arcade-game="turdtris"] #musicToggle');
            if (menuToggle) menuToggle.remove();
            return;
        }
        if (document.querySelector('[data-music-toggle]')) return;
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'stalemate-music-toggle';
        btn.setAttribute('data-music-toggle', '');
        btn.setAttribute('aria-label', 'Site music on or off');
        var slot = document.querySelector('[data-suite-music-slot]');
        (slot || document.body).appendChild(btn);
        pref.bindToggles();
    }

    // The earlier Suite script mounts its own music control on DOMContentLoaded.
    if (document.readyState === 'complete') {
        ensureToggle();
    } else {
        document.addEventListener('DOMContentLoaded', ensureToggle, { once: true });
    }
}());
