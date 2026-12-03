import { TurdanoidBrickRace, TURDANOID_RACE_VERSION } from '../arcade/games/turdanoid-race.js';
import { createGameNightTable } from './game-night-table.mjs';

const rules = {
    name: 'turdanoid',
    version: TURDANOID_RACE_VERSION,
    Match: TurdanoidBrickRace,
    sides: ['a', 'b'],
    finished: match => match.deadline === null,
    project: (match, seat, now) => match.view(seat, now)
};

export const GameNightTurdanoid = createGameNightTable(rules);
export const GameNightTurdanoidComputer = createGameNightTable({
    ...rules, mode: 'computer', sides: ['a'], computerSeats: { b: '@cpu:rival' },
    Match: { restore: saved => new TurdanoidBrickRace(saved.id, null, saved, 0, 'b') },
    create: (id, now) => new TurdanoidBrickRace(id, now, null, undefined, 'b')
});


class FlexibleTurdanoidRace extends TurdanoidBrickRace {
    #players;

    constructor(id, now, players, saved) {
        super(id, now, saved, saved ? 0 : undefined);
        this.#players = [...players];
        if (!saved) this.advanceAbsent(players, now);
    }

    static restore(saved) { return new FlexibleTurdanoidRace(saved.id, null, saved.humanSeats, saved); }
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

export const GameNightTurdanoidFlexible = createGameNightTable({
    ...rules, Match: FlexibleTurdanoidRace, mode: 'flex', manualStart: true, minSeats: 1, replaceDepartures: true,
    create: (id, now, occupied) => new FlexibleTurdanoidRace(id, now, occupied)
});
