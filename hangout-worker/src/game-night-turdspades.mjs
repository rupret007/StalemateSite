import { TurdSpadesMatch, SPADES_SEATS, TURDSPADES_MATCH_VERSION } from '../arcade/games/turdspades-match.js';
import { RANK_VALUES, pickNilCoverCard, suggestSpadesBid } from '../arcade/games/turdspades-engine.js';
import { createGameNightTable } from './game-night-table.mjs';

const rules = {
    name: 'turdspades',
    version: TURDSPADES_MATCH_VERSION,
    Match: TurdSpadesMatch,
    create: id => new TurdSpadesMatch(id),
    sides: SPADES_SEATS,
    finished: match => match.finished,
    project: (match, seat) => match.view(seat)
};

export const GameNightTurdSpades = createGameNightTable(rules);

const computerSeats = Object.freeze({ north: '@cpu:north', east: '@cpu:east' });
const partners = { south: 'north', west: 'east', north: 'south', east: 'west' };
const rank = card => RANK_VALUES[card.rank];

// Use the standalone game's high-card estimates and Nil policy.
function computerBid(hand) {
    return suggestSpadesBid(hand);
}

function beats(card, winner, lead) {
    if (card.suit === winner.suit) return rank(card) > rank(winner);
    return card.suit === 'S' || card.suit === lead && winner.suit !== 'S';
}

function computerCard(view) {
    const { turn, bids, tricks, trick } = view;
    const partner = partners[turn];
    const legal = view.hand.filter(card => card.playable).sort((a, b) => rank(a) - rank(b) || a.id - b.id);
    const needsTricks = bids[turn] + bids[partner] > tricks[turn] + tricks[partner];
    if (!trick.length) {
        if (bids[turn] === 0 || !needsTricks) return legal[0];
        return legal.filter(card => card.suit !== 'S').at(-1) ?? legal.at(-1);
    }
    const lead = trick[0].suit;
    const winner = trick.reduce((best, card) => beats(card, best, lead) ? card : best);
    const wins = card => beats(card, winner, lead);
    if (bids[turn] === 0) return legal.filter(card => !wins(card)).at(-1) ?? legal[0];
    const cover = pickNilCoverCard(legal, { partnerBid: bids[partner], winnerPlayer: winner.seat, partner, cardBeatsWinner: wins });
    if (cover) return cover;
    const follow = legal.filter(card => card.suit === lead);
    const eligible = follow.length ? follow : legal.filter(card => card.suit === 'S');
    if (!eligible.length) return legal.at(-1);
    return (needsTricks && winner.seat !== partner ? eligible.find(wins) : null) ?? eligible[0];
}

class ComputerSpadesMatch {
    #match;
    #players;

    constructor(id, players, saved) {
        this.#match = new TurdSpadesMatch(id, saved);
        this.#players = Object.freeze([...players]);
        if (!saved) this.#advance(this.#players);
    }

    get players() { return this.#players; }

    releasePlayer(seat) {
        if (!this.#players.includes(seat)) return false;
        this.#players = Object.freeze(this.#players.filter(player => player !== seat));
        return true;
    }
    get finished() { return this.#match.finished; }
    checkpoint() { return this.#match.checkpoint(); }
    view(seat) { return this.#match.view(seat); }

    command(seat, frame) {
        const result = this.#match.command(seat, frame);
        if (result.ok) this.#advance(this.#players);
        return result;
    }

    advanceAbsent(connectedSeats) {
        return connectedSeats.length > 0 && this.#advance(connectedSeats);
    }

    #advance(humanSeats) {
        let advanced = false;
        let current = this.#match.view(null);
        while (!current.result && ['bid', 'play'].includes(current.phase) && !humanSeats.includes(current.turn)) {
            const view = this.#match.view(current.turn);
            const action = view.phase === 'bid' ? { action: 'bid', bid: computerBid(view.hand) }
                : { action: 'play', card: computerCard(view).id };
            const result = this.#match.command(view.turn, { ...action, version: view.version, id: view.id, revision: view.revision });
            if (!result.ok) throw new Error('Spades computer action was refused.');
            advanced = true;
            current = this.#match.view(null);
        }
        return advanced;
    }
}

class FlexibleSpadesMatch extends ComputerSpadesMatch {
    checkpoint() { return { ...super.checkpoint(), humanSeats: this.players }; }
}

function computerTable(mode, humanCount) {
    const sides = SPADES_SEATS.slice(0, humanCount);
    const cpu = Object.fromEntries(SPADES_SEATS.slice(humanCount).map(seat => [seat, computerSeats[seat]]));
    return createGameNightTable({
        ...rules, mode, sides, computerSeats: cpu,
        Match: { restore: saved => new ComputerSpadesMatch(saved.id, sides, saved) },
        create: id => new ComputerSpadesMatch(id, sides)
    });
}

export const GameNightSpadesPartners = computerTable('partners', 2);
export const GameNightSpadesThree = computerTable('three', 3);
export const GameNightSpadesFlexible = createGameNightTable({
    ...rules, mode: 'flex', manualStart: true, minSeats: 1, replaceDepartures: true,
    Match: {
        restore(saved) {
            return new FlexibleSpadesMatch(saved.id, saved.humanSeats, saved);
        }
    },
    create: (id, _now, occupied) => new FlexibleSpadesMatch(id, occupied),
    project: (match, seat) => ({ ...match.view(seat), computerSeats: SPADES_SEATS.filter(side => !match.players.includes(side)) })
});
