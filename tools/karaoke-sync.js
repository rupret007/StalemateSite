(function () {
    'use strict';
    var data, queue = [], taps = [], audio = document.querySelector('audio'), mode = document.getElementById('mode'), output = document.getElementById('output');
    function chrono(entries, wordMode) {
        var items = [];
        entries.forEach(function (entry) {
            if (!wordMode) { items.push({ line: entry.line, t: entry.line.start }); return; }
            KaraokeEngine.words(entry.line).forEach(function (word, i) { items.push({ line: entry.line, word: word.w, index: i, t: word.t }); });
        });
        items.sort(function (a, b) { return a.t - b.t; });
        return items;
    }
    function makeQueue() { queue = chrono(KaraokeEngine.recordedLines(data), mode.value !== 'line'); taps = []; show(); }
    function renderChoices() {
        var list = document.getElementById('line-choices'); list.textContent = '';
        KaraokeEngine.lines(data).forEach(function (entry) {
            var row = document.createElement('div'), label = document.createElement('span'), button = document.createElement('button');
            function update() { var skipped = entry.line.inRecording === false; row.className = skipped ? 'skipped' : ''; label.textContent = (entry.line.sungText || entry.line.text) + (skipped ? ' — not in recording (tap Include to add)' : ''); button.textContent = skipped ? 'Include' : 'Skip'; button.setAttribute('aria-label', button.textContent + ': ' + (entry.line.sungText || entry.line.text)); }
            button.onclick = function () { entry.line.inRecording = entry.line.inRecording === false; update(); makeQueue(); };
            row.append(label, button); list.appendChild(row); update();
        });
    }
    function show() { var item = queue[taps.length]; document.getElementById('next').textContent = item ? (taps.length + 1) + ' / ' + queue.length + ': ' + (item.word || item.line.sungText || item.line.text) : 'All taps captured. Show or download JSON.'; }
    function tap() { if (taps.length < queue.length) { taps.push(audio.currentTime); show(); } }
    function result() {
        if (taps.length !== queue.length) { output.value = 'Finish all taps before exporting.'; return ''; }
        var copy = JSON.parse(JSON.stringify(data)), lines = KaraokeEngine.recordedLines(copy);
        var items = chrono(lines, mode.value !== 'line');
        if (mode.value === 'line') {
            items.forEach(function (item, i) { item.line.start = taps[i]; });
            lines.forEach(function (entry) {
                var voice = KaraokeEngine.voiceOf(entry.line), next = null;
                lines.forEach(function (other) { var start = other.line.start; if (KaraokeEngine.voiceOf(other.line) === voice && start > entry.line.start && (next == null || start < next)) next = start; });
                entry.line.end = next || copy.durationHint; delete entry.line.words;
            });
        } else items.forEach(function (item, i) {
            var word = item.line.words[item.index], shift = taps[i] - word.t;
            word.t = taps[i];
            if (typeof word.end === 'number') word.end = Math.max(word.t, word.end + shift);
            if (word.syllables) word.syllables.forEach(function (part) { part.t += shift; if (typeof part.end === 'number') part.end += shift; });
        });
        if (mode.value === 'word') lines.forEach(function (entry) {
            var last = entry.line.words[entry.line.words.length - 1];
            entry.line.start = entry.line.words[0].t;
            entry.line.end = typeof last.end === 'number' ? Math.max(last.end, last.t) : entry.line.end;
            if (entry.line.end <= entry.line.start) entry.line.end = entry.line.start + .2;
        });
        copy.timingStatus = 'synced'; var errors = KaraokeEngine.validate(copy); if (errors.length) { output.value = 'Taps must increase and fit within the track. Please retry.'; return ''; }
        output.value = JSON.stringify(copy, null, 2); return output.value;
    }
    fetch('../assets/karaoke/andrea.json').then(function (r) { return r.json(); }).then(function (json) { data = json; renderChoices(); makeQueue(); });
    document.getElementById('source').onchange = function () { audio.src = this.value; };
    mode.onchange = function () { if (data) makeQueue(); };
    document.getElementById('tap').onclick = tap;
    document.getElementById('undo').onclick = function () { taps.pop(); show(); };
    document.getElementById('restart').onclick = function () { taps = []; audio.currentTime = 0; show(); };
    document.getElementById('export').onclick = result;
    document.getElementById('copy').onclick = function () { var text = result(); if (text) navigator.clipboard.writeText(text); };
    document.getElementById('download').onclick = function () { var text = result(); if (!text) return; var url = URL.createObjectURL(new Blob([text], { type: 'application/json' })), a = document.createElement('a'); a.href = url; a.download = 'andrea.json'; a.click(); URL.revokeObjectURL(url); };
    document.addEventListener('keydown', function (e) { if (e.target.matches('textarea, select, button')) return; if (e.code === 'Space') { e.preventDefault(); tap(); } else if (e.key === 'Backspace') { e.preventDefault(); taps.pop(); show(); } });
}());
