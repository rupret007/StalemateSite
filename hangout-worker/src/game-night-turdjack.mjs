import { TurdJackMatch, JACK_SEATS, TURDJACK_MATCH_VERSION } from '../arcade/games/turdjack-match.js';
import { MIN_BET, getStrategyAction } from '../arcade/games/turdjack-engine.js';
import { createGameNightTable } from './game-night-table.mjs';

const rules = {
    name: 'turdjack',
    version: TURDJACK_MATCH_VERSION,
    Match: TurdJackMatch,
    create: (id, _now, occupied) => new TurdJackMatch(id, occupied),
    sides: JACK_SEATS,
    manualStart: true,
    minSeats: 2,
    finished: match => match.finished,
    project: (match, seat) => match.view(seat)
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

class FlexibleJackMatch {
    #match;
    #players;

    constructor(id, players, saved) {
        this.#match = new TurdJackMatch(id, JACK_SEATS, saved);
        this.#players = [...players];
        if (!saved) this.#advance(this.#players);
    }

    static restore(saved) { return new FlexibleJackMatch(saved.id, saved.humanSeats, saved); }
    get players() { return [...this.#players]; }
    get finished() { return this.#match.finished; }
    checkpoint() { return { ...this.#match.checkpoint(), humanSeats: this.players }; }

    view(seat, host = false) {
        const view = this.#match.view(seat);
        const actions = view.actions.filter(action => action !== 'finish');
        if (host && !view.result && (view.phase === 'wager' || view.phase === 'settled')) actions.push('finish');
        return { ...view, actions, computerSeats: JACK_SEATS.filter(position => !this.#players.includes(position)) };
    }

    releasePlayer(seat) {
        if (!this.#players.includes(seat)) return false;
        this.#players = this.#players.filter(position => position !== seat);
        return true;
    }

    command(seat, frame, _now, host) {
        if (frame.action === 'finish' && !host) return { ok: false, reason: 'unavailable' };
        const result = this.#match.command(frame.action === 'finish' ? JACK_SEATS[0] : seat, frame);
        if (result.ok) this.#advance(this.#players);
        return result;
    }

    advanceAbsent(connectedSeats) {
        return connectedSeats.length > 0 && this.#advance(connectedSeats);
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
    ...rules, Match: FlexibleJackMatch, mode: 'flex', minSeats: 1, replaceDepartures: true,
    create: (id, _now, occupied) => new FlexibleJackMatch(id, occupied),
    project: (match, seat, _now, host) => match.view(seat, host)
});
