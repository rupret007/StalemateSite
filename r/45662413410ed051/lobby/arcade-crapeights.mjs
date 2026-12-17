import { gameNightCue } from './game-night-audio.mjs';
import { canReplayWithComputers, createGameNightMatchClient, matchConnectionErrors, matchHiddenText, matchUnavailableText } from './game-night-match-client.mjs';

const suits = { S: ['♠', 'Spades'], H: ['♥', 'Hearts'], D: ['♦', 'Diamonds'], C: ['♣', 'Clubs'] };
const side = { a: 'Seat 1', b: 'Seat 2', c: 'Seat 3', d: 'Seat 4' };
const special = { '2': 'Draw two', '8': 'Wild', J: 'Skip', Q: 'Reverse' };
const describe = card => `${card.rank} of ${suits[card.suit][1]}`;
const face = card => `${card.rank}${suits[card.suit][0]}`;
const errors = {
    stale: 'The table changed. Check your hand and try again.',
    'wrong-turn': 'Wait for your turn.',
    'illegal-card': 'That card does not match the discard.',
    'choose-suit': 'Choose a suit for the eight.',
    'storage-unavailable': 'The move was not confirmed. Try again.',
    'seat-unavailable': 'That seat has already been taken.'
};
const markup = `
<summary>Crappy Eights</summary>
<p class="small arcade-card-status" data-eights-status role="status"></p>
<p class="small arcade-next-game" data-next-game hidden>Table full. You’re in line for the next open seat.</p>
<p class="small arcade-card-error" data-eights-error role="status"></p>
<div class="arcade-card-actions">
    <button class="btn btn--small" type="button" data-eights-main hidden></button>
    <button class="btn btn--small" type="button" data-eights-flex hidden>Set up four seats</button>
    <button class="btn btn--small" type="button" data-eights-start hidden></button>
    <button type="button" class="btn btn--small btn--ghost" data-start-rematch hidden>Start rematch now</button>
</div>
<div class="arcade-card-actions" data-eights-open-seats hidden></div>
<div class="arcade-cards-court" data-eights-table data-card-table hidden>
    <div class="arcade-card-score" aria-label="Match scores">
        <span data-eights-score="a"><b></b><span class="sr-only"> · </span><small></small></span>
        <span data-eights-score="b"><b></b><span class="sr-only"> · </span><small></small></span>
        <span data-eights-score="c" hidden><b></b><span class="sr-only"> · </span><small></small></span>
        <span data-eights-score="d" hidden><b></b><span class="sr-only"> · </span><small></small></span>
    </div>
    <div class="arcade-card-piles arcade-cards-piles">
        <div class="arcade-cards-pile">
            <span class="arcade-cards-pile-label" aria-hidden="true">Discard</span>
            <div class="arcade-card-discard" aria-label="Discard" data-eights-discard><b class="arcade-cards-pile-face" data-eights-top></b><span data-eights-suit><span data-eights-call-label hidden></span> <span data-eights-match-label></span></span></div>
        </div>
        <div class="arcade-cards-pile">
            <span class="arcade-cards-pile-label" aria-hidden="true">Stock</span>
            <div class="arcade-cards-draw-actions"><button class="btn btn--small arcade-cards-stock" type="button" data-eights-action="draw">Draw</button><button class="btn btn--small btn--ghost" type="button" data-eights-action="pass" hidden>Pass</button></div>
            <span class="arcade-cards-stock-count" data-eights-stock-count hidden></span>
        </div>
    </div>
    <fieldset data-eights-choose hidden>
        <legend>Choose the suit for your eight</legend>
        <div class="arcade-card-actions" data-eights-suits></div>
    </fieldset>
    <p class="small arcade-card-hand-label" data-eights-hand-label></p>
    <div class="arcade-card-hand" aria-label="Your hand" role="group" data-eights-hand></div>
    <div class="arcade-card-actions">
        <button class="btn btn--small btn--ghost" type="button" data-eights-action="resign" hidden>Resign</button>
        <button class="btn btn--small btn--ghost" type="button" data-eights-action="leave" hidden>Leave table</button>
    </div>
</div>
<dialog class="sheet" aria-labelledby="eights-confirm-title" data-eights-confirm>
    <h3 id="eights-confirm-title"></h3>
    <p class="small" data-eights-confirm-text></p>
    <div class="arcade-card-actions">
        <button class="btn btn--small" type="button" data-eights-confirm-yes>Confirm</button>
        <button class="btn btn--small btn--ghost" type="button" data-eights-confirm-no>Cancel</button>
    </div>
</dialog>`;

export function mountArcadeCrapeights(container, onMatch) {
    const document = container.ownerDocument;
    const panel = document.createElement('details');
    panel.className = 'arcade-card-table arcade-eights';
    panel.hidden = true;
    panel.innerHTML = markup;
    container.append(panel);
    const $ = selector => panel.querySelector(selector);
    const status = $('[data-eights-status]'), error = $('[data-eights-error]');
    const main = $('[data-eights-main]'), flex = $('[data-eights-flex]'), start = $('[data-eights-start]'), openSeats = $('[data-eights-open-seats]');
    const table = $('[data-eights-table]'), hand = $('[data-eights-hand]');
    const choose = $('[data-eights-choose]'), suitControls = $('[data-eights-suits]'), confirm = $('[data-eights-confirm]');
    const actions = [...panel.querySelectorAll('[data-eights-action]')];
    let scope = null, model = null, canOpen = false, flexible = false, savedMode, computerTimer, phase = 'connecting', pending = false, timer;
    let selected = null, confirmation = null, connectionError;

    function clearPending() { clearTimeout(timer); pending = false; }
    function closeConfirmation() {
        confirmation = null;
        if (confirm.open) confirm.close();
    }
    function closeChoices() {
        selected = null;
        closeConfirmation();
    }
    function reset() {
        client.stop();
        clearPending();
        closeChoices();
        model = null;
        canOpen = false; flexible = false; savedMode = undefined;
        phase = 'connecting';
        connectionError = undefined;
        error.textContent = '';
        draw();
    }

    const client = createGameNightMatchClient({
        panel,
        setupStatus: status,
        onMatch,
        prefix: '/beta/arcade-crapeights',
        onStatus(next, reason) {
            phase = next;
            connectionError = reason;
            if (reason && reason !== 'rate-limited') model = null;
            clearPending();
            closeChoices();
            draw();
        },
        onState({ state, canOpen: host, flexible: supportsFlexible, reopenMode }) {
            if (state && (state.game !== 'crapeights' || state.version !== 1)) return;
            const match = state?.match, previous = model?.match;
            const showingTable = match && (!previous || model.id !== state.id);
            const showingOutcome = panel.open && ((match?.result && !previous?.result) || (match?.roundResult && !previous?.roundResult));
            const focused = document.activeElement;
            const focusInTable = showingOutcome && panel.contains(focused);
            if (model?.id !== state?.id || previous?.revision !== match?.revision) closeChoices();
            if (phase === 'ready' && state?.seat && match && match.id === previous?.id
                && match.revision !== previous.revision) gameNightCue(match.action?.kind === 'draw' ? 'eights.draw' : 'eights.play');
            phase = 'ready';
            connectionError = undefined;
            model = state;
            canOpen = host;
            flexible = supportsFlexible === true;
            savedMode = reopenMode;
            clearPending();
            draw();
            if (showingTable || showingOutcome && (focusInTable || focused === document.body)) container.scrollTop = 0;
            if (focusInTable && !main.hidden && !main.disabled &&
                (document.activeElement !== focused || focused.matches(':disabled') || focused.closest('[hidden]'))) main.focus({ preventScroll: true });
        },
        onError(reason) {
            clearPending();
            error.textContent = errors[reason] || 'That action is unavailable right now.';
            draw();
        }
    });

    function send(action, fields = {}) {
        if (phase !== 'ready' || pending || !client.send({ action, id: model?.id, revision: model?.match?.revision, ...fields })) return;
        pending = true;
        error.textContent = '';
        timer = setTimeout(() => {
            pending = false;
            error.textContent = 'Checking the table…';
            client.send({ action: 'sync' });
            draw();
        }, 6000);
        draw();
    }

    function showHand(match) {
        const focused = document.activeElement?.dataset.eightsCard;
        const old = new Map([...hand.children].map(button => [button.dataset.eightsCard, button]));
        const next = (match?.hand || []).map(card => {
            const key = String(card.id);
            const button = old.get(key) || document.createElement('button');
            button.type = 'button';
            button.dataset.eightsCard = key;
            button.dataset.suitMark = suits[card.suit][0];
            button.dataset.red = String(['H', 'D'].includes(card.suit));
            button.toggleAttribute('data-special-card', Boolean(special[card.rank]));
            button.toggleAttribute('data-wild-card', card.rank === '8');
            button.toggleAttribute('data-wild-choice', selected === card.id);
            button.setAttribute('aria-label', `${describe(card)}${special[card.rank] ? ' · ' + special[card.rank] : ''}`);
            if (!old.has(key)) {
                const rank = document.createElement('b'), effect = document.createElement('span');
                rank.textContent = face(card);
                effect.textContent = special[card.rank] || suits[card.suit][1];
                button.append(rank, effect);
            }
            button.disabled = phase !== 'ready' || pending || selected !== null || !card.playable;
            // On your own turn, mark cards that do not match so they read as unavailable by shape, not only tint.
            const yourTurn = !!match && match.turn === model?.seat && !match.result && !match.roundResult;
            button.toggleAttribute('data-cannot-play', yourTurn && !card.playable);
            button.toggleAttribute('data-legal-play', !button.disabled);
            return button;
        });
        if (next.length !== old.size || next.some((button, index) => hand.children[index] !== button)) {
            hand.replaceChildren(...next);
            next.find(button => button.dataset.eightsCard === focused && !button.disabled)?.focus();
        }
    }

    function seatName(seat) {
        if (seat === model.seat) return 'You';
        const computer = model.mode === 'flex' &&
            (model.match?.computerSeats?.includes(seat) || model.disconnectedSeats?.includes(seat));
        return side[seat] + (computer ? ' (computer)' : '');
    }

    function message(match) {
        const win = seat => seatName(seat) + ' won';
        if (match.result) return `${win(match.result.winner)} the match${match.result.reason === 'resigned' ? ' by resignation' : ''}.`;
        if (match.roundResult) return match.roundResult.winner
            ? `${win(match.roundResult.winner)} round ${match.round} for ${match.roundResult.points} points.`
            : 'No cards left to draw. Round tied.';
        const turn = match.turn === model.seat ? 'Your turn' : seatName(match.turn) + ' to play';
        const action = match.action;
        const last = action?.kind === 'draw-two' ? ` · ${seatName(action.seat)} +${action.count} cards`
            : action?.kind === 'skip' ? ` · ${seatName(action.seat)} skipped` : '';
        return `Round ${match.round} · ${turn}${last}`;
    }

    const startRematch = $('[data-start-rematch]');

    function draw() {
        clearTimeout(computerTimer);
        const match = model?.match, seated = !!model?.seat, four = model?.mode === 'flex';
        const replayWithComputers = canReplayWithComputers(model);
        status.toggleAttribute('data-arcade-your-turn', phase === 'ready' && seated && !!match
            && !match.result && !match.roundResult && match.turn === model.seat);
        const occupied = model?.occupied ?? [];
        const away = model?.disconnectedSeats ?? [];
        const connected = phase === 'ready';
        status.toggleAttribute('data-arcade-result', connected && !!(match?.result || match?.roundResult));
        if (connected && four && seated && !pending && match && !match.result && !match.roundResult &&
            (match.computerSeats.includes(match.turn) || away.includes(match.turn))) {
            computerTimer = setTimeout(() => client.send({ action: 'sync' }), 500);
        }
        let command = '', label = '';
        if (phase === 'unavailable') {
            status.textContent = matchConnectionErrors[connectionError] || 'The table couldn’t reconnect. Try again from this room.';
            if (!connectionError || connectionError === 'rate-limited') { command = 'retry'; label = 'Reconnect table'; }
        } else if (phase !== 'ready') {
            status.textContent = match && seated ? 'Reconnecting to the table… Your hand is paused.'
                : phase === 'reconnecting' ? 'Reconnecting to the table…' : 'Connecting to the table…';
        } else if (!model && client.matchUnavailable()) {
            status.textContent = matchUnavailableText;
        } else if (!model && client.matchOpen()) {
            status.textContent = matchHiddenText;
        } else if (!model) {
            status.textContent = canOpen ? (flexible ? 'Choose head-to-head or a four-seat table with computers in the empty seats.'
                : 'Open a head-to-head table for this room.') : 'Waiting for the host to open a table.';
            if (canOpen) { command = 'open'; label = savedMode === 'flex' ? 'Reopen four seats' : 'Open Eights table'; }
        } else if (model.waiting) {
            status.textContent = four ? `${occupied.length}/4 people seated. Computers fill empty seats when the host starts.`
                : seated ? 'Waiting for an opponent.' : 'One seat is open.';
            if (!seated && model.hasOpenSeat === false) status.textContent = 'No open seats right now.';
            else if (!four && !seated) { command = 'join'; label = 'Join Eights table'; }
            if (seated) { command = 'leave'; label = four ? (model.seat === 'a' ? 'Close table' : 'Release seat') : 'Close empty table'; }
        } else if (match) {
            status.textContent = message(match);
            if (match.result && seated) {
                const votes = model.rematchVotes ?? (model.rematch ? [model.rematch] : []);
                // Older duel views omit occupied because both seats are fixed.
                const ready = votes.some(seat => (model.occupied?.includes(seat) ?? true) && !away.includes(seat));
                command = votes.includes(model.seat) ? '' : 'rematch';
                label = replayWithComputers ? 'Play again' : ready ? 'Accept Eights rematch' : 'Request Eights rematch';
                if (!command && !replayWithComputers) status.textContent += ' Waiting for rematch acceptance.';
            } else if (match.roundResult && seated) { command = 'next-round'; label = 'Next round'; }
        }
        startRematch.hidden = !(phase === 'ready' && seated && match?.result && model.canStartRematch)
            || replayWithComputers && command === 'rematch';
        startRematch.disabled = !!pending;
        if (phase === 'ready' && seated && match && !match.result && away.length) {
            const missing = away.map(value => side[value]).join(', ');
            status.textContent += four ? ` · Computers are playing for ${missing}. Their seats are saved.`
                : ` · Waiting for ${missing}, link still works.`;
        }
        flex.hidden = command !== 'open' || !flexible || !!savedMode;
        flex.disabled = pending;
        start.hidden = !(connected && four && model.canStart && canOpen);
        start.disabled = pending;
        if (!start.hidden) {
            const empty = Object.keys(side).length - occupied.length;
            start.textContent = empty ? `Start with ${empty} computer${empty === 1 ? '' : 's'}` : 'Start match';
        }
        const joinableSeats = model?.joinableSeats;
        openSeats.hidden = !connected || !four || !model.waiting || seated || model.watchOnly
            || model.hasOpenSeat === false || joinableSeats?.length === 0;
        for (const button of openSeats.children) {
            const seat = button.dataset.seat;
            button.hidden = joinableSeats ? !joinableSeats.includes(seat) : occupied.includes(seat);
            button.disabled = pending;
        }
        main.hidden = !command;
        main.textContent = label;
        main.dataset.command = command;
        main.disabled = pending;
        table.hidden = !match;
        table.toggleAttribute('data-match-over', Boolean(match?.result));
        $('[data-next-game]').hidden = !model?.upNext;
        choose.hidden = selected === null || !match;
        if (!match) { showHand(null); return; }
        for (const seat of Object.keys(side)) {
            const score = $(`[data-eights-score="${seat}"]`);
            score.hidden = !Object.hasOwn(match.score, seat);
            if (!score.hidden) {
                score.firstElementChild.textContent = seatName(seat);
                score.lastElementChild.textContent = `${match.score[seat]}/${match.target} pts · ${match.counts[seat]} cards`;
                score.dataset.active = String(!match.roundResult && !match.result && match.turn === seat);
            }
        }
        const top = $('[data-eights-top]');
        top.textContent = face(match.top);
        top.setAttribute('aria-label', describe(match.top));
        top.dataset.red = String(['H', 'D'].includes(match.top.suit));
        top.dataset.suitMark = suits[match.top.suit][0];
        const discard = $('[data-eights-discard]');
        discard.dataset.activeSuit = suits[match.activeSuit][0];
        discard.toggleAttribute('data-wild-suit', match.top.rank === '8');
        const call = match.top.rank === '8' ? 'wild' : match.action?.kind || 'match';
        const suitName = suits[match.activeSuit][1];
        discard.dataset.eightsCall = call;
        const callLabel = call === 'wild' ? 'Wild suit' : call === 'skip' ? 'Skip' : call === 'draw-two' ? `Draw ${match.action.count}` : '';
        const callText = $('[data-eights-call-label]');
        callText.textContent = callLabel;
        callText.hidden = !callLabel;
        $('[data-eights-match-label]').textContent = `${callLabel ? '' : 'Match '}${suitName} or ${match.top.rank}`;
        const yourTurn = connected && !pending && seated && match.turn === model.seat;
        table.dataset.eightsMode = match.result || match.roundResult ? 'over' : !yourTurn ? 'wait'
            : selected !== null ? 'wild' : match.canPass ? 'pass' : match.hand.some(card => card.playable) ? 'match' : 'draw';
        const stock = $('[data-eights-stock-count]');
        const choices = yourTurn && selected === null && !match.result && !match.roundResult
            ? match.hand.filter(card => card.playable).length : 0;
        stock.hidden = seated && !match.roundResult && !match.result;
        stock.textContent = match.deckCount + (match.deckCount === 1 ? ' card' : ' cards');
        $('[data-eights-hand-label]').textContent = seated
            ? `Your hand · ${match.hand.length} cards${choices ? ' · ' + choices + ' playable' : ''}`
            : 'Watching · hands are private';
        for (const button of actions) {
            const action = button.dataset.eightsAction;
            button.hidden = action === 'draw' ? !seated || !!match.roundResult || !!match.result
                : action === 'pass' ? !match.canPass
                    : !seated || action === 'resign' && (four || !!match.result);
            const pileAction = action === 'draw' || action === 'pass';
            button.disabled = phase !== 'ready' || pending || (pileAction && selected !== null)
                || (action === 'draw' && !match.canDraw);
            if (action === 'draw') button.textContent = `Draw · ${match.deckCount}`;
        }
        showHand(match);
    }

    for (const [suit, [symbol, label]] of Object.entries(suits)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn--small';
        button.dataset.eightsSuitChoice = suit;
        const glyph = document.createElement('span');
        glyph.className = 'eights-suit-glyph';
        glyph.setAttribute('aria-hidden', 'true');
        glyph.textContent = symbol;
        button.setAttribute('aria-label', `${symbol} ${label}`);
        button.append(glyph, label);
        button.addEventListener('click', () => {
            if (selected === null) return;
            const card = selected;
            selected = null;
            send('play', { card, suit });
        });
        suitControls.append(button);
    }
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn--small btn--ghost';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => {
        const card = selected;
        selected = null;
        draw();
        hand.querySelector(`[data-eights-card="${card}"]`)?.focus();
    });
    suitControls.append(cancel);

    hand.addEventListener('click', event => {
        const button = event.target.closest('[data-eights-card]');
        if (!button || button.disabled) return;
        const card = model?.match?.hand.find(item => item.id === Number(button.dataset.eightsCard));
        if (!card) return;
        if (card.rank !== '8') send('play', { card: card.id });
        else {
            selected = card.id;
            draw();
            suitControls.firstElementChild.focus();
        }
    });
    for (const [seat, name] of Object.entries(side)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn--small';
        button.dataset.seat = seat;
        button.textContent = 'Join ' + name;
        button.addEventListener('click', () => send('join', { seat }));
        openSeats.append(button);
    }
    flex.addEventListener('click', () => send('open', { mode: 'flex' }));
    start.addEventListener('click', () => send('start'));
    startRematch.addEventListener('click', () => send('start-rematch'));
    main.addEventListener('click', () => {
        if (main.dataset.command === 'retry') client.start(scope);
        else if (main.dataset.command === 'open' && savedMode === 'flex') send('open', { mode: 'flex' });
        else if (main.dataset.command) send(main.dataset.command);
    });
    for (const button of actions) button.addEventListener('click', () => {
        const action = button.dataset.eightsAction;
        if (!['resign', 'leave'].includes(action)) { send(action); return; }
        confirmation = action;
        $('[data-eights-confirm-yes]').textContent = button.textContent;
        $('#eights-confirm-title').textContent = action === 'resign' ? 'Resign this match?' : 'Leave this table?';
        $('[data-eights-confirm-text]').textContent = action === 'resign'
            ? 'Your opponent wins if you resign.'
            : model?.mode === 'flex' && model.occupied.length > 1 ? 'A computer takes your seat and the match continues.'
            : model?.mode === 'flex' ? 'Leaving closes this table.' : 'Leaving closes this table for both players.';
        confirm.showModal();
    });
    $('[data-eights-confirm-yes]').addEventListener('click', () => {
        const action = confirmation;
        closeChoices();
        if (action) send(action);
    });
    $('[data-eights-confirm-no]').addEventListener('click', closeConfirmation);

    container.addEventListener('toggle', event => {
        if (event.target !== panel && event.target.open &&
            event.target.matches('.arcade-chess, .arcade-card-table')) panel.open = false;
    }, true);
    panel.addEventListener('toggle', () => {
        if (!panel.open || !scope) { reset(); return; }
        for (const details of container.querySelectorAll(':scope > details[open]')) if (details !== panel) details.open = false;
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
