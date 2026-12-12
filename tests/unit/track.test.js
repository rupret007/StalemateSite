// @vitest-environment node

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../..');
const trackSource = readFileSync(join(repoRoot, 'js/track.js'), 'utf8');

function loadTrack() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://127.0.0.1:4320/',
    runScripts: 'outside-only'
  });
  dom.window.eval(trackSource);
  return dom.window;
}

describe('js/track.js', () => {
  let win;

  beforeEach(() => {
    win = loadTrack();
  });

  afterEach(() => {
    win.close();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('no-ops when goatcounter is missing', () => {
    expect(() => win.smTrack('music-spotify')).not.toThrow();
  });

  it('sanitizes event names and sends via goatcounter.count', () => {
    const count = vi.fn();
    win.goatcounter = { count };
    win.smTrack('Music Spotify!!!');
    expect(count).toHaveBeenCalledWith({
      path: 'music-spotify',
      title: 'music-spotify',
      event: true
    });
  });

  it('queues a few events and flushes when goatcounter appears late', () => {
    win.smTrack('nav-listen');
    win.smTrack('nav-games');
    const count = vi.fn();
    win.goatcounter = { count };
    win.smTrackFlush();
    expect(count).toHaveBeenCalledTimes(2);
    expect(count.mock.calls[0][0].path).toBe('nav-listen');
  });

  it('drops unapproved labels both before and after the counter is available', () => {
    const count = vi.fn();
    win.smTrack('nav-private-fixture');
    win.smTrack('show-ticket-private-fixture');
    win.smTrack('show-cta-hero');
    win.goatcounter = { count };
    win.smTrackFlush();
    win.smTrack('hub-card-private-fixture');
    win.smTrack('play-turdtris-level-12345');
    win.smTrack('hub-card-game-chess');
    win.smTrack('play-turdtris-level-10plus');
    win.smTrack('play-turdtris-dur-15m+');
    expect(count.mock.calls.map(([event]) => event.path)).toEqual([
      'show-cta-hero', 'hub-card-game-chess', 'play-turdtris-level-10plus', 'play-turdtris-dur-15m'
    ]);
  });

  it('can be evaluated during static rendering without a browser', () => {
    expect(() => Function('window', trackSource)(undefined)).not.toThrow();
  });

  it('keeps provider failures from interrupting site and game callers', () => {
    const count = vi.fn().mockImplementationOnce(() => {
      throw new Error('Provider unavailable');
    });
    win.goatcounter = { count };

    expect(() => win.smTrack('gameover-turdanoid-show')).not.toThrow();
    win.smTrack('nav-listen');
    expect(count).toHaveBeenLastCalledWith({
      path: 'nav-listen', title: 'nav-listen', event: true
    });
  });

  it('continues flushing queued events after a provider failure', () => {
    win.smTrack('nav-listen');
    win.smTrack('nav-games');
    const count = vi.fn().mockImplementationOnce(() => {
      throw new Error('Provider unavailable');
    });
    win.goatcounter = { count };

    expect(() => win.smTrackFlush()).not.toThrow();
    expect(count).toHaveBeenCalledTimes(2);
    expect(count).toHaveBeenLastCalledWith({
      path: 'nav-games', title: 'nav-games', event: true
    });
    win.smTrackFlush();
    expect(count).toHaveBeenCalledTimes(2);
  });

  it('maps duration buckets', () => {
    expect(win.smDurBucket(10)).toBe('lt30s');
    expect(win.smDurBucket(90)).toBe('30s-2m');
    expect(win.smDurBucket(200)).toBe('2-5m');
    expect(win.smDurBucket(600)).toBe('5-15m');
    expect(win.smDurBucket(2000)).toBe('15m+');
  });

  it('caps level labels at 10plus', () => {
    expect(win.smLevelCap(3)).toBe('3');
    expect(win.smLevelCap(9)).toBe('9');
    expect(win.smLevelCap(10)).toBe('10plus');
    expect(win.smLevelCap(99)).toBe('10plus');
  });

  it('smOnce fires at most once per page per name', () => {
    const spy = vi.fn();
    win.smOnce('scroll-home-25', spy);
    win.smOnce('scroll-home-25', spy);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it.each(['home', 'arcade'])('counts visible %s time once per milestone and pauses when the page is hidden', page => {
    vi.useFakeTimers();
    const start = Date.now();
    vi.spyOn(win.performance, 'now').mockImplementation(() => Date.now() - start);
    let visibility = 'hidden';
    vi.spyOn(win.document, 'visibilityState', 'get').mockImplementation(() => visibility);
    const setVisibility = (state) => {
      visibility = state;
      win.document.dispatchEvent(new win.Event('visibilitychange'));
    };
    const count = vi.fn();
    win.goatcounter = { count };
    win.smTrackForeground(page);
    win.smTrackForeground(page);
    vi.advanceTimersByTime(60_000);
    expect(count).not.toHaveBeenCalled();

    setVisibility('visible');
    vi.advanceTimersByTime(25_000);
    setVisibility('hidden');
    vi.advanceTimersByTime(60_000);
    expect(count).not.toHaveBeenCalled();
    setVisibility('visible');
    vi.advanceTimersByTime(5000);
    expect(count.mock.calls.map(([event]) => event.path)).toEqual([`engagement-${page}-30s`]);

    win.dispatchEvent(new win.Event('pagehide'));
    vi.advanceTimersByTime(300_000);
    expect(count).toHaveBeenCalledTimes(1);
    win.dispatchEvent(new win.Event('pageshow'));
    vi.advanceTimersByTime(90_000);
    expect(count).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(900_000);
    expect(count.mock.calls.map(([event]) => event.path)).toEqual([
      `engagement-${page}-30s`, `engagement-${page}-120s`, `engagement-${page}-300s`
    ]);
  });
});
