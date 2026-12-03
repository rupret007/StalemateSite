import { TurdRummyMatch, TURDRUMMY_MATCH_VERSION } from '../arcade/games/turdrummy-match.js';
import { createGameNightTable } from './game-night-table.mjs';

const rules = {
    name: 'turdrummy',
    version: TURDRUMMY_MATCH_VERSION,
    Match: TurdRummyMatch,
    create: id => new TurdRummyMatch(id),
    sides: ['a', 'b'],
    finished: match => match.finished,
    project: (match, seat) => match.view(seat)
};

export const GameNightTurdRummy = createGameNightTable(rules);

const { analyzeHand, cardDeadwoodValue } = globalThis.TurdRummyRules;

function bestDiscard(hand, blocked) {
    let best;
    for (const card of hand) {
        if (card.id === blocked) continue;
        const deadwood = analyzeHand(hand.filter(held => held.id !== card.id)).deadwoodScore;
        const penalty = cardDeadwoodValue(card);
        if (!best || deadwood < best.deadwood || deadwood === best.deadwood && penalty > best.penalty) {
            best = { card: card.id, deadwood, penalty };
        }
    }
    return best;
}

function chooseMove(view) {
    if (view.phase === 'draw') {
        if (!view.canDrawStock) return { action: 'draw-discard' };
        if (view.canTakeDiscard) {
            const top = { ...view.top, id: -1 };
            const improvement = analyzeHand(view.hand).deadwoodScore - bestDiscard([...view.hand, top], top.id).deadwood;
            if (improvement >= 2) return { action: 'draw-discard' };
        }
        return { action: 'draw-stock' };
    }
    const { card, deadwood } = bestDiscard(view.hand, view.blocked);
    return { action: deadwood === 0 ? 'gin' : deadwood <= view.knockLimit ? 'knock' : 'discard', card };
}

class FlexibleRummyMatch {
    #match;
    #players;

    constructor(id, players, saved) {
        this.#match = new TurdRummyMatch(id, saved);
        this.#players = [...players];
        if (!saved) this.#advance(this.#players);
    }

    static restore(saved) { return new FlexibleRummyMatch(saved.id, saved.humanSeats, saved); }
    get players() { return [...this.#players]; }
    get finished() { return this.#match.finished; }
    checkpoint() { return { ...this.#match.checkpoint(), humanSeats: this.players }; }

    view(seat) {
        return { ...this.#match.view(seat), computerSeats: rules.sides.filter(position => !this.#players.includes(position)) };
    }

    releasePlayer(seat) {
        if (!this.#players.includes(seat)) return false;
        this.#players = this.#players.filter(position => position !== seat);
        return true;
    }

    command(seat, frame) {
        const result = this.#match.command(seat, frame);
        if (result.ok) this.#advance(this.#players);
        return result;
    }

    advanceAbsent(connectedSeats) {
        return connectedSeats.length > 0 && this.#advance(connectedSeats);
    }

    #advance(humans) {
        let changed = false;
        // A turn needs at most a draw and a discard. With two seats the next
        // turn belongs to the connected player or the round has ended.
        for (let step = 0; step < 2; step++) {
            const board = this.#match.view(null);
            if (board.result || board.roundResult || humans.includes(board.turn)) break;
            const view = this.#match.view(board.turn);
            const result = this.#match.command(view.turn, {
                id: view.id, version: view.version, revision: view.revision, ...chooseMove(view)
            });
            if (!result.ok) throw new Error('TurdRummy computer action was refused.');
            changed = true;
        }
        return changed;
    }
}

export const GameNightTurdRummyFlexible = createGameNightTable({
    ...rules, Match: FlexibleRummyMatch, mode: 'flex', manualStart: true, minSeats: 1, replaceDepartures: true,
    create: (id, _now, occupied) => new FlexibleRummyMatch(id, occupied)
});
