// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { GameNightSpadesPartners, GameNightSpadesThree, GameNightTurdSpades } from '../../hangout-worker/src/game-night-turdspades.mjs';
import { suggestSpadesBid } from '../../hangout-worker/arcade/games/turdspades-engine.js';
import { suggestSpadesBid as suggestPlayBid } from '../../hangout-worker/arcade-browser/games/turdspades-engine.js';

const nilHand = ['2S', '3S', '4S', '2H', '3H', '4H', '5H', '2D', '3D', '4D', '5D', '2C', '3C']
    .map(card => ({ rank: card.slice(0, -1), suit: card.slice(-1) }));
const aceHand = ['AS', 'AH', 'AD', '2H', '3H', '4H', '5D', '6D', '7D', '2C', '3C', '4C', '5C']
    .map(card => ({ rank: card.slice(0, -1), suit: card.slice(-1) }));

const matchId = 'spades-partner-fixture';
const human = { south: 'host', west: 'friend' };
const request = (match, fields) => ({ version: match.version, id: match.id, revision: match.revision, ...fields });

function joinedTable() {
    const table = new GameNightSpadesPartners(matchId, human.south);
    expect(table.hasGuestSeat(matchId, human.south)).toBe(true);
    expect(table.join(human.west, matchId, 0, 'next')).toBe(true);
    return table;
}

describe('TurdSpades with computer partners', () => {
    it('fills the two human seats and keeps each hand private', () => {
        const table = joinedTable();
        expect(table.subjects).toEqual(Object.values(human));
        expect(table.join('extra', matchId, 0, 'next')).toBe(false);
        const host = table.view(human.south), friend = table.view(human.west), spectator = table.view('extra');
        expect(host).toMatchObject({ mode: 'partners', occupied: ['south', 'west'], seat: 'south', waiting: false });
        expect(friend.seat).toBe('west');
        expect(host.match.hand).toHaveLength(13);
        expect(friend.match.hand).toHaveLength(13);
        expect(new Set([...host.match.hand, ...friend.match.hand].map(card => card.id)).size).toBe(26);
        expect(spectator.match.hand).toEqual([]);
        expect(table.command('extra', request(spectator.match, { action: 'bid', bid: 13 })).ok).toBe(false);

        // Older Workers can read the four-seat checkpoint without treating a
        // computer as an admitted beta session or a real room participant.
        const { mode, ...olderCheckpoint } = table.checkpoint();
        expect(mode).toBe('partners');
        expect(GameNightTurdSpades.restore(olderCheckpoint).subjects).toEqual(['host', 'friend', '@cpu:north', '@cpu:east']);
    });

    it.each([
        ['partners', GameNightSpadesPartners, human],
        ['three', GameNightSpadesThree, { ...human, north: 'third-player' }]
    ])('runs legal CPU turns through a complete round, restores hands and rematches in %s mode', (mode, Table, players) => {
        let table = new Table(matchId, players.south);
        for (const [seat, subject] of Object.entries(players).slice(1)) {
            expect(table.join(subject, matchId, 0, seat)).toBe(true);
        }
        const subjects = Object.values(players);
        expect(table.subjects).toEqual(subjects);
        expect(table.view('spectator').match.hand).toEqual([]);
        expect(table.checkpoint()).toMatchObject({ mode, seats: { ...players, east: '@cpu:east' } });
        for (let turn = 0; turn < 14 * subjects.length; turn++) {
            const open = table.view('spectator').match;
            const subject = players[open.turn];
            expect(subject).toBeTruthy();
            const match = table.view(subject).match;
            const action = match.phase === 'bid' ? { action: 'bid', bid: 3 }
                : { action: 'play', card: match.hand.find(card => card.playable).id };
            expect(table.command(subject, request(match, action))).toEqual({ ok: true });
            if (turn === 8) {
                const restored = Table.restore(table.checkpoint());
                for (const viewer of [...subjects, 'spectator']) expect(restored.view(viewer)).toEqual(table.view(viewer));
                table = restored;
            }
        }
        const scored = table.view(human.south).match;
        expect(scored.phase).toBe('round-end');
        expect(Object.values(scored.tricks).reduce((total, value) => total + value, 0)).toBe(13);
        expect(scored.bids.north).not.toBeNull();
        expect(scored.bids.east).not.toBeNull();
        expect(table.view(human.west).match.scores).toEqual(scored.scores);
        expect(table.command(human.south, request(scored, { action: 'resign' })).ok).toBe(true);
        for (const [index, subject] of subjects.entries()) {
            expect(table.requestRematch(subject, matchId, 'spades-next-fixture', 1)).toBe(true);
            if (index < subjects.length - 1) expect(table.view(subject).id).toBe(matchId);
        }
        const next = table.view(human.south);
        expect(next).toMatchObject({ id: 'spades-next-fixture', seat: 'south', match: { round: 1, phase: 'bid', scores: [0, 0] } });
        expect(next.match.hand).toHaveLength(13);
    });

    it('suggests Nil for a blank hand and a stable 1–9 bid for aces', () => {
        expect(suggestSpadesBid(nilHand)).toBe(0);
        expect(suggestPlayBid(nilHand)).toBe(0);
        expect(suggestSpadesBid(aceHand)).toBe(suggestSpadesBid(aceHand));
        expect(suggestSpadesBid(aceHand)).toBeGreaterThanOrEqual(1);
        expect(suggestSpadesBid(aceHand)).toBeLessThanOrEqual(9);
        expect(suggestPlayBid(aceHand)).toBe(suggestSpadesBid(aceHand));
    });

    it('accepts the suggested West bid', () => {
        const table = joinedTable();
        const friend = table.view(human.west).match;
        const bid = suggestSpadesBid(friend.hand);
        expect(table.command(human.west, request(friend, { action: 'bid', bid }))).toEqual({ ok: true });
        expect(table.view(human.west).match.bids.west).toBe(bid);
    });
});
