// @vitest-environment node
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';

const source = readFileSync(new URL('../../play/game.js', import.meta.url), 'utf8');

function startGameClock() {
    let scheduled;
    let elapsedSteps = 0;
    const Game = runInNewContext(source + '\nGame', {
        window: { addEventListener() {} },
        requestAnimationFrame(callback) {
            scheduled = callback;
            return 1;
        },
        cancelAnimationFrame() {
            scheduled = null;
        }
    });
    const game = Object.assign(Object.create(Game.prototype), {
        animationFrameId: null,
        gameRunning: true,
        paused: false,
        canvas: { width: 960 },
        paddle: { x: 0, width: 120, speed: 10 },
        controls: { left: false, right: true },
        ui: {
            status: { textContent: 'Ball launched. Keep the chain alive.' },
            pauseOverlay: { style: { display: 'none' } }
        },
        update() {
            this.updatePaddleFromControls();
            elapsedSteps++;
        },
        render() {}
    });
    game.stopGameLoop();
    game.ensureGameLoopRunning();
    return {
        game,
        frameAt(timestamp) {
            const callback = scheduled;
            scheduled = null;
            expect(callback).toBeTypeOf('function');
            callback(timestamp);
        },
        elapsedSteps: () => elapsedSteps
    };
}

it.each([30, 60, 120])('moves the paddle at the same speed on a %i Hz display', refreshRate => {
    const { game, frameAt, elapsedSteps } = startGameClock();
    const start = 1_000;
    frameAt(start);
    for (let frame = 1; frame <= 0.4 * refreshRate; frame++) {
        frameAt(start + frame * 1_000 / refreshRate + 0.01);
    }
    expect(elapsedSteps()).toBe(24);
    expect(game.paddle.x).toBe(240);
});

it('limits catch-up after a stalled display to five physics steps', () => {
    const { game, frameAt, elapsedSteps } = startGameClock();
    frameAt(1_000);
    frameAt(21_000);
    expect(elapsedSteps()).toBe(5);
    expect(game.paddle.x).toBe(50);
});

it('restores the play status and discards time spent paused before resuming', () => {
    const { game, frameAt, elapsedSteps } = startGameClock();
    frameAt(1_000);
    frameAt(1_017);
    game.togglePause(true);
    game.togglePause(true);
    expect(game.ui.pauseOverlay.style.display).toBe('block');
    expect(game.ui.status.textContent).toBe('Game paused.');

    game.togglePause(false);
    expect(game.ui.pauseOverlay.style.display).toBe('none');
    expect(game.ui.status.textContent).toBe('Ball launched. Keep the chain alive.');
    frameAt(21_017);
    expect(elapsedSteps()).toBe(1);
    frameAt(21_034);
    expect(elapsedSteps()).toBe(2);
});
