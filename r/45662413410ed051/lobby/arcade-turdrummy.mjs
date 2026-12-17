import { gameNightCue } from './game-night-audio.mjs';
import '/play/games/turdrummy-rules.js';
import { createGameNightMatchClient, matchConnectionErrors, matchHiddenText, matchUnavailableText } from './game-night-match-client.mjs';

const { analyzeHand } = globalThis.TurdRummyRules;
const suits = { S: ['♠', 'Spades'], H: ['♥', 'Hearts'], D: ['♦', 'Diamonds'], C: ['♣', 'Clubs'] };
const ranks = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const side = { a: 'Seat 1', b: 'Seat 2' };
const face = card => ranks[card.rank] + suits[card.suit][0];
const describe = card => ranks[card.rank] + ' of ' + suits[card.suit][1];
const red = card => card.suit === 'D' || card.suit === 'H';
const errors = {
    stale: 'The table changed. Check your hand.',
    'return-discard': 'Keep the card you took from discard this turn.',
    'wrong-turn': 'Wait for your turn.',
    'wrong-phase': 'Draw once, then choose a discard.',
    'knock-limit': 'Choose a discard that leaves 10 deadwood or less.',
    'not-gin': 'Gin requires zero deadwood after your discard.',
    'pile-empty': 'That pile is empty.',
    'storage-unavailable': 'The move was not confirmed. Try again.'
};
const markup = `
<summary>TurdRummy</summary>
<p class="small arcade-card-status" data-rummy-status role="status"></p>
<p class="small arcade-next-game" data-next-game hidden>Table full. You’re in line for the next open seat.</p>
<p class="small arcade-card-error" data-rummy-error role="status"></p>
<div class="arcade-card-actions">
    <button class="btn btn--small" type="button" data-rummy-main hidden></button>
    <button class="btn btn--small" type="button" data-rummy-flex hidden>Set up with computers</button>
    <button class="btn btn--small" type="button" data-rummy-start hidden></button>
    <button type="button" class="btn btn--small btn--ghost" data-start-rematch hidden>Start rematch now</button>
</div>
<div class="arcade-cards-court" data-card-table data-rummy-table hidden>
    <div class="arcade-card-score" aria-label="Match scores">
        <span data-rummy-score="a"><b></b><span class="sr-only"> · </span><small></small></span>
        <span data-rummy-score="b"><b></b><span class="sr-only"> · </span><small></small></span>
    </div>
    <div class="arcade-card-piles arcade-cards-piles">
        <div class="arcade-cards-pile" data-rummy-pile="stock">
            <span class="arcade-cards-pile-label" aria-hidden="true">Stock</span>
            <button class="btn btn--small arcade-cards-stock" type="button" data-rummy-action="draw-stock">Draw stock</button>
        </div>
        <div class="arcade-cards-pile" data-rummy-pile="discard">
            <span class="arcade-cards-pile-label" aria-hidden="true">Discard</span>
            <button class="btn btn--small btn--ghost arcade-cards-discard-action" type="button" data-rummy-action="draw-discard"><span data-rummy-discard-label>Take discard</span> <b class="arcade-cards-pile-face" data-rummy-discard-face aria-hidden="true" hidden></b></button>
        </div>
    </div>
    <div class="small arcade-card-hand-label arcade-card-actions" data-rummy-hand-label>
        <span data-rummy-hand-caption></span>
        <strong data-rummy-deadwood hidden></strong>
        <select data-rummy-sort aria-label="Sort hand" hidden>
            <option value="suit">Sort by suit</option>
            <option value="rank">Sort by rank</option>
        </select>
    </div>
    <div class="arcade-card-hand" aria-label="Your hand" role="group" tabindex="-1" data-rummy-hand></div>
    <div class="arcade-card-actions">
        <button class="btn btn--small" type="button" data-rummy-action="discard">Discard</button>
        <button class="btn btn--small btn--ghost" type="button" data-rummy-action="knock">Knock</button>
        <button class="btn btn--small btn--ghost" type="button" data-rummy-action="gin">Gin</button>
    </div>
    <div class="arcade-card-actions">
        <button class="btn btn--small btn--ghost" type="button" data-rummy-action="resign">Resign</button>
        <button class="btn btn--small btn--ghost" type="button" data-rummy-action="leave">Leave table</button>
    </div>
</div>
<dialog class="sheet" aria-labelledby="rummy-confirm-title" data-rummy-confirm>
    <h3 id="rummy-confirm-title"></h3>
    <p class="small" data-rummy-confirm-text></p>
    <div class="arcade-card-actions">
        <button class="btn btn--small" type="button" data-rummy-confirm-yes>Confirm</button>
        <button class="btn btn--small btn--ghost" type="button" data-rummy-confirm-no>Cancel</button>
    </div>
</dialog>`;

export function mountArcadeTurdRummy(container, onMatch) {
    const panel = container.ownerDocument.createElement('details');
    const document = panel.ownerDocument;
    panel.className = 'arcade-card-table arcade-rummy';
    panel.hidden = true;
    panel.innerHTML = markup;
    container.append(panel);
    const $ = selector => panel.querySelector(selector);
    const status = $('[data-rummy-status]'), error = $('[data-rummy-error]'), main = $('[data-rummy-main]');
    const flex = $('[data-rummy-flex]'), start = $('[data-rummy-start]');
    const hand = $('[data-rummy-hand]'), table = $('[data-rummy-table]'), confirm = $('[data-rummy-confirm]');
    const handLabel = $('[data-rummy-hand-label]'), sort = $('[data-rummy-sort]');
    const actions = [...panel.querySelectorAll('[data-rummy-action]')];
    let scope = null, model = null, canOpen = false, flexible = false, savedMode, connection = 'connecting', connectionError;
    let selected = null, pending = false, timer, confirmation = null;

    function clearPending() { clearTimeout(timer); pending = false; }
    function closeConfirmation() {
        confirmation = null;
        if (confirm.open) confirm.close();
    }
    function clearChoice() {
        selected = null;
        closeConfirmation();
    }

    const client = createGameNightMatchClient({
        panel,
        setupStatus: status,
        onMatch,
        prefix: '/beta/arcade-turdrummy',
        onStatus(value, reason) {
            connection = value;
            connectionError = reason;
            if (reason && reason !== 'rate-limited') {
                model = null;
                clearChoice();
            } else closeConfirmation();
            clearPending();
            draw();
        },
        onState({ state, canOpen: host, flexible: supportsFlexible, reopenMode }) {
            if (state && (state.game !== 'turdrummy' || state.version !== 1)) return;
            const match = state?.match, previous = model?.match;
            const revealing = match && (!previous || model.id !== state.id);
            const showingOutcome = panel.open && ((match?.result && !previous?.result) || (match?.roundResult && !previous?.roundResult));
            const focused = document.activeElement;
            const focusInTable = showingOutcome && panel.contains(focused);
            if (model?.id !== state?.id || previous?.revision !== match?.revision) {
                clearChoice();
                error.textContent = '';
            }
            if (connection === 'ready' && state?.seat && state.match && state.match.id === model?.match?.id
                && state.match.revision !== model.match.revision) gameNightCue(state.match.phase === 'discard' ? 'rummy.drawStock' : 'rummy.discard');
            model = state;
            canOpen = host;
            flexible = supportsFlexible === true;
            savedMode = reopenMode;
            connection = 'ready';
            connectionError = undefined;
            clearPending();
            draw();
            if (revealing || showingOutcome && (focusInTable || focused === document.body)) container.scrollTop = 0;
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
        if (connection !== 'ready' || pending || !client.send({ action, id: model?.id, revision: model?.match?.revision, ...fields })) return;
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

    function reset() {
        client.stop();
        model = null;
        canOpen = false;
        connection = 'connecting';
        connectionError = undefined;
        error.textContent = '';
        clearChoice();
        clearPending();
        draw();
    }

    function showHand(cards, canSelect, blocked, drawn, meldNames) {
        const focused = document.activeElement?.dataset.rummyCard;
        const old = new Map([...hand.children].map(button => [button.dataset.rummyCard, button]));
        const next = cards.map(card => {
            const key = String(card.id);
            const button = old.get(key) || document.createElement('button');
            button.type = 'button';
            button.dataset.rummyCard = key;
            button.dataset.suitMark = suits[card.suit][0];
            button.dataset.red = String(red(card));
            const newlyDrawn = card.id === drawn;
            const held = card.id === blocked;
            const meld = meldNames.get(card.id);
            const description = meld || 'Deadwood';
            button.toggleAttribute('data-meld', !!meld);
            button.dataset.drawn = String(newlyDrawn);
            button.toggleAttribute('data-held-discard', held);
            button.setAttribute('aria-description', newlyDrawn && !held ? description + ' · Newly drawn' : description);
            button.setAttribute('aria-label', describe(card) + (held ? ' · taken from discard' : ''));
            button.setAttribute('aria-pressed', String(selected === card.id));
            button.disabled = pending || !canSelect || held;
            if (!old.has(key)) {
                const meldTag = document.createElement('span');
                meldTag.className = 'rummy-meld-tag';
                meldTag.setAttribute('aria-hidden', 'true');
                const index = document.createElement('b');
                index.textContent = face(card);
                const drawTag = document.createElement('span');
                drawTag.className = 'rummy-draw-tag';
                drawTag.setAttribute('aria-hidden', 'true');
                button.append(meldTag, index, drawTag);
            }
            button.firstElementChild.textContent = meld || '';
            button.lastElementChild.textContent = newlyDrawn ? (held ? 'Held' : 'New') : '';
            return button;
        });
        if (next.length !== old.size || next.some((button, index) => hand.children[index] !== button)) {
            hand.replaceChildren(...next);
            if (focused) (next.find(button => button.dataset.rummyCard === focused && !button.disabled) || hand).focus();
        }
    }

    const startRematch = $('[data-start-rematch]');

    function draw() {
        const seat = model?.seat, match = model?.match, flexMode = model?.mode === 'flex';
        status.toggleAttribute('data-arcade-result', connection === 'ready' && !!(match?.result || match?.roundResult));
        status.toggleAttribute('data-arcade-your-turn', connection === 'ready' && !!seat && !!match
            && !match.result && !match.roundResult && match.turn === seat);
        const away = model?.disconnectedSeats || [];
        const computer = value => flexMode && (match?.computerSeats?.includes(value) || away.includes(value));
        const name = value => {
            if (value === seat) return 'You';
            if (seat) return computer(value) ? 'Computer opponent' : 'Opponent';
            return side[value] + (computer(value) ? ' (computer)' : '');
        };
        let command = '', label = '', message = 'Connecting to the table…';
        if (connection === 'unavailable') {
            message = matchConnectionErrors[connectionError] || 'The table couldn’t reconnect. Try again from this room.';
            if (!connectionError || connectionError === 'rate-limited') { command = 'retry'; label = 'Reconnect table'; }
        } else if (connection !== 'ready') {
            if (match) message = seat ? 'Reconnecting to the table… Your hand is paused.' : 'Reconnecting to the table…';
        } else if (!model && client.matchUnavailable()) {
            message = matchUnavailableText;
        } else if (!model && client.matchOpen()) {
            message = matchHiddenText;
        } else if (!model) {
            message = canOpen ? (flexible ? 'Choose head-to-head or a flexible table that can fill in with a computer.'
                : 'Open a head-to-head table for this room.') : 'Waiting for the host to open a table.';
            if (canOpen) { command = 'open'; label = savedMode === 'flex' ? 'Reopen with computers' : 'Open Rummy table'; }
        } else if (model?.waiting) {
            message = flexMode ? (seat ? 'Start with a friend or let a computer fill the open seat.' : 'Join the host before the match starts.')
                : seat ? 'Waiting for an opponent.' : 'One seat is open.';
            if (!seat && !model.hasOpenSeat) message = 'No open seat right now.';
            command = seat ? 'leave' : model.hasOpenSeat ? 'join' : '';
            label = seat ? (flexMode && seat === 'b' ? 'Release seat' : 'Close empty table') : 'Join Rummy table';
        } else if (match?.result) {
            const result = match.result;
            message = `${name(result.winner)} won the match${result.reason === 'resigned' ? ' by resignation' : ''}.`;
            if (seat && model.rematch !== seat) {
                // Older duel views omit occupied because both seats are fixed.
                const ready = model.rematch && (model.occupied?.includes(model.rematch) ?? true) && !away.includes(model.rematch);
                command = 'rematch';
                label = match.computerSeats?.length ? 'Play again' : ready ? 'Accept Rummy rematch' : 'Request Rummy rematch';
            } else if (seat) message += ' Waiting for rematch acceptance.';
        } else if (match?.roundResult) {
            const result = match.roundResult;
            const titles = { gin: 'Gin', knock: 'Knock', undercut: 'Undercut' };
            message = `${titles[result.kind]} · ${name(result.winner)} +${result.points} · Deadwood ${result.knockerDeadwood}–${result.defenderDeadwood}`;
            if (result.laidOff) message += ` · ${result.laidOff} laid off`;
            if (seat) { command = 'next-round'; label = 'Next round'; }
        } else if (match) {
            const turn = match.turn === seat ? (match.phase === 'draw' ? 'Draw a card' : 'Choose your discard') : name(match.turn) + ' to play';
            message = `Round ${match.round} · ${turn}`;
        }
        if (connection === 'ready' && seat && match && !match.result && away.length) {
            const missing = away.map(value => side[value]).join(', ');
            message += flexMode ? ` · A computer is playing for ${missing}. Their seat is saved.`
                : ` · Waiting for ${missing}, link still works.`;
        }
        if (status.textContent !== message) status.textContent = message;
        startRematch.hidden = !(connection === 'ready' && seat && match?.result && model.canStartRematch && !match.computerSeats?.length);
        startRematch.disabled = !!pending;
        flex.hidden = command !== 'open' || !flexible || !!savedMode;
        flex.disabled = pending;
        start.hidden = !(connection === 'ready' && flexMode && model.canStart && canOpen);
        start.disabled = pending;
        if (!start.hidden) start.textContent = model.occupied.length === 1 ? 'Play the computer' : 'Start match';
        $('[data-next-game]').hidden = !model?.upNext;
        main.hidden = !command;
        main.textContent = label;
        main.dataset.command = command;
        main.disabled = pending;
        const settled = Boolean(match?.result || match?.roundResult);
        table.hidden = !match;
        table.toggleAttribute('data-match-over', Boolean(match?.result));
        if (!match) { showHand([], false); return; }
        for (const player of ['a', 'b']) {
            const score = $(`[data-rummy-score="${player}"]`);
            score.firstElementChild.textContent = name(player);
            score.lastElementChild.textContent = `${match.score[player]}/${match.target} pts · ${match.counts[player]} cards`;
            score.dataset.active = String(!match.roundResult && !match.result && match.turn === player);
        }

        const active = !!seat && !match.roundResult && !match.result;
        const canSelect = active && seat === match.turn && match.phase === 'discard';
        table.dataset.stage = connection === 'ready' && !pending && active && seat === match.turn ? match.phase : 'wait';
        const analysis = seat && match.hand.length ? analyzeHand(match.hand) : null;
        const meldNames = new Map();
        for (const meld of analysis?.melds ?? []) {
            for (const card of meld.cards) meldNames.set(card.id, meld.type === 'set' ? 'Set' : 'Run');
        }
        const afterDiscard = canSelect && selected !== null ? analyzeHand(match.hand.filter(card => card.id !== selected)).deadwoodScore : null;
        const deadwood = $('[data-rummy-deadwood]');
        handLabel.hidden = settled && (!seat || !match.hand.length);
        sort.hidden = !active || !match.hand.length;
        $('[data-rummy-hand-caption]').textContent = seat
            ? (settled ? 'Final hand' : 'Your hand') + ' · ' + match.hand.length + ' cards'
            : 'Watching · hands are private';
        const deadwoodLabel = match.roundResult?.laidOff && match.roundResult.knocker !== seat
            ? ' deadwood before layoffs' : ' deadwood';
        deadwood.hidden = !analysis;
        deadwood.textContent = analysis ? (afterDiscard === null
            ? analysis.deadwoodScore + deadwoodLabel
            : afterDiscard + ' deadwood after discard') : '';
        const legal = {
            'draw-stock': match.canDrawStock, 'draw-discard': match.canTakeDiscard,
            discard: afterDiscard !== null, knock: afterDiscard !== null && afterDiscard <= match.knockLimit, gin: afterDiscard === 0,
            resign: !match.result, leave: true
        };
        table.toggleAttribute('data-rummy-discard-ready', connection === 'ready' && !pending && legal.discard);
        const finish = connection === 'ready' && !pending && (legal.gin ? 'Gin' : legal.knock ? 'Knock' : '');
        if (finish) deadwood.textContent += ' · ' + finish;
        deadwood.toggleAttribute('data-finish', !!finish);
        for (const button of actions) {
            const action = button.dataset.rummyAction;
            const pile = action === 'draw-stock' || action === 'draw-discard';
            button.hidden = !pile && (!seat || (action === 'resign' ? !active : action !== 'leave' && !canSelect));
            button.disabled = connection !== 'ready' || pending || !legal[action];
            if (action === 'draw-stock') button.textContent = `${match.canDrawStock ? 'Draw stock' : 'Stock'} · ${match.stockCount}`;
            if (action === 'draw-discard') {
                button.querySelector('[data-rummy-discard-label]').textContent = match.top ? (match.canTakeDiscard ? 'Take' : 'Discard') : 'Discard pile empty';
                const card = button.querySelector('[data-rummy-discard-face]');
                card.hidden = !match.top;
                card.textContent = match.top ? face(match.top) : '';
                card.dataset.red = String(!!match.top && red(match.top));
                card.dataset.suitMark = match.top ? suits[match.top.suit][0] : '';
                button.setAttribute('aria-label', match.top ? `${match.canTakeDiscard ? 'Take' : 'Discard'} ${describe(match.top)}` : 'Discard pile empty');
            }
        }
        const cards = sort.value === 'rank'
            ? [...match.hand].sort((left, right) => left.rank - right.rank || left.id - right.id)
            : match.hand;
        showHand(seat ? cards : [], connection === 'ready' && canSelect, match.blocked, match.drawn, meldNames);
    }

    sort.addEventListener('change', draw);
    hand.addEventListener('click', event => {
        const button = event.target.closest('[data-rummy-card]');
        if (!button || button.disabled) return;
        const card = Number(button.dataset.rummyCard);
        selected = selected === card ? null : card;
        draw();
    });
    flex.addEventListener('click', () => send('open', { mode: 'flex' }));
    start.addEventListener('click', () => send('start'));
    startRematch.addEventListener('click', () => send('start-rematch'));
    main.addEventListener('click', () => {
        if (main.dataset.command === 'retry') client.start(scope);
        else if (main.dataset.command === 'open' && savedMode === 'flex') send('open', { mode: 'flex' });
        else if (main.dataset.command) send(main.dataset.command);
    });
    for (const button of actions) button.addEventListener('click', () => {
        const action = button.dataset.rummyAction;
        if (['discard', 'knock', 'gin'].includes(action)) { send(action, { card: selected }); return; }
        if (!['resign', 'leave'].includes(action)) { send(action); return; }
        confirmation = action;
        $('[data-rummy-confirm-yes]').textContent = button.textContent;
        $('#rummy-confirm-title').textContent = action === 'resign' ? 'Resign this match?' : 'Leave this table?';
        $('[data-rummy-confirm-text]').textContent = action === 'resign'
            ? 'Your opponent wins if you resign.'
            : model?.mode === 'flex' && model.occupied.length > 1 ? 'A computer takes your seat and the match continues.'
            : 'Leaving closes this table for both players.';
        confirm.showModal();
    });
    $('[data-rummy-confirm-yes]').addEventListener('click', () => {
        const action = confirmation;
        clearChoice();
        if (action) send(action);
    });
    $('[data-rummy-confirm-no]').addEventListener('click', closeConfirmation);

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
