export const SOLO_PREVIEW_MOUNTS = Object.freeze({ stalemate: '/StalemateSite/', 'rad-dad': '/RadDadSite/' });

const SOLO_DOCUMENTS = new Set([
    'TurdAnoid', 'chess', 'crapeights', 'turdjack',
    'turdomania', 'turdrummy', 'turdrush', 'turdspades', 'turdtris'
]);

const SOLO_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'";
const ANALYTICS = /<script\b(?=[^>]*(?:\bdata-goatcounter\b|\bsrc=['"](?:\.\.\/js\/track\.js|stalemate\/play-track\.js)['"]))[^>]*>[\s\S]*?<\/script>/gi;

export function soloPreviewBrand(pathname) {
    return Object.keys(SOLO_PREVIEW_MOUNTS).find(brand => {
        const mount = SOLO_PREVIEW_MOUNTS[brand];
        return pathname === mount.slice(0, -1) || pathname.startsWith(mount);
    });
}

export function soloPreviewDocument(pathname, brand) {
    const play = SOLO_PREVIEW_MOUNTS[brand] + 'play/';
    return pathname.startsWith(play) && SOLO_DOCUMENTS.has(pathname.slice(play.length).replace(/\.html$/, ''));
}

function audioRange(bytes, requestRange, headers) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(requestRange);
    const length = bytes.length;
    const start = match?.[1] ? Number(match[1]) : Math.max(0, length - Number(match?.[2]));
    const end = match?.[1] && match[2] ? Math.min(length - 1, Number(match[2])) : length - 1;
    headers.delete('Content-Encoding');
    if (!match || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= length
        || (!match[1] && (!match[2] || !Number.isSafeInteger(Number(match[2]))))) {
        headers.set('Content-Length', '0');
        headers.set('Content-Range', 'bytes */' + length);
        return new Response(null, { status: 416, headers });
    }
    headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + length);
    headers.set('Content-Length', String(end - start + 1));
    return new Response(bytes.subarray(start, end + 1), { status: 206, headers });
}

export async function serveDemoSoloPreview(request, assetBinding, baselineHeaders) {
    const asset = await assetBinding.fetch(request);
    const headers = new Headers(asset.headers);
    for (const [name, value] of Object.entries(baselineHeaders)) headers.set(name, value);
    headers.set('Content-Security-Policy', SOLO_CSP);
    headers.set('Permissions-Policy', 'camera=(), geolocation=(), microphone=()');
    const type = headers.get('Content-Type') || '';
    let body = request.method === 'HEAD' ? null : asset.body;
    if (asset.ok && type.includes('text/html')) {
        // Keep the reviewed game markup and its own CSP. Do not count preview visits as live band traffic.
        headers.delete('Content-Length');
        headers.delete('Content-Encoding');
        headers.delete('ETag');
        if (body) body = (await asset.text()).replace(ANALYTICS, '');
    }
    if (asset.ok && (type.startsWith('audio/') || /\.m4a$/i.test(new URL(request.url).pathname))) {
        headers.set('Accept-Ranges', 'bytes');
        const range = request.headers.get('Range');
        // Workers Static Assets may return the complete audio file. Safari needs a real byte-range response.
        if (body && asset.status === 200 && range) return audioRange(new Uint8Array(await asset.arrayBuffer()), range, headers);
    }
    return new Response(body, { status: asset.status, headers });
}
