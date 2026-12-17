import { isSoftHand } from '/play/games/cards.js';
import { gameNightCue } from './game-night-audio.mjs';
import { canReplayWithComputers, createGameNightMatchClient, matchConnectionErrors, matchHiddenText, matchUnavailableText } from './game-night-match-client.mjs';

const seats = ['one', 'two', 'three', 'four'];
const seatName = seat => 'Seat ' + (seats.indexOf(seat) + 1);
const suits = { S: ['♠', 'Spades'], H: ['♥', 'Hearts'], D: ['♦', 'Diamonds'], C: ['♣', 'Clubs'] };
const names = { win: 'Win', blackjack: 'Blackjack', push: 'Push', lose: 'Loss', bust: 'Bust', surrender: 'Surrendered' };
const errors = {
    'start-unavailable': 'The host can start once the seats are ready.',
    'seat-unavailable': 'Choose an open seat.',
    'invalid-wager': 'Choose a table stake you can cover.',
    'action-unavailable': 'That action is unavailable for your current hand.',
    stale: 'The table changed. Check the current turn and try again.',
    'storage-unavailable': 'The action was not confirmed. Try again.'
};
const markup = `
<summary>Crapjack 21</summary>
<p class="small arcade-card-status" data-jack-status role="status"></p>
<p class="small arcade-next-game" data-next-game hidden>Table full. You’re in line for the next open seat.</p>
<p class="small arcade-card-error" data-jack-error role="status"></p>
<div class="arcade-card-actions" data-jack-lobby>
    <button class="btn btn--small" type="button" data-jack-main hidden></button>
    <button class="btn btn--small" type="button" data-jack-flex hidden>Set up with computers</button>
    <button type="button" class="btn btn--small btn--ghost" data-start-rematch hidden>Start rematch now</button>
    <button class="btn btn--small btn--ghost" type="button" data-jack-lobby-leave hidden></button>
    <div class="arcade-card-actions" data-jack-seats hidden></div>
</div>
<div class="arcade-cards-court" data-card-table data-jack-table hidden>
    <p class="small arcade-card-hand-label" data-jack-bank></p>
    <div class="jack-dealer" aria-label="Dealer hand" data-jack-dealer></div>
    <div data-jack-hands></div>
    <div class="arcade-card-actions" data-jack-wager hidden>
        <label class="jack-wager-label" for="jack-chips"><span class="jack-stake-chip" aria-hidden="true" hidden></span>Play chips</label>
        <select id="jack-chips"></select>
        <button class="btn btn--small" type="button" data-jack-action="wager">Ready</button>
    </div>
    <div class="arcade-card-actions jack-controls">
        <button class="btn btn--small" type="button" data-jack-action="hit" hidden>Hit</button>
        <button class="btn btn--small" type="button" data-jack-action="stand" hidden>Stand</button>
        <button class="btn btn--small btn--ghost" type="button" data-jack-action="double" hidden>Double</button>
        <button class="btn btn--small btn--ghost" type="button" data-jack-action="split" hidden>Split</button>
        <button class="btn btn--small btn--ghost" type="button" data-jack-action="surrender" hidden>Surrender</button>
        <button class="btn btn--small" type="button" data-jack-action="cover" hidden>Insurance</button>
        <button class="btn btn--small btn--ghost" type="button" data-jack-action="skip-cover" hidden>Decline insurance</button>
        <button class="btn btn--small" type="button" data-jack-action="next-round" hidden>Next round</button>
        <button class="btn btn--small btn--ghost" type="button" data-jack-action="recharge" hidden>Refill play chips</button>
        <button class="btn btn--small btn--ghost" type="button" data-jack-action="finish" hidden>End session</button>
        <button class="btn btn--small btn--ghost" type="button" data-jack-action="leave" hidden>Leave table</button>
    </div>
    <ul class="jack-seats" aria-label="Table seats" data-jack-players></ul>
</div>
<dialog class="sheet" aria-labelledby="jack-confirm-title" data-jack-confirm>
    <h3 id="jack-confirm-title"></h3><p class="small" data-jack-confirm-text></p>
    <div class="arcade-card-actions">
        <button class="btn btn--small" type="button" data-jack-confirm-yes>Confirm</button>
        <button class="btn btn--small btn--ghost" type="button" data-jack-confirm-no>Cancel</button>
    </div>
</dialog>`;

function face(document, card) {
    const label = document.createElement('span');
    label.className = 'jack-face';
    if (card) label.dataset.suitMark = suits[card.suit][0];
    label.dataset.red = String(!!card && 'HD'.includes(card.suit));
    label.toggleAttribute('data-face-down', !card);
    label.textContent = card ? card.rank + suits[card.suit][0] : '?';
    label.setAttribute('aria-label', card ? card.rank + ' of ' + suits[card.suit][1] : 'Hidden dealer card');
    return label;
}

export function mountArcadeTurdJack(container, onMatch) {
    const document = container.ownerDocument, panel = document.createElement('details');
    panel.className = 'arcade-card-table arcade-jack';
    panel.hidden = true;
    panel.innerHTML = markup;
    container.append(panel);
    const $ = selector => panel.querySelector(selector);
    const status = $('[data-jack-status]'), feedback = $('[data-jack-error]'), main = $('[data-jack-main]');
    const flex = $('[data-jack-flex]');
    const table = $('[data-jack-table]'), seatsHost = $('[data-jack-seats]'), chips = $('#jack-chips'), confirm = $('[data-jack-confirm]');
    const controls = [...panel.querySelectorAll('[data-jack-action]')];
    let scope = null, model = null, canOpen = false, flexible = false, savedMode, connection = 'connecting', connectionError;
    let pending = false, timer, confirmation = '';
    let wagerRound;

    function clearPending() { clearTimeout(timer); pending = false; }
    function closeConfirmation() { confirmation = ''; if (confirm.open) confirm.close(); }
    const client = createGameNightMatchClient({
        panel,
        resultStatus: status,
        onMatch,
        prefix: '/beta/arcade-turdjack',
        onStatus(next, reason) {
            connection = next;
            connectionError = reason;
            if (reason && reason !== 'rate-limited') model = null;
            clearPending();
            closeConfirmation();
            draw();
        },
        onState({ state, canOpen: host, flexible: supportsFlexible, reopenMode }) {
            if (state && (state.game !== 'turdjack' || state.version !== 1)) return;
            const reveal = state?.match && (!model?.match || model.id !== state.id);
            if (state?.id !== model?.id || state?.match?.revision !== model?.match?.revision) {
                closeConfirmation();
                feedback.textContent = '';
            }
            if (connection === 'ready' && state?.seat && state.match && state.match.id === model?.match?.id
                && state.match.revision !== model.match.revision) gameNightCue(state.match.phase === 'wager' ? 'jack.chip' : 'jack.card');
            model = state;
            canOpen = host;
            flexible = supportsFlexible === true;
            savedMode = reopenMode;
            connection = 'ready';
            connectionError = undefined;
            clearPending();
            draw();
            if (reveal) container.scrollTop = 0;
        },
        onError(reason) {
            clearPending();
            feedback.textContent = errors[reason] || 'The table could not confirm that action.';
            draw();
        }
    });
    function send(action, fields = {}) {
        if (connection !== 'ready' || pending || !client.send({ action, id: model?.id, revision: model?.match?.revision, ...fields })) return;
        pending = true;
        feedback.textContent = '';
        timer = setTimeout(() => {
            pending = false;
            feedback.textContent = 'Checking the table…';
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
        feedback.textContent = '';
        clearPending();
        closeConfirmation();
        draw();
    }

    const seatButtons = seats.map(seat => {
        const button = document.createElement('button');
        button.className = 'btn btn--small btn--ghost';
        button.type = 'button';
        button.textContent = 'Join ' + seatName(seat);
        button.addEventListener('click', () => send('join', { seat }));
        seatsHost.append(button);
        return button;
    });

    function playerName(position) {
        const computer = model.mode === 'flex' &&
            (model.match?.computerSeats?.includes(position) || model.disconnectedSeats?.includes(position));
        return seatName(position) + (computer ? ' (computer)' : '');
    }

    const wagerChip = $('.jack-stake-chip');
    function updateWagerChip() {
        wagerChip.dataset.stake = chips.value;
        wagerChip.hidden = !Number(chips.value);
    }

    chips.addEventListener('change', updateWagerChip);

    function renderMatch(match, seat) {
        table.dataset.phase = match.phase;
        const actions = match.actions, own = match.self, dealer = $('[data-jack-dealer]'), players = $('[data-jack-players]');
        const headline = document.createElement('b');
        dealer.toggleAttribute('data-upcard-only', match.dealerHidden);
        headline.textContent = match.dealerTotal === null ? 'Dealer' : 'Dealer · ' + match.dealerTotal;
        dealer.replaceChildren(headline, ...match.dealer.map(card => face(document, card)), ...(match.dealerHidden ? [face(document, null)] : []));
        players.replaceChildren(...match.players.map(position => {
            const item = document.createElement('li'), value = match.table[position];
            const label = position === seat ? 'You' : playerName(position);
            const current = match.phase === 'insurance' ? (value.ready ? 'Ready' : 'Choosing')
                : value.wager === null ? 'Choosing chips' : value.wager ? value.wager + ' chips' : 'Sitting out';
            const outcomes = match.phase === 'settled' ? value.hands.map(hand => names[hand.outcome]) : [];
            item.textContent = [label, current, ...outcomes].join(' · ');
            item.dataset.active = String(position === match.active);
            return item;
        }));
        const bank = $('[data-jack-bank]');
        bank.textContent = own ? own.chips + ' play chips' : 'Watching · hands are private';
        bank.toggleAttribute('data-chip-stack', !!own);
        $('[data-jack-hands]').replaceChildren(...(own?.hands || []).map((hand, index) => {
            const row = document.createElement('div'), info = document.createElement('b');
            row.className = 'jack-hand';
            row.dataset.active = String(hand.active);
            if (hand.outcome) row.dataset.outcome = hand.outcome;
            info.textContent = own.hands.length > 1 ? 'Hand ' + (index + 1) : 'Your hand';
            const total = document.createElement('span');
            total.className = 'jack-hand-total';
            const kind = hand.total > 21 ? 'bust' : isSoftHand(hand.cards) ? 'soft' : 'hard';
            total.dataset.kind = kind;
            total.toggleAttribute('data-twenty-one', hand.total === 21);
            total.textContent = kind === 'bust' ? String(hand.total) : kind + ' ' + hand.total;
            info.append(' · ', total);
            if (hand.outcome) {
                const settlement = document.createElement('span');
                settlement.className = 'jack-settlement';
                const outcome = document.createElement('span'), returned = document.createElement('span');
                outcome.className = 'jack-settlement-outcome';
                outcome.textContent = names[hand.outcome];
                returned.className = 'jack-settlement-return';
                returned.textContent = hand.returned + ' chips returned';
                settlement.append(outcome, ' ', returned);
                info.append(settlement);
            }
            row.append(info, ...hand.cards.map(card => face(document, card)));
            return row;
        }));
        const wager = actions.includes('wager');
        $('[data-jack-wager]').hidden = !wager;
        if (wager) {
            const round = match.id + ':' + match.round;
            const enteringRound = wagerRound !== round;
            wagerRound = round;
            // On return, show the confirmed stake until the player makes a new local choice.
            const refilled = chips.length === 1 && own.chips >= match.stakes[0] && own.wager === null;
            const selected = refilled ? String(match.stakes[0])
                : enteringRound && own.wager !== null ? String(own.wager) : chips.value;
            const choices = [0, ...match.stakes].filter(value => value <= own.chips);
            const rebuild = choices.length !== chips.length
                || choices.some((value, index) => String(value) !== chips.options[index].value);
            if (rebuild) {
                chips.replaceChildren(...choices.map(value => {
                    const option = document.createElement('option');
                    option.value = value;
                    option.textContent = value ? value + ' chips' : 'Sit out';
                    return option;
                }));
            }
            if (enteringRound || rebuild) {
                chips.value = selected && choices.includes(Number(selected)) ? selected : String(choices[1] ?? 0);
            }
            updateWagerChip();
        }
        chips.disabled = connection !== 'ready' || pending;
        for (const button of controls) {
            const action = button.dataset.jackAction;
            button.hidden = action === 'leave' ? !seat : !actions.includes(action);
            button.disabled = connection !== 'ready' || pending;
            if (action === 'wager') button.textContent = own?.wager === null ? 'Ready' : 'Update wager';
            if (action === 'cover') {
                const evenMoney = own?.hands[0]?.total === 21;
                button.textContent = evenMoney ? 'Take even money' : `Insurance · ${(own?.wager || 0) / 2} chips`;
            }
        }
    }

    const startRematch = $('[data-start-rematch]');

    function draw() {
        const seat = model?.seat, match = model?.match, occupied = model?.occupied || [], flexMode = model?.mode === 'flex';
        const replayWithComputers = !!match?.result && canReplayWithComputers(model);
        const allSatOut = match?.phase === 'wager' && match.players.every(position => match.table[position].wager === 0);
        const needsStake = !!seat && match?.phase === 'wager' && (!match.table[seat]?.ready || allSatOut)
            && match.actions.includes('wager');
        const needsInsurance = !!seat && match?.phase === 'insurance' && match.actions.includes('skip-cover');
        status.toggleAttribute('data-arcade-your-turn', connection === 'ready' && !!seat && !!match && !match.result
            && (match.active === seat || needsStake || needsInsurance));
        let action = '', label = '', message = 'Connecting to the table…';
        if (connection === 'unavailable') {
            message = matchConnectionErrors[connectionError] || 'The table couldn’t reconnect. Try again from this room.';
            if (!connectionError || connectionError === 'rate-limited') { action = 'retry'; label = 'Reconnect table'; }
        } else if (connection !== 'ready') {
            if (match && seat) {
                message = flexMode ? 'Reconnecting to the table… A computer can cover your seat.'
                    : 'Reconnecting to the table… Your hand is paused.';
            } else if (match) message = 'Reconnecting to the table…';
        } else if (!model && client.matchUnavailable()) {
            message = matchUnavailableText;
        } else if (!model && client.matchOpen()) {
            message = matchHiddenText;
        } else if (!model) {
            message = canOpen ? (flexible ? 'Choose a human table or let computers fill empty seats. Play chips only.'
                : 'Open a shared dealer table for two to four players. Play chips only.') : 'Waiting for the host to open a table.';
            if (canOpen) { action = 'open'; label = savedMode === 'flex' ? 'Reopen with computers' : 'Open Crapjack table'; }
        } else if (model?.waiting) {
            message = `${occupied.length}/4 seated${seat ? ' · You’re ' + seatName(seat) : ''} · Play chips only`;
            if (!seat && model.hasOpenSeat === false) message += ' · No open seats right now.';
            if (model.canStart && canOpen) {
                action = 'start';
                const empty = seats.length - occupied.length;
                label = flexMode && empty ? `Start with ${empty} computer${empty === 1 ? '' : 's'}` : 'Start table';
            }
        } else if (match?.result) {
            message = seat && match.self.chips < match.stakes[0]
                ? 'Game over. You need at least ' + match.stakes[0] + ' chips to play.'
                : 'Session ended.';
            if (seat) {
                const votes = model.rematchVotes;
                const away = model.disconnectedSeats ?? [];
                const online = occupied.filter(position => !away.includes(position));
                const ready = votes.filter(position => online.includes(position)).length;
                if (!replayWithComputers) message += ' ' + ready + '/' + online.length + ' ready for a fresh session.';
                if (!votes.includes(seat)) {
                    action = 'rematch';
                    label = replayWithComputers ? 'Play again' : ready ? 'Accept fresh session' : 'Request fresh session';
                }
            }
        } else if (match) {
            let prompt;
            if (match.actions.includes('recharge')) {
                prompt = 'Below the ' + match.stakes[0] + '-chip minimum. Refill play chips or sit out.';
            } else if (allSatOut) {
                prompt = seat ? 'Everyone sat out. Choose a stake to deal.' : 'Everyone sat out. Waiting for a stake.';
            } else if (match.phase === 'wager') {
                const ready = match.players.filter(position => match.table[position].ready).length;
                const instruction = needsStake ? 'Choose a stake' : 'Waiting for stakes';
                prompt = instruction + ' · ' + ready + '/' + match.players.length + ' ready';
            } else if (match.phase === 'insurance') {
                const instruction = needsInsurance
                    ? (match.actions.includes('cover') ? 'Choose insurance' : 'Select Decline insurance to continue')
                    : 'Waiting for insurance choices';
                prompt = 'Dealer shows an ace · ' + instruction;
            } else if (match.phase === 'settled') {
                prompt = 'Dealer settled the round';
            } else {
                prompt = match.active === seat ? 'Your turn' : playerName(match.active) + ' to play';
            }
            message = 'Round ' + match.round + ' · ' + prompt;
        }
        if (connection === 'ready' && model?.waiting && canOpen && model.pendingGuestMs) {
            message = `${occupied.length}/4 seated. An invited player is connecting…`;
        }
        if (connection === 'ready' && seat && match && !match.result && model.disconnectedSeats?.length) {
            const away = model.disconnectedSeats.map(seatName).join(', ');
            message += flexMode ? ` · Computer cover for ${away}. Your table keeps playing.`
                : ` · Waiting for ${away}, link still works.`;
        }
        if (status.textContent !== message) status.textContent = message;
        startRematch.hidden = !(connection === 'ready' && seat && match?.result && model.canStartRematch)
            || (replayWithComputers && action === 'rematch');
        startRematch.disabled = !!pending;
        flex.hidden = action !== 'open' || !flexible || !!savedMode;
        flex.disabled = pending;
        $('[data-next-game]').hidden = !model?.upNext;
        main.hidden = !action;
        main.dataset.command = action;
        main.textContent = label;
        main.disabled = pending;
        const leave = $('[data-jack-lobby-leave]');
        leave.hidden = connection !== 'ready' || !model?.waiting || !seat;
        leave.textContent = seat === 'one' ? 'Close table' : 'Release seat';
        leave.disabled = pending;
        const joinableSeats = model?.joinableSeats;
        seatsHost.hidden = connection !== 'ready' || !model?.waiting || !!seat || model.hasOpenSeat === false || joinableSeats?.length === 0;
        seatButtons.forEach((button, index) => {
            const position = seats[index];
            button.hidden = joinableSeats ? !joinableSeats.includes(position) : occupied.includes(position);
            button.disabled = pending;
        });
        table.hidden = !match;
        table.toggleAttribute('data-match-over', Boolean(match?.result));
        if (match) renderMatch(match, seat);
        else $('[data-jack-hands]').replaceChildren();
    }

    flex.addEventListener('click', () => send('open', { mode: 'flex' }));
    startRematch.addEventListener('click', () => send('start-rematch'));
    main.addEventListener('click', () => {
        const action = main.dataset.command;
        if (action === 'retry') client.start(scope);
        else if (action === 'open' && savedMode === 'flex') send('open', { mode: 'flex' });
        else if (action) send(action);
    });
    $('[data-jack-lobby-leave]').addEventListener('click', () => send('leave'));
    for (const button of controls) button.addEventListener('click', () => {
        const action = button.dataset.jackAction;
        if (action === 'wager') send(action, { chips: Number(chips.value) });
        else if (['finish', 'leave', 'surrender'].includes(action)) {
            confirmation = action;
            $('[data-jack-confirm-yes]').textContent = button.textContent;
            const copy = {
                finish: ['End this session?', 'Everyone can vote to start a fresh session with new play chips.'],
                leave: ['Leave this table?', model?.mode === 'flex' && model.occupied.length > 1
                    ? 'A computer takes your seat and the round continues.' : 'This closes the table for the group.'],
                surrender: ['Surrender your hand?', 'You’ll recover half your stake.']
            }[action];
            $('#jack-confirm-title').textContent = copy[0];
            $('[data-jack-confirm-text]').textContent = copy[1];
            confirm.showModal();
        } else send(action);
    });
    $('[data-jack-confirm-yes]').addEventListener('click', () => {
        const action = confirmation;
        closeConfirmation();
        if (action) send(action);
    });
    $('[data-jack-confirm-no]').addEventListener('click', closeConfirmation);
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
