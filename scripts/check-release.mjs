import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'parse5';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = 'dist';
const packageOnly = new Set(/** @type {string[]} */ (['.nojekyll', 'join/_headers']));

// Validate actual build output, independent of the copier. Never follow links.
/** @param {string} dir @param {string[]} manifest */
export function checkArtifact(dir, manifest) {
    const expected = new Set(manifest);
    assert(expected.size === manifest.length && expected.has('index.html') && expected.has('404.html'),
        'Duplicate or incomplete public manifest');
    const folders = new Set();
    for (const name of expected) {
        const parts = name.split('/');
        for (const part of parts) {
            assert(/^[a-z0-9_+-][a-z0-9_+.-]*$/i.test(part) &&
                !/^(docs|tests?|scripts|tools|hangout-internal|hangout-worker|node_modules|private|worker|pr-assets|gpt|backup.*|dist|preview-dist|admin|_headers)$/i.test(part),
                'Forbidden public path ' + name);
        }
        assert(!/(?:~|\.(?:bak|backup|orig|old|tmp|swp|sql|log|zip|ini|env|toml|ya?ml|pem|key)|(?:^|\/)(?:package(?:-lock)?\.json|(?:[\w-]+\.)?config\.[\w.]+|AGENTS\.md|tsconfig\.json))$/i.test(name) || name === 'join/config.js',
            'Forbidden public file ' + name);
        while (parts.length > 1) {
            parts.pop();
            folders.add(parts.join('/'));
        }
    }
    /** @param {string} relative */
    function visit(relative) {
        const here = join(dir, relative);
        assert(lstatSync(here).isDirectory(), 'Expected real package directory ' + relative);
        for (const entry of readdirSync(here, { withFileTypes: true })) {
            const name = relative ? relative + '/' + entry.name : entry.name;
            if (entry.isDirectory() && folders.has(name)) visit(name);
            else {
                assert(entry.isFile(), 'Unexpected directory, link or special file ' + name);
                assert(packageOnly.has(name) || expected.delete(name), 'Unexpected file ' + name);
            }
        }
    }
    visit('');
    assert.equal(expected.size, 0, 'Missing files ' + [...expected].join(', '));
}

/** @param {string} dir @param {string} page */
export function lintAssets(dir, page) {
    const markup = readFileSync(join(dir, page), 'utf8');
    const base = new URL(page, 'https://fixture.invalid/');
    /** @param {string} ref */
    function check(ref) {
        const url = new URL(ref, base);
        if (url.origin !== base.origin || !/\.(css|m?js)$/i.test(url.pathname)) return;
        const versions = url.searchParams.getAll('v');
        if (!versions.length && ['/site-base.js', '/countdown.js', '/js/count.js', '/js/track.js', '/js/site-track.js'].includes(url.pathname)) return;
        const path = decodeURIComponent(url.pathname).slice(1);
        assert(!path.split(/[\\/]/).includes('..') && !path.includes(':'), 'Invalid asset path');
        const hash = createHash('sha256').update(readFileSync(join(dir, path))).digest('hex').slice(0, 16);
        assert(versions.length === 1 && versions[0] === hash, page + ' needs ' + path + '?v=' + hash);
    }
    /** @param {import('parse5').DefaultTreeAdapterMap['node']} node */
    function walk(node) {
        if ('attrs' in node && (node.tagName === 'script' || node.tagName === 'link')) {
            for (const attr of node.attrs) {
                if (attr.name === 'src' || attr.name === 'href') check(attr.value);
            }
        }
        if ('childNodes' in node) node.childNodes.forEach(walk);
    }
    walk(parse(markup));
    // The nested error page sets its base URL before attaching the stylesheet.
    if (page === '404.html') {
        for (const [, ref] of markup.matchAll(/stylesheet\.href\s*=\s*['"]([^'"]+)['"]/g)) check(ref);
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    if (process.argv[2] === 'lint') {
        for (const page of ['index.html', 'qr/index.html', '404.html']) lintAssets(root, page);
    } else if (process.argv[2] === 'artifact') {
        checkArtifact(join(root, output), readFileSync(join(root, 'scripts/public-files.list'), 'utf8').trim().split(/\r?\n/));
    } else throw new Error('Expected lint or artifact');
}
