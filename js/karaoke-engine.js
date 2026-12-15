(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.KaraokeEngine = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';
    function lines(data) { return data.sections.reduce(function (all, section) { return all.concat(section.lines.map(function (line) { return { line: line, section: section.label }; })); }, []); }
    function recordedLines(data) { return lines(data).filter(function (entry) { return entry.line.inRecording !== false; }); }
    function words(line) {
        if (line.words && line.words.length) return line.words;
        var parts = (line.sungText || line.text).trim().split(/\s+/), weight = parts.reduce(function (n, w) { return n + w.length; }, 0), elapsed = 0;
        return parts.map(function (w) { var t = line.start + (line.end - line.start) * elapsed / weight; elapsed += w.length; return { w: w, t: t }; });
    }
    function cueAt(all, time) {
        var li = 0;
        for (var i = 0; i < all.length; i++) { if (all[i].line.start <= time) li = i; else break; }
        var ws = words(all[li].line), wi = 0;
        for (var j = 0; j < ws.length; j++) { if (ws[j].t <= time) wi = j; else break; }
        var end = all[li].line.end;
        var next = ws[wi + 1];
        // A sustained vowel stays put. Launch only toward the next vocal onset.
        var remaining = next ? next.t - time : Infinity;
        var travel = next ? Math.min(.30, next.t - ws[wi].t) : 0;
        return {
            line: li, word: wi,
            sounding: time >= ws[wi].t && time < end,
            hop: travel > 0 ? Math.max(0, 1 - remaining / travel) : 0
        };
    }
    function position(data, time) {
        var cue = cueAt(recordedLines(data), time);
        return { line: cue.line, word: cue.word };
    }
    function mask(word) { return word.replace(/\S/g, '\u00a0'); }
    function validate(data) {
        var errors = [], last = -1;
        if (!data || !Array.isArray(data.sections) || !data.sections.length) return ['Missing sections'];
        lines(data).forEach(function (entry) {
            var l = entry.line;
            if (l.inRecording === false) return;
            if (!l.text || !Number.isFinite(l.start) || !Number.isFinite(l.end) || l.start < last || l.end <= l.start) errors.push('Invalid line: ' + (l.text || ''));
            last = l.start;
            if (l.words) { var prev = l.start; l.words.forEach(function (w) { if (!w.w || !Number.isFinite(w.t) || w.t < prev || w.t > l.end) errors.push('Invalid word'); prev = w.t; }); }
        });
        return errors;
    }
    return { lines: lines, recordedLines: recordedLines, words: words, position: position, cueAt: cueAt, mask: mask, validate: validate };
}));
