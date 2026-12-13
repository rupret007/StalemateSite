// @vitest-environment node
// The hangout room must stay hidden: nothing public links to it, it asks not to be indexed,
// robots disallows its prefix, and no preview key is committed.
import { readFileSync, readdirSync, statSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = join(fileURLToPath(new URL('../..', import.meta.url)));
const SLUG = '45662413410ed051';
const ROOM = join(repoRoot, 'r', SLUG);
const SKIP = new Set(['node_modules', '.git', 'tests', 'r', 'dist', 'playwright-report', 'test-results', 'live-results', 'hangout-worker', 'pr-assets', '.pilot-assets', '.beta-assets', '.local', '.wrangler']);

function walk(root, dir = root, out = []) {
    for (const name of readdirSync(dir)) {
        if (SKIP.has(name) && dir === root) continue;
        if (name === 'node_modules') continue;
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(root, full, out);
        else if (/\.(html|js|cjs|mjs|css|json|xml|txt|webmanifest|svg|md)$/.test(name)) out.push(full);
    }
    return out;
}

describe('hidden hangout room', () => {
    const publicFiles = walk(repoRoot).filter((f) => !f.endsWith('package-lock.json'));

    it('is not linked or named from any public page, script, style or nav', () => {
        expect(publicFiles.length).toBeGreaterThan(5);
        for (const file of publicFiles) {
            const rel = relative(repoRoot, file);
            if (rel === 'robots.txt' || rel === 'scripts/package-pages.cjs' || rel === 'scripts/hangout-relay-dev.mjs') continue;
            if (rel === 'scripts/preview-hangout.cjs' || rel === 'hangout-internal/HANGOUT_IRC_PREVIEW.md') continue;
            const text = readFileSync(file, 'utf8');
            expect(text, rel).not.toContain(SLUG);
            expect(text, rel).not.toMatch(/href=["'][^"']*\/?r\/[0-9a-f]{8,}/i);
            expect(text, rel).not.toMatch(/hang ?out room|data-hangout/i);
        }
    });

    it('ignores generated root live results while still scanning public files', () => {
        const root = mkdtempSync(join(tmpdir(), 'hangout-hidden-'));
        try {
            const reports = join(root, 'live-results');
            mkdirSync(reports);
            writeFileSync(join(reports, 'route-report.json'), JSON.stringify({ route: '/r/' + SLUG }));
            const page = join(root, 'index.html');
            writeFileSync(page, '<h1>Stalemate</h1>');
            expect(walk(root)).toEqual([page]);
            const ignore = readFileSync(join(repoRoot, '.gitignore'), 'utf8');
            expect(ignore).toMatch(/^\/?live-results\/$/m);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it('robots.txt disallows the /r/ prefix without naming the room', () => {
        const robots = readFileSync(join(repoRoot, 'robots.txt'), 'utf8');
        expect(robots).toMatch(/^User-agent: \*$/m);
        expect(robots).toMatch(/^Disallow: \/r\/$/m);
        expect(robots).not.toContain(SLUG);
        expect(robots).toMatch(/Sitemap:/);
    });

    it.each(['index.html', 'lobby/index.html', 'admin/index.html', 'terms/index.html'])('%s says noindex, nofollow and sends no referrer', (page) => {
        const source = page === 'terms/index.html'
            ? join(repoRoot, 'hangout-worker', 'templates', 'terms.html') : join(ROOM, page);
        const html = readFileSync(source, 'utf8');
        expect(html).toMatch(/<meta name="robots" content="[^"]*noindex[^"]*nofollow[^"]*">/);
        expect(html).toMatch(/<meta name="googlebot" content="noindex, nofollow">/);
        expect(html).toMatch(/<meta name="referrer" content="no-referrer">/);
        expect(html).not.toMatch(/og:|twitter:|canonical/);
    });

    it('never commits a preview key or a relay secret', () => {
        const roomFiles = (dir) => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? roomFiles(join(dir, n)) : [join(dir, n)]));
        for (const file of [...roomFiles(ROOM), join(repoRoot, 'hangout-worker', 'templates', 'terms.html')]) {
            const name = relative(ROOM, file);
            const text = readFileSync(file, 'utf8');
            expect(text, name).not.toMatch(/preview=[A-Za-z0-9_-]{8,}/);
            expect(text, name).not.toMatch(/HANGOUT_PREVIEW_KEY\s*=/);
        }
        const toml = readFileSync(join(repoRoot, 'hangout-worker/wrangler.toml'), 'utf8');
        expect(toml).not.toMatch(/HANGOUT_PREVIEW_KEY\s*=/);
        const match = toml.match(/^compatibility_date = "(\d{4}-\d{2}-\d{2})"/m);
        expect(match).not.toBeNull();
        expect(Date.parse(`${match[1]}T12:00:00Z`)).toBeLessThanOrEqual(Date.now());
    });

    it('ships robots.txt and the room directory in the Pages package', () => {
        const script = readFileSync(join(repoRoot, 'scripts/package-pages.cjs'), 'utf8');
        expect(script).toContain("'robots.txt'");
        expect(script).toMatch(/copyHangoutRoomRuntime|HANGOUT_ROOM_FILES|const HANGOUT_ROOM/);
        expect(existsSync(join(repoRoot, 'r', 'index.html'))).toBe(false);
        expect(script).not.toContain(SLUG);
        expect(script).not.toMatch(/preview=[A-Za-z0-9_-]{8,}/);
    });

    it('never puts the preview key in relay WebSocket URLs or copied invite links', () => {
        const roomJs = readFileSync(join(ROOM, 'room.js'), 'utf8');
        const wsUrlBlock = roomJs.match(/function connect\(\)[\s\S]*?ws\.onclose/m)?.[0] || '';
        expect(wsUrlBlock, 'relay WebSocket URL').not.toMatch(/preview=/);
        expect(wsUrlBlock, 'relay WebSocket URL').toMatch(/\/room\?room=\$\{app\.roomId\}/);
        const startBlock = roomJs.match(/async function start\(\)[\s\S]*?ui\.copy\.addEventListener/)?.[0] || '';
        expect(startBlock, 'start gate').toMatch(/!previewKey && !invite/);
        const copyBlock = roomJs.match(/ui\.copy\.addEventListener[\s\S]*?\}\);/)?.[0] || '';
        expect(copyBlock, 'copy invite handler').toContain("searchParams.delete('preview')");
        expect(copyBlock, 'copy invite handler').not.toMatch(/preview=/);
        expect(copyBlock, 'copy invite handler').not.toMatch(/searchParams\.(set|append)\(['"]preview/);
        expect(roomJs, 'invite relay token').toMatch(/frag\.get\(['"]a['"]\)/);
    });
});
