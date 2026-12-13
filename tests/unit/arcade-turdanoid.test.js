import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { advanceBrickRacer, BRICK_HEIGHT, brickRacePaddle, brickRaceWall, TurdanoidBrickRace } from '../../play/games/turdanoid-race.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const client = vi.hoisted(() => ({ sent: [], handlers: null }));

vi.mock('../../r/45662413410ed051/lobby/game-night-match-client.mjs', async original => ({
    ...await original(),
    matchConnectionErrors: {},
    createGameNightMatchClient: options => {
        client.handlers = options;
        return {
            start() {},
            stop() {},
            send(frame) { client.sent.push(JSON.parse(JSON.stringify(frame))); return true; }
        };
    }
}));

const { mountArcadeTurdanoid } = await import('../../r/45662413410ed051/lobby/arcade-turdanoid.mjs');

const launchWaitText = 'Launch is not active yet. The countdown is still running.';
const race = new TurdanoidBrickRace('race-12345', 50_000, null, 1);

function canvasStub(strokes) {
    let proxy, strokeStyle;
    const node = function stub() { return proxy; };
    proxy = new Proxy(node, {
        get(_target, prop) {
            if (prop === 'stroke') return () => strokes.push(strokeStyle);
            return prop === 'a' ? 1 : proxy;
        },
        set(_target, prop, value) {
            if (prop === 'strokeStyle') strokeStyle = value;
            return true;
        },
        apply: () => proxy
    });
    return proxy;
}

function pointer(target, type, x, y, pointerId = 1) {
    target.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId, button: 0, isPrimary: true, clientX: x, clientY: y
    }));
}

function inputs() {
    return client.sent.flatMap(frame => frame.action === 'input' ? frame.inputs : []);
}

it('simulates the computer on the same wall and resumes the same race from a checkpoint', () => {
    const id = 'race-computer-fixture', start = 50_000, seed = 17;
    const match = new TurdanoidBrickRace(id, start, null, seed, 'b');
    match.expire(start + 14_000);
    const saved = match.checkpoint();
    expect(saved.racers.a.run.serves).toBe(0);
    expect(saved.racers.b.run.serves).toBeGreaterThan(0);
    expect(saved.racers.b.run.score).toBeGreaterThan(0);
    const restored = new TurdanoidBrickRace(id, null, saved, 0, 'b');
    match.expire(start + 25_000);
    restored.expire(start + 25_000);
    expect(restored.checkpoint()).toEqual(match.checkpoint());
});

describe('Turdanoid Brick Race power timing', () => {
    const now = 50_000, seed = 18, id = 'race-power-fixture';
    const fresh = () => new TurdanoidBrickRace(id, now, null, seed).checkpoint();

    it.each(['wide', 'sticky', 'slow'])('collects %s, then clears all powers and drops on life loss', power => {
        const checkpoint = fresh();
        const wall = brickRaceWall(seed);
        const run = checkpoint.racers.a.run;
        const paddle = brickRacePaddle(run);
        const drop = wall.bricks.findIndex(brick => brick.drop === power);
        expect(drop).toBeGreaterThanOrEqual(0);
        run.capsules.push({ id: drop, kind: power, x: paddle.x, y: paddle.y - 1 });
        advanceBrickRacer(checkpoint.racers.a, 1, wall, seed);
        expect(run.powers[power]).toBe(720);
        expect(run.capsules).toHaveLength(0);

        Object.assign(run.ball, { x: 10, y: BRICK_HEIGHT + 9, vx: 0, vy: 5, stuck: false });
        advanceBrickRacer(checkpoint.racers.a, 2, wall, seed);
        expect(run.lives).toBe(2);
        expect(run.ball.stuck).toBe(true);
        expect(run.powers).toEqual({ wide: 0, sticky: 0, slow: 0 });
    });

    it('uses the actual Wide Load width on pickup and expiry ticks', () => {
        for (const pickup of [true, false]) {
            const checkpoint = fresh();
            const run = checkpoint.racers.a.run;
            const paddle = brickRacePaddle(run);
            const wall = brickRaceWall(seed);
            const drop = wall.bricks.findIndex(brick => brick.drop === 'wide');
            if (pickup) run.capsules.push({ id: drop, kind: 'wide', x: paddle.x, y: paddle.y - 1 });
            else run.powers.wide = 1;
            // This return is just outside the usual paddle and inside the wide one.
            Object.assign(run.ball, { x: paddle.x + 52, y: paddle.y - run.ball.r - .25, vx: 0, vy: 5, stuck: false });
            advanceBrickRacer(checkpoint.racers.a, 1, wall, seed);
            expect(run.rebounds).toBe(pickup ? 1 : 0);
            expect(brickRacePaddle(run).w).toBe(pickup ? 116 : 82);
        }
    });

    it('slows travel until Air Freshener expires without changing serve speed', () => {
        const checkpoint = fresh();
        const run = checkpoint.racers.a.run;
        const wall = brickRaceWall(seed);
        Object.assign(run.ball, { x: 240, y: 300, vx: 0, vy: -5, stuck: false });
        run.powers.slow = 2;
        advanceBrickRacer(checkpoint.racers.a, 1, wall, seed);
        expect(run.ball.y).toBeCloseTo(298.05);
        expect(run.ball.vy).toBe(-5);
        advanceBrickRacer(checkpoint.racers.a, 2, wall, seed);
        expect(run.ball.y).toBeCloseTo(295.55);
        expect(run.powers.slow).toBe(0);
    });

    it('catches a ball with Plunger Catch and lets the player serve it again', () => {
        const checkpoint = fresh();
        const racer = checkpoint.racers.a;
        const paddle = brickRacePaddle(racer.run);
        const wall = brickRaceWall(seed);
        racer.run.powers.sticky = 4;
        Object.assign(racer.run.ball, { y: paddle.y - racer.run.ball.r - .25, vx: 0, vy: 5, stuck: false });
        advanceBrickRacer(racer, 1, wall, seed);
        expect(racer.run.ball.stuck).toBe(true);
        racer.queue.push([2, 'serve']);
        advanceBrickRacer(racer, 2, wall, seed);
        expect(racer.run.serves).toBe(1);
        expect(racer.run.ball.stuck).toBe(false);
    });
});

describe('Turdanoid brick race phone friction', () => {
    it('keeps a full-width board in the short landscape brick rules', () => {
        const css = readFileSync(path.join(root, 'r/45662413410ed051/lobby/lobby.css'), 'utf8');
        const start = css.indexOf('@media (max-height: 450px) and (max-width: 980px) and (orientation: landscape)');
        expect(start).toBeGreaterThanOrEqual(0);
        const landscape = css.slice(start, css.indexOf('@media (prefers-reduced-motion: reduce)', start));
        const brickRules = [...landscape.matchAll(/([^{}]+)\{([^{}]+)\}/g)]
            .filter(([, selector]) => selector.includes('brick'));
        expect(brickRules.length).toBeGreaterThan(0);
        for (const [, selector] of brickRules) expect(selector).toContain('.arcade-brick-race');
        const board = brickRules.find(([, selector]) => selector.includes('.brick-race-board'));
        const layout = brickRules.find(([, selector]) => selector.includes('.brick-race-layout'));
        expect(board[2]).toMatch(/width:\s*100%/);
        expect(board[2]).toMatch(/max-width:\s*none/);
        expect(layout[2]).toMatch(/minmax\(0,\s*1fr\)\s+4\.75rem/);
        expect(landscape).not.toMatch(/\.brick-race-layout,\s*\.brick-race-rail/);
    });

    it('explains a disabled Launch during the countdown and hides that hint in play', () => {
        const view = mount();
        view.publish(50_000);
        view.pump();
        expect(view.hint.hidden).toBe(false);
        expect(view.hint.textContent).toBe(launchWaitText);
        expect(view.launch.disabled).toBe(true);
        expect(view.launch.getAttribute('aria-describedby')).toBe('brick-race-launch-wait');
        view.publish(54_000);
        view.pump();
        expect(view.hint.hidden).toBe(true);
        expect(view.hint.textContent).toBe('');
        expect(view.launch.hasAttribute('aria-describedby')).toBe(false);
        expect(view.launch.disabled).toBe(false);
        expect(view.table.dataset.phase).toBe('play');
    });

    it('launches from a tap on the stuck ball and lets a drag only aim', () => {
        const source = readFileSync(path.join(root, 'r/45662413410ed051/lobby/arcade-turdanoid.mjs'), 'utf8');
        expect(source.match(/queue\('serve'\)/g)).toEqual(["queue('serve')"]);
        const view = mount();
        view.publish(54_000);
        view.pump();
        const ball = view.ballPoint();
        pointer(view.board, 'pointerdown', ball.x, ball.y);
        pointer(view.board, 'pointerup', ball.x + 2, ball.y + 1);
        pointer(view.board, 'pointerdown', ball.x, ball.y);
        pointer(view.board, 'pointerup', ball.x, ball.y);
        view.launch.click();
        view.pump();
        expect(inputs().filter(([, action]) => action === 'serve')).toHaveLength(1);

        client.sent.length = 0;
        pointer(view.board, 'pointerdown', ball.x, ball.y);
        pointer(view.board, 'pointermove', ball.x + 24, ball.y);
        pointer(view.board, 'pointerup', ball.x + 36, ball.y);
        view.pump();
        expect(inputs().some(([, action]) => action === 'serve')).toBe(false);
        expect(inputs().some(([, action]) => action === 'aim')).toBe(true);
        expect(view.table.dataset.stuck).toBe('false');
    });

    it('does not launch from a tap away from the stuck ball', () => {
        const view = mount();
        view.publish(54_000);
        view.pump();
        client.sent.length = 0;
        pointer(view.board, 'pointerdown', 8, 8);
        pointer(view.board, 'pointerup', 9, 8);
        view.pump();
        expect(inputs().some(([, action]) => action === 'serve')).toBe(false);
        expect(inputs().some(([, action]) => action === 'aim')).toBe(true);
        expect(view.table.dataset.stuck).toBe('true');
    });

    it('sends one valid launch after a snapshot arrives 200 ms late', () => {
        const now = vi.spyOn(performance, 'now').mockReturnValue(10);
        try {
            const view = mount();
            view.publish(54_000);
            view.pump(100);
            now.mockReturnValue(310);
            view.publish(54_100);
            view.launch.click();
            view.launch.click();
            view.pump(200);
            const frames = client.sent.filter(frame => frame.action === 'input');
            expect(frames).toHaveLength(1);
            expect(frames[0].inputs.map(input => input[1])).toEqual(['serve']);
            const server = new TurdanoidBrickRace('race-12345', 50_000, null, 1);
            const arrival = 54_300 + 220;
            expect(server.command('b', { ...frames[0], version: 1 }, arrival)).toEqual({ ok: true });
            server.expire(arrival + 320);
            expect(server.view('b', arrival + 320).runner.run.serves).toBe(1);
        } finally {
            now.mockRestore();
        }
    });

    it('discards the previous launch clock when reconnecting', () => {
        const now = vi.spyOn(performance, 'now').mockReturnValue(10);
        try {
            const view = mount();
            view.publish(54_000);
            view.pump(100);
            client.handlers.onStatus('connecting');
            now.mockReturnValue(310);
            view.publish(54_100);
            view.pump(200);
            expect(view.launch.disabled).toBe(false);
            view.launch.click();
            view.pump(1);
            const [frame] = client.sent.filter(frame => frame.action === 'input');
            expect(frame.inputs.map(input => input[1])).toEqual(['serve']);
            const server = new TurdanoidBrickRace('race-12345', 50_000, null, 1);
            expect(server.command('b', { ...frame, version: 1 }, 54_100)).toEqual({ ok: true });
        } finally {
            now.mockRestore();
        }
    });

    it('confirms one launch when a frame stalls before the usual network delay', () => {
        const now = vi.spyOn(performance, 'now').mockReturnValue(10);
        try {
            const view = mount();
            const snapshot = 54_000;
            view.publish(snapshot);
            view.pump(100);
            now.mockReturnValue(110);
            view.launch.click();
            view.launch.click();
            view.board.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
            view.board.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }));
            now.mockReturnValue(140);
            view.publish(snapshot + 130);

            // A 140 ms UI stall elapsed before the send, followed by 220 ms in transit.
            now.mockReturnValue(250);
            view.pump(140);
            const [frame] = client.sent.filter(frame => frame.action === 'input');
            expect(frame.inputs.map(input => input.slice(1))).toEqual([['serve'], ['axis', 1], ['axis', 0]]);
            const ticks = frame.inputs.map(([tick]) => tick);
            expect(ticks).toEqual(ticks.toSorted((a, b) => a - b));

            const server = new TurdanoidBrickRace('race-12345', 50_000, null, 1);
            const arrival = snapshot + 100 + 140 + 220;
            expect(server.command('b', { ...frame, version: 1 }, arrival)).toEqual({ ok: true });
            expect(view.table.dataset.stuck).toBe('true');

            // The predicted serve plays before the server acknowledgement arrives.
            view.launch.click();
            now.mockReturnValue(330);
            view.pump(80);
            expect(view.table.dataset.sequence).toBe('0');
            expect(view.table.dataset.stuck).toBe('false');
            expect(inputs().filter(([, action]) => action === 'serve')).toHaveLength(1);
            server.expire(arrival + 320);
            expect(server.view('b', arrival + 320).runner.run).toMatchObject({ serves: 1, axis: 0 });
        } finally {
            now.mockRestore();
        }
    });

    it.each(['pointercancel', 'lostpointercapture', 'keyboard'])(
        'does not retry a rejected aim after %s supersedes the drag', interrupt => {
            const view = mount();
            view.publish(54_000);
            view.pump();
            pointer(view.board, 'pointerdown', 40, 170);
            pointer(view.board, 'pointermove', 170, 170);
            view.pump(100);
            expect(inputs().map(([, action]) => action)).toEqual(['aim']);

            client.handlers.onError('late-input');
            expect(client.sent.at(-1)).toEqual({ action: 'sync' });
            if (interrupt === 'keyboard') {
                view.board.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
            } else pointer(view.board, interrupt, 170, 170);
            view.publish(54_200);
            view.pump(300);

            expect(inputs().map(([, action]) => action)).toEqual(interrupt === 'keyboard' ? ['aim', 'axis'] : ['aim']);
        }
    );

    it.each(['window blur', 'board then window blur', 'page hidden'])('sends a held-key release before rendering pauses after %s', event => {
        const view = mount({ coarse: false });
        view.publish(54_000);
        view.pump();
        view.board.focus();
        expect(document.activeElement).toBe(view.board);
        view.board.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
        view.pump(100);
        const axes = () => inputs().filter(([, action]) => action === 'axis').map(([, , value]) => value);
        expect(axes()).toEqual([-1]);

        if (event === 'page hidden') {
            const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
            try { document.dispatchEvent(new Event('visibilitychange')); }
            finally { hidden.mockRestore(); }
        } else {
            if (event === 'board then window blur') view.board.blur();
            window.dispatchEvent(new Event('blur'));
        }
        // Hidden tabs can suspend requestAnimationFrame before the next send.
        expect(axes()).toEqual([-1, 0]);
        expect(client.sent.filter(frame => frame.action === 'input').map(frame => frame.sequence)).toEqual([1, 2]);

        window.dispatchEvent(new Event('blur'));
        view.pump(100);
        expect(axes()).toEqual([-1, 0]);
    });

    it('hides the countdown hint for a spectator', () => {
        const view = mount();
        view.publish(50_000, null);
        view.pump();
        expect(view.hint.hidden).toBe(true);
        expect(view.launch.hidden).toBe(true);
    });

    it('marks the ball for launch only when the player can serve', () => {
        const view = mount();
        view.publish(50_000);
        view.pump();
        expect(view.strokes).not.toContain('#f6e3a6');

        view.strokes.length = 0;
        view.publish(54_000);
        view.pump();
        expect(view.strokes).toContain('#f6e3a6');

        view.strokes.length = 0;
        view.publish(54_000, null);
        view.pump();
        expect(view.strokes).not.toContain('#f6e3a6');
    });

    it('tells a touch player to drag and tap instead of using arrow keys and Space', () => {
        const touch = mount({ coarse: true });
        expect(touch.help.textContent).toBe('Drag to move. Tap the stuck ball or press Launch.');
        expect(touch.help.textContent).not.toMatch(/arrow keys|Space/);
        const keys = mount({ coarse: false });
        expect(keys.help.textContent).toBe('Drag or use the arrow keys to move. Tap the stuck ball, press Launch, or press Space.');
    });
});

function mount({ coarse = true } = {}) {
    client.sent.length = 0;
    document.body.replaceChildren();
    const media = query => ({
        matches: query === '(pointer: coarse)' ? coarse : true,
        addEventListener() {},
        removeEventListener() {}
    });
    window.matchMedia = media;
    globalThis.matchMedia = media;
    const strokes = [];
    HTMLCanvasElement.prototype.getContext = () => canvasStub(strokes);
    const frames = [];
    let clock = 0;
    globalThis.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };
    globalThis.cancelAnimationFrame = () => { frames.length = 0; };
    const container = document.createElement('div');
    document.body.append(container);
    const api = mountArcadeTurdanoid(container, () => {});
    const board = container.querySelector('[data-brick-board]');
    board.getBoundingClientRect = () => ({
        x: 0, y: 0, left: 0, top: 0, right: 240, bottom: 200, width: 240, height: 200, toJSON() { return {}; }
    });
    api.setRoom({ room: '#game-2ca9e1x1be34a', ref: 'ref-1', actor: 'actor-1' });
    api.open();
    return {
        board,
        strokes,
        hint: container.querySelector('[data-brick-launch-wait]'),
        help: container.querySelector('.brick-race-help'),
        launch: container.querySelector('[data-brick-serve]'),
        table: container.querySelector('[data-brick-match]'),
        publish(now, seat = 'b') {
            client.handlers.onState({
                state: {
                    version: 1, game: 'turdanoid', id: 'race-12345', seat, waiting: false, rematch: null,
                    match: race.view(seat || 'a', now)
                },
                canOpen: false
            });
        },
        pump(ms = 100) {
            clock = (clock || performance.now()) + ms;
            for (const callback of frames.splice(0)) callback(clock);
        },
        ballPoint() {
            const ball = race.view('b', 54_000).runner.run.ball;
            return { x: ball.x / 480 * 240, y: ball.y / 400 * 200 };
        }
    };
}
