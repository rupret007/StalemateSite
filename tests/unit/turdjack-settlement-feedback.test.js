import { expect, it } from 'vitest';
import { momentKindFromStatus } from '../../play/games/turdjack-moments.js';
import { chipSettlementKind } from '../../play/games/turdjack-chip-motion.js';
import { settlementBurstKind } from '../../play/games/turdjack-fx.js';

it.each([
    ['both players have blackjack', 'Double blackjack. Push: $35 bet returned.', 'push', 'push', null],
    ['both have blackjack and insurance wins', 'Double blackjack. Push: $35 bet returned. Insurance hit for $51.', 'push', 'push', 'pay'],
    ['player has not chosen even money', 'Choose whether to take even money.', null, null, null],
    ['only insurance is lost', 'No dealer blackjack. Insurance burned for $17. Round live. Hit, stand, double, split, or surrender if the hand is ugly.', null, null, null],
    ['player accepts even money', 'Even money locked. You bank $70 and skip the sweat.', 'blackjack', null, 'pay'],
    ['player alone has blackjack', 'Blackjack! Paid $88 at 3:2.', 'blackjack', 'blackjack', 'pay'],
    ['dealer alone has blackjack', 'Dealer blackjack. You got flushed.', null, null, 'sweep'],
    ['equal totals return the stake', 'Main hand pushes at 19. $35 bet returned. Bankroll unchanged.', 'push', 'push', null],
    ['player goes over 21', 'Main hand busts. Dealer chills. No draw needed.', 'bust', 'bust', 'sweep']
])('%s gives the correct round and chip feedback', (_label, text, moment, burst, chips) => {
    expect(momentKindFromStatus(text)).toBe(moment);
    expect(settlementBurstKind(text)).toBe(burst);
    expect(chipSettlementKind(text)).toBe(chips);
});
