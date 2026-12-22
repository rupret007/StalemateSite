// SPDX-License-Identifier: GPL-3.0-or-later
// Maurizio Monge's Spatial pieces, MIT; configured SVGs are self-hosted.
// Exact art/source pins and modifications: assets/chess/board-vendor-lock.json.
// Rule reminders, not tactical evaluations. The legal-move generator still
// decides which destinations are safe in the current position.
export const PIECE_GUIDE = Object.freeze({
  p: { name: 'Pawn', reminder: 'Pawns move forward into empty squares and capture diagonally.', detail: 'One square toward the far end, or two from its starting square if clear. Captures one square diagonally.' },
  n: { name: 'Knight', reminder: 'Knights jump two squares one way and one across.', detail: 'An L shape: two squares in one direction, then one across. The only piece that can jump over others.' },
  b: { name: 'Bishop', reminder: 'Bishops move diagonally without jumping over pieces.', detail: 'Any distance diagonally, staying on the same square color. Other pieces block its path.' },
  r: { name: 'Rook', reminder: 'Rooks move along a row or column without jumping over pieces.', detail: 'Any distance along a row or column. Other pieces block its path.' },
  q: { name: 'Queen', reminder: 'Queens move straight or diagonally without jumping over pieces.', detail: 'Any distance along a row, column or diagonal. Other pieces block its path.' },
  k: { name: 'King', reminder: 'Kings move one square, or castle when allowed. Keep your king out of check.', detail: 'One square in any direction, always out of attack. Castling is a special move explained below.' }
});
const atlasRoles = 'pnbrqk';
const atlasUrl = new globalThis.URL('../assets/chess/royal-flush-pieces.webp', import.meta.url).href;
let atlasReady;

export function chessPiecePosition(type, color) {
  return `--chess-piece-column:${atlasRoles.indexOf(type) * 20}%;--chess-piece-row:${color === 'b' ? 100 : 0}%`;
}

// Cache just the two resting shadows at the atlas resolution. Keep the
// original artwork on top and let active moves use their lifted CSS shadows.
async function prepareBoardShadows(element, image) {
  if (!element.querySelector('#board')) return;
  const phone = globalThis.matchMedia('(max-width: 520px)');
  if (!phone.matches) await new Promise(resolve => phone.addEventListener('change', resolve, { once: true }));

  const canvas = element.ownerDocument.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Match the palette in solo-play-finish.css. Each 80px cell displays at
  // about 44 CSS pixels on a phone. Canvas blur uses twice the CSS sigma.
  const size = canvas.height / 2;
  const scale = size / 44;
  function shade(row, offset, blur, color) {
    ctx.shadowOffsetX = canvas.width;
    ctx.shadowOffsetY = offset * scale;
    ctx.shadowBlur = 2 * blur * scale;
    ctx.shadowColor = color;
    // Draw offscreen and clip each shadow to its own sprite.
    for (let x = 0; x < canvas.width; x += size) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, row, size, size);
      ctx.clip();
      ctx.drawImage(image, x, row, size, size, x - canvas.width, row, size, size);
      ctx.restore();
    }
  }
  shade(0, 1, 1, '#011120');
  shade(0, -1, .5, '#152434');
  shade(size, 1.5, 1, '#08121d66');
  shade(size, 0, 1.15, '#fff4d6');

  const blob = await new Promise(resolve => canvas.toBlob(resolve));
  if (!blob) return;
  // One document-scoped URL survives rematches and rotation until unload.
  const url = globalThis.URL.createObjectURL(blob);
  const shadows = new globalThis.Image();
  shadows.src = url;
  try {
    await shadows.decode();
  } catch {
    globalThis.URL.revokeObjectURL(url);
    return;
  }
  element.style.setProperty('--chess-rest-shadow', 'url("' + url + '")');
  element.setAttribute('data-chess-shadows', '');
}

// Use the licensed SVGs until the complete sprite sheet has decoded. All
// consumers retain those SVGs while forced colors are on or if loading fails.
export function preferChessArtwork(element) {
  if (!globalThis.Image) return;
  atlasReady ??= new Promise(resolve => {
    const image = new globalThis.Image();
    image.onload = async () => {
      try {
        await image.decode?.();
        resolve(image.naturalWidth === 480 && image.naturalHeight === 160 ? image : null);
      } catch {
        resolve(false);
      }
    };
    image.onerror = () => resolve(false);
    image.src = atlasUrl;
  });
  void atlasReady.then(image => {
    if (!image) return;
    element.style.setProperty('--chess-atlas-image', `url("${atlasUrl}")`);
    element.setAttribute('data-chess-atlas', '');
    // Canvas or decoding may be unavailable. Keep the original CSS in that case.
    void prepareBoardShadows(element, image).catch(() => {});
  });
}

export function pieceSvg(type, color) {
  if (!PIECE_GUIDE[type] || !['w', 'b'].includes(color)) { return ''; }
  const source = new globalThis.URL(`../assets/chess/pieces/spatial-${color}${type}.svg`, import.meta.url).href;
  return `<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false" data-color="${color}" class="chess-piece-figure" style="${chessPiecePosition(type, color)}"><image href="${source}" width="48" height="48"/></svg>`;
}

export async function loadPieceArtwork() {
  await Promise.all(['w', 'b'].flatMap(color => Object.keys(PIECE_GUIDE).map(type => new Promise((resolve, reject) => {
    const image = new globalThis.Image();
    image.onload = () => image.naturalWidth ? resolve() : reject(new Error('The chess pieces could not load.'));
    image.onerror = () => reject(new Error('The chess pieces could not load.'));
    image.src = new globalThis.URL(`../assets/chess/pieces/spatial-${color}${type}.svg`, import.meta.url).href;
  }))));
}

// The board displays rank 8 at the top, and Black's view rotates the same move.
export function moveHeading(from, to, flipped) {
  const horizontal = to.charCodeAt(0) - from.charCodeAt(0);
  const vertical = Number(from[1]) - Number(to[1]);
  return Math.atan2(vertical, horizontal) * 180 / Math.PI + (flipped ? 180 : 0);
}
