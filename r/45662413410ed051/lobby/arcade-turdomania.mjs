import { gameNightCue } from './game-night-audio.mjs';
import { canReplayWithComputers, createGameNightMatchClient, matchConnectionErrors, matchHiddenText, matchUnavailableText } from './game-night-match-client.mjs';
import { CLEAR_BONUS, POOP_KINDS, findGroup, popGroup, scoreForGroup, tileCount } from '/play/games/turdomania-core.js';

const sprite = '/play/assets/turdomania-tiles.svg?v=0405489393664498#';
const symbols = ['swirl', 'corn', 'splat', 'paper', 'bean', 'cheese'];
const svgNS = 'http://www.w3.org/2000/svg';
const keys = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowDown: [0, -1], ArrowUp: [0, 1] };
const groupSteps = Object.entries({ top: [0, 1], right: [1, 0], bottom: [0, -1], left: [-1, 0] });
const markup = `
<summary>Turdomania Duel</summary>
<p class="small arcade-card-status mania-status" data-mania-status role="status"></p>
<p class="small arcade-next-game" data-next-game hidden>Table full. You’re in line for the next open seat.</p>
<p class="small arcade-card-error" data-mania-error role="status"></p>
<div class="arcade-card-actions mania-actions" data-action-finish-options>
    <button class="btn btn--small" type="button" data-mania-main hidden></button>
    <button class="btn btn--small" type="button" data-mania-flex hidden>Set up with computers</button>
    <button type="button" class="btn btn--small btn--ghost" data-start-rematch hidden>Start rematch now</button>
    <button class="btn btn--small btn--ghost" type="button" data-mania-leave hidden>Leave duel</button>
</div>
<div data-card-table data-mania-match hidden>
    <div class="mania-playfield">
        <div class="mania-own" data-mania-own>
            <div data-mania-board="self" class="mania-board" role="grid" aria-label="Your puzzle" aria-rowcount="6" aria-colcount="6"></div>
            <b class="mania-countdown" aria-hidden="true" data-mania-countdown hidden></b>
            <p class="mania-reconnect-notice" data-mania-reconnect aria-hidden="true" hidden></p>
            <output class="arcade-action-feedback" data-mania-feedback role="status"></output>
            <output class="arcade-action-feedback" data-mania-forecast aria-hidden="true"></output>
        </div>
        <div class="mania-watching" data-mania-watching hidden>
            <div data-mania-board="a" class="mania-board" role="img" aria-label="Player 1 puzzle"></div>
            <div data-mania-board="b" class="mania-board" role="img" aria-label="Player 2 puzzle"></div>
        </div>
        <div class="mania-hud">
            <time role="timer" data-mania-clock></time>
            <div data-mania-score="a"><span></span><b></b><small></small></div>
            <div data-mania-score="b"><span></span><b></b><small></small></div>
        </div>
    </div>
</div>
<dialog class="sheet" aria-labelledby="mania-confirm-title" data-mania-confirm>
    <h3 id="mania-confirm-title">Leave this duel?</h3>
    <p class="small" data-mania-confirm-text></p>
    <div class="arcade-card-actions">
        <button class="btn btn--small" type="button" data-mania-confirm-yes>Leave duel</button>
        <button class="btn btn--small btn--ghost" type="button" data-mania-confirm-no>Keep playing</button>
    </div>
</dialog>`;

function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
}

function puzzle(root, select, forecast) {
    const document = root.ownerDocument, buttons = new Map(), rows = [];
    const interactive = !!select;
    let board = [], key, active, groupAnchor;
    if (interactive) for (let index = 0; index < 6; index++) {
        const row = document.createElement('div');
        row.setAttribute('role', 'row');
        row.setAttribute('aria-rowindex', index + 1);
        root.append(row);
        rows.push(row);
    }
    function mark(tile, focus) {
        const node = buttons.get(tile?.id);
        if (active) buttons.get(active.id)?.setAttribute('tabindex', '-1');
        active = tile;
        if (node) {
            node.tabIndex = 0;
            if (focus) node.focus({ preventScroll: true });
        }
    }
    function highlight(node) {
        const group = node ? findGroup(board, Number(node.dataset.col), Number(node.dataset.row)) : [];
        const count = group.length;
        const marked = new Set(count > 1 ? group.map(([col, row]) => board[col][row].id) : []);
        const nextAnchor = count > 1 ? node : null;
        if (groupAnchor !== nextAnchor) groupAnchor?.removeAttribute('data-group-size');
        groupAnchor = nextAnchor;
        if (groupAnchor) groupAnchor.dataset.groupSize = count;
        for (const [id, tile] of buttons) {
            if (!tile.classList.toggle('mania-group', marked.has(id))) {
                tile.removeAttribute('data-group-edges');
                continue;
            }
            const col = Number(tile.dataset.col), row = Number(tile.dataset.row);
            const edges = groupSteps.filter(([, [dx, dy]]) => !marked.has(board[col + dx]?.[row + dy]?.id))
                .map(([side]) => side).join(' ');
            if (tile.dataset.groupEdges !== edges) tile.dataset.groupEdges = edges;
        }
        if (forecast) {
            forecast(count, count > 1 ? scoreForGroup(count) + (count === tileCount(board) ? CLEAR_BONUS : 0) : 0);
        }
    }
    if (interactive) {
        root.addEventListener('click', event => {
            const node = event.target.closest('[data-mania-tile]');
            if (node) select(Number(node.dataset.maniaTile));
        });
        root.addEventListener('focusin', event => {
            const node = event.target.closest('[data-mania-tile]');
            if (!node) return;
            mark(board[Number(node.dataset.col)][Number(node.dataset.row)], false);
            highlight(node);
        });
        root.addEventListener('pointerover', event => { if (event.pointerType === 'mouse') highlight(event.target.closest('[data-mania-tile]')); });
        root.addEventListener('pointerleave', () => highlight(root.contains(document.activeElement) ? document.activeElement : null));
        root.addEventListener('focusout', () => highlight(null));
        root.addEventListener('keydown', event => {
            const offset = keys[event.key], node = event.target.closest('[data-mania-tile]');
            if (!offset || !node) return;
            event.preventDefault();
            const col = Number(node.dataset.col) + offset[0], row = Number(node.dataset.row) + offset[1];
            const stack = board[col];
            const next = offset[0] && stack ? stack[Math.min(row, stack.length - 1)] : stack?.[row];
            if (next) mark(next, true);
        });
    }
    return next => {
        const nextKey = next.map(col => col.map(tile => tile.id + ':' + tile.kind).join(',')).join('/');
        if (nextKey === key) return;
        key = nextKey;
        const focused = interactive && root.contains(document.activeElement);
        const oldNode = buttons.get(active?.id);
        const anchor = [Number(oldNode?.dataset.col) || 0, Number(oldNode?.dataset.row) || 0];
        board = next;
        const groups = new Map();
        const remaining = interactive ? tileCount(board) : 0;
        const alive = new Set();
        let fallback, distance = Infinity;
        for (const [col, stack] of next.entries()) for (const [row, tile] of stack.entries()) {
            alive.add(tile.id);
            const delta = Math.abs(col - anchor[0]) + Math.abs(row - anchor[1]);
            if (delta < distance) { distance = delta; fallback = tile; }
            let node = buttons.get(tile.id);
            if (!node) {
                node = document.createElement(interactive ? 'button' : 'span');
                if (interactive) {
                    node.type = 'button';
                    node.tabIndex = -1;
                    node.setAttribute('role', 'gridcell');
                } else node.setAttribute('aria-hidden', 'true');
                const icon = document.createElementNS(svgNS, 'svg'), use = document.createElementNS(svgNS, 'use');
                icon.setAttribute('viewBox', '0 0 64 64');
                icon.setAttribute('aria-hidden', 'true');
                icon.append(use);
                node.append(icon);
                node.className = 'mania-tile';
                node.dataset.maniaTile = tile.id;
                buttons.set(tile.id, node);
            }
            if (node.dataset.kind !== String(tile.kind)) {
                node.dataset.kind = tile.kind;
                node.querySelector('use').setAttribute('href', sprite + symbols[tile.kind]);
            }
            node.dataset.col = col;
            node.dataset.row = row;
            node.style.setProperty('--col', col);
            node.style.setProperty('--row', 5 - row);
            if (interactive) {
                if (!groups.has(tile.id)) {
                    const ids = findGroup(board, col, row).map(([c, r]) => board[c][r].id);
                    const count = ids.length;
                    const points = scoreForGroup(count) + (count > 1 && count === remaining ? CLEAR_BONUS : 0);
                    const description = count > 1 ? `${count} matching tiles, worth ${points} ${points === 1 ? 'point' : 'points'}`
                        : 'No touching matches';
                    const group = { count, description };
                    for (const id of ids) groups.set(id, group);
                }
                const group = groups.get(tile.id);
                node.setAttribute('aria-colindex', col + 1);
                node.toggleAttribute('data-poppable', group.count > 1);
                node.setAttribute('aria-label', `${POOP_KINDS[tile.kind].name}, row ${6 - row}, column ${col + 1}`);
                node.setAttribute('aria-description', group.description);
            }
            const parent = interactive ? rows[5 - row] : root;
            if (node.parentNode !== parent) parent.append(node);
        }
        for (const [id, tile] of buttons) if (!alive.has(id)) { tile.remove(); buttons.delete(id); }
        if (interactive) {
            mark(alive.has(active?.id) ? active : fallback, focused);
            highlight(focused ? buttons.get(active?.id) : null);
        }
    };
}

export function mountArcadeTurdomania(container, onMatch) {
    const document = container.ownerDocument, panel = document.createElement('details');
    panel.className = 'arcade-card-table arcade-mania';
    panel.hidden = true;
    panel.innerHTML = markup;
    container.append(panel);
    const $ = selector => panel.querySelector(selector);
    const status = $('[data-mania-status]'), error = $('[data-mania-error]'), main = $('[data-mania-main]'),
        table = $('[data-mania-match]'), leave = $('[data-mania-leave]'), confirm = $('[data-mania-confirm]');
    const ownBoard = $('[data-mania-board="self"]'), forecast = $('[data-mania-forecast]');
    const reconnectNotice = $('[data-mania-reconnect]');
    let artRequested = false, showPopRipple;
    const drawOwn = puzzle(ownBoard, choose, (count, points) =>
        setText(forecast, count > 1 ? `${count} tiles · +${points.toLocaleString()}` : ''));
    const drawWatch = ['a', 'b'].map(seat => puzzle($(`[data-mania-board="${seat}"]`)));
    const flex = $('[data-mania-flex]');
    const feedback = $('[data-mania-feedback]');
    let flexible, reopenMode;
    let scope, model, canOpen, connection, connectionError, receivedAt, busy = null, prediction = null, ticker, feedbackTimer, lastSync = -Infinity;
    const serverNow = () => model.match.at + Math.max(0, performance.now() - receivedAt);
    function clearPending() { clearTimeout(busy); busy = null; prediction = null; }
    function clearFeedback() {
        clearTimeout(feedbackTimer);
        setText(feedback, '');
        delete feedback.dataset.impact;
        delete feedback.dataset.popSize;
    }
    const client = createGameNightMatchClient({
        panel,
        resultStatus: status,
        onMatch,
        prefix: '/beta/arcade-turdomania',
        onStatus(next, reason) {
            connection = next;
            connectionError = reason;
            if (reason && reason !== 'rate-limited') model = null;
            clearPending();
            clearFeedback();
            if (confirm.open) confirm.close();
            render();
        },
        onState({ state, canOpen: host, flexible: supportsFlexible, reopenMode: savedMode }) {
            if (state && (state.game !== 'turdomania' || state.version !== 1)) return;
            const changed = state?.id !== model?.id || state?.seat !== model?.seat;
            const reveal = state?.match && (!model?.match || changed);
            if (changed || state?.match?.result) {
                clearPending();
                if (confirm.open) confirm.close();
            } else if (!prediction || state.match?.players[state.seat]?.moves > prediction.move) {
                clearPending();
            }
            if (changed) {
                clearFeedback();
                setText(forecast, '');
            }
            if (connection === 'ready' && !changed && state?.seat && state.match && state.match.id === model?.match?.id) {
                const next = state.match.players[state.seat], previous = model.match.players[state.seat];
                if (next.moves > previous.moves) {
                    clearFeedback();
                    if (showPopRipple && next.moves === previous.moves + 1) {
                        const remaining = new Set(state.match.self.board.flat().map(tile => tile.id));
                        const removed = [];
                        model.match.self.board.forEach((stack, col) => stack.forEach((tile, row) => {
                            if (!remaining.has(tile.id)) removed.push([col, row]);
                        }));
                        showPopRipple(ownBoard, removed, 6, 6);
                    }
                    const gained = next.score - previous.score, points = gained.toLocaleString();
                    setText(feedback, next.cleared ? `Board cleared · +${points}` : `+${points} points`);
                    feedback.dataset.quiet = String(!next.cleared && gained === 0);
                    if (next.moves === previous.moves + 1) feedback.dataset.popSize = previous.left - next.left;
                    if (next.cleared || previous.left - next.left >= 6) {
                        feedback.dataset.impact = next.cleared ? 'clear' : 'large';
                    }
                    feedbackTimer = setTimeout(clearFeedback, 1400);
                    gameNightCue('mania.blip');
                }
            }
            model = state;
            canOpen = host;
            flexible = supportsFlexible === true;
            reopenMode = savedMode;
            connection = 'ready';
            connectionError = undefined;
            receivedAt = performance.now();
            render();
            if (reveal) container.scrollTop = 0;
        },
        onError(reason) {
            clearPending();
            if (reason !== 'finished') error.textContent = reason === 'storage-unavailable'
                ? 'Move confirmation interrupted. Your board has been restored.' : 'The duel could not accept that move.';
            render();
        }
    });

    function send(action, fields = {}, preview = null) {
        if (action === 'retry') { client.start(scope); return; }
        if (connection !== 'ready' || busy || !client.send({ action, id: model?.id, ...fields })) return;
        prediction = preview;
        error.textContent = '';
        busy = setTimeout(() => client.start(scope), 4000);
        render();
    }

    function choose(id) {
        const match = model?.match, seat = model?.seat;
        if (connection !== 'ready' || !seat || !match || match.result || match.players[seat].over || busy || confirm.open ||
            serverNow() < match.startsAt || serverNow() >= match.endsAt) return;
        const board = match.self.board;
        const col = board.findIndex(stack => stack.some(tile => tile.id === id));
        if (col < 0) return;
        const row = board[col].findIndex(tile => tile.id === id), next = popGroup(board, col, row);
        ownBoard.querySelector('[data-isolated]')?.removeAttribute('data-isolated');
        if (!next) {
            ownBoard.querySelector('[data-mania-tile="' + id + '"]')?.setAttribute('data-isolated', '');
            error.textContent = 'Choose a group of two or more matching tiles.';
            return;
        }
        const move = match.players[seat].moves;
        send('pop', { tile: id, move }, { move, board: next.board });
    }

    function clock() {
        const match = model?.match;
        if (!match) return;
        const now = serverNow(), countdown = Math.ceil((match.startsAt - now) / 1000);
        const waiting = !match.result && countdown > 0;
        const seconds = Math.max(0, Math.ceil((match.endsAt - Math.max(now, match.startsAt)) / 1000));
        table.dataset.phase = match.result ? 'finished' : waiting ? 'countdown' : 'play';
        const timer = $('[data-mania-clock]');
        const label = match.result ? 'Final' : waiting ? 'In ' + countdown
            : Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
        if (timer.textContent !== label) {
            setText(timer, label);
            timer.toggleAttribute('data-time-low', !match.result && !waiting && seconds <= 10);
            if (waiting) {
                timer.setAttribute('aria-label', 'Starts in ' + countdown);
            } else {
                timer.removeAttribute('aria-label');
            }
        }
        const overlay = $('[data-mania-countdown]');
        overlay.hidden = !waiting;
        setText(overlay, waiting ? String(countdown) : '');
        const computersPlaying = !waiting && ['a', 'b'].some(seat => !match.players[seat].over && computerLabel(seat));
        if (connection === 'ready' && !busy && !match.result && (seconds === 0 || computersPlaying) &&
            now - lastSync >= 1500 && client.send({ action: 'sync' })) lastSync = now;
    }

    const startRematch = $('[data-start-rematch]');

    function computerLabel(seat) {
        if (model?.match?.computerSeats?.includes(seat)) return 'Computer';
        return model?.mode === 'flex' && model.disconnectedSeats?.includes(seat) ? 'Computer cover' : '';
    }

    function render() {
        const match = model?.match, seat = model?.seat, result = match?.result;
        const flexMode = model?.mode === 'flex';
        const replay = canReplayWithComputers(model);
        let message = 'Connecting to the duel…', action = '', label = '';
        if (connection === 'unavailable') {
            message = matchConnectionErrors[connectionError] || 'The duel couldn’t reconnect. Try again from this room.';
            if (!connectionError || connectionError === 'rate-limited') { action = 'retry'; label = 'Reconnect duel'; }
        } else if (connection !== 'ready') {
            if (match) message = match.result ? 'Reconnecting to the duel…' : 'Reconnecting · duel clock keeps running';
        } else if (!model && client.matchUnavailable()) {
            message = matchUnavailableText;
        } else if (!model && client.matchOpen()) {
            message = matchHiddenText;
        } else if (!model) {
            message = 'Same puzzle. Clear it or score the most in 90 seconds.';
            if (canOpen) { action = 'open'; label = reopenMode === 'flex' ? 'Reopen with computers' : 'Open Turdomania duel'; }
        } else if (model?.waiting) {
            message = seat ? 'Waiting for a second player.' : 'An opponent is ready.';
            if (flexMode && seat) {
                const solo = model.occupied.length === 1;
                message = solo ? 'Start with a computer or wait for a friend to join.' : 'Both players are seated.';
                if (model.canStart) { action = 'start'; label = solo ? 'Start with computer' : 'Start duel'; }
            }
            if (!seat && model.hasOpenSeat) { action = 'join'; label = 'Join Turdomania duel'; }
        } else if (result) {
            message = result.winner === null ? 'Draw' : seat ? (result.winner === seat ? 'You win' : 'Opponent wins')
                : (result.winner === 'a' ? 'Player 1 wins' : 'Player 2 wins');
            if (result.reason === 'resign') message += ' · forfeit';
            else if (result.reason === 'time') message += ' · time limit';
            if (seat && seat !== model.rematch) {
                const offer = model.rematch && !model.disconnectedSeats?.includes(model.rematch);
                action = 'rematch';
                label = replay ? 'Play again'
                    : offer ? 'Accept Turdomania rematch' : 'Request Turdomania rematch';
            }
            if (seat && model.rematch === seat) message += ' · Rematch requested';
        } else if (match) {
            const own = match.players[seat];
            message = !seat ? 'Watching the duel' : own.cleared ? 'Puzzle cleared. Opponent still playing.'
                : own.over ? 'No matches left. Opponent still playing.' : 'Pop matching groups of two or more.';
        }
        if (connection === 'ready' && seat && match && !result && model.disconnectedSeats?.length) {
            message += flexMode ? ' · A computer is covering your opponent’s seat.'
                : ' · Waiting for your opponent, link still works.';
        }
        setText(status, message);
        const isPlaying = !!match && !result && !!seat && !match.players[seat].over;
        status.classList.toggle('mania-playing', isPlaying);
        const showReconnectNotice = isPlaying && connection !== 'ready';
        reconnectNotice.toggleAttribute('hidden', !showReconnectNotice);
        setText(reconnectNotice, showReconnectNotice ? message : '');
        startRematch.hidden = !(connection === 'ready' && seat && match?.result && model.canStartRematch)
            || (replay && action === 'rematch');
        startRematch.disabled = !!busy;
        flex.hidden = action !== 'open' || !flexible || !!reopenMode;
        flex.disabled = !!busy;
        $('[data-next-game]').hidden = !model?.upNext;
        main.hidden = !action;
        main.dataset.command = action;
        setText(main, label);
        main.disabled = !!busy;
        leave.hidden = !seat || !!result;
        leave.disabled = connection !== 'ready' || !!busy;
        table.hidden = !match;
        ownBoard.setAttribute('aria-disabled', String(connection !== 'ready'));
        if (!match) return;
        table.dataset.move = seat ? match.players[seat].moves : '';
        $('[data-mania-own]').hidden = !seat;
        $('[data-mania-watching]').hidden = !!seat;
        if (seat) drawOwn(prediction?.board || match.self.board);
        else ['a', 'b'].forEach((position, index) => drawWatch[index](match.boards[position]));
        for (const [index, position] of ['a', 'b'].entries()) {
            const score = $(`[data-mania-score="${position}"]`), data = match.players[position];
            score.style.order = position === seat ? '-1' : String(index + 1);
            score.toggleAttribute('data-self', position === seat);
            const label = position === seat ? 'You' : computerLabel(position) || (seat ? 'Opponent' : 'Player ' + (index + 1));
            setText(score.children[0], label);
            setText(score.children[1], data.score.toLocaleString());
            setText(score.children[2], data.cleared ? 'Cleared' : data.left + ' left');
            const remaining = Math.min(36, Math.max(0, data.left));
            score.style.setProperty('--mania-progress', `${(36 - remaining) / 36 * 100}%`);
        }
        clock();
    }

    startRematch.addEventListener('click', () => send('start-rematch'));
    flex.addEventListener('click', () => send('open', { mode: 'flex' }));
    main.addEventListener('click', () => {
        const action = main.dataset.command;
        send(action, action === 'open' && reopenMode === 'flex' ? { mode: 'flex' } : {});
    });
    leave.addEventListener('click', () => {
        setText($('[data-mania-confirm-text]'), model?.waiting ? 'This closes your seat.'
            : model.mode === 'flex' && model.occupied.length > 1 ? 'A computer takes your puzzle and the duel continues.'
                : 'This ends your duel.');
        confirm.showModal();
    });
    $('[data-mania-confirm-no]').addEventListener('click', () => confirm.close());
    $('[data-mania-confirm-yes]').addEventListener('click', () => { confirm.close(); send(model?.waiting || model?.mode === 'flex' ? 'leave' : 'resign'); });
    function reset() {
        client.stop();
        clearInterval(ticker);
        clearPending();
        clearFeedback();
        setText(forecast, '');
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
        if (!artRequested) {
            artRequested = true;
            const style = document.createElement('link');
            style.rel = 'stylesheet';
            style.href = '/play/assets/turdomania-art.css?v=e73783b2dd294da5';
            document.head.appendChild(style);
            import('/play/games/turdomania-art.js?v=14fe94d928766d06').then(art => { showPopRipple = art.showTurdomaniaPop; }).catch(() => {});
        }
        for (const other of container.querySelectorAll(':scope > details[open]')) if (other !== panel) other.open = false;
        container.scrollTop = 0;
        ticker = setInterval(clock, 200);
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
