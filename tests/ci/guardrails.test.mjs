import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkArtifact, lintAssets } from '../../scripts/check-release.mjs';
import playwright from '../../playwright.config.js';
import vitest from '../../vitest.config.js';

function fixture(t) {
    const dir = mkdtempSync(join(tmpdir(), 'band-check-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

test('a reviewed inventory still cannot admit private paths, extras, omissions or links', t => {
    const dir = fixture(t);
    const files = ['index.html', '404.html'];
    for (const name of files) writeFileSync(join(dir, name), '');
    checkArtifact(dir, files);
    for (const path of ['qr/.env', 'play/Tests/x.js', 'assets/a.bak', 'qr/package.json', 'AGENTS.md']) {
        assert.throws(() => checkArtifact(dir, [...files, path]), /Forbidden/);
    }
    assert.throws(() => checkArtifact(dir, [...files, 'missing.js']), /Missing files/);
    assert.throws(() => checkArtifact(dir, [...files, files[0]]), /Duplicate/);
    writeFileSync(join(dir, 'extra.js'), '');
    assert.throws(() => checkArtifact(dir, files), /Unexpected file/);
    symlinkSync(dir, join(dir, 'mirror'), 'junction');
    assert.throws(() => checkArtifact(dir, [...files, 'extra.js', 'mirror/index.html']), /link or special file/);
});

test('QR and home must identify the same bytes even through relative paths', t => {
    const dir = fixture(t);
    mkdirSync(join(dir, 'qr'));
    writeFileSync(join(dir, 'styles.css'), '');
    const page = join(dir, 'qr/index.html');
    writeFileSync(page, '<link href="../styles.css?v=e3b0c44298fc1c14"><script src="https://example.org/app.js?v=x"></script>');
    lintAssets(dir, 'qr/index.html');
    writeFileSync(join(dir, 'styles.css'), 'abc');
    assert.throws(() => lintAssets(dir, 'qr/index.html'), /styles.css\?v=ba7816bf8f01cfea/);
    writeFileSync(page, '<link href="../styles.css">');
    assert.throws(() => lintAssets(dir, 'qr/index.html'), /styles.css\?v=/);
    writeFileSync(page, '<script defer src="../bundle.js?v=stale"></script>');
    assert.throws(() => lintAssets(dir, 'qr/index.html'), /ENOENT/);
});

test('neither suite can silently select focused tests', () => {
    assert.equal(playwright.forbidOnly, true);
    assert.equal(vitest.test.allowOnly, false);
});

test('all locked parse5 copies include the GHSA-wp8c-jm64-5g84 fix', async () => {
    const { readFile } = await import('node:fs/promises');
    const { packages } = JSON.parse(await readFile(new URL('../../package-lock.json', import.meta.url), 'utf8'));
    const copies = Object.entries(packages).filter(([path]) => /(^|\/)node_modules\/parse5$/.test(path));
    assert.ok(copies.length, 'expected a locked HTML parser');
    for (const [path, { version }] of copies) {
        assert.match(version, /^\d+\.\d+\.\d+$/);
        const [major, minor, patch] = version.split('.').map(Number);
        assert.ok(major > 8 || (major === 8 && (minor > 1 || (minor === 1 && patch >= 1))),
            path + ' needs parse5 8.1.1 or newer, got ' + version);
    }
});
