import { Chess } from '../arcade/games/chess-core.js';
import { ChessMatch, CHESS_MATCH_VERSION } from '../arcade/games/chess-match.js';
import { createGameNightTable } from './game-night-table.mjs';

const rules = {
    name: 'chess',
    version: CHESS_MATCH_VERSION,
    Match: ChessMatch,
    sides: ['w', 'b'],
    finished: match => match.deadline === null,
    project: (match, _seat, now) => match.view(now)
};

export const GameNightChess = createGameNightTable(rules);

const material = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const centralSquares = new Set(['d4', 'e4', 'd5', 'e5']);
const drawOfferActions = new Set(['offer-draw', 'accept-draw', 'decline-draw']);

function chooseComputerMove(view) {
    const legal = new Chess(view.fen).moves({ verbose: true });
    const recent = new Set(view.moves.slice(-12));
    let selected, best = -Infinity;
    for (const move of legal) {
        const capture = move.captured ? 12 * material[move.captured] - material[move.piece] : 0;
        const promotion = move.promotion ? 12 * material[move.promotion] : 0;
        const center = centralSquares.has(move.to) ? 4 : 0;
        const repeat = recent.has(move.lan) ? -5 : 0;
        const score = move.san.endsWith('#') ? Infinity : capture + promotion + center + repeat;
        if (score > best) { selected = move.lan; best = score; }
    }
    return selected;
}

function computerReply(match, view, now) {
    const reply = match.command(view.turn, {
        action: 'move', version: view.version, id: view.id, revision: view.revision, move: chooseComputerMove(view)
    }, now);
    if (!reply.ok) throw new Error('The computer move was refused.');
}

class ComputerChessMatch {
    #match;

    constructor(id, now, saved) {
        this.#match = saved ? ChessMatch.restore(saved) : new ChessMatch(id, now);
    }

    static restore(saved) { return new ComputerChessMatch(saved.id, saved.turnStartedAt, saved); }
    get deadline() { return this.#match.deadline; }
    checkpoint() { return this.#match.checkpoint(); }
    view(now) { return this.#match.view(now); }
    expire(now) { return this.#match.expire(now); }

    command(seat, frame, now) {
        if (seat !== 'w' || drawOfferActions.has(frame?.action)) {
            return { ok: false, reason: 'unavailable' };
        }
        const result = this.#match.command(seat, frame, now);
        if (!result.ok || frame.action !== 'move') return result;
        const view = this.#match.view(now);
        if (view.result || view.turn !== 'b') return result;
        computerReply(this.#match, view, now);
        return result;
    }
}

export const GameNightChessComputer = createGameNightTable({
    ...rules, mode: 'computer', sides: ['w'], computerSeats: { b: '@cpu:black' }, Match: ComputerChessMatch
});


class FlexibleChessMatch {
    #match;
    #players;

    constructor(id, now, players, saved) {
        this.#match = saved ? ChessMatch.restore(saved) : new ChessMatch(id, now);
        this.#players = [...players];
        if (!this.#players.length || !this.#players.every(seat => rules.sides.includes(seat)) ||
            new Set(this.#players).size !== this.#players.length) throw new TypeError('Invalid Chess seats');
    }

    static restore(saved) { return new FlexibleChessMatch(saved.id, null, saved.humanSeats, saved); }
    get deadline() { return this.#match.deadline; }
    checkpoint() { return { ...this.#match.checkpoint(), humanSeats: [...this.#players] }; }

    view(now) {
        const view = this.#match.view(now);
        const computerSeats = rules.sides.filter(seat => !this.#players.includes(seat));
        return { ...view, drawOffer: computerSeats.length ? null : view.drawOffer, computerSeats };
    }

    command(seat, frame, now) {
        if (this.#players.length < rules.sides.length && drawOfferActions.has(frame?.action)) {
            return { ok: false, reason: 'computer-opponent' };
        }
        return this.#match.command(seat, frame, now);
    }
    expire(now) { return this.#match.expire(now); }

    releasePlayer(seat) {
        if (!this.#players.includes(seat)) return false;
        this.#players = this.#players.filter(position => position !== seat);
        return true;
    }

    advanceAbsent(connected, now) {
        if (!connected.length) return false;
        if (this.expire(now)) return true;
        const view = this.#match.view(now);
        if (view.result || connected.includes(view.turn)) return false;
        computerReply(this.#match, view, now);
        return true;
    }
}

export const GameNightChessFlexible = createGameNightTable({
    ...rules, Match: FlexibleChessMatch, mode: 'flex', minSeats: 1, replaceDepartures: true,
    create: (id, now, occupied) => new FlexibleChessMatch(id, now, occupied)
});
