import { findGroup } from '../arcade/games/turdomania-core.js';
import { DUEL_DURATION_MS, findDuelSolution, TurdomaniaDuel, TURDOMANIA_DUEL_VERSION } from '../arcade/games/turdomania-duel.js';
import { createGameNightTable } from './game-night-table.mjs';

const rules = {
    name: 'turdomania',
    version: TURDOMANIA_DUEL_VERSION,
    Match: TurdomaniaDuel,
    sides: ['a', 'b'],
    finished: match => match.deadline === null,
    project: (match, seat, now) => match.view(seat, now)
};


export const GameNightTurdomania = createGameNightTable(rules);

const COMPUTER_INTERVAL_MS = 4200;

function computerTile(board) {
    const solution = findDuelSolution(board);
    if (solution?.length) return solution[0];
    let tile, size = 1;
    for (const [col, stack] of board.entries()) {
        for (const [row, entry] of stack.entries()) {
            const group = findGroup(board, col, row);
            if (group.length <= size) continue;
            size = group.length;
            tile = entry.id;
        }
    }
    return tile;
}

class FlexibleTurdomaniaDuel extends TurdomaniaDuel {
    #players;
    #computer;

    constructor(id, now, players, saved) {
        super(id, now, saved, saved ? 0 : undefined);
        this.#players = [...players];
        this.#computer = saved ? { ...saved.computer } : {};
        if (saved && Object.entries(this.#computer).some(([seat, due]) => !rules.sides.includes(seat) ||
            !Number.isSafeInteger(due) || due < saved.startsAt || due >= saved.startsAt + DUEL_DURATION_MS)) {
            throw new TypeError('Invalid Turdomania computer checkpoint');
        }
        if (!saved) this.advanceAbsent(players, now);
    }

    static restore(saved) { return new FlexibleTurdomaniaDuel(saved.id, null, saved.humanSeats, saved); }
    get players() { return [...this.#players]; }
    checkpoint() { return { ...super.checkpoint(), humanSeats: this.players, computer: { ...this.#computer } }; }

    view(seat, now) {
        return { ...super.view(seat, now), computerSeats: rules.sides.filter(position => !this.#players.includes(position)) };
    }

    releasePlayer(seat) {
        if (!this.#players.includes(seat)) return false;
        this.#players = this.#players.filter(position => position !== seat);
        return true;
    }

    advanceAbsent(connected, now) {
        let changed = this.expire(now);
        if (this.deadline === null) return changed;
        const view = super.view(null, now);
        for (const seat of rules.sides) {
            const due = this.#computer[seat];
            if (Number.isInteger(due) && (connected.includes(seat) || view.players[seat].over)) {
                delete this.#computer[seat];
                changed = true;
            } else if (due === undefined && !connected.includes(seat) && !view.players[seat].over) {
                const next = Math.max(view.startsAt, now) + COMPUTER_INTERVAL_MS;
                if (next >= this.deadline) continue;
                this.#computer[seat] = next;
                changed = true;
            }
        }
        return changed;
    }

    expire(now) {
        let changed = false;
        // Both seats use the same clock, including when a sleeping match catches up.
        while (this.deadline !== null) {
            const seat = rules.sides.filter(position => this.#computer[position] <= now)
                .sort((a, b) => this.#computer[a] - this.#computer[b])[0];
            if (!seat) break;
            const due = this.#computer[seat], view = super.view(seat, due);
            const player = view.players[seat];
            if (!player.over) {
                const tile = computerTile(view.self.board);
                const result = super.command(seat, { id: view.id, version: view.version, action: 'pop', move: player.moves, tile }, due);
                if (!result.ok) throw new Error('Turdomania computer action was refused.');
            }
            const next = due + COMPUTER_INTERVAL_MS;
            if (this.deadline !== null && next < this.deadline && !super.view(seat, due).players[seat].over) {
                this.#computer[seat] = next;
            } else delete this.#computer[seat];
            changed = true;
        }
        return super.expire(now) || changed;
    }
}

export const GameNightTurdomaniaFlexible = createGameNightTable({
    ...rules, Match: FlexibleTurdomaniaDuel, mode: 'flex', manualStart: true, minSeats: 1, replaceDepartures: true,
    create: (id, now, occupied) => new FlexibleTurdomaniaDuel(id, now, occupied)
});
