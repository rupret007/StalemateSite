'use strict';

const fs = require('node:fs');
const { createHash } = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { gameCard } = require('./game-card.cjs');
const { versionArcadeAssets } = require('./arcade-asset-versions.cjs');

const ROOT = path.resolve(__dirname, '../..');
const UPSTREAM = 'https://github.com/rupret007/Turdanoid.git';
const TURDTRIS_PAUSE_OVERLAY_REF = 'cd109710cddea873a61b3932018b9be61f85a94d';
const PIN = TURDTRIS_PAUSE_OVERLAY_REF;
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

function improveSoloCatalogSemantics(html) {
    const card = /(<a href="([a-z0-9]+)\.html" class="game-card"[^>]*)(>[\s\S]*?<\/a>)/gi;
    return html
        .replaceAll('.game-card h2', '.game-card :is(h2, h3)')
        .replaceAll('.title-row h2', '.title-row :is(h2, h3)')
        .replaceAll(card, (original, opening, game, body) => {
            const titleId = 'solo-title-' + game.toLowerCase();
            const descriptionId = 'solo-description-' + game.toLowerCase();
            const details = body.replace(/<h2>([^<]+)<\/h2>(<\/div>\s*)<p>/,
                (_intro, title, gap) => '<h3><span id="' + titleId + '">' + title + '</span></h3>' + gap + '<p id="' + descriptionId + '">');
            if (details === body) return original;
            return opening + ' aria-labelledby="' + titleId + '" aria-describedby="' + descriptionId + '"' + details
                .replace('<span class="emoji">', '<span class="emoji" aria-hidden="true">')
                .replace('<span class="play">', '<span class="play" aria-hidden="true">');
        });
}

function addSoloNoScript(html, file) {
    const messages = {
        'chess.html': 'Chess needs JavaScript to play on your device.',
        'turdrush.html': 'JavaScript is needed to run Turd Rush.'
    };
    const message = messages[file] || 'This game needs JavaScript to play.';
    const styles = `<noscript><style>
  html, body { height:auto !important; min-height:100%; overflow:auto !important; }
  body { display:block !important; margin:0 !important; background:#101817 !important; color:#f2f5eb; }
  body > :not(.arcade-no-script) { display:none !important; }
  .arcade-no-script main { box-sizing:border-box; width:min(calc(100% - 24px), 30rem); margin:clamp(12px, 7vh, 40px) auto; padding:clamp(16px, 5vw, 28px); border:1px solid #52645a; border-radius:12px; background:#1a2521; color:#f2f5eb; overflow-wrap:anywhere; }
  .arcade-no-script h1 { margin:0 0 .75em; font:700 1.35rem/1.25 system-ui,sans-serif; }
  .arcade-no-script a { display:inline-flex; align-items:center; min-height:44px; max-width:100%; color:#c9f487; font:600 1rem/1.35 system-ui,sans-serif; text-underline-offset:.2em; }
  .arcade-no-script a:focus-visible { outline:2px solid #c9f487; outline-offset:3px; }
</style></noscript>`;
    const fallback = '<noscript class="arcade-no-script"><main><h1>' + message
        + '</h1><a href="./#hub-games">Back to Arcade</a></main></noscript>';
    return html
        .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '')
        .replace('</head>', styles + '\n</head>')
        .replace(/<body\b[^>]*>/i, '$&\n' + fallback);
}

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

    const suiteFile = path.join(stage, 'assets/turdsuite.js');
    const suite = fs.readFileSync(suiteFile, 'utf8')
        .replace("      a.href = './';", "      a.href = document.body?.dataset.arcadeGame ? './#hub-games' : './';");
    fs.writeFileSync(suiteFile, suite);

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
        // Leave a little more than 44px for the touch target during dialog entry.
        if (filename === 'crapeights.html') {
            html = html.replace(/(\.ce-dialog-arcade\s*\{[^}]*?min-height:\s*)44px/, (_, rule) => rule + '48px');
        }
        html = html.replace(/<meta\b[^>]*\bname\s*=\s*["']robots["'][^>]*>\s*/gi, '')
            .replace(/<meta\b[^>]*\bhttp-equiv\s*=\s*["']Content-Security-Policy["'][^>]*>\s*/gi, '');
        if (!/<head\b[^>]*>/i.test(html)) throw new Error(`${filename}: missing head`);
        const robots = filename === 'index.html' ? 'index,follow' : 'noindex,nofollow';
        html = html.replace(/<head\b[^>]*>/i, `$&\n<meta name="robots" content="${robots}">\n<meta http-equiv="Content-Security-Policy" content="${CSP}">`);
        if (filename === 'index.html') {
            // Let the catalog links render while the ordered enhancements load.
            html = html.replace(/<script src="((?:games\/(?:suite-progress-core|table-continue-core)|assets\/(?:suite-progress|turdsuite))\.js(?:\?[^"]*)?)">/g,
              '<script defer src="$1">');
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
            html = improveSoloCatalogSemantics(html);
            const multiplayerUrl = 'https://stalemate-hangout-demo.jeffstory007.workers.dev/multiplayer/?via=stalemate';
            const modeJump = `<a class="arcade-mode-jump" href="${multiplayerUrl}" aria-describedby="arcade-multiplayer-route">Multiplayer online</a>`;
            const modeDescription = '<span id="arcade-multiplayer-route" hidden>Choose a game and invite friends or add computer players.</span>';
            const modeHeading = heading => heading
                .replace('<div class="arcade-grid-heading">',
                    '<div class="arcade-grid-heading" id="hub-multiplayer" tabindex="-1" role="group" aria-label="Game modes">')
                .replace(/\s*<\/div>$/, `\n        ${modeJump}\n        ${modeDescription}\n      </div>`);
            const hubActions = /    <div class="arcade-hub-actions">\n([\s\S]*?)\n    <\/div>\n/;
            const actions = html.match(hubActions);
            if (actions) {
                html = html.replace("injectSkipLink(document, 'hub-games')", "injectSkipLink(document, 'hub-multiplayer', 'Skip to play options')");
                const hubStyles = fs.readFileSync(path.join(ROOT, 'scripts/arcade-hub.css'), 'utf8').replace(/\r\n/g, '\n');
                fs.writeFileSync(path.join(stage, 'assets/arcade-hub.css'), hubStyles);
                fs.copyFileSync(path.join(ROOT, 'scripts/arcade-previews.webp'), path.join(stage, 'assets/arcade-previews.webp'));
                html = html.replace(hubActions, '');
                if (!html.includes('assets/turdsuite-table-art.css')) {
                    html = html.replace(/<link rel="stylesheet" href="assets\/turdsuite\.css/, tag =>
                        '<link rel="preload" as="style" href="assets/turdsuite-table-art.css">\n  ' + tag);
                }
                const preview = hubStyles.match(/arcade-previews\.webp\?v=[a-f0-9]+/)[0];
                if (!html.includes('assets/arcade-previews.webp')) {
                    const hint = '<link rel="preload" as="image" type="image/webp" media="(max-width: 600px), (max-width: 900px) and (max-height: 430px) and (orientation: landscape)" href="assets/' + preview + '">';
                    html = html.replace(/<script defer src="games\/suite-progress-core|<\/head>/, tag => hint + '\n  ' + tag);
                }
                const games = /    (<div class="arcade-grid-heading">[^\n]*<\/div>)[\n ]+(<section\b[^>]*\bid="hub-games"[^>]*>)/;
                if (games.test(html)) {
                    html = html.replace(games, (_section, title, opening) => {
                        const focusable = opening.includes(' tabindex=') ? opening
                            : opening.replace('id="hub-games"', 'id="hub-games" tabindex="-1"');
                        return '    ' + focusable + '\n      ' + modeHeading(title);
                    });
                } else {
                    const heading = html.match(/<div class="arcade-grid-heading">[\s\S]*?<\/div>/);
                    if (!heading) throw new Error(`${filename}: missing Arcade game mode heading`);
                    html = html.replace(heading[0], modeHeading(heading[0]));
                }
                html = html.replace('    /* ---------- Card grid ---------- */',
                    '    /* ---------- Card grid ---------- */\n'
                    + '    #hub-games, #hub-multiplayer { scroll-margin-block: 2rem .75rem; }\n'
                    + '    #hub-games > .arcade-grid-heading { grid-column: 1 / -1; }');
                const footer = '    <p class="footer-note">';
                html = insert(html, footer,
                    '    <div class="arcade-hub-actions" role="group" aria-label="Progress and shortcuts">\n' +
                    actions[1] + '\n    </div>', filename);
            } else {
                const gameNightLink = `<a class="arcade-hangout-link" href="${multiplayerUrl}">Multiplayer online <span aria-hidden="true">→</span></a>`;
                html = html.replace(/(<p class="arcade-mode-shortcut">.*?)(<\/p>)/, '$1 ' + gameNightLink + '$2');
            }
            if (/changelog/i.test(html)) throw new Error('Hub changelog strip failed');
            html = insert(html, '</head>', '<link rel="stylesheet" href="stalemate-strip.css">', filename);
            html = html.replace(/<body\b[^>]*>/i, '$&\n<nav class="stalemate-strip" aria-label="Stalemate"><a href="../" class="sm-home"><img src="../assets/mark.svg" alt="" width="22" height="22">Stalemate</a><a href="../#contact" class="sm-contact">Contact</a><button type="button" class="stalemate-music-toggle" data-music-toggle aria-label="Site music on or off" aria-pressed="false">Music off</button><button type="button" class="sm-listen" data-site-play="manic" data-site-play-command data-site-play-label="Listen to Manic" data-site-pause-label="Pause Manic">Listen to Manic</button></nav>');
            html = html.replace(/<p class="footer-note">[^\r\n]+<\/p>/, `$&
    <footer class="site-footer site-footer--play">
      <nav aria-label="Footer navigation">
        <a href="../">Band homepage</a>
        <a href="../#song-finder">Browse songs</a>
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
                .replace("<form id=\"new-game\">", "<form id=\"new-game\" tabindex=\"-1\">")
                .replace('class="chess-hub" href="./"', 'class="chess-hub" href="./#hub-games"')
                .replace('href="./">Return to the arcade</a>', 'href="./#hub-games">Return to the arcade</a>');
        }
        if (filename === 'turdrush.html') {
            html = html.replace('class="rush-hub suite-back-pill" href="./"', 'class="rush-hub suite-back-pill" href="./#hub-games"')
                .replace('href="./" class="rush-secondary"', 'href="./#hub-games" class="rush-secondary"')
                .replace('href="./">Back to arcade</a>', 'href="./#hub-games">Back to arcade</a>');
        }
        if (filename === 'TurdAnoid.html') {
            html = insert(html, '</head>', '<link rel="stylesheet" href="stalemate/stalemate-overlay.css">', filename);
            html = insert(html, '</body>', '<script src="../countdown.js"></script>\n<script src="stalemate/stalemate-overlay.js"></script>', filename);
        }
        html = gameCard(html, filename);
        if (filename === 'index.html') {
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
        if (SOLO_PAGES.has(filename)) html = addSoloNoScript(html, filename);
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
            const checkoutConfig = sha === TURDTRIS_PAUSE_OVERLAY_REF ? ['-c', 'core.autocrlf=false'] : [];
            git([...checkoutConfig, '-c', 'advice.detachedHead=false', 'checkout', '--quiet', '--detach', sha], tmp);
        }
        if (sha === TURDTRIS_PAUSE_OVERLAY_REF) {
            git(['-c', 'core.autocrlf=false', 'apply',
                path.join(ROOT, 'scripts/turdtris-pause-focus.patch'), path.join(ROOT, 'scripts/turdtris-controls-enter-repeat.patch'),
                path.join(ROOT, 'scripts/arcade-cover-parity.patch'),
                path.join(ROOT, 'scripts/crapeights-opening-hand.patch'), path.join(ROOT, 'scripts/arcade-record-description.patch'),
                path.join(ROOT, 'scripts/arcade-progress-description.patch'),
                path.join(ROOT, 'scripts/turdrush-controls-enter-repeat.patch')], tmp);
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
