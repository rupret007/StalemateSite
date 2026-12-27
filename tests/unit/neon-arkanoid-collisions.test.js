// @vitest-environment node
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';

const source = readFileSync(new URL('../../play/game.js', import.meta.url), 'utf8');
const Game = runInNewContext(source + '\nGame', { window: { addEventListener() {} } });

function collide(types, powers) {
    const game = Object.assign(Object.create(Game.prototype), {
        blocks: types.map((type, index) => ({
            type, x: index * 50, y: 64, width: 46, height: 20, health: 1, value: 20
        })),
        activePowerUps: powers, balls: [], powerUpDrops: [{}],
        score: 0, totalBlocksBroken: 0, combo: 0, runBestCombo: 0, blocksSinceDrop: 0,
        config: {}, screenShake: 0, spawnFloatText() {}, spawnBurstParticles() {}, playSound() {}
    });
    game.handleBallBlockCollision({ x: game.blocks.at(-1).x + 23, y: 88, radius: 8, dx: 0, dy: -6 });
    return game;
}

it('resolves nested explosions even when the next brick was already destroyed', () => {
    const game = collide(['normal', 'explosive', 'explosive'], {});
    expect(game.blocks).toHaveLength(0);
    expect(game.totalBlocksBroken).toBe(3);
    expect(game.score).toBe(22 + 24 + 27);
});

it('continues a piercing hit after its explosion clears the adjacent brick', () => {
    const game = collide(['normal', 'explosive'], { fireBall: 10 });
    expect(game.blocks).toHaveLength(0);
    expect(game.totalBlocksBroken).toBe(2);
    expect(game.score).toBe(22 + 24);
});
