import { gameNightCue } from './game-night-audio.mjs';
import { canReplayWithComputers, createGameNightMatchClient, matchConnectionErrors, matchHiddenText, matchUnavailableText } from './game-night-match-client.mjs';
import '/play/games/turdanoid-sprites-core.js?v=60bc2e7e6e9895ce';
import { ACTION_INPUT_BUFFER_MS } from '/play/games/arcade-action-clock.js';
import { advanceBrickRacer, brickRaceWall, brickRacePaddle, brickRaceTick, BRICK_LIMIT_TICKS, BRICK_WIDTH, BRICK_HEIGHT } from '/play/games/turdanoid-race.js';

const { paintWorldStage, paintAtmosphere, paintSewerPumpworks, worldBasinColors, paintBrickBevel, paintHpPips, paintPaddle, createCourtCues, paintReturnRail, paintBall, paintCapsule, loadCapsuleArt } = globalThis.TurdanoidSprites;
const tileColors = [['#72efad', '#1f8b66'], ['#68d5ed', '#236c9b'], ['#f6d677', '#b48b2b'], ['#ffac87', '#be6151'],
    ['#f294d5', '#9c4383'], ['#b8a7ff', '#6d56be']];
const materialColors = { metal: ['#dfe7ee', '#5d6d7c'], gold: ['#ffe08a', '#a8781c'], tar: ['#7a6450', '#22170e'], slime: ['#b4f58a', '#3c8a3a'] };
const steelColors = ['#9aa6b2', '#2f3a44'];
const sewer = { id: 'sewer' };
const serveLeadTicks = 8;
const capsules = {
    wide: { name: 'Wide Load', lab: 'WL', col: '#9effc8', e: '🍑' },
    sticky: { name: 'Plunger Catch', lab: 'PC', col: '#ffd76a', e: '🪠' },
    slow: { name: 'Air Freshener', lab: 'AF', col: '#7ae6ff', e: '🌸' }
};
const put = (node, text) => { if (node.textContent !== text) node.textContent = text; };
const scoreMarkup = '<b></b><span class="brick-race-progress"><span data-brick-broken></span><span class="brick-race-unit"> bricks</span></span>'
    + '<small><span data-brick-points></span><span class="sr-only"> · </span><span data-brick-balls></span></small>';
const markup = `
<summary>Turdanoid Brick Race</summary>
<p class="small arcade-card-status brick-race-status" data-brick-status role="status"></p>
<p class="small arcade-next-game" data-next-game hidden>Table full. You’re in line for the next open seat.</p>
<p class="small arcade-card-error" data-brick-error role="status"></p>
<div class="arcade-card-actions brick-race-actions" data-action-finish-options>
    <button class="btn btn--small" type="button" data-brick-main hidden></button>
    <button type="button" class="btn btn--small btn--ghost" data-brick-computer hidden>Race the computer</button>
    <button type="button" class="btn btn--small btn--ghost" data-brick-flex hidden>Set up with computers</button>
    <button type="button" class="btn btn--small btn--ghost" data-start-rematch hidden>Start rematch now</button>
    <button class="btn btn--small btn--ghost" type="button" data-brick-leave hidden>Leave race</button>
</div>
<div data-card-table data-brick-match hidden>
    <div class="brick-race-layout">
        <div class="brick-race-board" data-brick-board tabindex="0" role="region" aria-label="Turdanoid playfield" aria-describedby="brick-race-help">
            <canvas width="${BRICK_WIDTH}" height="${BRICK_HEIGHT}" aria-hidden="true"></canvas>
            <b data-brick-overlay aria-hidden="true" hidden></b>
            <span class="brick-race-cue" data-brick-cue aria-hidden="true" hidden>Ball lost</span>
        </div>
        <div class="brick-race-rail">
            <time role="timer" data-brick-clock></time>
            <div data-brick-score="a">${scoreMarkup}</div>
            <div data-brick-score="b">${scoreMarkup}</div>
            <button type="button" class="btn btn--small" data-brick-serve hidden>Launch ball</button>
            <span class="small" data-brick-power></span>
        </div>
    </div>
    <p class="small" id="brick-race-launch-wait" data-brick-launch-wait hidden></p>
    <p class="small brick-race-help" id="brick-race-help">Drag or use the arrow keys to move. Tap the stuck ball, press Launch, or press Space.</p>
</div>
<dialog class="sheet" aria-labelledby="brick-confirm-title" data-brick-confirm>
    <h3 id="brick-confirm-title">Leave this race?</h3>
    <p class="small" data-brick-confirm-text></p>
    <div class="arcade-card-actions">
        <button class="btn btn--small" type="button" data-brick-confirm-yes>Leave race</button>
        <button class="btn btn--small btn--ghost" type="button" data-brick-confirm-no>Keep playing</button>
    </div>
</dialog>`;

// The sewer room, its lamp light, the sludge basin and the frame never change,
// so they are painted once. Collision geometry lives in turdanoid-race.js.
function paintSewerStage(stage) {
    const W = BRICK_WIDTH, H = BRICK_HEIGHT;
    const base = stage.createLinearGradient(0, 0, 0, H);
    base.addColorStop(0, '#14232c');
    base.addColorStop(.54, '#10212b');
    base.addColorStop(1, '#0a1720');
    stage.fillStyle = base;
    stage.fillRect(0, 0, W, H);
    // Wall fixtures sit at ball height in this short field, so only the tiles,
    // wainscot and rail are kept.
    paintWorldStage(stage, sewer, { W, H, reducedMotion: true, fixtures: false });
    paintAtmosphere(stage, { W, H, reducedMotion: true, world: sewer, nowMs: 0 });
    // Darken the floor so the ball and paddle stand out from the tiles.
    const floor = stage.createLinearGradient(0, 0, 0, H);
    floor.addColorStop(0, '#08131a00');
    floor.addColorStop(.5, '#08131a38');
    floor.addColorStop(1, '#050d1294');
    stage.fillStyle = floor;
    stage.fillRect(0, 0, W, H);
    // Low-contrast pull-down shutters sit behind the brick wall, while the
    // recessed pump cabinets make the lower side walls feel like a place.
    stage.fillStyle = '#07080c';
    stage.fillRect(0, 0, W, 14);
    stage.fillStyle = '#c4a57488';
    stage.fillRect(0, 14, W, 2);
    const hatchX = W * .25, hatchW = W * .5;
    const hatch = stage.createLinearGradient(0, 26, 0, H * .54);
    hatch.addColorStop(0, '#20394294');
    hatch.addColorStop(.72, '#11262e9c');
    hatch.addColorStop(1, '#101c27bf');
    stage.fillStyle = hatch; stage.fillRect(hatchX, 26, hatchW, H * .49);
    stage.strokeStyle = '#68878c60'; stage.lineWidth = 2; stage.strokeRect(hatchX, 26, hatchW, H * .49);
    for (let y = 44; y < H * .48; y += 26) {
        stage.fillStyle = '#0c10145c'; stage.fillRect(hatchX + 8, y, hatchW - 16, 2);
        stage.fillStyle = '#c4a57428'; stage.fillRect(hatchX + 8, y + 2.2, hatchW - 16, 1);
    }
    stage.fillStyle = '#8a7356'; stage.fillRect(W * .46, 31, W * .08, 5);
    paintSewerPumpworks(stage, W, H * .644);
    // Grate below the wall. The lines fade into the tilework and stay well
    // behind the ball, while the nearer joints give the court depth.
    const grate = stage.createLinearGradient(0, H * .53, 0, H - 16);
    grate.addColorStop(0, '#c4b49a00');
    grate.addColorStop(1, '#c4b49a33');
    stage.strokeStyle = grate;
    stage.lineWidth = 1;
    stage.beginPath();
    for (const x of [.08, .2, .8, .92]) {
        stage.moveTo(W * (.5 + (x - .5) * .22), H * .62);
        stage.lineTo(W * x, H - 14);
    }
    for (const y of [.84, .94]) {
        stage.moveTo(W * .08, H * y);
        stage.lineTo(W * .92, H * y);
    }
    stage.stroke();
    // A receding culvert opens behind the court: arch ribs shrink toward the
    // grate's vanishing line and dim with distance over a cool far glow.
    const vanishY = H * .62, far = stage.createRadialGradient(W / 2, vanishY, 0, W / 2, vanishY, W * .2);
    far.addColorStop(0, '#84c9d33d');
    far.addColorStop(.54, '#7ec8ce12');
    far.addColorStop(1, '#7fd0c800');
    stage.fillStyle = far; stage.fillRect(0, vanishY - W * .2, W, W * .4);
    stage.lineWidth = 1.5;
    for (const [scale, alpha] of [[.46, '38'], [.34, '2a'], [.24, '1e'], [.15, '14']]) {
        stage.strokeStyle = '#c4a574' + alpha;
        stage.beginPath();
        stage.ellipse(W / 2, vanishY, W * scale, H * scale * .6, 0, Math.PI, Math.PI * 2);
        stage.stroke();
    }
    // Caged lamps under the header throw soft cones down the side walls.
    for (const x of [W * .14, W * .86]) {
        const cone = stage.createLinearGradient(0, 18, 0, H * .86);
        cone.addColorStop(0, '#ffd9a026');
        cone.addColorStop(1, '#ffd9a000');
        stage.fillStyle = cone;
        stage.beginPath();
        stage.moveTo(x - 5, 18); stage.lineTo(x + 5, 18);
        stage.lineTo(x + W * .12, H * .86); stage.lineTo(x - W * .12, H * .86);
        stage.closePath(); stage.fill();
        stage.fillStyle = '#e7c27a'; stage.fillRect(x - 6, 16, 12, 2);
        stage.fillStyle = '#fff1d0'; stage.fillRect(x - 3, 18, 6, 1.5);
    }
    stage.fillStyle = '#070b10';
    stage.globalAlpha = .4;
    stage.fillRect(W * .24, H * .56, W * .52, H * .26);
    stage.globalAlpha = 1;
    // Lit service slots recess into each cabinet edge, behind the projectile.
    for (const x of [8, W - 16]) {
        stage.fillStyle = '#07121c';
        stage.fillRect(x, H * .34, 8, H * .23);
        stage.fillStyle = '#547a7b';
        stage.fillRect(x + 1, H * .35, 1, H * .21);
        for (let row = 0; row < 6; row++) {
            stage.fillStyle = row % 2 ? '#3c6b7777' : '#a6c2b277';
            stage.fillRect(x + 3, H * .38 + row * H * .028, 4, 1);
        }
    }
    // Riveted rails frame the court without putting a fixture in the ball's path.
    for (const x of [0, W - 5]) {
        stage.fillStyle = '#050608';
        stage.fillRect(x, 16, 5, H - 30);
        stage.fillStyle = '#3a2c1c';
        stage.fillRect(x + 1, 16, 3, H - 30);
        stage.fillStyle = '#c4a574';
        stage.fillRect(x + (x < 20 ? 1 : 2.4), 16, 1.5, H - 30);
        stage.fillStyle = '#fff1d0aa';
        stage.fillRect(x + (x < 20 ? 3.2 : 0.4), 16, 1, H - 30);
        stage.fillStyle = '#e7c27a';
        for (const y of [24, 115, 207, 299, H - 21]) stage.fillRect(x + 1.4, y, 1.8, 1.6);
    }
    // A low mist over the sludge sets the paddle lane apart from the basin.
    const mist = stage.createLinearGradient(0, H - 46, 0, H - 10);
    mist.addColorStop(0, '#9fd8cc00'); mist.addColorStop(1, '#9fd8cc1c');
    stage.fillStyle = mist; stage.fillRect(5, H - 46, W - 10, 36);
    const basin = worldBasinColors(sewer), surface = H - 12;
    stage.beginPath();
    stage.moveTo(0, H);
    for (let x = 0; x <= W; x += 12) stage.lineTo(x, surface + Math.sin(x * .045) * 2.2 + Math.sin(x * .02) * 1.6);
    stage.lineTo(W, H);
    stage.closePath();
    const sludge = stage.createLinearGradient(0, surface - 4, 0, H);
    sludge.addColorStop(0, basin.hi);
    sludge.addColorStop(.4, basin.mid);
    sludge.addColorStop(1, basin.lo);
    stage.fillStyle = sludge;
    stage.fill();
    stage.strokeStyle = basin.crest;
    stage.lineWidth = 1.5;
    stage.beginPath();
    for (let x = 0; x <= W; x += 12) stage.lineTo(x, surface - .5 + Math.sin(x * .045) * 2.2 + Math.sin(x * .02) * 1.6);
    stage.stroke();
    const vignette = stage.createRadialGradient(W / 2, H / 2, H * .42, W / 2, H / 2, W * .78);
    vignette.addColorStop(0, '#0000');
    vignette.addColorStop(.68, '#0000');
    vignette.addColorStop(1, '#0000008c');
    stage.fillStyle = vignette;
    stage.fillRect(0, 0, W, H);
    stage.strokeStyle = '#cfab7478';
    stage.lineWidth = 2;
    stage.strokeRect(2, 2, W - 4, H - 4);
    stage.strokeStyle = '#00000059';
    stage.lineWidth = 1;
    stage.strokeRect(4.5, 4.5, W - 9, H - 9);
}

function paintRaceBrick(scenery, brick, hp) {
    const { w, h } = brick;
    const [c1, c2] = brick.indestructible ? steelColors
        : materialColors[brick.material] ?? tileColors[brick.color ?? brick.r % tileColors.length];
    scenery.save();
    scenery.translate(brick.x, brick.y);
    // A contact shadow lifts the brick off the tiles; a glow in its own colour
    // keeps the row readable when the field is phone sized.
    scenery.fillStyle = '#04090d';
    scenery.shadowColor = '#000000b3';
    scenery.shadowBlur = 6;
    scenery.shadowOffsetY = 3;
    scenery.fillRect(1, 1, w - 2, h - 2);
    scenery.shadowColor = c1 + '66';
    scenery.shadowBlur = 10;
    scenery.shadowOffsetY = 0;
    scenery.fillRect(1, 1, w - 2, h - 2);
    scenery.shadowColor = '#0000';
    scenery.shadowBlur = 0;
    paintBrickBevel(scenery, w, h, { c1, c2 });
    if (brick.material === 'gold' || brick.material === 'metal') {
        // An inset stamp distinguishes the harder surfaces by shape as well as color.
        scenery.strokeStyle = '#141a2670';
        scenery.lineWidth = 1;
        scenery.strokeRect(4.5, 3.5, w - 13, h - 10);
        scenery.fillStyle = '#ffffe458';
        scenery.fillRect(6, 5, w * .24, 1);
    }
    if (brick.indestructible) {
        scenery.fillStyle = '#e8f0f6cc';
        scenery.fillRect(5, h / 2 - 1.6, w - 14, 1.6);
        for (const x of [6, w - 10]) {
            scenery.beginPath();
            scenery.arc(x, h / 2 - 0.6, 1.7, 0, 6.283);
            scenery.fill();
        }
    } else if (brick.maxHp > 1 && hp >= brick.maxHp) {
        scenery.strokeStyle = '#fff6e0e6';
        scenery.lineWidth = 1.4;
        scenery.beginPath();
        scenery.moveTo(w * .38, 5.4);
        scenery.lineTo(w * .5, 3.2);
        scenery.lineTo(w * .62, 5.4);
        scenery.stroke();
    } else if (hp < brick.maxHp) {
        // Each hit darkens the brick and opens a crack.
        const damage = 1 - hp / brick.maxHp;
        scenery.fillStyle = `rgba(6,10,14,${(.12 + damage * .3).toFixed(2)})`;
        scenery.fillRect(1, 1, w - 6, h - 5);
        scenery.strokeStyle = '#0a0604d9';
        scenery.lineWidth = 1.3;
        scenery.beginPath();
        scenery.moveTo(w * .34, 1.5);
        scenery.lineTo(w * .42, h * .42);
        scenery.lineTo(w * .36, h * .62);
        scenery.lineTo(w * .46, h - 4);
        if (damage > .5) {
            scenery.moveTo(w * .42, h * .42);
            scenery.lineTo(w * .62, h * .3);
            scenery.lineTo(w * .7, h * .56);
        }
        scenery.stroke();
        scenery.strokeStyle = '#ffffff2e';
        scenery.lineWidth = .8;
        scenery.stroke();
        scenery.fillStyle = '#061018';
        scenery.beginPath();
        scenery.moveTo(w - 4, 2);
        scenery.lineTo(w - 2, 2 + damage * h * .4);
        scenery.lineTo(w - 2 - damage * 12, 2);
        scenery.closePath();
        scenery.fill();
    }
    scenery.restore();
}

function createPainter(canvas) {
    const capsuleArt = loadCapsuleArt('/play/assets/turdanoid-capsules.webp?v=24127e9e5179279a');
    // The stage is read into the wall layer and then into the court. Keep
    // those repeated copies on the same drawing path from the first frame.
    const layers = { willReadFrequently: true };
    const document = canvas.ownerDocument, ctx = canvas.getContext('2d', layers);
    const layer = document.createElement('canvas'), stage = document.createElement('canvas');
    layer.width = stage.width = BRICK_WIDTH;
    layer.height = stage.height = BRICK_HEIGHT;
    const scenery = layer.getContext('2d', layers);
    let field, pattern, previousRebounds, staged = false;
    const courtCues = createCourtCues();
    // Reused for every frame so painting allocates no option objects.
    const capsuleView = { name: '', lab: '', col: '', e: '', x: 0, y: 0 };
    const motionView = { reducedMotion: false, trackReturn: false, capsuleArt };
    const paddleView = { W: BRICK_WIDTH, H: BRICK_HEIGHT, reducedMotion: false };

    function reset() {
        field = null;
        courtCues.reset();
    }
    function paint(run, wall, reducedMotion, time, showLaunchCue, live) {
        if (!live) courtCues.reset();
        let refreshWall = field !== wall;
        if (refreshWall) {
            field = wall;
            pattern = run.hp.slice();
            previousRebounds = run.rebounds;
            courtCues.reset();
        } else {
            // A numeric snapshot avoids building a string each frame. Keep
            // feedback aligned to fresh events on the board the player sees.
            for (let id = 0; id < run.hp.length; id++) {
                if (run.hp[id] === pattern[id]) continue;
                if (live && pattern[id] > 0 && !run.hp[id] && !wall.bricks[id].indestructible) {
                    const brick = wall.bricks[id];
                    courtCues.brick(brick.x, brick.y, brick.w, brick.h, run.combo, time);
                }
                pattern[id] = run.hp[id];
                refreshWall = true;
            }
        }
        if (refreshWall) {
            if (!staged) { paintSewerStage(stage.getContext('2d', layers)); staged = true; }
            scenery.drawImage(stage, 0, 0);
            for (const [id, brick] of wall.bricks.entries()) {
                if (!run.hp[id]) continue;
                paintRaceBrick(scenery, brick, run.hp[id]);
                if (!brick.indestructible) paintHpPips(scenery, { ...brick, hp: run.hp[id] });
            }
        }
        ctx.drawImage(layer, 0, 0);
        motionView.reducedMotion = paddleView.reducedMotion = reducedMotion;
        for (const capsule of run.capsules) {
            Object.assign(capsuleView, capsules[capsule.kind]);
            capsuleView.x = capsule.x;
            capsuleView.y = capsule.y;
            paintCapsule(ctx, capsuleView, time, motionView);
        }
        const paddle = brickRacePaddle(run);
        paintReturnRail(ctx, BRICK_WIDTH, BRICK_HEIGHT, paddle.y, run.status === 'play' ? run.ball : null);
        paintPaddle(ctx, paddle, run.powers, 0, paddleView);
        const { ball } = run;
        if (live && run.rebounds > previousRebounds && paddle.y - ball.y <= ball.r * 3 && ball.y < paddle.y) {
            courtCues.contact(ball.x, paddle.y, time);
        }
        previousRebounds = Math.max(previousRebounds, run.rebounds);
        if (run.status === 'out') return false;
        const cueVisible = courtCues.paint(ctx, time, reducedMotion);
        motionView.trackReturn = run.status === 'play' && !ball.stuck && ball.vy > 0
            && ball.y > BRICK_HEIGHT * .55 && ball.y < paddle.y;
        if (!ball.stuck && !reducedMotion) {
            ctx.save();
            ctx.strokeStyle = '#f4c57868';
            ctx.lineWidth = 3;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(ball.x, ball.y);
            ctx.lineTo(ball.x - ball.vx * 3, ball.y - ball.vy * 3);
            ctx.stroke();
            ctx.restore();
        }
        // A shadow below the ball shows its height over the floor.
        ctx.fillStyle = '#0000004d';
        ctx.beginPath();
        ctx.ellipse(ball.x + 3, ball.y + ball.r + 4, ball.r * 1.15, ball.r * .55, 0, 0, 6.283);
        ctx.fill();
        if (showLaunchCue) {
            // Mark the ball to tap, with a chevron for the launch direction. A dark
            // under-stroke keeps the cue legible on a phone-sized board. With
            // reduced motion the cue holds still.
            const ring = ball.r * 2.3, tip = ball.y - ring - 13;
            ctx.save();
            ctx.globalAlpha = reducedMotion ? 1 : .7 + .3 * Math.sin(time * .006);
            ctx.lineCap = ctx.lineJoin = 'round';
            for (const [color, width] of [['#1a1006cc', 6], ['#f6e3a6', 3]]) {
                ctx.strokeStyle = color;
                ctx.lineWidth = width;
                ctx.beginPath();
                ctx.arc(ball.x, ball.y, ring, 0, 6.283);
                ctx.moveTo(ball.x - 8, tip + 8);
                ctx.lineTo(ball.x, tip);
                ctx.lineTo(ball.x + 8, tip + 8);
                ctx.stroke();
            }
            ctx.restore();
        }
        paintBall(ctx, ball, motionView);
        return cueVisible;
    }
    return { paint, reset };
}

export function mountArcadeTurdanoid(container, onMatch) {
    const document = container.ownerDocument, panel = document.createElement('details');
    panel.className = 'arcade-card-table arcade-brick-race';
    panel.hidden = true;
    panel.innerHTML = markup;
    container.append(panel);
    const $ = selector => panel.querySelector(selector);
    const table = $('[data-brick-match]'), board = $('[data-brick-board]'), status = $('[data-brick-status]'),
        error = $('[data-brick-error]'), main = $('[data-brick-main]'), leave = $('[data-brick-leave]'),
        launch = $('[data-brick-serve]'), confirm = $('[data-brick-confirm]'), motion = matchMedia('(prefers-reduced-motion: reduce)');
    if (matchMedia('(pointer: coarse)').matches) {
        $('.brick-race-help').textContent = 'Drag to move. Tap the stuck ball or press Launch.';
    }
    const { paint, reset: resetPaint } = createPainter(board.querySelector('canvas'));
    const scoreCards = ['a', 'b'].map(position => {
        const card = $(`[data-brick-score="${position}"]`);
        return {
            position, card, name: card.querySelector('b'), broken: card.querySelector('[data-brick-broken]'),
            points: card.querySelector('[data-brick-points]'), balls: card.querySelector('[data-brick-balls]')
        };
    });
    let flexible = false, reopenMode;
    let scope, model, canOpen, computerAvailable = false, connection, connectionError, visual, wall, receivedAt, raf = 0, pending, pointer,
        desiredAim = null, lastAim = -Infinity, lastSent = -Infinity, lastSync = -Infinity, retryAt = 0, redraw = true;
    let lastLaunchCue = false, lastCourtCue = false;
    // A lost ball is otherwise only a smaller number in the rail.
    let livesMatch = null, ownLives = 0, ownLostUntil = 0;
    const seatLives = { a: 0, b: 0 }, seatLostUntil = { a: 0, b: 0 };
    const lossCueMs = 2000;
    const inputBufferLimit = 8;
    let launchPointer = null, desiredAxis = null, keyboardActive = false, pointerStart = null, canRetryAim = false, retryAim = null;
    let buffer = [], flights = [], keys = new Set();
    let serveClockOffset = 0;
    const serverNow = time => model.match.at + Math.max(0, time - receivedAt);
    function clearPending() { clearTimeout(pending); pending = null; }
    function clearInputs(keepKeyboard = false) {
        buffer = [];
        flights = [];
        if (!keepKeyboard) { keys.clear(); keyboardActive = false; }
        pointer = null;
        pointerStart = null;
        launchPointer = null;
        desiredAim = desiredAxis = null;
        canRetryAim = false;
        retryAim = null;
    }
    function rebuild() {
        visual = model?.match ? structuredClone(model.match.runner) : null;
        if (!visual) return;
        const pendingInputs = [...flights.flatMap(flight => flight.inputs), ...buffer.filter(([, action]) => action !== 'serve')];
        visual.queue.push(...pendingInputs.filter(input => input[0] > visual.tick));
        visual.queue.sort((a, b) => a[0] - b[0]);
        redraw = true;
    }
    const client = createGameNightMatchClient({
        panel,
        resultStatus: status,
        onMatch,
        prefix: '/beta/arcade-turdanoid',
        onStatus(next, reason) {
            connection = next;
            connectionError = reason;
            if (reason && reason !== 'rate-limited') model = visual = null;
            clearPending();
            clearInputs();
            if (confirm.open) confirm.close();
            render();
        },
        onState({ state, canOpen: host, computer, flexible: supportsFlexible, reopenMode: savedMode }) {
            if (state && (state.game !== 'turdanoid' || state.version !== 1)) return;
            const reconnecting = connection !== 'ready';
            // Losses while away are not news; only mark ones the player saw happen.
            if (reconnecting) livesMatch = null;
            const changed = state?.id !== model?.id || state?.seat !== model?.seat;
            if (reconnecting || changed) resetPaint();
            const reveal = state?.match && (!model?.match || changed);
            if (reveal) wall = brickRaceWall(state.match.seed);
            if (changed || state?.match?.result) {
                clearInputs();
                if (confirm.open) confirm.close();
            } else if (state?.match) flights = flights.filter(flight => flight.sequence > state.match.runner.sequence);
            if (!reconnecting && !changed && state?.seat && state.match?.runner?.run.score > model?.match?.runner?.run.score) {
                gameNightCue('ta.brick');
            }
            // A delayed snapshot is authoritative for physics, but its timestamp
            // is only a lower bound for the time of a new tap. Preserve the best
            // recent clock sample for this connection within one input window.
            receivedAt = performance.now();
            if (state?.match) {
                const offset = state.match.at - receivedAt;
                const continuing = !changed && !reconnecting && model?.match &&
                    model.match.startsAt === state.match.startsAt && model.match.id === state.match.id;
                serveClockOffset = continuing
                    ? Math.max(offset, Math.min(serveClockOffset, offset + ACTION_INPUT_BUFFER_MS))
                    : offset;
            }
            model = state;
            canOpen = host;
            computerAvailable = computer === true;
            flexible = supportsFlexible === true;
            reopenMode = savedMode;
            connection = 'ready';
            connectionError = undefined;
            clearPending();
            rebuild();
            if ((reveal || reconnecting) && state?.seat && visual?.run.axis) {
                keyboardActive = true;
                desiredAxis = 0;
            }
            render();
            if (reveal) container.scrollTop = 0;
        },
        onError(reason) {
            clearPending();
            const retryKeyboard = keyboardActive && reason !== 'finished';
            const retryable = ['late-input', 'sequence'].includes(reason);
            const aimToRetry = retryable && !retryKeyboard
                ? retryAim ?? (canRetryAim
                    ? desiredAim ?? [...flights.flatMap(flight => flight.inputs), ...buffer].findLast(([, control]) => control === 'aim')?.[2]
                    : null)
                : null;
            const activePointer = pointer, activeStart = pointerStart;
            clearInputs(retryKeyboard);
            if (aimToRetry != null) {
                // Keep the latest absolute position, but stamp it again after resync.
                retryAim = aimToRetry;
                pointer = activePointer;
                pointerStart = activeStart;
                client.send({ action: 'sync' });
            }
            rebuild();
            retryAt = performance.now() + 175;
            if (retryKeyboard) {
                // A rejected batch can discard a release after the previous move was accepted.
                desiredAxis = axis();
                client.send({ action: 'sync' });
            }
            if (reason !== 'finished') put(error, reason === 'late-input' ? 'A move arrived late. Resynced to the board.'
                : reason === 'input-paced' ? 'Too many moves at once.' : 'The race could not confirm that action.');
            render();
        }
    });

    function send(action, details) {
        if (action === 'retry') { client.start(scope); return; }
        if (connection !== 'ready' || pending || !client.send({ action, id: model?.id, ...details })) return;
        put(error, '');
        pending = setTimeout(() => client.start(scope), 4000);
        render();
    }

    function queue(action, value, time = performance.now()) {
        const match = model?.match;
        if (connection !== 'ready' || !model?.seat || !match || match.result || pending || confirm.open || buffer.length >= inputBufferLimit ||
            visual?.run.status !== 'play' || serverNow(time) < match.startsAt) return false;
        const lastInputTick = Math.max(visual.queue.at(-1)?.[0] ?? 0, buffer.at(-1)?.[0] ?? 0);
        const tick = Math.max(visual.tick + 1, brickRaceTick(match.startsAt, serverNow(time)) + 1, lastInputTick);
        if (tick > BRICK_LIMIT_TICKS) return false;
        const input = action === 'serve' ? [tick, action] : [tick, action, value];
        buffer.push(input);
        if (action !== 'serve') visual.queue.push(input);
        put(error, '');
        return true;
    }

    function requestServe() {
        const containsServe = inputs => inputs.some(([, control]) => control === 'serve');
        if (!visual?.run.ball.stuck || containsServe(visual.queue) || containsServe(buffer) ||
            flights.some(flight => containsServe(flight.inputs))) return;
        queue('serve');
    }

    function flushInputs(time, releasingKeyboard = false) {
        if (!buffer.length || flights.length >= 4 || pending || time < retryAt ||
            (!releasingKeyboard && time - lastSent < 85)) return;
        const sequence = (flights.at(-1)?.sequence ?? model.match.runner.sequence) + 1;
        const inputs = buffer.splice(0, 4);
        const serving = inputs.some(([, action]) => action === 'serve');
        if (serving) {
            // Launch once, using the send time instead of the tap time. A delayed
            // frame may have used up much of the server's input window already.
            const sendTick = brickRaceTick(model.match.startsAt, performance.now() + serveClockOffset);
            const firstTick = Math.min(BRICK_LIMIT_TICKS, sendTick + serveLeadTicks);
            for (const input of [...inputs, ...buffer]) input[0] = Math.max(input[0], firstTick);
        }
        if (client.send({ action: 'input', id: model.match.id, sequence, inputs })) {
            flights.push({ sequence, inputs, sent: time });
            lastSent = time;
        }
        if (serving) rebuild();
    }

    function drawFrame(time) {
        raf = 0;
        const match = model?.match, seat = model?.seat;
        if (!match || !visual || !panel.open || panel.hidden) return;
        if (connection === 'ready' && !match.result) {
            if (flights.length && time - flights[0].sent > 4000) { client.start(scope); return; }
            if (desiredAxis !== null && time >= retryAt && queue('axis', desiredAxis, time)) desiredAxis = null;
            const nextAim = desiredAim ?? retryAim;
            if (nextAim !== null && time >= retryAt && time - lastAim >= 90 && queue('aim', nextAim, time)) {
                lastAim = time;
                desiredAim = retryAim = null;
            }
            flushInputs(time);
            if (time - lastSync >= 950 && time - lastSent >= 350 && client.send({ action: 'sync' })) lastSync = time;
        }
        const at = serverNow(time), countdown = Math.ceil((match.startsAt - at) / 1000), oldTick = visual.tick;
        if (connection === 'ready' && !match.result && countdown <= 0 && seat) advanceBrickRacer(visual, brickRaceTick(match.startsAt, at), wall, match.seed);
        const run = visual.run;
        const overlay = $('[data-brick-overlay]');
        const label = match.result ? '' : countdown > 0 ? String(countdown) : run.status === 'out' ? 'Out of balls' : '';
        overlay.hidden = !label;
        put(overlay, label);
        const livesKey = match.id + ':' + seat, sameMatch = livesMatch === livesKey;
        if (!sameMatch) ownLostUntil = seatLostUntil.a = seatLostUntil.b = 0;
        if (seat && sameMatch && run.lives < ownLives) ownLostUntil = time + lossCueMs;
        // The board cue clears as soon as the player relaunches, so it never covers a moving ball.
        $('[data-brick-cue]').hidden = !(seat && !match.result && run.status === 'play' && run.ball.stuck && time < ownLostUntil);
        table.dataset.phase = match.result ? 'finished' : countdown > 0 ? 'countdown' : 'play';
        table.dataset.sequence = seat ? match.runner.sequence : '';
        table.dataset.paddle = Math.round(run.paddleX);
        table.dataset.stuck = String(run.ball.stuck);
        launch.disabled = connection !== 'ready' || countdown > 0 || !run.ball.stuck || run.status !== 'play' || !!pending;
        const showLaunchWait = !!seat && !match.result && countdown > 0;
        const launchWait = $('[data-brick-launch-wait]');
        launchWait.hidden = !showLaunchWait;
        put(launchWait, showLaunchWait ? 'Launch is not active yet. The countdown is still running.' : '');
        if (showLaunchWait) launch.setAttribute('aria-describedby', 'brick-race-launch-wait');
        else launch.removeAttribute('aria-describedby');
        const seconds = Math.max(0, Math.ceil((match.endsAt - Math.max(at, match.startsAt)) / 1000));
        put($('[data-brick-clock]'), match.result ? 'Final' : Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'));
        $('[data-brick-clock]').toggleAttribute('data-brick-low', !match.result && seconds <= 10);
        const active = Object.keys(capsules).find(power => run.powers[power]);
        put($('[data-brick-power]'), seat && active ? capsules[active].name : '');
        for (const [index, { position, card, name, broken, points, balls }] of scoreCards.entries()) {
            const data = match.players[position];
            card.toggleAttribute('data-brick-you', position === seat);
            card.style.order = position === seat ? '-1' : String(index + 1);
            const computer = (model.mode === 'computer' && position === 'b') || match.computerSeats?.includes(position);
            const cover = model.mode === 'flex' && model.disconnectedSeats?.includes(position);
            const label = position === seat ? 'You' : computer ? 'Computer' : cover ? 'Computer cover' : seat ? 'Rival' : 'Player ' + (index + 1);
            put(name, label);
            put(broken, `${data.broken}/${match.wall.total}`);
            balls.toggleAttribute('data-last-ball', !match.result && data.lives === 1);
            const progress = Math.min(100, Math.round(100 * data.broken / match.wall.total)) + '%';
            if (card.style.getPropertyValue('--wall-cleared') !== progress) card.style.setProperty('--wall-cleared', progress);
            put(points, `${data.score} pts`);
            put(balls, `${data.lives} ball${data.lives === 1 ? '' : 's'}`);
            // Flag the card whose ball count just dropped, using the same numbers the card shows.
            if (sameMatch && data.lives < seatLives[position]) seatLostUntil[position] = time + lossCueMs;
            seatLives[position] = data.lives;
            card.toggleAttribute('data-brick-lost', !match.result && time < seatLostUntil[position]);
        }
        livesMatch = livesKey;
        ownLives = run.lives;
        const showLaunchCue = !!seat && !match.result && !launch.disabled;
        if (redraw || visual.tick !== oldTick || showLaunchCue !== lastLaunchCue || lastCourtCue) {
            const live = connection === 'ready' && !match.result && countdown <= 0;
            lastCourtCue = paint(run, wall, motion.matches, time, showLaunchCue, live);
            lastLaunchCue = showLaunchCue;
            redraw = false;
        }
        if (!match.result) raf = requestAnimationFrame(drawFrame);
    }

    const computerButton = $('[data-brick-computer]');
    const flex = $('[data-brick-flex]');
    const startRematch = $('[data-start-rematch]');

    function render() {
        const match = model?.match, seat = model?.seat, result = match?.result, computerMatch = model?.mode === 'computer';
        const flexMode = model?.mode === 'flex';
        const replay = canReplayWithComputers(model);
        let message = 'Connecting to the race…', action = '', label = '';
        if (connection === 'unavailable') {
            message = matchConnectionErrors[connectionError] || 'The race couldn’t reconnect. Try again from this room.';
            if (!connectionError || connectionError === 'rate-limited') { action = 'retry'; label = 'Reconnect race'; }
        } else if (connection !== 'ready') {
            if (match) message = match.result ? 'Reconnecting to the race…' : 'Reconnecting · race clock keeps running';
        } else if (!model && client.matchUnavailable()) {
            message = matchUnavailableText;
        } else if (!model && client.matchOpen()) {
            message = matchHiddenText;
        } else if (!model) {
            message = 'Same wall and three balls. Clear it first or break the most bricks in 75 seconds.';
            if (canOpen) { action = 'open'; label = reopenMode === 'flex' ? 'Reopen with computers' : 'Open Turdanoid race'; }
        } else if (model?.waiting) {
            message = seat ? 'Waiting for a second player.' : 'An opponent is ready.';
            if (flexMode && seat) {
                const solo = model.occupied.length === 1;
                message = solo ? 'Start with a computer or wait for a friend to join.' : 'Both players are seated.';
                if (model.canStart) { action = 'start'; label = solo ? 'Start with computer' : 'Start race'; }
            }
            if (!seat && model.hasOpenSeat) { action = 'join'; label = 'Join Turdanoid race'; }
        } else if (result) {
            message = result.winner === null ? 'Draw' : computerMatch && result.winner === 'b' ? 'Computer wins' : seat ? (result.winner === seat ? 'You win' : 'Rival wins')
                : (result.winner === 'a' ? 'Player 1 wins' : 'Player 2 wins');
            message += ' · ' + { clear: 'wall cleared', time: 'time limit', out: 'out of balls', resign: 'forfeit' }[result.reason];
            if (seat && seat !== model.rematch) {
                const offer = model.rematch && !model.disconnectedSeats?.includes(model.rematch);
                action = 'rematch';
                label = computerMatch ? 'Race again' : replay ? 'Play again'
                    : offer ? 'Accept Turdanoid rematch' : 'Request Turdanoid rematch';
            }
            if (seat && seat === model.rematch) message += ' · Rematch requested';
        } else if (match) message = match.wall.name + ' · Most bricks wins';
        if (connection === 'ready' && seat && match && !result && model.disconnectedSeats?.length) {
            message += flexMode ? ' · A computer is covering your rival’s seat.' : ' · Waiting for your rival, link still works.';
        }
        put(status, message);
        $('[data-next-game]').hidden = !model?.upNext;
        startRematch.hidden = !(!computerMatch && connection === 'ready' && seat && match?.result && model.canStartRematch)
            || (replay && action === 'rematch');
        startRematch.disabled = !!pending;
        computerButton.hidden = action !== 'open' || !computerAvailable || !!reopenMode;
        flex.hidden = action !== 'open' || !flexible || !!reopenMode;
        flex.disabled = !!pending;
        computerButton.disabled = !!pending;
        main.hidden = !action;
        main.dataset.command = action;
        put(main, label);
        main.disabled = !!pending;
        leave.hidden = !seat || !!result;
        leave.disabled = connection !== 'ready' || !!pending;
        table.hidden = !match;
        launch.hidden = !seat || !match || !!result;
        if (connection !== 'ready') launch.disabled = true;
        if (!raf && match && panel.open) raf = requestAnimationFrame(drawFrame);
    }

    flex.addEventListener('click', () => send('open', { mode: 'flex' }));
    computerButton.addEventListener('click', () => send('open', { mode: 'computer' }));
    startRematch.addEventListener('click', () => send('start-rematch'));
    main.addEventListener('click', () => {
        const action = main.dataset.command;
        send(action, action === 'open' && reopenMode === 'flex' ? { mode: 'flex' } : undefined);
    });
    const hitsLaunch = event => launch.contains(document.elementFromPoint(event.clientX, event.clientY));
    launch.addEventListener('pointerdown', event => {
        if (event.pointerType === 'touch' && event.isPrimary && event.button === 0 && !launch.disabled) launchPointer = event.pointerId;
    });
    launch.addEventListener('pointerup', event => {
        if (event.pointerId !== launchPointer) return;
        launchPointer = null;
        // Captured touch can end outside the button, and a touch release may have no click.
        if (!launch.disabled && hitsLaunch(event)) requestServe();
    });
    for (const name of ['pointercancel', 'lostpointercapture']) launch.addEventListener(name, event => {
        if (event.pointerId === launchPointer) launchPointer = null;
    });
    launch.addEventListener('click', event => {
        if (event.detail === 0 || hitsLaunch(event)) requestServe();
    });
    leave.addEventListener('click', () => {
        put($('[data-brick-confirm-text]'), model?.waiting ? 'This closes your seat.'
            : model.mode === 'flex' && model.occupied.length > 1 ? 'A computer takes your paddle and the race continues.'
                : 'This ends your race.');
        confirm.showModal();
    });
    $('[data-brick-confirm-no]').addEventListener('click', () => confirm.close());
    $('[data-brick-confirm-yes]').addEventListener('click', () => { confirm.close(); send(model?.waiting || model?.mode === 'flex' ? 'leave' : 'resign'); });
    function axis() { return Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft')); }
    function updateAxis() {
        const value = axis();
        if (queue('axis', value)) { keyboardActive = true; desiredAxis = null; return true; }
        if (!keyboardActive && buffer.length < inputBufferLimit) return false;
        // Keep the latest keyboard intent when a release arrives between sends.
        keyboardActive = true;
        desiredAxis = value;
        return true;
    }
    board.addEventListener('keydown', event => {
        if (event.ctrlKey || event.altKey || event.metaKey || !['ArrowLeft', 'ArrowRight', ' '].includes(event.key)) return;
        event.preventDefault();
        if (event.repeat) return;
        if (event.key === ' ') { requestServe(); return; }
        desiredAim = retryAim = null;
        canRetryAim = false;
        keys.add(event.key);
        if (!updateAxis()) keys.delete(event.key);
    });
    board.addEventListener('keyup', event => {
        if (!keys.delete(event.key)) return;
        event.preventDefault();
        updateAxis();
    });
    function releaseKeyboard() {
        if (!keys.size) return;
        keys.clear();
        updateAxis();
    }
    function releaseWhenInactive() {
        if (!panel.isConnected || !panel.open || panel.hidden || connection !== 'ready') return;
        releaseKeyboard();
        // A background tab may stop rendering before the queued key release is sent.
        if (buffer.some(([, action, value]) => action === 'axis' && value === 0)) flushInputs(performance.now(), true);
    }
    board.addEventListener('blur', releaseKeyboard);
    document.defaultView.addEventListener('blur', releaseWhenInactive);
    document.addEventListener('visibilitychange', () => { if (document.hidden) releaseWhenInactive(); });
    function aim(event) {
        if (pointer !== event.pointerId) return;
        const rect = board.getBoundingClientRect();
        if (rect.width > 0) {
            desiredAim = Math.round(Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) * 1000);
            canRetryAim = true;
        }
    }
    // A finger on the painted ball counts. The radius stays inside a nearby aim tap.
    function hitsStuckBall(event) {
        const ball = visual?.run?.ball;
        const rect = board.getBoundingClientRect();
        if (!ball?.stuck || visual.run.status !== 'play' || !(rect.width > 0) || !(rect.height > 0)) return false;
        const x = (event.clientX - rect.left) / rect.width * BRICK_WIDTH;
        const y = (event.clientY - rect.top) / rect.height * BRICK_HEIGHT;
        const radius = Math.max(ball.r * 2.2, 16 * BRICK_WIDTH / rect.width);
        return Math.hypot(x - ball.x, y - ball.y) <= radius;
    }
    board.addEventListener('pointerdown', event => {
        if (connection !== 'ready' || !model?.seat || pointer !== null && pointer !== undefined || event.isPrimary === false || event.button !== 0) return;
        if (event.pointerType !== 'touch') board.focus({ preventScroll: true });
        event.preventDefault();
        keys.clear();
        keyboardActive = false;
        desiredAxis = null;
        pointer = event.pointerId;
        pointerStart = { id: event.pointerId, x: event.clientX, y: event.clientY, ball: hitsStuckBall(event) };
        board.setPointerCapture?.(pointer);
        aim(event);
    });
    board.addEventListener('pointermove', aim);
    board.addEventListener('pointerup', event => {
        const start = pointerStart?.id === event.pointerId ? pointerStart : null;
        aim(event);
        if (pointer === event.pointerId) pointer = null;
        if (!start) return;
        pointerStart = null;
        // A drag keeps aiming. A tap on the stuck ball is the only board serve.
        if (!start.ball || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) return;
        requestServe();
    });
    for (const name of ['pointercancel', 'lostpointercapture']) board.addEventListener(name, event => {
        if (pointer !== event.pointerId) return;
        pointer = null;
        desiredAim = retryAim = null;
        canRetryAim = false;
        if (name === 'pointercancel') pointerStart = null;
    });

    function reset() {
        client.stop();
        clearPending();
        clearInputs();
        cancelAnimationFrame(raf);
        raf = 0;
        model = visual = wall = livesMatch = null;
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
