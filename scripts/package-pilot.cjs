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
fs.copyFileSync(path.join(root, 'countdown.js'), path.join(out, 'countdown.js'));
// The room styles reuse the solo Arcade artwork at the Worker’s static assets path.
const roomTableArt = ['turdsuite-table-art.css', 'table-art/card-back-weave.svg', 'table-art/paper-texture.svg'];
fs.mkdirSync(path.join(out, 'assets', 'table-art'), { recursive: true });
for (const file of roomTableArt) {
    fs.copyFileSync(path.join(root, 'play', 'assets', file), path.join(out, 'assets', file));
}
const rooms = path.join(out, 'r');
const roomDirectories = fs.readdirSync(rooms, { withFileTypes: true })
    .filter(room => room.isDirectory())
    .map(room => path.join(rooms, room.name));
for (const room of roomDirectories) {
    const index = path.join(room, 'index.html');
    if (!fs.existsSync(index)) continue;
    // Apache serves the repository as-is, so the checked-in bookmark must
    // remain public-safe. Only Worker packages get the renderable template.
    const terms = path.join(room, 'terms', 'index.html');
    if (fs.existsSync(terms)) {
        fs.copyFileSync(path.join(root, 'hangout-worker', 'templates', 'terms.html'), terms);
    }
    const html = fs.readFileSync(index, 'utf8');
    // Protected rooms return to their own authenticated lobby, but show information is on the band site.
    const privateRoom = html.replace(/(<a class="show-link lobby-link" href=")https:[^"]+"/, '$1lobby/"')
        .replace(/(<a class="show-link" data-next-show\b[^>]* href=")\.\.\/\.\.\/#home"/, '$1https://stalemate.band/#home"');
    if (privateRoom !== html) fs.writeFileSync(index, privateRoom);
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
    const joinOutput = path.join(out, 'join');
    const provenanceFile = path.join(joinOutput, 'PROVENANCE.json');
    const joinProvenance = JSON.parse(fs.readFileSync(provenanceFile, 'utf8'));
    const chessProvenance = JSON.parse(fs.readFileSync(path.join(chessJoin, 'PROVENANCE.json'), 'utf8'));
    joinProvenance.chessOverlay = { commit: chessProvenance.commit, sourcePR: chessProvenance.sourcePR };
    for (const file of ['index.html', 'session.js', 'game-offer.js']) {
        fs.copyFileSync(path.join(chessJoin, file), path.join(joinOutput, file));
        const overlay = chessProvenance.files[file];
        const previous = joinProvenance.files[file];
        joinProvenance.files[file] = {
            source: overlay.source, sourceCommit: overlay.sourceCommit || chessProvenance.commit,
            upstreamSha256: previous?.upstreamSha256 || overlay.sha256, shippedSha256: overlay.sha256
        };
        if (overlay.adaptation) joinProvenance.modifications[file] = overlay.adaptation;
    }
    fs.writeFileSync(provenanceFile, JSON.stringify(joinProvenance, null, 2) + '\n');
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
