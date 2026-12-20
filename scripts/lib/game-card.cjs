'use strict';

// Static link cards for public games only. Never include player state.
const games = {
    'TurdAnoid.html': ['Turdanoid', 'Bounce the ball off your paddle, smash bricks and catch power-ups.'],
    'turdtris.html': ['Turdtris', 'Rotate falling blocks and clear lines before the stack reaches the top.'],
    'turdjack.html': ['Crapjack 21', 'Take on the dealer in blackjack with play chips. Get close to 21 without going over.'],
    'crapeights.html': ['Crappy Eights', 'Match a suit or rank, play a wild eight and be first to empty your hand.'],
    'turdrummy.html': ['TurdRummy', 'Build sets and runs in gin rummy. Decide when to knock or go for gin.'],
    'turdspades.html': ['TurdSpades', 'Bid with your partner and take tricks in a game of Spades.'],
    'turdomania.html': ['Turdomania', 'Match tiles, clear the board and chase a new high score.'],
    'chess.html': ['Royal Flush Chess', 'Play the computer or share one device for a two-player chess match.'],
    'turdrush.html': ['Turd Rush', 'Dodge obstacles, jump and slide through the sewer. How far can you run?']
};

function gameCard(html, file) {
    if (!Object.hasOwn(games, file)) return html;
    const [title, description] = games[file];
    const origin = 'https://stalemate.band';
    const bricks = file === 'TurdAnoid.html';
    const image = bricks ? '/play/stalemate/og-play.png' : '/assets/og.png';
    const alt = bricks ? 'Stalemate Turdanoid brick-breaker on a checkerboard' : 'Stalemate wordmark on a checkerboard';
    const tags = [
        '<meta property="og:type" content="website">',
        '<meta property="og:site_name" content="Stalemate Arcade">',
        '<meta property="og:title" content="' + title + ' | Stalemate Arcade">',
        '<meta property="og:description" content="' + description + '">',
        '<meta property="og:url" content="' + origin + '/play/' + file + '">',
        '<meta property="og:image" content="' + origin + image + '">',
        '<meta property="og:image:width" content="1200">',
        '<meta property="og:image:height" content="630">',
        '<meta property="og:image:alt" content="' + alt + '">',
        '<meta name="twitter:card" content="summary_large_image">'
    ].join('\n');
    // Keep charset early. Replace inherited cards without touching game scripts.
    if (!html.includes('</head>')) throw new Error(file + ': missing head end');
    return html.replace(/<head\b[^>]*>[\s\S]*?<\/head>/i, head => {
        const clean = head.replace(/<meta\b[^>]*\b(?:property|name)\s*=\s*["'](?:og:|twitter:)[^>]*>\n?/gi, '');
        const pos = clean.includes('</title>') ? clean.indexOf('</title>') + 8 : clean.indexOf('</head>');
        return clean.slice(0, pos) + '\n' + tags + '\n' + clean.slice(pos).replace(/^\n/, '');
    });
}

module.exports = { gameCard, games };
