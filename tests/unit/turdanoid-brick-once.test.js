import { describe, expect, it } from 'vitest';
import { brickRaceWall, TurdanoidBrickRace } from '../../play/games/turdanoid-race.js';

describe('Turdanoid brick race scoring', () => {
    it('awards a destroyed brick once and not again when the ball replays its cleared cell', () => {
        const seed = 0;
        const race = new TurdanoidBrickRace('race-12345', 1_000_000, null, seed);
        const wall = brickRaceWall(seed);
        const checkpoint = race.checkpoint();
        const targetId = wall.bricks.findIndex(brick => brick.c === 4 && brick.r === 0);
        const keeperId = wall.bricks.findIndex((brick, id) => id !== targetId && brick.c !== 4 && !brick.indestructible);
        const target = wall.bricks[targetId];
        const run = checkpoint.racers.a.run;
        for (let id = 0; id < wall.bricks.length; id += 1) {
            if (id !== targetId && id !== keeperId && !wall.bricks[id].indestructible) {
                run.hp[id] = 0;
            }
        }
        run.broken = run.hp.filter(hp => hp === 0).length;
        run.ball = {
            x: target.x + target.w / 2,
            y: target.y + target.h + 9,
            r: 8,
            vx: 0,
            vy: -5,
            stuck: false
        };
        const match = TurdanoidBrickRace.restore(checkpoint);
        const inClearedCell = ball => ball.x + ball.r > target.x && ball.x - ball.r < target.x + target.w &&
            ball.y + ball.r > target.y && ball.y - ball.r < target.y + target.h;
        const scores = [];
        let crossingsAfterBreak = 0;
        let previous = 0;
        for (let tick = 1; tick <= 400; tick += 1) {
            const at = checkpoint.startsAt + tick * 1000 / 60 + 1;
            match.expire(at);
            const { run: own } = match.view('a', at).runner;
            if (own.score !== previous) {
                scores.push(own.score);
                previous = own.score;
            }
            if (scores.length && inClearedCell(own.ball)) {
                crossingsAfterBreak += 1;
            }
        }
        const final = match.view('a', checkpoint.startsAt + 7000).runner.run;
        // Level 1, no combo: hit (10 + 1 * 2) plus destroy (5 * 1) = 17, once.
        expect(scores).toEqual([17]);
        expect(crossingsAfterBreak).toBeGreaterThan(0);
        expect(final.score).toBe(17);
        expect(final.hp[targetId]).toBe(0);
        expect(final.hp[keeperId]).toBe(1);
        expect(final.status).toBe('play');
    });
});
