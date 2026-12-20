// @vitest-environment node
import { readFileSync, statSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { expect, it } from 'vitest';
import { gameCard } from '../../scripts/lib/game-card.cjs';

const origin = 'https://stalemate.band';
const catalog = {
    TurdAnoid: 'Turdanoid', turdtris: 'Turdtris', turdjack: 'Crapjack 21',
    crapeights: 'Crappy Eights', turdrummy: 'TurdRummy', turdspades: 'TurdSpades',
    turdomania: 'Turdomania', chess: 'Royal Flush Chess', turdrush: 'Turd Rush'
};

it.each(Object.entries(catalog))('shares %s without JavaScript or personal data', (id, title) => {
    const file = id + '.html';
    const html = readFileSync(new URL('../../play/' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    const { document } = new JSDOM(html.split('</head>')[0] + '</head>').window;
    const field = key => {
        const tags = document.head.querySelectorAll('meta[property="og:' + key + '"]');
        expect(tags).toHaveLength(1);
        return tags[0].content;
    };
    expect(field('title')).toBe(title + ' | Stalemate Arcade');
    expect(field('description').length).toBeGreaterThan(25);
    expect(field('url')).toBe(origin + '/play/' + file);
    const image = new URL(field('image'));
    expect(image.origin).toBe(origin);
    expect(image.pathname).toBe(id === 'TurdAnoid' ? '/play/stalemate/og-play.png' : '/assets/og.png');
    expect(statSync(new URL('../..' + image.pathname, import.meta.url)).size).toBeGreaterThan(0);
    expect(field('image:alt')).toContain('Stalemate');
    expect(document.querySelector('meta[name="robots"]').content).toBe('noindex,nofollow');
    expect(document.querySelectorAll('meta[name="twitter:card"]')).toHaveLength(1);
    expect(gameCard(html, file)).toBe(html);
});

it('replaces upstream sharing fields only on public game routes', () => {
    const html = '<head><meta property="og:url" content="old"><meta name="twitter:image" content="old"></head><body>Keep</body>';
    expect(gameCard(html, 'chess.html')).not.toContain('content="old"');
    expect(gameCard(html, 'chess.html')).toContain('<body>Keep</body>');
    expect(gameCard(html, 'index.html')).toBe(html);
    expect(gameCard(html, 'hub.html')).toBe(html);
});
