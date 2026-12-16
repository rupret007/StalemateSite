import { expect, it } from 'vitest';
import { getStrategyAction } from '../../play/games/turdjack-engine.js';

const decision = (ranks, up, options = {}) => getStrategyAction({
    playerHand: ranks.map(rank => ({ rank })), dealerUpCard: { rank: up }, ...options
}).action;

it('uses a flexible ace instead of standing on 12 or surrendering a soft hand', () => {
    for (const up of ['4', '5', '6']) {
        expect(decision(['A', 'A'], up)).toBe('hit');
        expect(decision(['A', 'A'], up, { canSplit: true })).toBe('split');
        expect(decision(['10', '2'], up)).toBe('stand');
    }
    expect(decision(['A', '5'], 'K', { canSurrender: true })).toBe('hit');
    expect(decision(['10', '6'], 'K', { canSurrender: true })).toBe('surrender');
});
