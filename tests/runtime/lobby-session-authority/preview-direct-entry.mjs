// The private test tunnel accepts share links without exposing a code form.
import { betaFetch } from '../../../hangout-worker/src/beta-entry.mjs';
import { betaSession, equalInvite } from '../../../hangout-worker/src/beta-auth.mjs';

const accessPath = /^\/join\/([a-f0-9]{64})\/?$/;
const entryScriptPath = '/join/preview-entry.js';
const entryStylePath = '/join/preview-entry.css';
const webJoinAssets = new Set([
    'index.html', 'style.css', 'app.js', 'audio.js', 'config.js', 'crypto.js',
    'game-offer.js', 'mailbox.js', 'policy.js', 'prejoin.js', 'session.js'
].map(file => '/join/' + file));
const entryStyle = `
    :root { color-scheme: dark; font: 16px/1.5 system-ui, sans-serif; background: #0d1011; color: #eeeeda }
    * { box-sizing: border-box }
    body { margin: 0; min-height: 100vh; min-height: 100dvh; display: grid; align-items: center; padding: 24px 16px }
    main { width: min(100%, 30rem); margin-inline: auto; padding: clamp(22px, 6vw, 42px); border: 1px solid #46513e; border-radius: 14px; background: #141819 }
    header { display: flex; align-items: center; gap: 10px; margin-bottom: 20px; letter-spacing: .04em; color: #a1aaa2 }
    header span { display: grid; place-items: center; width: 36px; height: 36px; border-radius: 5px; background: #d1fa78; color: #142014; font: 700 24px/1 ui-monospace, monospace }
    h1 { margin: 0 0 8px; font-size: clamp(28px, 7vw, 42px); line-height: 1.15; letter-spacing: -.035em }
    p { margin: 0; color: #a1aaa2 }
    button { width: 100%; min-height: 48px; margin-top: 22px; padding: 10px 14px; border: 1px solid #d1fa78; border-radius: 6px; background: #d1fa78; color: #142014; font: 700 16px/1.35 system-ui, sans-serif; cursor: pointer }
    button:focus-visible { outline: 2px solid #d1fa78; outline-offset: 4px }
    button:disabled { opacity: .65; cursor: wait }
    [data-join-status]:not(:empty), noscript p { margin-top: 14px; color: #e5c181; overflow-wrap: anywhere }
`;

function invitePage(available) {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Join Hang Out</title>
<link rel="stylesheet" href="${entryStylePath}">${available ? `<script src="${entryScriptPath}" defer></script>` : ''}
</head><body><main><header><span aria-hidden="true">#</span>Private preview</header>
${available ? `<h1>Join Hang Out</h1><p>Pick a nickname to chat and start a room with friends.</p>
<button type="button" data-join-preview hidden>Choose a nickname and join</button>
<p role="status" data-join-status></p>
<noscript><p>Turn on JavaScript in your browser to join Hang Out.</p></noscript>` :
        `<h1>Invite unavailable</h1><p>Open the full Hang Out preview link from your host. If it still won’t open, ask your host for a current link.</p>`}
</main></body></html>`;
}
const entryScript = `
'use strict';
const join = document.querySelector('[data-join-preview]');
const status = document.querySelector('[data-join-status]');
join.hidden = false;
join.addEventListener('click', async () => {
    join.disabled = true;
    status.textContent = 'Opening Hang Out…';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
        const response = await fetch(location.pathname + location.search, {
            method: 'POST', credentials: 'same-origin', cache: 'no-store',
            signal: controller.signal
        });
        const result = await response.json();
        if (!response.ok) {
            status.textContent = result.message || 'Couldn’t open Hang Out. Try again.';
            return;
        }
        const session = await fetch('/beta/state', {
            cache: 'no-store', credentials: 'same-origin', signal: controller.signal
        });
        if (!session.ok) {
            status.textContent = 'This browser couldn’t keep your guest session. Open the full link in a browser tab outside your messaging app. If you’re already there, allow cookies for this site and try again.';
            return;
        }
        location.replace(result.next);
    } catch {
        status.textContent = 'Couldn’t connect. Tap the button to try again.';
    } finally {
        clearTimeout(timer);
        join.disabled = false;
    }
});
`;
const safeHeaders = () => new Headers({
    'Cache-Control': 'no-store',
    'Content-Type': 'text/plain; charset=utf-8',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow'
});

function inviteResponse(request, headers, available) {
    headers.set('Content-Type', 'text/html; charset=utf-8');
    headers.set('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    return new Response(request.method === 'HEAD' ? null : invitePage(available), { status: available ? 200 : 404, headers });
}

export async function previewDirectEntry(request, env, url) {
    if (url.pathname === entryScriptPath || url.pathname === entryStylePath) {
        const script = url.pathname === entryScriptPath;
        const headers = safeHeaders();
        headers.set('Content-Type', script ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8');
        headers.set('X-Content-Type-Options', 'nosniff');
        return ['GET', 'HEAD'].includes(request.method)
            ? new Response(request.method === 'HEAD' ? null : script ? entryScript : entryStyle, { headers })
            : new Response(null, { status: 405, headers });
    }
    const webJoinAsset = ['GET', 'HEAD'].includes(request.method) && webJoinAssets.has(url.pathname);
    if (url.pathname.startsWith('/join/') && url.pathname !== '/join/' && !webJoinAsset) {
        const token = accessPath.exec(url.pathname)?.[1];
        const headers = safeHeaders();
        if (!equalInvite(token, env.HANGOUT_BETA_INVITE_KEY)) {
            if (['GET', 'HEAD'].includes(request.method)) return inviteResponse(request, headers, false);
            return new Response('This Hang Out link is unavailable. Open the full demo link from your host.', { status: 404, headers });
        }
        // A link preview can fetch a GET before the recipient opens their browser.
        if (['GET', 'HEAD'].includes(request.method)) return inviteResponse(request, headers, true);
        if (request.method !== 'POST') return new Response(null, { status: 405, headers });
        if (request.headers.get('Origin') !== url.origin) return new Response(null, { status: 403, headers });
        headers.set('Content-Type', 'application/json; charset=utf-8');
        if (!await betaSession(request, env)) {
            const forwarded = new Headers(request.headers);
            forwarded.set('Origin', url.origin);
            forwarded.set('Content-Type', 'application/json');
            forwarded.delete('Content-Length');
            const admission = await betaFetch(new Request(new URL('/beta/unlock', url), {
                method: 'POST', headers: forwarded, body: JSON.stringify({ key: token })
            }), env);
            if (!admission.ok) {
                const message = admission.status === 429
                    ? 'Too many people have joined recently. Wait a while, then open the same link again.'
                    : 'Hang Out could not open right now. Reload this page to try again.';
                return new Response(JSON.stringify({ message }), { status: admission.status, headers });
            }
            const cookie = admission.headers.get('Set-Cookie');
            if (cookie) headers.append('Set-Cookie', cookie);
        }
        const room = url.searchParams.get('room'), ref = url.searchParams.get('room-ref');
        const roomLink = /^#[a-z0-9-]{2,30}$/.test(room || '') && /^[a-f0-9]{32}$/.test(ref || '');
        const destination = new URL('/r/45662413410ed051/lobby/', url);
        const brand = url.searchParams.get('via');
        if (brand === 'rad-dad' || brand === 'stalemate') destination.searchParams.set('via', brand);
        if (roomLink) destination.hash = new URLSearchParams({ room, ref }).toString();
        return new Response(JSON.stringify({ next: destination.pathname + destination.search + destination.hash }), { headers });
    }
    if (url.pathname === '/beta/unlock' && request.method === 'POST') {
        return new Response('Open the full demo link from your host.', { status: 404, headers: safeHeaders() });
    }
    const response = await betaFetch(request, env);
    const isStyle = url.pathname === '/beta/style.css';
    const isClient = url.pathname === '/beta/client.js';
    const isWelcome = ['/', '/beta', '/beta/'].includes(url.pathname);
    if (request.method !== 'GET' || !response.ok || !response.body || !(isStyle || isClient || isWelcome)) return response;
    const headers = new Headers(response.headers);
    headers.delete('Content-Length');
    const content = await response.text();
    const updated = isStyle ? content + '\n#login{display:none!important}\n' : isClient
        ? content.replace('A private invitation is required.', 'Open the full Hang Out demo link from your host.')
            .replace('Invitation accepted.', 'Ready to join.')
        : content.replace('STALEMATE / INVITATION ONLY', 'HANG OUT / PRIVATE PREVIEW')
            .replace('Checking your invitation…', 'Opening Hang Out…')
            .replace('<h2>You’re on the guest list.</h2>', '<h2>Join Hang Out</h2>')
            .replace(/<section id="login"[^>]*>[\s\S]*?<\/section>/,
                '<section id="login" hidden><form id="unlock"><input id="code" type="hidden"></form></section>');
    return new Response(updated, { status: response.status, headers });
}
