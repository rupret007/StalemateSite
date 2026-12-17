// @vitest-environment node

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../..');
const trackSource = readFileSync(join(repoRoot, 'js/track.js'), 'utf8');
const siteTrackSource = readFileSync(join(repoRoot, 'js/site-track.js'), 'utf8');
const playerSource = readFileSync(join(repoRoot, 'js/site-player.js'), 'utf8');
const prefSource = readFileSync(join(repoRoot, 'js/music-preference.js'), 'utf8');

const CAMPAIGNS = [
  ['sm_bio_linktree', 'manic-15s-bio-linktree'],
  ['sm_manic_a_t1_fb_paid', 'manic-15s-a-fb-paid'],
  ['sm_manic_a_t1_ig_paid', 'manic-15s-a-ig-paid'],
  ['sm_manic_b_t2_fb_paid', 'manic-15s-b-fb-paid'],
  ['sm_manic_b_t2_ig_paid', 'manic-15s-b-ig-paid'],
  ['sm_manic_a_reserve_fb_paid', 'manic-15s-a-reserve-fb-paid'],
  ['sm_manic_a_reserve_ig_paid', 'manic-15s-a-reserve-ig-paid'],
  ['sm_manic_b_reserve_fb_paid', 'manic-15s-b-reserve-fb-paid'],
  ['sm_manic_b_reserve_ig_paid', 'manic-15s-b-reserve-ig-paid'],
  ['sm_manic_a_fb_org', 'manic-15s-a-fb-org'],
  ['sm_manic_a_ig_org', 'manic-15s-a-ig-org'],
  ['sm_manic_a_ig_story_org', 'manic-15s-a-ig-story-org'],
  ['sm_manic_b_fb_org', 'manic-15s-b-fb-org'],
  ['sm_manic_b_ig_org', 'manic-15s-b-ig-org'],
  ['sm_manic_b_ig_story_org', 'manic-15s-b-ig-story-org']
];

const windows = [];

function controllable(el) {
  if (el._controllable) return el;
  const flags = {
    paused: Boolean(el.paused),
    ended: Boolean(el.ended),
    seeking: Boolean(el.seeking)
  };
  for (const key of Object.keys(flags)) {
    Object.defineProperty(el, key, {
      configurable: true,
      enumerable: true,
      get: () => flags[key],
      set: (value) => { flags[key] = Boolean(value); }
    });
  }
  Object.defineProperty(el, '_controllable', { value: true });
  return el;
}

function boot(search = '', { player = true } = {}) {
  vi.useFakeTimers();
  const dom = new JSDOM(`<!doctype html><html><body>
    <nav class="site-nav"><a href="#listen">Listen</a></nav>
    <a class="social-link" href="https://instagram.com/stalemateband">Instagram</a>
    <figure id="manic-video"><video class="hero-video__player"></video></figure>
    <video class="hero-video__player" id="other-video"></video>
    <button type="button" data-site-play="manic">Play Manic</button>
    <button type="button" data-site-play="andrea">Play Andrea</button>
  </body></html>`, {
    url: `https://stalemate.band/${search}`,
    runScripts: 'outside-only'
  });
  const win = dom.window;
  windows.push(win);
  vi.spyOn(win.document, 'visibilityState', 'get').mockReturnValue('hidden');
  const storage = { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn(), key: vi.fn(), length: 0 };
  Object.defineProperty(win, 'localStorage', { configurable: true, value: storage });
  Object.defineProperty(win, 'sessionStorage', { configurable: true, value: storage });
  const count = vi.fn();
  win.goatcounter = { count };
  let trackId = 'manic';
  if (player) win.StalemateSitePlayer = { currentId: () => trackId };
  win.eval(trackSource);
  win.eval(siteTrackSource);
  const clock = { t: 0 };
  vi.spyOn(win.performance, 'now').mockImplementation(() => clock.t);
  const audio = controllable(win.document.createElement('audio'));
  audio.id = 'stalemate-site-player';
  audio.setAttribute('data-stalemate-site-audio', '');
  win.document.body.appendChild(audio);
  return {
    win,
    count,
    storage,
    video: controllable(win.document.querySelector('#manic-video video')),
    otherVideo: controllable(win.document.getElementById('other-video')),
    audio,
    setTrack(id) { trackId = id; },
    advance(seconds) { clock.t += seconds * 1000; },
    paths() { return count.mock.calls.map(([event]) => event.path); },
    campaignPaths() { return this.paths().filter((path) => String(path).startsWith('manic-15s-')); }
  };
}

function signal(page, type) {
  return new page.win.Event(type, { bubbles: true });
}

function play(page, el) {
  el.ended = false;
  el.seeking = false;
  el.paused = false;
  el.dispatchEvent(signal(page, 'play'));
}

function pause(page, el) {
  el.paused = true;
  el.dispatchEvent(signal(page, 'pause'));
}

function advance(page, el, seconds, { step = 1, wall = 1 } = {}) {
  const steps = Math.round(seconds / step);
  for (let i = 0; i < steps; i += 1) {
    page.advance(wall);
    el.currentTime += step;
    el.dispatchEvent(signal(page, 'timeupdate'));
  }
}

afterEach(() => {
  while (windows.length) windows.pop().close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Manic qualifying campaign plays', () => {
  it.each(['stalemate.band', 'www.stalemate.band'])('attributes the Linktree landing and one listen on %s', host => {
    const query = '?utm_source=instagram&utm_medium=bio&utm_campaign=sm_bio_linktree';
    const html = readFileSync(join(repoRoot, 'index.html'), 'utf8');
    const dom = new JSDOM(html, {
      url: `https://${host}/${query}&fbclid=private-click#private-fragment`,
      referrer: 'https://linktr.ee/stalemateband?token=private-code',
      runScripts: 'outside-only', pretendToBeVisual: true
    });
    const win = dom.window;
    windows.push(win);
    const hits = [];
    Object.defineProperty(win.navigator, 'sendBeacon', { value: url => {
      hits.push(new URL(url));
      return true;
    } });
    let clock = 0;
    vi.spyOn(win.performance, 'now').mockImplementation(() => clock);
    win.eval(readFileSync(join(repoRoot, 'js/count.js'), 'utf8'));
    win.eval(trackSource);
    win.eval(siteTrackSource);
    const page = { win, advance: seconds => { clock += seconds * 1000; } };
    const video = controllable(win.document.querySelector('#manic-video .hero-video__player'));
    video.muted = false;
    play(page, video);
    advance(page, video, 30);
    expect(hits.map(hit => hit.searchParams.get('p'))).toEqual([
      '/', 'manic-video-play', 'manic-15s-bio-linktree'
    ]);
    expect(hits[0].searchParams.has('e')).toBe(false);
    expect(hits[2].searchParams.get('e')).toBe('true');
    for (const hit of hits) {
      expect(hit.origin + hit.pathname).toBe('https://stalemate.goatcounter.com/count');
      expect(hit.searchParams.get('q')).toBe(query);
      expect(hit.searchParams.get('r')).toBe('https://linktr.ee');
      expect(hit.href).not.toMatch(/private-|fbclid|token/);
    }
  });

  it('ignores an unsafe first campaign and attributes the next valid one', () => {
    const page = boot('?utm_campaign=fan%40example.org&utm_campaign=sm_bio_linktree');
    play(page, page.audio);
    advance(page, page.audio, 15);
    expect(page.campaignPaths()).toEqual(['manic-15s-bio-linktree']);
  });

  it.each(CAMPAIGNS)('sends %s once as %s after 15 seconds of unmuted playback', (code, eventName) => {
    const page = boot(`?utm_source=fb&utm_campaign=${encodeURIComponent(code)}`);
    play(page, page.video);
    advance(page, page.video, 14);
    expect(page.campaignPaths()).toEqual([]);
    advance(page, page.video, 1);
    expect(page.campaignPaths()).toEqual([eventName]);
    expect(page.count).toHaveBeenCalledWith({ path: eventName, title: eventName, event: true });
    advance(page, page.video, 10);
    expect(page.campaignPaths()).toEqual([eventName]);
  });

  it('matches Meta site_source_name fb and ig without case sensitivity', () => {
    const facebook = boot('?UTM_CAMPAIGN=SM_MANIC_A_T1_FB_PAID');
    play(facebook, facebook.video);
    advance(facebook, facebook.video, 15);
    expect(facebook.campaignPaths()).toEqual(['manic-15s-a-fb-paid']);

    const instagram = boot('?utm_campaign=%20sm_manic_a_t1_Ig_paid%20');
    play(instagram, instagram.audio);
    advance(instagram, instagram.audio, 15);
    expect(instagram.campaignPaths()).toEqual(['manic-15s-a-ig-paid']);
  });

  it('does not treat a seek to 20 seconds as playback', () => {
    const page = boot('?utm_campaign=sm_manic_a_t1_fb_paid');
    page.video.currentTime = 20;
    page.video.dispatchEvent(signal(page, 'timeupdate'));
    page.video.seeking = true;
    page.video.dispatchEvent(signal(page, 'seeking'));
    page.video.seeking = false;
    page.video.dispatchEvent(signal(page, 'seeked'));
    expect(page.campaignPaths()).toEqual([]);

    play(page, page.video);
    page.advance(0.01);
    page.video.currentTime = 40;
    page.video.dispatchEvent(signal(page, 'timeupdate'));
    page.video.seeking = true;
    page.video.currentTime = 80;
    page.video.dispatchEvent(signal(page, 'seeking'));
    page.video.seeking = false;
    page.video.dispatchEvent(signal(page, 'seeked'));
    advance(page, page.video, 14);
    expect(page.campaignPaths()).toEqual([]);
    advance(page, page.video, 1);
    expect(page.campaignPaths()).toEqual(['manic-15s-a-fb-paid']);
  });

  it('keeps time already heard when playback seeks backward', () => {
    const page = boot('?utm_campaign=sm_manic_b_fb_org');
    play(page, page.video);
    advance(page, page.video, 10);
    page.advance(0.01);
    page.video.currentTime = 0;
    page.video.dispatchEvent(signal(page, 'timeupdate'));
    expect(page.campaignPaths()).toEqual([]);
    advance(page, page.video, 4);
    expect(page.campaignPaths()).toEqual([]);
    advance(page, page.video, 1);
    expect(page.campaignPaths()).toEqual(['manic-15s-b-fb-org']);
  });

  it('ignores muted playback and zero volume', () => {
    const page = boot('?utm_campaign=sm_manic_a_reserve_fb_paid');
    page.video.muted = true;
    play(page, page.video);
    advance(page, page.video, 20);
    expect(page.campaignPaths()).toEqual([]);
    expect(page.paths()).toContain('manic-video-play');

    page.video.muted = false;
    page.video.volume = 0;
    advance(page, page.video, 20);
    expect(page.campaignPaths()).toEqual([]);

    page.video.volume = 1;
    advance(page, page.video, 14);
    expect(page.campaignPaths()).toEqual([]);
    advance(page, page.video, 1);
    expect(page.campaignPaths()).toEqual(['manic-15s-a-reserve-fb-paid']);
  });

  it('accumulates pause and resume once, and ignores time jumped while paused', () => {
    const page = boot('?utm_campaign=sm_manic_b_t2_ig_paid');
    play(page, page.video);
    advance(page, page.video, 8);
    pause(page, page.video);
    page.advance(40);
    page.video.currentTime += 30;
    page.video.dispatchEvent(signal(page, 'timeupdate'));
    expect(page.campaignPaths()).toEqual([]);

    play(page, page.video);
    advance(page, page.video, 6);
    expect(page.campaignPaths()).toEqual([]);
    advance(page, page.video, 1);
    expect(page.campaignPaths()).toEqual(['manic-15s-b-ig-paid']);
    advance(page, page.video, 10);
    pause(page, page.video);
    play(page, page.video);
    advance(page, page.video, 10);
    expect(page.campaignPaths()).toEqual(['manic-15s-b-ig-paid']);
    expect(page.paths().filter((path) => path === 'manic-video-play')).toHaveLength(3);
  });

  it('counts video and audio together once per landing', () => {
    const page = boot('?utm_campaign=sm_manic_a_ig_story_org');
    play(page, page.video);
    advance(page, page.video, 10);
    pause(page, page.video);
    play(page, page.audio);
    advance(page, page.audio, 4);
    expect(page.campaignPaths()).toEqual([]);
    advance(page, page.audio, 1);
    expect(page.campaignPaths()).toEqual(['manic-15s-a-ig-story-org']);
    advance(page, page.audio, 20);
    play(page, page.video);
    advance(page, page.video, 20);
    expect(page.campaignPaths()).toEqual(['manic-15s-a-ig-story-org']);
  });

  it('counts audio then video once, and ignores other songs and players', () => {
    const page = boot('?utm_campaign=sm_manic_b_reserve_ig_paid');
    play(page, page.audio);
    advance(page, page.audio, 15);
    expect(page.campaignPaths()).toEqual(['manic-15s-b-reserve-ig-paid']);
    pause(page, page.audio);
    play(page, page.video);
    advance(page, page.video, 15);
    expect(page.campaignPaths()).toEqual(['manic-15s-b-reserve-ig-paid']);

    const fresh = boot('?utm_campaign=sm_manic_b_ig_org');
    fresh.setTrack('andrea');
    play(fresh, fresh.audio);
    advance(fresh, fresh.audio, 20);
    play(fresh, fresh.otherVideo);
    advance(fresh, fresh.otherVideo, 20);
    expect(fresh.campaignPaths()).toEqual([]);
    fresh.setTrack('manic');
    play(fresh, fresh.audio);
    advance(fresh, fresh.audio, 15);
    expect(fresh.campaignPaths()).toEqual(['manic-15s-b-ig-org']);
  });

  it('stops counting when the shared audio element leaves Manic', () => {
    const page = boot('?utm_campaign=sm_manic_a_fb_org');
    play(page, page.audio);
    advance(page, page.audio, 10);
    page.setTrack('andrea');
    advance(page, page.audio, 20);
    expect(page.campaignPaths()).toEqual([]);
    page.setTrack('manic');
    play(page, page.audio);
    advance(page, page.audio, 5);
    expect(page.campaignPaths()).toEqual(['manic-15s-a-fb-org']);
  });

  it('counts doubled playback speed as media time and still rejects a seek', () => {
    const page = boot('?utm_campaign=sm_manic_a_t1_ig_paid');
    page.video.playbackRate = 2;
    play(page, page.video);
    advance(page, page.video, 14, { step: 1, wall: 0.5 });
    expect(page.campaignPaths()).toEqual([]);
    page.advance(0.01);
    page.video.currentTime += 20;
    page.video.dispatchEvent(signal(page, 'timeupdate'));
    expect(page.campaignPaths()).toEqual([]);
    advance(page, page.video, 1, { step: 1, wall: 0.5 });
    expect(page.campaignPaths()).toEqual(['manic-15s-a-ig-paid']);
  });

  it.each([
    '',
    '?utm_source=fb&utm_medium=paid',
    '?utm_campaign=',
    '?utm_campaign=sm_manic_a_t1_msg_paid',
    '?utm_campaign=sm_manic_a_t1_an_paid',
    '?utm_campaign=sm_manic_a_t1_th_paid',
    '?utm_campaign=manic-15s-a-fb-paid',
    '?utm_campaign=sm_manic_a_t1_fb_paid_extra',
    '?utm_campaign=%3Cscript%3Ealert(1)%3C%2Fscript%3E',
    '?utm_campaign=visitor-secret',
    '#utm_campaign=sm_manic_a_t1_fb_paid'
  ])('emits no campaign event for %s', (search) => {
    const page = boot(search);
    play(page, page.video);
    advance(page, page.video, 20);
    play(page, page.audio);
    advance(page, page.audio, 20);
    expect(page.campaignPaths()).toEqual([]);
    expect(page.paths().join(' ')).not.toMatch(/utm_|sm_manic|script|visitor-secret|alert/);
    expect(page.paths()).toContain('manic-video-play');
  });

  it('keeps the first campaign code and skips a broken parameter', () => {
    const first = boot('?utm_campaign=sm_manic_a_fb_org&utm_campaign=sm_manic_b_fb_org');
    play(first, first.video);
    advance(first, first.video, 15);
    expect(first.campaignPaths()).toEqual(['manic-15s-a-fb-org']);

    const recovered = boot('?utm_campaign=%ZZ&utm_campaign=%20%20&utm_campaign=sm_manic_b_ig_story_org');
    play(recovered, recovered.video);
    advance(recovered, recovered.video, 15);
    expect(recovered.campaignPaths()).toEqual(['manic-15s-b-ig-story-org']);
  });

  it('keeps existing homepage events and stores nothing about the visitor', () => {
    const page = boot('?utm_campaign=sm_manic_a_t1_fb_paid&fbclid=secret&email=fan@example.com');
    page.win.document.querySelector('.site-nav a').click();
    page.win.document.querySelector('.social-link').click();
    play(page, page.video);
    expect(page.paths()).toEqual(['nav-listen', 'social-instagram', 'manic-video-play']);
    advance(page, page.video, 15);
    expect(page.campaignPaths()).toEqual(['manic-15s-a-fb-paid']);
    expect(page.paths()).toEqual([
      'nav-listen', 'social-instagram', 'manic-video-play', 'manic-15s-a-fb-paid'
    ]);
    for (const [payload] of page.count.mock.calls) {
      expect(payload).toEqual({ path: payload.path, title: payload.path, event: true });
      expect(JSON.stringify(payload)).not.toMatch(/fbclid|fan@|utm_|sm_manic/);
    }
    expect(page.storage.getItem).not.toHaveBeenCalled();
    expect(page.storage.setItem).not.toHaveBeenCalled();
    expect(page.win.document.cookie).toBe('');
  });

  it('recognizes Manic audio from its file when the player API is absent', () => {
    const page = boot('?utm_campaign=sm_manic_b_t2_fb_paid', { player: false });
    page.audio.src = 'https://stalemate.band/play/stalemate/andrea.m4a';
    play(page, page.audio);
    advance(page, page.audio, 20);
    expect(page.campaignPaths()).toEqual([]);
    page.audio.src = 'https://stalemate.band/play/stalemate/manic.m4a';
    play(page, page.audio);
    advance(page, page.audio, 15);
    expect(page.campaignPaths()).toEqual(['manic-15s-b-fb-paid']);
  });

  it('counts an intentional play from the on-site Manic button', async () => {
    vi.useFakeTimers();
    const dom = new JSDOM(`<!doctype html><html><body>
      <figure id="manic-video"><video class="hero-video__player"></video></figure>
      <button type="button" data-site-play="manic">Play Manic</button>
      <button type="button" data-site-play="andrea">Play Andrea</button>
    </body></html>`, {
      url: 'https://stalemate.band/?utm_campaign=sm_manic_a_reserve_ig_paid',
      runScripts: 'outside-only'
    });
    const win = dom.window;
    windows.push(win);
    vi.spyOn(win.document, 'visibilityState', 'get').mockReturnValue('hidden');
    const count = vi.fn();
    win.goatcounter = { count };
    win.eval(prefSource);
    win.eval(playerSource);
    win.eval(trackSource);
    win.eval(siteTrackSource);
    const clock = { t: 0 };
    vi.spyOn(win.performance, 'now').mockImplementation(() => clock.t);
    win.HTMLMediaElement.prototype.play = function () {
      controllable(this);
      this.paused = false;
      this.dispatchEvent(new win.Event('play', { bubbles: true }));
      return Promise.resolve();
    };
    win.HTMLMediaElement.prototype.pause = function () {
      controllable(this);
      this.paused = true;
      this.dispatchEvent(new win.Event('pause', { bubbles: true }));
    };
    win.document.dispatchEvent(new win.Event('DOMContentLoaded'));
    win.StalemateSitePlayer.init();
    win.document.querySelector('[data-site-play="andrea"]').click();
    const audio = win.document.getElementById('stalemate-site-player');
    expect(win.StalemateSitePlayer.currentId()).toBe('andrea');
    for (let i = 0; i < 20; i += 1) {
      clock.t += 1000;
      audio.currentTime += 1;
      audio.dispatchEvent(new win.Event('timeupdate', { bubbles: true }));
    }
    win.document.querySelector('[data-site-play="manic"]').click();
    expect(win.StalemateSitePlayer.currentId()).toBe('manic');
    for (let i = 0; i < 15; i += 1) {
      clock.t += 1000;
      audio.currentTime += 1;
      audio.dispatchEvent(new win.Event('timeupdate', { bubbles: true }));
    }
    const paths = count.mock.calls.map(([event]) => event.path);
    expect(paths.filter((path) => path.startsWith('manic-15s-'))).toEqual(['manic-15s-a-reserve-ig-paid']);
  });

  it('does not add storage, cookies, or a Meta pixel to the homepage tracker', () => {
    expect(siteTrackSource).not.toMatch(/localStorage|sessionStorage|document\.cookie|fbq|facebook\.net|fbevents/);
    expect(trackSource).not.toMatch(/localStorage|sessionStorage|document\.cookie|fbq|facebook\.net|fbevents/);
    const html = readFileSync(join(repoRoot, 'index.html'), 'utf8');
    expect(html).toContain('js/track.js');
    expect(html).toContain('js/site-track.js');
    expect(html).toContain('id="manic-video"');
    expect(html).toContain('data-site-play="manic"');
    expect(html).not.toMatch(/fbq|connect\.facebook|fbevents/);
  });
});
