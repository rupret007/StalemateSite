(function () {
    'use strict';
    var data, queue = [], taps = [], audio = document.querySelector('audio'), mode = document.getElementById('mode'), output = document.getElementById('output');
    function makeQueue() { queue = []; KaraokeEngine.recordedLines(data).forEach(function (entry) { if (mode.value === 'line') queue.push({ line: entry.line }); else KaraokeEngine.words(entry.line).forEach(function (word, i) { queue.push({ line: entry.line, word: word.w, index: i }); }); }); taps = []; show(); }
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
        var copy = JSON.parse(JSON.stringify(data)), lines = KaraokeEngine.recordedLines(copy), n = 0;
        if (mode.value === 'line') lines.forEach(function (entry, i) { entry.line.start = taps[i]; entry.line.end = taps[i + 1] || copy.durationHint; delete entry.line.words; });
        else lines.forEach(function (entry) { var ws = KaraokeEngine.words(entry.line); entry.line.words = ws.map(function (w) { return { w: w.w, t: taps[n++] }; }); entry.line.start = entry.line.words[0].t; });
        if (mode.value === 'word') lines.forEach(function (entry, i) { entry.line.end = i + 1 < lines.length ? lines[i + 1].line.start : copy.durationHint; });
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
