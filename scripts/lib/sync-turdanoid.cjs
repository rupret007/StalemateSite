'use strict';

const fs = require('node:fs');
const { createHash } = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { versionArcadeAssets } = require('./arcade-asset-versions.cjs');

const ROOT = path.resolve(__dirname, '../..');
const UPSTREAM = 'https://github.com/rupret007/Turdanoid.git';
const PIN = 'cd109710cddea873a61b3932018b9be61f85a94d';
const LEGACY_FOCUS_PIN = 'f9604242ac9fd2cbd28e94a524570ddbc228bd5c';
const SOLO_PAGES = new Set(['TurdAnoid.html', 'turdtris.html', 'turdjack.html', 'crapeights.html',
    'turdrummy.html', 'turdspades.html', 'turdomania.html', 'chess.html', 'turdrush.html']);
const FILES = [
    'index.html', 'TurdAnoid.html', 'turdtris.html', 'turdjack.html', 'crapeights.html',
    'turdrummy.html', 'turdspades.html', 'turdomania.html', 'chess.html', 'turdrush.html', 'neon-arkanoid.html',
    'hub.html', 'game.js', 'favicon.svg', 'assets', 'games'
];
const SONGS = ['manic.m4a', 'andrea.m4a', 'only-been-18.m4a', 'wham-bam.m4a', 'planet-of-the-flakes.m4a'];
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://stalemate.goatcounter.com; media-src 'self' blob:; font-src 'self' data:; connect-src 'self' https://stalemate.goatcounter.com; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";

function options(args) {
    let source = UPSTREAM;
    let local = false;
    let ref;
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--source') {
            if (!args[i + 1] || args[i + 1].startsWith('-')) throw new Error('--source requires a local repository path');
            local = true;
            source = fs.realpathSync(path.resolve(args[++i]));
            if (!fs.statSync(source).isDirectory()) throw new Error('--source must be a local repository directory');
        } else if (args[i].startsWith('-') || ref) {
            throw new Error('Usage: scripts/sync-turdanoid.sh [--source /path/to/Turdanoid] [branch|tag|SHA]');
        } else {
            ref = args[i];
        }
    }
    return { source, local, ref: ref || PIN };
}

function git(args, cwd) {
    return execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        stdio: ['ignore', 'pipe', 'pipe']
    }).trim();
}

function insert(html, closingTag, content, filename) {
    if (!html.includes(closingTag)) throw new Error(`${filename}: missing ${closingTag}`);
    return html.replace(closingTag, `${content}\n${closingTag}`);
}

function stripTests(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) stripTests(file);
        else if (/\.test\./.test(entry.name)) fs.unlinkSync(file);
    }
}

function siteMusicScript(name) {
    const file = path.join(ROOT, 'js', name);
    const version = fs.existsSync(file)
        ? '?v=' + createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16)
        : '';
    return '../js/' + name + version;
}

function transform(stage) {
    const overlaySource = path.join(ROOT, 'scripts/stalemate-overlay');
    const sharedFinish = fs.existsSync(path.join(stage, 'assets/solo-play-finish.css'));
    fs.mkdirSync(path.join(stage, 'assets', 'table-art'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'assets/table-art/felt-weave.webp'),
        path.join(stage, 'assets/table-art/felt-weave.webp'));
    const unusedFinish = sharedFinish ? 'solo-play-finish.css' : 'solo-music-finish.css';
    fs.cpSync(overlaySource, path.join(stage, 'stalemate'), {
        recursive: true,
        filter: file => path.basename(file) !== unusedFinish
    });
    fs.copyFileSync(path.join(ROOT, 'scripts/play-track.js'), path.join(stage, 'stalemate/play-track.js'));
    fs.copyFileSync(path.join(ROOT, 'scripts/play-music-pref.js'), path.join(stage, 'stalemate/play-music-pref.js'));
    fs.copyFileSync(path.join(ROOT, 'scripts/play-music-pref.css'), path.join(stage, 'stalemate/play-music-pref.css'));
    fs.copyFileSync(path.join(ROOT, 'scripts/stalemate-strip.css'), path.join(stage, 'stalemate-strip.css'));
    // suite-music.js resolves assets/stalemate/. Keep the legacy copies for /qr/ audio links.
    fs.mkdirSync(path.join(stage, 'assets/stalemate'), { recursive: true });
    for (const song of SONGS) fs.copyFileSync(path.join(overlaySource, song), path.join(stage, 'assets/stalemate', song));
    stripTests(path.join(stage, 'games'));

    // Supply missing MIME metadata inside the isolated worker, without changing
    // pinned engine bytes or depending on access to the separate Apache host.
    const engineFile = path.join(stage, 'games/chess-engine.js');
    const engine = fs.readFileSync(engineFile, 'utf8');
    const nativeWorker = "new globalThis.URL('../assets/chess/stockfish-19-lite-single.js', import.meta.url)";
    const loaderWorker = "new globalThis.URL('../assets/chess/stockfish-loader.js#stockfish-19-lite-single.wasm', import.meta.url)";
    if (engine.includes(nativeWorker)) {
        // Older pinned sources predate the shared delivery loader.
        fs.writeFileSync(engineFile, engine.replace(nativeWorker, loaderWorker));
        fs.copyFileSync(path.join(ROOT, 'scripts/chess-stockfish-loader.js'), path.join(stage, 'assets/chess/stockfish-loader.js'));
    } else if (!engine.includes(loaderWorker) || !fs.existsSync(path.join(stage, 'assets/chess/stockfish-loader.js'))) {
        throw new Error('Chess worker integration changed upstream');
    }
    const creditsFile = path.join(stage, 'assets/chess/credits.html');
    if (fs.existsSync(creditsFile)) {
        const credits = fs.readFileSync(creditsFile, 'utf8');
        if (!credits.includes('href="stockfish-loader.js"')) {
            fs.writeFileSync(creditsFile, credits.replace('UCI client</a>', 'UCI client</a>, <a href="stockfish-loader.js">worker delivery loader</a>'));
        }
    }

    for (const filename of fs.readdirSync(stage).filter((name) => name.endsWith('.html'))) {
        let html = fs.readFileSync(path.join(stage, filename), 'utf8');
        html = html.replace(/<meta\b[^>]*\bname\s*=\s*["']robots["'][^>]*>\s*/gi, '')
            .replace(/<meta\b[^>]*\bhttp-equiv\s*=\s*["']Content-Security-Policy["'][^>]*>\s*/gi, '');
        if (!/<head\b[^>]*>/i.test(html)) throw new Error(`${filename}: missing head`);
        const robots = filename === 'index.html' ? 'index,follow' : 'noindex,nofollow';
        html = html.replace(/<head\b[^>]*>/i, `$&\n<meta name="robots" content="${robots}">\n<meta http-equiv="Content-Security-Policy" content="${CSP}">`);
        if (filename === 'index.html') {
            html = html.replace(/<link\b[^>]*\brel=["']canonical["'][^>]*>\s*/gi, '')
                .replace(/<meta\b[^>]*\bname=["']description["'][^>]*>\s*/gi, '');
            html = insert(html, '</head>', [
                '<link rel="canonical" href="https://stalemate.band/play/">',
                '<meta name="description" content="Play nine free browser games at Stalemate Arcade: chess, brick breaking, block stacking, matching puzzles and card games, with optional music by punk rock band Stalemate.">',
                '<meta property="og:url" content="https://stalemate.band/play/">',
                '<meta property="og:type" content="website">'
            ].join('\n'), filename);
            html = html.replace(/\s*<details class="changelog">[\s\S]*?<\/details>/i, '')
                .replace(/\s*\/\* -+ Changelog -+ \*\/[\s\S]*?\.changelog li \{[^}]*\}/i, '')
                .replace(/\n[ \t]*\.changelog \{[^}]*\}/gi, '')
                .replace('Nine games. Pick your next round.', 'Nine single-player games. In Royal Flush Chess, choose 2 players to share one device.');
            html = html.replace('No sign-in • works on phone and desktop', 'No sign-in required')
                .replace('    .meta-row {\n', '    .meta-row {\n      align-items: center;\n');
            const gameNightLink = '<a class="arcade-hangout-link" href="https://stalemate-hangout-demo.jeffstory007.workers.dev/multiplayer/?via=stalemate" aria-describedby="arcade-multiplayer-route">Play multiplayer <span aria-hidden="true">→</span></a>';
            const multiplayer = `    <section class="arcade-multiplayer" id="hub-multiplayer" tabindex="-1" aria-labelledby="arcade-multiplayer-title">
      <div>
        <h2 id="arcade-multiplayer-title">Play with friends</h2>
        <p id="arcade-multiplayer-route">Choose a game and invite friends or add computer players.</p>
      </div>
      ${gameNightLink}
    </section>`;
            const hubActions = /    <div class="arcade-hub-actions">\n([\s\S]*?)\n    <\/div>\n/;
            const actions = html.match(hubActions);
            if (actions) {
                html = html.replace("injectSkipLink(document, 'hub-games')", "injectSkipLink(document, 'hub-multiplayer', 'Skip to play options')");
                fs.copyFileSync(path.join(ROOT, 'scripts/arcade-hub.css'), path.join(stage, 'assets/arcade-hub.css'));
                html = html.replace(hubActions, '');
                const games = /    (<div class="arcade-grid-heading">[^\n]*<\/div>)[\n ]+(<section\b[^>]*\bid="hub-games"[^>]*>)/;
                if (games.test(html)) {
                    html = html.replace(games, (_section, title, opening) => {
                        const focusable = opening.includes(' tabindex=') ? opening
                            : opening.replace('id="hub-games"', 'id="hub-games" tabindex="-1"');
                        return multiplayer + '\n\n    ' + focusable + '\n      ' + title;
                    });
                } else {
                    html = insert(html, '    <div class="arcade-grid-heading">', multiplayer + '\n', filename);
                }
                html = html.replace('    /* ---------- Card grid ---------- */',
                    '    /* ---------- Card grid ---------- */\n'
                    + '    #hub-games { scroll-margin-block: 2rem .75rem; }\n    #hub-multiplayer:has(+ #hub-games:target) { margin-bottom: 2.25rem; }\n'
                    + '    #hub-games > .arcade-grid-heading { grid-column: 1 / -1; margin-bottom: 0; }');
                const footer = '    <p class="footer-note">';
                html = insert(html, footer,
                    '    <div class="arcade-hub-actions" role="group" aria-label="Progress and shortcuts">\n' +
                    actions[1] + '\n    </div>', filename);
            } else {
                html = html.replace(/(<p class="arcade-mode-shortcut">.*?)(<\/p>)/, '$1 ' + gameNightLink + '$2');
            }
            if (/changelog/i.test(html)) throw new Error('Hub changelog strip failed');
            html = insert(html, '</head>', '<link rel="stylesheet" href="stalemate-strip.css">', filename);
            html = html.replace(/<body\b[^>]*>/i, '$&\n<nav class="stalemate-strip" aria-label="Stalemate"><a href="../" class="sm-home"><img src="../assets/mark.svg" alt="" width="22" height="22">Stalemate</a><a href="../#contact" class="sm-contact">Contact</a><button type="button" class="stalemate-music-toggle" data-music-toggle aria-label="Site music on or off" aria-pressed="false">Music off</button><button type="button" class="sm-listen" data-site-play="manic" data-site-play-label="Listen to Manic" aria-label="Play Manic here">Listen to Manic</button></nav>');
            html = html.replace(/<p class="footer-note">[^\r\n]+<\/p>/, `$&
    <footer class="site-footer site-footer--play">
      <nav aria-label="Footer navigation">
        <a href="../">Band homepage</a>
        <a href="../#contact">Contact</a>
      </nav>
    </footer>`);
        }
        if (filename === 'turdtris.html') {
            html = html.replace('      <button class="btn" id="attractPlay"',
                '      <a class="btn subtle" href="./#hub-games">Back to Arcade</a>\n      <button class="btn" id="attractPlay"')
                .replaceAll('.welcome-actions .btn:first-child', '.welcome-actions button.btn:first-of-type')
                .replace('.welcome-actions {\n  margin-top: 10px;', '.welcome-actions a.btn { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; text-decoration: none; }\n\n.welcome-actions {\n  margin-top: 10px;')
                .replace('.welcome-actions .btn {\n    flex: 1 1 140px;', '.welcome-actions .btn {\n    flex: 1 1 118px;');
        }
        if (filename === 'chess.html') {
            html = html.replace("<a class=\"chess-skip\" href=\"#board\">Skip to chessboard</a>",
                "<a class=\"chess-skip chess-setup-skip\" href=\"#new-game\">Skip to match setup</a>\n<a class=\"chess-skip chess-board-skip\" href=\"#board\">Skip to chessboard</a>")
                .replace("<form id=\"new-game\">", "<form id=\"new-game\" tabindex=\"-1\">");
        }
        if (filename === 'TurdAnoid.html') {
            html = insert(html, '</head>', '<link rel="stylesheet" href="stalemate/stalemate-overlay.css">', filename);
            html = insert(html, '</body>', '<script src="../countdown.js"></script>\n<script src="stalemate/stalemate-overlay.js"></script>', filename);
        }
        if (filename === 'index.html' || filename === 'TurdAnoid.html') {
            html = insert(html, '</head>', [
                '<meta property="og:title" content="Stalemate Arcade">',
                '<meta property="og:description" content="Nine free browser games, including chess. Music by Stalemate.">',
                '<meta property="og:image" content="https://stalemate.band/play/stalemate/og-play.png">',
                '<meta property="og:image:width" content="1200">',
                '<meta property="og:image:height" content="630">',
                '<meta name="twitter:card" content="summary_large_image">'
            ].join('\n'), filename);
        }
        const musicHead = '<link rel="stylesheet" href="stalemate/play-music-pref.css">\n<script src="' + siteMusicScript('music-preference.js') + '"></script>';
        const mobileFit = '<link rel="stylesheet" href="assets/mobile-fit.css">';
        html = filename !== 'TurdAnoid.html' && html.includes(mobileFit)
            ? insert(html, mobileFit, musicHead, filename)
            : insert(html, '</head>', musicHead, filename);
        if (SOLO_PAGES.has(filename)) {
            const stylesheet = sharedFinish ? 'solo-music-finish.css' : 'solo-play-finish.css';
            html = insert(html, '</head>', '<link rel="stylesheet" href="stalemate/' + stylesheet + '">', filename);
        }
        const bodyScripts = '<script data-goatcounter="https://stalemate.goatcounter.com/count" async src="../js/count.js"></script>\n<script src="../js/track.js" defer></script>\n<script src="stalemate/play-track.js" defer></script>\n<script src="stalemate/play-music-pref.js" defer></script>';
        html = insert(html, '</body>', filename === 'index.html'
            ? '<script src="../site-base.js" defer></script>\n<script src="' + siteMusicScript('site-player.js') + '" defer></script>\n' + bodyScripts
            : bodyScripts, filename);
        fs.writeFileSync(path.join(stage, filename), html);
    }
}

function main() {
    const { source, local, ref } = options(process.argv.slice(2));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stalemate-upstream-'));
    const stage = fs.mkdtempSync(path.join(ROOT, '.play-sync-'));
    const dest = path.join(ROOT, 'play');
    const backup = `${stage}-previous`;
    try {
        let sha;
        if (local) {
            sha = git(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'], source);
            // Extract only the committed public files, including when the source is a worktree.
            const archive = execFileSync('git', ['archive', sha, ...FILES], { cwd: source, maxBuffer: 50 * 1024 * 1024 });
            execFileSync('tar', ['-xf', '-', '-C', tmp], { input: archive });
        } else {
            git(['init', '--quiet', tmp], ROOT);
            git(['remote', 'add', 'origin', source], tmp);
            // fetch accepts branch, tag and arbitrary reachable commit SHA.
            git(['fetch', '--quiet', '--depth=1', 'origin', ref], tmp);
            sha = git(['rev-parse', '--verify', 'FETCH_HEAD^{commit}'], tmp);
            git(['-c', 'advice.detachedHead=false', 'checkout', '--quiet', '--detach', sha], tmp);
        }
        if (sha === LEGACY_FOCUS_PIN) {
            git(['apply', path.join(ROOT, 'scripts/turdtris-start-guide-focus.patch')], tmp);
        }
        if (sha === LEGACY_FOCUS_PIN || fs.existsSync(path.join(tmp, 'assets/solo-play-finish.css'))) {
            git(['apply', path.join(ROOT, 'scripts/stalemate-arcade-music.patch')], tmp);
        }
        for (const name of FILES) fs.cpSync(path.join(tmp, name), path.join(stage, name), { recursive: true });
        transform(stage);
        fs.appendFileSync(path.join(stage, 'assets/chess/chess.css'), '\n' + fs.readFileSync(path.join(ROOT, 'scripts/chess-compact.css'), 'utf8'));
        versionArcadeAssets(stage);
        fs.writeFileSync(path.join(stage, 'VENDORED.txt'), `Vendored from github.com/rupret007/Turdanoid@${sha}.\nOriginal arcade material: same owner as StalemateSite. New chess modules/page and Chessground 10.5.0: GPL-3.0-or-later. Spatial piece artwork by Maurizio Monge: MIT. chess.js 1.4.0: BSD-2-Clause. Stockfish.js 19.0.1: GPL-3.0. See assets/chess/credits.html, included licenses and corresponding-source archives.\nRegenerate from the local Turdanoid checkout: bash scripts/sync-turdanoid.sh --source ../Turdanoid ${sha}\n`);
        // Both renames stay on the destination filesystem. A failed transform leaves play intact.
        const hadDest = fs.existsSync(dest);
        if (hadDest) fs.renameSync(dest, backup);
        try {
            fs.renameSync(stage, dest);
        } catch (error) {
            if (hadDest) fs.renameSync(backup, dest);
            throw error;
        }
        fs.rmSync(backup, { recursive: true, force: true });
        process.stdout.write(`Synced Turdanoid ${sha} into play/\n`);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
        fs.rmSync(stage, { recursive: true, force: true });
    }
}

try {
    main();
} catch (error) {
    process.stderr.write(`Turdanoid sync failed: ${error.stderr || error.message}\n`);
    process.exitCode = 1;
}
