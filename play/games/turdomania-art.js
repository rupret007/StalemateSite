// Confirm the footprint of a pop without moving its score or input targets.
export function showTurdomaniaPop(board, cells, cols, rows) {
  const { ownerDocument: document } = board;
  const window = document.defaultView;
  if (!cells.length || window.matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)').matches) return;

  const overlay = document.createElement('span');
  overlay.className = 'mania-pop-art';
  overlay.setAttribute('aria-hidden', 'true');
  const count = Math.min(cells.length, 12);
  const size = cells.length >= 6 ? 1.40 : 1.26;
  overlay.style.setProperty('--mania-w', `${100 * size / cols}%`);
  overlay.style.setProperty('--mania-h', `${100 * size / rows}%`);
  for (let index = 0; index < count; index++) {
    const [col, row] = cells[Math.floor(index * cells.length / count)];
    const ripple = document.createElement('span');
    ripple.style.setProperty('--mania-x', `${100 * (col + 0.5) / cols}%`);
    ripple.style.setProperty('--mania-y', `${100 * (rows - row - 0.5) / rows}%`);
    overlay.appendChild(ripple);
  }
  board.querySelector(':scope > .mania-pop-art')?.remove();
  board.appendChild(overlay);
  window.setTimeout(() => overlay.remove(), 260);
}
