import { gameNightCue } from './game-night-audio.mjs';
import { canReplayWithComputers, createGameNightMatchClient, matchConnectionErrors, matchHiddenText, matchUnavailableText } from './game-night-match-client.mjs';
import { createTurdtrisArt } from '/play/games/turdtris-art.js?v=d105d103db28bbcd';
import { classifyGesture } from '/play/games/turdtris-presentation.js';
import { formatRunTime } from '/play/games/turdtris-modes.js';
import { SPRINT_TICK_MS, advanceSprint, applySprintInput, sprintCells, sprintGhost, sprintNext } from '/play/games/turdtris-sprint.js';

const inputs = [
    ['left', '←', 'Move left'], ['right', '→', 'Move right'], ['ccw', '↶', 'Rotate left'],
    ['cw', '↷', 'Rotate right'], ['soft', '↓', 'Soft drop'], ['drop', '⇊', 'Hard drop'], ['hold', 'H', 'Hold piece']
];
const keys = { ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'soft', ArrowUp: 'cw', z: 'ccw', x: 'cw', ' ': 'drop', c: 'hold' };
const repeatable = action => ['left', 'right', 'soft'].includes(action);
const ghostOptions = { reducedMotion: true, ghost: true };
const lagoonBackdrop = 9;
const markup = `
<summary>Turdtris Sprint</summary>
<p class="small arcade-card-status" data-tris-status role="status"></p>
<p class="small arcade-next-game" data-next-game hidden>Table full. You’re in line for the next open seat.</p>
<p class="small arcade-card-error" data-tris-error role="status"></p>
<div class="arcade-card-actions tris-actions" data-action-finish-options>
    <button class="btn btn--small" type="button" data-tris-main hidden></button>
    <button class="btn btn--small" type="button" data-tris-flex hidden>Set up with computers</button>
    <button type="button" class="btn btn--small btn--ghost" data-start-rematch hidden>Start rematch now</button>
    <button class="btn btn--small btn--ghost" type="button" data-tris-leave hidden>Leave race</button>
</div>
<div data-card-table data-tris-match hidden>
    <div class="tris-hud"><span data-tris-score></span><time role="timer" data-tris-clock></time></div>
    <div class="tris-arena">
        <div class="tris-primary" data-tris-playfield>
            <canvas width="240" height="480" role="img" aria-label="Turdtris playfield" tabindex="0" aria-describedby="tris-keyboard"></canvas>
            <b class="tris-countdown" aria-hidden="true" data-tris-countdown hidden></b>
            <output class="arcade-action-feedback" data-tris-feedback role="status"></output>
        </div>
        <aside class="tris-rival">
            <span data-tris-rival></span>
            <canvas width="120" height="240" role="img" aria-label="Second playfield"></canvas>
        </aside>
        <div class="tris-preview" data-tris-preview hidden>
            <span class="sr-only"></span>
            <canvas width="224" height="76" aria-hidden="true"></canvas>
        </div>
        <div class="tris-controls" data-tris-controls hidden role="group" aria-label="Turdtris controls">
            ${inputs.map(([action, symbol, label]) => `<button type="button" class="btn btn--ghost" data-tris-input="${action}" aria-label="${label}" title="${label}"><span aria-hidden="true">${symbol}</span>${(action === 'soft' || action === 'drop') ? `<small aria-hidden="true">${label}</small>` : ''}</button>`).join('')}
        </div>
    </div>
    <p id="tris-keyboard" class="small tris-keyboard">Arrows move and rotate · Z rotates left · Space drops · C holds</p>
</div>
<dialog class="sheet" aria-labelledby="tris-confirm-title" data-tris-confirm>
    <h3 id="tris-confirm-title">Leave this race?</h3>
    <p class="small" data-tris-confirm-text></p>
    <div class="arcade-card-actions">
        <button class="btn btn--small" type="button" data-tris-confirm-yes>Leave race</button>
        <button class="btn btn--small btn--ghost" type="button" data-tris-confirm-no>Keep playing</button>
    </div>
</dialog>`;

function paint(ctx, art, grid, piece, ghost = [], time) {
    const size = ctx.canvas.width / 10;
    const options = { reducedMotion: time === undefined, time, active: false };
    art.drawBackground(ctx, { width: ctx.canvas.width, height: ctx.canvas.height, level: lagoonBackdrop, ...options });
    const tile = (row, col, type, preview = false) => {
        if (row < 2) return;
        const x = col * size, y = (row - 2) * size;
        if (preview) {
            ctx.fillStyle = '#bceeff26';
            ctx.fillRect(x + 2, y + 2, size - 4, size - 4);
        }
        art.drawTile(ctx, x, y, size, type, preview ? .9 : 1, preview ? ghostOptions : options);
    };
    for (const [row, line] of grid.entries()) {
        for (let col = 0; col < line.length; col++) if (line[col] && line[col] !== '.') tile(row, col, line[col]);
    }
    const cells = sprintCells(piece);
    if (ghost[0]?.[0] > cells[0]?.[0]) {
        for (const [row, col] of ghost) {
            tile(row, col, piece.name, true);
            if (row < 2 || ghost.some(([lowerRow, otherCol]) => lowerRow === row + 1 && otherCol === col)) continue;

            // Match the solo landing marker on the exposed bottom of the projected piece.
            const x = col * size, y = (row - 2) * size;
            ctx.fillStyle = '#071b22';
            ctx.fillRect(x + size * .16, y + size * .72, size * .68, size * .24);
            ctx.fillStyle = '#a5fff1';
            ctx.fillRect(x + size * .22, y + size * .78, size * .56, size * .12);
            ctx.fillRect(x + size * .22, y + size * .62, size * .12, size * .17);
            ctx.fillRect(x + size * .66, y + size * .62, size * .12, size * .17);
        }
    }
    options.active = true;
    for (const [row, col] of cells) tile(row, col, piece.name);
}

// Hold and the lead slot stay full sized. The two distant pieces have their own
// wells but take less space, so the next shape is useful on a narrow phone.
const previewSlots = [
    { x: 2, width: 26, block: 5.5 },
    { x: 32, width: 33, block: 7 },
    { x: 68, width: 20, block: 4.5 },
    { x: 90, width: 20, block: 4.5 }
];
const previewTile = { reducedMotion: true };

function paintPreview(canvas, art, hold, next, canHold) {
    const ctx = canvas.getContext('2d');
    ctx.setTransform(canvas.width / 112, 0, 0, canvas.height / 38, 0, 0);
    ctx.fillStyle = '#12242a';
    ctx.fillRect(0, 0, 112, 38);
    ctx.fillStyle = '#577b80';
    ctx.fillRect(29.5, 3, .75, 32);

    ctx.font = 'bold 11px system-ui';
    ctx.fillStyle = canHold ? '#a7f4db' : '#e5d5ab';
    ctx.fillText(canHold ? 'Hold' : 'Used', 2, 11);
    ctx.fillStyle = '#ffe4a8';
    ctx.fillText('Next', 40, 11);
    ctx.beginPath();
    ctx.moveTo(70, 5); ctx.lineTo(75, 5); ctx.lineTo(72.5, 9);
    ctx.closePath(); ctx.fill();

    const names = [hold, ...next];
    for (const [index, { x, width, block }] of previewSlots.entries()) {
        const lead = index === 1, spent = index === 0 && !canHold;
        ctx.fillStyle = lead ? '#254c52' : '#09191f';
        ctx.fillRect(x, 14, width, 22);
        ctx.setLineDash(spent ? [2, 1.5] : []);
        ctx.strokeStyle = lead ? '#ffe4a8' : spent ? '#d9bf87' : '#70979b';
        ctx.lineWidth = lead ? 1.35 : 1;
        ctx.strokeRect(x, 14, width, 22);
        ctx.setLineDash([]);

        const name = names[index], centerX = x + width / 2;
        if (!name) {
            ctx.font = 'bold 7.5px system-ui';
            ctx.textAlign = 'center';
            ctx.fillStyle = '#c9ded9';
            ctx.fillText('Empty', centerX, 28);
            ctx.textAlign = 'start';
            continue;
        }
        if (art.drawCompactPreview?.(ctx, name, centerX, 25, width + 2, 22, spent ? .72 : 1)) continue;
        const cells = sprintCells({ name, rotation: 0, row: 0, col: 0 });
        const rows = cells.map(([row]) => row), columns = cells.map(([, column]) => column);
        const centerRow = (Math.min(...rows) + Math.max(...rows) + 1) / 2;
        const centerColumn = (Math.min(...columns) + Math.max(...columns) + 1) / 2;
        for (const [row, column] of cells) {
            art.drawTile(ctx, centerX + (column - centerColumn) * block, 25 + (row - centerRow) * block,
                block, name, spent ? .72 : 1, previewTile);
        }
    }
}

export function mountArcadeTurdtris(container, onMatch) {
    const document = container.ownerDocument, panel = document.createElement('details');
    panel.className = 'arcade-card-table arcade-tris';
    panel.hidden = true;
    panel.innerHTML = markup;
    container.append(panel);
    const $ = selector => panel.querySelector(selector);
    const status = $('[data-tris-status]'), error = $('[data-tris-error]'), main = $('[data-tris-main]'),
        table = $('[data-tris-match]'), controls = $('[data-tris-controls]'), boardCanvas = $('.tris-primary canvas'),
        opponentCanvas = $('.tris-rival > canvas'), confirm = $('[data-tris-confirm]'), leave = $('[data-tris-leave]');
    const preview = $('[data-tris-preview]'), previewText = preview.querySelector('span'), previewCanvas = preview.querySelector('canvas');
    const feedback = $('[data-tris-feedback]');
    const score = $('[data-tris-score]'), rivalScore = $('[data-tris-rival]'), hud = $('.tris-hud');
    const holdControl = $('[data-tris-input="hold"]');
    const flex = $('[data-tris-flex]');
    let flexible, reopenMode;
    let scope, model, canOpen, connection, connectionError, receivedAt, raf = 0, lastDraw = 0, lastSent = -Infinity,
        lastSync = -Infinity, pending = null, art, drawKey = '', rivalDirty = true, retryAt = 0;
    let buffer = [], inflight = null, gesture = null, repeatTimer = 0, repeatInterval = 0;
    const reducedMotion = document.defaultView.matchMedia('(prefers-reduced-motion: reduce)');
    let lastPaint = -Infinity, previewKey, feedbackTimer;

    function ensureArt() {
        art ||= createTurdtrisArt(() => {
            // These are offscreen sources copied into the board on each redraw.
            // Keep the small tile and background caches off the GPU upload path.
            const source = document.createElement('canvas');
            source.getContext('2d', { willReadFrequently: true });
            return source;
        }, () => { previewKey = undefined; });
        return art;
    }

    const serverTime = time => model.match.at + Math.max(0, time - receivedAt);
    const tickAt = time => Math.floor((serverTime(time) - model.match.startsAt) / SPRINT_TICK_MS);
    const clearRepeat = () => { clearTimeout(repeatTimer); clearInterval(repeatInterval); };
    const clearInputs = () => { buffer = []; inflight = null; clearRepeat(); gesture = null; };
    const clearPending = () => { clearTimeout(pending); pending = null; };
    function clearFeedback() {
        clearTimeout(feedbackTimer);
        feedback.textContent = '';
        delete feedback.dataset.impact;
        feedback.style.removeProperty('--clear-rows');
        delete hud.dataset.clear;
    }
    const client = createGameNightMatchClient({
        panel,
        resultStatus: status,
        onMatch,
        prefix: '/beta/arcade-turdtris',
        onStatus(next, reason) {
            connection = next;
            connectionError = reason;
            if (reason && reason !== 'rate-limited') model = null;
            clearInputs();
            clearPending();
            clearFeedback();
            if (confirm.open) confirm.close();
            render();
        },
        onState({ state, canOpen: host, flexible: supportsFlexible, reopenMode: savedMode }) {
            if (state && (state.game !== 'turdtris' || state.version !== 1)) return;
            const switched = state?.id !== model?.id || state?.seat !== model?.seat;
            const reveal = state?.match && (!model?.match || switched);
            if (switched || state?.match?.result) {
                clearInputs();
                if (confirm.open) confirm.close();
            } else if (inflight && state?.match?.self?.sequence >= inflight.sequence) {
                inflight = null;
                error.textContent = '';
            }
            if (switched) clearFeedback();
            if (connection === 'ready' && !switched && state?.seat && state.match && state.match.id === model?.match?.id) {
                const lines = state.match.self?.board.lines - model.match.self?.board.lines;
                if (lines > 0) {
                    clearFeedback();
                    const gained = state.match.self.board.score - model.match.self.board.score;
                    feedback.dataset.impact = lines >= 4 ? 'four' : 'clear';
                    feedback.style.setProperty('--clear-rows', String(Math.min(lines, 4)));
                    hud.dataset.clear = feedback.dataset.impact;
                    feedback.textContent = `${lines} line${lines === 1 ? '' : 's'} cleared · +${gained.toLocaleString()} pts`;
                    feedbackTimer = setTimeout(clearFeedback, 1400);
                    gameNightCue('tris.clear');
                }
            }
            model = state;
            canOpen = host;
            flexible = supportsFlexible === true;
            reopenMode = savedMode;
            receivedAt = performance.now();
            connection = 'ready';
            connectionError = undefined;
            clearPending();
            rivalDirty = true;
            drawKey = '';
            render();
            if (reveal) container.scrollTop = 0;
            // Warm the shared art while a seat is open. Avoid building every
            // sprite and backdrop on the first frame of the shared countdown.
            if (!art && state?.waiting && panel.open) requestAnimationFrame(() => {
                if (panel.open && model?.waiting && !document.hidden) ensureArt();
            });
        },
        onError(reason) {
            clearPending();
            if (inflight && reason === 'input-paced') {
                buffer.unshift(...inflight.events);
                retryAt = performance.now() + 160;
            } else if (reason !== 'finished') {
                error.textContent = reason === 'storage-unavailable' ? 'Move confirmation interrupted. Continue from the current board.'
                    : 'The race could not accept that action.';
            }
            inflight = null;
            render();
        }
    });

    function send(action, fields = {}) {
        if (action === 'retry') { client.start(scope); return; }
        if (connection !== 'ready' || pending || !client.send({ action, id: model?.id, ...fields })) return;
        error.textContent = '';
        pending = setTimeout(() => {
            pending = null;
            client.send({ action: 'sync' });
            render();
        }, 3000);
        render();
    }

    function queue(action) {
        if (connection !== 'ready' || !model?.match?.self || model.match.result || confirm.open || buffer.length >= 12) return;
        const tick = tickAt(performance.now());
        if (tick < 0 || serverTime(performance.now()) >= model.match.endsAt || model.match.self.board.status !== 'playing') return;
        buffer.push({ action, tick });
    }

    function predict(match, tick) {
        const board = structuredClone(match.self.board);
        for (const { action, tick: at } of [...(inflight?.events || []), ...buffer]) {
            advanceSprint(board, match.seed, Math.min(tick, Math.max(board.tick, at)));
            applySprintInput(board, match.seed, action);
        }
        advanceSprint(board, match.seed, tick);
        return board;
    }

    function drawFrame(time) {
        raf = 0;
        const match = model?.match;
        if (!match || !panel.open || panel.hidden) return;
        if (connection === 'ready' && !match.result) {
            if (inflight && time - inflight.sent > 4000) {
                client.start(scope);
                return;
            }
            if (!inflight && !pending && buffer.length && time >= retryAt && time - lastSent >= 100) {
                const sequence = match.self.sequence + 1, events = buffer.splice(0, 6);
                if (client.send({ action: 'input', id: match.id, sequence, inputs: events.map(event => event.action) })) {
                    inflight = { sequence, events, sent: time };
                    lastSent = time;
                }
            }
            if (!inflight && time - lastSync >= 1500 && time - lastSent > 500) {
                if (client.send({ action: 'sync' })) lastSync = time;
            }
        }
        if (time - lastDraw >= 32 || !drawKey) {
            const at = serverTime(time), seconds = Math.ceil(Math.max(0, match.startsAt - at) / 1000);
            const tick = Math.max(0, Math.min(tickAt(time), (match.endsAt - match.startsAt) / SPRINT_TICK_MS));
            const side = model.seat === 'b' ? 'b' : 'a';
            const other = side === 'a' ? 'b' : 'a', rival = match.boards[other];
            const rivalLabel = match.computerSeats?.includes(other) ? 'Computer'
                : model.mode === 'flex' && model.disconnectedSeats?.includes(other) ? 'Computer cover'
                    : match.self ? 'Opponent' : 'Player 2';
            const projected = match.self && !match.result && connection === 'ready' ? predict(match, tick) : match.boards[side];
            const shown = match.self?.board || projected;
            const clock = $('[data-tris-clock]'), overlay = $('[data-tris-countdown]');
            const clockText = formatRunTime(match.result ? match.result.tick * SPRINT_TICK_MS
                : Math.max(0, Math.ceil((match.endsAt - Math.max(at, match.startsAt)) / 1000)) * 1000);
            if (clock.textContent !== clockText) clock.textContent = clockText;
            clock.toggleAttribute('data-time-low', !match.result && !seconds && match.endsAt - at <= 10000);
            hud.toggleAttribute('data-final-stretch', !match.result && shown.lines >= 35);
            overlay.hidden = !seconds || !!match.result;
            overlay.textContent = seconds || '';
            const playable = connection === 'ready' && !!match.self && !match.result && !seconds && shown.status === 'playing' && at < match.endsAt;
            table.dataset.phase = match.result ? 'finished' : seconds ? 'countdown' : 'play';
            table.dataset.sequence = match.self?.sequence ?? '';
            for (const button of controls.children) button.disabled = !playable || button === holdControl && !projected.canHold;
            const primaryLabel = match.self ? 'You' : match.computerSeats?.includes(side) ? 'Computer'
                : model.mode === 'flex' && model.disconnectedSeats?.includes(side) ? 'Computer cover' : 'Player 1';
            const scoreText = `${primaryLabel} · ${shown.lines}/40 · ${shown.score.toLocaleString()} pts`;
            if (score.textContent !== scoreText) {
                score.textContent = scoreText;
                hud.style.setProperty('--tris-race-progress', `${Math.min(40, shown.lines) * 2.5}%`);
            }
            const rivalText = `${rivalLabel} · ${rival.lines}/40${rival.status === 'top-out' ? ' · Out' : ''}`;
            if (rivalScore.textContent !== rivalText) {
                rivalScore.textContent = rivalText;
                rivalScore.style.setProperty('--tris-rival-progress', `${Math.min(40, rival.lines) * 2.5}%`);
            }
            preview.hidden = !match.self || !!match.result;
            if (!preview.hidden) {
                const next = sprintNext(match.seed, projected.cursor);
                const text = `Hold ${projected.hold ?? 'empty'} · ${projected.canHold ? 'Ready' : 'Used'} · Next ${next.join(' ')}`;
                const key = `${text} ${projected.canHold}`;
                if (key !== previewKey) {
                    previewText.textContent = text;
                    paintPreview(previewCanvas, ensureArt(), projected.hold, next, projected.canHold);
                    previewKey = key;
                }
            }
            const animate = !reducedMotion.matches && !match.result && boardCanvas.getClientRects().length > 0;
            const showGhost = Boolean(match.self && !match.result);
            const key = JSON.stringify([projected.grid, projected.piece, showGhost, animate]);
            if (key !== drawKey || animate && time - lastPaint >= 100) {
                paint(boardCanvas.getContext('2d'), ensureArt(), projected.grid, projected.piece,
                    showGhost ? sprintGhost(projected) : [], animate ? time : undefined);
                drawKey = key;
                lastPaint = time;
            }
            if (rivalDirty) {
                paint(opponentCanvas.getContext('2d'), art, rival.grid, rival.piece);
                rivalDirty = false;
            }
            lastDraw = time;
        }
        if (!match.result) raf = requestAnimationFrame(drawFrame);
    }

    const startRematch = $('[data-start-rematch]');

    function render() {
        const match = model?.match, seat = model?.seat, result = match?.result;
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
            message = 'Same pieces. First to 40 lines or best board after two minutes.';
            if (canOpen) { action = 'open'; label = reopenMode === 'flex' ? 'Reopen with computers' : 'Open Turdtris race'; }
        } else if (model?.waiting) {
            message = seat ? 'Waiting for a second player.' : 'An opponent is ready.';
            if (flexMode && seat) {
                const solo = model.occupied.length === 1;
                message = solo ? 'Start with a computer or wait for a friend to join.' : 'Both players are seated.';
                if (model.canStart) { action = 'start'; label = solo ? 'Start with computer' : 'Start race'; }
            }
            if (!seat && model.hasOpenSeat) { action = 'join'; label = 'Join Turdtris race'; }
        } else if (result) {
            message = result.winner === null ? 'Draw' : seat ? (result.winner === seat ? 'You win' : 'Opponent wins')
                : (result.winner === 'a' ? 'Player 1 wins' : 'Player 2 wins');
            message += ' · ' + { finish: '40 lines', time: 'time limit', resign: 'forfeit', 'top-out': 'both boards out' }[result.reason];
            if (seat && seat !== model.rematch) {
                const offer = model.rematch && !model.disconnectedSeats?.includes(model.rematch);
                action = 'rematch';
                label = replay ? 'Play again'
                    : offer ? 'Accept Turdtris rematch' : 'Request Turdtris rematch';
            }
            if (seat && model.rematch === seat) message += ' · Rematch requested';
        } else if (match) {
            message = !seat ? 'Watching the race' : match.self.board.status === 'top-out' ? 'Your board topped out. Opponent still playing.'
                : match.self.board.status === 'cleared' ? '40 lines cleared. Confirming the finish…' : 'Race to 40';
        }
        if (connection === 'ready' && seat && match && !result && model.disconnectedSeats?.length) {
            message += flexMode ? ' · A computer is covering your opponent’s seat.'
                : ' · Waiting for your opponent, link still works.';
        }
        if (message !== status.textContent) status.textContent = message;
        startRematch.hidden = !(connection === 'ready' && seat && match?.result && model.canStartRematch)
            || (replay && action === 'rematch');
        startRematch.disabled = !!pending;
        flex.hidden = action !== 'open' || !flexible || !!reopenMode;
        flex.disabled = !!pending;
        $('[data-next-game]').hidden = !model?.upNext;
        main.hidden = !action;
        main.dataset.command = action;
        main.textContent = label;
        main.disabled = !!pending;
        leave.hidden = !seat || !!result;
        leave.disabled = connection !== 'ready' || !!pending;
        table.hidden = !match;
        controls.hidden = !match?.self || !!result;
        if (connection !== 'ready') for (const button of controls.children) button.disabled = true;
        if (!raf && match && panel.open) raf = requestAnimationFrame(drawFrame);
    }

    startRematch.addEventListener('click', () => send('start-rematch'));
    flex.addEventListener('click', () => send('open', { mode: 'flex' }));
    main.addEventListener('click', () => {
        const action = main.dataset.command;
        send(action, action === 'open' && reopenMode === 'flex' ? { mode: 'flex' } : {});
    });
    leave.addEventListener('click', () => {
        $('[data-tris-confirm-text]').textContent = model?.waiting ? 'This closes your seat.'
            : model.mode === 'flex' && model.occupied.length > 1 ? 'A computer takes your board and the race continues.'
                : 'This ends your race.';
        clearRepeat();
        confirm.showModal();
    });
    $('[data-tris-confirm-no]').addEventListener('click', () => confirm.close());
    $('[data-tris-confirm-yes]').addEventListener('click', () => { confirm.close(); send(model?.waiting || model?.mode === 'flex' ? 'leave' : 'resign'); });
    panel.addEventListener('keydown', event => {
        const action = keys[event.key.toLowerCase()] ?? keys[event.key];
        if (event.target !== boardCanvas || !action || event.ctrlKey || event.altKey || event.metaKey) return;
        event.preventDefault();
        if (!event.repeat || repeatable(action)) queue(action);
    });
    for (const button of controls.children) {
        const action = button.dataset.trisInput;
        if (!repeatable(action)) button.addEventListener('keydown', event => {
            if (event.key === 'Enter' && event.repeat) event.preventDefault();
        });
        // A hard drop locks the piece; a cancelled press should never send it.
        button.addEventListener('click', event => { if (action === 'drop' || event.detail === 0) queue(action); });
        button.addEventListener('pointerdown', event => {
            if (!event.isPrimary || event.button !== 0) return;
            if (action === 'drop') {
                if (button.hasPointerCapture(event.pointerId)) button.releasePointerCapture(event.pointerId);
                return;
            }
            button.setPointerCapture(event.pointerId);
            clearRepeat();
            queue(action);
            if (repeatable(action)) repeatTimer = setTimeout(() => {
                queue(action);
                repeatInterval = setInterval(() => queue(action), 55);
            }, 155);
        });
        for (const name of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) button.addEventListener(name, clearRepeat);
    }
    boardCanvas.addEventListener('pointerdown', event => {
        if (connection !== 'ready' || !event.isPrimary || event.pointerType === 'mouse') return;
        boardCanvas.setPointerCapture(event.pointerId);
        gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, at: performance.now() };
    });
    boardCanvas.addEventListener('pointerup', event => {
        if (event.pointerId !== gesture?.id) return;
        const action = classifyGesture({ dx: event.clientX - gesture.x, dy: event.clientY - gesture.y, elapsedMs: performance.now() - gesture.at });
        if (action) queue({ rotate: 'cw', hardDrop: 'drop', softDrop: 'soft' }[action] || action);
        gesture = null;
    });
    for (const name of ['pointercancel', 'lostpointercapture']) boardCanvas.addEventListener(name, () => { gesture = null; });

    function reset() {
        client.stop();
        clearInputs();
        clearPending();
        clearFeedback();
        cancelAnimationFrame(raf);
        raf = 0;
        model = null;
        connection = 'connecting';
        connectionError = undefined;
        error.textContent = '';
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
