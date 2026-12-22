import { gameNightCue } from './game-night-audio.mjs';
import { chessPiecePosition, preferChessArtwork } from '/play/games/chess-pieces.js?v=6f68830f23c501c2';
import { Chess, claimReason, colorName, intendedClaims, pieceName } from '/play/games/chess-core.js';
import { canReplayWithComputers, createGameNightMatchClient, matchConnectionErrors, matchHiddenText, matchUnavailableText } from './game-night-match-client.mjs';

const files = 'abcdefgh', ranks = '87654321';

// The match renderer projects its last move onto the viewer's board orientation.
function moveHeading(from, to, flipped) {
    const horizontal = to.charCodeAt(0) - from.charCodeAt(0);
    const vertical = Number(from[1]) - Number(to[1]);
    return Math.atan2(vertical, horizontal) * 180 / Math.PI + (flipped ? 180 : 0);
}

const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
const reasonText = {
    unavailable: 'Chess is unavailable in this room right now.',
    'seat-held': 'Your seat is saved while this match is on. Resign to end it, or come back with the same link.',
    stale: 'The board changed. Try your move again.',
    'wrong-turn': 'Wait for your turn.',
    'illegal-move': 'That move is unavailable.',
    'match-changed': 'The match changed. Check the current board before trying again.',
    'seat-unavailable': 'The Black seat is no longer open. Check the match status.',
    'no-draw-claim': 'A draw cannot be claimed from this position.',
    'no-draw-offer': 'There is no draw offer to answer.',
    'computer-opponent': 'A draw offer needs another human player.',
    'rematch-unavailable': 'A rematch is unavailable right now.',
    'storage-unavailable': 'The change was not confirmed. Try again.'
};
const markup = `
<summary>Royal Flush Chess</summary>
<p class="small arcade-chess-status" data-chess-status role="status"></p>
<p class="small arcade-next-game" data-next-game hidden>Table full. You’re in line for the next open seat.</p>
<p class="small arcade-chess-feedback" data-chess-error role="status"></p>
<button type="button" class="btn btn--small" data-chess-primary hidden></button>
<button type="button" class="btn btn--small btn--ghost" data-chess-computer hidden>Play the computer</button>
<button type="button" class="btn btn--small btn--ghost" data-chess-flex hidden>Open with computer backup</button>
<button type="button" class="btn btn--small btn--ghost" data-chess-start-rematch hidden>Start rematch now</button>
<div class="arcade-chess-playing" data-chess-playing hidden>
    <div class="arcade-chess-clocks" aria-label="Chess clocks">
        <div data-clock-side="w"><span data-clock-label>White</span><time data-clock="w">10:00</time></div>
        <div data-clock-side="b"><span data-clock-label>Black</span><time data-clock="b">10:00</time></div>
    </div>
    <div id="board" class="arcade-chess-board" role="group" aria-label="Chessboard" aria-description="Use arrow keys to navigate squares and Enter to select or move."></div>
    <div class="arcade-chess-actions" aria-label="Match controls">
        <button type="button" class="btn btn--small btn--ghost" data-action="offer-draw">Offer draw</button>
        <button type="button" class="btn btn--small" data-action="accept-draw" hidden>Accept draw</button>
        <button type="button" class="btn btn--small btn--ghost" data-action="decline-draw" hidden>Decline draw</button>
        <button type="button" class="btn btn--small btn--ghost" data-action="claim-draw">Claim draw</button>
        <button type="button" class="btn btn--small btn--ghost" data-action="resign">Resign</button>
        <button type="button" class="btn btn--small btn--ghost" data-action="leave">Leave match</button>
    </div>
</div>
<dialog class="sheet" aria-labelledby="arcade-chess-choice-title" data-chess-choice>
    <h3 id="arcade-chess-choice-title"></h3>
    <p class="small" data-choice-hint></p>
    <div class="sheet-buttons" data-choice-buttons></div>
    <button class="btn btn--small btn--ghost" type="button" data-choice-cancel>Cancel</button>
</dialog>`;

function appendStyle(document, href) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.head.append(link);
}

export function mountArcadeChess(container, onMatch) {
    const document = container.ownerDocument;
    const panel = document.createElement('details');
    panel.className = 'arcade-chess';
    panel.hidden = true;
    panel.innerHTML = markup;
    container.append(panel);
    preferChessArtwork(panel);
    appendStyle(document, new URL('./arcade-chess.css?v=e2d4d2d7317f5745', import.meta.url));
    const $ = selector => panel.querySelector(selector);
    const primary = $('[data-chess-primary]'), computerButton = $('[data-chess-computer]'), startRematch = $('[data-chess-start-rematch]');
    const flex = $('[data-chess-flex]');
    const status = $('[data-chess-status]');
    const feedback = $('[data-chess-error]');
    const boardHost = $('#board');
    const choice = $('[data-chess-choice]');
    const actions = [...panel.querySelectorAll('[data-action]')];
    const squares = new Map();
    let scope, pendingTimer, clockTimer;
    let pending = false, canOpen = false, computerAvailable = false, connection = 'connecting', connectionError;
    let flexible = false, reopenMode;
    let model = null, chess = null, selected = null, claimOptions, focused = 'e2';
    let receivedAt = 0, deadlineSynced = false, lastOrientation = null, choiceContext = null;
    const client = createGameNightMatchClient({
        panel,
        resultStatus: status,
        onMatch,
        prefix: '/beta/arcade',
        onStatus(next, reason) {
            connection = next;
            connectionError = reason;
            if (reason && reason !== 'rate-limited') { model = null; chess = null; }
            clearPending();
            closeChoice();
            selected = null;
            draw();
        },
        onState(frame) {
            try { applyState(frame); }
            catch {
                client.stop();
                connection = 'unavailable';
                connectionError = undefined;
                draw();
            }
        },
        onError(reason) {
            clearPending();
            feedback.textContent = reasonText[reason] || 'That action was not confirmed.';
            draw();
        }
    });

    function send(action, details) {
        if (connection !== 'ready' || pending || !client.send({ action, id: model?.id, revision: model?.match?.revision, ...details })) return;
        if (action !== 'sync') {
            pending = true;
            feedback.textContent = '';
            pendingTimer = setTimeout(() => {
                pending = false;
                feedback.textContent = 'Checking the current match…';
                send('sync');
                draw();
            }, 6000);
            draw();
        }
    }

    function clearPending() {
        clearTimeout(pendingTimer);
        pending = false;
    }

    function closeChoice() {
        choiceContext = null;
        if (choice.open) choice.close();
    }

    function stop() {
        client.stop();
        clearInterval(clockTimer); clockTimer = null;
        clearPending(); closeChoice();
        connection = 'connecting'; connectionError = undefined;
        model = null; chess = null; selected = null; canOpen = false; computerAvailable = false;
        flexible = false; reopenMode = undefined;
    }

    function applyState(frame) {
        const prior = model?.match, next = frame.state?.match;
        const enteringBoard = next && next.id !== prior?.id;
        if (next?.fen !== prior?.fen || !chess) chess = next ? new Chess(next.fen) : null;
        const seat = frame.state?.seat;
        if (connection === 'ready' && next && !enteringBoard && seat && seat === model.seat && next.revision > prior.revision) {
            const added = next.moves.length - prior.moves.length;
            let cue;
            if (next.result && !prior.result) {
                cue = !next.result.winner ? 'draw' : next.result.winner === seat ? 'win' : 'lose';
            } else if (added === 1 || added === 2 && ['computer', 'flex'].includes(frame.state.mode)) {
                const pieceCount = match => (match.fen.split(' ', 1)[0].match(/[prnbqk]/gi) || []).length;
                cue = chess.isCheck() ? 'check' : pieceCount(next) < pieceCount(prior) ? 'capture' : 'move';
            }
            if (cue) gameNightCue('chess.' + cue);
        }
        if (model?.id !== frame.state?.id || prior?.revision !== next?.revision) {
            selected = null; closeChoice(); feedback.textContent = '';
        }
        clearPending();
        if (next?.id !== prior?.id || next?.moves.length !== prior?.moves.length) claimOptions = undefined;
        model = frame.state; canOpen = frame.canOpen === true; computerAvailable = frame.computer === true;
        flexible = frame.flexible === true; reopenMode = frame.reopenMode;
        receivedAt = performance.now(); deadlineSynced = false;
        connection = 'ready'; connectionError = undefined;
        if (!clockTimer) clockTimer = setInterval(drawClocks, 200);
        draw();
        if (enteringBoard) requestAnimationFrame(() => {
            if (panel.open && model?.id === next.id) container.scrollTop = 0;
        });
    }

    const isTurn = () => connection === 'ready' && !pending && model?.seat === model?.match?.turn && !!chess && !model.match.result;
    function pieceImage(art) {
        const figure = document.createElement('span');
        figure.className = 'chess-piece-figure';
        figure.setAttribute('aria-hidden', 'true');
        figure.style.cssText = chessPiecePosition(art[1], art[0]);
        const image = document.createElement('img');
        image.alt = '';
        image.draggable = false;
        image.src = '/play/assets/chess/pieces/spatial-' + art + '.svg';
        figure.append(image);
        return figure;
    }

    function showChoice(title, hint, entries, promotion = false) {
        choice.classList.toggle('arcade-chess-promotion', promotion);
        choiceContext = { id: model.id, revision: model.match.revision };
        choice.querySelector('h3').textContent = title;
        $('[data-choice-hint]').textContent = hint;
        const buttons = entries.map(([label, action, art]) => {
            const button = document.createElement('button');
            button.className = 'btn btn--small'; button.type = 'button'; button.textContent = label;
            if (art) button.prepend(pieceImage(art));
            button.addEventListener('click', () => {
                if (choiceContext?.id !== model?.id || choiceContext?.revision !== model?.match?.revision) return;
                closeChoice(); action();
            });
            return button;
        });
        $('[data-choice-buttons]').replaceChildren(...buttons);
        choice.showModal();
        (buttons[0] || $('[data-choice-cancel]')).focus();
    }

    function move(from, to) {
        if (!isTurn()) return;
        const options = chess.moves({ square: from, verbose: true }).filter(option => option.to === to);
        if (!options.length) return;
        if (options[0].promotion) {
            selected = null;
            draw();
            const order = 'qrbn';
            options.sort((a, b) => order.indexOf(a.promotion) - order.indexOf(b.promotion));
            showChoice('Promote pawn', 'Choose a piece for ' + to + '.',
                options.map(option => [pieceName(option.promotion), () => send('move', { move: option.lan }),
                    model.seat + option.promotion]), true);
        } else send('move', { move: options[0].lan });
    }

    function select(square) {
        if (!isTurn()) return;
        selected = chess.get(square)?.color === model.seat ? square : null;
        draw();
    }

    function boardLabel(text, className) {
        const label = document.createElement('span');
        label.className = className;
        label.textContent = text;
        label.setAttribute('aria-hidden', 'true');
        return label;
    }

    const checkLabel = boardLabel('CHECK', 'arcade-chess-check-label');
    function drawBoard() {
        if (!chess || !model?.match) return;
        const flipped = model.seat === 'b';
        if (flipped !== lastOrientation) {
            lastOrientation = flipped;
            const arranged = document.createDocumentFragment();
            const shownRanks = flipped ? [...ranks].reverse() : ranks;
            const shownFiles = flipped ? [...files].reverse() : files;
            for (const rank of shownRanks) {
                for (const file of shownFiles) {
                    const square = file + rank;
                    let button = squares.get(square);
                    if (!button) {
                        button = document.createElement('button');
                        button.type = 'button'; button.className = 'arcade-chess-square'; button.dataset.square = square;
                        squares.set(square, button);
                    }
                    button.querySelectorAll('.arcade-chess-coordinate').forEach(label => label.remove());
                    if (file === shownFiles[0]) button.append(boardLabel(rank, 'arcade-chess-coordinate rank'));
                    if (rank === shownRanks[7]) button.append(boardLabel(file, 'arcade-chess-coordinate file'));
                    arranged.append(button);
                }
            }
            boardHost.replaceChildren(arranged);
            focused = flipped ? 'e7' : 'e2';
        }
        const last = model.match.moves.at(-1);
        const from = last?.slice(0, 2), to = last?.slice(2, 4);
        const heading = last ? moveHeading(from, to, flipped) : 0;
        const moves = selected && isTurn() ? chess.moves({ square: selected, verbose: true }) : [];
        const targets = new Set(moves.map(move => move.to));
        const captures = new Set(moves.filter(move => move.isCapture() || move.isEnPassant()).map(move => move.to));
        const checkedSide = chess.isCheck() ? chess.turn() : null;
        if (!checkedSide) checkLabel.remove();
        for (const [square, button] of squares) {
            const piece = chess.get(square);
            const art = piece ? piece.color + piece.type : '';
            if (button.dataset.piece !== art) {
                button.dataset.piece = art;
                button.querySelector('.chess-piece-figure')?.remove();
                if (piece) button.prepend(pieceImage(art));
            }
            button.toggleAttribute('data-dark', (files.indexOf(square[0]) + Number(square[1])) % 2 === 1);
            button.toggleAttribute('data-legal', targets.has(square));
            button.toggleAttribute('data-capture', captures.has(square));
            if (targets.has(square)) button.setAttribute('aria-description', captures.has(square) ? 'Legal capture' : 'Legal move');
            else button.removeAttribute('aria-description');
            if (square === from) button.style.setProperty('--move-heading', `${heading}deg`);
            else if (button.dataset.last === 'from') button.style.removeProperty('--move-heading');
            if (square === from || square === to) button.dataset.last = square === from ? 'from' : 'to';
            else button.removeAttribute('data-last');
            const checkedKing = piece?.type === 'k' && piece.color === checkedSide;
            button.toggleAttribute('data-check', checkedKing);
            if (checkedKing && checkLabel.parentElement !== button) button.append(checkLabel);
            button.setAttribute('aria-label', piece ? `${square}, ${colorName(piece.color)} ${pieceName(piece.type)}` : `${square}, empty`);
            button.setAttribute('aria-pressed', String(square === selected));
            button.tabIndex = square === focused ? 0 : -1;
        }

    }

    function drawClocks() {
        const match = model?.match;
        if (!match || !panel.open) return;
        const running = match.result ? null : match.turn;
        for (const color of ['w', 'b']) {
            const ms = Math.max(0, match.clock[color] - (color === running ? performance.now() - receivedAt : 0));
            const total = Math.ceil(ms / 1000);
            const clock = $(`[data-clock="${color}"]`);
            const time = `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
            if (clock.textContent !== time) clock.textContent = time;
            clock.toggleAttribute('data-time-low', running === color && total <= 30);
            const seat = clock.parentElement;
            const label = seat.querySelector('[data-clock-label]');
            const computer = (model.mode === 'computer' && color === 'b') || match.computerSeats?.includes(color);
            const cover = model.mode === 'flex' && model.disconnectedSeats?.includes(color);
            const labelText = colorName(color) + (model.seat === color ? ' · You' : computer ? ' · Computer' : cover ? ' · Computer cover' : '');
            if (label.textContent !== labelText) label.textContent = labelText;
            const active = String(color === running);
            if (seat.dataset.running !== active) {
                seat.dataset.running = active;
                seat.setAttribute('aria-current', active);
            }
            if (color === running && ms === 0 && !deadlineSynced && !pending && connection === 'ready') {
                deadlineSynced = true;
                send('sync');
            }
        }
    }

    function draw() {
        const match = model?.match, seated = !!model?.seat, computerMatch = model?.mode === 'computer';
        const computerOpponent = computerMatch || seated && match?.computerSeats?.some(color => color !== model.seat);
        const playAgain = computerMatch || canReplayWithComputers(model);
        status.toggleAttribute('data-result', connection === 'ready' && !!match?.result);
        $('[data-chess-playing]').hidden = !match || !panel.open;
        computerButton.hidden = true;
        flex.hidden = true;
        flex.disabled = pending;
        computerButton.disabled = pending;
        primary.hidden = true; primary.disabled = pending; primary.dataset.command = '';
        const button = (text, command) => { primary.hidden = false; primary.textContent = text; primary.dataset.command = command; };
        let message = '';
        if (connection === 'unavailable') {
            message = matchConnectionErrors[connectionError] || 'Chess couldn’t reconnect. Try again from this room.';
            if (!connectionError || connectionError === 'rate-limited') button('Reconnect to Chess', 'retry');
        } else if (connection !== 'ready') {
            message = match ? 'Reconnecting to Chess… The clocks keep running.'
                : connection === 'reconnecting' ? 'Reconnecting to Chess…' : 'Connecting to Chess…';
        } else if (!model && client.matchUnavailable()) {
            message = matchUnavailableText;
        } else if (!model && client.matchOpen()) {
            message = matchHiddenText;
        } else if (!model) {
            message = canOpen ? 'Open a ten-minute match for two players.' : 'Waiting for the host to open a match.';
            if (canOpen) {
                button(reopenMode === 'flex' ? 'Reopen with computer backup'
                    : reopenMode === 'computer' ? 'Play the computer again' : 'Open Chess match', 'open');
                flex.hidden = !flexible || !!reopenMode;
                if (computerAvailable) {
                    message = 'Play a ten-minute match with a friend or the computer.';
                    computerButton.hidden = !!reopenMode;
                }
            }
        } else if (model.waiting) {
            const inWebJam = panel.parentElement.hasAttribute('data-jam-chess');
            if (seated) {
                message = 'You’re White · Waiting for an opponent.';
                button('Close waiting match', 'leave');
            } else if (model.hasOpenSeat !== false) {
                message = inWebJam ? 'A seat is open. Join Chess to play.' : 'Black is open. Join to play.';
                button(inWebJam ? 'Join Chess' : 'Join as Black', 'join');
            } else {
                message = 'No open seat right now.';
            }
        } else if (match?.result) {
            const offer = model.rematch && !model.disconnectedSeats?.includes(model.rematch);
            message = `${match.result.winner ? colorName(match.result.winner) + ' wins' : 'Draw'} · ${match.result.reason}`;
            if (seated && model.rematch !== model.seat) button(playAgain ? 'Play again' : offer ? 'Accept rematch' : 'Request rematch', 'rematch');
            if (seated && model.rematch === model.seat) message += ' · Rematch requested. Waiting for your opponent.';
            else if (seated && offer) message += ' · Your opponent requested a rematch.';
        } else {
            const who = seated ? `You’re ${colorName(model.seat)}` : 'Watching';
            message = `${who} · ${model.seat === match?.turn ? 'Your turn' : colorName(match?.turn) + ' to move'}`;
            if (chess?.isCheck()) message += ` · ${colorName(match.turn)} is in check`;
        }
        if (connection === 'ready' && seated && match && !match.result && model.disconnectedSeats?.length) {
            const away = colorName(model.disconnectedSeats[0]);
            message += model.mode === 'flex' ? ` · A computer is playing for ${away}.`
                : ` · Waiting for ${away}, link still works.`;
        }
        if (status.textContent !== message) status.textContent = message;
        const replayVisible = playAgain && !primary.hidden && primary.dataset.command === 'rematch';
        startRematch.hidden = !(!computerMatch && !replayVisible && connection === 'ready' && seated && match?.result && model.canStartRematch);
        startRematch.disabled = pending;
        for (const control of actions) {
            const active = seated && match && !match.result;
            const offer = active && !computerOpponent && match.drawOffer && match.drawOffer !== model.seat;
            const action = control.dataset.action;
            control.disabled = pending || connection !== 'ready';
            control.hidden = action === 'leave' ? !seated || !match
                : action === 'accept-draw' || action === 'decline-draw' ? !offer
                    : !active || action === 'offer-draw' && (computerOpponent || !!match.drawOffer) || action === 'claim-draw' && (model.seat !== match.turn || !availableClaims().length);
        }
        if (match && panel.open) { drawBoard(); drawClocks(); }
        $('[data-next-game]').hidden = !model?.upNext;
    }

    function availableClaims() {
        if (claimOptions) return claimOptions;
        const full = new Chess();
        for (const move of model.match.moves) full.move(move);
        const current = claimReason(full);
        claimOptions = current ? [{ reason: current }] : intendedClaims(full);
        return claimOptions;
    }

    function chooseClaim() {
        const claims = availableClaims();
        if (!claims.length) return;
        const entries = claims.map(({ san, reason, move }) => [
            san ? `${san} · ${reason}` : reason, () => send('claim-draw', move ? { move } : undefined)
        ]);
        showChoice('Claim a draw', claims[0].move
            ? 'Choose the move that qualifies for a draw.' : 'Confirm the draw based on the current position.', entries);
    }

    flex.addEventListener('click', () => send('open', { mode: 'flex' }));
    computerButton.addEventListener('click', () => send('open', { mode: 'computer' }));
    startRematch.addEventListener('click', () => send('start-rematch'));
    primary.addEventListener('click', () => {
        if (primary.dataset.command === 'retry') client.start(scope);
        else if (primary.dataset.command === 'open' && ['flex', 'computer'].includes(reopenMode)) {
            send('open', { mode: reopenMode });
        }
        else if (primary.dataset.command) send(primary.dataset.command);
    });
    for (const control of actions) control.addEventListener('click', () => {
        const action = control.dataset.action;
        if (action === 'claim-draw') chooseClaim();
        else if (action === 'resign') showChoice('Resign match?', 'Your opponent wins if you resign.', [['Resign', () => send('resign')]]);
        else if (action === 'leave') showChoice('Leave match?', model.mode === 'flex' && model.occupied.length > 1
            ? 'A computer takes your side and the match continues.' : 'This ends your match.', [['Leave match', () => send('leave')]]);
        else send(action);
    });
    $('[data-choice-cancel]').addEventListener('click', closeChoice);
    choice.addEventListener('close', () => { if (!choice.open) choiceContext = null; });
    boardHost.addEventListener('click', event => {
        const target = event.target.closest('[data-square]')?.dataset.square;
        if (!target || !isTurn()) return;
        if (selected && chess.moves({ square: selected, verbose: true }).some(option => option.to === target)) move(selected, target);
        else select(target);
    });
    boardHost.addEventListener('focusin', event => {
        if (!event.target.dataset.square) return;
        focused = event.target.dataset.square;
        for (const [name, button] of squares) button.tabIndex = name === focused ? 0 : -1;
    });
    boardHost.addEventListener('keydown', event => {
        if (!model?.match) return;
        if (event.key === 'Escape') { selected = null; draw(); return; }
        if (!directions[event.key]) return;
        event.preventDefault();
        const [x, y] = directions[event.key], sign = model.seat === 'b' ? -1 : 1;
        const file = Math.max(0, Math.min(7, files.indexOf(focused[0]) + x * sign));
        const rank = Math.max(1, Math.min(8, Number(focused[1]) + y * sign));
        squares.get(files[file] + rank)?.focus();
    });
    panel.addEventListener('toggle', () => {
        if (panel.open && scope) {
            client.start(scope);
        } else stop();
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
            stop(); scope = next;
            panel.hidden = !scope;
            panel.open = false;
            feedback.textContent = ''; draw();
        }
    };
}
