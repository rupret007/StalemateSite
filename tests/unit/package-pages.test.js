// @vitest-environment node

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import arcadePresentation from '../../scripts/lib/arcade-presentation-overlay.cjs';

const repoRoot = join(fileURLToPath(new URL('../..', import.meta.url)));
const SLUG = '45662413410ed051';

describe('GitHub Pages package', () => {
    it('copies only the public site and never ships tests or node_modules', () => {
        const script = readFileSync(join(repoRoot, 'scripts/package-pages.cjs'), 'utf8');
        expect(script).toContain('index.html');
        expect(script).toContain('404.html');
        expect(script).toContain("'qr', 'tap'");
        expect(script).not.toContain('epk/index.html');
        expect(script).not.toContain('embed-placeholder.html');
        expect(script).toContain('.nojekyll');
        expect(script).toContain('countdown.js');
        expect(script).toContain('js/count.js');
        expect(script).toContain('js/track.js');
        expect(script).toContain('js/site-track.js');
        expect(script).toContain('js/music-preference.js');
        expect(script).toContain('js/site-player.js');
        expect(script).toContain('assets/hero-stage.svg');
        expect(script).toContain('assets/manic.mp4');
        expect(script).toContain('assets/og.png');
        expect(script).toContain('assets/manic-poster.jpg');
        expect(script).toContain('assets/icon-instagram.svg');
        expect(script).toContain('assets/icon-youtube.svg');
        expect(script).toContain('assets/icon-facebook.svg');
        expect(script).not.toContain('node_modules');
        expect(script).not.toContain('tests/');
        expect(script).not.toContain('worker/');
        expect(script).toContain("const UNPUBLISHED = ['docs', 'hangout-internal', 'tests', 'hangout-worker', 'tools', ['node', 'modules'].join('_')]");
        expect(script).toContain('Refusing to publish');
        expect(script).not.toContain(SLUG);
    });

    it('can package into dist/ from this checkout', () => {
        const result = spawnSync(process.execPath, [join(repoRoot, 'scripts/package-pages.cjs')], {
            cwd: repoRoot,
            encoding: 'utf8'
        });
        expect(result.status, result.stderr).toBe(0);
        expect(readFileSync(join(repoRoot, 'dist/index.html'), 'utf8')).toContain('Stalemate');
        for (const file of ['robots.txt', 'sitemap.xml']) {
            expect(readFileSync(join(repoRoot, 'dist', file), 'utf8')).toBe(readFileSync(join(repoRoot, file), 'utf8'));
        }
        expect(existsSync(join(repoRoot, 'dist/events/stalemate-rockin-october-2026.ics'))).toBe(false);
        expect(readFileSync(join(repoRoot, 'dist/index.html'), 'utf8')).not.toContain('stalemate-rockin-october-2026.ics');
        expect(readFileSync(join(repoRoot, 'dist/.nojekyll'), 'utf8')).toBeDefined();
        expect(existsSync(join(repoRoot, 'dist/epk'))).toBe(false);
        expect(existsSync(join(repoRoot, 'dist/docs'))).toBe(false);
        expect(existsSync(join(repoRoot, 'dist/tools/karaoke-sync.html'))).toBe(false);
        expect(existsSync(join(repoRoot, 'dist/tools'))).toBe(false);
        expect(existsSync(join(repoRoot, 'dist/assets/karaoke/andrea.json'))).toBe(true);
        expect(existsSync(join(repoRoot, 'dist/hangout-internal'))).toBe(false);
        expect(existsSync(join(repoRoot, 'hangout-internal/HANGOUT_ACCEPTANCE_REQUIREMENTS.md'))).toBe(true);
        expect(readFileSync(join(repoRoot, 'dist/qr/index.html'), 'utf8')).toContain('play/stalemate/manic.m4a');
        expect(readFileSync(join(repoRoot, 'dist/tap/index.html'), 'utf8')).toContain('../qr/');
        expect(existsSync(join(repoRoot, 'dist/embed-placeholder.html'))).toBe(false);
        const styles = readFileSync(join(repoRoot, 'dist/styles.css'), 'utf8');
        const fontPaths = Array.from(styles.matchAll(/url\("([^"]+\.woff2)"\)/g), match => match[1]);
        expect(fontPaths).toEqual([
            'play/assets/fonts/barlow-condensed-600.woff2',
            'play/assets/fonts/barlow-condensed-800.woff2',
            'play/assets/fonts/source-sans-3.woff2'
        ]);
        expect(existsSync(join(repoRoot, 'dist/assets/barlow-condensed-700.woff2'))).toBe(false);
        for (const fontPath of fontPaths) {
            const font = readFileSync(join(repoRoot, 'dist', fontPath));
            expect(font.subarray(0, 4).toString()).toBe('wOF2');
            expect(font).toEqual(readFileSync(join(repoRoot, fontPath)));
        }
        for (const notice of ['OFL-BarlowCondensed.txt', 'OFL-SourceSans3.txt']) {
            const relative = join('play/assets/fonts', notice);
            expect(readFileSync(join(repoRoot, 'dist', relative))).toEqual(readFileSync(join(repoRoot, relative)));
        }
        const cssPin = createHash('sha256').update(styles).digest('hex').slice(0, 16);
        for (const file of ['index.html', '404.html', 'qr/index.html']) {
            const html = readFileSync(join(repoRoot, 'dist', file), 'utf8');
            expect(html).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
            expect(html).toContain('styles.css?v=' + cssPin);
        }
        rmSync(join(repoRoot, 'dist'), { recursive: true, force: true });
        expect(mkdtempSync(join(tmpdir(), 'stalemate-'))).toBeTruthy();
    });

    it('omits SoCal from the built HTML', () => {
        const result = spawnSync(process.execPath, [join(repoRoot, 'scripts/package-pages.cjs')], {
            cwd: repoRoot,
            encoding: 'utf8'
        });
        expect(result.status, result.stderr).toBe(0);
        for (const relativePath of ['index.html', '404.html']) {
            const html = readFileSync(join(repoRoot, 'dist', relativePath), 'utf8');
            expect(html, relativePath).not.toMatch(/SoCal/);
            expect(html, relativePath).not.toMatch(/Lewisville|Flower Mound/);
        }
        rmSync(join(repoRoot, 'dist'), { recursive: true, force: true });
    });

    it('packages the game screenshots referenced by the homepage', () => {
        const result = spawnSync(process.execPath, [join(repoRoot, 'scripts/package-pages.cjs')], {
            cwd: repoRoot,
            encoding: 'utf8'
        });
        try {
            expect(result.status, result.stderr).toBe(0);
            const html = readFileSync(join(repoRoot, 'dist/index.html'), 'utf8');
            const screenshots = [...html.matchAll(/<img\b[^>]*\bsrc="(assets\/games\/[^"]+)"/g)]
                .map((match) => match[1]);
            expect(screenshots).toHaveLength(2);
            for (const screenshot of screenshots) {
                const packagedPath = join(repoRoot, 'dist', screenshot);
                expect(existsSync(packagedPath), screenshot).toBe(true);
                expect(readFileSync(packagedPath)).toEqual(readFileSync(join(repoRoot, screenshot)));
            }
        } finally {
            rmSync(join(repoRoot, 'dist'), { recursive: true, force: true });
        }
    });

    it('packages the public room and its camera background runtime without the private lobby', () => {
        const script = readFileSync(join(repoRoot, 'scripts/package-pages.cjs'), 'utf8');
        expect(script).toMatch(/copyHangoutRoomRuntime|HANGOUT_ROOM_FILES|const HANGOUT_ROOM/);
        expect(script).not.toMatch(/fs\.cpSync\([^)]*['"]r['"]/);

        const result = spawnSync(process.execPath, [join(repoRoot, 'scripts/package-pages.cjs')], {
            cwd: repoRoot,
            encoding: 'utf8'
        });
        try {
            expect(result.status, result.stderr).toBe(0);
            const roomDir = join(repoRoot, 'dist', 'r', SLUG);
            expect(existsSync(join(roomDir, 'index.html'))).toBe(true);
            expect(existsSync(join(roomDir, 'room.js'))).toBe(true);
            expect(existsSync(join(roomDir, 'room.css'))).toBe(true);
            expect(existsSync(join(roomDir, 'TWO-HOUSE-TEST.md'))).toBe(false);
            expect(existsSync(join(roomDir, 'lobby', 'index.html'))).toBe(false);
            const backgrounds = join(roomDir, 'fx');
            expect(readdirSync(backgrounds).sort()).toEqual([
                'LICENSE-livekit-track-processors', 'LICENSE-mediapipe', 'NOTICE.md', 'PROVENANCE.json',
                'bg', 'selfie_segmenter.tflite', 'track-processors.mjs', 'wasm'
            ]);
            expect(readdirSync(join(backgrounds, 'bg')).sort()).toEqual(['blue.png', 'checkerboard.png', 'stage.png', 'stripes.png']);
            expect(readdirSync(join(backgrounds, 'wasm')).sort()).toEqual(['vision_wasm_internal.js', 'vision_wasm_internal.wasm']);
            const sourceBackgrounds = join(repoRoot, 'r', SLUG, 'fx');
            for (const file of ['track-processors.mjs', 'selfie_segmenter.tflite', 'wasm/vision_wasm_internal.wasm']) {
                const digest = folder => createHash('sha256').update(readFileSync(join(folder, file))).digest('hex');
                expect(digest(backgrounds), file).toBe(digest(sourceBackgrounds));
            }
            const packagedRoom = readFileSync(join(roomDir, 'index.html'), 'utf8');
            const lobbyHref = packagedRoom.match(/<a class="show-link lobby-link" href="([^"]+)"/)?.[1];
            expect(lobbyHref).toBeTruthy();
            for (const publicBase of ['https://stalemate.band/', 'https://rupret007.github.io/StalemateSite/']) {
                const roomUrl = new URL('r/' + SLUG + '/', publicBase);
                expect(new URL(lobbyHref, roomUrl).href).toBe(
                    'https://stalemate-hangout-demo.jeffstory007.workers.dev/?via=stalemate'
                );
            }
            expect(packagedRoom).toContain('href="https://stalemate-hangout-demo.jeffstory007.workers.dev/beta/privacy?via=stalemate"');
            const publicHelp = readFileSync(join(roomDir, 'terms', 'index.html'), 'utf8');
            expect(publicHelp).toContain('content="0; url=https://stalemate-hangout-demo.jeffstory007.workers.dev/beta/privacy?via=stalemate"');
            expect(publicHelp).toContain('href="https://stalemate-hangout-demo.jeffstory007.workers.dev/beta/privacy?via=stalemate">House rules &amp; reporting');
            expect(publicHelp).not.toContain('data-contact');
            // The custom domain can serve checked-in bytes without processing .htaccess.
            expect(readFileSync(join(repoRoot, 'r', SLUG, 'terms', 'index.html'), 'utf8')).toBe(publicHelp);
            expect(publicHelp).toContain('name="robots" content="noindex"');
            expect(publicHelp).toContain('name="referrer" content="no-referrer"');
            expect(publicHelp).not.toMatch(/<script|draft for the next release|href="\.\.\/lobby/i);
            expect(existsSync(join(roomDir, 'terms', 'terms.css'))).toBe(false);
            const sourceRoom = readFileSync(join(repoRoot, 'r', SLUG, 'index.html'), 'utf8');
            expect(packagedRoom).toBe(sourceRoom);
            const packaged = readdirSync(roomDir);
            expect(packaged).not.toContain('TWO-HOUSE-TEST.md');
            expect(packaged.every((name) => !/\.md$/i.test(name))).toBe(true);
        } finally {
            rmSync(join(repoRoot, 'dist'), { recursive: true, force: true });
        }
    });

    it.each(['pilot', 'beta'])('keeps the %s room lobby link and table art on the protected Worker', (target) => {
        const fixture = mkdtempSync(join(tmpdir(), 'stalemate-private-package-'));
        const stageFile = (...parts) => {
            const destination = join(fixture, ...parts);
            mkdirSync(dirname(destination), { recursive: true });
            cpSync(join(repoRoot, ...parts), destination);
        };
        try {
            mkdirSync(join(fixture, 'assets'));
            mkdirSync(join(fixture, 'join'));
            cpSync(join(repoRoot, 'r', SLUG), join(fixture, 'r', SLUG), { recursive: true });
            const tableArt = ['turdsuite-table-art.css', 'table-art/card-back-weave.svg', 'table-art/paper-texture.svg'];
            mkdirSync(join(fixture, 'play', 'assets', 'table-art'), { recursive: true });
            for (const file of tableArt) {
                cpSync(join(repoRoot, 'play', 'assets', file), join(fixture, 'play', 'assets', file));
            }
            if (target === 'beta') {
                cpSync(join(repoRoot, 'join'), join(fixture, 'join'), { recursive: true });
                stageFile('play', 'index.html');
                stageFile('play', 'assets', 'turdrush-cover.svg');
                for (const file of arcadePresentation.gameFiles) stageFile('play', 'games', file);
                for (const file of arcadePresentation.assetFiles) stageFile('play', 'assets', file);
                for (const variant of ['arcade', 'arcade-browser']) {
                    stageFile('hangout-worker', variant, 'VENDORED.txt');
                }
                const vendorGames = join(fixture, 'hangout-worker', 'arcade-browser', 'games');
                mkdirSync(vendorGames, { recursive: true });
                writeFileSync(join(vendorGames, 'turdrush-renderer.js'), '// Older rendering bytes');
                writeFileSync(join(vendorGames, 'turdrush-core.js'), '// Pinned game simulation');
                cpSync(join(repoRoot, 'hangout-worker', 'web-join-chess'),
                    join(fixture, 'hangout-worker', 'web-join-chess'), { recursive: true });
                cpSync(join(repoRoot, 'play', 'assets', 'suite-sound.js'),
                    join(fixture, 'play', 'assets', 'suite-sound.js'));
            }
            const script = join(fixture, 'scripts', 'package-pilot.cjs');
            stageFile('countdown.js');
            stageFile('scripts', 'package-pilot.cjs');
            stageFile('hangout-worker', 'templates', 'terms.html');
            stageFile('scripts', 'lib', 'arcade-presentation-overlay.cjs');
            const result = spawnSync(process.execPath, [script, target], { cwd: fixture, encoding: 'utf8' });
            expect(result.status, result.stderr).toBe(0);
            const output = join(fixture, '.' + target + '-assets');
            const room = join(output, 'r', SLUG);
            const protectedTerms = readFileSync(join(room, 'terms', 'index.html'), 'utf8');
            expect(protectedTerms).toBe(readFileSync(join(repoRoot, 'hangout-worker', 'templates', 'terms.html'), 'utf8'));
            expect(protectedTerms).toContain('id="contact-details"');
            expect(protectedTerms).not.toContain('http-equiv="refresh"');
            for (const file of tableArt) {
                expect(readFileSync(join(output, 'assets', file))).toEqual(readFileSync(join(repoRoot, 'play', 'assets', file)));
            }
            const roomHtml = readFileSync(join(room, 'index.html'), 'utf8');
            expect(roomHtml).toContain('class="show-link lobby-link" href="lobby/"');
            expect(roomHtml).toMatch(/data-next-show[^>]*hidden[^>]*href="https:\/\/stalemate\.band\/#home"/);
            expect(roomHtml).toContain('src="../../countdown.js"');
            expect(readFileSync(join(output, 'countdown.js'))).toEqual(readFileSync(join(repoRoot, 'countdown.js')));
            expect(existsSync(join(room, 'lobby', 'index.html'))).toBe(true);

            const art = join(fixture, `.${target}-assets`, 'multiplayer', 'art');
            if (target === 'beta') {
                const joinPage = readFileSync(join(output, 'join', 'index.html'), 'utf8');
                const offerRegion = '    <section id="game-offer" hidden aria-live="polite" aria-label="Game offer"></section>\n';
                expect(joinPage).toContain(offerRegion);
                const joinAssets = join(output, 'join');
                const record = JSON.parse(readFileSync(join(joinAssets, 'PROVENANCE.json'), 'utf8'));
                expect(readdirSync(joinAssets).sort()).toEqual([...Object.keys(record.files), 'PROVENANCE.json'].sort());
                for (const [filename, entry] of Object.entries(record.files)) {
                    const digest = createHash('sha256').update(readFileSync(join(joinAssets, filename))).digest('hex');
                    expect(digest, filename).toBe(entry.shippedSha256);
                }
                expect(joinPage.replace(offerRegion, '')).toBe(readFileSync(join(repoRoot, 'join', 'index.html'), 'utf8'));
                const session = pathToFileURL(join(output, 'join', 'session.js')).href;
                const checkSession = [
                    'const { WebJoinSession } = await import(process.argv[1]);',
                    'if (typeof WebJoinSession.prototype._takeGameOffer !== "function") process.exit(1);',
                ].join('\n');
                const moduleCheck = spawnSync(process.execPath, ['--input-type=module', '-e', checkSession, session], { encoding: 'utf8' });
                expect(moduleCheck.status, moduleCheck.stderr).toBe(0);
                expect(readFileSync(join(art, 'chess.svg'), 'utf8')).toContain('TAKE THE THRONE');
                expect(readdirSync(art).sort()).toEqual([
                    'chess.svg', 'crapeights.svg', 'turdanoid.svg', 'turdjack.svg', 'turdomania.svg',
                    'turdrummy.svg', 'turdrush.svg', 'turdspades.svg', 'turdtris.svg'
                ]);
                expect(readFileSync(join(art, 'turdanoid.svg'), 'utf8')).toContain(
                    '<svg xmlns="http://www.w3.org/2000/svg"'
                );
                expect(readFileSync(join(art, 'turdrush.svg'))).toEqual(
                    readFileSync(join(repoRoot, 'play', 'assets', 'turdrush-cover.svg'))
                );
                const outputGames = join(fixture, '.beta-assets', 'play', 'games');
                for (const file of arcadePresentation.gameFiles) {
                    expect(readFileSync(join(outputGames, file), 'utf8'))
                        .toBe(readFileSync(join(repoRoot, 'play', 'games', file), 'utf8'));
                }
                expect(readFileSync(join(outputGames, 'turdrush-core.js'), 'utf8')).toBe('// Pinned game simulation');
                for (const file of arcadePresentation.assetFiles) {
                    expect(readFileSync(join(output, 'play', 'assets', file)))
                        .toEqual(readFileSync(join(repoRoot, 'play', 'assets', file)));
                }
            } else {
                expect(existsSync(art)).toBe(false);
            }
        } finally {
            rmSync(fixture, { recursive: true, force: true });
        }
    });
});
