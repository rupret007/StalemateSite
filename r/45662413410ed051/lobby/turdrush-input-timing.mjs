import { RUSH_INPUT_BUFFER_MS, RUSH_LIMIT_TICKS, RUSH_TICKS_PER_SECOND } from '../../../play/games/turdrush-race.js';

// Leave half of the existing input window available for delivery after dispatch.
const localDelayTicks = Math.floor(RUSH_INPUT_BUFFER_MS * RUSH_TICKS_PER_SECOND / 2000);
const futureAllowance = 12;
const batchLimit = 4;

export function planRushInputBatch(pending, { sentAt, dispatchTick, confirmedTick, lastInputTick }) {
    const fresh = confirmedTick >= RUSH_LIMIT_TICKS ? []
        : pending.filter(({ queuedAt }) => sentAt - queuedAt < RUSH_INPUT_BUFFER_MS);
    const dispatchNext = Math.min(RUSH_LIMIT_TICKS, dispatchTick + 1);
    const lastAllowed = Math.min(RUSH_LIMIT_TICKS, dispatchTick + futureAllowance);
    const earliest = Math.max(confirmedTick + 1, lastInputTick);
    const inputs = [];
    let shift = 0;
    for (const { input: [tick, action] } of fresh.slice(0, batchLimit)) {
        const minimum = tick <= dispatchTick - localDelayTicks ? Math.max(earliest, dispatchNext) : earliest;
        const wireTick = Math.max(tick + shift, minimum);
        // Leave the rest for the next paced send if their original spacing no longer fits.
        if (wireTick > lastAllowed) break;
        inputs.push([wireTick, action]);
        shift = wireTick - tick;
    }
    return { inputs, fresh, retimed: shift > 0 };
}

export function predictPendingRushInputs(pending, lastInputTick) {
    if (!pending.length) return [];
    const shift = Math.max(0, lastInputTick - pending[0].input[0]);
    return pending.map(({ input: [tick, action] }) => [Math.min(RUSH_LIMIT_TICKS, tick + shift), action]);
}
