// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const engine = require('../../js/karaoke-engine.js');
const data = JSON.parse(readFileSync('assets/karaoke/andrea.json', 'utf8'));
describe('karaoke data and engine', () => {
  it('preserves every line from the source with backing lines separated', () => {
    const source = readFileSync('tests/fixtures/andrea-lyrics-source.md', 'utf8').split('\n').slice(3).map(s => s.trim()).filter(s => s && !/^(Verse|Pre Chorus|Chorus|Bridge|Outro).*:/.test(s)).flatMap(s => s.split(/\s+(?=\()/));
    expect(engine.lines(data).map(x => x.line.text)).toEqual(source);
    expect(data.lyricsStatus).toBe('checked-against-recording');
    expect(data.timingStatus).toBe('syllable-timed');
    expect(data.lyricNotes.length).toBeGreaterThan(5);
    expect(data.sections.map(x => x.label)).toContain('Verse 3');
    expect(engine.validate(data)).toEqual([]);
  });
  it('excludes unheard entries from playback and timing validation', () => {
    expect(engine.lines(data)).toHaveLength(52);
    expect(engine.lines(data).filter(x => x.line.inRecording === false)).toHaveLength(12);
    expect(engine.recordedLines(data)).toHaveLength(40);
    expect(engine.position(data, 56.5).line).toBe(15);
    const copy = structuredClone(data);
    copy.sections[3].lines[0].start = -100;
    expect(engine.validate(copy)).toEqual([]);
  });
  it('interpolates words, locates playback and masks text', () => {
    const line = { text: 'a long word', start: 10, end: 20 };
    expect(engine.words(line).map(x => x.t)).toEqual([10, 10 + 10/9, 10 + 50/9]);
    expect(engine.position(data, data.sections[1].lines[0].start).line).toBe(data.sections[0].lines.length);
    expect(engine.mask('word')).toBe('\u00a0'.repeat(4));
    expect(engine.validate({sections:[{lines:[{text:'bad', start:NaN, end:2}]}]}).length).toBeGreaterThan(0);
  });
});

describe('held notes, count-ins, and two voices', () => {
  const duet = [
    { line: { text: 'go', start: 10, end: 14, voice: 'lead', words: [{ w: 'go', t: 10, end: 14 }] } },
    { line: { text: 'stay', start: 11, end: 13, voice: 'harmony', words: [{ w: 'stay', t: 11, end: 13 }] } }
  ];
  it('keeps the ball on a held note, hides it in the rest, and counts in the next line', () => {
    const sample = [{ line: { text: 'go on', start: 1, end: 6, voice: 'lead', words: [{ w: 'go', t: 1, end: 4 }, { w: 'on', t: 4.4, end: 5 }] } }, { line: { text: 'now', start: 8, end: 9, voice: 'lead', words: [{ w: 'now', t: 8, end: 9 }] } }];
    expect(engine.cueAt(sample, 2.5)).toMatchObject({ word: 0, hop: 0, sounding: true });
    expect(engine.cueAt(sample, 4.2).sounding).toBe(false);
    expect(engine.leadIn(sample, 2).active).toBe(false);
    const count = engine.leadIn(sample, 7.1);
    expect(count).toMatchObject({ line: 1, active: true, dots: 3 });
    expect(count.lit).toBeGreaterThan(0);
    expect(engine.validate({ sections: [{ lines: sample.map(entry => entry.line) }] })).toEqual([]);
  });
  it('follows both voices when they sing at the same time', () => {
    const cues = engine.cuesAt(duet, 12).filter(cue => cue.sounding).map(cue => cue.voice).sort();
    expect(cues).toEqual(['harmony', 'lead']);
    expect(engine.cueAt(duet, 12).voice).toBe('harmony');
    expect(engine.position({ sections: [{ lines: duet.map(entry => entry.line) }] }, 12).line).toBe(0);
    expect(engine.validate({ sections: [{ label: 'Bridge', lines: duet.map(entry => entry.line) }] })).toEqual([]);
  });
});

describe('Andrea vocal cues', () => {
  const entries = engine.recordedLines(data);
  it('lands on every sung word, keeps each voice in order, and follows the overlapping outro', () => {
    const last = {};
    let duet = false;
    entries.forEach(({line, section}, i) => {
      const voice = engine.voiceOf(line);
      expect(line.words.map(w => w.w).join(' ')).toBe(line.sungText || line.text);
      expect(line.words[0].t).toBe(line.start);
      expect(line.words.at(-1).end).toBe(line.end);
      if (last[voice]) expect(line.start).toBeGreaterThanOrEqual(last[voice]);
      last[voice] = line.end;
      line.words.forEach((word, j) => {
        expect(word.end).toBeGreaterThan(word.t);
        if (word.syllables) {
          expect(word.syllables.map(part => part.w).join('')).toBe(word.w);
          word.syllables.forEach((part, s) => {
            expect(part.end).toBeGreaterThan(part.t);
            if (s) expect(part.t).toBeGreaterThanOrEqual(word.syllables[s - 1].t);
          });
        }
        const cue = engine.cuesAt(entries, word.t).find(item => item.line === i);
        expect(cue).toMatchObject({ word: j, sounding: true });
        expect(cue.hop).toBeCloseTo(0);
        if (j && !(word.t - line.words[j - 1].end > .02)) expect(engine.cuesAt(entries, word.t - .001).find(item => item.line === i).word).toBe(j - 1);
      });
      if (section === 'Outro' || section === 'Bridge') {
        for (let t = line.start; t < line.end; t += .05) {
          const voices = new Set(engine.cuesAt(entries, t).filter(item => item.sounding).map(item => item.voice));
          if (voices.has('lead') && voices.has('harmony')) duet = true;
        }
      }
    });
    expect(duet).toBe(true);
  });
  it('holds long notes and hides the ball in rests and after the outro', () => {
    const sample = [{line:{start:1,end:4,words:[{w:'one',t:1},{w:'two',t:3}]}}];
    expect(engine.cueAt(sample, 2.6).hop).toBe(0);
    expect(engine.cueAt(sample, 2.85).hop).toBeCloseTo(.5);
    for (const t of [1.8, 37, 131, 172]) expect(engine.cueAt(entries,t).sounding).toBe(false);
  });
});
