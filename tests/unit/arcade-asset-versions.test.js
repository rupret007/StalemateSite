// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import versions from '../../scripts/lib/arcade-asset-versions.cjs';
const { versionArcadeAssets } = versions;
it('keeps versioned lobby styles and scripts aligned with the shipped bytes', () => {
    const root = new URL('../../r/45662413410ed051/lobby/', import.meta.url);
    const html = readFileSync(new URL('index.html', root), 'utf8');
    const files = new Set();
    for (const [, file, version] of html.matchAll(/(?:href|src)="([\w.-]+\.(?:css|m?js))\?v=([^"]*)"/g)) {
        const bytes = readFileSync(new URL(file, root));
        expect(version, file).toBe(createHash('sha256').update(bytes).digest('hex').slice(0, 16));
        files.add(file);
    }
    for (const file of ['lobby.css', 'arcade-cards.css', 'arcade-realtime-art.css', 'lobby.js']) {
        expect(files.has(file), file).toBe(true);
    }
});
it('publishes the arcade hub stylesheet under the hash of its current bytes', () => {
    const css = readFileSync(new URL('../../play/assets/arcade-hub.css', import.meta.url));
    expect(css).toEqual(readFileSync(new URL('../../scripts/arcade-hub.css', import.meta.url)));
    const html = readFileSync(new URL('../../play/index.html', import.meta.url), 'utf8');
    const stamp = createHash('sha256').update(css).digest('hex').slice(0, 16);
    expect(html).toContain(`href="assets/arcade-hub.css?v=${stamp}"`);
});

it('pins the shipped Stalemate music scripts to their current bytes', () => {
    const root = new URL('../../', import.meta.url);
    const read = file => readFileSync(new URL(file, root));
    const stamp = file => createHash('sha256').update(read(file)).digest('hex').slice(0, 16);
    const arcadePages = readdirSync(new URL('play/', root)).filter(file => file.endsWith('.html')).map(file => 'play/' + file);
    const musicPreference = stamp('js/music-preference.js');
    for (const file of ['index.html', '404.html', 'qr/index.html', ...arcadePages]) {
        const html = read(file).toString('utf8');
        for (const [, query] of html.matchAll(/<script\b[^>]*\bsrc=["'](?:\.\.\/)?js\/music-preference\.js([?#][^"']*)?["']/gi)) {
            const reference = new URL('js/music-preference.js' + (query || ''), root);
            expect(reference.searchParams.get('v'), file + ': music-preference.js').toBe(musicPreference);
        }
    }
    expect(read('play/index.html').toString('utf8'), 'play/index.html: site-player.js')
        .toContain('src="../js/site-player.js?v=' + stamp('js/site-player.js') + '"');
});

it('uses the current Turdanoid sprites in the brick sprite module', () => {
    const sprites = readFileSync(new URL('../../play/games/turdanoid-sprites.js', import.meta.url));
    const module = readFileSync(new URL('../../play/games/turdanoid-brick-sprite.js', import.meta.url), 'utf8');
    const stamp = createHash('sha256').update(sprites).digest('hex').slice(0, 16);
    expect(module).toContain(`import './turdanoid-sprites.js?v=${stamp}';`);
});

const roots = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
function fixture() {
    const root = mkdtempSync(join(tmpdir(), 'arcade-cache-'));
    roots.push(root);
    const write = (file, text) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text); };
    const read = file => readFileSync(join(root, file), 'utf8');
    const hash = file => createHash('sha256').update(readFileSync(join(root, file))).digest('hex').slice(0, 16);
    write('games/chess-core.js', 'export const revision = 1;');
    write('games/chess-engine.js', "import { revision } from './chess-core.js';");
    write('games/chess-ui.js', "import { revision } from './chess-core.js';\nimport './unchanged-vendor.js';\nimport { engine } from './chess-engine.js';");
    write('assets/suite-share.js', '/* branded share */');
    write('assets/suite-progress.css', '/* progress styles */');
    write('stalemate/stalemate-overlay.js', '/* band links */');
    write('chess.html', '<script type="module" src="games/chess-ui.js"></script><script src="assets/suite-share.js"></script><link rel="stylesheet" href="assets/suite-progress.css"><a href="games/chess-core.js">Source</a><a href="chess.html?mode=local">Play</a><script src="https://cdn.example.test/assets/suite-share.js"></script><script src="assets/chess/chessground.js"></script>');
    return { root, write, read, hash };
}
describe('content-versioned arcade delivery', () => {
    it('versions Turdomania\'s tile sprite without losing its dynamically chosen fragment', () => {
        const f = fixture();
        const sprite = 'assets/turdomania-tiles.svg';
        f.write(sprite, '<svg><symbol id="swirl"/></svg>');
        f.write('turdomania.html', "<script>icon.setAttribute('href', './assets/turdomania-tiles.svg?theme=default&v=old#' + tile);</script>");
        versionArcadeAssets(f.root);
        const original = f.read('turdomania.html');
        expect(original).toContain("'" + './' + sprite + '?theme=default&v=' + f.hash(sprite) + "#' + tile");
        f.write(sprite, '<svg><symbol id="swirl"><path d="M0 0"/></symbol></svg>');
        versionArcadeAssets(f.root);
        const updated = f.read('turdomania.html');
        expect(updated).not.toBe(original);
        expect(updated).toContain("'" + './' + sprite + '?theme=default&v=' + f.hash(sprite) + "#' + tile");
        versionArcadeAssets(f.root);
        expect(f.read('turdomania.html')).toBe(updated);
    });
    it('versions the expanded hub styling and record catalog for returning players', () => {
        const f = fixture();
        f.write('assets/arcade-hub.css', '.game-card:last-child { grid-column: 1 / -1; }');
        f.write('assets/suite-hub-stats.js', 'export const pages = 9;');
        f.write('index.html', '<link rel="stylesheet" href="assets/arcade-hub.css"><script type="module">import { pages } from "./assets/suite-hub-stats.js";</script>');
        versionArcadeAssets(f.root);
        expect(f.read('index.html')).toContain('assets/arcade-hub.css?v=' + f.hash('assets/arcade-hub.css'));
        expect(f.read('index.html')).toContain('./assets/suite-hub-stats.js?v=' + f.hash('assets/suite-hub-stats.js'));
        const before = f.read('index.html');
        f.write('assets/arcade-hub.css', '.game-card { min-height: 44px; }');
        f.write('assets/suite-hub-stats.js', 'export const pages = 10;');
        versionArcadeAssets(f.root);
        expect(f.read('index.html')).not.toBe(before);
        expect(f.read('index.html')).toContain('assets/arcade-hub.css?v=' + f.hash('assets/arcade-hub.css'));
        expect(f.read('index.html')).toContain('./assets/suite-hub-stats.js?v=' + f.hash('assets/suite-hub-stats.js'));
    });
    it('invalidates the runner renderer and entry when the self-hosted3D core changes', () => {
        const f = fixture();
        f.write('assets/vendor/three/three.core.js', 'export const revision = 1;');
        f.write('assets/vendor/three/three.module.js', "export { revision } from './three.core.js';");
        f.write('games/turdrush-core.js', 'export const physics = 1;');
        f.write('games/turdrush-renderer.js', "import { revision } from '../assets/vendor/three/three.module.js';");
        f.write('games/turdrush.js', "import './turdrush-renderer.js'; import './turdrush-core.js';");
        f.write('assets/turdrush.css', '.runner { touch-action: none; }');
        f.write('assets/turdrush-cover.svg', '<svg/>');
        f.write('turdrush.html', '<script type="module" src="games/turdrush.js"></script><link rel="stylesheet" href="assets/turdrush.css"><img src="assets/turdrush-cover.svg">');
        versionArcadeAssets(f.root);
        expect(f.read('assets/vendor/three/three.module.js')).toContain('./three.core.js?v=' + f.hash('assets/vendor/three/three.core.js'));
        expect(f.read('games/turdrush-renderer.js')).toContain('../assets/vendor/three/three.module.js?v=' + f.hash('assets/vendor/three/three.module.js'));
        expect(f.read('turdrush.html')).toContain('assets/turdrush.css?v=' + f.hash('assets/turdrush.css'));
        expect(f.read('turdrush.html')).toContain('assets/turdrush-cover.svg?v=' + f.hash('assets/turdrush-cover.svg'));
        const files = ['assets/vendor/three/three.module.js', 'games/turdrush-renderer.js', 'games/turdrush.js', 'turdrush.html'];
        const before = files.map(f.read);
        f.write('assets/vendor/three/three.core.js', 'export const revision = 2;');
        versionArcadeAssets(f.root);
        const after = files.map(f.read);
        after.forEach((text, index) => expect(text).not.toBe(before[index]));
        versionArcadeAssets(f.root);
        expect(files.map(f.read)).toEqual(after);
    });
    it('versions the changed board styling, board module and classic sprite script', () => {
        const f = fixture();
        f.write('games/chess-board.js', 'export const animationMs = 160;');
        f.write('games/chess-ui.js', "import { animationMs } from './chess-board.js';");
        f.write('assets/chess/chess-board.css', 'piece.black { filter: drop-shadow(0 0 1px white) }');
        f.write('games/turdanoid-sprites-core.js', 'globalThis.spriteRevision = 2;');
        f.write('chess.html', '<script type="module" src="games/chess-ui.js"></script><link rel="stylesheet" href="assets/chess/chess-board.css">');
        f.write('TurdAnoid.html', '<script src="games/turdanoid-sprites-core.js"></script>');
        versionArcadeAssets(f.root);
        expect(f.read('games/chess-ui.js')).toContain('./chess-board.js?v=' + f.hash('games/chess-board.js'));
        expect(f.read('chess.html')).toContain('games/chess-ui.js?v=' + f.hash('games/chess-ui.js'));
        expect(f.read('chess.html')).toContain('assets/chess/chess-board.css?v=' + f.hash('assets/chess/chess-board.css'));
        expect(f.read('TurdAnoid.html')).toContain('games/turdanoid-sprites-core.js?v=' + f.hash('games/turdanoid-sprites-core.js'));
    });
    it.each([
        ['turdtris.html', 'games/turdtris-layout.js'],
        ['turdspades.html', 'games/turdspades-phone-hand.js']
    ])('busts the cached phone layout when %s changes', (entry, module) => {
        const f = fixture();
        f.write(module, 'export const layout = 1;');
        f.write(entry, `<script type="module">import "./${module}";</script>`);
        versionArcadeAssets(f.root);
        expect(f.read(entry)).toContain('./' + module + '?v=' + f.hash(module));
        const original = f.read(entry);
        f.write(module, 'export const layout = 2;');
        versionArcadeAssets(f.root);
        expect(f.read(entry)).toContain('./' + module + '?v=' + f.hash(module));
        expect(f.read(entry)).not.toBe(original);
    });
    it('keeps one current Core URL through Engine, UI and the HTML entry point without changing unrelated destinations', () => {
        const f = fixture(); versionArcadeAssets(f.root);
        const core = './chess-core.js?v=' + f.hash('games/chess-core.js');
        expect(f.read('games/chess-engine.js')).toContain(core);
        expect(f.read('games/chess-ui.js')).toContain(core);
        expect(f.read('games/chess-ui.js')).toContain('./chess-engine.js?v=' + f.hash('games/chess-engine.js'));
        expect(f.read('chess.html')).toContain('games/chess-ui.js?v=' + f.hash('games/chess-ui.js'));
        expect(f.read('chess.html')).toContain('assets/suite-share.js?v=' + f.hash('assets/suite-share.js'));
        expect(f.read('chess.html')).toContain('assets/suite-progress.css?v=' + f.hash('assets/suite-progress.css'));
        for (const unchanged of ['href="games/chess-core.js"', 'href="chess.html?mode=local"', 'src="https://cdn.example.test/assets/suite-share.js"', 'src="assets/chess/chessground.js"']) expect(f.read('chess.html')).toContain(unchanged);
        expect(f.read('games/chess-ui.js')).toContain("import './unchanged-vendor.js'");
    });
    it('propagates a changed dependency to its parents and regenerates idempotently', () => {
        const f = fixture(); versionArcadeAssets(f.root);
        const before = ['games/chess-engine.js', 'games/chess-ui.js', 'chess.html'].map(f.read);
        f.write('games/chess-core.js', 'export const revision = 2;'); versionArcadeAssets(f.root);
        const after = ['games/chess-engine.js', 'games/chess-ui.js', 'chess.html'].map(f.read);
        after.forEach((text, index) => expect(text).not.toBe(before[index]));
        expect(f.read('games/chess-engine.js')).toContain('./chess-core.js?v=' + f.hash('games/chess-core.js'));
        expect(f.read('games/chess-ui.js')).toContain('./chess-engine.js?v=' + f.hash('games/chess-engine.js'));
        versionArcadeAssets(f.root);
        expect(['games/chess-engine.js', 'games/chess-ui.js', 'chess.html'].map(f.read)).toEqual(after);
    });
    it('versions final branded and site-only bytes while preserving other query values and fragments', () => {
        const f = fixture();
        f.write('index.html', '<script src="stalemate/stalemate-overlay.js?keep=one&amp;v=old#anchor"></script><script src="assets/suite-share.js?keep=two#result"></script>');
        versionArcadeAssets(f.root); const before = f.read('index.html');
        expect(before).toContain('keep=one&amp;v=' + f.hash('stalemate/stalemate-overlay.js') + '#anchor');
        expect(before).toContain('keep=two&amp;v=' + f.hash('assets/suite-share.js') + '#result');
        f.write('stalemate/stalemate-overlay.js', '/* updated links */'); f.write('assets/suite-share.js', '/* Rad Dad blue */'); versionArcadeAssets(f.root);
        expect(f.read('index.html')).not.toBe(before);
        expect(f.read('index.html')).toContain('v=' + f.hash('assets/suite-share.js') + '#result');
    });
    it('allows partial import fixtures without changing or inventing missing resources', () => {
        const f = fixture();
        rmSync(join(f.root, 'games'), { recursive: true });
        f.write('partial.html', '<script src="games/chess-ui.js"></script><script src="unrelated.js"></script>');
        versionArcadeAssets(f.root);
        expect(f.read('partial.html')).toBe('<script src="games/chess-ui.js"></script><script src="unrelated.js"></script>');
    });
    it('invalidates audio leaves through SDK and game parents, including inline imports', () => {
        const f = fixture();
        f.write('assets/suite-sound.js', 'export const sound = 1;');
        f.write('assets/suite-audio.js', "import { sound } from './suite-sound.js';");
        f.write('assets/turdsuite.js', "suiteImport('./suite-audio.js?keep=yes#bank');");
        f.write('games/turdspades-audio.js', 'export const play = 1;');
        f.write('games/turdspades-client.js', "import './turdspades-audio.js';");
        f.write('games/turdrummy-audio-core.js', 'export const player = 1;');
        f.write('games/turdrummy-audio.js', "export { player } from './turdrummy-audio-core.js';");
        f.write('audio.html', '<script src="./assets/turdsuite.js?lang=en&amp;v=old"></script><script type="module">import "./games/turdspades-client.js?keep=one#go"; import("./games/turdrummy-audio.js");</script>');
        versionArcadeAssets(f.root);
        expect(f.read('assets/suite-audio.js')).toContain('./suite-sound.js?v=' + f.hash('assets/suite-sound.js'));
        expect(f.read('assets/turdsuite.js')).toContain('./suite-audio.js?keep=yes&v=' + f.hash('assets/suite-audio.js') + '#bank');
        expect(f.read('audio.html')).toContain('./assets/turdsuite.js?lang=en&amp;v=' + f.hash('assets/turdsuite.js'));
        expect(f.read('audio.html')).toContain('./games/turdspades-client.js?keep=one&v=' + f.hash('games/turdspades-client.js') + '#go');
        expect(f.read('games/turdrummy-audio.js')).toContain('./turdrummy-audio-core.js?v=' + f.hash('games/turdrummy-audio-core.js'));
        const files = ['assets/suite-audio.js', 'assets/turdsuite.js', 'audio.html'];
        const before = files.map(f.read);
        f.write('assets/suite-sound.js', 'export const sound = 2;');
        versionArcadeAssets(f.root);
        const after = files.map(f.read);
        after.forEach((text, index) => expect(text).not.toBe(before[index]));
        versionArcadeAssets(f.root);
        expect(files.map(f.read)).toEqual(after);
    });
    it('rejects versioned import cycles instead of publishing inconsistent hashes', () => {
        const f = fixture();
        f.write('assets/suite-audio.js', "import './suite-sound.js';");
        f.write('assets/suite-sound.js', "import './suite-audio.js';");
        expect(() => versionArcadeAssets(f.root)).toThrow('Cyclic versioned arcade import');
    });
    it('discovers every previously unlisted parent of a changed audio bank', () => {
        const f = fixture();
        f.write('games/turdjack-audio.js', 'export const sound = 1;');
        f.write('games/turdjack-page-kit.js', "import { sound } from './turdjack-audio.js';");
        f.write('games/table-entry.js', "import './turdjack-page-kit.js';");
        f.write('table.html', '<script type="module">import("games/table-entry.js");</script>');
        versionArcadeAssets(f.root);
        expect(f.read('games/turdjack-page-kit.js')).toContain('./turdjack-audio.js?v=' + f.hash('games/turdjack-audio.js'));
        expect(f.read('games/table-entry.js')).toContain('./turdjack-page-kit.js?v=' + f.hash('games/turdjack-page-kit.js'));
        expect(f.read('table.html')).toContain('games/table-entry.js?v=' + f.hash('games/table-entry.js'));
        const files = ['games/turdjack-page-kit.js', 'games/table-entry.js', 'table.html'];
        const before = files.map(f.read);
        f.write('games/turdjack-audio.js', 'export const sound = 2;');
        versionArcadeAssets(f.root);
        const after = files.map(f.read);
        after.forEach((text, index) => expect(text).not.toBe(before[index]));
        versionArcadeAssets(f.root);
        expect(files.map(f.read)).toEqual(after);
    });
});

it('keeps the shared room Chess and Turdtris imports pinned to the shipped artwork code', () => {
    const root = new URL('../../r/45662413410ed051/lobby/', import.meta.url);
    for (const [parent, file] of [
        ['lobby.js', 'arcade-turdtris.mjs'],
        ['arcade-turdtris.mjs', '../../../play/games/turdtris-art.js'],
        ['lobby.js', 'arcade-chess.mjs'],
        ['arcade-chess.mjs', '../../../play/games/chess-pieces.js']
    ]) {
        const bytes = readFileSync(new URL(file, root));
        const version = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
        const source = readFileSync(new URL(parent, root), 'utf8');
        expect(source, parent).toContain(file.split('/').pop() + '?v=' + version);
    }
});
