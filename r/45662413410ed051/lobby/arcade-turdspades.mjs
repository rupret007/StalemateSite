import { gameNightCue } from './game-night-audio.mjs';
import { canReplayWithComputers, createGameNightMatchClient, matchConnectionErrors, matchHiddenText, matchUnavailableText } from './game-night-match-client.mjs';
import { watchWaitingText } from './game-night.mjs';
import { suggestSpadesBid } from '/play/games/turdspades-engine.js';

const seats = ['south', 'west', 'north', 'east'];
const names = { south: 'South', west: 'West', north: 'North', east: 'East' };
const partnerships = ['South + North', 'West + East'];
const suits = { S: ['♠', 'Spades'], H: ['♥', 'Hearts'], D: ['♦', 'Diamonds'], C: ['♣', 'Clubs'] };
const cardLabel = card => card.rank + ' of ' + suits[card.suit][1];
const face = card => card.rank + suits[card.suit][0];
const errors = {
    'seat-unavailable': 'That seat is unavailable. Pick an open seat.',
    'illegal-card': 'Follow the led suit if you can. Lead spades after they’re broken or when you hold only spades.',
    'wrong-turn': 'Wait for your turn.',
    'invalid-bid': 'Choose a bid from 0 to 13.',
    'storage-unavailable': 'The move was not confirmed. Try again.'
};
export const WATCH_SYNC_INTERVAL = 5 * 60_000;
const markup = `
<summary>TurdSpades</summary>
<p class="small arcade-card-status" data-spades-status role="status"></p>
<p class="small arcade-next-game" data-next-game hidden>Table full. You’re in line for the next open seat.</p>
<p class="small arcade-card-error" data-spades-error role="status"></p>
<div class="arcade-card-actions">
    <button class="btn btn--small" type="button" data-spades-flex hidden>Set up Spades for 1–4 people</button>
    <button class="btn btn--small" type="button" data-spades-partners hidden>Open 2-player Spades</button>
    <button class="btn btn--small" type="button" data-spades-three hidden>Open 3-player Spades</button>
    <button class="btn btn--small" type="button" data-spades-flex-start hidden></button>
    <button class="btn btn--small" type="button" data-spades-main hidden></button>
    <button class="btn btn--small btn--ghost" type="button" data-spades-start-rematch hidden>Start rematch now</button>
</div>
<div class="arcade-card-actions" data-spades-seats hidden></div>
<div class="arcade-cards-court" data-card-table data-spades-table hidden>
    <div class="arcade-card-score" aria-label="Partnership scores">
        <span data-spades-score="0"><b>South + North</b><small class="sr-only"> · </small><small></small></span>
        <span data-spades-score="1"><b>West + East</b><small class="sr-only"> · </small><small></small></span>
    </div>
    <p class="small spades-trick-caption" data-spades-trick-caption hidden></p>
    <ul class="spades-trick" aria-label="Bids and trick cards" data-spades-trick></ul>
    <div class="arcade-card-actions" data-spades-bid hidden>
        <div>
            <label for="spades-bid">Your bid</label><small id="spades-bid-suggestion" data-spades-bid-suggestion></small>
            <small id="spades-team-target" data-spades-target aria-live="polite"></small>
        </div>
        <select id="spades-bid" aria-describedby="spades-bid-suggestion spades-team-target"></select>
        <button class="btn btn--small" type="button" data-spades-action="bid">Place bid</button>
    </div>
    <p class="small arcade-card-hand-label spades-hand-line">
        <span data-spades-hand-label></span>
        <span class="spades-partner" data-spades-partner hidden></span>
        <span class="spades-trump" data-spades-trump hidden></span>
    </p>
    <div class="arcade-card-hand" role="group" aria-label="Your hand" tabindex="-1" data-spades-hand></div>
    <div class="arcade-card-actions">
        <button class="btn btn--small" type="button" data-spades-action="next-round" hidden>Next round</button>
        <button class="btn btn--small btn--ghost" type="button" data-spades-action="resign" hidden>Resign</button>
        <button class="btn btn--small btn--ghost" type="button" data-spades-action="leave" hidden>Leave table</button>
    </div>
</div>
<dialog class="sheet" aria-labelledby="spades-confirm-title" data-spades-confirm>
    <h3 id="spades-confirm-title"></h3><p class="small" data-spades-confirm-text></p>
    <div class="arcade-card-actions">
        <button class="btn btn--small" type="button" data-spades-confirm-yes>Confirm</button>
        <button class="btn btn--small btn--ghost" type="button" data-spades-confirm-no>Cancel</button>
    </div>
</dialog>`;

export function mountArcadeTurdSpades(container, onMatch) {
    const document = container.ownerDocument, panel = document.createElement('details');
    panel.className = 'arcade-card-table arcade-spades';
    panel.hidden = true;
    panel.innerHTML = markup;
    container.append(panel);
    const $ = selector => panel.querySelector(selector);
    const status = $('[data-spades-status]'), feedback = $('[data-spades-error]'), main = $('[data-spades-main]');
    const partnerButton = $('[data-spades-partners]');
    const threeButton = $('[data-spades-three]');
    const flexButton = $('[data-spades-flex]'), flexStart = $('[data-spades-flex-start]');
    const table = $('[data-spades-table]'), seatsHost = $('[data-spades-seats]'), hand = $('[data-spades-hand]');
    const handLabel = $('[data-spades-hand-label]'), partnerLabel = $('[data-spades-partner]'), trump = $('[data-spades-trump]');
    const bid = $('#spades-bid'), confirm = $('[data-spades-confirm]');
    const bidSuggestion = $('[data-spades-bid-suggestion]');
    const actions = [...panel.querySelectorAll('[data-spades-action]')];
    let scope = null, model = null, canOpen = false, partnersSupported = false, threeSupported = false, flexibleSupported = false, savedMode, connection = 'connecting', connectionError;
    let pending = false, timer, watchTimer, confirmation = '';
    let suggestedBidKey = '', bidEdited = false, applyingBid = false;

    // A watcher sends nothing else, so a sync while the page is on screen is
    // what tells the server they are still here. A table update must not
    // restart a pending wait. A drop or a closed panel clears the handle so
    // the next watch-only frame can arm one timer again.
    function clearWatch() {
        clearTimeout(watchTimer);
        watchTimer = null;
    }
    function watchSync() {
        if (connection !== 'ready' || model?.watchOnly !== true) {
            clearWatch();
            return;
        }
        if (watchTimer != null) return;
        watchTimer = setTimeout(() => {
            watchTimer = null;
            if (!document.hidden) client.send({ action: 'sync' });
            watchSync();
        }, WATCH_SYNC_INTERVAL);
    }
    function clearPending() { clearTimeout(timer); pending = false; }
    function closeConfirmation() { confirmation = ''; if (confirm.open) confirm.close(); }
    const client = createGameNightMatchClient({
        panel,
        onMatch,
        prefix: '/beta/arcade-turdspades',
        resultStatus: status,
        resultParticipant: seat => seats.indexOf(seat) % 2,
        onStatus(next, reason) {
            connection = next;
            connectionError = reason;
            if (reason && reason !== 'rate-limited') model = null;
            clearPending();
            watchSync();
            closeConfirmation();
            draw();
        },
        onState({ state, canOpen: host, partners, three, flexible, reopenMode }) {
            if (state && (state.game !== 'turdspades' || state.version !== 1)) return;
            const revealing = state?.match && (!model?.match || model.id !== state.id);
            if (state?.id !== model?.id || state?.match?.revision !== model?.match?.revision) {
                closeConfirmation();
                feedback.textContent = '';
            }
            const next = state?.match, prior = model?.match;
            if (connection === 'ready' && state?.seat && next && next.id === prior?.id && next.revision !== prior.revision) {
                if (next.phase === 'bid') gameNightCue('spades.bid');
                else if (next.round === prior.round && Object.entries(next.tricks).some(([seat, count]) => count > prior.tricks[seat])) {
                    gameNightCue('spades.trick');
                } else if (next.trick.length !== prior.trick.length) gameNightCue('spades.card');
            }
            model = state;
            canOpen = host;
            partnersSupported = partners === true;
            threeSupported = three === true;
            flexibleSupported = flexible === true;
            savedMode = reopenMode;
            connection = 'ready';
            connectionError = undefined;
            clearPending();
            if (model?.watchOnly === true) {
                if (watchTimer == null) watchSync();
            } else {
                clearWatch();
            }
            draw();
            if (revealing) container.scrollTop = 0;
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
        partnersSupported = false;
        threeSupported = false;
        flexibleSupported = false;
        connection = 'connecting';
        connectionError = undefined;
        feedback.textContent = '';
        clearPending();
        clearWatch();
        closeConfirmation();
        draw();
    }
    const seatButtons = seats.map(seat => {
        const button = document.createElement('button');
        button.className = 'btn btn--small btn--ghost';
        button.type = 'button';
        button.textContent = `Join ${names[seat]}`;
        button.addEventListener('click', () => send('join', { seat }));
        seatsHost.append(button);
        return button;
    });
    const trickSlots = seats.map(seat => {
        const row = document.createElement('li');
        const label = document.createElement('span'), card = document.createElement('b');
        const player = document.createElement('strong'), stats = document.createElement('span');
        const separator = document.createElement('span'), record = document.createTextNode('');
        const seatName = document.createTextNode(names[seat]), role = document.createElement('small');
        role.className = 'spades-seat-role';
        player.append(seatName, role);
        label.className = 'spades-seat-label';
        stats.className = 'spades-seat-stats';
        separator.className = 'sr-only';
        separator.textContent = ' · ';
        stats.append(separator, record);
        card.className = 'spades-trick-card';
        // The tag sits after the card so the seat text and card face stay unchanged.
        const tag = document.createElement('small');
        tag.className = 'spades-trick-tag';
        tag.dataset.spadesTrickTag = '';
        row.dataset.team = seat === 'south' || seat === 'north' ? 'ns' : 'we';
        label.append(player, stats);
        row.append(label, card, tag);
        $('[data-spades-trick]').append(row);
        return { row, role, record, card, tag };
    });
    for (let value = 0; value <= 13; value++) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value ? String(value) : '0 · Nil';
        bid.append(option);
    }
    bid.value = '3';
    bid.addEventListener('change', () => { if (!applyingBid) bidEdited = true; });
    function updateTarget() {
        const seat = model?.seat, match = model?.match;
        if (!seat || !match?.canBid) return;
        const partner = seats[(seats.indexOf(seat) + 2) % seats.length];
        const theirs = match.bids[partner];
        const target = Number(bid.value) + (theirs ?? 0);
        const preview = theirs === null ? 'Partner yet to bid' : 'Team: ' + target + (target === 1 ? ' trick' : ' tricks');
        const output = $('[data-spades-target]');
        if (output.textContent !== preview) output.textContent = preview;
    }
    bid.addEventListener('change', updateTarget);

    function showHand(cards, choosingCard = false) {
        const focused = document.activeElement?.dataset.spadesCard;
        const old = new Map([...hand.children].map(button => [button.dataset.spadesCard, button]));
        const next = cards.map(card => {
            const key = String(card.id);
            const button = old.get(key) || document.createElement('button');
            button.type = 'button';
            button.dataset.spadesCard = key;
            button.dataset.suitMark = suits[card.suit][0];
            button.dataset.red = String('HD'.includes(card.suit));
            const unavailable = choosingCard && !card.playable;
            button.setAttribute('aria-label', cardLabel(card) + (unavailable ? ', cannot play this turn' : ''));
            button.toggleAttribute('data-cannot-follow', unavailable);
            button.disabled = connection !== 'ready' || pending || !card.playable;
            button.toggleAttribute('data-legal-play', choosingCard && !button.disabled);
            if (!old.has(key)) {
                const index = document.createElement('b');
                index.textContent = face(card);
                button.append(index);
            }
            return button;
        });
        if (next.length !== old.size || next.some((button, index) => hand.children[index] !== button)) {
            hand.replaceChildren(...next);
            if (focused) (next.find(button => button.dataset.spadesCard === focused && !button.disabled) || hand).focus();
        }
    }

    const startRematch = $('[data-spades-start-rematch]');

    function draw() {
        const match = model?.match, seat = model?.seat, occupied = model?.occupied || [];
        const replayWithComputers = canReplayWithComputers(model);
        status.toggleAttribute('data-arcade-your-turn', connection === 'ready' && !!seat && !!match
            && !match.result && (match.canBid || match.phase === 'play' && match.turn === seat));
        const paired = model?.mode === 'partners';
        const people = paired ? 2 : model?.mode === 'three' ? 3 : 4;
        const flexible = model?.mode === 'flex';
        const away = model?.disconnectedSeats ?? [];
        const computer = position => flexible ? match?.computerSeats?.includes(position) : seats.indexOf(position) >= people;
        const nameFor = position => names[position] + (computer(position) ? (flexible ? ' (computer)' : ' (CPU)') : '');
        // Flexible seats name their computer role once, beside each seat's bid, not again in the team plate.
        const teams = flexible || people === 4 ? partnerships : [paired ? 'South + North CPU' : partnerships[0], 'West + East CPU'];
        let command = '', label = '', message = 'Connecting to the table…';
        let lastTrickCopy = '';
        if (connection === 'unavailable') {
            message = matchConnectionErrors[connectionError] || 'The table couldn’t reconnect. Try again from this room.';
            if (!connectionError || connectionError === 'rate-limited') { command = 'retry'; label = 'Reconnect table'; }
        } else if (connection !== 'ready') {
            if (match && seat) {
                message = flexible ? 'Reconnecting to the table… A computer can cover your seat.'
                    : 'Reconnecting to the table… Your hand is paused.';
            } else if (match) message = 'Reconnecting to the table…';
        } else if (!model && client.matchUnavailable()) {
            message = matchUnavailableText;
        } else if (!model && client.matchOpen()) {
            message = window.HangoutBootstrap?.gameGuest?.watch === true ? watchWaitingText : matchHiddenText;
        } else if (!model) {
            message = canOpen ? (flexibleSupported ? 'Invite up to three friends. Computers can fill empty seats and cover a disconnect.' : threeSupported ? 'Choose how many people will play. Computers fill the remaining seats.' : partnersSupported ? 'Play with one friend and a CPU partner on each team, or fill all four seats with friends.'
                : 'Open a partnership table for four players.') : 'Waiting for the host to open a table.';
            if (canOpen) {
                command = 'open';
                label = partnersSupported ? 'Open 4-player Spades' : 'Open Spades table';
                if (savedMode) {
                    label = savedMode === 'partners' ? 'Reopen 2-player Spades'
                        : savedMode === 'three' ? 'Reopen 3-player Spades'
                            : savedMode === 'flex' ? 'Reopen Spades table' : 'Reopen 4-player Spades';
                    message = 'Reopen Spades to keep the same seats.';
                }
            }
        } else if (model?.waiting) {
            message = `${occupied.length}/${people} seated${seat ? ` · You’re ${nameFor(seat)}` : ''} · ${teams.join(' vs ')}`;
            if (model.watchOnly) {
                message += occupied.length < people
                    ? ' · A seat opened. The host can invite you in. Stay here to watch when the next hand starts.'
                    : ' · Stay here to watch when the next hand starts.';
            }
            if (flexible) message += ' · Empty seats become computer seats when the host starts.';
            if (!seat && !model.watchOnly && model.hasOpenSeat === false) message += ' · No open seats right now.';
            if (seat) { command = 'leave'; label = seat === 'south' ? 'Close table' : 'Release seat'; }
        } else if (match?.result) {
            message = `${teams[match.result.winner]} win${match.result.reason === 'resigned' ? ' by resignation' : ''}.`;
            if (seat) {
                const votes = model.rematchVotes ?? (model.rematch ? [model.rematch] : []);
                const online = occupied.filter(position => !away.includes(position));
                const ready = votes.filter(vote => online.includes(vote)).length;
                if (!replayWithComputers) message += ` ${ready}/${online.length} ready for a rematch.`;
                if (!votes.includes(seat)) {
                    command = 'rematch';
                    label = replayWithComputers ? 'Play again' : ready ? 'Accept Spades rematch' : 'Request Spades rematch';
                }
            }
        } else if (match?.roundResult) {
            message = match.roundResult.map((result, team) => {
                const signed = result.delta > 0 ? '+' + result.delta : result.delta;
                const nil = result.nil.map(entry => `${nameFor(entry.seat)} ${entry.succeeded ? 'made' : 'missed'} Nil`);
                if (result.bagPenalties) nil.push('bag penalty');
                return `${teams[team]} ${signed}${nil.length ? ' · ' + nil.join(', ') : ''}`;
            }).join(' / ');
        } else if (match) {
            const yourTurn = seat === match.turn;
            if (paired && match.phase === 'bid' && yourTurn && seat === 'west') {
                message = 'You and a computer partner vs the host and a computer · place your bid';
            } else if (paired && match.phase === 'bid' && yourTurn && seat === 'south') {
                message = 'You and a computer partner vs your friend and a computer · place your bid';
            } else if (paired && match.phase === 'bid' && seat === 'west') {
                message = 'Waiting for the host to bid';
            } else {
                const turn = yourTurn ? (match.phase === 'bid' ? 'Your bid' : 'Your play') : `${nameFor(match.turn)} to ${match.phase === 'bid' ? 'bid' : 'play'}`;
                message = `Round ${match.round} · ${turn}`;
                if (yourTurn && match.phase === 'play' && !match.trick.length && !match.lastTrick.length) message += ' · tap a card';
                if (match.lastWinner && (paired || !match.trick.length)) {
                    lastTrickCopy = ` · ${nameFor(match.lastWinner)} won the last trick`;
                    message += lastTrickCopy;
                }
            }
        }
        if (connection === 'ready' && seat && match && !match.result && away.length) {
            const names = away.map(nameFor).join(', ');
            message += flexible ? ` · Computer playing for ${names}. Their seat is saved.`
                : ` · Waiting for ${names}, link still works.`;
        }
        startRematch.hidden = !(connection === 'ready' && seat && match?.result && model.canStartRematch)
            || replayWithComputers && command === 'rematch';
        startRematch.disabled = pending;
        if (status.textContent !== message) {
            if (lastTrickCopy) {
                const offset = message.indexOf(lastTrickCopy);
                const detail = document.createElement('span');
                detail.className = 'spades-status-trick';
                detail.textContent = lastTrickCopy;
                status.replaceChildren(message.slice(0, offset), detail, message.slice(offset + lastTrickCopy.length));
            } else status.textContent = message;
        }
        main.hidden = !command;
        main.textContent = label;
        main.dataset.command = command;
        main.disabled = pending;
        partnerButton.hidden = command !== 'open' || !partnersSupported || !!savedMode;
        partnerButton.disabled = pending;
        threeButton.hidden = command !== 'open' || !threeSupported || !!savedMode;
        threeButton.disabled = pending;
        flexButton.hidden = command !== 'open' || !flexibleSupported || !!savedMode;
        for (const option of [partnerButton, threeButton, main]) option.classList.toggle('btn--ghost', !flexButton.hidden);
        flexButton.disabled = pending;
        flexStart.hidden = !(connection === 'ready' && flexible && model.canStart && canOpen);
        flexStart.disabled = pending;
        if (!flexStart.hidden) {
            const empty = seats.length - occupied.length;
            flexStart.textContent = empty ? `Start with ${empty} computer${empty === 1 ? '' : 's'}` : 'Start match';
        }
        const joinableSeats = model?.joinableSeats;
        seatsHost.hidden = connection !== 'ready' || !model?.waiting || !!seat || model.watchOnly === true
            || model.hasOpenSeat === false || joinableSeats?.length === 0;
        seatButtons.forEach((button, index) => {
            const position = seats[index];
            button.hidden = joinableSeats ? !joinableSeats.includes(position) : computer(position) || occupied.includes(position);
            button.disabled = pending;
        });
        table.hidden = !match;
        table.toggleAttribute('data-match-over', Boolean(match?.result));
        $('[data-next-game]').hidden = !model?.upNext;
        if (!match) { showHand([]); return; }
        table.dataset.phase = match.phase;
        table.dataset.mode = model.mode ?? 'four';
        table.toggleAttribute('data-watching', !seat);

        for (let team = 0; team < 2; team++) {
            const score = $(`[data-spades-score="${team}"]`);
            score.firstElementChild.textContent = teams[team];
            score.lastElementChild.textContent = `${match.scores[team]}/${match.target} · ${match.bags[team]} bags`;
        }
        $('.arcade-card-score').hidden = paired && match.phase !== 'round-end' && match.lastTrick.length !== 4;
        const trickList = $('[data-spades-trick]'), caption = $('[data-spades-trick-caption]');
        trickList.hidden = paired && match.phase === 'bid';
        const shown = match.trick.length ? match.trick : match.lastTrick;
        // The first card in the public trick is the lead. After four cards the
        // winner is marked until the next lead lands.
        const lead = shown[0]?.seat ?? null;
        const completed = !match.trick.length && match.lastTrick.length > 0;
        const nextSeat = !match.result && match.phase === 'play' ? match.turn : null;
        const who = position => position === seat ? 'You' : names[position];
        let trickState = '', captionText = '';
        if (match.phase !== 'bid' && !trickList.hidden) {
            if (match.trick.length) {
                const [mark, suitName] = suits[match.trick[0].suit];
                trickState = 'current';
                captionText = `Trick · ${who(lead)} led ${mark} ${suitName}`;
                if (nextSeat) captionText += nextSeat === seat ? ' · your play' : ` · ${names[nextSeat]} next`;
            } else if (completed && match.lastWinner) {
                trickState = 'last';
                captionText = `Last trick · ${who(match.lastWinner)} won`;
                if (nextSeat) captionText += nextSeat === seat ? ' · you lead' : ` · ${names[nextSeat]} leads`;
            } else if (nextSeat) {
                trickState = 'first';
                captionText = `First trick · ${nextSeat === seat ? 'you lead' : names[nextSeat] + ' leads'}`;
            }
        }
        caption.hidden = !trickState;
        if (caption.textContent !== captionText) caption.textContent = captionText;
        caption.dataset.trickState = trickState;
        caption.dataset.leadSeat = trickState === 'first' ? nextSeat : lead ?? '';
        caption.dataset.leadSuit = shown[0]?.suit ?? '';
        caption.dataset.winnerSeat = completed && match.lastWinner ? match.lastWinner : '';
        trickSlots.forEach(({ row, role, record, card, tag }, index) => {
            const position = seats[index], entry = shown.find(value => value.seat === position);
            const called = match.bids[position];
            const tricks = match.tricks[position];
            const bidLabel = called === null ? 'No bid yet' : `Bid ${called || 'Nil'}`;
            // The seat name stays bold; its role is a quieter tag. Text stays "North (CPU)", "West (you)".
            const roleText = nameFor(position).slice(names[position].length) + (seat === position ? ' (you)' : '');
            if (role.textContent !== roleText) role.textContent = roleText;
            row.dataset.role = seat === position ? 'you' : computer(position) ? 'computer' : 'player';
            record.data = `${bidLabel} · ${tricks} ${tricks === 1 ? 'trick' : 'tricks'}`;
            card.toggleAttribute('data-played-card', !!entry);
            const won = !!entry && !match.trick.length && match.lastWinner === position;
            const led = !!entry && lead === position;
            card.toggleAttribute('data-trick-winner', won);
            card.toggleAttribute('data-trick-lead', led);
            card.dataset.red = String(!!entry && 'HD'.includes(entry.suit));
            if (entry) card.dataset.suitMark = suits[entry.suit][0];
            else delete card.dataset.suitMark;
            card.textContent = entry ? face(entry) : '—';
            card.setAttribute('aria-label', entry ? cardLabel(entry) : 'No card played');
            // A word, not only a color, names the lead, the winner and the next card.
            const mark = led && won ? 'lead won' : won ? 'won' : led ? 'lead'
                : !entry && nextSeat === position ? (match.trick.length ? 'next' : 'leads') : '';
            const tagText = { 'lead won': 'Led/Won', won: 'Won', lead: 'Led', next: 'Next', leads: 'Leads' }[mark] ?? '';
            if (tag.textContent !== tagText) tag.textContent = tagText;
            tag.dataset.trickMark = mark;
            row.dataset.active = String(!match.result && match.phase !== 'round-end' && match.turn === position);
            row.dataset.red = String(!!entry && 'HD'.includes(entry.suit));
        });
        $('[data-spades-bid]').hidden = !match.canBid;
        if (match.canBid) {
            const bidKey = `${match.id}:${match.round}:${seat}`;
            if (bidKey !== suggestedBidKey) {
                suggestedBidKey = bidKey;
                bidEdited = false;
            }
            const suggested = String(suggestSpadesBid(match.hand));
            bidSuggestion.textContent = ` · Suggested ${suggested === '0' ? 'Nil' : suggested}`;
            if (!bidEdited && bid.value !== suggested) {
                applyingBid = true;
                bid.value = suggested;
                applyingBid = false;
            }
        }
        bid.disabled = connection !== 'ready' || pending;
        const handCount = match.hand.length;
        handLabel.textContent = seat
            ? `Your hand · ${handCount} ${handCount === 1 ? 'card' : 'cards'}`
            : 'Watching · hands are private';
        const partner = seat ? seats[(seats.indexOf(seat) + 2) % seats.length] : null;
        partnerLabel.hidden = !partner;
        if (match.canBid) updateTarget();
        else {
            $('[data-spades-target]').textContent = '';
        }
        partnerLabel.textContent = partner ? `Partner: ${names[partner]}` : '';
        trump.hidden = !seat || match.phase !== 'play';
        trump.toggleAttribute('data-broken', match.spadesBroken);
        trump.textContent = match.spadesBroken ? '♠ Spades broken' : '♠ Spades unbroken';
        for (const control of actions) {
            const action = control.dataset.spadesAction;
            control.hidden = !seat || (action === 'bid' ? !match.canBid
                : action === 'next-round' ? match.phase !== 'round-end' || !!match.result
                    : action === 'resign' && !!match.result);
            control.disabled = connection !== 'ready' || pending;
        }
        showHand(match.hand, connection === 'ready' && match.phase === 'play' && match.turn === seat && !match.result);
    }

    hand.addEventListener('click', event => {
        const button = event.target.closest('[data-spades-card]');
        if (button && !button.disabled) send('play', { card: Number(button.dataset.spadesCard) });
    });
    startRematch.addEventListener('click', () => send('start-rematch'));
    main.addEventListener('click', () => {
        const action = main.dataset.command;
        if (action === 'retry') client.start(scope);
        else if (action === 'open' && ['partners', 'three', 'flex'].includes(savedMode)) send(action, { mode: savedMode });
        else if (action) send(action);
    });
    partnerButton.addEventListener('click', () => send('open', { mode: 'partners' }));
    threeButton.addEventListener('click', () => send('open', { mode: 'three' }));
    flexButton.addEventListener('click', () => send('open', { mode: 'flex' }));
    flexStart.addEventListener('click', () => send('start'));
    for (const control of actions) control.addEventListener('click', () => {
        const action = control.dataset.spadesAction;
        if (action === 'bid') send(action, { bid: Number(bid.value) });
        else if (action === 'next-round') send(action);
        else {
            confirmation = action;
            $('[data-spades-confirm-yes]').textContent = control.textContent;
            $('#spades-confirm-title').textContent = action === 'resign' ? 'Resign for your team?' : 'Leave this table?';
            $('[data-spades-confirm-text]').textContent = action === 'resign'
                ? 'The other partnership wins if you resign.'
                : model?.mode === 'flex' && model.match && model.occupied.length > 1
                    ? 'A computer takes your seat and the match continues.'
                : model?.seat !== 'south' ? (model.match?.result ? 'You’ll free your seat. The table stays open.'
                    : 'Your seat stays held until the match ends.')
                    : 'Leaving closes the table for everyone.';
            confirm.showModal();
        }
    });
    $('[data-spades-confirm-yes]').addEventListener('click', () => {
        const action = confirmation;
        closeConfirmation();
        if (action) send(action);
    });
    $('[data-spades-confirm-no]').addEventListener('click', closeConfirmation);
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
