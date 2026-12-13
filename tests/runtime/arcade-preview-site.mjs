import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

const GAME_NIGHT = '/beta/?game-night=1&amp;via=stalemate';
const TYPES = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon',
    '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
    '.woff2': 'font/woff2', '.wasm': 'application/wasm'
};
const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff' };
const onlineAction = `<style>
    a.private-online { display: inline-flex; align-items: center; min-height: 44px; padding: .4em .8em;
        border: 1px solid currentColor; border-radius: .5em; font-weight: 700; text-decoration: none; }
</style>`;

function insertBefore(html, marker, content) {
    if (!html.includes(marker)) throw new Error('The private Game Night preview lost its insertion point.');
    return html.replace(marker, () => content + marker);
}

function previewHtml(name, html, radDad) {
    html = html.replace(/<script\b[^>]*data-goatcounter[^>]*>[\s\S]*?<\/script>/gi, '');
    // Exercise the authored links at their real size and location. Only the
    // destination changes, so the browser never needs a live room or account.
    const brand = radDad ? 'rad-dad' : 'stalemate';
    if (name === 'play/index.html' || name === 'index.html' && !radDad) {
        const home = name === 'index.html';
        const href = `href="https://stalemate-hangout-demo.jeffstory007.workers.dev/multiplayer/?via=${brand}${home ? '&amp;from=home' : ''}"`;
        if (html.split(href).length !== (home ? 3 : 2)) throw new Error('Unexpected branded Multiplayer destinations in ' + name);
        return html.replaceAll(href, `href="${radDad ? '/beta/?via=rad-dad' : GAME_NIGHT}"`);
    }
    if (radDad) return html;
    if (name === 'play/chess.html') return insertBefore(insertBefore(html, '</head>', onlineAction), '<p>Challenge the computer',
        `<p><a class="chess-hub private-online" href="${GAME_NIGHT}&amp;table=chess">Play chess online with a friend</a></p>`);
    return html;
}

// Keep the mirror in the loopback fixture. It serves only tracked public site files.
export function createArcadePreviewSite(root, { radDad = false } = {}) {
    const prefix = radDad ? '/site/rad-dad/' : '/site/';
    const files = radDad ? ['index.html', 'raddad.css', 'styles.css', 'live-video.js', 'script.js', 'show-state.js',
        'RadDad_Logo.jpg', 'raddad-festival-poster.jpg', 'wildflower-poster.jpg', 'assets/', 'play/']
        : ['index.html', 'styles.css', 'site-base.js', 'script.js', 'countdown.js', 'show-state.js', 'assets/', 'js/', 'play/', 'events/', 'tap/', 'qr/'];
    const names = new Set(execFileSync('git', ['ls-files', '-z', '--', ...files], { cwd: root, encoding: 'utf8' }).split('\0'));
    return async request => {
        if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed.', { status: 405, headers });
        const path = decodeURIComponent(new URL(request.url).pathname).slice(prefix.length);
        const name = !path || path.endsWith('/') ? path + 'index.html' : path;
        if (!names.has(name)) return new Response('Not found.', { status: 404, headers });
        const type = TYPES[extname(name)] || 'application/octet-stream';
        const file = await readFile(join(root, name));
        const body = type.startsWith('text/html') ? Buffer.from(previewHtml(name, file.toString('utf8'), radDad)) : file;
        const assetHeaders = { ...headers, 'Content-Type': type, 'Content-Length': String(body.length), 'Accept-Ranges': 'bytes' };
        const range = request.method === 'GET' && /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('Range') || '');
        if (range) {
            const start = Number(range[1]), end = range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
            if (start > end) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${body.length}` } });
            return new Response(body.subarray(start, end + 1), { status: 206, headers: {
                ...assetHeaders, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${body.length}`
            } });
        }
        return new Response(request.method === 'HEAD' ? null : body, { headers: assetHeaders });
    };
}
