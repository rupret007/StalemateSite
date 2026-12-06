// Original 2D court shared by the solo runner and the online fallback.
import { RUSH_GATE_FRACTIONS, RUSH_HAZARD_ACTIONS, RUSH_SIGNAL_COLOR, rushHazardPlaque, rushLaneGateStamp, rushServiceBeacon, rushGroundContact } from './turdrush-renderer.js?v=9312a9d15bd76bad';

const courseColors = { pick: '#ffe390', shield: '#8ff9bf', magnet: '#ff9ac3', beam: '#a5f2ef', crate: '#ffb679', barrier: '#ee7f9d' };
const hazardLabelDistance = 28;
const flatScenery = new WeakMap();
const runnerSprites = new Map();
const runningSteps = [
    [-10, -2, 4, 0],
    [-7, -1, 7, -1],
    [-4, 0, 10, -2],
    [-7, -1, 7, -1]
];
const plantedFeet = [-7, -1, 7, -1];
const tuckedFeet = [-5, -4, 5, -4];

// The 3D runner's silhouette for the flat view: three glazed swirl tiers with a
// curled tip and the cream bandana. Cache the stride, jump and slide poses at
// double density and keep their feet anchored to the same track position.
function runnerSprite(document, pose, frame) {
    const key = pose === 'run' ? frame : pose;
    let sprite = runnerSprites.get(key);
    if (sprite) return sprite;
    sprite = document.createElement('canvas');
    sprite.width = 96;
    sprite.height = 104;
    const ctx = sprite.getContext('2d');
    ctx.scale(2, 2);
    ctx.translate(24, 50);
    const slide = pose === 'slide';
    const squash = slide ? 20 / 42 : 1;
    const tier = (centerY, rx, ry, shift) => {
        const cy = centerY * squash, h = ry * squash, cx = shift;
        const glaze = ctx.createLinearGradient(cx, cy - h, cx, cy + h);
        glaze.addColorStop(0, '#f4d2a2');
        glaze.addColorStop(.48, '#c47a3e');
        glaze.addColorStop(1, '#5c3016');
        ctx.fillStyle = glaze;
        ctx.beginPath(); ctx.ellipse(cx, cy, rx, h, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#3a1c0c'; ctx.lineWidth = 2.1;
        ctx.beginPath(); ctx.ellipse(cx, cy, rx, h, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#fff6e6aa';
        ctx.beginPath(); ctx.ellipse(cx - rx * .4, cy - h * .42, rx * .22, h * .26, -.4, 0, Math.PI * 2); ctx.fill();
    };
    const feet = pose === 'run' ? runningSteps[frame] : pose === 'jump' ? tuckedFeet : plantedFeet;
    for (let foot = 0; foot < feet.length; foot += 2) {
        const [x, y] = [feet[foot], feet[foot + 1]];
        ctx.fillStyle = '#142329';
        ctx.beginPath(); ctx.ellipse(x, y + 1, 4.7, 2.6, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#f4f1e6';
        ctx.beginPath(); ctx.ellipse(x, y - .5, 4.5, 2.3, 0, 0, Math.PI * 2); ctx.fill();
    }
    tier(-9, 17, 9, 1.6);
    tier(-20, 13, 8, -2.2);
    tier(-29.5, 9.2, 6.4, 2.2);
    ctx.fillStyle = '#e4b47e';
    ctx.strokeStyle = '#3a1c0c'; ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-2, -34 * squash);
    ctx.quadraticCurveTo(2, -45 * squash, 8, -41 * squash);
    ctx.quadraticCurveTo(3, -38.5 * squash, 4.5, -33 * squash);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    const eyeY = slide ? -12 : -23;
    for (const offset of [-5.5, 5.5]) {
        ctx.fillStyle = '#fff3dc';
        ctx.beginPath(); ctx.ellipse(offset, eyeY, 4.4, 5.2, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#11242d';
        ctx.beginPath(); ctx.ellipse(offset + 1, eyeY + 1, 1.8, 2.7, 0, 0, Math.PI * 2); ctx.fill();
    }
    if (!slide) {
        ctx.strokeStyle = '#3a1a0b'; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(0, -17.5, 4, Math.PI * .15, Math.PI * .85); ctx.stroke();
        ctx.fillStyle = '#fff7e6'; ctx.fillRect(-1.2, -14, 2.4, 2);
    }
    const bandY = slide ? -3 : -9;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#8a5a20'; ctx.lineWidth = 4.6;
    ctx.beginPath(); ctx.ellipse(0, bandY - 6, 15.5, 6.5, 0, Math.PI * .08, Math.PI * .92); ctx.stroke();
    ctx.strokeStyle = '#ffe3a8'; ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.ellipse(0, bandY - 6, 15.5, 6.5, 0, Math.PI * .08, Math.PI * .92); ctx.stroke();
    ctx.fillStyle = '#fff6e4';
    for (const angle of [.25, .4, .5, .6, .75]) {
        ctx.beginPath(); ctx.arc(Math.cos(angle * Math.PI) * 15.5, bandY - 6 + Math.sin(angle * Math.PI) * 6.5, .9, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#ffe3a8';
    ctx.beginPath(); ctx.moveTo(13, bandY - 4); ctx.lineTo(17, bandY - 1); ctx.lineTo(14.5, bandY + 1.5); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(13, bandY - 4); ctx.lineTo(16.5, bandY - 6.5); ctx.lineTo(17, bandY - 3); ctx.closePath(); ctx.fill();
    runnerSprites.set(key, sprite);
    return sprite;
}

// The flat view paints the same culvert as the 3D renderer (stone vault, sleeper
// deck, brass rails with checker strips, paper lanterns, arched supports),
// using the course's own projection: lane units across, metres ahead in depth.
function paintFlatScenery(ctx, highContrast, beacon) {
    const { width: w, height: h } = ctx.canvas, mid = w / 2, horizon = h * .16, TAU = Math.PI * 2;
    const lane = w * .285, reach = h * .72, bottom = (h - horizon) / reach;
    const sx = (units, d) => mid + units * lane * d, sy = d => horizon + reach * d;
    if (highContrast) {
        // A quiet portal around the same three lanes leaves the foreground
        // obstacle silhouettes and action signs at full contrast.
        ctx.fillStyle = '#11191f';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#344654';
        ctx.lineWidth = Math.max(2, w * .022);
        ctx.beginPath();
        ctx.ellipse(mid, h * .6, w * .42, h * .56, 0, Math.PI, TAU);
        ctx.stroke();
        ctx.fillStyle = '#25323e';
        ctx.beginPath();
        ctx.moveTo(mid, horizon);
        ctx.lineTo(sx(1.85, bottom), h);
        ctx.lineTo(sx(-1.85, bottom), h);
        ctx.closePath();
        ctx.fill();
        ctx.lineWidth = Math.max(2, w * .004);
        for (const edge of [-1.85, -.5, .5, 1.85]) {
            ctx.strokeStyle = Math.abs(edge) > 1 ? '#cdd8df' : '#738794';
            ctx.beginPath();
            ctx.moveTo(mid, horizon);
            ctx.lineTo(sx(edge, bottom), h);
            ctx.stroke();
        }
        return;
    }
    const depth = ahead => 1 / (1 + ahead / 18);
    const lift = (metres, d) => sy(d) - h * .52 * d * metres / 3.7;
    const vault = ctx.createRadialGradient(mid, horizon, 6, mid, horizon * 1.6, h * 1.05);
    vault.addColorStop(0, '#a0bdc9'); vault.addColorStop(.1, '#658690');
    vault.addColorStop(.24, '#2d4756'); vault.addColorStop(.53, '#172633');
    vault.addColorStop(1, '#0c1721');
    ctx.fillStyle = vault;
    ctx.fillRect(0, 0, w, h);
    // Wide voussoirs read as the arch at the vanishing point. Fine courses are
    // only stroked on the near roof, where the runner can actually see them.
    // This runs only while filling the existing static scenery canvas.
    const roof = (unit, d) => [sx(unit * 2.27, d), sy(d) - h * d * .84 * Math.sqrt(Math.max(0, 1 - unit * unit))];
    for (const [unit, color, width] of [[-.78, '#213341cc', .05], [-.4, '#426173ba', .055], [0, '#101e2ad0', .07], [.4, '#426173ba', .055], [.78, '#213341cc', .05]]) {
        const [x, y] = roof(unit, bottom);
        ctx.beginPath(); ctx.moveTo(mid, horizon); ctx.lineTo(x, y);
        ctx.strokeStyle = color; ctx.lineWidth = Math.max(8, w * width); ctx.stroke();
        ctx.strokeStyle = '#f0e2c440'; ctx.lineWidth = 1.2; ctx.stroke();
    }
    // A pair of receding service conduits splits the ceiling from the lanes.
    for (const unit of [-.08, .08]) {
        ctx.beginPath(); ctx.moveTo(mid, horizon); ctx.lineTo(...roof(unit, bottom));
        ctx.strokeStyle = '#10202c';
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.strokeStyle = '#8cd8d776';
        ctx.lineWidth = 1.5;
        ctx.stroke();
    }
    ctx.strokeStyle = '#0c101888';
    for (let ahead = 4; ahead <= 22; ahead += 4) {
        const near = depth(ahead);
        ctx.lineWidth = Math.max(1, 2.2 * near);
        ctx.beginPath();
        ctx.moveTo(...roof(-.92, near)); ctx.lineTo(...roof(.92, near));
        ctx.stroke();
    }
    for (const side of [-1, 1]) {
        // Wall plane up to 3.7 m, then the wall pipe and lamps along it.
        const edge = sx(side * 2.1, bottom);
        const wall = ctx.createLinearGradient(mid, 0, edge, 0);
        wall.addColorStop(0, '#617d88'); wall.addColorStop(.37, '#314952'); wall.addColorStop(1, '#172632');
        ctx.fillStyle = wall;
        ctx.beginPath(); ctx.moveTo(mid, horizon); ctx.lineTo(edge, h); ctx.lineTo(edge, lift(3.7, bottom)); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = '#1a140e80';
        for (let ahead = 84; ahead >= -2; ahead -= 8) {
            const d = depth(ahead), x = sx(side * 2.1, d);
            ctx.lineWidth = Math.max(1, 3 * d);
            ctx.beginPath(); ctx.moveTo(x, sy(d)); ctx.lineTo(x, lift(3.7, d)); ctx.stroke();
        }
        // Masonry courses only on the near wall. Farther bays stay broad planes.
        ctx.strokeStyle = '#0c101470';
        for (let ahead = 4; ahead <= 24; ahead += 6) {
            const near = depth(ahead), far = depth(ahead + 6);
            ctx.lineWidth = Math.max(1, 1.6 * near);
            for (const metres of [1.1, 2.2]) {
                ctx.beginPath();
                ctx.moveTo(sx(side * 2.08, near), lift(metres, near));
                ctx.lineTo(sx(side * 2.08, far), lift(metres, far));
                ctx.stroke();
            }
        }
        ctx.fillStyle = '#8a7356';
        ctx.beginPath(); ctx.moveTo(mid, horizon); ctx.lineTo(edge, lift(2.95, bottom)); ctx.lineTo(edge, lift(2.65, bottom)); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = '#ead8b8a0'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(mid, horizon); ctx.lineTo(edge, lift(2.9, bottom)); ctx.stroke();
        for (let ahead = 82; ahead >= 2; ahead -= 8) {
            const d = depth(ahead), x = sx(side * 2.06, d), y = lift(2.1, d), r = Math.max(2, 16 * d);
            const glow = ctx.createRadialGradient(x, y, 0, x, y, r * 2.4);
            glow.addColorStop(0, '#ffcf7a9c');
            glow.addColorStop(.3, '#e49e4f35');
            glow.addColorStop(1, '#e49e4f00');
            ctx.fillStyle = glow;
            ctx.fillRect(x - r * 2.4, y - r * 2.4, r * 4.8, r * 4.8);
            if (beacon) {
                const width = r * 2.45, height = width / 2;
                ctx.drawImage(beacon, x - width / 2, y - height / 2, width, height);
            } else {
                ctx.fillStyle = '#25323a'; ctx.fillRect(x - r * .58, y - r * .8, r * 1.16, r * 1.6);
                ctx.fillStyle = '#ffdc95'; ctx.fillRect(x - r * .28, y - r * .45, r * .56, r * .9);
                ctx.fillStyle = '#fff4db'; ctx.fillRect(x - r * .16, y - r * .33, r * .13, r * .66);
            }
        }
    }
    // Arched supports every 16 m, from the floor up over the vault.
    for (const ahead of [88, 72, 56, 40, 24, 8]) {
        const d = depth(ahead), cy = sy(d), rx = lane * 2.27 * d, ry = h * .84 * d;
        ctx.beginPath(); ctx.ellipse(mid, cy, rx, ry, 0, Math.PI, TAU);
        ctx.strokeStyle = '#0d1b23'; ctx.lineWidth = Math.max(2, 16 * d); ctx.stroke();
        ctx.strokeStyle = '#967d5f'; ctx.lineWidth = Math.max(1, 6 * d); ctx.stroke();
        ctx.strokeStyle = '#c4ad8d'; ctx.lineWidth = Math.max(.6, 1.4 * d); ctx.stroke();
        ctx.fillStyle = '#8a765c';
        for (const side of [-1, 1]) ctx.fillRect(mid + side * rx - 9 * d, cy - 18 * d, 18 * d, 18 * d);
    }
    // Curb step beyond each rail, then the deck between the rails.
    ctx.fillStyle = '#3a3228';
    for (const side of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(mid, horizon); ctx.lineTo(sx(side * 2.1, bottom), h); ctx.lineTo(sx(side * 1.854, bottom), h); ctx.closePath(); ctx.fill();
    }
    const deck = ctx.createLinearGradient(0, horizon, 0, h);
    deck.addColorStop(0, '#4b6976'); deck.addColorStop(.38, '#2d4655'); deck.addColorStop(1, '#172a36');
    ctx.fillStyle = deck;
    ctx.beginPath(); ctx.moveTo(mid, horizon); ctx.lineTo(sx(1.854, bottom), h); ctx.lineTo(sx(-1.854, bottom), h); ctx.closePath(); ctx.fill();
    // Centre lane a step lighter than the two shoulders, so the road reads in one glance.
    ctx.save();
    ctx.beginPath(); ctx.moveTo(mid, horizon); ctx.lineTo(sx(1.854, bottom), h); ctx.lineTo(sx(-1.854, bottom), h); ctx.closePath();
    ctx.clip();
    for (const [a, b, fill] of [[-1.854, -.5, '#07111b45'], [-.5, .5, '#9ec4cc19'], [.5, 1.854, '#07111b45']]) {
        ctx.fillStyle = fill;
        ctx.beginPath(); ctx.moveTo(mid, horizon); ctx.lineTo(sx(b, bottom), h); ctx.lineTo(sx(a, bottom), h); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    // Shoulder joints only. The centre lane — jump, slide, lane change — stays even.
    ctx.strokeStyle = '#0c101448';
    for (const side of [-1, 1]) {
        for (let ahead = 88; ahead >= -2; ahead -= 3.4) {
            const d = depth(ahead);
            ctx.lineWidth = Math.max(.6, 2 * d);
            ctx.beginPath();
            ctx.moveTo(sx(side * .62, d), sy(d));
            ctx.lineTo(sx(side * 1.72, d), sy(d));
            ctx.stroke();
        }
    }
    for (const side of [-1, 1]) {
        // Checker strip just inside each rail, 3.4 m squares as in 3D.
        for (let i = 0, ahead = -3; ahead < 92; i++, ahead += 3.4) {
            const near = depth(ahead), far = depth(ahead + 3.4), u = side * 1.63;
            ctx.fillStyle = i % 2 ? '#1a1814' : '#c8bba3';
            ctx.beginPath();
            ctx.moveTo(sx(u - .077, near), sy(near)); ctx.lineTo(sx(u + .077, near), sy(near));
            ctx.lineTo(sx(u + .077, far), sy(far)); ctx.lineTo(sx(u - .077, far), sy(far));
            ctx.closePath(); ctx.fill();
        }
        ctx.beginPath(); ctx.moveTo(mid, horizon); ctx.lineTo(sx(side * 1.854, bottom), h);
        ctx.strokeStyle = '#140e0a'; ctx.lineWidth = 7; ctx.stroke();
        ctx.strokeStyle = '#b4976e'; ctx.lineWidth = 2.4; ctx.stroke();
        ctx.strokeStyle = '#ddc9a188'; ctx.lineWidth = 1; ctx.stroke();
        for (let ahead = 6; ahead < 34; ahead += 5) {
            const d = depth(ahead), r = Math.max(1.3, 3.2 * d);
            ctx.fillStyle = '#140e0a';
            ctx.beginPath(); ctx.arc(sx(side * 1.62, d), sy(d), r, 0, TAU); ctx.fill();
            ctx.fillStyle = '#e7c27a';
            ctx.beginPath(); ctx.arc(sx(side * 1.62, d), sy(d) - r * .25, r * .55, 0, TAU); ctx.fill();
        }
    }
    // Course labels switch on 28 m out. A brass sill marks that line across the
    // deck, and the reaction zone below it carries a faint warm wash.
    const cue = depth(hazardLabelDistance), cueY = sy(cue), cueL = sx(-1.854, cue), cueR = sx(1.854, cue);
    const zone = ctx.createLinearGradient(0, cueY, 0, h);
    zone.addColorStop(0, '#e7c27a1c'); zone.addColorStop(1, '#e7c27a00');
    ctx.fillStyle = zone;
    ctx.beginPath(); ctx.moveTo(cueL, cueY); ctx.lineTo(cueR, cueY); ctx.lineTo(sx(1.854, bottom), h); ctx.lineTo(sx(-1.854, bottom), h); ctx.closePath(); ctx.fill();
    for (const [color, width, drop] of [['#140e0acc', 3, 1], ['#e7c27aa6', 1.2, 0]]) {
        ctx.beginPath(); ctx.moveTo(cueL, cueY + drop); ctx.lineTo(cueR, cueY + drop);
        ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
    }
    // Distance fog at the vanishing point, and a little weight at the bottom.
    const fog = ctx.createRadialGradient(mid, horizon, 0, mid, horizon, h * .34);
    fog.addColorStop(0, '#bddce7c4'); fog.addColorStop(1, '#56708300');
    ctx.fillStyle = fog;
    ctx.fillRect(0, 0, w, h);
    const floorShade = ctx.createLinearGradient(0, h * .7, 0, h);
    floorShade.addColorStop(0, '#0c101400'); floorShade.addColorStop(1, '#0c101459');
    ctx.fillStyle = floorShade;
    ctx.fillRect(0, h * .7, w, h * .3);
}

// Per-kind hazard and pickup sprites, matched to the 3D models' silhouettes.
// Drawn once at double density, origin at the entity's floor point; each
// covers x -1.05..1.05 and y -2..0.1 in hazard-size units.
const hazardSprites = new Map();
const spriteUnit = 56;
function hazardSprite(document, kind, highContrast) {
    const key = highContrast ? kind + ':contrast' : kind;
    let sprite = hazardSprites.get(key);
    if (sprite) return sprite;
    sprite = document.createElement('canvas');
    sprite.width = sprite.height = Math.round(spriteUnit * 2.1);
    const ctx = sprite.getContext('2d'), TAU = Math.PI * 2, outline = '#0b1a22';
    ctx.translate(sprite.width / 2, spriteUnit * 2);
    ctx.scale(spriteUnit, spriteUnit);
    ctx.lineJoin = ctx.lineCap = 'round';
    const solid = (fill, x, y, w, h) => {
        ctx.fillStyle = fill; ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = outline; ctx.lineWidth = .06; ctx.strokeRect(x, y, w, h);
    };
    const disc = (fill, x, y, r) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); };
    const pickup = kind === 'pick' || kind === 'shield' || kind === 'magnet';
    ctx.fillStyle = '#06222873';
    ctx.beginPath(); ctx.ellipse(0, 0, pickup ? .34 : .95, pickup ? .06 : .11, 0, 0, TAU); ctx.fill();
    // Stencilled chevrons repeat each action in shape, so a far hazard reads before
    // its label appears. A rim in its course colour marks the lane footprint.
    const chevron = (x, y, ux, uy) => {
        for (const [color, width] of [[outline, .14], ['#fff3d6', .07]]) {
            ctx.strokeStyle = color; ctx.lineWidth = width;
            ctx.beginPath(); ctx.moveTo(x - ux * .1 - uy * .16, y - uy * .1 + ux * .16);
            ctx.lineTo(x + ux * .1, y + uy * .1); ctx.lineTo(x - ux * .1 + uy * .16, y - uy * .1 - ux * .16); ctx.stroke();
        }
    };
    if (!pickup) {
        ctx.strokeStyle = courseColors[kind] + '99'; ctx.lineWidth = .05;
        ctx.beginPath(); ctx.ellipse(0, 0, .98, .08, 0, 0, TAU); ctx.stroke();
    }
    if (kind === 'crate') {
        // Low solid box with toilet rolls on its lid: jump it.
        for (const x of [-.44, 0, .44]) {
            solid('#fff5da', x - .2, -1.16, .4, .2);
            ctx.fillStyle = '#9e7454'; ctx.beginPath(); ctx.ellipse(x, -1.16, .2, .05, 0, 0, TAU); ctx.fill();
            ctx.fillStyle = '#fff6e6'; ctx.fillRect(x - .16, -1.14, .08, .08);
        }
        const wood = ctx.createLinearGradient(0, -.88, 0, 0);
        wood.addColorStop(0, '#e6a458'); wood.addColorStop(1, '#92562a');
        solid(wood, -.82, -.84, 1.64, .84);
        solid('#ffbd64', -.9, -.98, 1.8, .14);
        ctx.fillStyle = '#fff1d0'; ctx.fillRect(-.82, -.96, 1.64, .045);
        ctx.fillStyle = '#3b2414';
        ctx.fillRect(-.78, -.84, .13, .84); ctx.fillRect(.65, -.84, .13, .84);
        ctx.fillRect(-.78, -.84, 1.56, .1); ctx.fillRect(-.78, -.1, 1.56, .1);
        ctx.strokeStyle = '#3b2414'; ctx.lineWidth = .1;
        ctx.beginPath(); ctx.moveTo(-.6, -.7); ctx.lineTo(.6, -.16); ctx.moveTo(.6, -.7); ctx.lineTo(-.6, -.16); ctx.stroke();
        chevron(0, -1.38, 0, -1); chevron(0, -1.64, 0, -1);
    } else if (kind === 'beam') {
        // Open striped gate: a low pipe with clear floor beneath. Slide under.
        for (const x of [-1, .81]) {
            solid('#6d6254', x, -1.5, .19, 1.5);
            solid('#16303a', x - .05, -.1, .29, .1);
            solid('#16303a', x - .04, -1.58, .27, .48);
        }
        solid('#efb750', -1.02, -1.58, 2.04, .42);
        ctx.save();
        ctx.beginPath(); ctx.rect(-1.02, -1.58, 2.04, .42); ctx.clip();
        ctx.fillStyle = '#16303a';
        for (let x = -1.3; x < 1.1; x += .3) {
            ctx.beginPath(); ctx.moveTo(x, -1.16); ctx.lineTo(x + .16, -1.16); ctx.lineTo(x + .32, -1.58); ctx.lineTo(x + .16, -1.58); ctx.closePath(); ctx.fill();
        }
        ctx.restore();
        ctx.strokeStyle = outline; ctx.lineWidth = .07; ctx.strokeRect(-1.02, -1.58, 2.04, .42);
        ctx.fillStyle = '#fff6d8cc'; ctx.fillRect(-.96, -1.54, 1.92, .06);
        chevron(0, -.96, 0, 1); chevron(0, -.7, 0, 1);
    } else if (kind === 'barrier') {
        // Tall closed speaker tower with two bright rings: change lanes.
        solid('#16303a', -.52, -1.82, 1.04, 1.7);
        solid('#16303a', -.78, -1.96, 1.56, .12);
        solid('#16303a', -.78, -.1, 1.56, .1);
        ctx.fillStyle = '#47344c'; ctx.fillRect(-.44, -1.76, .88, 1.56);
        ctx.fillStyle = '#ffd36b'; ctx.fillRect(-.48, -1.76, .05, 1.56); ctx.fillRect(.43, -1.76, .05, 1.56);
        for (const y of [-.58, -1.32]) {
            disc('#f28eab', 0, y, .44);
            disc('#2a2233', 0, y, .275);
            disc('#161e2d', 0, y, .11);
            ctx.strokeStyle = '#fff6e8cc'; ctx.lineWidth = .045;
            ctx.beginPath(); ctx.arc(0, y, .36, Math.PI * 1.05, Math.PI * 1.55); ctx.stroke();
        }
        for (const x of [-.48, .48]) disc(outline, x, -.03, .08);
        chevron(-.84, -.42, -1, 0); chevron(.84, -.42, 1, 0);
    } else if (kind === 'pick') {
        ctx.beginPath(); ctx.moveTo(0, -.27);
        ctx.bezierCurveTo(-.08, -.32, -.42, -.78, -.36, -.98);
        ctx.bezierCurveTo(-.3, -1.16, .3, -1.16, .36, -.98);
        ctx.bezierCurveTo(.42, -.78, .08, -.32, 0, -.27);
        ctx.fillStyle = '#ffd36b'; ctx.fill();
        ctx.strokeStyle = '#6b3b09'; ctx.lineWidth = .06; ctx.stroke();
        ctx.fillStyle = '#fff3a7'; ctx.beginPath(); ctx.ellipse(-.12, -.92, .07, .11, -.3, 0, TAU); ctx.fill();
    } else if (kind === 'shield') {
        ctx.beginPath();
        ctx.moveTo(-.36, -1.03); ctx.lineTo(.36, -1.03); ctx.lineTo(.28, -.59); ctx.lineTo(0, -.36); ctx.lineTo(-.28, -.59); ctx.closePath();
        ctx.fillStyle = '#72f4c3'; ctx.fill();
        ctx.strokeStyle = '#fff5da'; ctx.lineWidth = .07; ctx.stroke();
        ctx.fillStyle = '#153c46'; ctx.fillRect(-.04, -.92, .08, .36); ctx.fillRect(-.16, -.78, .32, .08);
    } else if (kind === 'magnet') {
        ctx.beginPath(); ctx.moveTo(-.28, -1.04); ctx.lineTo(-.28, -.73); ctx.arc(0, -.73, .28, Math.PI, 0, true); ctx.lineTo(.28, -1.04);
        ctx.strokeStyle = outline; ctx.lineWidth = .2; ctx.stroke();
        ctx.strokeStyle = '#ff689d'; ctx.lineWidth = .13; ctx.stroke();
        for (const x of [-.28, .28]) solid('#fff5da', x - .09, -1.08, .18, .1);
    }
    if (highContrast && !pickup) {
        ctx.strokeStyle = '#fff9e9';
        ctx.lineWidth = .065;
        ctx.setLineDash([.14, .08]);
        const bounds = { crate: [-.94, -1.2, 1.88, 1.22], beam: [-1, -1.61, 2, .48], barrier: [-.8, -1.97, 1.6, 1.96] };
        ctx.strokeRect(...bounds[kind]);
    }
    hazardSprites.set(key, sprite);
    return sprite;
}

// Let the lane markings convey speed. The vault, camera and obstacle
// silhouettes stay steady, and reduced motion holds the markings in place.
function paintLaneMarks(ctx, mid, width, height, horizon, distance) {
    const halfLane = width * .285 * .5;
    ctx.save();
    ctx.lineCap = 'round';
    const phase = distance % 4;
    for (let ahead = -4 - phase; ahead < 90; ahead += 4) {
        const near = 1 / (1 + ahead / 18), far = 1 / (1 + (ahead + 1.2) / 18);
        const nearY = horizon + height * .72 * near;
        const farY = horizon + height * .72 * far;
        if (farY > height) continue;
        ctx.strokeStyle = '#f4ead2';
        ctx.globalAlpha = Math.min(.73, near * .77);
        ctx.lineWidth = Math.max(.85, 3 * near);
        ctx.beginPath();
        ctx.moveTo(mid - halfLane * near, nearY);
        ctx.lineTo(mid - halfLane * far, farY);
        ctx.moveTo(mid + halfLane * near, nearY);
        ctx.lineTo(mid + halfLane * far, farY);
        ctx.stroke();
    }
    ctx.restore();
}

// The same course stays readable on a device without WebGL 2.
export function paintRushFlat(ctx, run, cue, reducedMotion, highContrast = false) {
    const { canvas } = ctx;
    const { width: w, height: h } = canvas, mid = w / 2, horizon = h * .16;
    const beacon = highContrast ? null : rushServiceBeacon(canvas.ownerDocument);
    let scenery = flatScenery.get(canvas);
    if (!scenery || scenery.image.width !== w || scenery.image.height !== h
        || scenery.highContrast !== highContrast || scenery.reducedMotion !== reducedMotion || scenery.beacon !== beacon) {
        const image = canvas.ownerDocument.createElement('canvas');
        image.width = w;
        image.height = h;
        const background = image.getContext('2d');
        paintFlatScenery(background, highContrast, beacon);
        // Stationary lane marks belong in the backdrop in reduced motion.
        if (reducedMotion) paintLaneMarks(background, mid, w, h, horizon, 0);
        scenery = { image, highContrast, reducedMotion, beacon };
        flatScenery.set(canvas, scenery);
    }
    ctx.drawImage(scenery.image, 0, 0);
    if (!reducedMotion) paintLaneMarks(ctx, mid, w, h, horizon, run.distance);
    if (cue && cue.gap > 4) {
        const near = 1 / (1 + 2.5 / 18), far = 1 / (1 + cue.gap / 18);
        const nearX = mid + (cue.lane - 1) * w * .285 * near, nearY = horizon + h * .72 * near;
        const farX = mid + (cue.lane - 1) * w * .285 * far, farY = horizon + h * .72 * far;
        const nearHalf = w * .08 * near, farHalf = w * .08 * far;
        const paint = highContrast ? '#fff' : RUSH_SIGNAL_COLOR[cue.action];
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(nearX - nearHalf, nearY);
        ctx.lineTo(farX - farHalf, farY);
        ctx.lineTo(farX + farHalf, farY);
        ctx.lineTo(nearX + nearHalf, nearY);
        ctx.closePath();
        ctx.fillStyle = paint;
        ctx.globalAlpha = cue.urgency === 'now' ? .4 : .25;
        ctx.fill();
        ctx.globalAlpha = cue.urgency === 'now' ? 1 : .88;
        ctx.strokeStyle = '#081421';
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.strokeStyle = paint;
        ctx.lineWidth = 2;
        ctx.stroke();
        const gate = rushLaneGateStamp(canvas.ownerDocument, cue.action);
        for (const fraction of RUSH_GATE_FRACTIONS) {
            // Each gate sits at its actual depth along the approach lane.
            const d = 1 / (1 + (2.5 + (cue.gap - 2.5) * fraction) / 18);
            const x = mid + (cue.lane - 1) * w * .285 * d;
            const y = horizon + h * .72 * d;
            const width = w * .172 * d, height = width * .47 * d;
            ctx.drawImage(gate, x - width / 2, y - height / 2, width, height);
        }
        ctx.restore();
    }

    const nearby = run.entities.filter(entity => entity.at >= run.distance - 1 && entity.at - run.distance < 92);
    for (const { at, lane, kind } of nearby.sort((a, b) => b.at - a.at)) {
        const depth = 1 / (1 + Math.max(0, at - run.distance) / 18);
        const x = mid + (lane - 1) * w * .285 * depth, y = horizon + h * .72 * depth;
        const size = Math.max(3, 28 * depth);
        if (!courseColors[kind]) continue;
        ctx.drawImage(hazardSprite(canvas.ownerDocument, kind, highContrast), x - size * 1.05, y - size * 2, size * 2.1, size * 2.1);
        const action = RUSH_HAZARD_ACTIONS[kind];
        if (action && at - run.distance <= hazardLabelDistance) {
            // Other lanes keep distinct symbols while the player's lane gets the word.
            // This prevents three wide signs from crowding a small playfield.
            const plate = rushHazardPlaque(canvas.ownerDocument, action, lane !== run.player.lane);
            const labelY = y - size * (kind === 'barrier' ? 2.1 : kind === 'beam' ? 1.7 : 1.14);
            ctx.drawImage(plate, x - plate.width / 2, labelY - plate.height + 4);
        }
    }
    const { player } = run;
    const x = mid + player.x / 2.4 * w * .285;
    // Match the taller solo scene without enlarging the collision model.
    const scale = Math.min(1.3, Math.max(1, 1 + (h / w - .6) * .42));
    const y = h * .88 - player.y * 27 * scale;
    const lift = Math.min(1, Math.max(0, player.y) / 2);
    ctx.globalAlpha = 1 - lift * .52;
    const contact = rushGroundContact(canvas.ownerDocument);
    if (contact) {
        const radiusX = (28 - lift * 7) * scale;
        const radiusY = (7 - lift * 2) * scale;
        ctx.drawImage(contact, x - radiusX, h * .89 - radiusY, radiusX * 2, radiusY * 2);
    } else {
        ctx.fillStyle = '#10212caa';
        ctx.beginPath(); ctx.ellipse(x, h * .89, (22 - lift * 6) * scale, (5 - lift * 2) * scale, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    const pose = player.slide ? 'slide' : player.y > .08 ? 'jump' : reducedMotion ? 'idle' : 'run';
    const frame = pose === 'run' ? Math.floor(run.distance * 2.4) % runningSteps.length : 0;
    const body = (player.slide ? 10 : 21) * scale;
    ctx.drawImage(runnerSprite(canvas.ownerDocument, pose, frame), x - 27 * scale, y - 57 * scale, 54 * scale, 59 * scale);
    if (run.player.shield) {
        ctx.strokeStyle = '#8effd7'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(x, y - body, 21 * scale, body + 3 * scale, 0, 0, Math.PI * 2); ctx.stroke();
    }
}
