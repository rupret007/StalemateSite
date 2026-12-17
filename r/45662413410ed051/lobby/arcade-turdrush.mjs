import { gameNightCue } from './game-night-audio.mjs';
import { canReplayWithComputers, createGameNightMatchClient, matchConnectionErrors, matchHiddenText, matchUnavailableText } from './game-night-match-client.mjs';
import { classifyRushSwipe, TUNING } from '/play/games/turdrush-core.js';
import { advanceRushRacer, RUSH_LIMIT_TICKS, RUSH_TICKS_PER_SECOND, rushRaceTick, unpackRushRacer } from '/play/games/turdrush-race.js';
import { paintRushHazardCue, paintRushHitCue, RUSH_GATE_FRACTIONS, RUSH_HAZARD_ACTIONS, RUSH_SIGNAL_COLOR, rushHazardCue, rushHazardPlaque, rushLaneGateStamp, rushServiceBeacon, rushGroundContact, TurdRushRenderer } from '/play/games/turdrush-renderer.js?v=0c46ed474e5c65fb';
import { planRushInputBatch, predictPendingRushInputs } from './turdrush-input-timing.mjs?v=00841a2703a90b89';

const keys = { ArrowLeft: 'left', a: 'left', ArrowRight: 'right', d: 'right', ArrowUp: 'jump', w: 'jump', ' ': 'jump', ArrowDown: 'slide', s: 'slide' };
const buttons = [['left', '←', 'Move left'], ['right', '→', 'Move right'], ['jump', '↑', 'Jump'], ['slide', '↓', 'Slide']];
const isLane = action => action === 'left' || action === 'right';
const courseColors = { pick: '#ffe390', shield: '#8ff9bf', magnet: '#ff9ac3', beam: '#a5f2ef', crate: '#ffb679', barrier: '#ee7f9d' };
const put = (node, text) => { if (node.textContent !== text) node.textContent = text; };
const raceSeconds = RUSH_LIMIT_TICKS / RUSH_TICKS_PER_SECOND;
const formatClock = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
const markup = `
<summary>Turd Rush Race</summary>
<p class="small arcade-card-status rush-race-status" data-race-status role="status"></p>
<p class="small arcade-next-game" data-next-game hidden>Table full. You’re in line for the next open seat.</p>
<p class="small arcade-card-error" data-race-error role="status"></p>
<div class="arcade-card-actions rush-race-actions" data-action-finish-options>
    <button class="btn btn--small" type="button" data-race-main hidden></button>
    <button class="btn btn--small" type="button" data-race-flex hidden>Set up with computers</button>
    <button type="button" class="btn btn--small btn--ghost" data-start-rematch hidden>Start rematch now</button>
    <button class="btn btn--small btn--ghost" type="button" data-race-leave hidden>Leave race</button>
</div>
<div data-card-table data-race-match hidden>
    <div class="rush-race-hud">
        <div data-race-score="a"><b></b><span></span><progress></progress></div>
        <div data-race-score="b"><b></b><span></span><progress></progress></div>
        <time class="rush-race-clock" data-race-clock role="timer" aria-label="Race time remaining"></time>
    </div>
    <div class="rush-race-track" data-race-track role="region" aria-label="Turd Rush race track" tabindex="0">
        <canvas data-race-3d aria-hidden="true"></canvas>
        <canvas data-race-2d width="640" height="340" aria-hidden="true" hidden></canvas>
        <b data-race-overlay hidden aria-hidden="true"></b>
        <div class="rush-race-cues">
            <p class="rush-race-cue" data-rush-hazard-cue hidden><span class="rush-race-cue-icon" aria-hidden="true"></span><span></span></p>
            <p class="rush-race-cue rush-race-hit" data-rush-hit-cue hidden><span class="rush-race-cue-icon" aria-hidden="true">!</span><span></span></p>
        </div>
    </div>
    <div class="rush-race-controls" data-race-controls role="group" aria-label="Turd Rush controls" hidden>
        ${buttons.map(([action, symbol, label]) => `<button type="button" class="btn btn--ghost" data-race-input="${action}" aria-label="${label}"><span aria-hidden="true">${symbol}</span> <small>${label.replace('Move ', '')}</small></button>`).join('')}
    </div>
</div>
<dialog class="sheet" aria-labelledby="race-confirm-title" data-race-confirm>
    <h3 id="race-confirm-title">Leave this race?</h3>
    <p class="small" data-race-confirm-text></p>
    <div class="arcade-card-actions">
        <button class="btn btn--small" type="button" data-race-confirm-yes>Leave race</button>
        <button class="btn btn--small btn--ghost" type="button" data-race-confirm-no>Keep running</button>
    </div>
</dialog>`;

const hazardLabelDistance = 28;
// These small canvases are copied into the illustrated course repeatedly.
// Keeping the backing stores together avoids stalling the countdown on cold
// compositors. The full-size WebGL course retains its own context options.
const flatContext = { willReadFrequently: true };
const flatScenery = new WeakMap();
const runnerSprites = new Map();

// The 3D runner's silhouette for the flat view: three glazed swirl tiers with a
// curled tip and the cream bandana. Drawn once per pose at double density, then
// blitted each frame. Base centre sits at (24, 50) of a 48x52 box and the body
// stays within the former 34px-wide, 42px (20px sliding) collision footprint.
function runnerSprite(document, slide) {
    const key = slide ? 'slide' : 'run';
    let sprite = runnerSprites.get(key);
    if (sprite) return sprite;
    sprite = document.createElement('canvas');
    sprite.width = 96;
    sprite.height = 104;
    const ctx = sprite.getContext('2d', flatContext);
    ctx.scale(2, 2);
    ctx.translate(24, 50);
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
    ctx.fillStyle = '#f4f1e6';
    for (const side of [-1, 1]) { ctx.beginPath(); ctx.ellipse(side * 7, -1, 4.5, 2.4, 0, 0, Math.PI * 2); ctx.fill(); }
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
function paintFlatScenery(ctx, beacon) {
    const { width: w, height: h } = ctx.canvas, mid = w / 2, horizon = h * .16, TAU = Math.PI * 2;
    const lane = w * .285, reach = h * .72, bottom = (h - horizon) / reach;
    const sx = (units, d) => mid + units * lane * d, sy = d => horizon + reach * d;
    const depth = ahead => 1 / (1 + ahead / 18);
    const lift = (metres, d) => sy(d) - h * .52 * d * metres / 3.7;
    const vault = ctx.createRadialGradient(mid, horizon, 6, mid, horizon * 1.6, h * 1.05);
    vault.addColorStop(0, '#bddce7'); vault.addColorStop(.1, '#7395a3');
    vault.addColorStop(.24, '#2b4350'); vault.addColorStop(.53, '#172633');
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
        ctx.strokeStyle = '#c4a574'; ctx.lineWidth = Math.max(1, 6 * d); ctx.stroke();
        ctx.strokeStyle = '#e9d9b0'; ctx.lineWidth = Math.max(.6, 1.4 * d); ctx.stroke();
        ctx.fillStyle = '#a89068';
        for (const side of [-1, 1]) ctx.fillRect(mid + side * rx - 9 * d, cy - 18 * d, 18 * d, 18 * d);
    }
    // Curb step beyond each rail, then the deck between the rails.
    ctx.fillStyle = '#3a3228';
    for (const side of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(mid, horizon); ctx.lineTo(sx(side * 2.1, bottom), h); ctx.lineTo(sx(side * 1.854, bottom), h); ctx.closePath(); ctx.fill();
    }
    const deck = ctx.createLinearGradient(0, horizon, 0, h);
    deck.addColorStop(0, '#4b6976'); deck.addColorStop(.38, '#243b47'); deck.addColorStop(1, '#12212b');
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
            ctx.fillStyle = i % 2 ? '#1a1814' : '#f1e6c8';
            ctx.beginPath();
            ctx.moveTo(sx(u - .077, near), sy(near)); ctx.lineTo(sx(u + .077, near), sy(near));
            ctx.lineTo(sx(u + .077, far), sy(far)); ctx.lineTo(sx(u - .077, far), sy(far));
            ctx.closePath(); ctx.fill();
        }
        ctx.beginPath(); ctx.moveTo(mid, horizon); ctx.lineTo(sx(side * 1.854, bottom), h);
        ctx.strokeStyle = '#140e0a'; ctx.lineWidth = 7; ctx.stroke();
        ctx.strokeStyle = '#e7c27a'; ctx.lineWidth = 2.4; ctx.stroke();
        ctx.strokeStyle = '#fff1d088'; ctx.lineWidth = 1; ctx.stroke();
        for (let ahead = 6; ahead < 34; ahead += 5) {
            const d = depth(ahead), r = Math.max(1.3, 3.2 * d);
            ctx.fillStyle = '#140e0a';
            ctx.beginPath(); ctx.arc(sx(side * 1.62, d), sy(d), r, 0, TAU); ctx.fill();
            ctx.fillStyle = '#e7c27a';
            ctx.beginPath(); ctx.arc(sx(side * 1.62, d), sy(d) - r * .25, r * .55, 0, TAU); ctx.fill();
        }
        // Lane dashes halfway between lanes, 1.2 m every 4 m.
        ctx.strokeStyle = '#f4ead2cc'; ctx.lineCap = 'round';
        for (let ahead = 0; ahead < 90; ahead += 4) {
            const near = depth(ahead), far = depth(ahead + 1.2);
            ctx.lineWidth = Math.max(.8, 3 * near);
            ctx.beginPath(); ctx.moveTo(sx(side * .5, near), sy(near)); ctx.lineTo(sx(side * .5, far), sy(far)); ctx.stroke();
        }
        ctx.lineCap = 'butt';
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
function hazardSprite(document, kind) {
    let sprite = hazardSprites.get(kind);
    if (sprite) return sprite;
    sprite = document.createElement('canvas');
    sprite.width = sprite.height = Math.round(spriteUnit * 2.1);
    const ctx = sprite.getContext('2d', flatContext), TAU = Math.PI * 2, outline = '#0b1a22';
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
    hazardSprites.set(kind, sprite);
    return sprite;
}

// The same course stays readable on a device without WebGL 2.
function paintFlat(ctx, run, cue) {
    const { canvas } = ctx;
    const { width: w, height: h } = canvas, mid = w / 2, horizon = h * .16;
    const beacon = rushServiceBeacon(canvas.ownerDocument);
    let scenery = flatScenery.get(canvas);
    if (scenery?.image.width !== w || scenery?.image.height !== h || scenery.beacon !== beacon) {
        const image = canvas.ownerDocument.createElement('canvas');
        image.width = w;
        image.height = h;
        paintFlatScenery(image.getContext('2d', flatContext), beacon);
        scenery = { image, beacon };
        flatScenery.set(canvas, scenery);
    }
    ctx.drawImage(scenery.image, 0, 0);
    if (cue && cue.gap > 4) {
        const near = 1 / (1 + 2.5 / 18), far = 1 / (1 + cue.gap / 18);
        const nearX = mid + (cue.lane - 1) * w * .285 * near, nearY = horizon + h * .72 * near;
        const farX = mid + (cue.lane - 1) * w * .285 * far, farY = horizon + h * .72 * far;
        const nearHalf = w * .08 * near, farHalf = w * .08 * far;
        const paint = RUSH_SIGNAL_COLOR[cue.action];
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
        ctx.drawImage(hazardSprite(canvas.ownerDocument, kind), x - size * 1.05, y - size * 2, size * 2.1, size * 2.1);
        const action = RUSH_HAZARD_ACTIONS[kind];
        if (action && at - run.distance <= hazardLabelDistance) {
            const plate = rushHazardPlaque(canvas.ownerDocument, action, lane !== run.player.lane);
            const labelY = y - size * (kind === 'barrier' ? 2.1 : kind === 'beam' ? 1.7 : 1.14);
            ctx.drawImage(plate, x - plate.width / 2, labelY - plate.height + 4);
        }
    }
    const x = mid + run.player.x / 2.4 * w * .285, y = h * .88 - run.player.y * 27;
    const contact = rushGroundContact(canvas.ownerDocument);
    if (contact) {
        const lift = Math.min(1, Math.max(0, run.player.y) / 2);
        const radiusX = 28 - lift * 7, radiusY = 7 - lift * 2;
        ctx.globalAlpha = 1 - lift * .52;
        ctx.drawImage(contact, x - radiusX, h * .91 - radiusY, radiusX * 2, radiusY * 2);
        ctx.globalAlpha = 1;
    } else {
        ctx.fillStyle = '#10212caa'; ctx.beginPath(); ctx.ellipse(x, h * .91, 22, 5, 0, 0, Math.PI * 2); ctx.fill();
    }
    const body = run.player.slide ? 10 : 21;
    ctx.drawImage(runnerSprite(canvas.ownerDocument, run.player.slide), x - 24, y - 50, 48, 52);
    if (run.player.shield) {
        ctx.strokeStyle = '#8effd7'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(x, y - body, 21, body + 3, 0, 0, Math.PI * 2); ctx.stroke();
    }
}

export function mountArcadeTurdRush(container, onMatch) {
    const document = container.ownerDocument, panel = document.createElement('details');
    panel.className = 'arcade-card-table arcade-rush-race';
    panel.hidden = true;
    panel.innerHTML = markup;
    container.append(panel);
    const $ = selector => panel.querySelector(selector);
    const status = $('[data-race-status]'), error = $('[data-race-error]'), main = $('[data-race-main]'), leave = $('[data-race-leave]'),
        table = $('[data-race-match]'), track = $('[data-race-track]'), controls = $('[data-race-controls]'), confirm = $('[data-race-confirm]'),
        canvas = $('[data-race-3d]'), flat = $('[data-race-2d]'), motion = matchMedia('(prefers-reduced-motion: reduce)');
    const clock = $('[data-race-clock]');
    const flex = $('[data-race-flex]');
    let flexible, reopenMode;
    let scope, model, canOpen, connection, connectionError, visual, receivedAt, renderer, fallback = false, raf = 0, previous = 0,
        lastSent = -Infinity, lastSync = -Infinity, retryAt = 0, pending, gesture, redraw = true;
    let buffer = [], flights = [], slowFrames = 0, trackVisible = false, compactCourse;
    const serverNow = time => model.match.at + Math.max(0, time - receivedAt);
    const clearInputs = () => { buffer = []; flights = []; gesture = null; };
    const clearPending = () => { clearTimeout(pending); pending = null; };
    // Local impact cue. A hazard row is unique per run by lane + course metre,
    // so each key fires once per match and seat. Snapshots received on load or
    // after a reconnect only record existing hits; duplicate snapshots find
    // the key already recorded. Spectators have no scope.
    const hazardCue = $('[data-rush-hazard-cue]'), hitCue = $('[data-rush-hit-cue]');
    const cueButtons = controls.querySelectorAll('[data-race-input]');
    let hitScope = '', firedHits = new Set(), hitTimer = 0, hitCount = 0;
    const hitKey = racer => hitScope && racer?.run?.lastHit ? `${hitScope}:${racer.run.lastHit.lane}:${racer.run.lastHit.at}` : '';
    function clearHit() {
        clearTimeout(hitTimer);
        hitTimer = 0;
        paintRushHitCue(hitCue, null);
    }
    function scopeHits(match, seat) {
        // startsAt is fixed per race, so a rematch never inherits old keys.
        const next = match && seat ? `${match.id}:${match.startsAt}:${seat}` : '';
        if (next === hitScope) return false;
        hitScope = next;
        firedHits = new Set();
        clearHit();
        return true;
    }
    function noteHit(racer, show) {
        const key = hitKey(racer);
        if (!key || firedHits.has(key)) return;
        firedHits.add(key);
        if (!show) return;
        clearTimeout(hitTimer);
        // lastHit has no shield flag: a crash ends the runner, a shield hit does not.
        paintRushHitCue(hitCue, { kind: racer.run.lastHit.kind, shielded: racer.status !== 'crashed', count: ++hitCount });
        hitTimer = setTimeout(clearHit, 1600);
    }
    function resetFrameClock() {
        previous = slowFrames = 0;
        renderer?.resetQualitySamples();
    }
    document.addEventListener('visibilitychange', resetFrameClock);

    function fallbackView() {
        fallback = true;
        renderer?.dispose();
        renderer = null;
        redraw = true;
    }
    function rebuild() {
        visual = model?.match ? unpackRushRacer(model.match.runner) : null;
        if (!visual) return;
        const sent = flights.flatMap(flight => flight.inputs);
        const latestInput = Math.max(model.match.runner.lastInputTick, sent.at(-1)?.[0] || 0);
        const outstanding = [...sent, ...predictPendingRushInputs(buffer, latestInput)].filter(input => input[0] > visual.tick);
        visual.queue.push(...outstanding);
        visual.queue.sort((a, b) => a[0] - b[0]);
        redraw = true;
    }
    const client = createGameNightMatchClient({
        panel,
        resultStatus: status,
        onMatch,
        prefix: '/beta/arcade-turdrush',
        onStatus(next, reason) {
            connection = next;
            connectionError = reason;
            if (next !== 'ready') clearHit();
            if (reason && reason !== 'rate-limited') model = visual = null;
            clearPending();
            clearInputs();
            if (confirm.open) confirm.close();
            render();
        },
        onState({ state, canOpen: host, flexible: supportsFlexible, reopenMode: savedMode }) {
            if (state && (state.game !== 'turdrush' || state.version !== 1)) return;
            const wasReady = connection === 'ready';
            const changed = state?.id !== model?.id || state?.seat !== model?.seat;
            const reveal = state?.match && (!model?.match || changed);
            if (changed || state?.match?.result) {
                clearInputs();
                renderer?.resetRun();
                if (confirm.open) confirm.close();
            } else if (state?.match) {
                flights = flights.filter(flight => flight.sequence > state.match.runner.sequence);
            }
            if (connection === 'ready' && state?.seat && state.match && state.match.id === model?.match?.id
                && state.match.players?.[state.seat]?.picks > model.match.players?.[state.seat]?.picks) gameNightCue('shared.ding');
            model = state;
            canOpen = host;
            flexible = supportsFlexible === true;
            reopenMode = savedMode;
            receivedAt = performance.now();
            connection = 'ready';
            connectionError = undefined;
            clearPending();
            // A new match, seat, page load or reconnect only records the hit
            // already in the authoritative runner; a later new hit is shown.
            const freshHits = scopeHits(state?.match, state?.seat);
            if (freshHits) {
                compactCourse = undefined;
                redraw = true;
            }
            noteHit(state?.match?.runner, wasReady && !changed && !freshHits);
            rebuild();
            render();
            if (reveal) container.scrollTop = 0;
        },
        onError(reason) {
            clearPending();
            clearInputs();
            rebuild();
            retryAt = performance.now() + 170;
            if (reason !== 'finished') put(error, reason === 'late-input' ? 'A move arrived late. Resynced to the course.'
                : reason === 'input-paced' ? 'Too many moves at once.' : 'The race could not confirm that action.');
            render();
        }
    });

    function send(action, fields = {}) {
        if (action === 'retry') { client.start(scope); return; }
        if (connection !== 'ready' || pending || !client.send({ action, id: model?.id, ...fields })) return;
        put(error, '');
        pending = setTimeout(() => client.start(scope), 4000);
        render();
    }

    function queue(action) {
        const match = model?.match;
        if (connection !== 'ready' || !model?.seat || !match || match.result || pending || confirm.open || buffer.length >= 8 ||
            visual?.status !== 'running') return;
        const queuedAt = performance.now();
        const now = serverNow(queuedAt);
        if (now < match.startsAt) return;
        const tick = Math.max(visual.tick + 1, rushRaceTick(match.startsAt, now) + 1, visual.queue.at(-1)?.[0] || 1);
        if (tick > RUSH_LIMIT_TICKS) return;
        const input = [tick, action];
        buffer.push({ input, queuedAt });
        visual.queue.push(input);
        put(error, '');
        // A frame can be late on a busy GPU. Send an eligible move while the
        // event is fresh, keeping the same pace and in-flight limits as redraw.
        if (canFlush(queuedAt)) flushInputs(match, queuedAt);
    }

    function canFlush(time) {
        return buffer.length && flights.length < 4 && !pending && time >= retryAt && time - lastSent >= 85;
    }

    function flushInputs(match, sentAt) {
        const lastFlight = flights.at(-1);
        const { inputs, fresh, retimed } = planRushInputBatch(buffer, {
            sentAt,
            dispatchTick: rushRaceTick(match.startsAt, serverNow(sentAt)),
            confirmedTick: match.runner.tick,
            lastInputTick: Math.max(match.runner.lastInputTick, lastFlight?.inputs.at(-1)?.[0] || 0)
        });
        const expired = fresh.length !== buffer.length;
        if (expired) {
            buffer = fresh;
            put(error, 'A move arrived late. Resynced to the course.');
        }
        const sequence = (lastFlight?.sequence ?? match.runner.sequence) + 1;
        const sent = inputs.length > 0 && client.send({ action: 'input', id: match.id, sequence, inputs });
        if (sent) {
            buffer = fresh.slice(inputs.length);
            flights.push({ sequence, inputs, sent: sentAt });
            lastSent = sentAt;
        }
        if (expired || (sent && retimed)) rebuild();
    }

    function drawFrame(time) {
        raf = 0;
        const match = model?.match, seat = model?.seat;
        if (!match || !visual || !panel.open || panel.hidden) return;
        if (connection === 'ready' && !match.result) {
            if (flights.length && time - flights[0].sent > 4000) { client.start(scope); return; }
            if (canFlush(time)) {
                flushInputs(match, performance.now());
            }
            if (time - lastSync >= 950 && time - lastSent >= 350 && client.send({ action: 'sync' })) lastSync = time;
        }
        const at = serverNow(time), countdown = Math.ceil((match.startsAt - at) / 1000), oldTick = visual.tick;
        const raceTick = rushRaceTick(match.startsAt, at);
        if (connection === 'ready' && !match.result && countdown <= 0) {
            advanceRushRacer(visual, seat ? raceTick : match.tick);
        }
        const cueLive = !!seat && connection === 'ready' && !match.result && countdown <= 0 && visual.status === 'running';
        const cue = cueLive ? rushHazardCue(visual.run, TUNING.collisionDepth) : null;
        paintRushHazardCue(hazardCue, cue, cueButtons);
        const remaining = Math.ceil((RUSH_LIMIT_TICKS - raceTick) / RUSH_TICKS_PER_SECOND);
        clock.toggleAttribute('data-time-low', !match.result && countdown <= 0 && remaining <= 10);
        const elapsed = match.result ? Math.floor(match.result.tick / RUSH_TICKS_PER_SECOND) : 0;
        put(clock, match.result ? `Final · ${formatClock(elapsed)}` : formatClock(remaining));
        const run = visual.run;
        const overlay = $('[data-race-overlay]');
        const shown = match.result ? '' : countdown > 0 ? String(countdown) : visual.status === 'running' ? ''
            : match.runner.status === 'running' ? 'Confirming run…' : visual.status === 'finished' ? 'Course complete' : 'Run ended';
        overlay.hidden = !shown;
        put(overlay, shown);
        table.dataset.phase = match.result ? 'finished' : countdown > 0 ? 'countdown' : 'play';
        table.dataset.lane = run.player.lane;
        table.dataset.sequence = seat ? match.runner.sequence : '';
        table.dataset.confirmedTick = match.runner.tick;
        for (const button of controls.children) button.disabled = connection !== 'ready' || countdown > 0 || visual.status !== 'running';
        for (const [index, position] of ['a', 'b'].entries()) {
            const score = $(`[data-race-score="${position}"]`);
            const data = match.players[position];
            const computer = match.computerSeats?.includes(position) ? 'Computer'
                : model.mode === 'flex' && model.disconnectedSeats?.includes(position) ? 'Computer cover' : '';
            const label = position === seat ? 'You' : computer || (seat ? 'Rival' : 'Player ' + (index + 1));
            const distance = Math.min(match.course, Math.floor(data.distance));
            score.toggleAttribute('data-final-stretch', !match.result && data.status === 'running' && distance >= match.course * .9);
            score.style.order = position === seat ? '-1' : String(index);
            score.toggleAttribute('data-self', position === seat);
            put(score.children[0], label);
            put(score.children[1], `${distance} m · ${data.picks} pick${data.picks === 1 ? '' : 's'}${data.status === 'crashed' ? ' · Out' : ''}`);
            const progress = score.children[2];
            if (progress.max !== match.course) progress.max = match.course;
            if (progress.getAttribute('aria-label') !== label + ' progress') progress.setAttribute('aria-label', label + ' progress');
            if (Math.floor(progress.value) !== distance) progress.value = distance;
        }
        // The short landscape layout caps the track at 170 CSS px. On a
        // cold GPU, shader compilation can consume the entire countdown.
        // Choose the illustrated course before creating a GL context and
        // keep it for this race, including rotation and keyboard zoom.
        const firstLayout = seat && !fallback && !renderer && compactCourse === undefined;
        if (firstLayout) {
            const height = track.clientHeight;
            if (height > 0) compactCourse = height <= 170 && track.clientWidth > height && !!flat.getContext('2d', flatContext);
        }
        const render3d = !!seat && !fallback && (!!renderer || compactCourse === false);
        canvas.hidden = !render3d;
        flat.hidden = render3d;
        const startingGL = render3d && !renderer;
        if (startingGL) {
            try { renderer = new TurdRushRenderer(canvas, { reducedMotion: motion.matches, adaptiveFlat: true, onLost: fallbackView }); }
            catch { fallbackView(); canvas.hidden = true; flat.hidden = false; }
        }
        if (renderer && previous && !document.hidden) {
            // Keep input responsive if the 3D renderer repeatedly stalls the race.
            slowFrames = time - previous > 180 ? slowFrames + 1 : 0;
            // A multi-second frame can miss the opening obstacles on its own.
            // Keep ordinary frame skips and isolated brief stalls in 3D.
            if (slowFrames >= 3 || (time - previous >= 1250 && flat.getContext('2d', flatContext))) {
                fallbackView();
                canvas.hidden = true;
                flat.hidden = false;
            }
        }
        const resized = renderer?.resize();
        const needsPaint = redraw || resized || visual.tick !== oldTick;
        if (renderer) {
            renderer.reducedMotion = motion.matches;
            const dt = previous ? Math.max(0, (time - previous) / 1000) : 0;
            const active = cueLive && trackVisible && !document.hidden;
            const keep3D = needsPaint ? renderer.render(run, dt, [], cue, active)
                : renderer.pixelRatio > renderer.minimumPixelRatio || renderer.updateQuality(dt, active);
            // Don't wait another three frames for an unusably slow first draw.
            const missedStart = startingGL && !document.hidden && performance.now() - time >= 1250;
            if (keep3D === false || missedStart) {
                if (flat.getContext('2d', flatContext)) {
                    fallbackView();
                    canvas.hidden = true;
                    flat.hidden = false;
                } else {
                    renderer.adaptiveFlat = false;
                    if (needsPaint && !keep3D) renderer.render(run, 0, [], cue, active);
                }
            }
        }
        if (needsPaint || redraw) {
            // Show the starter lights before drawing the tunnel. The first
            // resize supplies the real aspect ratio, avoiding a second build
            // of the static scenery for a 640 x 340 placeholder.
            if (firstLayout && compactCourse && countdown > 0 && !match.result) {
                redraw = true;
            } else {
                if (!renderer) paintFlat(flat.getContext('2d', flatContext), run, cue);
                redraw = false;
            }
        }
        table.dataset.renderer = renderer ? '3d' : '2d';
        previous = time;
        if (!match.result) raf = requestAnimationFrame(drawFrame);
    }

    // Keep the logical sprite width and match the track's proportions.
    const flatResize = new ResizeObserver(([{ contentRect: { width, height } }]) => {
        const visible = width > 0 && height > 0;
        if (visible !== trackVisible) {
            trackVisible = visible;
            resetFrameClock();
        }
        if (!visible) return;
        const pixels = Math.min(2048, Math.max(1, Math.round(flat.width * height / width)));
        if (flat.height === pixels) return;
        flat.height = pixels;
        redraw = true;
        if (!raf && model?.match && panel.open && !panel.hidden && !flat.hidden) raf = requestAnimationFrame(drawFrame);
    });
    flatResize.observe(track);

    const startRematch = $('[data-start-rematch]');

    function render() {
        const match = model?.match, seat = model?.seat, result = match?.result;
        // Decode the two small course decals in the ready room, before either
        // player commits to the server countdown. Loading is cached per document.
        if (model?.waiting && panel.open && !panel.hidden) {
            rushServiceBeacon(document);
            rushGroundContact(document);
        }
        const flexMode = model?.mode === 'flex';
        const replay = canReplayWithComputers(model);
        let message = 'Connecting to the race…', action = '', label = '';
        if (connection === 'unavailable') {
            message = matchConnectionErrors[connectionError] || 'The race couldn’t reconnect. Try again from this room.';
            if (!connectionError || connectionError === 'rate-limited') { action = 'retry'; label = 'Reconnect race'; }
        } else if (connection !== 'ready') {
            if (match) message = match.result ? 'Reconnecting to the race…' : 'Reconnecting · the course keeps moving';
        } else if (!model && client.matchUnavailable()) {
            message = matchUnavailableText;
        } else if (!model && client.matchOpen()) {
            message = matchHiddenText;
        } else if (!model) {
            message = `Same 480 m course. Finish or run farther in ${raceSeconds} seconds. Picks break a distance tie.`;
            if (canOpen) { action = 'open'; label = reopenMode === 'flex' ? 'Reopen with computers' : 'Open Turd Rush race'; }
        } else if (model?.waiting) {
            message = seat ? 'Waiting for a second runner.' : 'A runner is ready.';
            if (flexMode && seat) {
                const solo = model.occupied.length === 1;
                message = solo ? 'Start with a computer or wait for a friend to join.' : 'Both runners are seated.';
                if (model.canStart) { action = 'start'; label = solo ? 'Start with computer' : 'Start race'; }
            }
            if (!seat && model.hasOpenSeat) { action = 'join'; label = 'Join Turd Rush race'; }
        } else if (result) {
            message = result.winner === null ? 'Draw' : seat ? (result.winner === seat ? 'You win' : 'Rival wins')
                : (result.winner === 'a' ? 'Player 1 wins' : 'Player 2 wins');
            if (result.reason === 'resign') message += ' · forfeit';
            else if (result.reason === 'time') message += ' · time limit';
            else if (result.reason === 'course') {
                const finished = Object.values(match.players).some(player => player.status === 'finished');
                message += finished ? ' · course complete' : ' · both runners out';
            }
            if (seat && seat !== model.rematch) {
                const offer = model.rematch && !model.disconnectedSeats?.includes(model.rematch);
                action = 'rematch';
                label = replay ? 'Play again'
                    : offer ? 'Accept Turd Rush rematch' : 'Request Turd Rush rematch';
            }
            if (seat && seat === model.rematch) message += ' · Rematch requested';
        } else if (match) message = !seat ? 'Watching Player 1 · Both scores shown' : 'Swipe or use arrows to move, jump and slide.';
        if (connection === 'ready' && seat && match && !result && model.disconnectedSeats?.length) {
            message += flexMode ? ' · A computer is covering your rival’s seat.'
                : ' · Waiting for your rival, link still works.';
        }
        put(status, message);
        status.classList.toggle('rush-race-playing', !!match && !result);
        startRematch.hidden = !(connection === 'ready' && seat && match?.result && model.canStartRematch)
            || (replay && action === 'rematch');
        startRematch.disabled = !!pending;
        flex.hidden = action !== 'open' || !flexible || !!reopenMode;
        flex.disabled = !!pending;
        $('[data-next-game]').hidden = !model?.upNext;
        main.hidden = !action;
        main.dataset.command = action;
        put(main, label);
        main.disabled = !!pending;
        leave.hidden = !seat || !!result;
        leave.disabled = connection !== 'ready' || !!pending;
        table.hidden = !match;
        clock.setAttribute('aria-label', result ? 'Final race duration' : 'Race time remaining');
        controls.hidden = !seat || !match || !!result;
        if (connection !== 'ready') for (const button of controls.children) button.disabled = true;
        if (!seat || !match || result || connection !== 'ready') paintRushHazardCue(hazardCue, null, cueButtons);
        if (!seat || !match) clearHit();
        if (!raf && match && panel.open) raf = requestAnimationFrame(drawFrame);
    }

    startRematch.addEventListener('click', () => send('start-rematch'));
    flex.addEventListener('click', () => send('open', { mode: 'flex' }));
    main.addEventListener('click', () => {
        const action = main.dataset.command;
        send(action, action === 'open' && reopenMode === 'flex' ? { mode: 'flex' } : {});
    });
    leave.addEventListener('click', () => {
        put($('[data-race-confirm-text]'), model?.waiting ? 'This closes your seat.'
            : model.mode === 'flex' && model.occupied.length > 1 ? 'A computer takes your runner and the race continues.'
                : 'This ends your race.');
        confirm.showModal();
    });
    $('[data-race-confirm-no]').addEventListener('click', () => confirm.close());
    $('[data-race-confirm-yes]').addEventListener('click', () => { confirm.close(); send(model?.waiting || model?.mode === 'flex' ? 'leave' : 'resign'); });
    track.addEventListener('keydown', event => {
        const action = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
        if (!action || event.ctrlKey || event.altKey || event.metaKey) return;
        event.preventDefault();
        if (!event.repeat) queue(action);
    });
    for (const button of controls.children) {
        const action = button.dataset.raceInput;
        button.addEventListener('keydown', event => {
            if (event.key === 'Enter' && event.repeat) event.preventDefault();
        });
        button.addEventListener('pointerdown', event => {
            if (event.button === 0 && event.isPrimary !== false) { event.preventDefault(); queue(action); }
        });
        button.addEventListener('click', event => { if (event.detail === 0) queue(action); });
    }
    track.addEventListener('pointerdown', event => {
        if (connection !== 'ready' || !model?.seat || gesture || event.button !== 0 || event.isPrimary === false) return;
        if (event.pointerType !== 'touch') track.focus({ preventScroll: true });
        event.preventDefault();
        gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, action: null };
        track.setPointerCapture?.(event.pointerId);
    });
    function swipe(event) {
        if (gesture?.id !== event.pointerId || gesture.action) return;
        const action = classifyRushSwipe(event.clientX - gesture.x, event.clientY - gesture.y);
        if (action) { gesture.action = action; queue(isLane(action) ? 'swipe-' + action : action); }
    }
    track.addEventListener('pointermove', swipe);
    track.addEventListener('pointerup', event => { swipe(event); if (gesture?.id === event.pointerId) gesture = null; });
    function cancel(event) {
        if (gesture?.id !== event.pointerId) return;
        if (isLane(gesture.action)) queue('cancel-swipe');
        gesture = null;
    }
    track.addEventListener('pointercancel', cancel);
    track.addEventListener('lostpointercapture', cancel);

    function reset() {
        client.stop();
        clearPending();
        clearInputs();
        cancelAnimationFrame(raf);
        raf = previous = slowFrames = 0;
        clearHit();
        paintRushHazardCue(hazardCue, null, cueButtons);
        renderer?.dispose();
        renderer = null;
        model = visual = null;
        connection = 'connecting';
        connectionError = undefined;
        put(error, '');
        if (confirm.open) confirm.close();
        render();
    }
    container.addEventListener('toggle', event => {
        if (event.target !== panel && event.target.open &&
            event.target.matches('.arcade-chess, .arcade-card-table')) panel.open = false;
    }, true);
    panel.addEventListener('toggle', () => {
        if (!panel.open || !scope) { reset(); return; }
        for (const other of container.querySelectorAll(':scope > details[open]')) if (other !== panel) other.open = false;
        container.scrollTop = 0;
        client.start(scope);
    });
    return {
        panel,
        isOpen: () => panel.open,
        open() {
            if (!scope) return;
            panel.open = true;
            return panel;
        },
        sync: client.sync,
        setRoom(next) {
            if (scope?.room === next?.room && scope?.ref === next?.ref && scope?.actor === next?.actor) return;
            scope = next;
            panel.hidden = !scope;
            panel.open = false;
            reset();
        }
    };
}
