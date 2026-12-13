// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { planRushInputBatch, predictPendingRushInputs } from '../../r/45662413410ed051/lobby/turdrush-input-timing.mjs';
import { RUSH_INPUT_BUFFER_MS, RUSH_LIMIT_TICKS, TurdRushRace, rushRaceTick } from '../../hangout-worker/arcade/games/turdrush-race.js';

const intent = (tick, action, queuedAt) => Object.freeze({ input: Object.freeze([tick, action]), queuedAt });
const budget = (overrides = {}) => ({
    sentAt: 1000, dispatchTick: 120, confirmedTick: 80, lastInputTick: 0, ...overrides
});

describe('Turd Rush input timing', () => {
    it.each([
        { moves: [840, 1980], picks: [0, 1], winner: 'b' },
        { moves: [1980, 840], picks: [1, 0], winner: 'a' },
        { moves: [4400, 4980], picks: [3, 3], winner: null }
    ])('ranks identical crashes correctly for opening picks $picks', ({ moves, picks, winner }) => {
        const id = 'pick-timing';
        const race = new TurdRushRace(id, 10000, null, 1);
        const start = race.view('a', 10000).startsAt;
        // Seed 1 puts a hazard in the left lane at 100 m. Apply in time order.
        for (const i of (moves[0] < moves[1] ? [0, 1] : [1, 0])) {
            const t = start + moves[i];
            const event = { id, version: 1, action: 'input', sequence: 1, inputs: [[rushRaceTick(start, t), 'left']] };
            expect(race.command(i ? 'b' : 'a', event, t + 90).ok).toBe(true);
        }
        race.expire(start + 13000);
        const { players, result } = race.view('a', start + 13000);
        expect([players.a.status, players.b.status]).toEqual(['crashed', 'crashed']);
        expect(players.a.distance).toBe(players.b.distance);
        expect(Math.floor(players.a.distance)).toBe(99);
        expect([players.a.picks, players.b.picks]).toEqual(picks);
        expect(result).toMatchObject({ reason: 'course', winner });
    });

    it.each([
        {
            label: '225 ms in the local queue', receivedAt: 10869, queuedAt: 11559, sentAt: 11784,
            matchAt: 5945, beforeReceipt: 5941, openingTick: 234, openingReceipt: 2154,
            originalTick: 797, wireTick: 824, confirmedTick: 800, receipt: 6989, checkAt: 7220
        },
        {
            label: '114 ms in the local queue', receivedAt: 11436, queuedAt: 11446, sentAt: 11560,
            matchAt: 6279, beforeReceipt: 6270, openingTick: 230, openingReceipt: 2179,
            originalTick: 755, wireTick: 769, confirmedTick: 756, receipt: 6628, checkAt: 6800
        }
    ])('accepts a reconnect move after $label using the unchanged authority', trace => {
        const id = 'narrow-reconnect';
        const makeRace = () => {
            const race = new TurdRushRace(id, 10000, null, 1);
            const start = race.view('b', 10000).startsAt;
            const send = (sequence, inputs, arrival) => race.command('b', {
                id, version: 1, action: 'input', sequence, inputs
            }, start + arrival);
            expect(send(1, [[trace.openingTick, 'left']], trace.openingReceipt).ok).toBe(true);
            race.expire(start + trace.beforeReceipt);
            return { race, start, send };
        };
        const original = makeRace();
        expect(original.send(2, [[trace.originalTick, 'right']], trace.receipt)).toMatchObject({ ok: false, reason: 'late-input' });
        expect(original.race.view('b', original.start + trace.receipt)).toMatchObject({ tick: trace.confirmedTick, runner: { sequence: 1 } });

        const corrected = makeRace();
        const snapshot = corrected.race.view('b', corrected.start + trace.matchAt);
        const { receivedAt, queuedAt, sentAt } = trace;
        const currentTick = now => rushRaceTick(corrected.start, snapshot.at + now - receivedAt);
        const queued = Object.freeze([intent(currentTick(queuedAt) + 1, 'right', queuedAt)]);
        expect(queued[0].input).toEqual([trace.originalTick, 'right']);
        const plan = planRushInputBatch(queued, {
            sentAt, dispatchTick: currentTick(sentAt),
            confirmedTick: snapshot.runner.tick, lastInputTick: snapshot.runner.lastInputTick
        });
        expect(plan.inputs).toEqual([[trace.wireTick, 'right']]);
        expect(plan.retimed).toBe(true);
        expect(corrected.send(2, plan.inputs, trace.receipt).ok).toBe(true);
        corrected.race.expire(corrected.start + trace.checkAt);
        expect(corrected.race.view('b', corrected.start + trace.checkAt)).toMatchObject({
            id, runner: { sequence: 2, run: { player: { lane: 1 } } }
        });
    });

    it('preserves normal timing, ordering and original pending values', () => {
        const queued = Object.freeze([intent(121, 'left', 998), intent(126, 'jump', 999)]);
        const plan = planRushInputBatch(queued, budget());
        expect(plan.fresh).toEqual(queued);
        expect(plan.inputs).toEqual([[121, 'left'], [126, 'jump']]);
        expect(plan.retimed).toBe(false);
        expect(queued[0].input).toEqual([121, 'left']);
    });

    it('retimes overdue moves in order and defers spacing beyond the future window', () => {
        const queued = [intent(97, 'left', 785), intent(103, 'jump', 835), intent(124, 'slide', 992)];
        const plan = planRushInputBatch(queued, budget());
        expect(plan.inputs).toEqual([[121, 'left'], [127, 'jump']]);
        expect(plan.fresh.slice(plan.inputs.length)).toEqual([queued[2]]);
        expect(predictPendingRushInputs([queued[2]], plan.inputs.at(-1)[0])).toEqual([[127, 'slide']]);
        expect(queued.map(({ input }) => input[0])).toEqual([97, 103, 124]);
    });

    it('keeps the in-flight ordering floor and the original batch limit', () => {
        const started = [intent(118, 'left', 970), intent(120, 'right', 984)];
        expect(planRushInputBatch(started, budget({ lastInputTick: 129 })).inputs)
            .toEqual([[129, 'left'], [131, 'right']]);
        const queued = Array.from({ length: 6 }, (_, index) => intent(118 + index, 'jump', 950 + index));
        expect(planRushInputBatch(queued, budget()).inputs).toHaveLength(4);
    });

    it('expires old intents and never schedules a move after the last race tick', () => {
        const expired = intent(81, 'left', 1000 - RUSH_INPUT_BUFFER_MS);
        const fresh = intent(121, 'right', 1000 - RUSH_INPUT_BUFFER_MS + 1);
        expect(planRushInputBatch([expired, fresh], budget())).toMatchObject({
            fresh: [fresh], inputs: [[121, 'right']]
        });
        const end = [intent(RUSH_LIMIT_TICKS - 20, 'slide', 800)];
        expect(planRushInputBatch(end, budget({
            dispatchTick: RUSH_LIMIT_TICKS, confirmedTick: RUSH_LIMIT_TICKS - 8
        })).inputs).toEqual([[RUSH_LIMIT_TICKS, 'slide']]);
        expect(planRushInputBatch(end, budget({
            dispatchTick: RUSH_LIMIT_TICKS, confirmedTick: RUSH_LIMIT_TICKS
        }))).toMatchObject({ inputs: [], fresh: [] });
    });
});
