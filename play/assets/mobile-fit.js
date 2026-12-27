/* Shared phone layout plumbing. Game rules, input handlers and audio stay game-owned. */
(() => {
  'use strict';
  const root = document.documentElement;
  const game = root.dataset.mobileGame;
  const phone = matchMedia('(max-width: 980px)');
  const landscape = matchMedia('(orientation: landscape)');
  const pagers = [];
  const placements = new Map();
  const neonCanvasStyles = new WeakMap();
  function move(element, parent) {
    if (!element || !parent || element.parentNode === parent || element.contains(parent)) return;
    if (!placements.has(element)) placements.set(element, {parent:element.parentNode, next:element.nextSibling});
    parent.append(element);
  }
  let frame;
  const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fit); };
  function canvasFit(canvas, host, aspect, reserve = 0) {
    if (!canvas || !host) return;
    if (game === 'neon-arkanoid' && !neonCanvasStyles.has(canvas)) {
      neonCanvasStyles.set(canvas, [[canvas, 'width'], [canvas, 'height'], [canvas.parentElement, 'width']].map(([element, property]) => ({
        element, property, value:element.style.getPropertyValue(property), priority:element.style.getPropertyPriority(property)
      })));
    }
    const height = Math.max(1, host.clientHeight - reserve);
    const width = Math.max(1, Math.min(host.clientWidth - 12, height * aspect));
    canvas.style.setProperty('width', `${width}px`, 'important');
    canvas.style.setProperty('height', `${width / aspect}px`, 'important');
    if (game === 'neon-arkanoid') canvas.parentElement.style.width = `${width}px`;
  }
  function updateFooter() {
    const strip = document.querySelector('.stalemate-strip');
    const musicStatus = document.getElementById('suite-music-status');
    const footer = `${(strip ? strip.getBoundingClientRect().height : 0) + (musicStatus ? musicStatus.getBoundingClientRect().height : 0)}px`;
    if (root.style.getPropertyValue('--mobile-footer') !== footer) {
      root.style.setProperty('--mobile-footer', footer);
      window.dispatchEvent(new Event('resize'));
    }
  }
  function fit() {
    placeSettings();
    updateFooter();
    pagers.forEach(update => update());
    if (!phone.matches) {
      if (game === 'neon-arkanoid') {
        const canvas = document.getElementById('gameCanvas');
        const styles = neonCanvasStyles.get(canvas);
        if (styles) {
          styles.forEach(({element, property, value, priority}) => {
            if (value) element.style.setProperty(property, value, priority);
            else element.style.removeProperty(property);
          });
          neonCanvasStyles.delete(canvas);
        }
      }
      return;
    }
    if (game === 'turdjack') {
      document.querySelectorAll('#dealerCards, #playerCards, #splitCards').forEach(hand => {
        const count = hand.children.length;
        const step = count > 1 ? Math.max(24, Math.min(54, (hand.clientWidth - 4 - 54) / (count - 1))) : 54;
        hand.style.setProperty('--mobile-jack-overlap', `${54 - step}px`);
        const bottom = Math.min(hand.parentElement.getBoundingClientRect().bottom,
          (hand.closest('.table')?.getBoundingClientRect().bottom || innerHeight) - 6,
          document.getElementById('suite-music-status')?.getBoundingClientRect().top || innerHeight);
        const height = Math.max(44, Math.min(75, bottom - hand.getBoundingClientRect().top - 4));
        hand.style.setProperty('--mobile-jack-card-height', `${height}px`);
      });
    }
    if (game === 'turdtris') canvasFit(document.querySelector('#game'), document.querySelector('.game-grid'), 0.5, 14);
    if (game === 'neon-arkanoid') canvasFit(document.querySelector('#gameCanvas'), document.querySelector('.play-area'), 1.5, 4);
  }
  function handPager(hand) {
    if (!hand) return;
    const nav = document.createElement('nav');
    nav.className = 'mobile-hand-pager mobile-hand-pages';
    nav.setAttribute('aria-label', 'Browse your hand');
    const prev = document.createElement('button');
    const next = document.createElement('button');
    const label = document.createElement('span');
    label.setAttribute('aria-live', 'polite');
    prev.type = next.type = 'button';
    prev.textContent = '‹'; next.textContent = '›';
    prev.setAttribute('aria-label', 'Previous cards'); next.setAttribute('aria-label', 'Next cards');
    nav.append(prev, label, next);
    hand.before(nav);
    let start = 0;
    let size = 5;
    function update() {
      const cards = [...hand.querySelectorAll('button, .card')];
      const fitted = phone.matches && (window.innerWidth >= 360 || game === 'crapeights');
      const paginate = game === 'crapeights';
      hand.classList.toggle('mobile-hand', fitted);
      // Width comes from the hand, since landscape tables use side-by-side columns.
      size = Math.max(1, Math.min(8, Math.floor((hand.clientWidth - 4) / 48)));
      // Help with the new deal once, when the player can first act.
      if (paginate && hand.hasAttribute('data-reveal-opening-play')) {
        const ready = card => card.getAttribute('aria-disabled') === 'false';
        if (cards.some(ready)) {
          hand.removeAttribute('data-reveal-opening-play');
          const firstPlayable = cards.findIndex(card => ready(card) && card.classList.contains('playable'));
          if (fitted && firstPlayable >= 0) start = Math.floor(firstPlayable / size) * size;
        }
      }
      start = Math.min(start, Math.max(0, Math.ceil(cards.length / size) - 1) * size);
      nav.hidden = !fitted || !paginate || cards.length <= size;
      const shortLandscape = innerWidth > innerHeight && innerHeight <= 400;
      const cardHeight = paginate ? 84 : shortLandscape ? 44 : 64;
      hand.style.setProperty('--mobile-hand-height', `${paginate ? 88 : Math.max(1, Math.ceil(cards.length / size)) * (cardHeight + 4)}px`);
      hand.style.setProperty('--mobile-card-height', `${cardHeight}px`);
      hand.style.setProperty('--hand-columns', size);
      const text = `${Math.min(start + 1, cards.length)}–${Math.min(start + size, cards.length)} / ${cards.length}`;
      if (label.textContent !== text) label.textContent = text;
      prev.disabled = start === 0; next.disabled = start + size >= cards.length;
      cards.forEach((card, i) => {
        const hidden = fitted && paginate && (i < start || i >= start + size);
        card.classList.toggle('mobile-card-hidden', hidden);
        card.hidden = hidden;
      });
    }
    function browse(change) {
      hand.removeAttribute('data-reveal-opening-play');
      start = Math.max(0, start + change * size);
      update();
    }
    prev.addEventListener('click', () => browse(-1));
    next.addEventListener('click', () => browse(1));
    function reveal(card) {
      const index = [...hand.querySelectorAll('button, .card')].indexOf(card);
      if (index < 0) return;
      hand.removeAttribute('data-reveal-opening-play');
      if (index < start || index >= start + size) { start = Math.floor(index / size) * size; update(); }
    }
    // Hidden cards cannot receive focus. Reveal the intended page before the
    // game's keyboard handler calls focus, then retain native focus behavior.
    hand.addEventListener('suite:hand-reveal', event => reveal(event.detail?.card));
    hand.addEventListener('focusin', event => reveal(event.target));
    // A game render can replace card classes. Reapply paging synchronously so
    // hidden cards never briefly reappear beneath the action dock.
    hand.addEventListener('suite:hand-rendered', update);
    new MutationObserver(schedule).observe(hand, { childList:true, subtree:true });
    pagers.push(update);
  }
  function placeSettings() {
    if (game === 'turdtris') {
      const pause = document.getElementById('pauseOverlay');
      const focused = pause?.contains(document.activeElement) ? document.activeElement : null;
      // In landscape the pause sheet needs to clear the playfield's isolated stacking layer.
      if (phone.matches && landscape.matches) move(pause, document.body);
      else if (placements.has(pause)) {
        const place = placements.get(pause);
        place.parent.insertBefore(pause, place.next?.parentNode === place.parent ? place.next : null);
        placements.delete(pause);
      }
      if (focused && document.activeElement !== focused) focused.focus({ preventScroll: true });
    }
    if (!phone.matches) {
      [...placements.entries()].reverse().forEach(([element, place]) => place.parent.insertBefore(element, place.next?.parentNode === place.parent ? place.next : null));
      placements.clear();
      return;
    }
    document.querySelectorAll('.welcome-card, .guide-card, #welcomeGuide .overlay-card, #guideOverlay .overlay-card, #howToPlay .how-card').forEach(card => {
      let details = card.querySelector(':scope > .mobile-guide-details');
      if (!details) {
        details = document.createElement('details');
        details.className = 'mobile-guide-details';
        const summary = document.createElement('summary');
        summary.textContent = 'Rules & tips';
        const body = document.createElement('div');
        details.append(summary, body);
        card.append(details);
      }
      const intro = card.querySelector(':scope > p');
      [...card.children].forEach(child => {
        if (child === details || child === intro || child.matches('h1, h2, .welcome-actions, .overlay-actions, .guide-actions, .attract-modes')) return;
        move(child, details.lastElementChild);
      });
    });
    let menu = document.querySelector('.mobile-menu-actions, .table-menu .actions');
    if (game === 'turdrummy' && !document.querySelector('.mobile-settings')) {
      const details = document.createElement('details');
      details.className = 'mobile-settings';
      const summary = document.createElement('summary');
      summary.textContent = 'Rummy menu';
      const panel = document.createElement('div');
      panel.className = 'mobile-settings-panel';
      details.append(summary, panel);
      details.addEventListener('click', event => {
        if (event.target.closest('#quickGuideBtn, #newRoundBtn, #resetMatchBtn')) details.open = false;
      });
      document.querySelector('.topbar').append(details);
      ['.tr-difficulty-topbar'].forEach(selector => {
        const element = document.querySelector(selector);
        if (element) move(element, panel);
      });
    }
    menu = document.querySelector('.mobile-settings-panel') || menu;
    if (game === 'turdrummy') ['.tr-difficulty-topbar', '.top-links'].forEach(selector => move(document.querySelector(selector), menu));
    if (game === 'turdrummy') {
      const drawer = document.querySelector('.tr-drawer');
      // Brief coaching needs the center band. Restore the familiar stats
      // drawer below the hand once coaching ends in portrait.
      if (innerWidth > innerHeight || document.querySelector('.coach:not([hidden])')) move(drawer, menu);
      else if (placements.has(drawer)) {
        const place = placements.get(drawer);
        place.parent.insertBefore(drawer, place.next?.parentNode === place.parent ? place.next : null);
        placements.delete(drawer);
      }
    }
    if (menu) {
      const settings = game === 'turdtris' ? ['#suite-difficulty-mount', '.run-settings']
        : game === 'crapeights' ? ['#suite-difficulty-mount']
        : game === 'turdjack' ? ['.mobile-pit-extra', '#suite-difficulty-mount']
        : game === 'neon-arkanoid' ? ['.suite-difficulty'] : [];
      settings.forEach(selector => {
        const element = document.querySelector(selector);
        move(element, menu);
      });
    }
    move(document.querySelector('#suite-music-toggle'), document.body);
    move(document.querySelector('#suite-arcade-a11y-mount'), document.body);
    // A fixed result sheet must escape the playfield's isolated stacking layer.
    if (game === 'turdtris') move(document.getElementById('gameOverOverlay'), document.body);

  }
  function init() {
    placeSettings();
    const observedFooters = new WeakSet();
    const footerObserver = new ResizeObserver(schedule);
    function watchFooters() {
      document.querySelectorAll('.stalemate-strip, #suite-music-status').forEach(footer => {
        if (observedFooters.has(footer)) return;
        observedFooters.add(footer);
        footerObserver.observe(footer);
      });
      // The shared player can arrive after the initial frame and fallback timer.
      // Reserve its space before a subsequent touch, even without a window resize.
      updateFooter();
    }
    new MutationObserver(() => { placeSettings(); watchFooters(); }).observe(document.body, { childList:true, subtree:true });
    if (['crapeights', 'turdrummy'].includes(game)) handPager(document.querySelector('#playerHand'));
    if (game === 'turdjack') document.querySelectorAll('#dealerCards, #playerCards, #splitCards').forEach(hand => {
      new MutationObserver(schedule).observe(hand, { childList:true });
      new ResizeObserver(schedule).observe(hand.parentElement);
    });
    // Spades owns a two-row index-clear fan in turdspades-phone-hand.js.
    // The shared pager's .mobile-hand grid would steal those tap targets.
    const host = document.querySelector(game === 'turdtris' ? '.game-grid' : '.play-area');
    if (host) new ResizeObserver(schedule).observe(host);
    watchFooters();
    fit();
    // The suite can insert controls after dynamic imports; refit after its first layout.
    setTimeout(schedule, 500);
  }
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', schedule);
  window.addEventListener('turdrummy:coach-visibility', schedule);
  window.visualViewport?.addEventListener('resize', schedule);
  phone.addEventListener('change', schedule);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
