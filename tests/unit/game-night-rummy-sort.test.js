// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountArcadeTurdRummy } from '../../r/45662413410ed051/lobby/arcade-turdrummy.mjs';

const matchClient = vi.hoisted(() => ({ callbacks: null, send: vi.fn(() => true) }));
vi.mock('../../r/45662413410ed051/lobby/game-night-match-client.mjs', () => ({
    createGameNightMatchClient(callbacks) {
        matchClient.callbacks = callbacks;
        return { send: matchClient.send, sync: vi.fn(), start: vi.fn(), stop: vi.fn() };
    },
    matchConnectionErrors: {}
}));

const suits = ['C', 'D', 'H', 'S'];
const card = id => ({ id, rank: id % 13 + 1, suit: suits[Math.floor(id / 13)] });
const dealtIds = [0, 4, 9, 13, 17, 22, 25, 26, 30, 39, 48];

describe('multiplayer Rummy hand ordering', () => {
    let container, game;
    afterEach(() => {
        game?.setRoom(null);
        container?.remove();
        matchClient.send.mockClear();
    });

    it('groups matching ranks without changing selection, focus or either seat’s hand', () => {
        container = document.createElement('section');
        document.body.append(container);
        game = mountArcadeTurdRummy(container);
        game.setRoom({ room: '#game-rummy-test', ref: 'rummy-sort-room', actor: 'player-a' });
        game.open();
        const table = container.querySelector('[data-rummy-table]');
        const sort = table.querySelector('[data-rummy-sort]');
        const order = () => [...table.querySelectorAll('[data-rummy-card]')].map(button => Number(button.dataset.rummyCard));
        const match = {
            id: 'rummy-sort-match',
            revision: 1,
            turn: 'a',
            phase: 'discard',
            round: 1,
            hand: dealtIds.map(card),
            drawn: 39,
            blocked: 39,
            score: { a: 0, b: 0 },
            counts: { a: 11, b: 10 },
            top: card(50),
            stockCount: 30,
            target: 100,
            knockLimit: 10
        };
        const state = {
            id: match.id, seat: 'a', game: 'turdrummy', version: 1, occupied: ['a', 'b'], match
        };
        const show = state => matchClient.callbacks.onState({ state, canOpen: true });
        show(state);
        expect(sort.hidden).toBe(false);
        expect(sort.value).toBe('suit');
        expect(order()).toEqual(dealtIds);
        const selected = table.querySelector('[data-rummy-card="17"]');
        selected.click();
        expect(selected.getAttribute('aria-pressed')).toBe('true');
        const label = table.querySelector('[data-rummy-hand-label]');
        const preview = label.textContent;
        expect(preview).toContain('deadwood after discard');

        sort.focus();
        sort.value = 'rank';
        sort.dispatchEvent(new Event('change', { bubbles: true }));
        const rankOrder = [0, 13, 26, 39, 4, 17, 30, 9, 22, 48, 25];
        expect(order()).toEqual(rankOrder);
        expect(table.querySelector('[data-rummy-card="17"]')).toBe(selected);
        expect(selected.getAttribute('aria-pressed')).toBe('true');
        expect(document.activeElement).toBe(sort);
        expect(label.textContent).toBe(preview);
        expect(table.querySelector('[data-rummy-card="39"]').disabled).toBe(true);
        expect(match.hand.map(card => card.id)).toEqual(dealtIds);

        show({ ...state, match: { ...match, hand: match.hand.map(card => ({ ...card })) } });
        expect(order()).toEqual(rankOrder);
        expect(selected.getAttribute('aria-pressed')).toBe('true');
        table.querySelector('[data-rummy-action="discard"]').click();
        expect(matchClient.send).toHaveBeenLastCalledWith({ action: 'discard', id: match.id, revision: 1, card: 17 });

        show({ ...state, seat: null, match: { ...match, hand: [] } });
        expect(table.hidden).toBe(false);
        expect(sort.hidden).toBe(true);
        expect(order()).toEqual([]);
    });
});
