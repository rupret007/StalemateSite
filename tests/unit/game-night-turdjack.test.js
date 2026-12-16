import { expect, it } from 'vitest';
import { GameNightTurdJack, GameNightTurdJackFlexible } from '../../hangout-worker/src/game-night-turdjack.mjs';
import { getStrategyAction, INITIAL_BANKROLL, MIN_BET } from '../../hangout-worker/arcade/games/turdjack-engine.js';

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

function bankrollTable(Table, chips, order = []) {
    const id = 'crapjack-minimum', now = Date.now();
    const original = Table.open(id, 'host', id, now);
    if (chips.length > 1) expect(original.join('guest', id, now, 'two')).toBe(true);
    expect(original.start('host', id, now)).toBe(true);
    const saved = original.checkpoint();
    saved.match.seats.one.chips = chips[0];
    if (chips.length > 1) saved.match.seats.two.chips = chips[1];
    saved.match.shoe = [...saved.match.shoe.filter(card => !order.includes(card)), ...order.slice().reverse()];
    const table = Table.restore(saved);
    const view = (who = 'host') => table.view(who, now).match;
    function act(who, action, stake = MIN_BET) {
        const { version, revision } = view(who);
        expect(table.command(who, { id, version, revision, action, chips: stake }, now)).toEqual({ ok: true });
    }
    return { table, view, act, now, id };
}

it('finishes only after the last human hand settles below the minimum and preserves results for replay', () => {
    // Both players get 17 against a dealer 20. Surrender returns five chips.
    const { table, view, act, now, id } = bankrollTable(GameNightTurdJack, [10, 10], [9, 22, 35, 6, 19, 48]);
    act('host', 'wager');
    act('guest', 'wager');
    expect(view()).toMatchObject({ phase: 'play', self: { chips: 0 }, result: null });
    act('host', 'surrender');
    expect(view()).toMatchObject({ phase: 'play', active: 'two', result: null });
    act('guest', 'stand');
    expect(view()).toMatchObject({ phase: 'settled', self: { chips: 5, hands: [{ outcome: 'surrender', returned: 5 }] },
        actions: [], result: { reason: 'table-ended' } });
    expect(view('guest').self.chips).toBe(0);
    const restored = GameNightTurdJack.restore(table.checkpoint());
    expect(restored.view('host', now).match).toEqual(view());
    expect(restored.requestRematch('host', id, 'fresh-table', now)).toBe(true);
    expect(restored.requestRematch('guest', id, 'fresh-table', now)).toBe(true);
    expect(restored.view('host', now).match).toMatchObject({ phase: 'wager', self: { chips: INITIAL_BANKROLL }, result: null });
});

it('keeps a push at 19 playable at exactly the minimum and clears a forced sit-out on refill', () => {
    const { view, act } = bankrollTable(GameNightTurdJack, [10, 10], [9, 22, 35, 8, 19, 47]);
    act('host', 'wager');
    act('guest', 'wager');
    act('host', 'stand');
    act('guest', 'stand');
    expect(view()).toMatchObject({ result: null, self: { chips: MIN_BET, hands: [{ outcome: 'push', returned: MIN_BET }] } });
    act('host', 'next-round');
    expect(view('guest').actions).toContain('recharge');
    act('guest', 'wager', 0);
    act('guest', 'recharge');
    act('host', 'wager');
    expect(view('guest')).toMatchObject({ phase: 'wager', self: { wager: null, chips: INITIAL_BANKROLL }, result: null });
});

it('waits for insurance, then ends a depleted human run even with funded computers', () => {
    // The dealer shows an ace and has blackjack. No human funds remain.
    const { view, act } = bankrollTable(GameNightTurdJackFlexible, [10], [9, 22, 35, 48, 0, 6, 19, 32, 45, 10]);
    act('host', 'wager');
    expect(view()).toMatchObject({ phase: 'insurance', result: null, self: { chips: 0 } });
    act('host', 'skip-cover');
    expect(view()).toMatchObject({ phase: 'settled', self: { chips: 0 }, actions: [], result: { reason: 'table-ended' } });
});

it('honors restored low balances and keeps a funded disconnected seat until it is released', () => {
    const { table, view, now } = bankrollTable(GameNightTurdJackFlexible, [5, MIN_BET]);
    table.advanceAbsent(new Set(['host']), now);
    expect(view().result).toBeNull();
    expect(table.yieldSeat('guest')).toBe(true);
    expect(view().result).toEqual({ reason: 'table-ended' });
    expect(bankrollTable(GameNightTurdJack, [5, 0]).view().actions).toEqual([]);
});

it('a substitute without split permission hits soft 12 against a six', () => {
    const cards = [{ rank: 'A', suit: 'H' }, { rank: 'A', suit: 'S' }];
    expect(getStrategyAction({ playerHand: cards, dealerUpCard: { rank: '6', suit: 'D' } }).action).toBe('hit');
});
