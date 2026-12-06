/* Opt-in fullscreen for dedicated arcade game pages. */
(() => {
  'use strict';

  const root = document.documentElement;
  const tools = document.querySelector('[data-suite-game-view-tools]');
  if (!tools) return;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'suite-game-view-button';
  const icon = document.createElement('span');
  icon.className = 'suite-game-view-icon';
  icon.setAttribute('aria-hidden', 'true');
  button.append(icon);
  tools.append(button);

  let mode = '';
  let switching = false;

  function canRequestFullscreen() {
    return typeof root.requestFullscreen === 'function' && document.fullscreenEnabled !== false;
  }

  function updateButton() {
    const label = mode === 'native' ? 'Exit full screen'
      : mode === 'expanded' ? 'Exit expanded game'
      : canRequestFullscreen() ? 'Enter full screen' : 'Expand game';
    button.setAttribute('aria-label', label);
    button.title = label;
  }

  function setMode(next) {
    if (mode === next) return;
    mode = next;
    if (mode) root.dataset.suiteGameView = mode;
    else delete root.dataset.suiteGameView;
    updateButton();
    // Existing game layout code measures the board again when optional chrome changes.
    window.requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }

  button.addEventListener('click', async () => {
    if (switching) return;
    switching = true;
    const previousMode = mode;
    const previousFocus = document.activeElement;
    try {
      if (mode === 'native') {
        if (document.fullscreenElement === root) {
          if (typeof document.exitFullscreen !== 'function') return;
          try { await document.exitFullscreen(); } catch { return; }
        }
        setMode('');
      } else if (mode === 'expanded') {
        setMode('');
      } else {
        if (canRequestFullscreen()) {
          try {
            await root.requestFullscreen({ navigationUI: 'hide' });
            if (document.fullscreenElement === root) {
              setMode('native');
              return;
            }
          } catch {
            // A browser can expose the API but deny it for this device or tab.
          }
        }
        setMode('expanded');
      }
    } finally {
      switching = false;
      const playfield = document.querySelector('[data-suite-game-view-focus]');
      // Return keyboard control to the game when activating the view button.
      if (mode !== previousMode &&
          [button, previousFocus, document.body].includes(document.activeElement) &&
          playfield && !playfield.closest('[inert], [hidden]')) {
        playfield.focus({ preventScroll: true });
      }
    }
  });

  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement === root && (switching || mode === 'native')) setMode('native');
    else if (mode === 'native') setMode('');
    else updateButton();
  });

  // Keep game-wide Escape bindings. When the view button has focus,
  // Escape is also a direct way to leave the expanded view.
  button.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || mode !== 'expanded') return;
    event.preventDefault();
    event.stopPropagation();
    setMode('');
  });

  updateButton();
  if (window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches) {
    setMode('expanded');
  }
})();
