import { TurdJackMatch, JACK_SEATS, TURDJACK_MATCH_VERSION } from '../arcade/games/turdjack-match.js';
import { MIN_BET, getStrategyAction } from '../arcade/games/turdjack-engine.js';
import { createGameNightTable } from './game-night-table.mjs';

const rules = {
    name: 'turdjack',
    version: TURDJACK_MATCH_VERSION,
    Match: { restore: saved => new RoomJackMatch(saved.id, saved.players, saved) },
    create: (id, _now, occupied) => new RoomJackMatch(id, occupied),
    sides: JACK_SEATS,
    manualStart: true,
    minSeats: 2,
    finished: match => match.finished,
    project: (match, seat, _now, host) => match.view(seat, host)
};

export const GameNightTurdJack = createGameNightTable(rules);

function computerMove(view, permanent) {
    if (view.phase === 'wager') {
        // A reserved human seat keeps its own bankroll even while covered.
        if (permanent && view.actions.includes('recharge')) return { action: 'recharge' };
        if (view.self.wager === null || permanent && view.self.wager === 0) {
            return { action: 'wager', chips: view.self.chips >= MIN_BET ? MIN_BET : 0 };
        }
    }
    if (view.actions.includes('skip-cover')) return { action: 'skip-cover' };
    if (!view.actions.includes('hit')) return null;
    const hand = view.self.hands.find(hand => hand.active);
    // A substitute plays the cards without splitting, doubling or buying insurance.
    return { action: getStrategyAction({ playerHand: hand.cards, dealerUpCard: view.dealer[0] }).action };
}

class RoomJackMatch {
    #match;
    #players;
    #flexible;

    constructor(id, players, saved, flexible = false) {
        this.#flexible = flexible;
        this.#match = new TurdJackMatch(id, flexible ? JACK_SEATS : players, saved);
        this.#players = [...players];
        if (saved) this.#finishIfDepleted();
        else if (flexible) this.#advance(this.#players);
    }

    get players() { return [...this.#players]; }
    get finished() { return this.#match.finished; }
    checkpoint() {
        const saved = this.#match.checkpoint();
        if (this.#flexible) saved.humanSeats = this.players;
        return saved;
    }

    // Funds go down at deal time and can come back on a push, a split hand
    // or insurance. Only end between hands, counting every reserved human
    // seat (even an offline player) and ignoring permanent computers.
    #finishIfDepleted() {
        if (this.finished) return;
        const { phase, id, version, revision } = this.#match.view(null);
        if (phase !== 'settled' && phase !== 'wager') return;
        if (this.#players.some(seat => this.#match.view(seat).self.chips >= MIN_BET)) return;
        const result = this.#match.command(JACK_SEATS[0], { id, version, revision, action: 'finish' });
        if (!result.ok) throw new Error('Crapjack could not finish a depleted table.');
    }

    view(seat, host = false) {
        const view = this.#match.view(seat);
        if (!this.#flexible) return view;
        const actions = view.actions.filter(action => action !== 'finish');
        if (host && !view.result && (view.phase === 'wager' || view.phase === 'settled')) actions.push('finish');
        return { ...view, actions, computerSeats: JACK_SEATS.filter(position => !this.#players.includes(position)) };
    }

    releasePlayer(seat) {
        if (!this.#players.includes(seat)) return false;
        this.#players = this.#players.filter(position => position !== seat);
        this.#finishIfDepleted();
        return true;
    }

    command(seat, frame, _now, host) {
        if (frame.action === 'finish' && !host) return { ok: false, reason: 'unavailable' };
        const result = this.#match.command(frame.action === 'finish' ? JACK_SEATS[0] : seat, frame);
        if (!result.ok) return result;
        if (frame.action === 'recharge') {
            // A stand-in may have sat this player out. Wait for their new
            // choice rather than dealing the next hand without them.
            const saved = this.#match.checkpoint();
            if (saved.seats[seat].wager === 0) {
                saved.seats[seat].wager = null;
                this.#match = TurdJackMatch.restore(saved);
            }
        }
        if (this.#flexible) this.#advance(this.#players);
        this.#finishIfDepleted();
        return result;
    }

    advanceAbsent(connectedSeats) {
        if (!this.#flexible || !connectedSeats.length || !this.#advance(connectedSeats)) return false;
        this.#finishIfDepleted();
        return true;
    }

    #advance(humans) {
        const computers = JACK_SEATS.filter(seat => !humans.includes(seat));
        let changed = false;
        // At most four wagers and insurance answers, plus card draws. The
        // loop stops at settlement so the players decide when to deal again.
        for (let step = 0; step < 96; step++) {
            let moved = false;
            for (const seat of computers) {
                const view = this.#match.view(seat);
                if (view.result || view.phase === 'settled') return changed;
                const move = computerMove(view, !this.#players.includes(seat));
                if (!move) continue;
                const result = this.#match.command(seat, {
                    id: view.id, version: view.version, revision: view.revision, ...move
                });
                if (!result.ok) throw new Error('Crapjack computer action was refused.');
                moved = changed = true;
            }
            if (!moved) break;
        }
        return changed;
    }
}

export const GameNightTurdJackFlexible = createGameNightTable({
    ...rules, mode: 'flex', minSeats: 1, replaceDepartures: true,
    Match: { restore: saved => new RoomJackMatch(saved.id, saved.humanSeats, saved, true) },
    create: (id, _now, occupied) => new RoomJackMatch(id, occupied, null, true)
});
