/* Privacy-safe GoatCounter event helper for stalemate.band */
(function () {
  'use strict';
  if (typeof window === 'undefined' || !window.document) return;
  var queue = [];
  var MAX_QUEUE = 5;
  var onceKeys = Object.create(null);
  // Callers sometimes derive a label from a link. Only published categories may leave the page.
  var fixedEvents = new Set([
    'andrea-sing-along', 'arcade-open', 'hangout-open', 'hub-open', 'hub-card-all-games', 'hub-card-listen-link',
    'hub-card-shot-turdanoid', 'hub-card-shot-turdomania',
    'show-directions', 'show-details', 'show-ticket-rockin-october',
    'show-cta-header', 'show-cta-hero', 'show-cta-under-video', 'show-cta-next-fallback',
    'manic-video-play', 'music-ingame-play', 'music-ingame-mute',
    'gameover-turdanoid-listen-manic', 'gameover-turdanoid-share', 'gameover-turdanoid-show'
  ]);
  // GoatCounter assigns utm_campaign on pageviews only (`if !h.Event`), so each
  // qualifying Manic play uses a fixed event path. The raw query is never a name.
  // Meta {{site_source_name}} is fb, ig, msg, an, or th; only fb and ig are approved.
  var manicCampaignEvents = Object.create(null);
  [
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
  ].forEach(function (pair) {
    manicCampaignEvents[pair[0]] = pair[1];
    fixedEvents.add(pair[1]);
  });

  function manicCampaignEvent(campaign) {
    var key = String(campaign == null ? '' : campaign).trim().toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(manicCampaignEvents, key)) return '';
    return manicCampaignEvents[key];
  }
  var eventFamilies = [
    /^nav-(home|games|listen|about|contact|shows|hang-out)$/,
    /^social-(instagram|youtube|facebook|bandcamp|spotify)$/,
    /^music-(apple|spotify|youtube|bandcamp)$/,
    /^scroll-(home|404)-(25|50|75|100)$/,
    /^engagement-(home|arcade)-(30|120|300)s$/,
    /^hub-card-(game-)?(turdanoid|turdtris|turdjack|crapjack|crapeights|turdrummy|turdspades|turdomania|chess|turdrush|neon-arkanoid)$/,
    /^play-(turdanoid|turdtris|turdjack|crapeights|turdrummy|turdspades|turdomania|neon-arkanoid)-(start|over|dur-(lt30s|30s-2m|2-5m|5-15m|15m)|level-([1-9]|10plus))$/
  ];

  function sanitize(name) {
    if (name == null) return '';
    var s = String(name).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-');
    if (s.length > 60) s = s.slice(0, 60);
    if (s.charAt(0) === '-') s = s.slice(1);
    if (s.charAt(s.length - 1) === '-') s = s.slice(0, -1);
    return s;
  }

  function deliver(path) {
    try {
      window.goatcounter.count({ path: path, title: path, event: true });
    } catch (e) {
      // Analytics is best-effort: drop failed events without interrupting the site.
    }
  }

  function send(name) {
    var path = sanitize(name);
    if (!fixedEvents.has(path) && !eventFamilies.some(function (family) { return family.test(path); })) return;
    if (window.goatcounter && typeof window.goatcounter.count === 'function') {
      deliver(path);
      return;
    }
    if (queue.length < MAX_QUEUE) queue.push(path);
  }

  function flush() {
    if (!window.goatcounter || typeof window.goatcounter.count !== 'function') return;
    while (queue.length) {
      var n = queue.shift();
      deliver(n);
    }
  }

  function durBucket(seconds) {
    var s = Number(seconds);
    if (!isFinite(s) || s < 0) s = 0;
    if (s < 30) return 'lt30s';
    if (s < 120) return '30s-2m';
    if (s < 300) return '2-5m';
    if (s < 900) return '5-15m';
    return '15m+';
  }

  function levelCap(n) {
    var v = Math.floor(Number(n));
    if (!isFinite(v) || v < 1) return '1';
    if (v >= 10) return '10plus';
    return String(v);
  }

  function once(name, fn) {
    var key = sanitize(name);
    if (!key || onceKeys[key]) return;
    onceKeys[key] = 1;
    if (typeof fn === 'function') fn();
  }

  function trackForeground(page) {
    if (page !== 'home' && page !== 'arcade') return;
    once('engagement-' + page, function () {
      var marks = [30, 120, 300];
      var next = 0;
      var elapsed = 0;
      var visibleSince = null;
      var pageHidden = false;
      var timer;

      function update() {
        window.clearTimeout(timer);
        var now = performance.now();
        if (visibleSince !== null) elapsed += now - visibleSince;
        while (next < marks.length && elapsed >= marks[next] * 1000) {
          send('engagement-' + page + '-' + marks[next] + 's');
          next++;
        }
        visibleSince = !pageHidden && document.visibilityState === 'visible' ? now : null;
        if (visibleSince !== null && next < marks.length) {
          timer = window.setTimeout(update, Math.ceil(marks[next] * 1000 - elapsed));
        }
      }

      document.addEventListener('visibilitychange', update);
      window.addEventListener('pagehide', function () { pageHidden = true; update(); });
      window.addEventListener('pageshow', function () { pageHidden = false; update(); });
      update();
    });
  }

  window.smTrack = send;
  window.smManicCampaignEvent = manicCampaignEvent;
  window.smDurBucket = durBucket;
  window.smLevelCap = levelCap;
  window.smOnce = once;
  window.smTrackFlush = flush;
  window.smTrackForeground = trackForeground;

  window.addEventListener('load', flush);
  var poll = setInterval(function () {
    if (window.goatcounter && typeof window.goatcounter.count === 'function') {
      flush();
      clearInterval(poll);
    }
  }, 50);
  setTimeout(function () { clearInterval(poll); }, 15000);
})();
