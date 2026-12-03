import { TurdRushRace, TURD_RUSH_RACE_VERSION } from '../arcade/games/turdrush-race.js';
import { createGameNightTable } from './game-night-table.mjs';

const rules = {
    name: 'turdrush',
    version: TURD_RUSH_RACE_VERSION,
    Match: TurdRushRace,
    sides: ['a', 'b'],
    finished: match => match.deadline === null,
    project: (match, seat, now) => match.view(seat, now)
};


export const GameNightTurdRush = createGameNightTable(rules);

class FlexibleTurdRushRace extends TurdRushRace {
    #players;

    constructor(id, now, players, saved) {
        super(id, now, saved, saved ? 0 : undefined);
        this.#players = [...players];
        if (!saved) this.advanceAbsent(players, now);
    }

    static restore(saved) { return new FlexibleTurdRushRace(saved.id, null, saved.humanSeats, saved); }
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

export const GameNightTurdRushFlexible = createGameNightTable({
    ...rules, Match: FlexibleTurdRushRace, mode: 'flex', manualStart: true, minSeats: 1, replaceDepartures: true,
    create: (id, now, occupied) => new FlexibleTurdRushRace(id, now, occupied)
});
