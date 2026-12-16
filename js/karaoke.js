(function () {
    'use strict';
    var engine = window.KaraokeEngine, current = null;
    function base(path) { return window.StalemateSite && window.StalemateSite.join ? window.StalemateSite.join(window.StalemateSite.currentBase(), path) : path; }
    function init(button) {
        var id = button.dataset.karaokeOpen, panel = document.getElementById(id + '-sing-along');
        var audio = new Audio(); audio.preload = 'none'; audio.setAttribute('playsinline', ''); audio.setAttribute('webkit-playsinline', ''); document.body.appendChild(audio);
        var data, entries, balls, rows = [], off = false, peek = {}, wake, wakeGeneration = 0, frame, instrument = false, wantsPlay = false, shownLine = -1, clockMedia = 0, clockPerf = 0;
        function release() { wakeGeneration++; if (wake) { var old = wake; wake = null; old.release().catch(function () {}); } }
        function lock() {
            release();
            if (!navigator.wakeLock || document.visibilityState !== 'visible') return;
            var generation = wakeGeneration;
            navigator.wakeLock.request('screen').then(function (sentinel) {
                if (generation !== wakeGeneration || audio.paused) { sentinel.release().catch(function () {}); return; }
                wake = sentinel;
                sentinel.addEventListener('release', function () { if (wake === sentinel) wake = null; });
            }).catch(function () {});
        }
        function stop() { wantsPlay = false; audio.pause(); release(); }
        function mediaNow() {
            var reported = audio.currentTime || 0;
            if (audio.paused || audio.ended) return reported;
            var now = performance.now();
            if (reported !== clockMedia) { clockMedia = reported; clockPerf = now; return reported; }
            var estimated = reported + (now - clockPerf) / 1000;
            if (estimated < reported || estimated - reported > .35) return reported;
            return estimated;
        }
        function renderLine(index) {
            var row = rows[index], entry = entries[index], harmony = engine.voiceOf(entry.line) === 'harmony';
            row.textContent = '';
            row.classList.toggle('karaoke__line--harmony', harmony);
            if (harmony) {
                var tag = document.createElement('span');
                tag.className = 'karaoke__voice'; tag.setAttribute('aria-hidden', 'true'); tag.textContent = 'Second voice';
                row.appendChild(tag);
            } else {
                var leadin = document.createElement('span');
                leadin.className = 'karaoke__leadin'; leadin.hidden = true; leadin.setAttribute('aria-hidden', 'true');
                for (var dot = 0; dot < 3; dot++) leadin.appendChild(document.createElement('i'));
                row.appendChild(leadin);
            }
            engine.words(entry.line).forEach(function (word) {
                var span = document.createElement('span'); span.className = 'karaoke__word';
                var parts = word.syllables && word.syllables.length ? word.syllables : [{ w: word.w }];
                parts.forEach(function (part) {
                    var syl = document.createElement('span'); syl.className = 'karaoke__syl'; syl.textContent = part.w;
                    span.appendChild(syl);
                });
                if (off && !peek[index]) { span.classList.add('is-blank'); span.setAttribute('aria-hidden', 'true'); }
                row.appendChild(span); row.appendChild(document.createTextNode(' '));
            });
            if (off && !peek[index]) row.setAttribute('aria-label', 'Line ' + (index + 1) + ', words hidden'); else row.removeAttribute('aria-label');
        }
        var reduced = matchMedia('(prefers-reduced-motion: reduce)');
        function nextAnchor(el) {
            var sibling = el.nextElementSibling;
            if (sibling && sibling.classList.contains('karaoke__syl')) return sibling;
            var word = el.parentElement, nextWord = word ? word.nextElementSibling : null;
            while (nextWord && !nextWord.classList.contains('karaoke__word')) nextWord = nextWord.nextElementSibling;
            return nextWord ? nextWord.querySelector('.karaoke__syl') : null;
        }
        function moveBall(ball, cue) {
            ball.hidden = !cue.sounding;
            var anchor = ball.parentElement;
            if (!cue.sounding || !anchor || reduced.matches) { ball.style.transform = ''; return; }
            var next = nextAnchor(anchor), hop = cue.hop;
            if (!next || !hop) { ball.style.transform = ''; return; }
            var from = anchor.getBoundingClientRect(), to = next.getBoundingClientRect();
            if (Math.round(from.top) !== Math.round(to.top)) { ball.style.transform = ''; return; }
            var distance = (to.left + to.width / 2) - (from.left + from.width / 2);
            ball.style.transform = 'translate(-50%, 0) translate(' + distance * hop + 'px,' + (-1.8 * hop * (1 - hop)) + 'em)';
        }
        function placeBall(ball, cue) {
            var word = rows[cue.line].querySelectorAll('.karaoke__word')[cue.word];
            if (!word) return;
            var syls = word.querySelectorAll('.karaoke__syl');
            var anchor = syls[cue.syl] || syls[0] || word;
            if (ball.parentElement !== anchor) anchor.appendChild(ball);
        }
        function update(scroll, manualTime) {
            if (!data) return;
            var time = manualTime === undefined ? mediaNow() : manualTime;
            var cues = engine.cuesAt(entries, time), sounding = {}, lead = cues[0];
            cues.forEach(function (cue) { if (cue.voice === 'lead') lead = cue; if (cue.sounding) sounding[cue.line] = cue; });
            var intro = engine.leadIn(entries, time), soundingHarmony = -1;
            cues.forEach(function (cue) { if (cue.sounding && cue.voice === 'harmony') soundingHarmony = cue.line; });
            var focus = lead && lead.sounding ? lead.line : (soundingHarmony >= 0 ? soundingHarmony : (intro && intro.active ? intro.line : (lead ? lead.line : 0)));
            rows.forEach(function (row, index) {
                var on = sounding[index];
                if (on) row.setAttribute('aria-current', 'true'); else row.removeAttribute('aria-current');
                row.classList.toggle('is-next', intro && intro.active && intro.line === index);
                row.querySelectorAll('.karaoke__word').forEach(function (word, wi) {
                    word.querySelectorAll('.karaoke__syl').forEach(function (syl, si) {
                        syl.classList.toggle('is-sung', !!(on && (wi < on.word || (wi === on.word && si <= on.syl))));
                    });
                });
                var dots = row.querySelector('.karaoke__leadin');
                if (dots) {
                    var show = intro && intro.active && intro.line === index;
                    dots.hidden = !show;
                    if (show) dots.querySelectorAll('i').forEach(function (dot, n) { dot.classList.toggle('is-lit', n < intro.lit); });
                }
            });
            cues.forEach(function (cue) {
                var ball = balls[cue.voice] || balls.lead;
                placeBall(ball, cue);
                moveBall(ball, cue);
            });
            var upcoming = -1;
            for (var i = 0; i < entries.length; i++) {
                if (engine.voiceOf(entries[i].line) === 'lead' && entries[i].line.start > time + .05) { upcoming = i; break; }
            }
            var preview = panel.querySelector('[data-preview]');
            if (preview) {
                if (upcoming < 0) preview.textContent = '';
                else {
                    var text = entries[upcoming].line.sungText || entries[upcoming].line.text;
                    preview.textContent = off && !peek[upcoming] ? engine.mask(text) : text;
                }
            }
            if (focus !== shownLine) {
                shownLine = focus;
                if (scroll && focus >= 0 && !panel.hidden) rows[focus].scrollIntoView({ block: 'nearest', behavior: reduced.matches ? 'auto' : 'smooth' });
            }
        }
        function tick() { update(true); if (!audio.paused) frame = requestAnimationFrame(tick); }
        function source(path) { audio.src = base(path); }
        function build() {
            panel.innerHTML = '<div class="karaoke__head"><h4></h4><button type="button" class="karaoke__close" data-close aria-label="Close sing along">×</button></div><div class="karaoke__controls"><button class="button button--listen" type="button" data-play>Play</button><button class="button button--ghost" type="button" data-restart>Restart</button><button class="button button--hot" type="button" data-words aria-pressed="false">Words off</button></div><div class="karaoke__meta"><label>Audio <select data-source aria-label="Audio source"><option value="fullMix">Full mix</option></select></label><span class="karaoke__note">Full mix for now — instrumental coming</span><span class="karaoke__timing">Word timing</span></div><p class="karaoke__preview"><span class="karaoke__preview-kicker">Next</span> <span data-preview></span></p><p class="karaoke__help">Tap a line to jump there. With words off, tap a line to peek. Dots count in the next line.</p><p data-error role="status" hidden>Audio unavailable. Tap lines to follow along.</p><div class="karaoke__lyrics" role="region" aria-label="Lyrics" tabindex="0"></div>';
            var timing = panel.querySelector('.karaoke__timing');
            if (data.timingStatus === 'syllable-timed') timing.textContent = 'Syllable timing';
            else if (data.timingStatus !== 'word-timed' && data.timingStatus !== 'synced') timing.textContent = 'Approximate timing';
            panel.querySelector('.karaoke__head h4').textContent = 'Sing along: ' + data.title;
            var lyrics = panel.querySelector('.karaoke__lyrics');
            entries = engine.recordedLines(data);
            entries.forEach(function (entry, index) {
                var row = document.createElement('button'); row.type = 'button'; row.className = 'karaoke__line' + (engine.voiceOf(entry.line) === 'harmony' ? ' karaoke__line--backing' : '') + (entry.section === 'Chorus' ? ' karaoke__line--chorus' : '');
                row.addEventListener('click', function () { if (off) { peek[index] = !peek[index]; renderLine(index); } try { audio.currentTime = entry.line.start; } catch (e) {} update(false, entry.line.start); });
                rows.push(row); renderLine(index); lyrics.appendChild(row);
            });
            balls = { lead: document.createElement('span'), harmony: document.createElement('span') };
            balls.lead.className = 'karaoke__ball karaoke__ball--lead';
            balls.harmony.className = 'karaoke__ball karaoke__ball--harmony';
            balls.lead.setAttribute('aria-hidden', 'true'); balls.harmony.setAttribute('aria-hidden', 'true');
            lyrics.appendChild(balls.lead); lyrics.appendChild(balls.harmony);
            panel.querySelector('[data-close]').onclick = function () { stop(); panel.hidden = true; button.setAttribute('aria-expanded', 'false'); button.focus(); };
            panel.querySelector('[data-restart]').onclick = function () { audio.currentTime = 0; update(true, 0); };
            panel.querySelector('[data-play]').onclick = function () { if (!audio.paused) { stop(); return; } var pref = window.StalemateMusicPref; if (pref && typeof pref.canPlayOnDemand === 'function' && !pref.canPlayOnDemand()) { var message = panel.querySelector('[data-error]'); message.textContent = 'Site music is off. Turn it on with the Music toggle.'; message.hidden = false; return; } document.querySelectorAll('audio, video').forEach(function (el) { if (el !== audio) el.pause(); }); wantsPlay = true; audio.play().catch(playFailed); };
            panel.querySelector('[data-words]').onclick = function () { off = !off; peek = {}; this.setAttribute('aria-pressed', String(off)); this.textContent = off ? 'Words on' : 'Words off'; rows.forEach(function (_, i) { renderLine(i); }); update(false); };
            panel.querySelector('[data-source]').onchange = function () { var playing = !audio.paused, time = audio.currentTime; source(data.audio[this.value]); audio.currentTime = time; if (playing) audio.play().catch(playFailed); };
            source(data.audio.fullMix); update(false);
            if (button.dataset.instrumentalPresent === 'true') {
                instrument = true;
                var select = panel.querySelector('[data-source]'), option = document.createElement('option');
                option.value = 'instrumental'; option.textContent = 'Instrumental'; select.insertBefore(option, select.firstChild);
                select.value = 'instrumental'; source(data.audio.instrumental); panel.querySelector('.karaoke__note').hidden = true;
            }
        }
        function playFailed() { wantsPlay = false; panel.querySelector('[data-play]').textContent = 'Play'; panel.querySelector('[data-error]').hidden = false; }
        function clearBuffering() { var status = panel.querySelector('[data-error]'); if (status.textContent === 'Buffering...') status.hidden = true; }
        function markClock() { clockMedia = audio.currentTime || 0; clockPerf = performance.now(); }
        audio.addEventListener('play', function () { markClock(); panel.querySelector('[data-play]').textContent = 'Pause'; clearBuffering(); lock(); cancelAnimationFrame(frame); tick(); });
        audio.addEventListener('pause', function () { if (data) { panel.querySelector('[data-play]').textContent = 'Play'; update(false); } release(); cancelAnimationFrame(frame); });
        audio.addEventListener('seeked', function () { markClock(); if (data && !audio.error) update(false); });
        audio.addEventListener('timeupdate', function () { if (data && audio.paused) update(false); });
        audio.addEventListener('ended', function () { if (data) update(false); release(); });
        audio.addEventListener('waiting', function () { if (data) { var status = panel.querySelector('[data-error]'); status.textContent = 'Buffering...'; status.hidden = false; } });
        audio.addEventListener('stalled', function () { if (data) { var status = panel.querySelector('[data-error]'); status.textContent = 'Buffering...'; status.hidden = false; } });
        audio.addEventListener('playing', clearBuffering);
        audio.addEventListener('canplay', clearBuffering);
        audio.addEventListener('error', function () { if (instrument && panel.querySelector('[data-source]').value === 'instrumental') { instrument = false; panel.querySelector('[data-source] option[value="instrumental"]').remove(); panel.querySelector('.karaoke__note').hidden = false; source(data.audio.fullMix); if (wantsPlay) audio.play().catch(playFailed); } else if (data) panel.querySelector('[data-error]').hidden = false; });
        document.addEventListener('visibilitychange', function () { if (document.hidden) release(); else if (!audio.paused) lock(); });
        window.addEventListener('pagehide', stop);
        window.addEventListener('stalemate-music-change', function (event) { if (event.detail && !event.detail.on) stop(); });
        button.addEventListener('click', function () {
            if (!panel.hidden) { panel.querySelector('[data-close]').click(); return; }
            panel.hidden = false; button.setAttribute('aria-expanded', 'true'); current = panel;
            if (data) { panel.scrollIntoView({ block: 'start', behavior: 'instant' }); panel.querySelector('[data-play]').focus({ preventScroll: true }); return; }
            panel.textContent = 'Loading lyrics...';
            fetch(base('assets/karaoke/' + id + '.json') + '?v=95094f71ad6bd930').then(function (r) { if (!r.ok) throw Error('lyrics'); return r.json(); }).then(function (json) { if (engine.validate(json).length) throw Error('invalid lyrics'); data = json; build(); panel.scrollIntoView({ block: 'start', behavior: 'instant' }); panel.querySelector('[data-play]').focus({ preventScroll: true }); }).catch(function () { panel.textContent = 'Lyrics could not be loaded. Please try again.'; });
        });
        function openHash() { if (location.hash === '#' + id + '-sing-along' && panel.hidden) button.click(); }
        window.addEventListener('hashchange', openHash); openHash();
    }
    document.querySelectorAll('[data-karaoke-open]').forEach(init);
}());
