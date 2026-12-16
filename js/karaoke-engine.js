(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.KaraokeEngine = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';
    function lines(data) { return data.sections.reduce(function (all, section) { return all.concat(section.lines.map(function (line) { return { line: line, section: section.label }; })); }, []); }
    function recordedLines(data) { return lines(data).filter(function (entry) { return entry.line.inRecording !== false; }); }
    function voiceOf(line) { return line.voice === 'harmony' || line.voice === 'lead' ? line.voice : (line.backing ? 'harmony' : 'lead'); }
    function words(line) {
        if (line.words && line.words.length) return line.words;
        var parts = (line.sungText || line.text).trim().split(/\s+/), weight = parts.reduce(function (n, w) { return n + w.length; }, 0), elapsed = 0;
        return parts.map(function (w) { var t = line.start + (line.end - line.start) * elapsed / weight; elapsed += w.length; return { w: w, t: t }; });
    }
    function units(line) {
        var list = [];
        words(line).forEach(function (word, wi) {
            var parts = word.syllables && word.syllables.length ? word.syllables : [word];
            parts.forEach(function (part, si) {
                list.push({ w: part.w, t: part.t, end: part.end != null ? part.end : word.end, word: wi, syl: si });
            });
        });
        return list;
    }
    function cueOn(all, li, time, voice) {
        var line = all[li].line, list = units(line), ui = 0;
        for (var j = 0; j < list.length; j++) if (list[j].t <= time) ui = j;
        var unit = list[ui], next = list[ui + 1], lineEnd = line.end;
        var noteEnd = unit.end != null ? unit.end : (next ? next.t : lineEnd);
        var sounding = time >= unit.t && time < (next ? next.t : lineEnd);
        if (unit.end != null && time >= noteEnd && (!next || time < next.t)) sounding = false;
        var hop = 0;
        if (next && sounding) {
            var gap = next.t - unit.t, travel = Math.min(.30, gap), hopStart = next.t - travel;
            if (unit.end != null) {
                var after = Math.max(hopStart, Math.min(unit.end, next.t));
                if (after > next.t - .08) after = next.t - Math.min(.18, gap);
                hopStart = after;
            }
            if (time >= hopStart && next.t > hopStart) hop = Math.max(0, Math.min(1, (time - hopStart) / (next.t - hopStart)));
        }
        return { line: li, word: unit.word, syl: unit.syl || 0, unit: ui, sounding: sounding, hop: hop, voice: voice };
    }
    function cueAt(all, time) {
        var li = 0;
        for (var i = 0; i < all.length; i++) { if (all[i].line.start <= time) li = i; else break; }
        return cueOn(all, li, time, voiceOf(all[li].line));
    }
    function cuesAt(all, time) {
        var groups = {}, order = ['lead', 'harmony'];
        for (var i = 0; i < all.length; i++) {
            var voice = voiceOf(all[i].line);
            if (!groups[voice]) { groups[voice] = []; if (order.indexOf(voice) < 0) order.push(voice); }
            groups[voice].push(i);
        }
        return order.filter(function (voice) { return groups[voice]; }).map(function (voice) {
            var idxs = groups[voice], li = idxs[0];
            for (var k = 0; k < idxs.length; k++) { if (all[idxs[k]].line.start <= time) li = idxs[k]; else break; }
            return cueOn(all, li, time, voice);
        });
    }
    function leadIn(all, time) {
        var prevEnd = 0, next = -1;
        for (var i = 0; i < all.length; i++) {
            if (voiceOf(all[i].line) !== 'lead') continue;
            if (all[i].line.start > time + .04) { next = i; break; }
            prevEnd = all[i].line.end;
        }
        if (next < 0 || all[next].line.start - prevEnd < .75) return null;
        var gap = all[next].line.start - time;
        if (gap > 1.6) return { line: next, dots: 3, lit: 0, active: false };
        var lit = Math.min(3, Math.floor((1.6 - gap) / (1.6 / 3)) + 1);
        return { line: next, dots: 3, lit: lit, active: true };
    }
    function position(data, time) {
        var cues = cuesAt(recordedLines(data), time), cue = cues[0];
        for (var i = 0; i < cues.length; i++) if (cues[i].voice === 'lead') cue = cues[i];
        return { line: cue.line, word: cue.word };
    }
    function mask(word) { return word.replace(/\S/g, '\u00a0'); }
    function validate(data) {
        var errors = [], lastStart = {};
        if (!data || !Array.isArray(data.sections) || !data.sections.length) return ['Missing sections'];
        lines(data).forEach(function (entry) {
            var l = entry.line;
            if (l.inRecording === false) return;
            var voice = voiceOf(l);
            if (!l.text || !Number.isFinite(l.start) || !Number.isFinite(l.end) || l.end <= l.start) errors.push('Invalid line: ' + (l.text || ''));
            if (l.start < (lastStart[voice] == null ? -1 : lastStart[voice])) errors.push('Voice went backwards: ' + l.text);
            lastStart[voice] = l.start;
            if (!l.words) return;
            var prev = -1;
            l.words.forEach(function (w) {
                if (!w.w || !Number.isFinite(w.t) || w.t < prev || w.t > l.end) errors.push('Invalid word');
                if (w.end != null && (!Number.isFinite(w.end) || w.end < w.t)) errors.push('Invalid word end');
                prev = w.t;
                if (!w.syllables) return;
                var spelled = '', sylPrev = -1;
                w.syllables.forEach(function (s) {
                    if (!s.w || !Number.isFinite(s.t) || s.t < sylPrev || (s.end != null && s.end < s.t)) errors.push('Invalid syllable');
                    sylPrev = s.t;
                    spelled += s.w;
                });
                if (spelled !== w.w) errors.push('Syllables do not spell ' + w.w);
            });
            if (l.words.length && Math.abs(l.words[0].t - l.start) > .02) errors.push('Line does not start on its first word');
        });
        return errors;
    }
    return { lines: lines, recordedLines: recordedLines, voiceOf: voiceOf, words: words, units: units, position: position, cueAt: cueAt, cuesAt: cuesAt, leadIn: leadIn, mask: mask, validate: validate };
}));
