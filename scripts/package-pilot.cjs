'use strict';
// Build only the protected collaboration assets. The pilot Worker authenticates every asset request.
const fs = require('node:fs');
const path = require('node:path');
const { gameFiles, assetFiles } = require('./lib/arcade-presentation-overlay.cjs');
const root = path.resolve(__dirname, '..');
const target = process.argv[2] || 'pilot';
if (!['pilot', 'beta'].includes(target)) throw new Error('Choose pilot or beta assets.');
const out = path.join(root, `.${target}-assets`);
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
for (const dir of ['r', 'assets', ...(target === 'beta' ? ['join'] : [])]) fs.cpSync(path.join(root, dir), path.join(out, dir), { recursive: true });
const rooms = path.join(out, 'r');
const roomDirectories = fs.readdirSync(rooms, { withFileTypes: true })
    .filter(room => room.isDirectory())
    .map(room => path.join(rooms, room.name));
for (const room of roomDirectories) {
    const index = path.join(room, 'index.html');
    if (!fs.existsSync(index)) continue;
    const html = fs.readFileSync(index, 'utf8');
    // Protected rooms return to their own authenticated lobby.
    const privateLobby = html.replace(/(<a class="show-link lobby-link" href=")https:[^"]+"/, '$1lobby/"');
    if (privateLobby !== html) fs.writeFileSync(index, privateLobby);
}
if (target === 'beta') {
    const gameNightModules = roomDirectories
        .map(room => path.join(room, 'lobby', 'game-night.mjs'))
        .filter(module => fs.existsSync(module));
    if (gameNightModules.length !== 1) throw new Error('Expected one packaged Game Night lobby module.');
    const { GAME_NIGHT_LOBBY_ORDER } = require(gameNightModules[0]);
    // Reuse the solo Arcade artwork in the lobby without copying the public Arcade pages.
    const solo = fs.readFileSync(path.join(root, 'play', 'index.html'), 'utf8');
    const coverCards = solo.matchAll(
        /<a href="([a-z0-9]+)\.html" class="game-card"[^>]*>\s*<div class="cover"[^>]*>\s*(<svg\b[\s\S]*?<\/svg>|<img\b[^>]*>)\s*<\/div>/gi
    );
    const covers = new Map(Array.from(coverCards, ([, game, markup]) => [game.toLowerCase(), markup]));
    const art = path.join(out, 'multiplayer', 'art');
    fs.mkdirSync(art, { recursive: true });
    for (const game of GAME_NIGHT_LOBBY_ORDER) {
        const cover = covers.get(game);
        const destination = path.join(art, game + '.svg');
        if (cover?.startsWith('<svg ')) {
            const svg = cover.replace(/^<svg\b[^>]*>/, tag => /\sxmlns=/.test(tag)
                ? tag : tag.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '));
            fs.writeFileSync(destination, svg + '\n');
        } else {
            const filename = cover?.match(/^<img src="assets\/([a-z0-9-]+\.svg)(?:\?[^"]*)?"/)?.[1];
            if (!filename) throw new Error(`Missing solo Arcade cover for ${game}.`);
            fs.copyFileSync(path.join(root, 'play', 'assets', filename), destination);
        }
    }

    const chessJoin = path.join(root, 'hangout-worker', 'web-join-chess');
    for (const file of ['index.html', 'session.js', 'game-offer.js']) {
        fs.copyFileSync(path.join(chessJoin, file), path.join(out, 'join', file));
    }
    const browser = path.join(root, 'hangout-worker', 'arcade-browser');
    const serverReceipt = path.join(root, 'hangout-worker', 'arcade', 'VENDORED.txt');
    if (fs.existsSync(serverReceipt)) {
        const source = fs.readFileSync(serverReceipt, 'utf8').trim();
        const browserReceipt = fs.readFileSync(path.join(browser, 'VENDORED.txt'), 'utf8').split('\n')[0];
        if (!/^Turdanoid@[a-f0-9]{40}$/.test(source) || browserReceipt !== `Vendored from github.com/rupret007/${source}.`) {
            throw Error('The protected match and arcade imports must use the same revision.');
        }
        // Match clients stay pinned to the Worker, independently of the public solo Arcade.
        const output = path.join(out, 'play');
        fs.cpSync(browser, output, { recursive: true });
        // Apply the site's reviewed presentation over the pinned engine and game rules.
        for (const file of gameFiles) {
            fs.copyFileSync(path.join(root, 'play', 'games', file), path.join(output, 'games', file));
        }
        for (const file of assetFiles) {
            const destination = path.join(output, 'assets', file);
            fs.mkdirSync(path.dirname(destination), { recursive: true });
            fs.copyFileSync(path.join(root, 'play', 'assets', file), destination);
        }
        fs.unlinkSync(path.join(output, 'VENDORED.txt'));
    } else {
        const output = path.join(out, 'play', 'assets');
        fs.mkdirSync(output, { recursive: true });
        fs.copyFileSync(path.join(root, 'play', 'assets', 'suite-sound.js'), path.join(output, 'suite-sound.js'));
    }
}
console.log(`Built private ${target} assets. Deploy with wrangler.${target}.toml only.`);
