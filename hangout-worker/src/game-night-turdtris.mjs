import { TurdtrisMatch, TURDTRIS_MATCH_VERSION } from '../arcade/games/turdtris-match.js';
import { createGameNightTable } from './game-night-table.mjs';

const rules = {
    name: 'turdtris',
    version: TURDTRIS_MATCH_VERSION,
    Match: TurdtrisMatch,
    sides: ['a', 'b'],
    finished: match => match.deadline === null,
    project: (match, seat, now) => match.view(seat, now)
};


export const GameNightTurdtris = createGameNightTable(rules);

class FlexibleTurdtrisMatch extends TurdtrisMatch {
    #players;

    constructor(id, now, players, saved) {
        super(id, now, saved, saved ? 0 : undefined);
        this.#players = [...players];
        if (!saved) this.advanceAbsent(players, now);
    }

    static restore(saved) { return new FlexibleTurdtrisMatch(saved.id, null, saved.humanSeats, saved); }
    get players() { return [...this.#players]; }
    checkpoint() { return { ...super.checkpoint(), humanSeats: this.players }; }

    view(seat, now) {
        return { ...super.view(seat, now), computerSeats: rules.sides.filter(position => !this.#players.includes(position)) };
    }

    releasePlayer(seat) {
        if (!this.#players.includes(seat)) return false;
        this.#players = this.#players.filter(position => position !== seat);
        return true;
    }

    advanceAbsent(connected, now) {
        return this.setComputers(rules.sides.filter(seat => !connected.includes(seat)), now);
    }
}

export const GameNightTurdtrisFlexible = createGameNightTable({
    ...rules, Match: FlexibleTurdtrisMatch, mode: 'flex', manualStart: true, minSeats: 1, replaceDepartures: true,
    create: (id, now, occupied) => new FlexibleTurdtrisMatch(id, now, occupied)
});
