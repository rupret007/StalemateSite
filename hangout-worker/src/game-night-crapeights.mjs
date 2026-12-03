import { CrapeightsMatch, CRAPEIGHTS_MATCH_VERSION, CRAPEIGHTS_TABLE_SEATS } from '../arcade/games/crapeights-match.js';
import '../../play/games/crapeights-ai.js';
import { createGameNightTable } from './game-night-table.mjs';

const rules = {
    name: 'crapeights',
    version: CRAPEIGHTS_MATCH_VERSION,
    Match: CrapeightsMatch,
    create: id => new CrapeightsMatch(id),
    sides: ['a', 'b'],
    finished: match => match.finished,
    project: (match, seat) => match.view(seat)
};

export const GameNightCrapeights = createGameNightTable(rules);

const { chooseCard, chooseSuit } = globalThis.CrapeightsAI;
const seats = CRAPEIGHTS_TABLE_SEATS;

class FlexibleEightsMatch {
    #match;
    #players;

    constructor(id, players, saved) {
        this.#match = new CrapeightsMatch(id, saved, true);
        this.#players = [...players];
        if (!saved) this.#advance(this.#players);
    }

    static restore(saved) { return new FlexibleEightsMatch(saved.id, saved.humanSeats, saved); }
    get players() { return [...this.#players]; }
    get finished() { return this.#match.finished; }
    checkpoint() { return { ...this.#match.checkpoint(), humanSeats: this.players }; }

    view(seat) {
        return { ...this.#match.view(seat), computerSeats: seats.filter(position => !this.#players.includes(position)) };
    }

    releasePlayer(seat) {
        if (!this.#players.includes(seat)) return false;
        this.#players = this.#players.filter(position => position !== seat);
        return true;
    }

    command(seat, request) {
        const result = this.#match.command(seat, request);
        if (result.ok) this.#advance(this.#players);
        return result;
    }

    advanceAbsent(connectedSeats) {
        return connectedSeats.length > 0 && this.#advance(connectedSeats);
    }

    #advance(humans) {
        let changed = false;
        for (let steps = 0; steps < 32; steps++) {
            const board = this.#match.view(null);
            if (board.result || board.roundResult || humans.includes(board.turn)) break;
            const view = this.#match.view(board.turn);
            const playerIndex = seats.indexOf(view.turn);
            const card = chooseCard({
                hand: view.hand, playableCards: view.hand.filter(card => card.playable),
                playerIndex, counts: seats.map(seat => view.counts[seat]),
                direction: view.direction, activeSuit: view.activeSuit, topCard: view.top
            });
            const action = card ? {
                action: 'play', card: card.id,
                ...(card.rank === '8' ? { suit: chooseSuit(view.hand, card.id) } : {})
            } : { action: view.canDraw ? 'draw' : 'pass' };
            const result = this.#match.command(view.turn, {
                id: view.id, revision: view.revision, version: view.version, ...action
            });
            if (!result.ok) throw new Error('Crappy Eights computer action was refused.');
            changed = true;
        }
        return changed;
    }
}

export const GameNightCrapeightsFlexible = createGameNightTable({
    ...rules, Match: FlexibleEightsMatch, mode: 'flex', manualStart: true, minSeats: 1, replaceDepartures: true,
    sides: seats, create: (id, _now, occupied) => new FlexibleEightsMatch(id, occupied)
});
