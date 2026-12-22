/** Cached procedural art. Rendering never changes the board or scoring. */
const TAU = Math.PI * 2;
const SPRITE_SIZE = 64;
const COMPACT_PREVIEW_PIECES = 'IJLOSZT';
const COMPACT_PREVIEW_WIDTH = 96;
const COMPACT_PREVIEW_HEIGHT = 64;
// Matte Godot 4.6.1 silhouettes for narrow Hold and Next wells.
const COMPACT_PREVIEW_URL = 'data:image/png;base64,' +
  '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';
// Original Godot 4.6.1 enamel and caustic, baked as one 96 × 48 alpha atlas.
// Embedded in the versioned art module for zero extra requests or asset races.
const ENAMEL_CELL = 48;
const ENAMEL_URL = 'data:image/webp;base64,' +
  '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';
const PIECES = Object.freeze({
  I: '#72dbff', J: '#7f9dff', L: '#ffb274', O: '#ffe181',
  S: '#83f7ae', Z: '#ff8f99', T: '#d6a2ff', G: '#6f5d4f'
});
const PIECE_NAMES = Object.freeze(Object.keys(PIECES));
const PIECE_LOOKUP = Object.create(null);
for (const name of PIECE_NAMES) {
  PIECE_LOOKUP[name] = name;
  PIECE_LOOKUP[PIECES[name]] = name;
  PIECE_LOOKUP[PIECES[name].toUpperCase()] = name;
}
Object.freeze(PIECE_LOOKUP);
const EMPTY_OPTIONS = Object.freeze({});
const EMPTY_CELLS = Object.freeze([]);
const THEMES = Object.freeze([
  Object.freeze({ id: 'bathroom', name: 'Porcelain Palace', accent: '#8ff4e5', ink: '#071d26', index: 0 }),
  Object.freeze({ id: 'sewer', name: 'Midnight Sewer', accent: '#9ef58b', ink: '#101c16', index: 1 }),
  Object.freeze({ id: 'lagoon', name: 'Biolume Lagoon', accent: '#62e8ff', ink: '#0a182b', index: 2 }),
  Object.freeze({ id: 'space', name: 'Cosmic Commode', accent: '#dfa5ff', ink: '#130e28', index: 3 })
]);

function clamp(value, min = 0, max = 1) {
  return Math.min(max, Math.max(min, Number(value) || 0));
}

function motionIsReduced(value) {
  return value === true || value?.matches === true;
}

/** Four legible chapters, each lasting four levels; space stays at level 13+. */
export function themeForLevel(level = 1) {
  return THEMES[Math.min(3, Math.floor((Math.max(1, Number(level) || 1) - 1) / 4))];
}

/** All moving effects have a single, testable accessibility policy. */
export function effectPolicy(reducedMotion = false) {
  const moving = !motionIsReduced(reducedMotion);
  return {
    ambient: moving, shimmer: moving, spawn: moving, squash: moving,
    trail: moving, dust: moving, flush: moving, takeover: moving,
    flash: moving, dangerPulse: moving, particleLimit: moving ? 72 : 0
  };
}

/** Normalized progress makes animation independent of the display frame rate. */
export function effectEnvelope(kind, progress, reducedMotion = false) {
  return writeEffectEnvelope(kind, progress, reducedMotion, {});
}

// The public helper returns independent values; the renderer reuses its scratch
// envelopes so hundreds of settled tiles do not create garbage every frame.
function writeEffectEnvelope(kind, progress, reducedMotion, out) {
  const p = clamp(progress);
  const moving = !motionIsReduced(reducedMotion);
  out.alpha = 1; out.scaleX = 1; out.scaleY = 1; out.rotation = 0; out.offsetY = 0;
  if (p === 1 && (kind === 'spawn' || kind === 'lock')) { return out; }
  if (kind === 'spawn' && moving) {
    const scale = 1 - 0.24 * Math.pow(1 - p, 2) + Math.sin(p * Math.PI) * 0.1;
    out.scaleX = out.scaleY = scale;
  } else if (kind === 'lock' && moving) {
    const squash = Math.sin(p * Math.PI) * Math.pow(1 - p, 0.5) * 0.15;
    out.scaleX = 1 + squash * 0.7;
    out.scaleY = 1 - squash;
    out.offsetY = squash * 0.5;
  } else if (kind === 'flush') {
    out.alpha = 1 - p;
    if (moving) {
      out.scaleX = out.scaleY = Math.max(0.02, 1 - p * p);
      out.rotation = p * p * TAU;
      out.offsetY = p * p * 0.7;
    }
  } else if (kind === 'trail' || kind === 'dust') {
    out.alpha = moving ? (1 - p) * (1 - p) : 0;
  } else if (kind === 'takeover') {
    out.alpha = Math.min(1, p * 10, (1 - p) * 6);
    if (moving) {
      out.scaleX = out.scaleY = 0.86 + Math.min(1, p * 5) * 0.14;
    }
  }
  return out;
}

function roundPath(ctx, x, y, w, h, radius) {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function circle(ctx, x, y, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fill();
}

function shade(color, amount) {
  const raw = color.replace('#', '');
  const rgb = [0, 2, 4].map((i) => clamp(parseInt(raw.slice(i, i + 2), 16) + amount, 0, 255));
  return `rgb(${rgb.join(',')})`;
}

function resolvePiece(value) {
  return PIECE_LOOKUP[value] || PIECE_LOOKUP[String(value).toLowerCase()] || 'G';
}

function drawFace(ctx, name) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#102830';
  ctx.fillStyle = '#102830';
  ctx.lineWidth = 2.4;
  ctx.globalAlpha = 0.86;
  const eye = (x, y, wink) => {
    if (wink) {
      ctx.beginPath();
      ctx.moveTo(x - 4, y);
      ctx.quadraticCurveTo(x, y + 2.6, x + 4, y);
      ctx.stroke();
    } else {
      ctx.fillRect(x - 2.1, y - 3.4, 4.2, 6.6);
    }
  };
  if (name === 'O') {
    eye(23, 31); eye(41, 31);
    ctx.beginPath(); ctx.arc(32, 43, 3.2, 0, TAU); ctx.stroke();
  } else if (name === 'I') {
    eye(23, 32); eye(41, 32);
    ctx.beginPath(); ctx.moveTo(26, 43); ctx.lineTo(38, 43); ctx.stroke();
  } else if (name === 'J') {
    ctx.beginPath(); ctx.moveTo(19, 27); ctx.quadraticCurveTo(24, 24, 29, 28); ctx.stroke();
    eye(23, 33); eye(41, 32);
    ctx.beginPath(); ctx.moveTo(26, 43); ctx.quadraticCurveTo(33, 47, 40, 41); ctx.stroke();
  } else if (name === 'T') {
    eye(23, 32, true); eye(41, 32);
    ctx.beginPath(); ctx.moveTo(26, 43); ctx.quadraticCurveTo(32, 46, 39, 42); ctx.stroke();
  } else if (name === 'Z') {
    eye(23, 32); eye(41, 32, true);
    ctx.beginPath(); ctx.moveTo(25, 42); ctx.lineTo(32, 45); ctx.lineTo(40, 41); ctx.stroke();
  } else if (name === 'S') {
    eye(23, 33, true); eye(41, 33, true);
    ctx.beginPath(); ctx.moveTo(26, 44); ctx.quadraticCurveTo(32, 40, 39, 44); ctx.stroke();
  } else {
    eye(23, 31); eye(41, 31);
    ctx.beginPath(); ctx.moveTo(25, 41); ctx.quadraticCurveTo(32, 48, 41, 41); ctx.stroke();
  }
  ctx.restore();
}

// The stamped shape stays recognizable when neighboring tiles have similar
// colors. These marks are rasterized once into the warmed tile atlas.
const INLAYS = Object.freeze({
  I: ['1111'], J: ['100', '111'], L: ['001', '111'], O: ['11', '11'],
  S: ['011', '110'], Z: ['110', '011'], T: ['010', '111']
});

function paintMaterialMark(ctx, name) {
  const rows = INLAYS[name];
  const size = 5, gap = 1;
  const left = (64 - rows[0].length * (size + gap) + gap) / 2;
  const top = rows.length === 1 ? 19 : 16;
  for (const [row, line] of rows.entries()) {
    for (const [column, solid] of [...line].entries()) {
      if (solid !== '1') continue;
      const x = left + column * (size + gap), y = top + row * (size + gap);
      ctx.fillStyle = '#1a211d';
      ctx.fillRect(x, y, size, size);
      ctx.fillStyle = 'rgba(248,255,243,0.68)';
      ctx.fillRect(x + 1, y + 1, size - 2, 1.5);
    }
  }
}

// Three cached variants tell piece states apart by structure, not hue, so
// they still separate under any colour-vision deficiency and at 8 CSS pixels:
//   ghost   - open centre, broken corner brackets and a landing marker
//   settled - enamel with a heavy dark foot
//   active  - solid enamel enclosed by a continuous porcelain rim
function paintSprite(ctx, name, variant, enamel) {
  const color = PIECES[name];
  ctx.lineJoin = 'round';
  if (variant === 'ghost') {
    roundPath(ctx, 5, 5, 54, 54, 10);
    ctx.fillStyle = '#05171c';
    ctx.globalAlpha = 0.24; ctx.fill();
    ctx.globalAlpha = 0.96; ctx.strokeStyle = '#041216'; ctx.lineWidth = 9; ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color; ctx.lineWidth = 3.5; ctx.setLineDash([3, 7]); ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = '#f7fff4'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(10, 24); ctx.lineTo(10, 10); ctx.lineTo(24, 10);
    ctx.moveTo(40, 10); ctx.lineTo(54, 10); ctx.lineTo(54, 24);
    ctx.moveTo(54, 40); ctx.lineTo(54, 54); ctx.lineTo(40, 54);
    ctx.moveTo(24, 54); ctx.lineTo(10, 54); ctx.lineTo(10, 40);
    ctx.stroke();
    ctx.lineCap = 'butt';
    return;
  }
  const active = variant === 'active';
  ctx.fillStyle = '#0c1117';
  roundPath(ctx, 1, 2, 62, 62, 12); ctx.fill();
  const body = ctx.createLinearGradient(6, 4, 40, 60);
  body.addColorStop(0, shade(color, active ? 49 : 25));
  body.addColorStop(0.48, active ? color : shade(color, -8));
  body.addColorStop(1, shade(color, active ? -53 : -79));
  ctx.fillStyle = body;
  roundPath(ctx, 3, 2, 58, 58, 11); ctx.fill();
  // A pressed enamel face with an upper shoulder and a darker base.
  const panel = ctx.createLinearGradient(11, 11, 53, 48);
  panel.addColorStop(0, 'rgba(255,254,236,0.43)');
  panel.addColorStop(0.48, 'rgba(255,248,236,0.08)');
  panel.addColorStop(1, 'rgba(4,12,17,0.27)');
  ctx.fillStyle = panel;
  roundPath(ctx, 11, 11, 42, 36, 7); ctx.fill();
  if (enamel && name !== 'G') {
    ctx.save();
    ctx.globalAlpha = active ? 0.88 : 0.58;
    ctx.drawImage(enamel, 0, 0, ENAMEL_CELL, ENAMEL_CELL, 7, 7, 50, 47);
    ctx.restore();
  }
  ctx.strokeStyle = 'rgba(255,252,240,0.50)';
  ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(12, 26); ctx.lineTo(12, 13); ctx.lineTo(51, 13); ctx.stroke();
  ctx.fillStyle = 'rgba(255,252,240,0.57)';
  ctx.fillRect(16, 9, 29, 2);
  ctx.strokeStyle = '#1a100c';
  ctx.lineWidth = active ? 4 : 5;
  roundPath(ctx, 3, 2, 58, 58, 11); ctx.stroke();
  if (active) {
    roundPath(ctx, 6, 5, 52, 52, 10);
    ctx.strokeStyle = '#f1fff4'; ctx.lineWidth = 6.4; ctx.stroke();
    roundPath(ctx, 13, 12, 38, 38, 7);
    ctx.strokeStyle = 'rgba(12,8,6,0.9)'; ctx.lineWidth = 2.5; ctx.stroke();
  } else {
    ctx.fillStyle = 'rgba(8,6,4,0.66)';
    roundPath(ctx, 5, 46, 54, 14, 6); ctx.fill();
    ctx.fillStyle = 'rgba(255,244,220,0.22)';
    ctx.fillRect(12, 47, 22, 2);
    // A lit left bevel against the dark foot: stacked settled tiles separate
    // as raised slabs at phone size, still without any bright outline.
    ctx.fillStyle = 'rgba(255,248,236,0.2)';
    ctx.fillRect(7, 12, 2.5, 32);
  }
  if (name === 'G') {
    ctx.strokeStyle = '#2a241c'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(20, 16); ctx.lineTo(30, 30); ctx.lineTo(22, 46);
    ctx.moveTo(30, 30); ctx.lineTo(46, 34); ctx.stroke();
  } else {
    paintMaterialMark(ctx, name);
    drawFace(ctx, name);
  }
}

function drawToilet(ctx, x, y, size, color) {
  ctx.save(); ctx.translate(x, y); ctx.scale(size / 64, size / 64);
  ctx.strokeStyle = color; ctx.lineWidth = 3;
  roundPath(ctx, 34, 3, 22, 27, 4); ctx.stroke();
  roundPath(ctx, 7, 28, 46, 11, 5); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(10, 40); ctx.quadraticCurveTo(17, 54, 32, 52);
  ctx.lineTo(30, 61); ctx.lineTo(50, 61); ctx.lineTo(44, 41); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(46, 12); ctx.lineTo(52, 12); ctx.stroke();
  ctx.restore();
}

function paintLagoonJelly(ctx, x, y, size) {
  ctx.save(); ctx.translate(x, y); ctx.scale(size, size);
  const glow = ctx.createRadialGradient(0, 4, 4, 0, 4, 66);
  glow.addColorStop(0, '#5ec7c744'); glow.addColorStop(1, '#5ec7c700');
  ctx.fillStyle = glow; ctx.fillRect(-66, -62, 132, 132);
  ctx.beginPath(); ctx.moveTo(-37, 9);
  ctx.bezierCurveTo(-35, -32, 34, -39, 38, 9);
  ctx.bezierCurveTo(25, 24, -24, 24, -37, 9); ctx.closePath();
  const cap = ctx.createLinearGradient(0, -24, 0, 18);
  cap.addColorStop(0, '#407c97'); cap.addColorStop(1, '#195164');
  ctx.fillStyle = cap; ctx.fill();
  ctx.strokeStyle = '#60aec1'; ctx.lineWidth = 2; ctx.stroke();
  ctx.strokeStyle = '#5ba6aa'; ctx.lineWidth = 1.6;
  for (const offset of [-22, -11, 0, 11, 22]) {
    ctx.beginPath(); ctx.moveTo(offset, 16);
    ctx.bezierCurveTo(offset - 16, 36, offset + 15, 49, offset - 6, 67 + Math.abs(offset / 3));
    ctx.stroke();
  }
  for (const [dx, dy] of [[-18, 6], [-7, -4], [6, -5], [19, 1], [27, 8]]) circle(ctx, dx, dy, 2, '#83c6c7');
  ctx.restore();
}

function paintSewerValve(ctx, x, y) {
  ctx.save(); ctx.translate(x, y);
  ctx.strokeStyle = '#263827'; ctx.lineWidth = 12;
  ctx.beginPath(); ctx.arc(0, 0, 27, 0, TAU); ctx.stroke();
  ctx.strokeStyle = '#aa7d49'; ctx.lineWidth = 4; ctx.stroke();
  ctx.strokeStyle = '#715e3e'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(-23, 0); ctx.lineTo(23, 0);
  ctx.moveTo(0, -23); ctx.lineTo(0, 23); ctx.stroke();
  circle(ctx, 0, 0, 7, '#ac905f'); circle(ctx, 0, 0, 3, '#493f2b');
  ctx.restore();
}

function paintBackground(ctx, theme) {
  const width = 320, height = 640;
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, theme.ink); bg.addColorStop(1, '#030c13');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, width, height);
  // Each room keeps its focal shapes in the outer columns and the top and
  // bottom margins. The centre, where pieces fall, stays the dim tray.
  // Architecture is painted first, in dark-to-mid values, then the veil, wells
  // and grid land on top. Any line that crosses the tray sits on a cell boundary.
  if (theme.id === 'bathroom') {
    // Crown moulding, chair rail and a darker wainscot give the room a floor line.
    ctx.fillStyle = '#0c2a32'; ctx.fillRect(0, 0, width, 22);
    ctx.fillStyle = '#245058'; ctx.fillRect(0, 20, width, 3);
    ctx.fillStyle = '#061a20'; ctx.fillRect(0, 384, width, 256);
    ctx.fillStyle = '#1e4650'; ctx.fillRect(0, 378, width, 8);
    ctx.fillStyle = '#3a7476'; ctx.fillRect(0, 378, width, 2);
    ctx.fillStyle = '#02090c'; ctx.fillRect(0, 386, width, 4);
    ctx.strokeStyle = '#123640'; ctx.lineWidth = 3;
    for (const x of [6, 266]) { roundPath(ctx, x, 402, 48, 120, 4); ctx.stroke(); }
    ctx.fillStyle = '#102830';
    roundPath(ctx, 6, 36, 52, 168, 8); ctx.fill();
    ctx.fillStyle = '#183848';
    roundPath(ctx, 12, 48, 40, 64, 4); ctx.fill();
    roundPath(ctx, 12, 122, 40, 66, 4); ctx.fill();
    ctx.fillStyle = '#d7ebe4';
    roundPath(ctx, 16, 56, 10, 22, 3); ctx.fill();
    roundPath(ctx, 32, 62, 8, 16, 3); ctx.fill();
    ctx.fillStyle = '#8eaea6';
    ctx.fillRect(29, 96, 7, 7);
    ctx.fillRect(29, 148, 7, 7);
    ctx.fillStyle = '#0c242c';
    roundPath(ctx, 262, 40, 50, 40, 5); ctx.fill();
    ctx.fillStyle = '#16343c';
    ctx.beginPath(); ctx.ellipse(286, 118, 26, 18, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#0e2830';
    ctx.beginPath(); ctx.ellipse(286, 114, 13, 8, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#c5ddd6'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.ellipse(286, 104, 22, 9, 0, Math.PI, TAU); ctx.stroke();
    ctx.fillStyle = '#efe4d0';
    roundPath(ctx, 8, 548, 46, 22, 3); ctx.fill();
    ctx.fillStyle = '#d9c8ae';
    ctx.fillRect(12, 554, 38, 3); ctx.fillRect(12, 562, 38, 3);
    ctx.fillStyle = '#c4b496';
    roundPath(ctx, 8, 568, 46, 12, 3); ctx.fill();
    ctx.fillStyle = '#6e5434';
    ctx.fillRect(268, 520, 6, 70);
    ctx.fillStyle = '#8eaea6';
    ctx.beginPath(); ctx.ellipse(271, 592, 16, 10, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#16343c';
    ctx.beginPath(); ctx.ellipse(271, 592, 8, 5, 0, 0, TAU); ctx.fill();
  } else if (theme.id === 'sewer') {
    // Barrel vault: a darker throat and one chunky brick ring recede behind the
    // tray and spring from the side piers painted below.
    ctx.fillStyle = '#0a110c';
    ctx.beginPath(); ctx.arc(160, 300, 132, Math.PI, TAU);
    ctx.lineTo(292, 608); ctx.lineTo(28, 608); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#1a281e'; ctx.lineWidth = 22;
    ctx.beginPath(); ctx.arc(160, 300, 143, Math.PI, TAU); ctx.stroke();
    ctx.strokeStyle = '#0a110c'; ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let i = 1; i < 14; i++) {
      const a = Math.PI + i * Math.PI / 14;
      ctx.moveTo(160 + Math.cos(a) * 132, 300 + Math.sin(a) * 132);
      ctx.lineTo(160 + Math.cos(a) * 154, 300 + Math.sin(a) * 154);
    }
    ctx.stroke();
    ctx.strokeStyle = '#2c3e30'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(160, 300, 154, Math.PI, TAU); ctx.stroke();
    ctx.fillStyle = '#101610';
    ctx.fillRect(0, 0, width, 26);
    // Header main with three flanged joints along the top margin.
    ctx.fillStyle = '#1e2c24'; ctx.fillRect(0, 8, width, 12);
    ctx.fillStyle = '#34463a'; ctx.fillRect(0, 9, width, 2);
    for (const x of [52, 160, 268]) {
      ctx.fillStyle = '#2c3c32'; ctx.fillRect(x - 6, 4, 12, 20);
      ctx.fillStyle = '#7a6c4a';
      ctx.fillRect(x - 4, 6, 2, 2); ctx.fillRect(x + 2, 6, 2, 2);
      ctx.fillRect(x - 4, 20, 2, 2); ctx.fillRect(x + 2, 20, 2, 2);
    }
    ctx.fillStyle = '#141c16';
    ctx.fillRect(0, 0, 40, height);
    ctx.fillRect(width - 40, 0, 40, height);
    for (let y = 26; y < height; y += 22) {
      ctx.fillStyle = y % 44 ? '#1e2a22' : '#28342c';
      ctx.fillRect(0, y, 40, 16);
      ctx.fillRect(width - 40, y, 40, 16);
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.fillRect(0, y + 14, 40, 4);
      ctx.fillRect(width - 40, y + 14, 40, 4);
    }
    paintSewerValve(ctx, 20, 188);
    paintSewerValve(ctx, 300, 456);
    ctx.fillStyle = '#c4b48a';
    for (const [x, y] of [[6, 96], [6, 320], [308, 140], [308, 560]]) ctx.fillRect(x, y, 6, 6);
    // Stone ledge and a slow outflow channel: the drain ring now sits in water.
    ctx.fillStyle = '#0a1a14'; ctx.fillRect(0, 608, width, 32);
    ctx.fillStyle = '#2a3a2e'; ctx.fillRect(0, 602, width, 6);
    ctx.fillStyle = '#3e5442'; ctx.fillRect(0, 602, width, 1.5);
    ctx.fillStyle = 'rgba(158,245,139,0.1)';
    for (const [x, y, w] of [[48, 616, 40], [150, 622, 30], [220, 614, 52], [90, 632, 26], [250, 634, 34]]) ctx.fillRect(x, y, w, 2);
  } else if (theme.id === 'lagoon') {
    // Sunlit shallows above, a sunken colonnade below: depth by value, cool hues only.
    const surface = ctx.createLinearGradient(0, 0, 0, 260);
    surface.addColorStop(0, 'rgba(70,160,180,0.16)'); surface.addColorStop(1, 'rgba(70,160,180,0)');
    ctx.fillStyle = surface; ctx.fillRect(0, 0, width, 260);
    ctx.strokeStyle = '#0e2434'; ctx.lineWidth = 18;
    ctx.beginPath(); ctx.moveTo(44, 640); ctx.lineTo(44, 300);
    ctx.arc(160, 300, 116, Math.PI, TAU); ctx.lineTo(276, 640); ctx.stroke();
    ctx.fillStyle = '#123040'; ctx.fillRect(150, 170, 20, 26);
    ctx.fillStyle = '#0c2232'; ctx.fillRect(4, 232, 26, 380);
    ctx.fillStyle = '#143446'; ctx.fillRect(0, 222, 34, 12); ctx.fillRect(0, 600, 34, 12);
    ctx.fillStyle = '#081a26';
    for (let f = 10; f < 28; f += 7) ctx.fillRect(f, 236, 3, 362);
    // A broken column stump on the right reads as ruin, not as a second wall.
    ctx.fillStyle = '#0c2232';
    ctx.beginPath();
    ctx.moveTo(290, 612); ctx.lineTo(290, 452); ctx.lineTo(298, 440); ctx.lineTo(305, 450);
    ctx.lineTo(316, 436); ctx.lineTo(316, 612); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#143446'; ctx.fillRect(286, 600, 34, 12);
    ctx.fillStyle = '#081a26';
    for (let f = 296; f < 314; f += 7) ctx.fillRect(f, 456, 3, 142);
    ctx.fillStyle = '#0c2030';
    ctx.beginPath();
    ctx.moveTo(248, 0); ctx.quadraticCurveTo(286, 48, 320, 16);
    ctx.lineTo(320, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#163848';
    ctx.beginPath(); ctx.ellipse(292, 34, 20, 14, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#0a1824';
    ctx.beginPath(); ctx.ellipse(298, 32, 9, 6, 0, 0, TAU); ctx.fill();
    for (const [top, spread, alpha] of [[16, 14, 0.08], [304, 14, 0.07]]) {
      const shaft = ctx.createLinearGradient(0, 0, 0, 360);
      shaft.addColorStop(0, `rgba(186,220,214,${alpha})`); shaft.addColorStop(1, 'rgba(186,220,214,0)');
      ctx.fillStyle = shaft;
      ctx.beginPath();
      ctx.moveTo(top - 5, 0); ctx.lineTo(top + 5, 0);
      ctx.lineTo(top + spread, 360); ctx.lineTo(top - spread, 360); ctx.closePath(); ctx.fill();
    }
    paintLagoonJelly(ctx, 28, 156, 0.78);
    paintLagoonJelly(ctx, 294, 348, 0.52);
    ctx.strokeStyle = '#1c4450'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    for (const x of [14, 36, 284, 306]) {
      const lean = x < 160 ? 12 : -12;
      ctx.beginPath(); ctx.moveTo(x, 640); ctx.quadraticCurveTo(x + lean, 604, x, 572); ctx.stroke();
      circle(ctx, x, 570, 4, '#3a8890');
    }
    ctx.fillStyle = '#0c2834';
    ctx.beginPath();
    ctx.moveTo(0, 612); ctx.lineTo(0, 640); ctx.lineTo(108, 640);
    ctx.bezierCurveTo(70, 590, 24, 624, 0, 612); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(320, 608); ctx.lineTo(320, 640); ctx.lineTo(212, 640);
    ctx.bezierCurveTo(260, 586, 300, 620, 320, 608); ctx.fill();
  } else {
    // Nebula depth behind the tray in cool hues, so the danger glow stays unique.
    for (const [x, y, r, rgb] of [[96, 250, 170, '120,92,210'], [232, 440, 150, '70,118,210']]) {
      const nebula = ctx.createRadialGradient(x, y, 8, x, y, r);
      nebula.addColorStop(0, `rgba(${rgb},0.16)`); nebula.addColorStop(1, `rgba(${rgb},0)`);
      ctx.fillStyle = nebula; ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // Hull ribs frame the viewport and a deck plate gives the stack a floor.
    ctx.fillStyle = '#1a1432'; ctx.fillRect(0, 0, 12, height); ctx.fillRect(width - 12, 0, 12, height);
    ctx.fillStyle = '#2c2450'; ctx.fillRect(10, 0, 2, height); ctx.fillRect(width - 12, 0, 2, height);
    ctx.fillStyle = '#3a3060';
    for (let y = 32; y < height; y += 64) { ctx.fillRect(4, y - 2, 4, 4); ctx.fillRect(width - 8, y - 2, 4, 4); }
    ctx.fillStyle = '#100c22'; ctx.fillRect(0, 608, width, 32);
    ctx.fillStyle = '#2e2650'; ctx.fillRect(0, 606, width, 3);
    for (let i = 0; i < 18; i++) {
      const x = (i * 97 + 20) % width, y = (i * 131 + 24) % height;
      if (x > 56 && x < 264 && y > 36 && y < 584) continue;
      circle(ctx, x, y, i % 3 === 0 ? 2.4 : 1.3, i % 2 ? '#6a5c86' : '#d8cce8');
    }
    const planet = ctx.createRadialGradient(268, 70, 5, 276, 92, 52);
    planet.addColorStop(0, '#7a6e98'); planet.addColorStop(1, '#161228');
    circle(ctx, 276, 88, 44, planet);
    ctx.strokeStyle = '#241c40'; ctx.lineWidth = 9;
    ctx.beginPath(); ctx.ellipse(276, 90, 68, 11, -0.42, 0, TAU); ctx.stroke();
    ctx.strokeStyle = '#ddd0f0'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.ellipse(276, 90, 76, 15, -0.42, 0, TAU); ctx.stroke();
    ctx.strokeStyle = '#d4c6e4'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(26, 500, 16, Math.PI * 1.08, Math.PI * 1.95); ctx.stroke();
    ctx.fillStyle = '#d4c6e4';
    ctx.fillRect(24, 500, 4, 26);
    ctx.fillRect(16, 524, 20, 3);
    ctx.globalAlpha = 0.9; drawToilet(ctx, 6, 548, 50, '#e4d8f4'); ctx.globalAlpha = 1;
  }
  // Center dimming preserves stack/ghost contrast while the scene edges show.
  const veil = ctx.createLinearGradient(0, 0, width, 0);
  veil.addColorStop(0, 'rgba(2,8,14,0.1)'); veil.addColorStop(0.3, 'rgba(2,8,14,0.5)');
  veil.addColorStop(0.7, 'rgba(2,8,14,0.5)'); veil.addColorStop(1, 'rgba(2,8,14,0.1)');
  ctx.fillStyle = veil; ctx.fillRect(0, 0, width, height);
  // Recessed cell wells: each 32px slot (one board cell after scaling) gets a
  // shaded floor and a faint lit lip, so the playfield reads as a tray with
  // depth instead of a flat painting behind thin lines.
  for (let y = 0; y < height; y += 32) {
    for (let x = 0; x < width; x += 32) {
      ctx.fillStyle = 'rgba(0,8,14,0.14)'; ctx.fillRect(x + 2, y + 2, 28, 28);
      ctx.fillStyle = 'rgba(0,4,8,0.14)'; ctx.fillRect(x + 2, y + 2, 28, 3);
      ctx.fillStyle = 'rgba(255,236,210,0.06)'; ctx.fillRect(x + 2, y + 28.5, 28, 1.5);
    }
  }
  // Solid (never dashed) grid lines: a dark groove plus a pale hairline,
  // thick enough to survive the 0.375x rival-board downscale.
  ctx.beginPath();
  for (let x = 32; x < width; x += 32) { ctx.moveTo(x, 0); ctx.lineTo(x, height); }
  for (let y = 32; y < height; y += 32) { ctx.moveTo(0, y); ctx.lineTo(width, y); }
  ctx.strokeStyle = 'rgba(0,6,12,0.5)'; ctx.lineWidth = 2.5; ctx.stroke();
  ctx.strokeStyle = 'rgba(255,236,210,0.16)'; ctx.lineWidth = 1; ctx.stroke();
  // Side walls frame the tray at the board edges.
  ctx.fillStyle = 'rgba(255,236,210,0.08)'; ctx.fillRect(0, 0, 1.5, height); ctx.fillRect(width - 1.5, 0, 1.5, height);
  // Sewer drain is a persistent destination for the row-flush animation.
  ctx.strokeStyle = theme.accent; ctx.globalAlpha = 0.2; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.ellipse(160, 630, 34, 8, 0, 0, TAU); ctx.stroke();
  for (let x = 138; x <= 182; x += 11) { ctx.beginPath(); ctx.moveTo(x, 625); ctx.lineTo(x, 635); ctx.stroke(); }
  ctx.globalAlpha = 1;
}

/** Factory injection keeps rendering testable without a browser or canvas package. */
export function createTurdtrisArt(canvasFactory = () => document.createElement('canvas'), onCompactPreviewReady) {
  const sprites = Object.create(null), ghosts = Object.create(null), trails = Object.create(null);
  const backgrounds = [];
  const tileEnvelope = {}, flushEnvelope = {}, takeoverEnvelope = {};

  function makeCanvas(width, height, paint) {
    const canvas = canvasFactory(); canvas.width = width; canvas.height = height;
    paint(canvas.getContext('2d'));
    return canvas;
  }

  const enamel = typeof Image === 'function' ? new Image() : null;
  let enamelReady = false;

  function paintSolids(ctx, name) {
    ctx.save();
    paintSprite(ctx, name, 'settled', enamelReady ? enamel : null);
    ctx.restore();
    ctx.save();
    ctx.translate(SPRITE_SIZE, 0);
    paintSprite(ctx, name, 'active', enamelReady ? enamel : null);
    ctx.restore();
  }

  // Cache the procedural fallback immediately. Fold the optional enamel into
  // those same sprites once after decoding, keeping settled cells at one blit.
  for (const name of PIECE_NAMES) {
    sprites[name] = makeCanvas(2 * SPRITE_SIZE, SPRITE_SIZE, (ctx) => paintSolids(ctx, name));
    ghosts[name] = makeCanvas(SPRITE_SIZE, SPRITE_SIZE, (ctx) => paintSprite(ctx, name, 'ghost'));
    trails[name] = makeCanvas(8, 256, (ctx) => {
      const streak = ctx.createLinearGradient(0, 0, 0, 256);
      streak.addColorStop(0, 'rgba(255,255,255,0)');
      streak.addColorStop(0.72, PIECES[name]); streak.addColorStop(1, '#edffff');
      ctx.fillStyle = streak; ctx.fillRect(0, 0, 8, 256);
    });
  }
  if (enamel) {
    enamel.addEventListener('load', () => {
      if (enamel.naturalWidth !== 2 * ENAMEL_CELL || enamel.naturalHeight !== ENAMEL_CELL) return;
      enamelReady = true;
      for (const name of PIECE_NAMES) {
        if (name === 'G') continue;
        const sprite = sprites[name], ctx = sprite.getContext('2d');
        ctx.clearRect(0, 0, sprite.width, sprite.height);
        paintSolids(ctx, name);
      }
    }, { once: true });
    enamel.src = ENAMEL_URL;
  }
  const compactPreview = typeof Image === 'function' ? new Image() : null;
  const previewReady = () => compactPreview?.naturalWidth === COMPACT_PREVIEW_WIDTH * COMPACT_PREVIEW_PIECES.length &&
    compactPreview.naturalHeight === COMPACT_PREVIEW_HEIGHT;
  if (compactPreview) {
    compactPreview.addEventListener('load', () => {
      if (previewReady()) onCompactPreviewReady?.();
    }, { once: true });
    compactPreview.src = COMPACT_PREVIEW_URL;
  }
  function drawCompactPreview(ctx, name, centerX, centerY, maxWidth, maxHeight, alpha = 1) {
    if (!previewReady() || !PIECE_NAMES.includes(name) || name === 'G') return false;
    const cell = COMPACT_PREVIEW_PIECES.indexOf(name);
    const ratio = COMPACT_PREVIEW_WIDTH / COMPACT_PREVIEW_HEIGHT;
    const width = Math.min(maxWidth, maxHeight * ratio);
    const height = width / ratio;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.drawImage(compactPreview, cell * COMPACT_PREVIEW_WIDTH, 0, COMPACT_PREVIEW_WIDTH, COMPACT_PREVIEW_HEIGHT,
      centerX - width / 2, centerY - height / 2, width, height);
    ctx.restore();
    return true;
  }

  const landing = makeCanvas(SPRITE_SIZE, SPRITE_SIZE, (ctx) => {
    ctx.beginPath();
    ctx.moveTo(11, 45); ctx.lineTo(11, 55); ctx.lineTo(53, 55); ctx.lineTo(53, 45);
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.lineWidth = 12; ctx.strokeStyle = '#062127'; ctx.stroke();
    ctx.lineWidth = 7; ctx.strokeStyle = '#a5fff1'; ctx.stroke();
  });
  const dangerVignette = makeCanvas(320, 640, (ctx) => {
    const glow = ctx.createLinearGradient(0, 0, 0, 320);
    glow.addColorStop(0, '#ff555a'); glow.addColorStop(1, 'rgba(255,40,55,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, 320, 320);
  });

  function drawTile(ctx, x, y, size, colorOrName, alpha = 1, opts = EMPTY_OPTIONS) {
    if (!ctx || size < 2 || alpha <= 0) { return; }
    const name = resolvePiece(colorOrName);
    const active = opts.active || opts.spawnProgress !== undefined;
    const sourceX = active ? SPRITE_SIZE : 0;
    // Settled cells dominate a tall stack. They need one cached blit without
    // changing canvas state; retain the original paths for every live effect.
    if (alpha === 1 && !opts.ghost && !(opts.flash > 0)
        && (opts.spawnProgress ?? 1) === 1 && (opts.lockProgress ?? 1) === 1) {
      ctx.drawImage(sprites[name], sourceX, 0, SPRITE_SIZE, SPRITE_SIZE, x, y, size, size);
      return;
    }
    const moving = !motionIsReduced(opts.reducedMotion);
    const envelope = opts.spawnProgress !== undefined
      ? writeEffectEnvelope('spawn', opts.spawnProgress, opts.reducedMotion, tileEnvelope)
      : writeEffectEnvelope('lock', opts.lockProgress ?? 1, opts.reducedMotion, tileEnvelope);
    ctx.save(); ctx.globalAlpha *= clamp(alpha);
    ctx.translate(x + size / 2, y + size / 2 + envelope.offsetY * size);
    ctx.scale(envelope.scaleX, envelope.scaleY);
    if (opts.ghost) {
      ctx.drawImage(ghosts[name], -size / 2, -size / 2, size, size);
    } else {
      ctx.drawImage(sprites[name], sourceX, 0, SPRITE_SIZE, SPRITE_SIZE, -size / 2, -size / 2, size, size);
    }
    if (opts.ghost && moving) {
      const p = (((Number(opts.time) || 0) + y * 8) % 1600) / 1600;
      ctx.globalAlpha *= Math.sin(p * Math.PI) * 0.32;
      ctx.fillStyle = '#e5ffff';
      ctx.fillRect(-size * 0.34, size * (p * 0.7 - 0.35), size * 0.68, 1.5);
    } else if (opts.flash > 0 && moving) {
      ctx.globalAlpha *= clamp(opts.flash) * 0.38;
      ctx.fillStyle = '#e5fff7'; roundPath(ctx, -size / 2 + 2, -size / 2 + 2, size - 4, size - 4, size / 6); ctx.fill();
    }
    ctx.restore();
    // Keep the landing edge opaque independently of the projection tint.
    if (opts.ghost && opts.landing) ctx.drawImage(landing, x, y, size, size);
  }

  function drawBackground(ctx, { level = 1, time = 0, danger = 0, reducedMotion = false, width = 320, height = 640 } = EMPTY_OPTIONS) {
    const theme = themeForLevel(level), moving = !motionIsReduced(reducedMotion);
    // A sprint may never leave the first theme. Keep one full-size layer per visited theme.
    if (!backgrounds[theme.index]) {
      backgrounds[theme.index] = makeCanvas(320, 640, layer => paintBackground(layer, theme));
    }
    ctx.drawImage(backgrounds[theme.index], 0, 0, width, height);
    if (moving) {
      const count = Math.min(14, 5 + Math.floor(level / 2));
      const speed = 0.008 + Math.min(20, level) * 0.0004 + clamp(danger) * 0.006;
      ctx.save(); ctx.strokeStyle = theme.accent; ctx.fillStyle = theme.accent; ctx.lineWidth = 1;
      for (let i = 0; i < count; i++) {
        const x = ((i * 97 + 17) % 320) / 320 * width;
        const y = height - ((time * speed + i * 73) % (height + 20));
        ctx.globalAlpha = 0.075 + Math.sin(i + time / 2300) * 0.035;
        ctx.beginPath(); ctx.arc(x + Math.sin(time / 1600 + i) * 4, y, 2 + i % 4, 0, TAU);
        if (theme.id === 'space') { ctx.fill(); } else { ctx.stroke(); }
      }
      ctx.restore();
    }
    if (danger > 0) {
      ctx.save();
      ctx.globalAlpha = clamp(danger) * (moving ? 0.14 + Math.sin(time / 480) * 0.065 : 0.14);
      ctx.drawImage(dangerVignette, 0, 0, width, height); ctx.restore();
    }
    return theme;
  }

  function drawDropTrail(ctx, { cells = EMPTY_CELLS, distance = 0, size = 32, color = 'I', progress = 0, reducedMotion = false } = EMPTY_OPTIONS) {
    const p = clamp(progress), alpha = (1 - p) * (1 - p);
    if (motionIsReduced(reducedMotion) || !alpha || distance <= 0) { return; }
    ctx.save(); ctx.globalAlpha = alpha * 0.55;
    const name = resolvePiece(color), hue = PIECES[name], trail = trails[name];
    const height = Math.min(distance, 640);
    for (let i = 0; i < Math.min(4, cells.length); i++) {
      const cell = cells[i], x = cell.x, y = cell.y;
      // Crop the cached gradient to preserve the original tail's color stops.
      ctx.drawImage(trail, 0, 0, 8, 256 * (height + size * 0.9) / (height + size),
        x + size * 0.15, y - height, size * 0.7, height + size * 0.9);
      ctx.fillStyle = '#e7ffff'; ctx.globalAlpha *= 0.7;
      ctx.fillRect(x + size * 0.46, y - height * 0.72, size * 0.08, height * 0.72 + size);
      ctx.globalAlpha = alpha * 0.55;
    }
    // Twelve deterministic dust motes, bounded regardless of drop distance.
    for (let i = 0; i < Math.min(12, cells.length * 3); i++) {
      const cell = cells[i % cells.length];
      const side = i % 2 ? 1 : -1;
      const spread = p * (12 + (i % 4) * 8);
      circle(ctx, cell.x + size / 2 + side * spread, cell.y + size - Math.sin(p * Math.PI) * (5 + i % 5 * 3), 1.4 + i % 3, hue);
    }
    ctx.restore();
  }

  function drawFlush(ctx, { rowY = 0, colors = EMPTY_CELLS, progress = 0, size = 32, width = 320, reducedMotion = false } = EMPTY_OPTIONS) {
    const p = clamp(progress), envelope = writeEffectEnvelope('flush', p, reducedMotion, flushEnvelope);
    if (!envelope.alpha) { return; }
    const moving = !motionIsReduced(reducedMotion);
    const center = width / 2, centerY = rowY + size * 0.55;
    ctx.save();
    if (moving) {
      const spread = Math.max(0, width * (1 - p));
      const left = center - spread / 2;
      ctx.globalAlpha = Math.sin(p * Math.PI) * 0.78;
      ctx.fillStyle = '#247d7a';
      ctx.fillRect(left, centerY - size * .34, spread, size * .68);
      if (enamelReady) {
        ctx.drawImage(enamel, ENAMEL_CELL, 0, ENAMEL_CELL, ENAMEL_CELL,
          left, centerY - size * .58, spread, size * 1.16);
      }
      ctx.fillStyle = '#effff5';
      const edge = Math.max(1, size * .055);
      ctx.fillRect(left, centerY - size * .36, spread, edge);
      ctx.fillRect(left, centerY + size * .32, spread, edge);
    }
    ctx.globalAlpha = 1;
    for (let col = 0; col < Math.min(10, colors.length); col++) {
      const startX = col * size + size / 2;
      const x = moving ? startX + (center - startX) * p * p : startX;
      const y = centerY + (moving ? Math.sin(col * 0.9 + p * TAU) * p * (1 - p) * 35 + p * p * size : 0);
      ctx.save(); ctx.translate(x, y); ctx.rotate(envelope.rotation * (col % 2 ? 1 : -1));
      const tileSize = size * envelope.scaleX;
      drawTile(ctx, -tileSize / 2, -tileSize / 2, tileSize, colors[col] || 'O', envelope.alpha);
      ctx.restore();
    }
    ctx.restore();
  }

  function drawTakeover(ctx, { progress = 0, width = 320, height = 640, reducedMotion = false, text = 'TURDTRIS!' } = EMPTY_OPTIONS) {
    const envelope = writeEffectEnvelope('takeover', progress, reducedMotion, takeoverEnvelope);
    if (!envelope.alpha) { return; }
    ctx.save(); ctx.globalAlpha = envelope.alpha; ctx.translate(width / 2, height * 0.4);
    ctx.scale(envelope.scaleX, envelope.scaleY);
    ctx.fillStyle = 'rgba(3,19,30,0.95)';
    roundPath(ctx, -width * 0.46, -48, width * 0.92, 96, 17); ctx.fill();
    ctx.strokeStyle = '#94fff1'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = '#c6fff0'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '900 32px system-ui, sans-serif'; ctx.fillText(text, 0, -7, width * 0.84);
    ctx.fillStyle = '#9bbdc6'; ctx.font = '700 10px system-ui, sans-serif';
    ctx.fillText(text === 'TURDTRIS!' ? 'FOUR LINES. ONE ROYAL FLUSH.' : 'THE PIPES ARE SPOTLESS.', 0, 24, width * 0.82);
    ctx.restore();
  }

  return { drawTile, drawCompactPreview, drawBackground, drawDropTrail, drawFlush, drawTakeover };
}
