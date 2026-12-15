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
    expect(data.lyricsStatus).toBe('from-jeff-drive-doc-unverified');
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

describe('Andrea vocal cues', () => {
  const entries = engine.recordedLines(data);
  it('lands on every sung word, including repeated sections, in either seek direction', () => {
    expect(entries.flatMap(({line}) => line.words)).toHaveLength(240);
    entries.forEach(({line}, i) => {
      expect(line.words.map(w => w.w).join(' ')).toBe(line.sungText || line.text);
      expect(line.words[0].t).toBe(line.start);
      if (i) expect(line.start).toBeGreaterThanOrEqual(entries[i-1].line.end);
      for (let j = line.words.length - 1; j >= 0; --j) {
        const t = line.words[j].t;
        expect(t).toBeLessThan(line.end);
        expect(engine.cueAt(entries, t)).toMatchObject({line:i, word:j, sounding:true});
        expect(engine.cueAt(entries, t).hop).toBeCloseTo(0);
        if (j) expect(engine.cueAt(entries, t - .001).word).toBe(j - 1);
      }
    });
  });
  it('holds long notes and hides the ball in rests and after the outro', () => {
    const sample = [{line:{start:1,end:4,words:[{w:'one',t:1},{w:'two',t:3}]}}];
    expect(engine.cueAt(sample, 2.6).hop).toBe(0);
    expect(engine.cueAt(sample, 2.85).hop).toBeCloseTo(.5);
    for (const t of [1.8, 37, 131, 172]) expect(engine.cueAt(entries,t).sounding).toBe(false);
  });
});
