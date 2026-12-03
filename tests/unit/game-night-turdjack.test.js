import { expect, it } from 'vitest';
import { GameNightTurdJackFlexible } from '../../hangout-worker/src/game-night-turdjack.mjs';
import { INITIAL_BANKROLL, MIN_BET } from '../../hangout-worker/arcade/games/turdjack-engine.js';

it('refills a permanent Crapjack computer without refilling an absent human', () => {
    const id = 'crapjack-bankroll', now = Date.now();
    const host = 'host', guest = 'guest';
    const table = GameNightTurdJackFlexible.open(id, host, id, now);
    expect(table.join(guest, id, now, 'two')).toBe(true);
    expect(table.start(host, id, now)).toBe(true);
    const saved = table.checkpoint();
    saved.match.seats.two.chips = MIN_BET - 1;
    saved.match.seats.three.chips = MIN_BET - 2;
    // Older tables automatically left a depleted computer sitting out.
    saved.match.seats.three.wager = 0;
    const resumed = GameNightTurdJackFlexible.restore(saved);

    expect(resumed.advanceAbsent(new Set([host]), now)).toBe(true);
    expect(resumed.view(guest, now)).toMatchObject({
        seat: 'two', occupied: ['one', 'two'], match: {
            phase: 'wager', computerSeats: ['three', 'four'],
            table: { two: { wager: 0, ready: true }, three: { wager: MIN_BET, ready: true } },
            self: { chips: MIN_BET - 1, wager: 0 }
        }
    });
    expect(resumed.checkpoint().match.seats.three.chips).toBe(INITIAL_BANKROLL);
    expect(resumed.advanceAbsent(new Set([host]), now)).toBe(false);
});
