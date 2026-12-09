// @vitest-environment node

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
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
        expect(script).toContain("const UNPUBLISHED = ['docs', 'hangout-internal', 'tests', 'hangout-worker', ['node', 'modules'].join('_')]");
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
        for (const file of ['robots.txt', 'sitemap.xml', 'events/stalemate-rockin-october-2026.ics']) {
            expect(readFileSync(join(repoRoot, 'dist', file), 'utf8')).toBe(readFileSync(join(repoRoot, file), 'utf8'));
        }
        expect(readFileSync(join(repoRoot, 'dist/.nojekyll'), 'utf8')).toBeDefined();
        expect(existsSync(join(repoRoot, 'dist/epk'))).toBe(false);
        expect(existsSync(join(repoRoot, 'dist/docs'))).toBe(false);
        expect(existsSync(join(repoRoot, 'dist/hangout-internal'))).toBe(false);
        expect(existsSync(join(repoRoot, 'hangout-internal/HANGOUT_ACCEPTANCE_REQUIREMENTS.md'))).toBe(true);
        expect(readFileSync(join(repoRoot, 'dist/qr/index.html'), 'utf8')).toContain('play/stalemate/manic.m4a');
        expect(readFileSync(join(repoRoot, 'dist/tap/index.html'), 'utf8')).toContain('../qr/');
        expect(existsSync(join(repoRoot, 'dist/embed-placeholder.html'))).toBe(false);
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

    it('packages only hangout room runtime files, not docs or markdown under r/', () => {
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
            const packagedRoom = readFileSync(join(roomDir, 'index.html'), 'utf8');
            const lobbyHref = packagedRoom.match(/<a class="show-link lobby-link" href="([^"]+)"/)?.[1];
            expect(lobbyHref).toBeTruthy();
            for (const publicBase of ['https://stalemate.band/', 'https://rupret007.github.io/StalemateSite/']) {
                const roomUrl = new URL('r/' + SLUG + '/', publicBase);
                expect(new URL(lobbyHref, roomUrl).href).toBe(
                    'https://stalemate-hangout-demo.jeffstory007.workers.dev/?via=stalemate'
                );
            }
            const sourceRoom = readFileSync(join(repoRoot, 'r', SLUG, 'index.html'), 'utf8');
            expect(packagedRoom).toBe(sourceRoom);
            const packaged = readdirSync(roomDir);
            expect(packaged).not.toContain('TWO-HOUSE-TEST.md');
            expect(packaged.every((name) => !/\.md$/i.test(name))).toBe(true);
        } finally {
            rmSync(join(repoRoot, 'dist'), { recursive: true, force: true });
        }
    });

    it.each(['pilot', 'beta'])('keeps the %s room lobby link on the protected Worker', (target) => {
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
            if (target === 'beta') {
                stageFile('play', 'index.html');
                stageFile('play', 'assets', 'turdrush-cover.svg');
                for (const file of arcadePresentation.gameFiles) stageFile('play', 'games', file);
                for (const file of arcadePresentation.assetFiles) stageFile('play', 'assets', file);
                cpSync(join(repoRoot, 'hangout-worker', 'web-join-chess'),
                    join(fixture, 'hangout-worker', 'web-join-chess'), { recursive: true });
                cpSync(join(repoRoot, 'play', 'assets', 'suite-sound.js'),
                    join(fixture, 'play', 'assets', 'suite-sound.js'));
            }
            const script = join(fixture, 'scripts', 'package-pilot.cjs');
            stageFile('scripts', 'package-pilot.cjs');
            stageFile('scripts', 'lib', 'arcade-presentation-overlay.cjs');
            const result = spawnSync(process.execPath, [script, target], { cwd: fixture, encoding: 'utf8' });
            expect(result.status, result.stderr).toBe(0);
            const room = join(fixture, `.${target}-assets`, 'r', SLUG);
            expect(readFileSync(join(room, 'index.html'), 'utf8')).toContain('class="show-link lobby-link" href="lobby/"');
            expect(existsSync(join(room, 'lobby', 'index.html'))).toBe(true);

            const art = join(fixture, `.${target}-assets`, 'multiplayer', 'art');
            if (target === 'beta') {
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
            } else {
                expect(existsSync(art)).toBe(false);
            }
        } finally {
            rmSync(fixture, { recursive: true, force: true });
        }
    });
});
