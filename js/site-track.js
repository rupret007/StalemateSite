/* Main-site click, scroll, and video events (home + 404). */
(function () {
  'use strict';
  var track = window.smTrack;
  if (!track) return;

  var page = document.body.classList.contains('lost-page-body') ? '404' : 'home';
  if (page === 'home' && typeof window.smTrackForeground === 'function') window.smTrackForeground('home');

  function host(href) {
    try { return new URL(href, location.href).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
  }

  function socialNetwork(h) {
    if (h.indexOf('instagram.') !== -1) return 'instagram';
    if (h.indexOf('youtube.') !== -1 || h === 'youtu.be') return 'youtube';
    if (h.indexOf('facebook.') !== -1) return 'facebook';
    if (h.indexOf('bandcamp.') !== -1) return 'bandcamp';
    if (h.indexOf('spotify.') !== -1) return 'spotify';
    return '';
  }

  function musicEvent(h) {
    if (h.indexOf('music.apple.') !== -1) return 'music-apple';
    if (h.indexOf('spotify.') !== -1) return 'music-spotify';
    if (h.indexOf('youtube.') !== -1 || h === 'youtu.be') return 'music-youtube';
    if (h.indexOf('bandcamp.') !== -1) return 'music-bandcamp';
    return '';
  }

  function navTarget(href) {
    if (!href || href.charAt(0) !== '#') return '';
    var id = href.slice(1).toLowerCase();
    if (id === 'top' || id === 'home') return 'home';
    if (id === 'games') return 'games';
    if (id === 'listen') return 'listen';
    if (id === 'about' || id === 'about-link') return 'about';
    if (id === 'contact') return 'contact';
    return id.replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').slice(0, 40) || 'link';
  }

  function venueSlug(href) {
    try {
      var u = new URL(href, location.href);
      var parts = u.pathname.split('/').filter(Boolean);
      return (parts[parts.length - 1] || u.hostname.split('.')[0] || 'venue').toLowerCase().replace(/[^a-z0-9-]/g, '-');
    } catch (e) { return 'venue'; }
  }

  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!el) return;

    var href = el.getAttribute('href') || '';
    var h = host(href);

    if (el.classList.contains('social-link')) {
      var sn = socialNetwork(h);
      if (sn) { track('social-' + sn); return; }
    }

    var inListen = el.closest('#listen, .listen-list, .listen-album');
    if (inListen || musicEvent(h)) {
      var me = musicEvent(h);
      if (me) { track(me); return; }
    }

    if (h === 'studio801.ticketspice.com' && new URL(href, location.href).pathname.replace(/\/$/, '') === '/rockin-october') {
      track('show-ticket-rockin-october');
      return;
    }

    if (h.indexOf('rockinoctober.') !== -1) {
      var label = (el.textContent || '').trim().toLowerCase();
      if (label.indexOf('ticket') !== -1) {
        track('show-ticket-' + venueSlug(href));
      } else {
        track('show-details');
      }
      return;
    }

    if (el.closest('.site-nav, footer nav[aria-label]')) {
      var nt = navTarget(href);
      if (nt) track('nav-' + nt);
    }
  }, true);

  var video = document.querySelector('video.hero-video__player');
  if (video) {
    video.addEventListener('play', function () { track('manic-video-play'); }, { passive: true });
  }

  var scrollMarks = { 25: false, 50: false, 75: false, 100: false };
  var scrollTimer = 0;
  function onScroll() {
    if (scrollTimer) return;
    scrollTimer = window.setTimeout(function () {
      scrollTimer = 0;
      var doc = document.documentElement;
      var max = Math.max(1, doc.scrollHeight - doc.clientHeight);
      var pct = Math.min(100, Math.round((window.scrollY / max) * 100));
      [25, 50, 75, 100].forEach(function (mark) {
        if (pct >= mark && !scrollMarks[mark]) {
          scrollMarks[mark] = true;
          track('scroll-' + page + '-' + mark);
        }
      });
    }, 200);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // One unmuted Manic listen per landing. GoatCounter will not stamp utm_campaign
  // on this event, so the path itself is the approved campaign. Time is real
  // playback (pauses, mutes, and seeks do not count) and is kept in memory only.
  var QUALIFY_SECONDS = 15;
  var PLAYBACK_SLOP_SECONDS = 0.3;
  var qualifyEvent = landingQualifyEvent();
  var playedSeconds = 0;
  var qualified = false;
  var activeMedia = null;
  var mediaState = new WeakMap();

  function landingCampaignValue() {
    var search = '';
    try { search = String(location.search || ''); }
    catch (e) { return ''; }
    if (search.charAt(0) === '?') search = search.slice(1);
    if (!search) return '';
    var value = '';
    var parts = search.split('&');
    for (var i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      var eq = parts[i].indexOf('=');
      var rawKey = eq === -1 ? parts[i] : parts[i].slice(0, eq);
      var rawVal = eq === -1 ? '' : parts[i].slice(eq + 1);
      var key, decoded;
      try {
        key = decodeURIComponent(rawKey.replace(/\+/g, ' ')).toLowerCase();
        decoded = decodeURIComponent(rawVal.replace(/\+/g, ' '));
      } catch (err) { continue; }
      // The counter loads asynchronously. Match its first valid campaign even
      // when this script runs first and the initial value must be discarded.
      if (decoded.length > 128 || /[\x00-\x1f\x7f@]|:\/\/|^\s*\/\//.test(decoded)) continue;
      decoded = decoded.trim();
      if (key !== 'utm_campaign' || !decoded || value) continue;
      value = decoded;
    }
    return value;
  }

  function landingQualifyEvent() {
    if (typeof window.smManicCampaignEvent !== 'function') return '';
    return window.smManicCampaignEvent(landingCampaignValue()) || '';
  }

  function mediaNow() {
    return (typeof performance !== 'undefined' && performance && typeof performance.now === 'function')
      ? performance.now()
      : Date.now();
  }

  function mediaTime(el) {
    var t = Number(el.currentTime);
    return isFinite(t) && t > 0 ? t : 0;
  }

  function mediaRate(el) {
    var rate = Number(el.playbackRate);
    return isFinite(rate) && rate > 0 ? rate : 0;
  }

  function mediaHeard(el) {
    if (!el || el.paused || el.ended || el.seeking || el.muted) return false;
    var volume = Number(el.volume);
    if (!isFinite(volume)) volume = 1;
    return volume > 0;
  }

  function isManicVideo(el) {
    return !!(el && el.tagName === 'VIDEO' && el.classList && el.classList.contains('hero-video__player') &&
      el.closest && el.closest('#manic-video'));
  }

  function isSiteAudio(el) {
    return !!(el && el.tagName === 'AUDIO' &&
      (el.id === 'stalemate-site-player' || (el.hasAttribute && el.hasAttribute('data-stalemate-site-audio'))));
  }

  function isManicNow(el) {
    if (isManicVideo(el)) return true;
    if (!isSiteAudio(el)) return false;
    var player = window.StalemateSitePlayer;
    if (player && typeof player.currentId === 'function') return player.currentId() === 'manic';
    var src = '';
    try { src = el.currentSrc || el.getAttribute('src') || ''; }
    catch (e) { src = ''; }
    return /\/manic\.m4a(?:$|[?#])/i.test(src);
  }

  function qualify() {
    if (qualified || !qualifyEvent) return;
    qualified = true;
    activeMedia = null;
    track(qualifyEvent);
  }

  function sampleMedia(el) {
    var state = mediaState.get(el);
    if (!state || qualified) return;
    var time = mediaTime(el);
    var wallNow = mediaNow();
    var wall = (wallNow - state.wall) / 1000;
    if (wall < 0) wall = 0;
    var delta = time - state.time;
    var rate = mediaRate(el);
    if (el === activeMedia && state.heard && rate > 0 && delta > 0 &&
        delta <= wall * rate + PLAYBACK_SLOP_SECONDS) {
      playedSeconds += delta;
    }
    state.time = time;
    state.wall = wallNow;
    state.heard = el === activeMedia && mediaHeard(el);
    if (playedSeconds >= QUALIFY_SECONDS) qualify();
  }

  function silence(el) {
    var state = mediaState.get(el);
    if (state) state.heard = false;
    if (activeMedia === el) activeMedia = null;
  }

  function armMedia(el) {
    if (activeMedia && activeMedia !== el) {
      sampleMedia(activeMedia);
      var previous = mediaState.get(activeMedia);
      if (previous) previous.heard = false;
    }
    activeMedia = el;
    mediaState.set(el, { time: mediaTime(el), wall: mediaNow(), heard: mediaHeard(el) });
  }

  function onManicMedia(event) {
    if (qualified) return;
    var el = event.target;
    if (!el || el.nodeType !== 1 || (!isManicVideo(el) && !isSiteAudio(el))) return;
    if (!isManicNow(el)) {
      if (activeMedia === el) silence(el);
      return;
    }
    if (event.type === 'play') {
      armMedia(el);
      return;
    }
    if (!mediaState.has(el)) return;
    if (event.type === 'seeking') {
      var seekingState = mediaState.get(el);
      if (seekingState) seekingState.heard = false;
      sampleMedia(el);
      if (seekingState && !qualified) seekingState.heard = false;
      return;
    }
    sampleMedia(el);
  }

  if (qualifyEvent) {
    ['play', 'pause', 'ended', 'emptied', 'timeupdate', 'seeking', 'seeked', 'volumechange', 'ratechange']
      .forEach(function (type) { document.addEventListener(type, onManicMedia, true); });
  }
})();
