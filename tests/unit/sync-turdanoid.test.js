// @vitest-environment node
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const sourceRoot = fileURLToPath(new URL('../..', import.meta.url));
const fixtures = [];
afterEach(() => { for (const dir of fixtures.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const songs = ['manic.m4a', 'andrea.m4a', 'only-been-18.m4a', 'wham-bam.m4a', 'planet-of-the-flakes.m4a'];

function fixture() {
    const base = mkdtempSync(join(tmpdir(), 'stalemate-sync-test-'));
    fixtures.push(base);
    const root = join(base, 'site');
    const upstream = join(base, 'upstream');
    mkdirSync(join(root, 'scripts/lib'), { recursive: true });
    mkdirSync(join(root, 'scripts/stalemate-overlay'), { recursive: true });
    mkdirSync(join(root, 'assets/table-art'), { recursive: true });
    cpSync(join(sourceRoot, 'assets/table-art/felt-weave.webp'), join(root, 'assets/table-art/felt-weave.webp'));
    for (const file of ['scripts/sync-turdanoid.sh', 'scripts/lib/sync-turdanoid.cjs', 'scripts/lib/game-card.cjs', 'scripts/lib/arcade-asset-versions.cjs', 'scripts/play-track.js', 'scripts/play-music-pref.js', 'scripts/play-music-pref.css', 'scripts/stalemate-strip.css', 'scripts/arcade-hub.css', 'scripts/arcade-previews.webp', 'scripts/chess-compact.css', 'scripts/chess-stockfish-loader.js']) {
        cpSync(join(sourceRoot, file), join(root, file));
    }
    for (const song of songs) writeFileSync(join(root, 'scripts/stalemate-overlay', song), song);
    for (const file of ['stalemate-overlay.js', 'stalemate-overlay.css', 'solo-play-finish.css']) cpSync(join(sourceRoot, 'scripts/stalemate-overlay', file), join(root, 'scripts/stalemate-overlay', file));
    mkdirSync(join(upstream, 'assets'), { recursive: true });
    mkdirSync(join(upstream, 'games'), { recursive: true });
    const html = '<!doctype html><html><head><meta name="robots" content="index"><meta http-equiv="Content-Security-Policy" content="default-src *"></head><body><h1>First revision</h1></body></html>';
    for (const page of ['index', 'TurdAnoid', 'turdtris', 'turdjack', 'crapeights', 'turdrummy', 'turdspades', 'turdomania', 'chess', 'turdrush', 'neon-arkanoid', 'hub']) writeFileSync(join(upstream, `${page}.html`), html);
    writeFileSync(join(upstream, 'index.html'), html.replace('</body>', '<details class="changelog"><summary>Latest Changelog</summary>Private dev notes</details></body>'));
    writeFileSync(join(upstream, 'game.js'), '/* upstream game */');
    writeFileSync(join(upstream, 'favicon.svg'), '<svg/>');
    writeFileSync(join(upstream, 'assets/suite-music.js'), 'export const music = true;');
    writeFileSync(join(upstream, 'assets/turdsuite.js'), [
        'function injectBackLink() {',
        "      const a = document.createElement('a');",
        "      a.className = 'suite-back-pill';",
        "      a.href = './';",
        '      document.body.appendChild(a);',
        '}'
    ].join('\n'));
    writeFileSync(join(upstream, 'games/core.js'), 'export const core = true;');
    writeFileSync(join(upstream, 'games/core.test.js'), 'do not ship');
    mkdirSync(join(upstream, 'assets/chess'), { recursive: true });
    writeFileSync(join(upstream, 'assets/chess/credits.html'), '<a href="../../games/chess-engine.js">UCI client</a>');
    writeFileSync(join(upstream, 'games/chess-engine.js'), "new globalThis.URL('../assets/chess/stockfish-19-lite-single.js', import.meta.url)");
    const git = (...args) => execFileSync('git', args, { cwd: upstream, encoding: 'utf8' }).trim();
    git('init', '--quiet', '-b', 'main');
    git('add', '.');
    git('-c', 'user.name=Arcade test', '-c', 'user.email=arcade-test@example.invalid', 'commit', '--quiet', '-m', 'Fixture');
    const first = git('rev-parse', 'HEAD');
    git('tag', 'release-test');
    return { root, upstream, first, git };
}

function sync(f, ref) {
    return spawnSync('bash', [join(f.root, 'scripts/sync-turdanoid.sh'), '--source', f.upstream, ref], { cwd: f.root, encoding: 'utf8' });
}

function snapshot(root) {
    const files = {};
    function walk(dir, relative = '') {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const name = join(relative, entry.name);
            if (entry.isDirectory()) walk(join(dir, entry.name), name);
            else files[name] = readFileSync(join(dir, entry.name)).toString('base64');
        }
    }
    walk(root);
    return files;
}

describe('committed Turdanoid synchronization', () => {
    it('imports exact SHA, tag and branch reproducibly, discarding uncommitted source edits', () => {
        const f = fixture();
        writeFileSync(join(f.upstream, 'game.js'), '/* second committed revision */');
        f.git('add', '.');
        f.git('-c', 'user.name=Arcade test', '-c', 'user.email=arcade-test@example.invalid', 'commit', '--quiet', '-m', 'Second revision');
        writeFileSync(join(f.upstream, 'game.js'), '/* uncommitted source edit */');
        const result = sync(f, f.first);
        expect(result.status, result.stderr).toBe(0);
        const play = join(f.root, 'play');
        const firstSnapshot = snapshot(play);
        expect(readFileSync(join(play, 'VENDORED.txt'), 'utf8')).toContain(`Turdanoid@${f.first}`);
        expect(readFileSync(join(play, 'game.js'), 'utf8')).toBe('/* upstream game */');
        expect(existsSync(join(play, 'games/core.test.js'))).toBe(false);
        expect(readFileSync(join(play, 'assets/turdsuite.js'), 'utf8'))
            .toContain("a.href = document.body?.dataset.arcadeGame ? './#hub-games' : './';");
        for (const song of songs) expect(readFileSync(join(play, 'assets/stalemate', song), 'utf8')).toBe(song);
        const hub = readFileSync(join(play, 'index.html'), 'utf8');
        expect(hub).not.toMatch(/changelog/i);
        expect(hub.match(/name="robots"/g)).toHaveLength(1);
        expect(hub).toContain('content="index,follow"');
        expect(hub).toContain('<link rel="canonical" href="https://stalemate.band/play/">');
        expect(readFileSync(join(play, 'turdtris.html'), 'utf8')).toContain('content="noindex,nofollow"');
        const chess = readFileSync(join(play, 'chess.html'), 'utf8');
        expect(chess).toContain("worker-src 'self'");
        expect(chess).toContain('stalemate/play-track.js');
        expect(readFileSync(join(play, 'games/chess-engine.js'), 'utf8')).toContain('stockfish-loader.js#stockfish-19-lite-single.wasm');
        expect(readFileSync(join(play, 'assets/chess/stockfish-loader.js'), 'utf8')).toBe(readFileSync(join(sourceRoot, 'scripts/chess-stockfish-loader.js'), 'utf8'));
        expect(readFileSync(join(play, 'assets/chess/credits.html'), 'utf8')).toContain('<a href="stockfish-loader.js">worker delivery loader</a>');
        expect(readFileSync(join(play, 'VENDORED.txt'), 'utf8')).toContain('GPL-3.0-or-later');
        expect(hub.match(/http-equiv="Content-Security-Policy"/g)).toHaveLength(1);
        expect(hub).toContain("default-src 'self'");
        expect(hub).toContain('Stalemate Arcade');
        expect(hub).toContain('data-site-play-command data-site-play-label="Listen to Manic" data-site-pause-label="Pause Manic"');
        expect(hub).not.toContain('aria-label="Play Manic here"');
        expect(hub).toContain('https://stalemate.band/play/stalemate/og-play.png');
        expect(readFileSync(join(play, 'chess.html'), 'utf8')).toContain('Royal Flush Chess | Stalemate Arcade');
        const overlayVersion = createHash('sha256').update(readFileSync(join(play, 'stalemate/stalemate-overlay.js'))).digest('hex').slice(0, 16);
        expect(readFileSync(join(play, 'TurdAnoid.html'), 'utf8').match(/src="stalemate\/stalemate-overlay\.js(?:\?[^"]*)?"/g)).toEqual([`src="stalemate/stalemate-overlay.js?v=${overlayVersion}"`]);
        for (const ref of [f.first, 'release-test']) {
            const repeated = sync(f, ref);
            expect(repeated.status, repeated.stderr).toBe(0);
            expect(snapshot(play)).toEqual(firstSnapshot);
        }
        const latest = sync(f, 'main');
        expect(latest.status, latest.stderr).toBe(0);
        expect(readFileSync(join(play, 'game.js'), 'utf8')).toBe('/* second committed revision */');
    });

    it('keeps the branded multiplayer entry and solo utilities on a new Arcade import', () => {
        const f = fixture();
        const page = join(f.upstream, 'index.html');
        const hub = [
            '    <div class="arcade-grid-heading"></div>',
            '    <div class="arcade-hub-actions">',
            '      <a href="turdtris.html?mode=ultra">Ultra</a>',
            '      <div id="suite-progress-hub"></div>',
            '    </div>',
            '    <section id="hub-games"></section>',
            '    <p class="footer-note"><a href="#hub-games">Back to games</a></p>'
        ].join('\n');
        writeFileSync(page, readFileSync(page, 'utf8').replace('</body>', '\n' + hub + '\n</body>'));
        f.git('add', '.');
        f.git('-c', 'user.name=Arcade test', '-c', 'user.email=arcade-test@example.invalid', 'commit', '--quiet', '-m', 'Modern Arcade');
        const result = sync(f, 'main');
        expect(result.status, result.stderr).toBe(0);
        const output = readFileSync(join(f.root, 'play', 'index.html'), 'utf8');
        const gamesStart = output.indexOf('<section id="hub-games" tabindex="-1">');
        expect(gamesStart).toBeGreaterThanOrEqual(0);
        const gamesEnd = output.indexOf('</section>', gamesStart);
        expect(gamesEnd).toBeGreaterThan(gamesStart);
        const games = output.slice(gamesStart, gamesEnd);
        expect(games).toContain('<div class="arcade-grid-heading" id="hub-multiplayer" tabindex="-1" role="group" aria-label="Game modes">');
        expect(games.match(/href="[^"]*\/multiplayer\/\?via=stalemate" aria-describedby="arcade-multiplayer-route">Multiplayer online<\/a>/g)).toHaveLength(1);
        expect(games).toContain('id="arcade-multiplayer-route"');
        expect(output.indexOf('aria-label="Progress and shortcuts"')).toBeGreaterThan(gamesEnd);
        expect(output).toContain('turdtris.html?mode=ultra');
        expect(output).toContain('id="suite-progress-hub"');
        expect(readFileSync(join(f.root, 'play', 'assets', 'arcade-previews.webp')))
            .toEqual(readFileSync(join(sourceRoot, 'scripts/arcade-previews.webp')));
        expect(readFileSync(join(f.root, 'play', 'assets', 'arcade-hub.css'), 'utf8'))
            .toBe(readFileSync(join(sourceRoot, 'scripts/arcade-hub.css'), 'utf8').replace(/\r\n/g, '\n'));
    });

    it('preserves the previous import when ref resolution or transformation fails', () => {
        const f = fixture();
        mkdirSync(join(f.root, 'play'));
        writeFileSync(join(f.root, 'play/keep.txt'), 'existing candidate');
        const before = snapshot(join(f.root, 'play'));
        expect(sync(f, 'missing-ref').status).not.toBe(0);
        expect(snapshot(join(f.root, 'play'))).toEqual(before);
        writeFileSync(join(f.upstream, 'TurdAnoid.html'), '<html>missing head and body</html>');
        f.git('add', '.');
        f.git('-c', 'user.name=Arcade test', '-c', 'user.email=arcade-test@example.invalid', 'commit', '--quiet', '-m', 'Broken upstream');
        expect(sync(f, 'main').status).not.toBe(0);
        expect(snapshot(join(f.root, 'play'))).toEqual(before);
        expect(readdirSync(f.root).some((name) => name.startsWith('.play-sync-'))).toBe(false);
    });

    it('retains a shared upstream worker loader and its single source credit', () => {
        const f = fixture();
        const loader = '/* Committed upstream loader, not the older site fallback. */';
        writeFileSync(join(f.upstream, 'games/chess-engine.js'), "new globalThis.URL('../assets/chess/stockfish-loader.js#stockfish-19-lite-single.wasm', import.meta.url)");
        writeFileSync(join(f.upstream, 'assets/chess/stockfish-loader.js'), loader);
        writeFileSync(join(f.upstream, 'assets/chess/credits.html'), '<a href="../../games/chess-engine.js">UCI client</a>, <a href="stockfish-loader.js">worker delivery loader</a>');
        f.git('add', '.');
        f.git('-c', 'user.name=Arcade test', '-c', 'user.email=arcade-test@example.invalid', 'commit', '--quiet', '-m', 'Shared worker delivery');
        const result = sync(f, 'main');
        expect(result.status, result.stderr).toBe(0);
        const play = join(f.root, 'play');
        expect(readFileSync(join(play, 'assets/chess/stockfish-loader.js'), 'utf8')).toBe(loader);
        expect(readFileSync(join(play, 'assets/chess/credits.html'), 'utf8').match(/href="stockfish-loader\.js"/g)).toHaveLength(1);
        const before = snapshot(play);
        rmSync(join(f.upstream, 'assets/chess/stockfish-loader.js'));
        f.git('add', '.');
        f.git('-c', 'user.name=Arcade test', '-c', 'user.email=arcade-test@example.invalid', 'commit', '--quiet', '-m', 'Missing worker loader');
        expect(sync(f, 'main').status).not.toBe(0);
        expect(snapshot(play)).toEqual(before);
    });
});
