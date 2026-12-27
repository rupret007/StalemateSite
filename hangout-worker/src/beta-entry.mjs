import { validGameNightPassHash, validGameNightTableId } from './game-night-pass.mjs';
// Invitation-only real visitor beta. Never imports the pilot's role selector or synthetic emails.
import worker, { HangoutLobby, HangoutRoom, HangoutQuota, HangoutTurnBudget } from './index.mjs';
import { accountId, accessConfigured, hmacKeyOk, ipHash, newDeviceId, openDemoStaffConfigured, signDevice, verifyDevice } from './auth.mjs';
import { HOST, REHEARSAL, hostRequest, roomJoin, rehearsalConfigured } from './rehearsal.mjs';
import { adminGate, ownerGate } from './lobby-do.mjs';
import { previewKeyOk } from './core.mjs';
import { BETA_TTL, BETA_COOKIE, BETA_IDENTITY_COOKIE, GAME_GUEST_COOKIE, gameGuestCookieName, betaGameGuestAssetSession, BetaSessionUnavailable, equalInvite, isDemoInvite, verifyDemoInvite, signBeta, readBeta, betaCookie, betaSession, readBetaBody } from './beta-auth.mjs';
import { registryRequest } from './beta-session-client.mjs';
import { betaHealth } from './beta-ops.mjs';
import { entryReturn, entrySitesFromConfig, entrySourceFromParams, gameNightEntry } from '../../r/45662413410ed051/entry-sites.mjs';
import { GAME_NIGHT_LOBBY_ORDER, gameNightDescriptions, gameNightLabels, multiplayerCover } from './arcade-lobby-metadata.mjs';
import { lobbyParticipationMode, participationConfigurationValid } from './lobby-participation.mjs';
import { incidentSourceConfigurationValid } from './lobby-incident-sources.mjs';
import { publicBetaHelp } from './beta-public-help.mjs';
import { arcadeEnabled, arcadeGame, arcadePath, arcadeRoomRequest } from './arcade-transport.mjs';
import { mediaEnabled, mediaPath } from './game-night-media.mjs';
import { GAME_GUEST_PATH, GAME_INVITATION_PATH, GAME_INVITE_UNAVAILABLE, gameGuestEnabled, gameNightEnabled, gameGuestScope, gameGuestSessionRef } from './game-night-invitations.mjs';
import { GAME_ROOM_GRANT_PATH, gameRoomGrantsEnabled } from './game-night-room-grant-routes.mjs';
import { validRoomGrantValue } from './game-night-room-grants.mjs';
import { issueJamCameraTurn, TURN_TTL } from './turn.mjs';
import { hangoutTurnServiceEnabled } from './turn-config.mjs';
import { SOLO_PREVIEW_MOUNTS, serveDemoSoloPreview, soloPreviewBrand, soloPreviewDocument } from './demo-solo-preview.mjs';
export { BetaSessions } from './beta-sessions.mjs';
export { HangoutLobby, HangoutRoom, HangoutQuota, HangoutTurnBudget };

const ROOT = '/r/45662413410ed051/';
const LOBBY_PAGE = `${ROOT}lobby/`;
const ADMIN_PATH = `${ROOT}admin`;
const ADMIN_PAGES = new Set([ADMIN_PATH, `${ADMIN_PATH}/`, `${ADMIN_PATH}/index.html`]);
const ADMIN_ASSETS = new Set([...ADMIN_PAGES, `${ADMIN_PATH}/admin.css`, `${ADMIN_PATH}/admin.js`]);
const GAME_GUEST_QUERY = '?game-guest=1';
const scopedGuestQuery = tableId => GAME_GUEST_QUERY + (tableId ? '&table=' + tableId : '');
const CSP = "default-src 'self'; script-src 'self' https://challenges.cloudflare.com https://www.youtube.com https://www.gstatic.com; style-src 'self' 'unsafe-inline'; frame-src https://challenges.cloudflare.com https://www.youtube.com https://www.youtube-nocookie.com; connect-src 'self' wss: https://challenges.cloudflare.com https://www.youtube.com https://*.googlevideo.com; img-src 'self' data: blob: https://i.ytimg.com; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const WEB_JOIN_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' https://webjam-turn-credentials.jeffstory007.workers.dev; media-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const LOBBY_ENTRANCE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Private invitation required · Hang Out</title>
<link rel="stylesheet" href="/beta/style.css">
</head>
<body>
<main>
<h1>Enter Hang Out</h1>
<p>Use your private invitation to enter the community or return to a saved lobby bookmark.</p>
<p><a class="button" href="/beta/">Enter invitation</a></p>
<p>Camera and microphone stay off.</p>
</main>
</body>
</html>`;
const REHEARSAL_ENTRY = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Start a Jam · Hang Out</title><link rel="stylesheet" href="/beta/style.css"></head>
<body><main><h1>Start a Jam</h1>
<p>Enter Hang Out, choose Jam, then tap Join music.</p>
<a class="button" href="/">Open Hang Out</a></main></body></html>`;
const REHEARSAL_PAGE = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Room music · Hang Out</title>
<link rel="stylesheet" href="/beta/style.css">
<script defer src="/r/45662413410ed051/lobby/rehearsal.js"></script></head>
<body><main><p class="eyebrow">JAMULUS</p><h1>Room music</h1>
<p>Use headphones. Keep the Jam tab open while you play. Everyone in this Jam can hear you when you turn on your microphone.</p>
<p id="status" role="status">Your microphone is off.</p>
<button id="start" type="button">Join music</button>
<p class="muted">Close this tab to go back to your Jam room.</p></main></body></html>`;
const WEB_JOIN_ENTRANCE = openDemo => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Enter Hang Out to join WebJam</title>
<link rel="stylesheet" href="/beta/style.css">
</head>
<body>
<main>
<h1>Enter Hang Out to join WebJam</h1>
<p>${openDemo ? 'Open Hang Out in a new tab to connect as a guest.' : 'Open the full Hang Out invitation link your host sent you.'}</p>
<p><a href="/beta/" target="_blank" rel="noopener noreferrer">${openDemo ? 'Open Hang Out in a new tab' : 'Check my Hang Out access'}</a></p>
<p>After Hang Out opens, return to this tab and reload to join the music session.</p>
</main>
</body>
</html>`;
const WEBJAM_GUEST_PATH = '/beta/game-night/webjam-guest';
const GAME_GUEST_ENTRANCE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Game Night invitation</title><link rel="stylesheet" href="/beta/style.css"><script type="module" src="${GAME_GUEST_PATH}.js"></script></head>
<body><main class="game-invitation"><p class="eyebrow">PRIVATE GAME NIGHT</p><h1 data-guest-game>Game Night</h1>
<p class="lede" data-guest-inviter hidden></p><p id="guest-invitation-status" data-guest-status role="status">Checking your invitation…</p>
<section data-guest-invite aria-label="Accept the invitation" hidden>
<p class="muted" data-guest-expiry hidden>Invite expires <time></time>.</p>
<p id="guest-agreement">By joining, you confirm you’re 13+ and agree to the house rules.</p>
<button type="button" aria-describedby="guest-agreement" data-guest-join>Join game</button>
<p class="muted">Camera and microphone stay off. <a href="/beta/privacy" target="_blank" rel="noopener">Read the house rules</a></p>
</section><button type="button" data-guest-retry hidden>Try again</button><button type="button" data-guest-fresh hidden>Ask the host for a fresh link</button></main></body></html>`;
const GAME_GUEST_STYLE = `
.game-invitation h1 { font-size: clamp(2.6rem, 9vw, 4.5rem); }
.game-invitation section { max-width: 32rem; }
.game-invitation section p:first-child { margin-top: 0; }
.game-invitation section p:last-child { margin-bottom: 0; }
.game-invitation [data-guest-join], .game-invitation [data-guest-fresh] { width: 100%; min-height: 48px; }
.game-invitation [data-guest-status]:empty { display: none; }
`;
const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': CSP };
const reply = (body, status = 200, type = 'text/plain; charset=utf-8', extra = {}) => new Response(body, { status, headers: { ...headers, 'Content-Type': type, ...extra } });
const json = (body, status = 200, extra = {}) => reply(JSON.stringify(body), status, 'application/json; charset=utf-8', extra);
const redirect = (where, extra = {}) => reply(null, 303, 'text/plain', { Location: where, ...extra });
const sameOrigin = (request) => request.headers.get('Origin') === new URL(request.url).origin;
const openGuestDemo = env => env.HANGOUT_OPEN_GUEST_DEMO === '1';

export function betaConfigured(env) {
    return participationConfigurationValid(env) && incidentSourceConfigurationValid(env) && env.HANGOUT_BETA_MODE === 'protected' && hmacKeyOk(env.HANGOUT_HMAC_KEY) && (openGuestDemo(env) || hmacKeyOk(env.HANGOUT_BETA_INVITE_KEY)) &&
        previewKeyOk(env.HANGOUT_PREVIEW_KEY, env.HANGOUT_PREVIEW_KEY) && env.ASSETS && env.LOBBY && env.QUOTA && env.ROOMS
        && (!env.HANGOUT_SESSION_AUTHORITY ? env.BETA_SESSIONS : env.HANGOUT_SESSION_AUTHORITY === 'lobby-v1');
}
export function betaAccessConfigured(env) {
    return accessConfigured(env) && accessConfigured({ ...env, HANGOUT_ACCESS_AUD: env.HANGOUT_OWNER_ACCESS_AUD }) && env.HANGOUT_ACCESS_AUD !== env.HANGOUT_OWNER_ACCESS_AUD;
}
const matchingStaff = (session, identity) => session.identity?.kind === 'staff'
    && session.identity.email === identity.email && session.identity.role === identity.role;

const SHELL = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Stalemate · Private community beta</title><link rel="stylesheet" href="/beta/style.css"><script defer src="/beta/client.js"></script></head><body><main><p class="eyebrow">STALEMATE / INVITATION ONLY</p><h1>Hang Out<span aria-hidden="true">_</span></h1><p class="lede">Pick a nick. Find your people.<br>Make something together.</p><p id="status" role="status">Checking your invitation…</p><div class="recovery-actions"><button id="retry" type="button" hidden>Try again</button><button id="retry-leave" type="button" hidden>Retry leaving</button></div><section id="login" hidden><h2>Your private invitation</h2><p>Open the invitation you received, or enter its code here.</p><form id="unlock"><label>Invitation code<input id="code" type="password" autocomplete="off" required></label><p id="code-error" role="status" hidden></p><button>Enter the community ↗</button></form></section><section id="inside" hidden><h2>You’re on the guest list.</h2><p id="identity"></p><a class="button" href="${ROOT}lobby/">Choose a nickname and join ↗</a><p id="band-games" hidden><a id="band-game-night" class="button secondary" href="${ROOT}lobby/">Enter Game Night ↗</a></p><div class="options"><a id="owner" href="/lobby-owner/login">Verify your email to keep a room</a><a id="staff" href="/lobby-admin/login">Moderator sign-in</a><a id="moderation" href="${ROOT}admin/" hidden>Open moderation panel</a></div><p class="muted">Guest chat needs no account. Email verification is optional and lets you recover your registered rooms on another device. Staff permissions are granted separately.</p><form id="logout"><button class="secondary">Leave this beta</button></form></section><aside><h2>A little field guide</h2><ol><li>Say hello in #lobby. Chat starts when you join; there’s no earlier backlog.</li><li>Start a Hang Out room to talk, watch a video together, paint along with a lesson, or start a Jam.</li><li>Use Host tools → Keep this room after verifying your email to reserve its name.</li><li>Report abusive messages from their message menu. Hosts manage their rooms; community moderators review reports.</li></ol><a href="/beta/privacy">House rules, data handling &amp; contact</a></aside><p class="muted">Private beta. Cameras stay off until you choose them. Email sign-in uses Cloudflare Access.</p></main></body></html>`;
const MULTIPLAYER_PATH = '/multiplayer/';
const MULTIPLAYER_COVERS = new Set(GAME_NIGHT_LOBBY_ORDER.map(multiplayerCover));

const demoEscape = value => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

function demoBackLink(kind, source, sites) {
    if (kind === 'multiplayer') {
        const query = source ? '?' + new URLSearchParams({ via: source }) : '';
        return { href: MULTIPLAYER_PATH + query, label: 'Back to game picker' };
    }
    const site = entryReturn(source, sites);
    if (!site) return { href: '/beta/privacy', label: 'Read the house rules' };
    if (source !== 'rad-dad' && source !== 'stalemate') return site;
    const destination = kind === 'solo-preview' ? 'play/#hub-games' : '#hang-out';
    return { href: site.href + destination, label: site.label };
}

function openDemoShell(kind, source, sites) {
    const multiplayer = kind === 'multiplayer';
    const soloPreview = kind === 'solo-preview';
    const title = multiplayer ? 'Multiplayer Arcade' : 'Hang Out';
    const mode = multiplayer ? ' data-multiplayer-entry' : soloPreview ? ' data-solo-preview-entry' : '';
    const opening = multiplayer ? 'Getting your game ready…' : 'Opening the demo…';
    const activity = multiplayer ? 'The Multiplayer Arcade' : soloPreview ? 'The Arcade preview' : 'Hang Out';
    const back = demoBackLink(kind, source, sites);
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${multiplayer ? title : 'Hang Out · Open demo'}</title><link rel="stylesheet" href="/beta/style.css">
<noscript><style>[data-demo-startup]{display:none}</style></noscript>
<script type="module" src="/beta/demo.js"></script></head><body><main${mode}><h1>${title}</h1>
<div data-demo-startup><p id="status" role="status">${opening}</p>
<p class="muted" data-startup-help>If startup stalls, reload this page.</p>
<button id="retry" type="button" hidden>Try again</button></div>
<noscript><p>${activity} needs JavaScript. Enable it and reload this page to continue.</p></noscript>
<p><a class="button secondary" href="${demoEscape(back.href)}">${demoEscape(back.label)}</a></p></main></body></html>`;
}

function multiplayerTable(params) {
    const entry = new URLSearchParams(params);
    entry.set('game-night', '1');
    return gameNightEntry(entry)?.table;
}

function multiplayerPicker(source, sites) {
    const home = entryReturn(source, sites);
    const back = home ? `<a class="arcade-back" href="${demoEscape(home.href)}">${demoEscape(home.label)}</a>` : '';
    const arcade = source === 'rad-dad' ? 'https://raddadband.com/play/' : 'https://stalemate.band/play/';
    const games = GAME_NIGHT_LOBBY_ORDER.map(game => {
        const query = new URLSearchParams({ table: game });
        if (source) query.set('via', source);
        return `<li data-game="${game}"><a href="${MULTIPLAYER_PATH}?${query.toString().replaceAll('&', '&amp;')}" aria-labelledby="title-${game}" aria-describedby="description-${game}">
<img src="${multiplayerCover(game)}" width="320" height="150" alt="" decoding="async">
<span class="game-card-copy"><span class="game-card-label" id="title-${game}">${gameNightLabels[game]}</span>
<span class="game-card-arrow" aria-hidden="true">→</span>
<span class="game-card-description" id="description-${game}">${gameNightDescriptions[game]}</span></span></a></li>`;
    }).join('');
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Multiplayer Arcade</title><link rel="stylesheet" href="/beta/style.css"></head><body>
<main class="multiplayer-picker"><div class="picker-exits">${back}<a class="arcade-back" href="${arcade}#hub-games">Single-player games</a></div>
<h1>Multiplayer Arcade</h1><p class="lede">Choose a game to play with friends or computers.</p><ul role="list">${games}</ul>
</main></body></html>`;
}

const MULTIPLAYER_PICKER_STYLE = `
.multiplayer-picker { max-width: 58rem; }
.multiplayer-picker h1 { font-size: clamp(2.05rem, 6vw, 3.65rem); margin: .8rem 0 .45rem; }
.multiplayer-picker .lede { margin: 0 0 1.25rem; color: #c7d0c7; font-size: clamp(1rem, 3vw, 1.15rem); }
.multiplayer-picker ul {
    display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .8rem;
    list-style: none; margin: 0; padding: 0;
}
.multiplayer-picker li { --cover-accent: #d1fa78; min-width: 0; padding: 0; }
.multiplayer-picker li[data-game="chess"] { --cover-accent: #f2cf97; }
.multiplayer-picker li[data-game="turdspades"] { --cover-accent: #b7cef4; }
.multiplayer-picker li[data-game="turdanoid"] { --cover-accent: #9cdbbf; }
.multiplayer-picker li[data-game="crapeights"] { --cover-accent: #e6c3f1; }
.multiplayer-picker li[data-game="turdrummy"] { --cover-accent: #b2e4ce; }
.multiplayer-picker li[data-game="turdjack"] { --cover-accent: #ffdb9d; }
.multiplayer-picker li[data-game="turdtris"] { --cover-accent: #a7deed; }
.multiplayer-picker li[data-game="turdomania"] { --cover-accent: #f3c396; }
.multiplayer-picker li[data-game="turdrush"] { --cover-accent: #a6ebd4; }
.multiplayer-picker li a {
    height: 100%; display: flex; flex-direction: column; overflow: hidden; color: #f1ede0;
    background: linear-gradient(150deg, color-mix(in srgb, var(--cover-accent) 8%, #1b231e), #18201c 78%);
    border: 1px solid #586559; border-radius: .75rem;
    box-shadow: 0 3px 8px #060f0b80;
    font-weight: 650; text-decoration: none;
}
.multiplayer-picker li a:hover { border-color: var(--cover-accent); }
.multiplayer-picker li a:focus-visible { outline: 3px solid var(--cover-accent); outline-offset: 2px; }
.multiplayer-picker img {
    display: block; width: 100%; height: auto; aspect-ratio: 32 / 15;
    object-fit: cover; background: #101817;
    border-block-end: 1px solid color-mix(in srgb, var(--cover-accent) 45%, #243229);
}
.multiplayer-picker .game-card-copy {
    display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: .3rem .4rem;
    min-width: 0; padding: .58rem .72rem .7rem; line-height: 1.25;
}
.multiplayer-picker .game-card-label { color: var(--cover-accent); overflow-wrap: anywhere; }
.multiplayer-picker .game-card-arrow { color: var(--cover-accent); }
.multiplayer-picker .game-card-description {
    grid-column: 1 / -1; color: #d0d4c9; font-size: .875rem; font-weight: 400; line-height: 1.35;
}
.multiplayer-picker .picker-exits { display: flex; flex-wrap: wrap; justify-content: space-between; column-gap: .75rem; }
.multiplayer-picker .arcade-back {
    display: inline-flex; align-items: center; gap: .45rem; min-height: 2.75rem;
    color: #d6e1cf; text-underline-offset: .22em;
}
@media (max-width: 640px) {
    .multiplayer-picker ul {
        grid-template-columns: repeat(auto-fit, minmax(min(100%, max(8.25rem, calc((100% - .65rem) / 2))), 1fr));
        gap: .65rem;
    }
    .multiplayer-picker li[data-game="turdrush"] { grid-column: 1 / -1; }
    .multiplayer-picker li[data-game="turdrush"] a { flex-flow: row wrap; }
    .multiplayer-picker li[data-game="turdrush"] img { flex: 1 1 7.25rem; width: 0; min-block-size: 4.1rem; }
    .multiplayer-picker li[data-game="turdrush"] .game-card-copy { flex: 1 1 8.25rem; align-self: center; }
}
@media (max-width: 480px) {
    .multiplayer-picker h1 { font-size: min(clamp(1.65rem, 7.7vw, 2.35rem), 13vw); margin-top: .45rem; }
    .multiplayer-picker .lede { margin-bottom: .85rem; }
    .multiplayer-picker .game-card-copy { padding-inline: .55rem; font-size: clamp(.875rem, 3.8vw, 1rem); }
    .multiplayer-picker .game-card-description { font-size: .8125rem; }
}
@media (forced-colors: active) {
    .multiplayer-picker li a, .multiplayer-picker img { border-color: LinkText; }
    .multiplayer-picker li a:focus-visible { outline-color: Highlight; }
}
`;
const OPEN_DEMO_JS = `import { createEntrySiteRegistry, entrySourceFromParams, openRoomFragment, openRoomTarget, gameNightEntry, requestsGameNight } from '/beta/entry-sites.mjs';
const params = new URLSearchParams(location.search);
const source = entrySourceFromParams(params, createEntrySiteRegistry(__ENTRY_SITES__));
const soloMounts = __SOLO_PREVIEW_MOUNTS__;
const soloPreview = params.getAll('solo-preview').length === 1 && params.get('solo-preview') === '1'
    && Object.hasOwn(soloMounts, source) ? soloMounts[source] + 'play/' : null;
const soloPreviewEntry = document.querySelector('[data-solo-preview-entry]');
const multiplayer = document.querySelector('[data-multiplayer-entry]');
if (multiplayer) params.set('game-night', '1');
const selectedGame = multiplayer ? gameNightEntry(params)?.table : null;
const status = document.querySelector('#status');
const retry = document.querySelector('#retry');
const startupHelp = document.querySelector('[data-startup-help]');
if (startupHelp) startupHelp.hidden = true;
let entryPending = false;
async function enter() {
    if (entryPending) return;
    entryPending = true;
    // A retry remains the keyboard target while another admission is pending.
    if (!retry.hidden) retry.setAttribute('aria-disabled', 'true');
    status.textContent = multiplayer ? 'Getting your game ready…' : 'Opening the demo…';
    const controller = typeof AbortSignal.timeout === 'function' ? null : new AbortController();
    const deadline = controller?.signal ?? AbortSignal.timeout(15000);
    const timer = controller ? setTimeout(() => controller.abort(), 15000) : null;
    try {
        const response = await fetch('/beta/demo/enter', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: deadline
        });
        if (deadline.aborted) throw deadline.reason;
        if (response.ok) {
            // Confirm the guest cookie before navigating to any protected entry destination.
            const session = await fetch('/beta/state', { signal: deadline });
            // Navigating on headers alone can cancel the state body in WebKit.
            const identity = session.ok ? await session.json() : null;
            if (deadline.aborted) throw deadline.reason;
            if (session.ok && ['guest', 'owner', 'staff'].includes(identity?.kind)) {
                if (soloPreviewEntry) return location.reload();
                if (soloPreview) return location.replace(soloPreview);
                const lobby = new URL('${LOBBY_PAGE}', location.origin);
                if (source) lobby.searchParams.set('via', source);
                lobby.hash = openRoomFragment(openRoomTarget(location.hash));
                if (!lobby.hash && requestsGameNight(params)) lobby.searchParams.set('game-night', '1');
                if (selectedGame && !lobby.hash) {
                    lobby.searchParams.set('arcade', '1');
                    lobby.searchParams.set('table', selectedGame);
                }
                return location.replace(lobby);
            }
            status.textContent = session.status === 401
                ? 'Allow cookies for this site and try again.' : 'The demo could not open.';
        } else {
            const { error } = await response.json();
            status.textContent = error || 'The demo could not open.';
        }
    } catch {
        status.textContent = deadline.aborted ? 'The connection timed out.' : 'Could not reach the demo. Check your connection.';
    } finally {
        if (timer !== null) clearTimeout(timer);
        entryPending = false;
    }
    retry.removeAttribute('aria-disabled');
    retry.hidden = false;
}
retry.addEventListener('click', enter);
enter();`;
const STYLE = `:root{color-scheme:dark;font:16px/1.6 system-ui,sans-serif;background:#101414;color:#eeeeda}*{box-sizing:border-box}body{margin:0;padding:32px 20px}main{max-width:680px;margin:auto}h1{font-size:clamp(3rem,12vw,5rem);line-height:1;letter-spacing:-.06em;margin:24px 0}h1 span,a,.eyebrow{color:#d1fa78}h2{font-size:1.35rem;line-height:1.3}p,li{overflow-wrap:anywhere}.eyebrow{font:11px/1.5 ui-monospace,monospace;letter-spacing:.08em}.lede{font-size:1.3rem}section,aside{padding:24px;border:1px solid #343d36;margin:24px 0;background:#171d1a}[hidden]{display:none!important}label{display:block;font-size:14px}input{display:block;width:100%;min-width:0;font:16px/1.5 ui-monospace,monospace;padding:12px;margin:8px 0 16px;background:#101414;color:inherit;border:1px solid #65725d}.button,button{display:inline-flex;justify-content:center;align-items:center;min-height:46px;max-width:100%;padding:12px 18px;font:600 16px/1.4 ui-monospace,monospace;border:1px solid #d1fa78;background:#d1fa78;color:#142014;text-decoration:none;cursor:pointer}.recovery-actions{display:flex;flex-wrap:wrap;gap:12px}button:disabled,#retry[aria-disabled="true"]{opacity:.65;cursor:wait}.secondary{background:none;border-color:#65725d;color:inherit;font-size:16px}.options{display:flex;flex-wrap:wrap;gap:12px 20px;margin:24px 0;font-size:14px}.muted{font-size:13px;color:#a1aaa2}ol{padding-left:20px}li{padding-bottom:10px}a:focus-visible,button:focus-visible,input:focus-visible{outline:2px solid #d1fa78;outline-offset:4px}#status{color:#e5c181;font:12px/1.6 ui-monospace,monospace}@media(max-width:480px){body{padding:24px 16px}section,aside{padding:20px}.options{flex-direction:column}.button{width:100%}}`;
const CLIENT = `import * as entrance from '/beta/entry-sites.mjs';
const { createEntrySiteRegistry, entrySourceFromParams, ENTRY_HANDOFF_KEY, entryHandoff, GAME_NIGHT_QUERY, gameNightEntry, gameNightFragment } = entrance;
const entrySites = createEntrySiteRegistry(__ENTRY_SITES__);
const params = new URLSearchParams(location.search);
const source = entrySourceFromParams(params, entrySites);
const game = gameNightEntry?.(params, location.hash);
const $ = s => document.querySelector(s);
const rememberEntry = () => { try { sessionStorage.setItem(ENTRY_HANDOFF_KEY, entryHandoff(source, true, Date.now(), entrySites)); } catch { /* Entrance memory is optional. */ } };
const lobby = $('#inside .button');
lobby.href = '${ROOT}lobby/?entry-return=1' + (game ? '&' + GAME_NIGHT_QUERY
    + (game.table ? '&table=' + encodeURIComponent(game.table) : '')
    + (game.prepareShare ? '&deliver=share' : '') + (game.webJamGrant ? '#grants=' + game.webJamGrant : gameNightFragment(game.target)) : '');
if (game) {
    lobby.textContent = game.webJamGrant ? 'Continue to WebJam Chess ↗' : 'Enter Game Night ↗';
    $('.lede').textContent = game.webJamGrant ? 'Open Chess in your private WebJam room and confirm the guest seat.'
        : 'Play and chat with friends in a private Game Night room.';
}
$('#owner').href = '/lobby-owner/login?entry-return=1';
lobby.addEventListener('click', rememberEntry);
if (__GAME_NIGHT_GUESTS__ && GAME_NIGHT_QUERY && !game && !params.has('game-night') &&
    (source === 'rad-dad' || source === 'stalemate')) {
    const arcade = $('#band-game-night');
    arcade.href = '${ROOT}lobby/?entry-return=1&' + GAME_NIGHT_QUERY;
    arcade.addEventListener('click', rememberEntry);
    $('#band-games').hidden = false;
}
$('#owner').addEventListener('click', rememberEntry);
let currentAttempt = null, operation = '', leavingUnconfirmed = false, inviteFromLink = '';
const unavailable = 'Community access is temporarily unavailable. Try again when you are ready.';
function render(phase, message, identity) {
    $('#status').textContent = message;
    $('#login').hidden = phase !== 'invitation';
    $('#inside').hidden = phase !== 'ready';
    $('#retry').hidden = phase !== 'unavailable' && phase !== 'denied';
    $('#retry-leave').hidden = phase !== 'leave-unconfirmed';
    const busy = operation !== '';
    for (const element of document.querySelectorAll('#unlock button, #logout button, #retry, #retry-leave, #code')) element.disabled = busy;
    $('#unlock').setAttribute('aria-busy', String(operation === 'unlock'));
    $('#logout').setAttribute('aria-busy', String(operation === 'logout'));
    if (phase !== 'ready') return;
    $('#code').value = '';
    const roles = { owner: 'owner', band: 'band', moderator: 'moderator' };
    $('#identity').textContent = identity.kind === 'staff' ? 'Signed in as ' + roles[identity.role] + '.'
        : identity.kind === 'owner' ? 'Email verified. You can keep and recover rooms.' : 'Join as a guest with just a nickname.';
    $('#staff').hidden = !identity.staffConfigured;
    $('#moderation').hidden = identity.kind !== 'staff';
    $('#owner').hidden = !identity.emailConfigured || identity.kind === 'owner';
}
function begin(kind, retryTarget) {
    // A queued logout can supersede an outstanding read. All duplicate actions
    // and other overlaps stay disabled; the opaque attempt also fences late data.
    if (operation && !(kind === 'logout' && operation === 'check')) return null;
    const attempt = currentAttempt = { retryTarget };
    operation = kind;
    render('loading', kind === 'logout' ? 'Leaving this beta…' : kind === 'unlock' ? 'Checking your invitation…' : 'Checking community access…');
    return attempt;
}
const code = $('#code'), codeError = $('#code-error');
function clearCodeError() {
    if (!code.hasAttribute('aria-invalid')) return;
    code.removeAttribute('aria-invalid');
    code.removeAttribute('aria-describedby');
    if (codeError) {
        codeError.hidden = true;
        codeError.textContent = '';
    } else $('#status').textContent = '';
}
code.addEventListener('input', clearCodeError);
function finish(attempt, phase, message, identity) {
    if (attempt !== currentAttempt) return;
    const unlocking = operation === 'unlock';
    const rejected = unlocking && phase === 'invitation';
    const restoreFocus = [document.body, code, $('#unlock button'), attempt.retryTarget].includes(document.activeElement);
    operation = '';
    render(phase, rejected && codeError ? '' : message, identity);
    if (rejected) {
        if (codeError) {
            codeError.textContent = message;
            codeError.hidden = false;
        }
        code.setAttribute('aria-invalid', 'true');
        code.setAttribute('aria-describedby', codeError ? codeError.id : 'status');
    }
    if (!restoreFocus) return;
    if (phase === 'invitation' && (rejected || attempt.retryTarget)) code.focus();
    else if (unlocking && phase === 'unavailable') $('#retry').focus();
    else if (attempt.retryTarget && !attempt.retryTarget.hidden && !attempt.retryTarget.disabled) attempt.retryTarget.focus();
}
async function accessRequest(path, options = {}) {
    const controller = new AbortController();
    let timer;
    const timeout = new Promise((resolve, reject) => {
        timer = setTimeout(() => { reject(new Error('community-request-timeout')); controller.abort(); }, 10000);
    });
    try {
        // Bound headers AND body consumption. The race also fences a late
        // response if a transport does not settle when its signal is aborted.
        return await Promise.race([(async () => {
            const response = await fetch(path, { ...options, signal: controller.signal });
            let value;
            if (response.ok) { try { value = await response.json(); } catch { /* Invalid JSON cannot confirm access or leaving. */ } }
            return { ok: response.ok, status: response.status, value };
        })(), timeout]);
    } finally { clearTimeout(timer); }
}
async function post(path, body) {
    const response = await accessRequest(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { ok: response.ok && response.value?.ok === true, status: response.status };
}
function validState(value) {
    return value && !Array.isArray(value) && ['guest', 'owner', 'staff'].includes(value.kind)
        && typeof value.emailConfigured === 'boolean' && typeof value.staffConfigured === 'boolean'
        && (value.kind !== 'staff' || ['owner', 'band', 'moderator'].includes(value.role));
}
async function draw(retryTarget) {
    if (leavingUnconfirmed) return;
    const attempt = begin('check', retryTarget);
    if (!attempt) return;
    try {
        const response = await accessRequest('/beta/state');
        if (attempt !== currentAttempt) return;
        if (response.status === 401) return finish(attempt, 'invitation', retryTarget && code.value
            ? 'Your invitation code is still here. Submit it again to continue.'
            : 'A private invitation is required.');
        if (response.status === 403) return finish(attempt, 'denied', 'Access was denied. Check the house rules or contact the community owner.');
        if (!response.ok) return finish(attempt, 'unavailable', unavailable);
        const identity = response.value;
        if (attempt !== currentAttempt) return;
        if (!validState(identity)) return finish(attempt, 'unavailable', unavailable);
        finish(attempt, 'ready', 'Invitation accepted.', identity);
    } catch { finish(attempt, 'unavailable', unavailable); }
}
async function unlock(key, retryTarget) {
    if (leavingUnconfirmed) return;
    const attempt = begin('unlock', retryTarget);
    if (!attempt) return;
    clearCodeError();
    try {
        const result = await post('/beta/unlock', { key });
        if (attempt !== currentAttempt) return;
        if (result.status === 429) return finish(attempt, 'unavailable', 'Too many sign-ins right now. Choose Try again later.');
        if (result.ok || [401, 403, 410].includes(result.status)) inviteFromLink = '';
        if (result.status === 410) return finish(attempt, 'invitation', 'This demo invite is no longer valid. Ask your host for a new one.');
        if (!result.ok) return finish(attempt, result.status === 401 || result.status === 403 ? 'invitation' : 'unavailable',
            result.status === 401 || result.status === 403 ? 'The invitation was not accepted. Check the code or the house rules before trying again.' : unavailable);
        $('#code').value = '';
        operation = '';
        await draw(attempt.retryTarget);
    } catch { finish(attempt, 'unavailable', unavailable); }
}
async function leave(retryTarget) {
    const attempt = begin('logout', retryTarget);
    if (!attempt) return;
    leavingUnconfirmed = true;
    try {
        const result = await post('/beta/logout', {});
        if (attempt !== currentAttempt) return;
        if (!result.ok) return finish(attempt, 'leave-unconfirmed', 'Leaving was not confirmed. Connections may still be closing. Choose Retry leaving.');
        for (const key of ['hangout-owner', 'hangout-preview', ENTRY_HANDOFF_KEY]) {
            try { sessionStorage.removeItem(key); } catch { /* Confirmed server logout does not depend on optional hints. */ }
        }
        leavingUnconfirmed = false;
        operation = '';
        await draw();
    } catch { finish(attempt, 'leave-unconfirmed', 'Leaving was not confirmed. Connections may still be closing. Choose Retry leaving.'); }
}
$('#unlock').addEventListener('submit', event => { event.preventDefault(); unlock($('#code').value); });
$('#logout').addEventListener('submit', event => { event.preventDefault(); leave(); });
const focusedRetry = event => event.currentTarget === document.activeElement ? event.currentTarget : null;
$('#retry').addEventListener('click', event => {
    const target = focusedRetry(event);
    if (inviteFromLink) unlock(inviteFromLink, target);
    else draw(target);
});
$('#retry-leave').addEventListener('click', event => leave(focusedRetry(event)));
inviteFromLink = new URLSearchParams(location.hash.slice(1)).get('invite') || '';
if (location.hash || location.search) history.replaceState(null, '', location.pathname);
if (inviteFromLink) unlock(inviteFromLink); else draw();`;

async function disconnect(env, session) {
    let result;
    try { result = await registryRequest(env, 'revoke', { sid: session.access.sid, exp: session.access.exp, version: session.access.version }); }
    catch { throw new BetaSessionUnavailable('Your current session could not be revoked. Please try again.'); }
    if (!result.ok) throw new BetaSessionUnavailable('Your session is revoked, but some connections could not be closed. A retry is queued; please try again.');
}
async function newAccess(env, { exp = Date.now() + BETA_TTL, ip = '0.0.0.0', profile = null, gameGuest, demo = false, sid = crypto.randomUUID() } = {}) {
    const access = { v: 1, sid, exp, scope: gameGuest ? 'game-night' : 'guest', version: String(env.HANGOUT_BETA_INVITE_VERSION || '1'), ...(gameGuest ? { gameGuest } : {}), ...(demo ? { demo: true } : {}) };
    let result;
    try { result = await registryRequest(env, 'register', { sid: access.sid, exp: access.exp, version: access.version, iph: await ipHash(ip, env.HANGOUT_HMAC_KEY),
        ...(openGuestDemo(env) && !profile ? { publicGuest: true } : {}),
        ...(gameGuest ? { gameNight: true } : {}),
        ...(env.HANGOUT_SESSION_AUTHORITY === 'lobby-v1' ? { profile } : {}) }); }
    catch { throw new BetaSessionUnavailable('The community session service is temporarily unavailable.'); }
    if (gameGuest && result.status === 409) {
        try { result = await registryRequest(env, 'check', { sid, exp, version: access.version }); }
        catch { throw new BetaSessionUnavailable('The community session service is temporarily unavailable.'); }
        if (result.status === 403) throw new BetaSessionUnavailable(GAME_INVITE_UNAVAILABLE, 410);
    }
    if (result.status !== 200) throw new BetaSessionUnavailable(result.status === 429 ? 'The beta session allowance is full. Please try again later.' : 'The community session service is temporarily unavailable.', result.status === 429 ? 429 : 503);
    const token = await signBeta('access', access, env.HANGOUT_HMAC_KEY);
    return { access, cookie: betaCookie(gameGuest ? GAME_GUEST_COOKIE : BETA_COOKIE, token, exp - Date.now()), token };
}

async function signInWithAccess(request, env, deps, session, { owner = false, openStaff = false } = {}) {
    if (request.method !== 'GET') return reply('GET required.', 405);
    if (!openStaff && !betaAccessConfigured(env)) return reply('Email verification is not configured. Guest chat is still available from your invitation.', 503);
    const gate = await (owner ? ownerGate : adminGate)(request, env, deps);
    if (!gate.ok) {
        console.warn('hangout.access-denied', owner ? 'owner' : 'staff', gate.check || gate.reason);
        return reply(owner ? 'Verified email sign-in required.' : 'Restricted moderator sign-in required.', gate.status);
    }
    const now = Date.now();
    const expiresAt = Math.min(session?.access.exp ?? now + BETA_TTL, gate.identity.expiresAt);
    if (openStaff && expiresAt <= now) return reply('Restricted moderator sign-in required.', 403);
    if (session) await disconnect(env, session);
    const profile = { kind: owner ? 'owner' : 'staff', account: await accountId(gate.identity.email, env.HANGOUT_HMAC_KEY),
        role: owner ? 'fan' : gate.identity.role, admin: !owner, expiresAt };
    const next = await newAccess(env, { exp: openStaff ? expiresAt : session.access.exp, demo: session?.access.demo === true,
        ip: request.headers.get('CF-Connecting-IP') || '0.0.0.0', profile });
    const identity = { v: 1, sid: next.access.sid, exp: expiresAt, kind: profile.kind, email: gate.identity.email, role: profile.role };
    const token = await signBeta('identity', identity, env.HANGOUT_HMAC_KEY);
    const destination = owner
        ? `${LOBBY_PAGE}?owner=1${new URL(request.url).searchParams.get('entry-return') === '1' ? '&entry-return=1' : ''}`
        : `${ADMIN_PATH}/?signed-in=1`;
    const result = redirect(destination, { 'Set-Cookie': betaCookie(BETA_IDENTITY_COOKIE, token, expiresAt - Date.now()) });
    result.headers.append('Set-Cookie', next.cookie);
    return result;
}

function gameGuestReply(access, token, tableId) {
    const ttl = access.exp - Date.now();
    const result = json({ next: LOBBY_PAGE + GAME_GUEST_QUERY, ...(tableId ? { tableId } : {}) }, 200, {
        'Set-Cookie': betaCookie(GAME_GUEST_COOKIE, token, ttl)
    });
    if (tableId) result.headers.append('Set-Cookie', betaCookie(gameGuestCookieName(tableId), token, ttl));
    return result;
}

async function gameInvitation(request, env, path, body) {
    if (path === 'leave') {
        const session = await betaSession(request, env, Date.now(), { gameGuest: true, allowRevoked: true, tableId: body.tableId ?? null });
        if (session && body.sessionRef === await gameGuestSessionRef(session.access.sid)) {
            await disconnect(env, session);
            const scope = gameGuestScope(session.access.gameGuest, true);
            if (scope) {
                const released = await env.LOBBY.get(env.LOBBY.idFromName('stalemate')).fetch(
                    `https://lobby${GAME_INVITATION_PATH}/release`, {
                        method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ body: { scope, sid: session.access.sid } })
                    });
                if (!released.ok) throw new BetaSessionUnavailable('Your invitation could not be closed. Please try again.');
            }
        }
        return json({ ok: true });
    }
    if (!gameGuestEnabled(env) || !['issue', 'details', 'accept', 'resume'].includes(path)) return json({ error: 'Game invitations are unavailable.' }, 404);
    if (path === 'resume' && !allowRoomGrantRedeem(request.headers.get('CF-Connecting-IP') || '0.0.0.0')) {
        return json({ error: 'Reconnect allowance reached. Try again in a minute.' }, 429);
    }
    const session = path === 'issue' ? await betaSession(request, env) : null;
    if (path === 'issue' && !session) return json({ error: 'Private invitation required.' }, 401);
    if (path === 'details' || path === 'accept') {
        const invitation = await readBeta('game-invitation', body.code, env.HANGOUT_HMAC_KEY);
        if (!invitation) return json({ error: GAME_INVITE_UNAVAILABLE }, 410);
        body = { ...body, code: invitation.sid };
    }
    const response = await env.LOBBY.get(env.LOBBY.idFromName('stalemate')).fetch(`https://lobby${GAME_INVITATION_PATH}/${path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body, session: session && { betaSid: session.access.sid, demo: session.access.demo === true, exp: session.access.exp } })
    });
    const data = await response.json().catch(() => ({ error: 'Game invitations are temporarily unavailable.' }));
    if (path === 'issue' && response.ok) {
        const code = await signBeta('game-invitation', { v: 1, sid: data.code, exp: data.until }, env.HANGOUT_HMAC_KEY);
        return json({ code, until: data.until, inviteExpiresAt: data.until });
    }
    if ((path !== 'accept' && path !== 'resume') || !response.ok) return json(data, response.status);
    if (path === 'resume') {
        const gameGuest = gameGuestScope(data.scope, gameRoomGrantsEnabled(env));
        if (!gameGuest) return json({ error: GAME_INVITE_UNAVAILABLE }, 410);
        const access = { v: 1, sid: data.sid, exp: data.exp, scope: 'game-night', gameGuest,
            version: String(env.HANGOUT_BETA_INVITE_VERSION || '1') };
        let checked;
        try { checked = await registryRequest(env, 'check', { sid: access.sid, exp: access.exp, version: access.version }); }
        catch { throw new BetaSessionUnavailable('The community session service is temporarily unavailable.'); }
        if (checked.status === 403) return json({ error: GAME_INVITE_UNAVAILABLE }, 410);
        if (checked.status !== 200) throw new BetaSessionUnavailable('The community session service is temporarily unavailable.');
        return gameGuestReply(access, await signBeta('access', access, env.HANGOUT_HMAC_KEY), gameGuest.tableId);
    }
    return gameGuestAccess(request, env, data);
}

async function gameGuestAccess(request, env, data, allowWebJamChess = false) {
    const scope = gameGuestScope(data.scope, allowWebJamChess);
    if (!scope) return json({ error: 'This invitation could not be confirmed.' }, 503);
    const { access, token } = await newAccess(env, { gameGuest: scope, sid: data.sid, exp: data.exp, ip: request.headers.get('CF-Connecting-IP') || '0.0.0.0' });
    return gameGuestReply(access, token, scope.tableId);
}

const redeemHits = new Map();
function allowRoomGrantRedeem(ip, now = Date.now()) {
    for (const [key, slot] of redeemHits) if (slot.until <= now) redeemHits.delete(key);
    const slot = redeemHits.get(ip);
    if (slot) {
        if (slot.count >= 30) return false;
        slot.count += 1;
    } else {
        if (redeemHits.size >= 1000) return false;
        redeemHits.set(ip, { count: 1, until: now + 60_000 });
    }
    return true;
}

async function gameRoomGrant(request, env, operation, body) {
    if (!gameRoomGrantsEnabled(env) || !['register', 'redeem'].includes(operation)) {
        return json({ error: 'Game invitations are unavailable.' }, 404);
    }
    if (operation === 'redeem') {
        if (body.age13 !== true || !validRoomGrantValue(body.value) || !validRoomGrantValue(body.attempt) ||
            body.passHash !== undefined && !validGameNightPassHash(body.passHash)) {
            return json({ error: 'Open the original invitation and confirm the age and house rules to join.' }, 400);
        }
        const ip = request.headers.get('CF-Connecting-IP') || '0.0.0.0';
        if (!allowRoomGrantRedeem(ip)) return json({ error: 'Game invitation allowance reached. Try again in a few minutes.' }, 429);
    }
    const session = await betaSession(request, env);
    if (operation === 'register' && !session) return json({ error: 'Private invitation required.' }, 401);
    const response = await env.LOBBY.get(env.LOBBY.idFromName('stalemate')).fetch(`https://lobby${GAME_ROOM_GRANT_PATH}/${operation}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body, session: session && { betaSid: session.access.sid, demo: session.access.demo === true, exp: session.access.exp } })
    });
    const data = await response.json().catch(() => ({ error: 'Game invitations are temporarily unavailable.' }));
    if (operation !== 'redeem' || !response.ok) return json(data, response.status);
    return gameGuestAccess(request, env, data, true);
}

function gameGuestAsset(path) {
    return path.startsWith(`${ROOT}lobby/`) && /\.(?:js|mjs|css)$/.test(path)
        || path.startsWith(ROOT) && /^[-a-z.]+\.(?:js|mjs|webp)$/.test(path.slice(ROOT.length))
        || path.startsWith('/play/games/') || path.startsWith('/play/assets/') || path.startsWith('/assets/');
}
async function checkTurnstile(request, env, url, deps) {
    if (!env.HANGOUT_TURNSTILE_SITEKEY) return true;
    if (!env.HANGOUT_TURNSTILE_SECRET) return false;
    const token = url.searchParams.get('ts');
    if (!token || token.length > 2048) return false;
    try {
        const body = new FormData(); body.set('secret', env.HANGOUT_TURNSTILE_SECRET); body.set('response', token); body.set('remoteip', request.headers.get('CF-Connecting-IP') || '0.0.0.0');
        const result = await (deps.fetch || fetch)('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body, signal: AbortSignal.timeout(8000) });
        const verdict = await result.json();
        return result.ok && verdict.success === true && verdict.hostname === new URL(request.url).hostname;
    } catch { return false; }
}

async function betaRequest(request, env, deps = {}) {
    const url = new URL(request.url);
    const help = await publicBetaHelp(request, env);
    if (help) return help;
    let assetPath;
    try { assetPath = new URL(url.origin + decodeURIComponent(url.pathname)).pathname; }
    catch { return reply('Invalid path.', 400); }
    if (url.pathname === '/robots.txt') return reply('User-agent: *\nDisallow: /\n');
    const openDemo = openGuestDemo(env);
    const soloPreviewEnabled = openDemo && env.HANGOUT_OPEN_DEMO_SOLO_PREVIEW === '1';
    const soloBrand = soloPreviewBrand(assetPath);
    if (soloBrand && !soloPreviewEnabled) return reply('Solo preview unavailable.', 404);
    const openStaff = openDemo && openDemoStaffConfigured(env);
    const adminAsset = assetPath === ADMIN_PATH || assetPath.startsWith(ADMIN_PATH + '/');
    const rehearsal = openDemo && rehearsalConfigured(env);
    const musicPage = rehearsal && url.pathname === REHEARSAL;
    // The optional Jam-only path verifies live membership. Generic open-demo
    // TURN and static relay credentials stay unavailable.
    const jamCameraTurn = rehearsal && !env.HANGOUT_SESSION_AUTHORITY && !lobbyParticipationMode(env)
        && env.HANGOUT_JAM_CAMERA_TURN === '1' && env.HANGOUT_TURN_ENABLED === '1' && !!env.TURN_BUDGET;
    if (url.pathname === '/jam-camera-turn' && !jamCameraTurn) return reply('Unavailable.', 404);
    const staffRoute = url.pathname === '/lobby-admin' || url.pathname === '/lobby-admin/login';
    if (openDemo && ([ROOT, ROOT + 'index.html'].includes(assetPath)
        || assetPath.startsWith(ADMIN_PATH) && !(openStaff && ADMIN_ASSETS.has(url.pathname))
        || assetPath.startsWith('/lobby-admin') && !(openStaff && staffRoute)
        || assetPath.startsWith('/lobby-owner') || url.pathname === '/room' || url.pathname === '/turn'
        || url.pathname === '/beta/client.js')) {
        return reply('Not available in this demo.', 404);
    }
    const emailConfigured = !openDemo && betaAccessConfigured(env);
    const staffConfigured = openDemo ? openStaff : emailConfigured;
    if (url.pathname === '/beta/health') return betaHealth(request, env, {
        betaConfigured: !!betaConfigured(env), accessConfigured: emailConfigured, staffAccessConfigured: staffConfigured
    });
    if (!betaConfigured(env)) return reply('Private community beta is not configured.', 503);
    if (url.pathname === HOST) return rehearsal ? hostRequest(request, env) : reply('Unavailable.', 404);
    if (url.pathname === REHEARSAL && !musicPage) return reply('Unavailable.', 404);
    if (openStaff && url.pathname === '/lobby-admin/login') {
        return signInWithAccess(request, env, deps, await betaSession(request, env), { openStaff: true });
    }
    if (openDemo && [MULTIPLAYER_PATH, '/multiplayer'].includes(url.pathname) && ['GET', 'HEAD'].includes(request.method)) {
        if (env.HANGOUT_OPEN === '0' || !gameNightEnabled(env)) return reply('Multiplayer is temporarily unavailable.', 503);
        const sites = entrySitesFromConfig(env.HANGOUT_ENTRY_SITES);
        const source = entrySourceFromParams(url.searchParams, sites);
        const page = multiplayerTable(url.searchParams) ? openDemoShell('multiplayer', source, sites) : multiplayerPicker(source, sites);
        return reply(request.method === 'HEAD' ? null : page, 200, 'text/html; charset=utf-8');
    }
    if (openDemo && MULTIPLAYER_COVERS.has(url.pathname) && ['GET', 'HEAD'].includes(request.method)) {
        const art = await env.ASSETS.fetch(request);
        if (!art.ok) return reply('Game artwork unavailable.', art.status);
        return reply(request.method === 'HEAD' ? null : art.body, 200, 'image/svg+xml', {
            'Cache-Control': 'public, max-age=3600',
            'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox"
        });
    }
    if (openDemo && ['/', '/beta', '/beta/'].includes(url.pathname) && ['GET', 'HEAD'].includes(request.method)) {
        if (env.HANGOUT_OPEN === '0') return reply('The demo is temporarily paused.', 503);
        const sites = entrySitesFromConfig(env.HANGOUT_ENTRY_SITES);
        const source = entrySourceFromParams(url.searchParams, sites);
        return reply(request.method === 'HEAD' ? null : openDemoShell('lobby', source, sites), 200, 'text/html; charset=utf-8');
    }
    if (openDemo && url.pathname === '/beta/demo.js' && ['GET', 'HEAD'].includes(request.method)) {
        return reply(request.method === 'HEAD' ? null : OPEN_DEMO_JS.replace('__ENTRY_SITES__',
            () => JSON.stringify(Object.values(entrySitesFromConfig(env.HANGOUT_ENTRY_SITES))))
            .replace('__SOLO_PREVIEW_MOUNTS__', () => JSON.stringify(soloPreviewEnabled ? SOLO_PREVIEW_MOUNTS : {})), 200, 'text/javascript');
    }
    if (['/', '/beta', '/beta/'].includes(url.pathname)) return reply(SHELL
        .replace('Stalemate · Private community beta', 'Hang Out · Private community beta')
        .replace('STALEMATE / INVITATION ONLY', 'HANG OUT / INVITATION ONLY')
        .replace('<script defer src="/beta/client.js">', '<script type="module" src="/beta/client.js">'), 200, 'text/html; charset=utf-8');
    if (url.pathname === '/beta/style.css') return reply(STYLE + GAME_GUEST_STYLE + MULTIPLAYER_PICKER_STYLE, 200, 'text/css');
    const invitationAssets = [LOBBY_PAGE + 'game-night.mjs', LOBBY_PAGE + 'game-night-audio.mjs'];
    if (gameGuestEnabled(env) && ['GET', 'HEAD'].includes(request.method) && invitationAssets.includes(url.pathname)) {
        const asset = await env.ASSETS.fetch(request);
        return reply(request.method === 'HEAD' ? null : asset.body, asset.status, 'text/javascript; charset=utf-8');
    }
    const webJamGuest = url.pathname === WEBJAM_GUEST_PATH;
    if (webJamGuest || url.pathname === GAME_GUEST_PATH || url.pathname === GAME_GUEST_PATH + '.js') {
        if (!(webJamGuest ? gameRoomGrantsEnabled(env) : gameGuestEnabled(env)) || !['GET', 'HEAD'].includes(request.method)) {
            return reply('Game invitations are unavailable.', 404);
        }
        if (webJamGuest || url.pathname === GAME_GUEST_PATH) {
            if (request.method === 'HEAD') return reply(null, 200, 'text/html; charset=utf-8');
            let page = GAME_GUEST_ENTRANCE;
            if (webJamGuest) {
                page = page.replace('<main ', '<main data-webjam-guest ');
                const session = await betaSession(request, env);
                if (session) {
                    page = page.replace('</main>', `<a class="button" href="${LOBBY_PAGE}?webjam-return=1" data-guest-return hidden>Return to room</a></main>`);
                }
            }
            return reply(page, 200, 'text/html; charset=utf-8');
        }
        const asset = await env.ASSETS.fetch(new Request(`${url.origin}${LOBBY_PAGE}game-night-guest.js`));
        return reply(request.method === 'HEAD' ? null : asset.body, asset.status, 'text/javascript');
    }
    if (url.pathname === '/beta/client.js') return reply(CLIENT
        .replace('__GAME_NIGHT_GUESTS__', () => String(gameGuestEnabled(env)))
        .replace('__ENTRY_SITES__', () => JSON.stringify(Object.values(entrySitesFromConfig(env.HANGOUT_ENTRY_SITES)))), 200, 'text/javascript');
    if (url.pathname === '/beta/entry-sites.mjs') {
        // Only this public, credential-free display registry is available before
        // invitation admission. Other collaboration assets remain protected.
        const asset = await env.ASSETS.fetch(new Request(`${url.origin}${ROOT}entry-sites.mjs`));
        return reply(asset.body, asset.status, 'text/javascript');
    }
    if (request.method === 'POST' && url.pathname.startsWith('/beta/') && !arcadePath(url.pathname) && !mediaPath(url.pathname)) {
        if (!sameOrigin(request) || !/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || '')) return json({ error: 'Same-origin JSON request required.' }, 403);
        if (Number(request.headers.get('Content-Length') || 0) > 2048) return json({ error: 'Request too large.' }, 413);
        const body = await readBetaBody(request);
        if (!body) return json({ error: 'Invalid or oversized request.' }, 400);
        if (url.pathname.startsWith(GAME_ROOM_GRANT_PATH + '/')) return gameRoomGrant(request, env, url.pathname.slice(GAME_ROOM_GRANT_PATH.length + 1), body);
        if (url.pathname.startsWith(GAME_INVITATION_PATH + '/')) return gameInvitation(request, env, url.pathname.slice(GAME_INVITATION_PATH.length + 1), body);
        if (openDemo && url.pathname === '/beta/demo/enter') {
            if (env.HANGOUT_OPEN === '0') return json({ error: 'The demo is temporarily paused.' }, 503);
            if (Object.keys(body).length) return json({ error: 'Unexpected guest details.' }, 400);
            const existing = await betaSession(request, env);
            if (existing) return json({ ok: true });
            // Leave clock headroom while keeping the registry's maximum session lifetime strict.
            const access = await newAccess(env, {
                exp: Date.now() + BETA_TTL - 5000,
                ip: request.headers.get('CF-Connecting-IP') || '0.0.0.0'
            });
            return json({ ok: true }, 200, { 'Set-Cookie': access.cookie });
        }
        if (url.pathname === '/beta/unlock') {
            if (openDemo) return json({ error: 'Invitation codes are not used in this demo.' }, 404);
            const now = Date.now();
            const version = String(env.HANGOUT_BETA_INVITE_VERSION || '1');
            const demo = isDemoInvite(body.key);
            const demoExpiry = demo && await verifyDemoInvite(body.key, env.HANGOUT_HMAC_KEY, version, now);
            if (demo && !demoExpiry) return json({ error: 'This demo invite is no longer valid. Ask your host for a new one.' }, 410);
            if (!demo && !equalInvite(body.key, env.HANGOUT_BETA_INVITE_KEY)) return json({ error: 'Invitation was not accepted.' }, 403);
            const previous = await betaSession(request, env, now, { allowRevoked: true });
            if (previous && !previous.revoked) return json({ ok: true });
            if (previous) await disconnect(env, previous);
            const access = await newAccess(env, {
                exp: demo ? Math.min(now + BETA_TTL, demoExpiry) : now + BETA_TTL,
                demo,
                ip: request.headers.get('CF-Connecting-IP') || '0.0.0.0'
            });
            return json({ ok: true }, 200, { 'Set-Cookie': access.cookie });
        }
        const session = await betaSession(request, env, Date.now(), { allowRevoked: url.pathname === '/beta/logout' });
        if (!session) return json({ error: 'Private invitation required.' }, 401);
        if (url.pathname === '/beta/participation/stop') {
            if (!lobbyParticipationMode(env)) return json({ error: 'Unknown request.' }, 404);
            if (Object.keys(body).length !== 1 || !Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0) return json({ error: 'Invalid request.' }, 400);
            const result = await registryRequest(env, 'participation-stop', { sid: session.access.sid, version: session.access.version, exp: session.access.exp, request: { expectedRevision: body.expectedRevision } });
            return json(await result.json(), result.status);
        }
        if (url.pathname === '/beta/logout') {
            await disconnect(env, session);
            const result = json({ ok: true }, 200, { 'Set-Cookie': betaCookie(BETA_COOKIE, '', 0) });
            result.headers.append('Set-Cookie', betaCookie(BETA_IDENTITY_COOKIE, '', 0));
            return result;
        }
        return json({ error: 'Unknown request.' }, 404);
    }
    const gameGuestRequested = url.searchParams.get('game-guest') === '1';
    const gameGuestsAvailable = gameGuestEnabled(env);
    if (gameGuestRequested && !gameGuestsAvailable) return reply('Game invitations are unavailable.', 404);
    const requestedTable = gameGuestRequested ? url.searchParams.get('table') : null;
    if (requestedTable !== null && !validGameNightTableId(requestedTable)) return reply('This Game Night link is not valid.', 400);
    const session = await betaSession(request, env, Date.now(), { gameGuest: gameGuestRequested, tableId: requestedTable })
        || gameGuestsAvailable && !gameGuestRequested && ['GET', 'HEAD'].includes(request.method) && gameGuestAsset(assetPath)
            && await betaGameGuestAssetSession(request, env);
    const guestNavigation = gameGuestRequested && assetPath === LOBBY_PAGE && ['GET', 'HEAD'].includes(request.method);
    if (!session) {
        if (musicPage) return reply(REHEARSAL_ENTRY, 401, 'text/html; charset=utf-8');
        if (guestNavigation) {
            const resumePage = GAME_GUEST_ENTRANCE.replace('<main ', '<main data-resume-guest ')
                .replace('Checking your invitation…', 'Connecting…');
            return reply(request.method === 'HEAD' ? null : resumePage, 401, 'text/html; charset=utf-8');
        }
        const destination = request.headers.get('Sec-Fetch-Dest');
        if (soloBrand && !gameGuestRequested && ['GET', 'HEAD'].includes(request.method)
            && !request.headers.get('Upgrade') && (!destination || destination === 'document')
            && soloPreviewDocument(assetPath, soloBrand)) {
            if (env.HANGOUT_OPEN === '0') return reply('The demo is temporarily paused.', 503);
            return reply(request.method === 'HEAD' ? null : openDemoShell('solo-preview', soloBrand, entrySitesFromConfig(env.HANGOUT_ENTRY_SITES)), 200, 'text/html; charset=utf-8');
        }
        if (openStaff && ['GET', 'HEAD'].includes(request.method) && !request.headers.get('Upgrade')
            && ADMIN_PAGES.has(url.pathname)) return redirect('/lobby-admin/login');
        if (['GET', 'HEAD'].includes(request.method) && !request.headers.get('Upgrade')
            && [`${ROOT}lobby`, `${ROOT}lobby/`, `${ROOT}lobby/index.html`].includes(assetPath)) {
            if (openDemo) {
                const source = entrySourceFromParams(url.searchParams, entrySitesFromConfig(env.HANGOUT_ENTRY_SITES));
                const entrance = new URLSearchParams();
                if (source) entrance.set('via', source);
                const game = gameNightEntry(url.searchParams);
                if (game?.table && url.searchParams.get('arcade') === '1') {
                    entrance.set('table', game.table);
                    return redirect(MULTIPLAYER_PATH + '?' + entrance);
                }
                if (game) entrance.set('game-night', '1');
                return redirect(entrance.size ? '/?' + entrance : '/');
            }
            return reply(request.method === 'HEAD' ? null : LOBBY_ENTRANCE, 401, 'text/html; charset=utf-8', {
                'Content-Security-Policy': "default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
                'Permissions-Policy': 'camera=(), geolocation=(), microphone=()',
            });
        }
        if (['GET', 'HEAD'].includes(request.method) && ['/join', '/join/', '/join/index.html'].includes(assetPath)) {
            return reply(request.method === 'HEAD' ? null : WEB_JOIN_ENTRANCE(openDemo), 401, 'text/html; charset=utf-8', {
                'Content-Security-Policy': "default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
                'Permissions-Policy': 'camera=(), geolocation=(), microphone=()',
            });
        }
        return reply('Private invitation required. Open your invitation link.', 401);
    }
    const guest = session.access.scope === 'game-night' && gameGuestScope(session.access.gameGuest, gameRoomGrantsEnabled(env));
    if (session.access.scope === 'game-night' && !guest) return reply('This game invitation could not be confirmed.', 403);
    if (guest && !(url.pathname === '/lobby' || url.pathname === '/beta/bootstrap.js' || url.pathname === '/beta/state'
        || arcadePath(url.pathname) && arcadeGame(url.pathname) === guest.game
        || ['GET', 'HEAD'].includes(request.method) && (assetPath === LOBBY_PAGE || gameGuestAsset(assetPath)))) {
        return reply('This invitation is for your Game Night room.', 403);
    }
    if (url.pathname === '/jam-camera-turn') {
        if (!jamCameraTurn || guest || request.method !== 'POST' || url.search || request.headers.has('Upgrade')
            || !sameOrigin(request) || request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') return json({}, 403);
        const body = await readBetaBody(request);
        if (!body || Object.keys(body).length !== 3 || typeof body.room !== 'string' || !/^#jam(?:-[a-z0-9-]{1,26})?$/.test(body.room)
            || typeof body.device !== 'string' || typeof body.preview !== 'string' || !previewKeyOk(body.preview, env.HANGOUT_PREVIEW_KEY)) return json({}, 403);
        const device = await verifyDevice(body.device, env.HANGOUT_HMAC_KEY);
        if (!device) return json({}, 403);
        // Never trust the browser's room claim or forward request headers.
        const scopeForMember = async () => {
            const result = await env.LOBBY.get(env.LOBBY.idFromName('stalemate')).fetch('https://lobby/internal/jam-music', {
                method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Jam-Camera-Device': device },
                body: JSON.stringify({ sid: session.access.sid, room: body.room }), signal: AbortSignal.timeout(5000)
            });
            if (!result.ok) return null;
            const { scope } = await result.json();
            return typeof scope === 'string' && /^[a-f0-9]{64}$/.test(scope) ? scope : null;
        };
        try {
            const scope = await scopeForMember();
            if (!scope) return json({}, 403);
            const grant = await issueJamCameraTurn(env, scope, device);
            if (grant.ok && await scopeForMember() !== scope) return json({}, 403);
            if (grant.status === 429) return json({ retryAfter: 600 }, 429, { 'Retry-After': '600' });
            if (!grant.ok) return json({}, 503);
            const { iceServers, ttl, expiresAt } = await grant.json();
            if (!Array.isArray(iceServers) || !iceServers.length || ttl !== TURN_TTL ||
                !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return json({}, 503);
            return json({ iceServers, ttl, expiresAt });
        } catch { return json({}, 503); }
    }
    if (musicPage) {
        if (url.search || session.access.scope === 'game-night' || request.headers.has('Upgrade')) return reply('Unavailable.', 403);
        if (request.method === 'GET' || request.method === 'HEAD') {
            return reply(request.method === 'GET' ? REHEARSAL_PAGE : null, 200, 'text/html; charset=utf-8', {
                'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
                'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
            });
        }
        if (request.method !== 'POST') return reply('Method not allowed.', 405);
        if (!sameOrigin(request) || request.headers.get('X-Join-Rehearsal') !== '1'
            || request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') return reply('Unavailable.', 403);
        const body = await readBetaBody(request);
        if (!body || Object.keys(body).length !== 1 || typeof body.room !== 'string'
            || !/^#[a-z0-9-]{2,30}$/.test(body.room)) return reply('Unavailable.', 403);
        return roomJoin(env, session.access.sid, body.room);
    }
    if (soloBrand) {
        if (!['GET', 'HEAD'].includes(request.method)) return reply('Method not allowed.', 405);
        if (env.HANGOUT_OPEN === '0') return reply('The demo is temporarily paused.', 503);
        const mount = SOLO_PREVIEW_MOUNTS[soloBrand];
        if (assetPath === mount || assetPath === mount.slice(0, -1)) return redirect(entrySitesFromConfig()[soloBrand].home);
        return serveDemoSoloPreview(request, env.ASSETS, headers);
    }
    if (url.pathname === '/beta/participation') {
        if (!lobbyParticipationMode(env)) return json({ error: 'Unknown request.' }, 404);
        if (request.method !== 'GET' || url.search) return json({ error: 'GET without parameters required.' }, 400);
        const result = await registryRequest(env, 'participation', { sid: session.access.sid, version: session.access.version, exp: session.access.exp });
        return json(await result.json(), result.status);
    }
    if (url.pathname === '/beta/state') return json({ kind: session.identity?.kind || 'guest', role: session.identity?.role || 'fan', emailConfigured, staffConfigured });
    if (url.pathname === '/beta/bootstrap.js') {
        const bootstrap = { preview: env.HANGOUT_PREVIEW_KEY, owner: session.identity?.kind === 'owner', ...(openDemo ? { openDemo: true } : {}) };
        if (rehearsal && !guest) bootstrap.roomMusic = true;
        if (jamCameraTurn && !guest) bootstrap.jamCameraTurn = true;
        if (!guest && env.FIXTURE_ARCADE_PREVIEW_HOST === url.host && /^[a-f0-9]{64}$/.test(env.HANGOUT_BETA_INVITE_KEY || '')) {
            bootstrap.roomSharePath = '/join/' + env.HANGOUT_BETA_INVITE_KEY;
        }
        if (guest) bootstrap.gameGuest = { room: guest.room, ref: guest.ref, game: guest.game, match: guest.match, tableId: guest.tableId, sessionRef: await gameGuestSessionRef(session.access.sid), ...(guest.watch ? { watch: true } : {}) };
        return reply(`window.HangoutBootstrap=${JSON.stringify(bootstrap)};window.HangoutEntrySites=${JSON.stringify(Object.values(entrySitesFromConfig(env.HANGOUT_ENTRY_SITES)))};${lobbyParticipationMode(env) ? 'window.HangoutParticipationControls=true;' : ''}${guest ? '' : "try{sessionStorage.setItem('hangout-preview',window.HangoutBootstrap.preview);sessionStorage.setItem('hangout-owner',window.HangoutBootstrap.owner?'1':'0');}catch{}"}`, 200, 'text/javascript');
    }
    if (url.pathname === '/lobby-owner/login' || url.pathname === '/lobby-admin/login') {
        if (request.method !== 'GET') return reply('GET required.', 405);
        if (!betaAccessConfigured(env)) return reply('Email verification is not configured. Guest chat is still available from your invitation.', 503);
        const owner = url.pathname === '/lobby-owner/login';
        const gate = await (owner ? ownerGate : adminGate)(request, env, deps);
        if (!gate.ok) {
            console.warn('hangout.access-denied', owner ? 'owner' : 'staff', gate.check || gate.reason);
            return reply(owner ? 'Verified email sign-in required.' : 'Restricted moderator sign-in required.', gate.status);
        }
        await disconnect(env, session);
        const profile = { kind: owner ? 'owner' : 'staff', account: await accountId(gate.identity.email, env.HANGOUT_HMAC_KEY),
            role: owner ? 'fan' : gate.identity.role, admin: !owner, expiresAt: Math.min(session.access.exp, gate.identity.expiresAt) };
        const next = await newAccess(env, { exp: session.access.exp, demo: session.access.demo === true, ip: request.headers.get('CF-Connecting-IP') || '0.0.0.0', profile });
        const identity = { v: 1, sid: next.access.sid, exp: Math.min(next.access.exp, gate.identity.expiresAt), kind: owner ? 'owner' : 'staff', email: gate.identity.email, role: owner ? 'fan' : gate.identity.role };
        const token = await signBeta('identity', identity, env.HANGOUT_HMAC_KEY);
        const result = redirect(owner ? `${ROOT}lobby/?owner=1${url.searchParams.get('entry-return') === '1' ? '&entry-return=1' : ''}` : `${ROOT}admin/?signed-in=1`, { 'Set-Cookie': betaCookie(BETA_IDENTITY_COOKIE, token, identity.exp - Date.now()) });
        result.headers.append('Set-Cookie', next.cookie);
        return result;
    }
    if (arcadePath(url.pathname) || mediaPath(url.pathname)) {
        if (!(mediaPath(url.pathname) ? mediaEnabled(env) : arcadeEnabled(env, arcadeGame(url.pathname)))) return reply('Room service unavailable.', 404);
        if (!sameOrigin(request) || url.search && (!guest || url.search !== scopedGuestQuery(requestedTable))) return reply('Admission denied.', 403);
        const issuing = url.pathname.endsWith('-ticket');
        if (issuing ? request.method !== 'POST' || !/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || '')
            : request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return reply('Invalid match request.', 400);
        const scope = issuing ? arcadeRoomRequest(await readBetaBody(request)) : null;
        if (issuing && !scope) return reply('Current room required.', 400);
        if (guest && scope && (scope.room !== guest.room || scope.ref !== guest.ref)) return reply('This invitation is for your Game Night room.', 403);
        const next = new Headers(request.headers);
        next.delete('Cookie');
        next.delete('Content-Length');
        next.set('X-Hangout-Arcade', JSON.stringify({ scope, session: {
            betaSid: session.access.sid, betaInviteVersion: session.access.version
        } }));
        const forward = new Request(url, { method: request.method, headers: next });
        return env.LOBBY.get(env.LOBBY.idFromName('stalemate')).fetch(forward);
    }
    if (['/lobby', '/lobby-owner', '/lobby-admin'].includes(url.pathname)) {
        if (env.HANGOUT_OPEN === '0' && url.pathname !== '/lobby-admin') return reply('The community is temporarily paused. Please try again later.', 503);
        if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return reply('WebSocket required.', 426);
        if (!sameOrigin(request) || !previewKeyOk(url.searchParams.get('preview'), env.HANGOUT_PREVIEW_KEY)) return reply('Admission denied.', 403);
        if (guest && url.searchParams.get('game-room') !== guest.ref) return reply('This invitation is for a different Game Night room.', 403);
        let identity = { role: 'fan', email: '', admin: false, account: '' };
        if (url.pathname !== '/lobby') {
            if (!staffConfigured) return reply('Email verification is not configured.', 503);
            const gate = await (url.pathname === '/lobby-owner' ? ownerGate : adminGate)(request, env, deps);
            if (!gate.ok) return reply('Verified sign-in required.', gate.status);
            if (openStaff && !matchingStaff(session, gate.identity)) return reply('Restricted moderator sign-in required.', 403);
            identity = { ...identity, ...(url.pathname === '/lobby-admin' ? gate.identity : {}), account: await accountId(gate.identity.email, env.HANGOUT_HMAC_KEY), expiresAt: Math.min(session.access.exp, gate.identity.expiresAt) };
        } else if (!await checkTurnstile(request, env, url, deps)) return reply('Guest verification failed. Please try again.', 403);
        let dev = await verifyDevice(url.searchParams.get('dev'), env.HANGOUT_HMAC_KEY);
        const fresh = !dev;
        if (!dev) dev = newDeviceId();
        Object.assign(identity, { betaSid: session.access.sid, betaInviteVersion: session.access.version, expiresAt: identity.expiresAt || session.access.exp, dev, iph: await ipHash(request.headers.get('CF-Connecting-IP') || '0.0.0.0', env.HANGOUT_HMAC_KEY), devToken: fresh ? await signDevice(dev, env.HANGOUT_HMAC_KEY) : null, ...(guest ? { gameGuest: guest } : {}) });
        let status;
        try { status = (await env.QUOTA.get(env.QUOTA.idFromName('global')).fetch('https://quota/take', { method: 'POST' })).status; }
        catch { status = 503; }
        if (status !== 200) return reply('Community connection allowance unavailable. Please try again later.', status === 429 ? 429 : 503);
        const next = new Headers(request.headers); next.set('X-Hangout-Identity', JSON.stringify(identity));
        return env.LOBBY.get(env.LOBBY.idFromName('stalemate')).fetch(new Request(request, { headers: next }));
    }
    if (url.pathname === '/room' || url.pathname === '/turn') {
        if (!sameOrigin(request)) return reply('Admission denied.', 403);
        if (lobbyParticipationMode(env)) return reply('This media path is unavailable under the current participation permissions.', 503);
        if (env.HANGOUT_OPEN === '0') return reply('The community is temporarily paused.', 503);
        // No current non-retrying session/start fence spans this external
        // credential issuer. Keep it unavailable in the new authority mode.
        if (url.pathname === '/turn' && env.HANGOUT_SESSION_AUTHORITY === 'lobby-v1') return reply('Relay credentials are temporarily unavailable.', 503);
        let next = request;
        if (url.pathname === '/room') {
            const trusted = new Headers(request.headers);
            trusted.set('X-Hangout-Beta-Session', JSON.stringify({ betaSid: session.access.sid, betaInviteVersion: session.access.version, expiresAt: session.access.exp }));
            next = new Request(request, { headers: trusted });
        }
        return worker.fetch(next, { ...env, HANGOUT_EXTRA_ORIGINS: url.origin });
    }
    if (adminAsset) {
        if (session.identity?.kind !== 'staff') return reply('Restricted moderator sign-in required.', 403);
        if (openStaff) {
            const gate = await adminGate(request, env, deps);
            if (!gate.ok || !matchingStaff(session, gate.identity)) return reply('Restricted moderator sign-in required.', 403);
        }
    }
    if (lobbyParticipationMode(env) && (assetPath === '/join' || assetPath.startsWith('/join/'))) return reply('This audio path is unavailable under the current participation permissions.', 503);
    if (!['GET', 'HEAD'].includes(request.method)) return reply('Method not allowed.', 405);
    const asset = await env.ASSETS.fetch(request);
    if (assetPath === '/join' || assetPath.startsWith('/join/')) {
        // Web Join is a separate opt-in audio client. Keep its stricter policy
        // and omit the chat bootstrap; invitation admission above still applies.
        const result = new Response(asset.body, asset);
        for (const [key, value] of Object.entries(headers)) result.headers.set(key, value);
        const inRoom = rehearsal && (assetPath === '/join' || assetPath === '/join/' || assetPath === '/join/index.html')
            && url.search === '?in-room=1';
        result.headers.set('Content-Security-Policy', inRoom
            ? WEB_JOIN_CSP.replace("frame-ancestors 'none'", "frame-ancestors 'self'") : WEB_JOIN_CSP);
        result.headers.set('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
        return result;
    }
    if (!asset.headers.get('Content-Type')?.includes('text/html')) {
        const result = new Response(asset.body, asset); for (const [key, value] of Object.entries(headers)) result.headers.set(key, value); return result;
    }
    const contact = String(env.HANGOUT_MODERATION_CONTACT || '').trim();
    const contactHtml = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,63}$/i.test(contact)
        ? `<a data-contact href="mailto:${contact}">${contact}</a>`
        : '<b data-contact>Moderation contact is not configured yet. Use the in-chat Report action to contact community moderators.</b>';
    const page = (await asset.text()).replace(/(<meta name="hangout-relay" content=")[^"]*(")/g, `$1${url.origin.replace(/^http/, 'ws')}$2`)
        .replace(/(<meta name="hangout-turn" content=")[^"]*(")/g, `$1${!openDemo && hangoutTurnServiceEnabled(env) ? `${url.origin}/turn` : ''}$2`)
        .replace(/(<meta name="hangout-turnstile" content=")[^"]*(")/g, `$1${String(env.HANGOUT_TURNSTILE_SITEKEY || '').replace(/[^A-Za-z0-9_-]/g, '')}$2`)
        .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/gi, '').replace(/<script[^>]*goatcounter[^>]*><\/script>/gi, '')
        .replace(/<b data-contact>[\s\S]*?<\/b>/, contactHtml)
        .replace('<head>', `<head><script src="/beta/bootstrap.js${guest ? scopedGuestQuery(requestedTable) : ''}"></script>`);
    const webJamReturn = !guest && assetPath === LOBBY_PAGE && gameRoomGrantsEnabled(env) && url.search === '?webjam-return=1';
    const content = guest && assetPath === LOBBY_PAGE ? page
        .replace('<main class="gate" data-gate>', '<main class="gate" data-gate hidden>')
        .replace('<main class="gate" data-game-guest-connecting hidden>', '<main class="gate" data-game-guest-connecting>')
        .replace('<h1 data-game-guest-title>Game Night</h1>', `<h1 data-game-guest-title>${gameNightLabels[guest.game]}</h1>`)
        : webJamReturn ? page.replace('<body>', '<body data-webjam-return>') : page;
    const musicFrame = rehearsal && !guest && (assetPath === LOBBY_PAGE || assetPath === LOBBY_PAGE + 'index.html');
    return reply(content, asset.status, 'text/html; charset=utf-8', musicFrame
        ? { 'Content-Security-Policy': CSP.replace('frame-src ', "frame-src 'self' ") } : {});
}
export async function betaFetch(request, env, deps = {}) {
    try { return await betaRequest(request, env, deps); }
    catch (error) { if (error instanceof BetaSessionUnavailable) return json({ error: error.message }, error.status); throw error; }
}
export default { fetch: betaFetch };
