(function () {
    'use strict';
    var engine = window.KaraokeEngine, current = null;
    function base(path) { return window.StalemateSite && window.StalemateSite.join ? window.StalemateSite.join(window.StalemateSite.currentBase(), path) : path; }
    function init(button) {
        var id = button.dataset.karaokeOpen, panel = document.getElementById(id + '-sing-along');
        var audio = new Audio(); audio.preload = 'none'; audio.setAttribute('playsinline', ''); document.body.appendChild(audio);
        var data, entries, ball, rows = [], active = -1, activeWord = -1, off = false, peek = {}, wake, frame, instrument = false, wantsPlay = false;
        function release() { if (wake) { wake.release().catch(function () {}); wake = null; } }
        function lock() { if (navigator.wakeLock && document.visibilityState === 'visible') navigator.wakeLock.request('screen').then(function (w) { if (audio.paused) w.release(); else wake = w; }).catch(function () {}); }
        function stop() { wantsPlay = false; audio.pause(); release(); }
        function renderLine(index) {
            var row = rows[index], entry = entries[index]; row.textContent = '';
            engine.words(entry.line).forEach(function (word, i) {
                var span = document.createElement('span'); span.className = 'karaoke__word'; span.textContent = word.w;
                if (off && !peek[index]) { span.classList.add('is-blank'); span.setAttribute('aria-label', 'blank'); }
                if (index === active && i <= activeWord) span.classList.add('is-sung');
                row.appendChild(span); row.appendChild(document.createTextNode(' '));
            });
        }
        var reduced = matchMedia('(prefers-reduced-motion: reduce)');
        function moveBall(cue) {
            ball.hidden = !cue.sounding;
            var word = ball.parentElement;
            var next = word.nextElementSibling;
            var t = cue.hop;
            if (!cue.sounding || reduced.matches || !next || !t || next.offsetTop !== word.offsetTop) {
                ball.style.transform = '';
                return;
            }
            var distance = next.offsetLeft - word.offsetLeft + (next.offsetWidth - word.offsetWidth) / 2;
            ball.style.transform = 'translate(-50%, 0) translate(' + distance * t + 'px,' + (-1.8 * t * (1 - t)) + 'em)';
        }
        function update(scroll, manualTime) {
            if (!data) return;
            var pos = engine.cueAt(entries, manualTime === undefined ? (audio.currentTime || 0) : manualTime);
            if (pos.line !== active) {
                if (active >= 0) {
                    rows[active].removeAttribute('aria-current');
                    rows[active].querySelectorAll('.is-sung').forEach(function (el) { el.classList.remove('is-sung'); });
                }
                active = pos.line; activeWord = -1; rows[active].setAttribute('aria-current', 'true');
                if (scroll && !panel.hidden) rows[active].scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
            }
            if (pos.word !== activeWord) {
                activeWord = pos.word;
                var words = rows[active].querySelectorAll('.karaoke__word');
                words.forEach(function (word, i) { word.classList.toggle('is-sung', i <= activeWord); });
                words[activeWord].appendChild(ball);
            }
            moveBall(pos);
        }
        function tick() { update(true); if (!audio.paused) frame = requestAnimationFrame(tick); }
        function source(path) { audio.src = base(path); }
        function build() {
            panel.innerHTML = '<div class="karaoke__head"><h4>Sing along: ' + data.title + '</h4><button type="button" class="karaoke__close" data-close aria-label="Close sing along">×</button></div><div class="karaoke__controls"><button class="button button--listen" type="button" data-play>Play</button><button class="button button--ghost" type="button" data-restart>Restart</button><button class="button button--hot" type="button" data-words aria-pressed="false">Words off</button></div><div class="karaoke__meta"><label>Audio <select data-source aria-label="Audio source"><option value="fullMix">Full mix</option></select></label><span class="karaoke__note">Full mix for now — instrumental coming</span><span class="karaoke__timing">Word timing</span></div><p class="karaoke__help">Tap a line to jump there. With words off, tap a line to peek.</p><p data-error role="status" hidden>Audio unavailable. Tap lines to follow along.</p><div class="karaoke__lyrics" role="region" aria-label="Lyrics" tabindex="0"></div>';
            if (data.timingStatus !== 'word-timed' && data.timingStatus !== 'synced') panel.querySelector('.karaoke__timing').textContent = 'Approximate timing';
            var lyrics = panel.querySelector('.karaoke__lyrics');
            entries = engine.recordedLines(data);
            entries.forEach(function (entry, index) {
                var row = document.createElement('button'); row.type = 'button'; row.className = 'karaoke__line' + (entry.line.backing ? ' karaoke__line--backing' : '') + (entry.section === 'Chorus' ? ' karaoke__line--chorus' : '');
                row.addEventListener('click', function () { if (off) { peek[index] = !peek[index]; renderLine(index); } try { audio.currentTime = entry.line.start; } catch (e) {} activeWord = -1; update(false, entry.line.start); });
                rows.push(row); renderLine(index); lyrics.appendChild(row);
            });
            ball = document.createElement('span'); ball.className = 'karaoke__ball'; ball.setAttribute('aria-hidden', 'true'); lyrics.appendChild(ball);
            panel.querySelector('[data-close]').onclick = function () { stop(); panel.hidden = true; button.setAttribute('aria-expanded', 'false'); button.focus(); };
            panel.querySelector('[data-play]').onclick = function () { if (!audio.paused) { stop(); return; } var pref = window.StalemateMusicPref; if (pref && typeof pref.canPlayOnDemand === 'function' && !pref.canPlayOnDemand()) { var message = panel.querySelector('[data-error]'); message.textContent = 'Site music is off. Turn it on with the Music toggle.'; message.hidden = false; return; } document.querySelectorAll('audio, video').forEach(function (el) { if (el !== audio) el.pause(); }); wantsPlay = true; audio.play().catch(function () { panel.querySelector('[data-error]').hidden = false; }); };
            panel.querySelector('[data-restart]').onclick = function () { audio.currentTime = 0; activeWord = -1; update(true); };
            panel.querySelector('[data-words]').onclick = function () { off = !off; peek = {}; this.setAttribute('aria-pressed', String(off)); this.textContent = off ? 'Words on' : 'Words off'; rows.forEach(function (_, i) { renderLine(i); }); activeWord = -1; update(false); };
            panel.querySelector('[data-source]').onchange = function () { var playing = !audio.paused, time = audio.currentTime; source(data.audio[this.value]); audio.currentTime = time; if (playing) audio.play().catch(function () { panel.querySelector('[data-error]').hidden = false; }); };
            source(data.audio.fullMix); update(false);
            if (button.dataset.instrumentalPresent === 'true') {
                instrument = true;
                var select = panel.querySelector('[data-source]'), option = document.createElement('option');
                option.value = 'instrumental'; option.textContent = 'Instrumental'; select.insertBefore(option, select.firstChild);
                select.value = 'instrumental'; source(data.audio.instrumental); panel.querySelector('.karaoke__note').hidden = true;
            }
        }
        audio.addEventListener('play', function () { panel.querySelector('[data-play]').textContent = 'Pause'; lock(); cancelAnimationFrame(frame); tick(); });
        audio.addEventListener('pause', function () { if (data) panel.querySelector('[data-play]').textContent = 'Play'; release(); cancelAnimationFrame(frame); });
        audio.addEventListener('seeked', function () { if (data && !audio.error) update(false); });
        audio.addEventListener('ended', function () { if (data) update(false); release(); });
        audio.addEventListener('error', function () { if (instrument && panel.querySelector('[data-source]').value === 'instrumental') { instrument = false; panel.querySelector('[data-source] option[value="instrumental"]').remove(); panel.querySelector('.karaoke__note').hidden = false; source(data.audio.fullMix); if (wantsPlay) audio.play().catch(function () { panel.querySelector('[data-error]').hidden = false; }); } else if (data) panel.querySelector('[data-error]').hidden = false; });
        document.addEventListener('visibilitychange', function () { if (document.hidden) release(); else if (!audio.paused) lock(); });
        window.addEventListener('pagehide', stop);
        window.addEventListener('stalemate-music-change', function (event) { if (event.detail && !event.detail.on) stop(); });
        button.addEventListener('click', function () {
            if (!panel.hidden) { panel.querySelector('[data-close]').click(); return; }
            panel.hidden = false; button.setAttribute('aria-expanded', 'true'); current = panel;
            if (data) { panel.scrollIntoView({ block: 'start', behavior: 'instant' }); panel.querySelector('[data-play]').focus({ preventScroll: true }); return; }
            panel.textContent = 'Loading lyrics...';
            fetch(base('assets/karaoke/' + id + '.json') + '?v=4a8fa74e9739ebd8').then(function (r) { if (!r.ok) throw Error('lyrics'); return r.json(); }).then(function (json) { if (engine.validate(json).length) throw Error('invalid lyrics'); data = json; build(); panel.scrollIntoView({ block: 'start', behavior: 'instant' }); panel.querySelector('[data-play]').focus({ preventScroll: true }); }).catch(function () { panel.textContent = 'Lyrics could not be loaded. Please try again.'; });
        });
        function openHash() { if (location.hash === '#' + id + '-sing-along' && panel.hidden) button.click(); }
        window.addEventListener('hashchange', openHash); openHash();
    }
    document.querySelectorAll('[data-karaoke-open]').forEach(init);
}());
