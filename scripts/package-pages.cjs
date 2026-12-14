'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

const FILES = [
    '.nojekyll',
    '404.html',
    'index.html',
    'robots.txt',
    'sitemap.xml',
    'countdown.js',
    'script.js',
    'show-state.js',
    'site-base.js',
    'js/count.js',
    'js/count.LICENSE',
    'js/count.PROVENANCE.json',
    'js/track.js',
    'js/site-track.js',
    'js/music-preference.js',
    'js/site-player.js',
    'js/karaoke-engine.js',
    'js/karaoke.js',
    'assets/karaoke/andrea.json',
    'js/contact-mail.js',
    'js/contact-form.js',
    'styles.css',
    'assets/favicon.svg',
    'assets/games/turdanoid.webp',
    'assets/games/turdomania.webp',
    'assets/icon-facebook.svg',
    'assets/icon-instagram.svg',
    'assets/icon-youtube.svg',
    'assets/grain.svg',
    'assets/hero-stage.svg',
    'assets/manic-poster.jpg',
    'assets/manic.mp4',
    'assets/mark.svg',
    'assets/og.png',
    'assets/og.svg',
    'assets/table-art/felt-noise.svg',
    'assets/table-art/felt-weave.webp',
    'assets/torn.svg'
];

function emptyDir(dir) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
}

function copyFile(relativePath) {
    const from = path.join(ROOT, relativePath);
    const to = path.join(DIST, relativePath);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
}

const HANGOUT_RUNTIME = /\.(html|css|js|webp|png|jpe?g|gif|svg|woff2?|ttf|otf|ico)$/i;
const HANGOUT_BACKGROUND_RUNTIME = [
    'track-processors.mjs',
    'selfie_segmenter.tflite',
    'wasm/vision_wasm_internal.js',
    'wasm/vision_wasm_internal.wasm',
    'bg/checkerboard.png',
    'bg/stripes.png',
    'bg/stage.png',
    'bg/blue.png',
    'LICENSE-livekit-track-processors',
    'LICENSE-mediapipe',
    'NOTICE.md',
    'PROVENANCE.json'
];

function copyHangoutRoomRuntime() {
    const rRoot = path.join(ROOT, 'r');
    if (!fs.existsSync(rRoot)) return;
    for (const slug of fs.readdirSync(rRoot, { withFileTypes: true })) {
        if (!slug.isDirectory()) continue;
        const roomDir = path.join(rRoot, slug.name);
        for (const ent of fs.readdirSync(roomDir, { withFileTypes: true })) {
            if (!ent.isFile() || /\.md$/i.test(ent.name) || !HANGOUT_RUNTIME.test(ent.name)) continue;
            copyFile(path.join('r', slug.name, ent.name));
        }
        // Keep old help bookmarks working without shipping the Worker policy template.
        if (fs.existsSync(path.join(roomDir, 'terms', 'index.html'))) {
            const helpUrl = 'https://stalemate-hangout-demo.jeffstory007.workers.dev/beta/privacy?via=stalemate';
            const legacyHelp = path.join(DIST, 'r', slug.name, 'terms', 'index.html');
            fs.mkdirSync(path.dirname(legacyHelp), { recursive: true });
            fs.writeFileSync(legacyHelp, `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer">
<meta http-equiv="refresh" content="0; url=${helpUrl}"><title>House rules · Hang Out</title></head>
<body><main><h1>House rules</h1><p><a href="${helpUrl}">House rules &amp; reporting</a></p></main></body></html>
`);
        }
        // Public room backgrounds load these assets on demand. The nested lobby remains Worker-only.
        if (fs.existsSync(path.join(roomDir, 'fx', 'track-processors.mjs'))) {
            for (const relativePath of HANGOUT_BACKGROUND_RUNTIME) {
                copyFile(path.join('r', slug.name, 'fx', relativePath));
            }
        }
    }
}

const DIRS = ['play', 'qr', 'tap', 'events', 'join'];
// Internal notes stay in the repository and out of the Pages artifact. GitHub
// still reports Pages source.path as "/" for this workflow build, so a new
// file under docs/ would look published. Do not add these directories here.
const UNPUBLISHED = ['docs', 'hangout-internal', 'tests', 'hangout-worker', 'tools', ['node', 'modules'].join('_')];
for (const relativePath of [...FILES, ...DIRS]) {
    const top = relativePath.split('/')[0];
    if (UNPUBLISHED.includes(top)) throw new Error(`Refusing to publish ${relativePath}`);
}

// An instrumental can be supplied later without adding it to the repository.
const instrumental = 'assets/karaoke/andrea-instrumental.m4a';
if (fs.existsSync(path.join(ROOT, instrumental))) FILES.push(instrumental);

emptyDir(DIST);
for (const relativePath of FILES) {
    copyFile(relativePath);
}
if (FILES.includes(instrumental)) {
    const homepage = path.join(DIST, 'index.html');
    fs.writeFileSync(homepage, fs.readFileSync(homepage, 'utf8').replace('data-instrumental-present="false"', 'data-instrumental-present="true"'));
}
copyHangoutRoomRuntime();
for (const dir of DIRS) {
    fs.cpSync(path.join(ROOT, dir), path.join(DIST, dir), { recursive: true });
}

process.stdout.write(`Packaged ${FILES.length} GitHub Pages files into dist/\n`);
