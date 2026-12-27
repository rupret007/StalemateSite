// Hang Out lobby engine: an old-school IRC network in one authoritative place (one Durable Object, one writer,
// so no netsplits and no "first in gets @"). Pure logic, no I/O: the Worker DO and the local dev relay both
// drive it, and unit tests drive it directly. Every permission is checked here, never in the browser.
import { ROOM_TTL, LOG_TTL, OWNER_TRANSFER_TTL, roomRecord, validRoom, createRateLimits } from './community-state.mjs';
import { badLink, checkNick, checkText, containsReportCredential, defaultLists, normalize } from './filter.mjs';
import { actSnapshot, allowedMediaDescription, applyClear, applyStroke, applyVideo, cleanRtc, parseActFrame, PAINT_KINDS, VIDEO_KINDS } from './lobby-act.mjs';
import { messageReceipt, receiptDigest } from './message-receipts.mjs';
import { discordCallLink, externalGameLink, gameNightInvite, gameNightLabels, gameNightRoomName, newGameNightRoomName, webJamRoomName } from '../../r/45662413410ed051/lobby/game-night.mjs';
import { personRoomProjection } from './lobby-effect-records.mjs';
import { TRANSPORT_CONTROL_BLOCK } from './transport-budget.mjs';
import { ENTRY_SITES, normalizeEntrySource } from '../../r/45662413410ed051/entry-sites.mjs';
import { createParticipationCheckpoint, ParticipationCheckpointLimitError } from './participation-checkpoint.mjs';
import { validPublicReportOrigin } from './lobby-incident-sources.mjs';

export const BOT = 'StaleBot';
export const LOBBY = '#stalemate';
export const LOBBY_LABEL = '#lobby';
const channelLabel = name => name === LOBBY ? LOBBY_LABEL : name === LOBBY_LABEL ? `${name} (room)` : name;
// A stored report is queued evidence. These strings must not say a moderator
// received it, is present, or is reading it now.
// Keep the durable row compatible with releases that validate its exact keys.
// User-written chat context is prefixed with a nickname; only the server can
// insert this standalone entry.
export const REPORT_SAFETY_MARKER = 'Reporter selected a safety concern';
export const REPORT_QUEUED_LABEL = 'Queued for review when a moderator is available';
const REPORT_REASONS = new Map([
    ['harassment', 'Harassment or hate'], ['media', 'Camera or audio behavior'], ['threat', 'Threat or safety concern'],
    ['spam', 'Spam or scam'], ['other', 'Other']
]);
// The reserved prefix cannot come from the timestamp and sequence of a chat
// message. The ID still fits the stored queue format during a rollback.
// Keep the room instance in the report ID so existing durable report rows
// remain readable by older releases. A room report has no target device.
const roomReportId = id => typeof id === 'string' && /^m0room[a-f0-9]{64}$/.test(id);
const roomReportSubject = 'room-report';
const personReportId = id => typeof id === 'string' && /^m0person(?:[a-f0-9]{32}){1,2}$/.test(id);
// Older clients send only a request nonce. Retain their reports without a room shortcut.
const personReportRoom = id => personReportId(id) && id.length === 72 ? id.slice(8, 40) : '';
const reportCredentialHint = 'Remove the access code or private invitation link from your note, then send the report again.';
const reportNoteContainsCredential = note => typeof note === 'string' && note.length <= 200 && containsReportCredential(normalize(note, 200));

function reportDetails(reason, note) {
    const label = REPORT_REASONS.get(reason);
    if (!label || typeof note !== 'string' || note.length > 200) return '';
    const detail = normalize(note, 200);
    return detail ? `${label} · ${detail}` : label;
}
function reportedSafetyConcern(text) {
    const label = REPORT_REASONS.get('threat');
    return text === label || text.startsWith(label + ' · ');
}
export const REPORT_QUEUED_NOTICE = `${REPORT_QUEUED_LABEL}. This is not a promise that someone is reading it now. Appeals are in House rules.`;
export const REPORT_ALREADY_QUEUED_NOTICE = 'Already in the report queue. That is not proof a moderator has read it.';
const REPORT_REVIEWED_NOTICE = 'This report has already been reviewed. Use the moderation contact in House rules to share new details.';
export const KINDS = Object.freeze({ chat: '💬 Chat', bobross: '🎨 Bob Ross paint-along', watch: '📺 Watch together', jam: '🎸 Jam', game: '🎮 Game Night' });
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const AI_REVIEW_CATEGORIES = Object.freeze([
    'harassment', 'harassment/threatening', 'hate', 'hate/threatening', 'illicit', 'illicit/violent',
    'self-harm', 'self-harm/intent', 'self-harm/instructions', 'sexual', 'sexual/minors', 'violence', 'violence/graphic'
]);
const AI_CATEGORY_SET = new Set(AI_REVIEW_CATEGORIES);
const AI_REVIEW_MAX = 100;
const AI_REVIEW_TTL = DAY;
const MODERATION_QUEUE_MAX = 100;
const MODERATION_QUEUE_TTL = DAY;
const REPORT_CAPACITY_REFUSAL_LOG = 'report-intake-full';
const ROOM_STATE_MAX_BYTES = 8 * 1024 * 1024;
const ROOM_GROWTH_RESERVE = 16 * 1024;
const SESSION_STATE_BYTES = 2 * 1024 * 1024;
const SESSION_CONNECTIONS = 200;
const SESSION_PREFERENCES = 50;
const SESSION_PM_PAIRS = 2000;
const SESSION_PM_PENDING = 1000;
const PM_PENDING_TTL = 10 * MIN;
const RECEIPT_MAX = 1000;
const RECEIPT_STATE_BYTES = 1024 * 1024;
const encoder = new TextEncoder();

export const LOBBY_LIMITS = Object.freeze({
    lobbyMax: 150,
    roomMax: 8,
    roomsListed: 30,
    burst: 5,
    perSecond: 1,
    maxChars: 300,
    perDeviceDay: 200,
    frameBytes: 2048,
    actFrameBytes: 16384,
    actBurst: 24,
    actPerSecond: 10,
    framesPerConnection: 4000,
    defaultSlow: 3,
    nickEvery: 60 * 1000,
    kickCooldown: 10 * MIN,
    ipBan: DAY,
    reportsToHide: 3,
    listMax: 2000,                    // words per filter list
    banMax: 5000,                     // stored bans
    roomBanMax: 500,                  // bans per room
    reportsCamOff: 2,
    pmMinLobbyMs: 2 * MIN,
    pmPendingMax: 5,
    moderationContext: 50, // in-memory report context; never replayed to visitors
    emptyRoomClose: 10 * MIN,
    requestBudget: 40000, // the lobby's share of the free 100k DO requests/day
    modlogKeep: 2000,
    roomStateBytes: ROOM_STATE_MAX_BYTES,
    webJoinOrigins: [] // WebJam Web Join (#388) page origin(s); empty = browser join hook stays off
});

export const HELP = [
    'Everyone: /join #room  /part  /quit  /nick NewNick  /me does a thing  /msg nick text  /query nick  /whois nick',
    '          /away [reason]  /ignore nick  /unignore nick  /list  /names  /topic  /slap nick  /report nick  /help',
    'PMs:      /accept nick  /decline nick  /block nick  /unblock nick  /pm on|off   (a PM opens only after they accept)',
    'Jam @:    /jamlink webjam://…  (from the WebJam desktop app)  /jamlink clear',
    'Room @:   /topic text  /kick nick [why]  /ban nick [why]  /unban mask  /invite nick  /op /deop /voice /devoice nick',
    '          /mode +m|-m +i|-i +k key|-k +l N|-l +S secs|-S +C|-C +Q|-Q   /close',
    'Owners: /register  /cohost add|remove nick  /transfer nick  /acceptowner  /unregister',
    'Site MOD: /mute nick 10m  /gban nick why  /purge nick  /camoff all  /close #room',
    '          /approve id  /dismiss id  /aidismiss id  /delete id  /log',
    'Band @:   /shield  /shieldoff  /lobby lock|readonly|unlock  /filter block|hold|allow|del word'
];

// Exact shape checks only: we never fetch, parse or rewrite WebJam's invite (WebJam's invitation_ingress owns that).
export function validWebjamInvite(link) {
    const s = String(link || '');
    return /^webjam:\/\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]{8,1800}$/.test(s) && !/[\s<>"`]/.test(s) ? s : '';
}
// WebJam's Copy Invite includes prose and, for direct-STUN sessions, a sealed
// webjam-signal line. Its paste boundary accepts at most 8,192 characters. Keep
// that complete message opaque; the desktop app validates its protocol.
export function validWebjamInvitation(message) {
    if (typeof message !== 'string' || !message || message.length > 8192 || encoder.encode(message).byteLength > 8192
        || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(message)) return '';
    const links = message.split(/\s+/).filter((token) => token.startsWith('webjam://'));
    return links.length === 1 && validWebjamInvite(links[0]) ? message : '';
}
export function validWebJoin(link, origins = []) {
    let u;
    try { u = new URL(String(link || '')); } catch (e) { return ''; }
    if (u.protocol !== 'https:' || !origins.includes(u.origin) || !u.hash || u.search) return '';
    return u.href.length <= 2000 ? u.href : '';
}

// Only the official Web Join fragment has a known deadline. Other allowlisted
// handoffs remain opaque, even when an older provider also uses a field named e.
const WEB_JOIN_MAX_WINDOW_MS = 630000;
function webJoinDeadline(link) {
    const url = new URL(link);
    if (url.pathname !== '/join/') return null;
    const fields = new URLSearchParams(url.hash.slice(1));
    if ([...fields].length !== 4 || !['k', 's', 'g', 'e'].every(key => fields.getAll(key).length === 1)) return null;
    const capability = fields.get('k'), session = fields.get('s');
    // Exactly 32 bytes in base64url, with canonical final padding bits.
    if (!/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(capability) || /^A+$/.test(capability)
        || !/^[0-9a-f]{64}$/.test(session) || /^0+$/.test(session)) return null;
    const generation = fields.get('g'), seconds = fields.get('e');
    if (!/^[1-9][0-9]*$/.test(generation) || Number(generation) > 0xffffffff
        || !/^[1-9][0-9]*$/.test(seconds) || !Number.isSafeInteger(Number(seconds))) return null;
    return Number(seconds) * 1000;
}
// Accept a plain Jamulus server address, never a URL, credential or invite.
export function validJamulusAddress(value) {
    if (typeof value !== 'string') return '';
    const address = value.trim();
    if (address.length > 259) return '';
    const match = /^(\[[a-f\d:.]+\]|[a-z\d.-]+)(?::(\d{1,5}))?$/i.exec(address);
    if (!match || match[2] && (+match[2] < 1 || +match[2] > 65535)) return '';
    const host = match[1];
    if (host.startsWith('[')) {
        try { new URL('http://' + host); } catch { return ''; }
    } else if (!host.split('.').every(label => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))) return '';
    return address;
}
// Compare validated addresses only. Preserve the host's spelling for Join/Copy.
// DNS lookups would expose private addresses and aren't needed for literal IPv6.
function jamulusEndpoint(address) {
    const [, host, port] = /^(\[.+\]|[^:]+)(?::(\d+))?$/.exec(address);
    const name = host.startsWith('[') ? new URL('http://' + host).hostname : host.toLowerCase();
    return name + ':' + (port ? Number(port) : 22124);
}
const lc = (s) => String(s || '').toLowerCase();
const parseDuration = (s, fallback) => {
    const m = /^(\d{1,4})(s|m|h|d)?$/.exec(String(s || ''));
    if (!m) return fallback;
    return Number(m[1]) * ({ s: 1000, m: MIN, h: HOUR, d: DAY }[m[2] || 'm']);
};

// Role x command matrix (exported for the permission tests). scope: who may run it.
//   any = everyone, chanop = @ in that channel (founder/op/band), band = band or owner only.
export const COMMANDS = Object.freeze({
    register: 'any', cohost: 'any', transfer: 'any', acceptowner: 'any', unregister: 'any', join: 'any', part: 'any', quit: 'any', nick: 'any', me: 'any', msg: 'any', query: 'any', whois: 'any', away: 'any',
    ignore: 'any', unignore: 'any', list: 'any', names: 'any', topic: 'any', slap: 'any', help: 'any', report: 'any',
    accept: 'any', decline: 'any', block: 'any', unblock: 'any', pm: 'any', cam: 'any', gameopen: 'any',
    kick: 'chanop', ban: 'chanop', unban: 'chanop', invite: 'chanop', op: 'chanop', deop: 'chanop', voice: 'chanop',
    devoice: 'chanop', jamlink: 'chanop', discord: 'chanop', gameoutside: 'chanop', mode: 'chanop', close: 'chanop', lock: 'chanop',
    mute: 'moderator', gban: 'moderator', purge: 'moderator', shield: 'band', shieldoff: 'band', lobby: 'band', filter: 'band',
    camoff: 'moderator', approve: 'moderator', dismiss: 'moderator', aidismiss: 'moderator', privatereport: 'moderator', log: 'moderator', delete: 'moderator', reportdelete: 'moderator', slow: 'band'
});
// These commands choose their own explicit target or have a documented global
// effect. Every other command needs a real channel, never an implicit fallback
// from a private conversation or a channel that has disappeared.
const CONTEXT_INDEPENDENT_COMMANDS = new Set([
    'join', 'gameopen', 'quit', 'nick', 'msg', 'query', 'whois', 'away', 'ignore', 'unignore', 'list', 'help',
    'accept', 'decline', 'block', 'unblock', 'pm', 'mute', 'gban', 'purge', 'shield', 'shieldoff',
    'lobby', 'filter', 'slow', 'approve', 'dismiss', 'aidismiss', 'privatereport', 'log', 'delete', 'reportdelete'
]);
const isPrivateContext = where => typeof where === 'string' && /^pm:/i.test(where);
const validPmRef = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const PERSON_COMMANDS = new Set(['msg', 'query', 'whois', 'ignore', 'unignore', 'block', 'unblock', 'slap',
    'kick', 'ban', 'invite', 'op', 'deop', 'voice', 'devoice', 'cohost', 'transfer', 'mute', 'gban', 'purge']);
const NAMED_PERSON_COMMANDS = new Set([...PERSON_COMMANDS, 'accept', 'decline', 'report', 'mode']);
const JAMULUS_SOCKET_UPDATE = Symbol('Jamulus socket update');
const PERSON_ROOM_COMMANDS = new Set(['slap', 'kick', 'ban', 'invite', 'op', 'deop', 'voice', 'devoice', 'cohost', 'transfer']);

export function createLobby({ now = () => Date.now(), send: sendImpl = () => {}, close: closeImpl = () => {}, persist: persistImpl = () => {}, deferPresence: deferPresenceImpl = null, updateJamulusSocket = null, participation = null, effectCommit = null, incidentSources = false, moderationAlerts = false, moderationAlertStatus = null, openGuestDemo = false, openRooms = openGuestDemo, gameNight = false, webJamChess = false, bandJamulusServer, reviewPublicText = null, aiModerationStatus = () => ({ enabled: false, mode: 'review-only', state: 'disabled' }), limits = LOBBY_LIMITS } = {}) {
    const bandServer = validJamulusAddress(bandJamulusServer);
    const bandEndpoint = bandServer && jamulusEndpoint(bandServer);
    if (typeof incidentSources !== 'boolean') throw Error('incident-source-configuration');
    const L = { ...LOBBY_LIMITS, ...limits };
    const entrySites = L.entrySites || ENTRY_SITES;
    const roomStateLimit = Math.max(32768, Math.min(ROOM_STATE_MAX_BYTES, Number(L.roomStateBytes) || ROOM_STATE_MAX_BYTES));
    const conns = new Map();          // connId -> conn
    const channels = new Map();       // lc(name) -> channel
    const banReviewRefs = new WeakMap(); // exact stored rule -> review handle, invalidated by restart
    const pm = new Map();             // exact connection pair -> consent; device IDs are rate limits, never consent grants
    const devStats = new Map();       // dev -> {day, msgs}
    let seq = 0;
    let channelGeneration = 0;
    const rates = createRateLimits(now);
    let roomsBroken = false;
    let outputBatch = null;
    let closeBatch = null;
    let evidenceWrites = null;
    let roomBanAlert;
    let pendingCommits = 0;
    let deferredAdmin = false;
    let controlled = null, participationBusy = false, participationBroken = false, safetyDrainScheduled = false;
    const safetyQueue = [];
    const participationConfigured = participation !== null;
    const jamulusSocketsEnabled = typeof updateJamulusSocket === 'function' && !participationConfigured;
    const participationReady = participation && ['prepare', 'allows', 'commit', 'providerAllowed', 'startProvider', 'revisionFor'].every(name => typeof participation[name] === 'function');
    const effectCommitConfigured = effectCommit !== null;
    const effectCommitReady = effectCommit && ['prepare', 'commit'].every(name => typeof effectCommit[name] === 'function');
    const commitConfigured = participationConfigured || effectCommitConfigured;
    const publishFrame = (id, frame) => frame.t === JAMULUS_SOCKET_UPDATE
        ? updateJamulusSocket?.(id, frame.room, frame.handoff) : sendImpl(id, frame);
    const send = (id, frame) => {
        if (!controlled) return publishFrame(id, frame);
        controlled.bytes += encoder.encode(JSON.stringify(frame)).byteLength;
        if (controlled.frames.length >= 8192 || controlled.bytes > 16 * 1024 * 1024) { controlled.capacity = true; return; }
        controlled.frames.push([id, frame]);
    };
    const close = (id, code, reason) => controlled ? controlled.closes.push([id, code, reason]) : closeImpl(id, code, reason);
    const deferPresence = typeof deferPresenceImpl === 'function' ? marker => controlled ? controlled.presence.push(marker) : deferPresenceImpl(marker) : null;
    const alertEvent = (kind, site) => moderationAlerts ? {
        kind, site: site === 'rad-dad' || site === 'stalemate' ? site : '',
        id: crypto.randomUUID().replaceAll('-', '')
    } : undefined;
    const persist = (kind, value, alerts) => {
        if (controlled) {
            controlled.effectBytes += encoder.encode(JSON.stringify(value)).byteLength;
            if (alerts?.length) controlled.effectBytes += encoder.encode(JSON.stringify(alerts)).byteLength;
            if (controlled.effects.length >= 128 || controlled.effectBytes > 16 * 1024 * 1024) { controlled.capacity = true; return; }
            controlled.effects.push(alerts?.length ? [kind, structuredClone(value), alerts] : [kind, structuredClone(value)]); return;
        }
        if (commitConfigured) throw new Error('Controlled effect transaction required');
        const required = kind === 'moderation-queue' || kind === 'net';
        let task;
        try { task = alerts?.length ? persistImpl(kind, value, alerts) : persistImpl(kind, value); }
        catch (error) { if (!required) throw error; task = Promise.reject(error); }
        if (required && evidenceWrites) evidenceWrites.push(task);
        // Outside a durable command, keep the original promise available to an
        // awaiting caller while handling a connection/heartbeat write rejection.
        else if (required && task && typeof task.catch === 'function') task.catch(storageUnavailable);
        return task;
    };
    const net = {
        bans: [],                     // {mask, reason, by, at, until}
        kicks: {},                    // dev -> until
        mutes: {},                    // dev -> until
        lock: 'off',                  // off | readonly | closed
        shield: false,
        shieldAuto: false,
        lockAuto: false,              // saved safety state (including legacy locks/corruption): explicit band recovery only
        lists: defaultLists(),
        modlog: [],
        lastBand: now(),
        budget: { day: '', requests: 0 },
        reportsToHide: L.reportsToHide,
        // Privacy-safe aggregates only: counts per UTC hour / kind / action. No nicks, devices or IPs.
        stats: { hours: {}, kinds: {}, rooms: {}, mod: {}, reports: { made: 0, autoHidden: 0, dismissed: 0, actioned: 0 } }
    };
    const hourKey = () => new Date(now()).toISOString().slice(0, 13);
    const bump = (obj, key, n = 1) => { obj[key] = (obj[key] || 0) + n; };
    function statHour() {
        const k = hourKey();
        const h = net.stats.hours[k] || (net.stats.hours[k] = { joins: 0, peak: 0, lines: 0 });
        const keys = Object.keys(net.stats.hours);
        if (keys.length > 24 * 30) for (const old of keys.sort().slice(0, keys.length - 24 * 30)) delete net.stats.hours[old];
        return h;
    }
    function statPeak() { const h = statHour(); h.peak = Math.max(h.peak, [...conns.values()].filter(isNamedParticipant).length); }
    const reports = new Map();        // msgId -> {devs:Set, iphs:Set, ch, from, text, hidden, at}
    const held = new Map();           // msgId -> pending line
    const lines = new Map();          // msgId -> line (recent, for reports/purge)
    const lineMeta = new Map();       // immutable author device + actual recipient connections; never sent to visitors
    const receipts = new Map();       // bounded text digests + delivery metadata; no ordinary chat or PM bodies
    const receiptSizes = new Map();   // exact UTF-8 record sizes; avoid re-encoding the whole queue per line
    let receiptBytes = 2;             // serialized [] plus records and commas
    let receiptRevision = 0;
    const heldChannels = new Map();   // original channel object for live held-message approval; never restored
    const aiPending = new Map();      // current message + channel object identities; never persisted
    const aiRoomEpoch = new WeakMap(); // a fresh token whenever a room becomes restricted
    const aiReviews = new Map();      // bounded admin-only evidence, separate from chat and network snapshots
    const participationMedia = new Map(); // connection -> required active browser media actions; never public
    function noteParticipationMedia(c, ...actions) {
        if (!participationConfigured) return;
        if (!participationMedia.has(c.id)) participationMedia.set(c.id, new Set());
        for (const action of actions) participationMedia.get(c.id).add(action);
    }

    function participationAllows(c, action, peer = null, record = true, providerReady = false) {
        if (!participationConfigured) return true;
        providerReady ||= ['externalProvider', 'aiPublicReview'].includes(action);
        return !!(participationReady && controlled && participation.allows(controlled.context, { actorId: c?.id, action,
            ...(peer ? { peerId: peer.id } : {}), ...(providerReady ? { providerReady: true, publicTextEligible: true } : {}) }, record));
    }
    function requireParticipation(c, action, peer = null) {
        if (!participationAllows(c, action, peer)) throw Object.assign(new Error('participation-denied'), { participationDenied: true });
    }
    // Bindings come from trusted admission/live sockets, never saved metadata or
    // browser frames. Existing adapters keep absent optional fields absent.
    const bindingFields = ['iph', 'expiresAt', 'betaSid', 'betaInviteVersion', 'authorityRef', 'authorityRevision', 'gameGuest'];
    const connectionBinding = c => Object.fromEntries(bindingFields.filter(key => c[key] !== undefined).map(key => [key, c[key]]));
    const connectionView = c => ({ id: c.id, dev: c.dev, account: c.account, role: c.role, admin: c.admin, ...connectionBinding(c) });
    const SAFE_COMMANDS = new Set(['help', 'h', '?', 'list', 'names', 'who', 'whois', 'w',
        'ignore', 'unignore', 'unblock', 'decline', 'deny', 'pm', 'admin-refresh', 'dismiss', 'aidismiss', 'privatereport', 'delete', 'reportdelete', 'purge', 'mute', 'gban', 'shield', 'shieldoff', 'lobby', 'filter', 'slow', 'camoff', 'log']);
    const CHECKPOINT_FALLBACK_COMMANDS = new Set(['block', 'report', 'part', 'leave', 'quit', 'exit', 'bye']);
    function safetyMessage(raw, checkpointFallback = false) {
        const maxBytes = Math.min(L.frameBytes, L.actFrameBytes);
        if (typeof raw !== 'string' || raw.length > maxBytes || encoder.encode(raw).byteLength > maxBytes) return false;
        try {
            const frame = JSON.parse(raw);
            if (frame?.t === 'report') return true;
            const command = frame?.t === 'cmd' && typeof frame.name === 'string' ? lc(frame.name)
                : frame?.t === 'say' && typeof frame.text === 'string' && frame.text.startsWith('/') && !frame.text.startsWith('//')
                    ? lc(normalize(frame.text, 400).slice(1).split(' ')[0]) : '';
            if (CHECKPOINT_FALLBACK_COMMANDS.has(command)) return true;
            if (checkpointFallback) return false;
            if (frame?.t === 'admin-refresh' || frame?.t === 'cam' && !frame.on
                || frame?.t === 'entry-source' && !normalizeEntrySource(frame.source, entrySites)) return true;
            return SAFE_COMMANDS.has(command);
        } catch { return false; }
    }
    // Only block, report and leave can reach these undo records. Record shallow
    // changes at the mutation sites, keeping unrelated graphs out of recovery.
    function rememberSafetyFields(object, ...keys) {
        const rollback = controlled?.safetyRollback;
        if (!rollback) return;
        for (const key of keys) {
            const descriptor = Object.getOwnPropertyDescriptor(object, key);
            rollback.undo.push(() => {
                if (descriptor) Object.defineProperty(object, key, descriptor);
                else delete object[key];
            });
        }
    }
    function rememberSafetyCollection(collection) {
        const rollback = controlled?.safetyRollback;
        if (!rollback || rollback.collections.has(collection)) return;
        const entries = [...collection];
        rollback.collections.add(collection);
        rollback.undo.push(() => {
            if (Array.isArray(collection)) { collection.splice(0, collection.length, ...entries); return; }
            collection.clear();
            if (collection instanceof Map) for (const [key, value] of entries) collection.set(key, value);
            else for (const value of entries) collection.add(value);
        });
    }
    // Opening a guest socket and claiming its first public nickname have
    // no peer consent dependency. Never infer this from client fields.
    const ordinaryGuest = c => c?.role === 'fan' && !c.admin && !c.account && !c.gameGuest;
    function participationConnections(fn, args) {
        // A reservation prepays this actor's controls from the shared request
        // budget. It grants no peer purpose; current actor commit fences stay.
        if (fn === reserveTransportControl) {
            const actor = conns.get(args[0]);
            return actor ? [connectionView(actor)] : [];
        }
        if (fn === connect) {
            const candidate = { account: '', role: 'fan', admin: false, ...args[0] };
            candidate.admin = ['band', 'owner', 'moderator'].includes(candidate.role) && candidate.admin;
            if (participationReady && ordinaryGuest(candidate) && !conns.has(candidate.id)) return [connectionView(candidate)];
            return [...conns.values()].map(connectionView).concat(connectionView(candidate));
        }
        // Ordinary text in a currently joined public channel likewise depends on
        // the author alone. Commands, PM contexts, media and every other action
        // retain the full roster. This selects dependencies, never permissions:
        // prepare, both atomic commit checks and any provider start stay fresh.
        if (fn === message && typeof args[1] === 'string' && args[1].length <= L.frameBytes
            && encoder.encode(args[1]).byteLength <= L.frameBytes) {
            try {
                const frame = JSON.parse(args[1]), actor = conns.get(args[0]);
                // This only narrows preparation. hello() still checks nick,
                // age and publicArtifact; the transaction still revalidates
                // the actor's binding and purpose before and after writes.
                if (participationReady && frame?.t === 'hello' && frame.age13 === true
                    && typeof frame.nick === 'string' && ordinaryGuest(actor)
                    && !actor.nick && !actor.channels.size && !actor.safetyOnly) return [connectionView(actor)];
                const room = typeof frame?.ch === 'string' && !isPrivateContext(frame.ch) ? ch(frame.ch) : null;
                if (frame?.t === 'say' && typeof frame.text === 'string' && !frame.text.startsWith('/')
                    && actor?.nick && publicChannel(room) && room.members.has(actor.id)) return [connectionView(actor)];
            } catch { /* Invalid/ambiguous frames keep the conservative full path. */ }
        }
        return [...conns.values()].map(connectionView);
    }
    function effectOperation(fn, args, connections) {
        const kind = fn === connect ? 'connect' : fn === message || fn === approveArcade || fn === approveGameMedia ? 'message' : fn === reserveTransportControl ? 'control'
            : fn === completePrivateReportAction ? 'private-report-complete' : fn === disconnect ? 'disconnect' : fn === tick ? 'tick'
                : fn === restoreRooms ? 'restore-rooms' : fn === restoreModerationQueue ? 'restore-moderation' : fn === restoreAiReviews ? 'restore-ai'
                    : fn === applyAiReview ? 'apply-ai' : fn === refreshParticipationState ? 'refresh' : '';
        if (!kind) throw Error('Unknown controlled effect operation');
        if (fn === tick) {
            // Cleanup needs no active visitor, but renewing a registered room or
            // recording a band heartbeat depends on these actual contributors.
            // Keep this separate from C3's conservative prepared roster.
            const contributors = new Map();
            for (const c of conns.values()) if (isBand(c)) contributors.set(c.id, c);
            for (const room of channels.values()) if (room.kind !== 'lobby' && room.owner) {
                for (const member of membersOf(room)) if (owns(member, room) || member.account && room.cohosts.has(member.account))
                    contributors.set(member.id, member);
            }
            connections = [...contributors.values()].map(connectionView);
        }
        return { kind, actorId: kind === 'connect' ? args[0]?.id
            : ['message', 'control', 'private-report-complete', 'disconnect'].includes(kind) ? args[0] : '', connections };
    }
    async function commitEffects(stage, effects, costsOnly = false) {
        // Lifecycle authority is independent of purpose consent. The optional
        // fence composes C3 through one transaction; it never invents consent.
        try {
            if (effectCommitConfigured) {
                if (!effectCommitReady || participationConfigured && !participationReady) return { ok: false, reason: 'participation-unavailable' };
                return await effectCommit.commit(stage.effectContext, effects, { costsOnly,
                    participation: participationConfigured ? { adapter: participation, context: stage.context } : null,
                    personDependencies: stage.personPeerIds?.size || stage.personRoom ? { peerIds: [...stage.personPeerIds],
                        ...(stage.personRoom ? { room: { name: stage.personRoom.room.name, keepRef: stage.personRoom.room.keepRef,
                            before: stage.personRoom.before, after: personRoomProjection(stage.personRoom.room) } } : {}) } : null });
            }
            return participationReady ? await participation.commit(stage.context, effects, { costsOnly }) : { ok: false, reason: 'participation-unavailable' };
        } catch { return { ok: false, reason: 'participation-unavailable' }; }
    }
    async function controlledRun(fn, args, safe = false) {
        if (participationBroken) return { ok: false, reason: 'participation-unavailable' };
        if (participationBusy || safetyDrainScheduled) {
            if (args.some(value => typeof value === 'string' && value.length > 65536)) return { ok: false, reason: 'participation-busy' };
            const bytes = encoder.encode(JSON.stringify(args)).byteLength;
            if (!safe || safetyQueue.length >= 16 || bytes > 65536) return { ok: false, reason: 'participation-busy' };
            return new Promise((resolve, reject) => safetyQueue.push({ fn, args, safe, resolve, reject }));
        }
        participationBusy = true; pendingCommits += 1;
        let checkpoint, stage, result, failure = '', restoreFailed = false;
        let capturing = true;
        const oldReceiptBytes = receiptBytes;
        const oldReceiptRevision = receiptRevision;
        const oldLastStatSave = lastStatSave;
        try {
            try {
                checkpoint = createParticipationCheckpoint({ conns, channels, pm, devStats, net, reports, held, lines, lineMeta,
                    receipts, receiptSizes, heldChannels, aiPending, aiReviews, participationMedia }, safe ? { opaque: [...channels.values()].map(room => room.act) } : {});
            } catch (error) {
                if (!(error instanceof ParticipationCheckpointLimitError) ||
                    !(fn === disconnect || fn === message && safetyMessage(args[1], true))) throw error;
            }
            capturing = false;
            if (effectCommitConfigured && !effectCommitReady) throw Error('Effect commit fence unavailable');
            const connections = participationConnections(fn, args);
            const context = participationReady ? await participation.prepare(connections) : null;
            const effectContext = effectCommitReady ? await effectCommit.prepare(effectOperation(fn, args, connections)) : null;
            stage = controlled = { context, effectContext, effects: [], frames: [], closes: [], presence: [], providers: [], bytes: 0, effectBytes: 0,
                capacity: false, personPeerIds: new Set(), safetyRollback: checkpoint ? null : { undo: [], collections: new Set() } };
            result = await durable(fn, args);
            if (stage.capacity) throw Object.assign(new Error('participation-denied'), { participationDenied: true, reason: 'participation-capacity' });
            // Configured-but-broken adapters refuse grants, including commit;
            // they never use ordinary persistImpl as a fallback.
            const committed = await commitEffects(stage, stage.effects);
            if (!committed?.ok) throw Object.assign(new Error('participation-denied'), { participationDenied: true, reason: committed?.reason });
        } catch (error) {
            if (capturing && !(error instanceof ParticipationCheckpointLimitError)) throw error;
            failure = capturing ? 'participation-capacity'
                : error?.participationDenied ? error.reason || 'participation-denied' : 'participation-unavailable';
            try {
                if (stage?.safetyRollback) {
                    for (const undo of stage.safetyRollback.undo.reverse()) undo();
                    receiptBytes = oldReceiptBytes;
                    receiptRevision = oldReceiptRevision;
                } else if (checkpoint) {
                    // Spending is conservative even when semantic publication is
                    // rolled back. Do not refund frame/chat/activity/rate budgets.
                    const spent = { budget: structuredClone(net.budget), devices: structuredClone(devStats),
                        people: [...conns.values()].map(c => [c.id, Object.fromEntries(['frames', 'tokens', 'last', 'lastSaid', 'actTokens', 'actLast', 'rateNotice'].map(key => [key, structuredClone(c[key])]))]) };
                    if (!checkpoint.restore()) throw new Error('Participation checkpoint already used');
                    net.budget = spent.budget;
                    receiptBytes = oldReceiptBytes;
                    lastStatSave = oldLastStatSave;
                    devStats.clear(); for (const row of spent.devices) devStats.set(...row);
                    for (const [id, values] of spent.people) if (conns.has(id)) Object.assign(conns.get(id), values);
                }
            } catch { failure = 'participation-unavailable'; restoreFailed = true; participationBroken = true; roomsBroken = true; }
            // Only the full rollback path can retry its accounting snapshots.
            // A failed fallback leaves durable state at the last fenced commit.
            if ((participationReady || effectCommitReady) && stage && checkpoint && !restoreFailed) {
                const sessions = sessionSnapshot(), effects = [['abuse', abuseSnapshot()], ['net', snapshot()]];
                if (encoder.encode(JSON.stringify(sessions)).byteLength <= SESSION_STATE_BYTES) effects.push(['sessions', sessions]);
                const costs = await commitEffects(stage, effects, true);
                if (!costs?.ok) failure = 'participation-unavailable';
            }
        } finally {
            controlled = null; participationBusy = false; pendingCommits -= 1;
            if (safetyQueue.length && !safetyDrainScheduled) {
                safetyDrainScheduled = true;
                Promise.resolve().then(() => {
                    safetyDrainScheduled = false;
                    const next = safetyQueue.shift();
                    if (next) controlledRun(next.fn, next.args, next.safe).then(next.resolve, next.reject);
                });
            }
        }
        if (!failure) {
            for (const [id, frame] of stage.frames) try { publishFrame(id, frame); } catch { /* gone */ }
            for (const marker of stage.presence) deferPresenceImpl?.(marker);
            for (const closing of stage.closes) try { closeImpl(...closing); } catch { /* gone */ }
            for (const provider of stage.providers) provider();
        } else {
            const actor = conns.get(typeof args[0] === 'string' ? args[0] : args[0]?.id);
            if (actor) bot(actor, failure === 'person-target-stale' ? 'That selected visitor or room changed. Choose a current person; nothing was confirmed.' : failure === 'participation-unavailable'
                ? 'This action could not be confirmed. Try again or use the moderation contact in House rules.'
                : 'This action is unavailable under the current participation permissions or capacity. Reporting, blocking and leaving remain available.', 'error');
            if (restoreFailed) {
                for (const queued of safetyQueue.splice(0)) queued.resolve({ ok: false, reason: 'participation-unavailable' });
                safetyDrainScheduled = false;
                for (const c of conns.values()) try { closeImpl(c.id, 1011, 'participation recovery required'); } catch { /* gone */ }
                conns.clear();
            } else if (failure === 'participation-unavailable') storageUnavailable();
            result = { ok: false, reason: failure };
        }
        if (!pendingCommits && deferredAdmin) {
            deferredAdmin = false;
            // A denied lifecycle fence cannot become a private evidence refresh
            // through the deferred notification path after staging is removed.
            if (!failure || !effectCommitConfigured) pushAdmin();
        }
        return result;
    }
    function refreshParticipationState() {
        for (const c of [...conns.values()]) {
            if (c.safetyOnly) continue;
            if (participationReady && typeof participation.isWithdrawn === 'function'
                && participation.isWithdrawn(controlled.context, c.id)) { restrictSharing(c); continue; }
            const required = participationMedia.get(c.id);
            if (required && [...required].some(action => !participationAllows(c, action, null, false))) kill(c, 4401, 'participation media permissions changed; rejoin');
        }
        for (const c of conns.values()) if (c.cams.size && !participationAllows(c, 'sendCamera', null, false)) {
            for (const name of [...c.cams]) { c.cams.delete(name); out(c, { t: 'cam', ch: name, on: false, by: BOT }); const room = ch(name); if (room) sendChan(room); }
        }
        for (const [key, entry] of pm) {
            const from = conns.get(entry.fromId), to = conns.get(entry.toId);
            if (from && to && participationAllows(from, 'requestDirectContact', to, false)) continue;
            if (entry.state === 'pending') endPendingPm(key, entry, 'Participation permissions changed.');
            else {
                pm.delete(key);
                if (from && to) { out(from, { t: 'pm-closed', with: to.nick, ...pmMetadata(entry, to) }); out(to, { t: 'pm-closed', with: from.nick, ...pmMetadata(entry, from) }); }
            }
        }
        for (const [id, entry] of aiPending) if (!conns.has(entry.actorId) || !participationAllows(conns.get(entry.actorId), 'aiPublicReview', null, false)) aiPending.delete(id);
    }

    // Keep the admitted connection's bounded delivery witness for reporting.
    // This is never a new nickname, membership, consent grant or staff role.
    function restrictSharing(c) {
        if (c.safetyOnly) return;
        c.safetyOnly = true;
        for (const name of [...c.channels]) leave(c, ch(name), 'Sharing stopped', true);
        for (const [key, entry] of pm) if (entry.fromId === c.id || entry.toId === c.id) {
            if (entry.state === 'pending') endPendingPm(key, entry, 'Sharing stopped.');
            else {
                const other = conns.get(entry.fromId === c.id ? entry.toId : entry.fromId);
                if (other) out(other, { t: 'pm-closed', with: c.nick, ...pmMetadata(entry, c) });
                pm.delete(key);
            }
        }
        c.cams.clear(); participationMedia.delete(c.id);
        c.nick = ''; c.entrySource = ''; c.away = ''; c.pmOff = true; c.lastSaid = {};
        // One caller-only control tells the UI to stop capture/activity and keep
        // only its already-received bounded lines available for selected flags.
        out(c, { t: 'sharing-stopped' });
        pushAdmin();
    }

    const mkChannel = (name, kind, title, founder) => ({
        name, kind, title, founder, keepRef: crypto.randomUUID().replace(/-/g, ''), generation: ++channelGeneration, created: now(), topic: kind === 'lobby' ? 'Say hello here or start a room. Type /help for chat commands.' : '',
        modes: { m: false, i: false, k: '', l: kind === 'lobby' ? L.lobbyMax : L.roomMax, t: true, S: kind === 'lobby' ? L.defaultSlow : 0, C: kind !== 'lobby' && kind !== 'chat', Q: false, locked: false },
        jam: kind === 'jam' ? { desktop: '', web: '' } : null, ops: new Set(founder ? [founder] : []), opAccounts: new Map(), voice: new Set(), bans: [], invites: new Set(), kicks: {},
        owner: '', cohostLabels: {}, cohosts: new Set(), renewed: now(), transfer: null, members: new Set(), moderationContext: [], emptySince: null,
        act: { strokes: [], video: null }
    });
    channels.set(LOBBY, mkChannel(LOBBY, 'lobby', 'The lobby', null));

    // ---------- helpers ----------
    const safetyFrames = new Set(['sharing-stopped', 'notice', 'report-status', 'pm-setting', 'entry-source', 'message-result', 'person-preferences']);
    const out = (c, msg) => {
        if (c.safetyOnly && !safetyFrames.has(msg.t)) return;
        try { if (outputBatch) outputBatch.push([c.id, msg]); else send(c.id, msg); } catch (e) { /* gone */ }
    };
    const queuePresence = marker => {
        // Mark only after the durable command commits. No prepared projection,
        // transcript, room key or account identity enters the scheduler.
        if (outputBatch) outputBatch.push([null, null, marker]);
        else deferPresence(marker);
    };
    const isBand = (c) => c && !c.safetyOnly && (c.role === 'band' || c.role === 'owner');
    const isStaff = (c) => !!c && !c.safetyOnly && (isBand(c) || c.role === 'moderator');
    const owns = (c, room) => !!c?.account && room?.owner === c.account;
    const hosts = (c, room) => !!room && (owns(c, room) || room.ops.has(c.dev) || !!c.account && room.cohosts.has(c.account));
    const capabilities = (c) => ({ moderate: !c.safetyOnly && isStaff(c), configure: !c.safetyOnly && isBand(c), register: !c.safetyOnly && !!c.account });
    const ch = (name) => channels.get(lc(name));
    // Preserve existing rooms with this name. New joins to the public name
    // resolve to the existing shared lobby instead of creating a second one.
    const commandRoom = name => ch(name) || (lc(name) === LOBBY_LABEL ? ch(LOBBY) : undefined);
    const isNamedParticipant = (c) => !!c.nick && (!c.dashboardOnly || c.channels.size > 0);
    const byNick = (nick, { includePanel = false } = {}) => {
        const wanted = lc(String(nick || '').replace(/^[@+]/, ''));
        return [...conns.values()].find((c) => c.nick && lc(c.nick) === wanted
            && (includePanel || isNamedParticipant(c)));
    };
    const isOp = (c, chan) => isStaff(c) || hosts(c, chan);
    const prefix = (c, chan) => (isOp(c, chan) ? '@' : chan && chan.voice.has(c.dev) ? '+' : '');
    const bot = (c, text, kind = 'info', context) => out(c, {
        t: 'notice', from: BOT, text, kind, ts: now(), ...context
    });
    const log = (by, action, target = '', reason = '', where = '') => {
        const e = { at: now(), by, action, target, reason, ch: where };
        const stat = action === 'filter-block' || action === 'pm-filter' ? `filter:${String(reason).split(':')[0]}` : action;
        rememberSafetyFields(net.stats.mod, stat);
        bump(net.stats.mod, stat);
        if (action === 'auto-hide') {
            rememberSafetyFields(net.stats.reports, 'autoHidden');
            net.stats.reports.autoHidden += 1;
        }
        if (action === 'dismiss-report') {
            rememberSafetyFields(net.stats.reports, 'dismissed');
            net.stats.reports.dismissed += 1;
        }
        rememberSafetyCollection(net.modlog);
        net.modlog.push(e);
        if (net.modlog.length > L.modlogKeep) net.modlog.splice(0, net.modlog.length - L.modlogKeep);
        persist('modlog', e);
        pushAdmin();
        return e;
    };
    const reportIsOpen = report => !!report && !report.done && now() - report.at < MODERATION_QUEUE_TTL;
    const reportReviewRefs = new WeakMap();
    function reportReviewRef(report) {
        let ref = reportReviewRefs.get(report);
        if (!ref) {
            ref = crypto.randomUUID().replaceAll('-', '');
            reportReviewRefs.set(report, ref);
        }
        return ref;
    }
    const reportAlreadyHandled = c => bot(c, 'This report is no longer in the queue. No action was taken.', 'staff-action');
    function reportReviewChanged(c) {
        pushAdmin();
        return bot(c, 'This report changed. Review the current report before taking action.', 'staff-action');
    }
    // A room host can remove a participant locally. That action must not
    // silently close evidence queued for a site moderator.
    function resolveActionedReports(matches) {
        let changed = false;
        for (const [id, report] of reports) {
            if (report.done || roomReportId(id) || !matches(report, id)) continue;
            rememberSafetyFields(report, 'done');
            report.done = true;
            changed = true;
            rememberSafetyFields(net.stats.reports, 'actioned');
            net.stats.reports.actioned += 1;
        }
        if (changed) saveModerationQueue();
    }
    const saveNet = alert => persist('net', snapshot(), alert ? [alert] : undefined);
    const nickOf = (c) => (c ? c.nick || '(no nick)' : BOT);
    const membersOf = (chan) => [...chan.members].map((id) => conns.get(id)).filter(Boolean);
    const cast = (chan, msg, filterFn) => {
        for (const m of membersOf(chan)) if (!filterFn || filterFn(m)) out(m, msg);
    };
    const event = (chan, text) => {
        const msg = { t: 'event', ch: chan.name, text, ts: now() };
        cast(chan, msg);
    };
    const canReceiveRoomInvite = c => !c.admin;
    const names = (chan) => membersOf(chan).filter((m) => m.nick).map((m) => ({ id: m.id, nick: m.nick, entrySource: m.entrySource, prefix: prefix(m, chan), band: isBand(m), moderator: m.role === 'moderator', verified: !!m.account, owner: owns(m, chan), away: !!m.away, cam: !!(m.cams && m.cams.has(lc(chan.name))),
        ...(!canReceiveRoomInvite(m) ? { canReceiveRoomInvite: false } : {}) }))
        .sort((a, b) => (a.prefix === b.prefix ? lc(a.nick).localeCompare(lc(b.nick)) : a.prefix === '@' ? -1 : b.prefix === '@' ? 1 : a.prefix === '+' ? -1 : 1));
    const mediaBlocked = (chan, viewer) => !viewer || ['lobby', 'chat'].includes(chan.kind) ? []
        : membersOf(chan).filter(peer => peer.id !== viewer.id && (viewer.blocks.has(peer.dev) || peer.blocks.has(viewer.dev))).map(peer => peer.id);
    // Only current connection IDs are disclosed to the affected recipient.
    // Device block references remain private session preferences.
    const roomKind = (chan) => gameNight && chan.kind === 'chat' && gameNightRoomName(chan.name) ? 'game' : chan.kind;
    const privateWebJam = chan => chan?.kind === 'jam' && webJamRoomName(chan.name);
    // Room talk may already be paused for music. Check live membership and
    // moderation directly, independently of the browser call's current mode.
    function jamMusicRef({ actor, room, sid, cameraDevice }) {
        const c = conns.get(actor), chan = channels.get(room);
        if (!c?.nick || c.safetyOnly || c.gameGuest || !sid || c.betaSid !== sid
            || chan?.kind !== 'jam' || chan.name !== room
            || cameraDevice !== undefined && (!chan.modes.C || c.dev !== cameraDevice)
            || !chan.members.has(actor) || !c.channels.has(room)
            || !/^[a-f0-9]{32}$/.test(chan.keepRef) || roomsBroken || net.shield || net.lock !== 'off'
            || budgetLevel() !== 'ok' || chan.modes.Q || chan.modes.m && !hosts(c, chan) && !chan.voice.has(c.dev)
            || banned(net.bans, c) || banned(chan.bans, c)
            || Math.max(net.kicks[c.dev] || 0, chan.kicks[c.dev] || 0, net.mutes[c.dev] || 0, net.mutes[c.account] || 0) > now()
            || membersOf(chan).some(peer => c.blocks.has(peer.dev) || peer.blocks.has(c.dev))) return null;
        return chan.keepRef;
    }
    function arcadeActor({ actor, room, ref }, allowWebJamChess = false, forMedia = false) {
        const c = conns.get(actor), chan = ch(room);
        const game = chan && roomKind(chan) === 'game';
        const ordinaryCall = forMedia && chan && (['chat', 'watch', 'bobross'].includes(roomKind(chan))
            || chan.kind === 'jam' && chan.jam?.audioMode !== 'music');
        if (!c?.nick || c.safetyOnly || !c.betaSid || !chan?.members.has(c.id) || chan.keepRef !== ref ||
            (!ordinaryCall && (!(game || allowWebJamChess && privateWebJam(chan)) || !chan.modes.i)) || net.shield || net.lock === 'closed' || roomsBroken) return null;
        const peers = subject => membersOf(chan).filter(peer => peer.betaSid === subject);
        const canSee = subject => {
            if (subject === c.betaSid) return true;
            const matches = peers(subject);
            return matches.length > 0 && matches.every(peer => !c.blocks.has(peer.dev) && !peer.blocks.has(c.dev));
        };
        const canCall = id => {
            const peer = conns.get(id);
            return !!(peer?.nick && !peer.safetyOnly && peer.dev !== c.dev && chan.members.has(peer.id) &&
                !c.blocks.has(peer.dev) && !peer.blocks.has(c.dev));
        };
        const hangOut = roomKind(chan) === 'chat';
        return { canOpen: isOp(c, chan), ...(forMedia ? {
            audioOnly: !game && !hangOut,
            ...(hangOut ? { cameraRevision: chan.cameraRevision || 0 } : {})
        } : {}), canSee, canCall, isPresent: subject => peers(subject).length > 0, nick: c.nick,
            canJoin: subject => subject !== c.betaSid && canSee(subject) && peers(subject).some(peer => peer.dev !== c.dev),
            canPlay: budgetLevel() === 'ok' && net.lock !== 'readonly' && !chan.modes.Q
                && Math.max(net.mutes[c.dev] || 0, net.mutes[c.account] || 0) <= now()
                && (!chan.modes.m || hosts(c, chan) || chan.voice.has(c.dev)) };
    }
    function invitedGameRoom(guest, returningPlayer = false) {
        const room = ch(guest.room);
        if (!room || room.keepRef !== guest.ref ||
            (roomKind(room) !== 'game' && !(webJamChess && guest.game === 'chess' && privateWebJam(room))) ||
            !room.modes.i || net.shield || roomsBroken) return null;
        const host = membersOf(room).find(peer => peer.betaSid === guest.host && !peer.safetyOnly && isOp(peer, room));
        return host || (returningPlayer && roomKind(room) === 'game') ? { room, host } : null;
    }
    function invitedGameHostAway(guest) {
        const game = invitedGameRoom(guest, true);
        return !!game && !game.host && net.lock === 'off' && !game.room.modes.Q && !game.room.modes.locked &&
            budgetLevel() === 'ok' && !membersOf(game.room).some(peer => peer.betaSid === guest.host);
    }
    function approveArcade(id) {
        const c = conns.get(id);
        if (!c || c.safetyOnly) return { ok: false };
        requireParticipation(c, 'publicArtifact');
        return { ok: true };
    }
    const mediaActor = scope => arcadeActor(scope, false, true);
    function approveGameMedia(id, scope, tracks, peer, peerTracks) {
        const actor = mediaActor(scope), c = conns.get(id);
        const mayParticipate = (connection, member, requested) => !!(connection && member && requested &&
            (!(requested.audio || requested.video) || member.canPlay) &&
            (!requested.video || !member.audioOnly && (connection.camReports || 0) < L.reportsCamOff) &&
            participationAllows(connection, 'receiveMedia') &&
            (!requested.audio || participationAllows(connection, 'sendAudio')) &&
            (!requested.video || participationAllows(connection, 'sendCamera')));
        return { ok: scope.actor === id && mayParticipate(c, actor, tracks) &&
            (!peer || actor.canCall(peer.actor) && mayParticipate(conns.get(peer.actor), mediaActor(peer), peerTracks)) };
    }
    // Room admission is separate from the room's internal game and WebJam grant flags.
    const openAdmission = chan => openRooms && chan.kind !== 'lobby';
    const sameOpenGameRoom = (chan, peer) =>
        !!peer && openGuestDemo && openAdmission(chan) && roomKind(chan) === 'game' && chan.members.has(peer.id);
    const publiclyListed = room => !!room && (openAdmission(room) || publicChannel(room));
    const defaultRoomTitle = kind => KINDS[kind].replace(/^\S+\s/, '');
    // A room can become public after its metadata was accepted under the
    // restricted-room policy. Screen what is published without altering the
    // stored room, its identity, or the view of a room that stays restricted.
    const roomTitle = room => publiclyListed(room) && badLink(room.title, true) ? defaultRoomTitle(roomKind(room)) : room.title;
    const roomTopic = room => publiclyListed(room) && badLink(room.topic, true) ? '' : room.topic;
    const webJoinExpired = (jam, at) => jam?.webExpiresAt !== undefined && jam.webExpiresAt <= at;
    const activeWebJoinLink = jam => webJoinExpired(jam, now()) ? '' : jam.web;
    function jamView(chan, viewer) {
        const jam = chan.jam;
        if (!jam || viewer?.gameGuest) return null;
        const web = activeWebJoinLink(jam);
        const address = roomsBroken ? undefined : chan.nativeJamulus?.address;
        const canSelect = bandServer && !roomsBroken && viewer && !viewer.safetyOnly && chan.members.has(viewer.id)
            && isOp(viewer, chan) && !net.shield && participationAllows(viewer, 'publicArtifact', null, false);
        return { desktop: jam.desktop, invitation: jam.invitation || jam.desktop, web, webReady: !!web, cameras: true,
            ...(canSelect ? { bandServerAvailable: true } : {}),
            ...(address ? { nativeAddress: address } : {}),
            ...(bandEndpoint && address && jamulusEndpoint(address) === bandEndpoint ? { bandServer: true } : {}),
            ...(jam.audioMode === 'music' ? { audioMode: 'music' } : {}) };
    }
    const chanView = (chan, viewer) => ({ name: chan.name, kind: roomKind(chan), title: roomTitle(chan), topic: roomTopic(chan), modes: { ...chan.modes, k: chan.modes.k ? true : false }, count: chan.members.size, keepRef: chan.keepRef, persistent: !!chan.owner, expiresAt: chan.owner ? chan.renewed + ROOM_TTL : null, names: names(chan), mediaBlocked: mediaBlocked(chan, viewer), jam: jamView(chan, viewer),
        ...(openAdmission(chan) ? { openAdmission: true } : {}),
        ...(roomKind(chan) === 'game' ? { gameCall: viewer?.gameGuest ? '' : chan.gameCall?.url || '', gameOutside: viewer?.gameGuest ? '' : chan.gameOutside?.url || '' } : {}) });
    const hasWebJamConnection = jam => !!(activeWebJoinLink(jam) || jam.invitation || jam.desktop);
    const hasJamMusicConnection = chan => !!chan.nativeJamulus || hasWebJamConnection(chan.jam);
    const jamulusPublisher = chan => chan.nativeJamulus?.by || chan.nativeJamulusPauseBy;
    const activeJamulusHost = (chan, host) => host && !host.safetyOnly && !host.gameGuest &&
        chan.members.has(host.id) && isOp(host, chan);
    function restoreJamTalkAfterRemoval(chan) {
        if (chan.jam.audioMode !== 'music' || chan.nativeJamulusPauseBy || hasJamMusicConnection(chan)) return;
        rememberSafetyFields(chan.jam, 'audioMode');
        delete chan.jam.audioMode;
    }
    function jamulusSocketUpdate(id, room, handoff = null) {
        if (!jamulusSocketsEnabled) return;
        // This private notification follows the same committed ordering as the
        // public room update, but publishFrame() never sends it to any client.
        const frame = { t: JAMULUS_SOCKET_UPDATE, room, handoff };
        if (outputBatch) outputBatch.push([id, frame]);
        else send(id, frame);
    }
    function syncJamulusSocket(chan) {
        const by = jamulusPublisher(chan);
        if (!by || !chan.nativeJamulusResume) return;
        jamulusSocketUpdate(by, chan.name, { room: chan.name, ref: chan.keepRef, by,
            resume: chan.nativeJamulusResume,
            ...(chan.nativeJamulus ? {
                address: chan.nativeJamulus.address,
                // A once-shared mixer must not silently become a custom address after rotation.
                ...(bandEndpoint && jamulusEndpoint(chan.nativeJamulus.address) === bandEndpoint ? { bandServer: true } : {}),
                ...(chan.jam.audioMode === 'music' ? { music: true } : {})
            } : { pause: true }) });
    }
    function replaceJamulusHandoff(chan, by, address) {
        const previous = jamulusPublisher(chan);
        if (previous && previous !== by) jamulusSocketUpdate(previous, chan.name);
        chan.nativeJamulus = address ? { address, by } : null;
        chan.nativeJamulusPauseBy = address ? undefined : by;
        if (jamulusSocketsEnabled) chan.nativeJamulusResume = crypto.randomUUID().replaceAll('-', '');
    }
    function clearJamulusHandoff(chan) {
        const by = jamulusPublisher(chan);
        if (!by && !chan.nativeJamulusResume) return;
        rememberSafetyFields(chan, 'nativeJamulus', 'nativeJamulusPauseBy', 'nativeJamulusResume');
        if (by) jamulusSocketUpdate(by, chan.name);
        chan.nativeJamulus = null;
        chan.nativeJamulusPauseBy = undefined;
        chan.nativeJamulusResume = undefined;
        restoreJamTalkAfterRemoval(chan);
    }
    function restoreJamulusHandoffs(live) {
        if (!jamulusSocketsEnabled) return;
        const matches = new Map(), conflicts = new Map();
        for (const { id, jamulusHandoffs } of live) {
            const host = conns.get(id);
            if (!host || !Array.isArray(jamulusHandoffs) || jamulusHandoffs.length > L.roomsListed) continue;
            for (const handoff of jamulusHandoffs) {
                const chan = typeof handoff?.room === 'string' ? ch(handoff.room) : null;
                const addressBacked = handoff?.address && validJamulusAddress(handoff.address) === handoff.address && !Object.hasOwn(handoff, 'pause');
                const pausedWithoutAddress = openGuestDemo && handoff?.pause === true &&
                    !Object.hasOwn(handoff, 'address') && !Object.hasOwn(handoff, 'music');
                if (!roomsBroken && !net.shield && chan?.kind === 'jam' && handoff.room === chan.name &&
                    activeJamulusHost(chan, host) && handoff.by === id && chan.keepRef === handoff.ref &&
                    chan.nativeJamulusResume && chan.nativeJamulusResume === handoff.resume &&
                    (addressBacked || pausedWithoutAddress)) {
                    if (matches.has(chan)) {
                        if (!conflicts.has(chan)) conflicts.set(chan, [matches.get(chan)]);
                        conflicts.get(chan).push(handoff);
                    } else matches.set(chan, handoff);
                } else if (typeof handoff?.room === 'string') jamulusSocketUpdate(id, handoff.room);
            }
        }
        const retired = [];
        for (const [chan, handoff] of matches) {
            const conflicting = conflicts.get(chan);
            if (conflicting) {
                for (const candidate of conflicting) jamulusSocketUpdate(candidate.by, chan.name);
                continue;
            }
            if (handoff.bandServer === true && (!handoff.address || !bandEndpoint ||
                jamulusEndpoint(handoff.address) !== bandEndpoint)) {
                retired.push([chan, handoff.by]);
                continue;
            }
            if (handoff.pause === true) chan.nativeJamulusPauseBy = handoff.by;
            else chan.nativeJamulus = { address: handoff.address, by: handoff.by };
            if (handoff.pause === true || handoff.music === true) chan.jam.audioMode = 'music';
        }
        for (const chan of channels.values()) if (!jamulusPublisher(chan) && chan.nativeJamulusResume)
            chan.nativeJamulusResume = undefined;
        // Sleeping browsers still display the previous endpoint. Refresh only affected
        // rooms after the durable resume identifiers have been retired successfully.
        if (retired.length) return () => {
            for (const [room, by] of retired) {
                jamulusSocketUpdate(by, room.name);
                if (ch(room.name) === room) sendChan(room);
            }
        };
    }
    // A delayed roster has no participation context to check the host's
    // server choice. Stage these small Jam rosters with the membership change
    // instead, and publish only after the same authorization commit succeeds.
    const needsJamContext = room => participationConfigured && bandServer && room.kind === 'jam';
    const sendChan = (chan, { presence = false } = {}) => {
        const publisher = jamulusPublisher(chan);
        if (publisher && !activeJamulusHost(chan, conns.get(publisher))) clearJamulusHandoff(chan);
        for (const field of ['gameCall', 'gameOutside']) {
            if (!chan[field]) continue;
            const host = conns.get(chan[field].by);
            if (!host || !chan.members.has(host.id) || !isOp(host, chan)) {
                rememberSafetyFields(chan, field);
                chan[field] = null;
            }
        }
        if (presence && typeof deferPresence === 'function' && !needsJamContext(chan)) return queuePresence({ channel: chan.name, generation: chan.generation });
        const view = chanView(chan);
        for (const member of membersOf(chan)) out(member, { t: 'chan', ch: { ...view, jam: jamView(chan, member), ...(member.gameGuest && roomKind(chan) === 'game' ? { gameCall: '', gameOutside: '' } : {}), mediaBlocked: mediaBlocked(chan, member) } });
        for (const c of membersOf(chan)) if (owns(c, chan)) out(c, { t: 'ownership', ch: chan.name,
            cohosts: [...chan.cohosts].map((id) => ({ id, label: chan.cohostLabels[id] || 'Verified co-host' })) });
    };
    function refreshBlockedMedia(viewer, dev) {
        // A parallel connection of this device may be in another shared room,
        // even when the nickname selected for /block is not in that room.
        // Update only changed pairs. Repeating every full roster can exceed the
        // existing staged-output ceiling and roll back the safety action.
        for (const name of viewer.channels) {
            const room = ch(name);
            if (!room || ['lobby', 'chat'].includes(room.kind)) continue;
            const peers = membersOf(room).filter(peer => peer.id !== viewer.id && peer.dev === dev);
            if (!peers.length) continue;
            const blocked = peer => viewer.blocks.has(peer.dev) || peer.blocks.has(viewer.dev);
            out(viewer, { t: 'media-policy', ch: room.name,
                changes: peers.map(peer => ({ id: peer.id, blocked: blocked(peer) })) });
            for (const peer of peers) out(peer, { t: 'media-policy', ch: room.name,
                changes: [{ id: viewer.id, blocked: blocked(peer) }] });
        }
    }
    const visibleRoom = (viewer, room) => publiclyListed(room) || isStaff(viewer) || !!viewer && (hosts(viewer, room) || room.members.has(viewer.id));
    const canReportListing = (viewer, room) => !!viewer && !viewer.gameGuest && publiclyListed(room);
    const directory = (viewer) => [...channels.values()].filter((r) => r.kind !== 'lobby' && visibleRoom(viewer, r)
        && (!viewer?.gameGuest || r.name === viewer.gameGuest.room && r.keepRef === viewer.gameGuest.ref))
        .map((r) => ({ name: r.name, kind: roomKind(r), title: roomTitle(r), count: r.members.size, max: r.modes.l, locked: !openAdmission(r) && (r.modes.locked || r.modes.i), key: !openAdmission(r) && !!r.modes.k, cams: r.modes.C, persistent: !!r.owner, mine: !!viewer && owns(viewer, r), hostPresent: membersOf(r).some((m) => hosts(m, r)),
            ...(canReportListing(viewer, r) ? { reportRef: r.keepRef } : {}) }));
    const pushList = ({ presence = false } = {}) => {
        if (presence && typeof deferPresence === 'function') queuePresence({ directory: true });
        else for (const c of conns.values()) if (c.nick) out(c, { t: 'list', rooms: directory(c) });
        pushAdmin();
    };
    function flushPresence(batch) {
        if (roomsBroken || pendingCommits) return;
        const current = batch.allChannels ? [...channels.values()].filter(room => room.members.size)
            : batch.channels.map(({ name, generation }) => ch(name)).filter((room, index) => room && room.generation === batch.channels[index].generation);
        // Resolve current members/roles/visibility, not the recipients or values
        // that existed when a presence marker was made.
        // An overflow refresh also includes rooms that never queued a marker.
        for (const room of current) if (!needsJamContext(room)) sendChan(room);
        if (batch.directory) pushList();
    }
    const banned = (list, c) => list.some((b) => (!b.until || b.until > now()) && (b.mask === `dev:${c.dev}` || c.account && b.mask === `account:${c.account}` || b.mask === `iph:${c.iph}` || (c.nick && b.mask === `nick:${lc(c.nick)}`)));
    const pairKey = (a, b) => [a, b].sort().join('|');
    const pmMetadata = (pair, peer) => validPmRef(pair?.ref) ? { peer: peer.id, ref: pair.ref } : {};
    function boundPm(c, frame, state = 'open') {
        if (!moderationIdentity(frame?.pmPeer) || !validPmRef(frame?.pmRef)) return null;
        const peer = conns.get(frame.pmPeer), pair = peer && pm.get(pairKey(c.id, peer.id));
        return peer && peer !== c && peer.nick && pair?.state === state && pair.ref === frame.pmRef
            && (state !== 'pending' || pair.fromId === peer.id && pair.toId === c.id) ? peer : null;
    }
    function boundSafetyPeer(c, frame, allowHidden = false) {
        if (!moderationIdentity(frame?.pmPeer) || !validPmRef(frame?.pmRef)) return null;
        const peer = conns.get(frame.pmPeer);
        return peer && peer !== c && (peer.nick || allowHidden && peer.safetyOnly) ? peer : null;
    }
    const stalePm = c => bot(c, 'This private conversation is no longer confirmed. Choose a current person to request a new PM. Your draft stays here.', 'error');
    const stalePerson = c => bot(c, 'That selected visitor or room is no longer confirmed. Choose a current person, or type a deliberate nickname command.', 'error');
    const personPreferences = c => out(c, { t: 'person-preferences', names: [...c.ignores], peers: [...c.ignoredPeerIds] });
    const ignoredBy = (recipient, peer) => recipient.ignores.has(lc(peer.nick)) || recipient.ignoredPeerIds.has(peer.id);
    function personDependency(peer, room) {
        if (!controlled) return;
        if (peer) controlled.personPeerIds.add(peer.id);
        if (room && room.kind !== 'lobby' && !controlled.personRoom) controlled.personRoom = { room, before: personRoomProjection(room) };
    }
    function selectedPerson(c, frame, allowHidden = false) {
        const peer = conns.get(frame.personPeer);
        return peer && peer !== c && (isNamedParticipant(peer) || allowHidden && peer.safetyOnly) ? peer : null;
    }
    function personEnvelope(c, frame, name) {
        const bound = Object.hasOwn(frame, 'personContext') || Object.hasOwn(frame, 'personPeer');
        const named = Object.hasOwn(frame, 'personNamed');
        const pmBound = Object.hasOwn(frame, 'pmPeer') || Object.hasOwn(frame, 'pmRef');
        const account = Object.hasOwn(frame, 'cohostAccount');
        if (Object.hasOwn(frame, 'pmExplicit') && (frame.pmExplicit !== true || name !== 'msg')) return false;
        if (pmBound && (!moderationIdentity(frame.pmPeer) || !validPmRef(frame.pmRef)
            || !['msg', 'me', 'slap', 'query', 'accept', 'decline', 'block', 'whois', 'ignore', 'unignore'].includes(name))) return false;
        if (bound && (frame.t !== 'cmd' || frame.personContext !== 1 || !moderationIdentity(frame.personPeer)
            || !PERSON_COMMANDS.has(name) || named || pmBound || account || Object.hasOwn(frame, 'pmExplicit')
            || typeof frame.ch !== 'string' || !/^#[a-z0-9-]{2,30}$/.test(frame.ch)
            || !validPmRef(frame.roomInstance) || ch(frame.ch)?.keepRef !== frame.roomInstance)) return false;
        if (named && (frame.t !== 'cmd' || frame.personNamed !== true || !NAMED_PERSON_COMMANDS.has(name)
            || bound || pmBound || account || Object.hasOwn(frame, 'pmExplicit'))) return false;
        if (account && (frame.t !== 'cmd' || frame.cohostAccount !== true || name !== 'cohost'
            || !Array.isArray(frame.args) || frame.args.length !== 2 || frame.args[0] !== 'remove' || !moderationIdentity(frame.args[1])
            || bound || named || pmBound || Object.hasOwn(frame, 'pmExplicit')
            || !validPmRef(frame.roomInstance) || typeof frame.ch !== 'string' || ch(frame.ch)?.keepRef !== frame.roomInstance)) return false;
        return { bound, named: frame.t === 'say' || named, pmBound, account };
    }

    const activeBanRule = rule => !rule.until || rule.until > now();
    function banReviewRows(rules) {
        return rules.filter(activeBanRule).map(rule => {
            let reviewRef = banReviewRefs.get(rule);
            if (!reviewRef) {
                reviewRef = crypto.randomUUID().replaceAll('-', '');
                banReviewRefs.set(rule, reviewRef);
            }
            return { ...rule, reviewRef };
        });
    }

    function heldReleaseBlock(message) {
        const room = ch(message.ch);
        if (!room || heldChannels.get(message.id) !== room) return 'room-unavailable';
        if (publiclyListed(room) && badLink(message.text, true)) return 'public-link-policy';
        return '';
    }

    function adminState() {
        const { lastReportCapacityRefusalAt } = net;
        return {
            lock: net.lock, shield: net.shield, shieldAuto: net.shieldAuto, lockAuto: net.lockAuto, lastBand: net.lastBand,
            slow: ch(LOBBY).modes.S, lists: net.lists, reportsToHide: net.reportsToHide,
            budget: { ...net.budget, cap: L.requestBudget, level: budgetLevel() },
            users: [...conns.values()].filter((c) => c.nick).map((c) => ({ id: c.id, nick: c.nick, role: c.role, dev: c.dev.slice(0, 6), away: !!c.away, muted: Math.max(net.mutes[c.dev] || 0, net.mutes[c.account] || 0) > now(), channels: [...c.channels] })),
            rooms: [...channels.values()].map((c) => ({ name: c.name, keepRef: c.keepRef, kind: c.kind, title: c.title,
                count: c.members.size, banCount: c.bans.filter(activeBanRule).length, modes: { ...c.modes, k: !!c.modes.k },
                ...(openAdmission(c) ? { openAdmission: true } : {}) })),
            reportQueueCapacity: MODERATION_QUEUE_MAX,
            heldQueueCapacity: MODERATION_QUEUE_MAX,
            ...(lastReportCapacityRefusalAt !== undefined && now() - lastReportCapacityRefusalAt < MODERATION_QUEUE_TTL
                ? { lastReportCapacityRefusalAt } : {}),
            reports: [...reports.entries()].filter(([, r]) => !r.done && now() - r.at < MODERATION_QUEUE_TTL).map(([id, r]) => ({
                id, ch: r.ch, from: r.from, text: r.text, count: r.devs.size, hidden: r.hidden, context: [...r.context],
                ...(r.safetyConcern ? { safetyConcern: true } : {}),
                queuedAt: r.at, expiresAt: r.at + MODERATION_QUEUE_TTL, reviewRef: reportReviewRef(r),
                ...(personReportId(id) ? { personReport: true } : {}),
                ...(personReportRoom(id) ? { roomInstance: personReportRoom(id) } : {}),
                ...(roomReportId(id) ? { roomReport: true, roomInstance: id.slice(6, 38) } : {})
            })),
            held: [...held.values()].filter(h => now() - h.ts < MODERATION_QUEUE_TTL).map(h => {
                const releaseBlock = heldReleaseBlock(h);
                return { id: h.id, ch: h.ch, from: h.from, text: h.text, reason: h.reason,
                    ...(releaseBlock ? { releaseBlock } : {}) };
            }),
            aiReviews: aiReviewList(),
            aiModeration: aiStatus(),
            ...(moderationAlertStatus ? { staffAlerts: moderationAlertStatus() } : {}),
            bans: banReviewRows(net.bans),
            stats: statsView(),
            modlog: net.modlog.slice(-200)
        };
    }
    let adminDirty = false;
    function pushAdmin() {
        if (adminDirty) return;
        adminDirty = true;
        queueMicrotask(() => {
            adminDirty = false;
            if (pendingCommits) { deferredAdmin = true; return; }
            const state = adminState();
            for (const c of conns.values()) if (!c.safetyOnly && isStaff(c) && c.admin) out(c, { t: 'admin', state: { ...state, capabilities: capabilities(c) } });
        });
    }

    function aiStatus() {
        try { return aiModerationStatus(); } catch (e) { return { enabled: false, mode: 'review-only', state: 'unavailable' }; }
    }
    function moderationQueue() {
        return {
            reports: [...reports].filter(([, r]) => !r.done && now() - r.at < MODERATION_QUEUE_TTL).map(([id, r]) => ({
                id, ch: r.ch, from: r.from, text: r.text, at: r.at, hidden: r.hidden,
                context: r.safetyConcern ? [REPORT_SAFETY_MARKER, ...r.context.slice(0, 10)] : [...r.context],
                devs: [...r.devs], iphs: [...r.iphs], authorDev: r.authorDev,
                ...(r.publicOrigin ? { publicOrigin: { ...r.publicOrigin } } : {})
            })),
            held: [...held.values()].filter((h) => now() - h.ts < MODERATION_QUEUE_TTL).map((h) => ({
                id: h.id, ch: h.ch, from: h.from, text: h.text, ts: h.ts, prefix: h.prefix,
                band: h.band, me: h.me, reason: h.reason, dev: h.dev
            }))
        };
    }
    function saveModerationQueue() {
        const alerts = moderationAlerts ? [...reports.values()]
            .filter(row => !row.done && row.staffAlert && now() - row.at < MODERATION_QUEUE_TTL)
            .map(row => row.staffAlert) : undefined;
        const task = persist('moderation-queue', moderationQueue(), alerts);
        pushAdmin();
        return task;
    }
    function pruneModerationQueue() {
        let changed = false;
        for (const [id, r] of reports) if (now() - r.at >= MODERATION_QUEUE_TTL) {
            rememberSafetyCollection(reports);
            reports.delete(id); changed = true;
        }
        for (const [id, h] of held) if (now() - h.ts >= MODERATION_QUEUE_TTL) {
            rememberSafetyCollection(held);
            rememberSafetyCollection(heldChannels);
            held.delete(id); heldChannels.delete(id); changed = true;
            if (!lines.has(id)) {
                rememberSafetyCollection(lineMeta);
                lineMeta.delete(id);
            }
        }
        if (changed) return saveModerationQueue();
    }
    const moderationId = (id) => typeof id === 'string' && /^[mp][a-z0-9]{1,80}$/i.test(id);
    const moderationNick = (nick) => typeof nick === 'string' && /^[A-Za-z][A-Za-z0-9_\-[\]{}^`|]{2,19}$/.test(nick);
    const moderationIdentity = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id);
    const moderationText = (text, max = 300) => typeof text === 'string' && text.length > 0 && text.length <= max && !/[\u0000-\u001f\u007f]/.test(text);
    const moderationTime = (at) => Number.isFinite(at) && at >= 0 && at <= now() && now() - at < MODERATION_QUEUE_TTL;
    const moderationChannel = (name) => typeof name === 'string' && (/^#[a-z0-9-]{2,30}$/.test(name)
        || (name.startsWith('pm:') && name.slice(3).split('>').length === 2 && name.slice(3).split('>').every(moderationNick)));
    function restoreModerationQueue(stored = {}) {
        for (const id of held.keys()) if (!lines.has(id)) lineMeta.delete(id);
        reports.clear(); held.clear(); heldChannels.clear();
        const entries = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
        const common = (item) => item && typeof item === 'object' && !Array.isArray(item)
            && moderationId(item.id) && moderationNick(item.from) && moderationChannel(item.ch) && moderationText(item.text, L.maxChars);
        const goodReports = (Array.isArray(entries.reports) ? entries.reports : []).filter((r) => common(r) && moderationTime(r.at)
            && typeof r.hidden === 'boolean' && moderationIdentity(r.authorDev)
            && (!(personReportId(r.id) || roomReportId(r.id)) || r.ch.startsWith('#') && !r.hidden && !Object.hasOwn(r, 'publicOrigin'))
            && (!roomReportId(r.id) || r.authorDev === roomReportSubject)
            && (!Object.hasOwn(r, 'publicOrigin') || r.id.startsWith('m') && r.ch.startsWith('#') && validPublicReportOrigin(r.publicOrigin, now()) && r.publicOrigin.at <= r.at)
            && Array.isArray(r.context) && r.context.length >= 1 && r.context.length <= 11 && r.context.every((line) => moderationText(line, 400))
            && [r.devs, r.iphs].every((list) => Array.isArray(list) && list.length > 0 && list.length <= L.lobbyMax && list.every(moderationIdentity)))
            .sort((a, b) => a.at - b.at).slice(-MODERATION_QUEUE_MAX);
        for (const r of goodReports) reports.set(r.id, {
            ch: r.ch, from: r.from, text: r.text, at: r.at, hidden: r.hidden,
            context: r.context.filter(line => line !== REPORT_SAFETY_MARKER),
            devs: new Set(r.devs), iphs: new Set(r.iphs), authorDev: r.authorDev, done: false,
            // A pre-restart tab cannot act on recovered message evidence without reviewing the new snapshot.
            ...(!(personReportId(r.id) || roomReportId(r.id)) ? { requiresReviewRef: true } : {}),
            ...(r.context.includes(REPORT_SAFETY_MARKER) || ((personReportId(r.id) || roomReportId(r.id))
                ? reportedSafetyConcern(r.text)
                : r.context.some(line => line.startsWith('Reporter’s reason · ')
                    && reportedSafetyConcern(line.slice('Reporter’s reason · '.length)))) ? { safetyConcern: true } : {}),
            ...(r.publicOrigin ? { publicOrigin: { ...r.publicOrigin } } : {})
        });
        const goodHeld = (Array.isArray(entries.held) ? entries.held : []).filter((h) => common(h) && h.id.startsWith('m') && h.ch.startsWith('#')
            && moderationTime(h.ts) && moderationIdentity(h.dev) && moderationText(h.reason, 160)
            && ['', '@', '+'].includes(h.prefix) && typeof h.band === 'boolean' && typeof h.me === 'boolean')
            .sort((a, b) => a.ts - b.ts).slice(-MODERATION_QUEUE_MAX);
        for (const h of goodHeld) held.set(h.id, { t: 'line', id: h.id, ch: h.ch, from: h.from, text: h.text, ts: h.ts,
            prefix: h.prefix, band: h.band, me: h.me, reason: h.reason, dev: h.dev });
        let changed = true;
        try { changed = JSON.stringify(stored) !== JSON.stringify(moderationQueue()); } catch (e) { /* replace malformed storage */ }
        if (changed) return saveModerationQueue();
    }
    function aiReviewList() {
        return [...aiReviews.values()].filter((entry) => now() - entry.at < AI_REVIEW_TTL)
            .map((entry) => ({ ...entry, categories: [...entry.categories] }));
    }
    function saveAiReviews() {
        persist('ai-reviews', aiReviewList());
        pushAdmin();
    }
    function pruneAiReviews() {
        let changed = false;
        for (const [id, entry] of aiReviews) if (now() - entry.at >= AI_REVIEW_TTL) { aiReviews.delete(id); changed = true; }
        for (const [id, pending] of aiPending) if (now() - pending.line.ts >= AI_REVIEW_TTL) aiPending.delete(id);
        if (changed) saveAiReviews();
    }
    const publicChannel = chan => !!chan && (chan.kind === 'lobby' ||
        (!chan.modes.k && !chan.modes.locked &&
            (!chan.modes.i || openAdmission(chan) && roomKind(chan) === 'game')));
    const aiCategories = (categories) => Array.isArray(categories) && categories.length <= AI_REVIEW_CATEGORIES.length
        && categories.every((category) => typeof category === 'string' && AI_CATEGORY_SET.has(category));
    const aiModel = (model) => typeof model === 'string' && /^[A-Za-z0-9._:-]{1,100}$/.test(model);
    function requestAiReview(chan, line) {
        if (typeof reviewPublicText !== 'function' || !publicChannel(chan)) return;
        const actor = byNick(line.from), context = controlled?.context;
        if (participationConfigured && (!actor || !participationAllows(actor, 'aiPublicReview'))) return;
        const publicEpoch = aiRoomEpoch.get(chan);
        const stillPublic = () => lines.get(line.id) === line && ch(chan.name) === chan
            && publicChannel(chan) && aiRoomEpoch.get(chan) === publicEpoch;
        const dispatch = () => {
        if (!stillPublic()) return;
        aiPending.set(line.id, { line, chan, publicEpoch, ...(participationConfigured ? { actorId: actor.id, participationRevision: participation.revisionFor(context, actor.id) } : {}) });
        if (aiPending.size > 1000) aiPending.delete(aiPending.keys().next().value);
        try {
            // Only the fresh public text and its opaque id leave this engine. No nicks,
            // room names, device data, history, activity state or PM content are supplied.
            const beforeDispatch = participationConfigured ? async () => {
                if (conns.get(actor.id) !== actor || !stillPublic()) return false;
                const allowed = await participation.providerAllowed(context, { actorId: actor.id, action: 'aiPublicReview', providerReady: true, publicTextEligible: true });
                return allowed && conns.get(actor.id) === actor && stillPublic();
            } : undefined;
            const startDispatch = participationConfigured ? start => participation.startProvider(context,
                { actorId: actor.id, action: 'aiPublicReview', providerReady: true, publicTextEligible: true }, () => {
                    if (conns.get(actor.id) !== actor || !stillPublic()) throw Error('participation-denied');
                    return start();
                }) : undefined;
            const result = reviewPublicText({ id: line.id, text: line.text, ...(beforeDispatch ? { beforeDispatch, startDispatch } : {}) });
            if (result && typeof result.catch === 'function') result.catch(() => aiPending.delete(line.id));
        } catch (e) { aiPending.delete(line.id); } // Review availability never blocks chat.
        };
        if (controlled) controlled.providers.push(dispatch); else dispatch();
    }
    function applyAiReview(id, result) {
        pruneAiReviews();
        const pending = aiPending.get(id);
        aiPending.delete(id); // A review result is consumed at most once, including unavailable results.
        if (!pending || lines.get(id) !== pending.line || ch(pending.line.ch) !== pending.chan
            || !publicChannel(pending.chan) || aiRoomEpoch.get(pending.chan) !== pending.publicEpoch) return false;
        if (participationConfigured) {
            const actor = conns.get(pending.actorId);
            if (!actor || !participationAllows(actor, 'aiPublicReview') || participation.revisionFor(controlled.context, actor.id) !== pending.participationRevision) return false;
        }
        if (!result || result.status !== 'reviewed' || typeof result.flagged !== 'boolean'
            || !aiModel(result.model) || !aiCategories(result.categories)
            || (result.flagged && !result.categories.length)) return false;
        if (result.scores !== undefined && (!result.scores || typeof result.scores !== 'object' || Array.isArray(result.scores)
            || !Object.entries(result.scores).every(([category, score]) => AI_CATEGORY_SET.has(category) && Number.isFinite(score) && score >= 0 && score <= 1))) return false;
        if (!result.flagged) return true;
        const line = pending.line;
        aiReviews.set(id, { id, from: line.from, ch: line.ch, text: line.text, at: now(), model: result.model, categories: [...new Set(result.categories)] });
        while (aiReviews.size > AI_REVIEW_MAX) aiReviews.delete(aiReviews.keys().next().value);
        saveAiReviews();
        return true;
    }
    function restoreAiReviews(stored = []) {
        const valid = (entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
            && typeof entry.id === 'string' && /^m[a-z0-9]{1,80}$/i.test(entry.id)
            && typeof entry.from === 'string' && /^[A-Za-z][A-Za-z0-9_\-[\]{}^`|]{2,19}$/.test(entry.from)
            && typeof entry.ch === 'string' && /^#[a-z0-9-]{2,30}$/.test(entry.ch)
            && typeof entry.text === 'string' && entry.text.length > 0 && entry.text.length <= L.maxChars
            && !/[\u0000-\u001f\u007f]/.test(entry.text)
            && Number.isFinite(entry.at) && entry.at >= 0 && entry.at <= now() && now() - entry.at < AI_REVIEW_TTL
            && aiModel(entry.model) && aiCategories(entry.categories) && entry.categories.length > 0;
        aiReviews.clear();
        for (const entry of (Array.isArray(stored) ? stored : []).filter(valid).sort((a, b) => a.at - b.at)) {
            aiReviews.set(entry.id, { id: entry.id, from: entry.from, ch: entry.ch, text: entry.text, at: entry.at, model: entry.model, categories: [...new Set(entry.categories)] });
        }
        while (aiReviews.size > AI_REVIEW_MAX) aiReviews.delete(aiReviews.keys().next().value);
        let changed = true;
        try { changed = JSON.stringify(stored) !== JSON.stringify(aiReviewList()); } catch (e) { /* malformed storage is replaced */ }
        if (changed) saveAiReviews();
    }

    function statsView() {
        const hours = Object.entries(net.stats.hours).sort(([a], [b]) => a.localeCompare(b));
        const todayStart = Math.floor(now() / DAY) * DAY;
        const todayUTC = new Date(todayStart).toISOString().slice(0, 10);
        const firstRecentDay = new Date(todayStart - 14 * DAY).toISOString().slice(0, 10);
        const byHourOfDay = Array.from({ length: 24 }, () => 0);
        const days = {};
        for (const [key, hour] of hours) {
            const day = key.slice(0, 10);
            const summary = days[day] ||= { joins: 0, peak: 0, lines: 0 };
            summary.joins += hour.joins;
            summary.lines += hour.lines;
            summary.peak = Math.max(summary.peak, hour.peak);
            if (day >= firstRecentDay && day < todayUTC) byHourOfDay[Number(key.slice(11, 13))] += hour.joins;
        }
        const recentDays = Array.from({ length: 14 }, (_, i) => {
            const day = new Date(todayStart - (14 - i) * DAY).toISOString().slice(0, 10);
            return [day, days[day]?.joins || 0];
        });
        const modeJoins = Object.entries(net.stats.rooms).sort((a, b) => b[1] - a[1]);
        return { days, todayUTC, recentDays, byHourOfDayUTC: byHourOfDay, last24: hours.slice(-24), kinds: net.stats.kinds, modeJoins,
            busiestRooms: modeJoins.map(([kind, count]) => [KINDS[kind], count]), // older moderator clients
            mod: net.stats.mod, reports: net.stats.reports, online: [...conns.values()].filter(isNamedParticipant).length };
    }
    function budgetLevel() {
        const day = new Date(now()).toISOString().slice(0, 10);
        if (net.budget.day !== day) net.budget = { day, requests: 0 };
        const used = net.budget.requests / L.requestBudget;
        return used >= 0.95 ? 'closed' : used >= 0.85 ? 'readonly' : 'ok';
    }
    function spend(n) { budgetLevel(); net.budget.requests += n; }

    const transportControlReady = id => conns.has(id) && !roomsBroken && !net.lockAuto;
    function reserveTransportControl(id) {
        // Internal adapter entry only; no chat command or role can mint grants.
        // Failed storage/corrupt state must not reset into a new UTC-day budget.
        if (!transportControlReady(id) || budgetLevel() === 'closed'
            || net.budget.requests + 1 > L.requestBudget * .95) return { ok: false };
        spend(1);
        saveNet(); // durable() withholds the grant until this required write commits.
        return { ok: true, day: net.budget.day, controls: TRANSPORT_CONTROL_BLOCK };
    }

    // ---------- connection lifecycle ----------
    function connect({ id, dev, iph, role = 'fan', email = '', account = '', admin = false, ...binding }) {
        if (conns.size >= SESSION_CONNECTIONS) return { ok: false, status: 429, reason: 'full' };
        spend(1);
        const lvl = budgetLevel();
        const band = role === 'band' || role === 'owner' || role === 'moderator';
        if (lvl === 'closed' && !band) return { ok: false, status: 503, reason: 'budget' };
        if (!band) {
            if (net.lock === 'closed') return { ok: false, status: 503, reason: 'locked' };
            if (banned(net.bans, { dev, iph, account })) return { ok: false, status: 403, reason: 'banned' };
            if ((net.kicks[dev] || 0) > now()) return { ok: false, status: 403, reason: 'kicked' };
            const inLobby = [...conns.values()].filter((c) => !isBand(c)).length;
            if (inLobby >= L.lobbyMax) return { ok: false, status: 429, reason: 'full' };
        }
        const c = { id, dev, iph, role, email, account, admin: band && admin, ...connectionBinding(binding), nick: '', entrySource: '', channels: new Set(), away: '', ignores: new Set(), ignoredPeerIds: new Set(), blocks: new Set(), pmOff: false,
            cams: new Set(), since: now(), lastNick: 0, tokens: L.burst, last: now(), frames: 0, lastSaid: {}, actTokens: L.actBurst, actLast: now() };
        if (c.gameGuest) c.pmOff = true;
        conns.set(id, c);
        if (band) { net.lastBand = now(); if (net.shieldAuto || net.lockAuto) bot(c, 'A saved safety state needs review: fans can read but not talk while the lobby is read-only. Check the band panel; /lobby unlock and /shieldoff when you are ready.'); saveNet(); }
        out(c, { t: 'hello', role, lock: net.lock, shield: net.shield, budget: lvl, needNick: true, verified: !!account, capabilities: capabilities(c), features: { entrySources: 1, roomReportForm: 1, ...(!c.gameGuest ? { participantReportForm: 2, directoryReportForm: 1 } : {}), privateMessageContext: 1, privateMessagePeers: 1, personTargets: 1, roomPersonInvite: 1, roomKeep: 1, messageResults: 1, jamShareResults: 1, nativeJamulus: 1, ...(c.admin ? { banReview: 1 } : {}), ...(openRooms ? { openRooms: 1, openRoomInviteResult: 1 } : {}), ...(openGuestDemo ? { guestReportForm: 1 } : {}), ...(gameNight ? { gameNight: 1, gameOpen: 1, ...(openGuestDemo && openRooms ? { sameRoomGameInvites: 1 } : {}), discordLinks: !participationConfigured, outsideGameLinks: !participationConfigured } : {}) } });
        return { ok: true };
    }

    function disconnect(id, why = 'Quit') {
        const c = conns.get(id);
        if (!c) return;
        rememberSafetyCollection(conns);
        rememberSafetyCollection(participationMedia);
        rememberSafetyCollection(pm);
        for (const name of [...c.channels]) leave(c, ch(name), why, true);
        for (const [k, v] of pm) if (v.fromId === id || v.toId === id) {
            if (v.state === 'pending') endPendingPm(k, v, 'The other visitor disconnected.');
            else {
                pm.delete(k);
                const other = conns.get(v.fromId === id ? v.toId : v.fromId);
                if (other) out(other, { t: 'pm-closed', with: c.nick, ...pmMetadata(v, c) });
            }
        }
        conns.delete(id); participationMedia.delete(id);
        for (const peer of conns.values()) if (peer.ignoredPeerIds.has(id)) {
            rememberSafetyCollection(peer.ignoredPeerIds);
            peer.ignoredPeerIds.delete(id);
            personPreferences(peer);
        }
        pruneReceipts(); // A later connection must never inherit a departed socket's delivery witness.
        if (isBand(c)) {
            rememberSafetyFields(net, 'lastBand');
            net.lastBand = now(); saveNet();
        }
        pushAdmin();
    }

    function leave(c, chan, why = '', quitting = false) {
        if (!chan || !chan.members.has(c.id)) return;
        rememberSafetyCollection(chan.members);
        rememberSafetyCollection(c.channels);
        rememberSafetyCollection(c.cams);
        chan.members.delete(c.id);
        c.channels.delete(chan.name);
        if (![...c.channels].some(name => !['lobby', 'chat', 'jam'].includes(ch(name)?.kind))) {
            rememberSafetyCollection(participationMedia);
            participationMedia.delete(c.id);
        }
        c.cams.delete(lc(chan.name));
        event(chan, quitting ? `${nickOf(c)} has quit (${why || 'Quit'})` : `${nickOf(c)} has left ${channelLabel(chan.name)}${why ? ` (${why})` : ''}`);
        sendChan(chan, { presence: true });
        if (chan.kind !== 'lobby' && chan.members.size === 0) {
            rememberSafetyFields(chan, 'emptySince');
            chan.emptySince = now();
        }
        if (!quitting) out(c, { t: 'part', ch: chan.name, ...(!why && roomKind(chan) === 'game' ? { voluntary: true } : {}) });
        pushList({ presence: true });
    }

    function enter(c, chan, { key = '', gameInvitation = false, admitted, onFull, created = false, roomLinkRetry } = {}) {
        if (chan.members.has(c.id)) return true;
        if (chan.kind !== 'lobby' && !chan.members.size && [...channels.values()].filter((r) => r.kind !== 'lobby' && r.members.size).length >= L.roomsListed) return bot(c, 'All 30 active room slots are busy. Try again shortly.', 'error');
        if (!isBand(c)) {
            if (!owns(c, chan) && banned(chan.bans, c)) return bot(c, `You're banned from ${channelLabel(chan.name)}.`, 'error'), false;
            if (!owns(c, chan) && (chan.kicks[c.dev] || 0) > now()) return bot(c, `Kicked from ${channelLabel(chan.name)} recently. Give it a few minutes.`, 'error'), false;
            if (!openAdmission(chan) && chan.modes.locked && !hosts(c, chan)) return bot(c, `${channelLabel(chan.name)} is locked right now.`, 'error'), false;
            if (!openAdmission(chan) && chan.modes.i && !gameInvitation && !chan.invites.has(c.dev) && !hosts(c, chan)) return bot(c, `${channelLabel(chan.name)} is invite-only (+i). Ask an @ to /invite you.`, 'error'), false;
            if (!openAdmission(chan) && chan.modes.k && key !== chan.modes.k && !hosts(c, chan)) return bot(c, `${channelLabel(chan.name)} needs a key (+k): /join ${chan.name} key`, 'error'), false;
            if (chan.members.size >= chan.modes.l - (chan.owner && !owns(c, chan) && !membersOf(chan).some((m) => owns(m, chan)) ? 1 : 0)) {
                onFull?.();
                bot(c, `${channelLabel(chan.name)} is full (+l ${chan.modes.l}).`, 'error');
                return false;
            }
        }
        admitted?.();
        if (owns(c, chan) || c.account && chan.cohosts.has(c.account)) chan.renewed = now();
        chan.members.add(c.id);
        chan.emptySince = null;
        if (chan.kind !== 'lobby') bump(net.stats.rooms, roomKind(chan));
        c.channels.add(chan.name);
        const act = actSnapshot(chan);
        if (act?.video) {
            if (!participationAllows(c, 'receiveMedia') || !participationAllows(c, 'externalProvider')) act.video = null;
            else noteParticipationMedia(c, 'receiveMedia', 'externalProvider');
        }
        // Classic IRC: channel metadata/current activity may synchronize, but chat begins now.
        // The bounded moderation context above is not a visitor backlog.
        out(c, { t: 'join', ch: chanView(chan, c), act, ...(act?.video ? { ts: now() } : {}),
            ...(created ? { created: true } : {}), ...(roomLinkRetry ? { roomLinkRetry } : {}) });
        event(chan, `${nickOf(c)} has joined ${channelLabel(chan.name)}`);
        if (chan.kind === 'lobby') bot(c, `welcome to ${LOBBY_LABEL}, ${c.nick}. Use the flag beside a message to report it.`);
        else if (chan.kind === 'jam') bot(c, openGuestDemo
            ? `welcome to ${chan.name}. Use the room call to talk and Jamulus to play together. Your host can share the server address.`
            : `welcome to ${chan.name}. Use Jamulus to play together, or join a WebJam invite when your host shares one. Ethernet is recommended for music.`);
        else if (roomKind(chan) === 'game') bot(c, 'Chat starts when you join. Use the flag beside a message to report it.');
        else if (chan.kind === 'chat') bot(c, `welcome to ${channelLabel(chan.name)}. The room host runs this conversation; site moderators handle abuse. Chat starts when you join. If this room has a call, you can choose whether to use audio or a camera.`);
        else bot(c, `welcome to ${chan.name}. The room host runs this activity; site moderators handle abuse. Cameras stay off unless you turn yours on (18+).`);
        sendChan(chan, { presence: true });
        pushList({ presence: true });
        return true;
    }

    // ---------- inbound ----------
    function message(id, raw, charged = false, returningPlayer = false) {
        const c = conns.get(id);
        if (!c) return;
        if (!charged) { c.frames += 1; spend(1 / 20); }
        if (typeof raw !== 'string' || raw.length > L.actFrameBytes) return kill(c, 4400, 'bad frame');
        let f;
        try { f = JSON.parse(raw); } catch (e) { return kill(c, 4400, 'bad frame'); }
        if (!f || typeof f !== 'object' || typeof f.t !== 'string') return kill(c, 4400, 'bad frame');
        const jamEnvelope = f.t === 'cmd' && f.name === 'jamlink' && Array.isArray(f.args) && f.args.length === 2 && f.args[0] === 'invitation';
        const maxBytes = f.t === 'act' || jamEnvelope ? L.actFrameBytes : Math.min(L.frameBytes, L.actFrameBytes);
        if (raw.length > maxBytes || encoder.encode(raw).byteLength > maxBytes) return kill(c, 4400, 'bad frame');
        if (c.frames > L.framesPerConnection) return kill(c, 4429, 'frame cap');
        // Per-request opt-in after the numeric hello capability. This token
        // lives only on the call stack and the caller's staged result, never
        // on published lines, receipts, queues or persistent connections.
        const ordinaryText = value => typeof value === 'string' && value.trim()
            && (!value.startsWith('/') || value.startsWith('//'));
        const ordinarySay = f.t === 'say' && ordinaryText(f.text) && typeof f.ch === 'string'
            && (/^#[a-z0-9-]{2,30}$/i.test(f.ch) || isPrivateContext(f.ch));
        const ordinaryPm = f.t === 'cmd' && f.name === 'msg' && Array.isArray(f.args) && f.args.length === 2
            && moderationNick(f.args[0]) && typeof f.args[1] === 'string' && f.args[1].trim()
            && typeof f.ch === 'string' && (lc(f.ch) === `pm:${lc(f.args[0])}` || validPmRef(f.pmRef) && f.ch === `pm:${f.pmRef}`);
        const feedback = Object.hasOwn(f, 'clientMessageId') && typeof f.clientMessageId === 'string'
            && /^[a-f0-9]{32}$/.test(f.clientMessageId) && (ordinarySay || ordinaryPm)
            ? { id: f.clientMessageId, status: 'rejected' } : null;
        const jamFeedback = f.t === 'cmd' && f.name === 'jamlink' && Array.isArray(f.args) && f.args.length === 2
            && ['invitation', 'web'].includes(f.args[0]) && typeof f.ch === 'string' && /^#[a-z0-9-]{2,30}$/i.test(f.ch)
            && typeof f.jamRequestId === 'string' && /^[a-f0-9]{32}$/.test(f.jamRequestId)
            ? { id: f.jamRequestId, status: 'rejected' } : null;
        const result = feedback ? status => { feedback.status = status; }
            : jamFeedback ? status => { jamFeedback.status = status; } : undefined;
        try {
        if (f.t !== 'cmd' && ['personContext', 'personPeer', 'personNamed', 'cohostAccount'].some(key => Object.hasOwn(f, key))) return stalePerson(c);
        if (c.safetyOnly) return safetyOnlyMessage(c, f);
        if (!c.nick && f.t !== 'hello') return bot(c, 'Pick a nickname first.', 'error');
        if (c.gameGuest && !['hello', 'report'].includes(f.t) && (f.ch !== c.gameGuest.room || !['say', 'cmd'].includes(f.t))) {
            return bot(c, 'This invitation is for your Game Night room.', 'error');
        }
        if (f.t === 'entry-source') {
            const source = normalizeEntrySource(f.source, entrySites);
            // A privacy withdrawal must not consume command tokens or wait for
            // them to refill. Admission, frame/byte caps and daily accounting
            // above still apply. New sharing keeps the ordinary command limit.
            if (source && !limited(c, 'command', 10, 1, true)) return out(c, { t: 'entry-source', source: c.entrySource, accepted: false });
            if (source) requireParticipation(c, 'publicArtifact');
            if (source !== c.entrySource) {
                c.entrySource = source;
                for (const name of c.channels) sendChan(ch(name));
            }
            // No-op withdrawals acknowledge only their sender, never broadcast.
            return out(c, { t: 'entry-source', source: c.entrySource, accepted: true });
        }
        if (f.t !== 'act' && f.t !== 'say' && f.t !== 'cmd' && !limited(c, 'command', 10, 1, true)) return;
        switch (f.t) {
        case 'hello': return hello(c, f, returningPlayer);
        case 'say': {
            const text = typeof f.text === 'string' ? f.text : '';
            if (text.startsWith('/') && !text.startsWith('//')) return runLine(c, f.ch, text, f);
            if (isPrivateContext(f.ch)) {
                const peer = f.ch === `pm:${f.pmRef}` && boundPm(c, f);
                return peer ? privmsg(c, peer.nick, text.replace(/^\/\//, '/'), false, result, peer) : stalePm(c);
            }
            if (Object.hasOwn(f, 'pmPeer') || Object.hasOwn(f, 'pmRef')) return stalePm(c);
            return say(c, f.ch, text.replace(/^\/\//, '/'), false, result);
        }
        case 'cmd': {
            const name = lc(f.name);
            const args = jamEnvelope ? ['invitation', typeof f.args[1] === 'string' ? f.args[1] : '']
                : Array.isArray(f.args) ? f.args.slice(0, 8).map((a) => String(a).slice(0, 300)) : [];
            const ref = Object.hasOwn(f, 'roomInstance') ? f.roomInstance : undefined;
            const roomLinkJoin = name === 'join' && openRooms && f.roomInvite === true && validPmRef(ref);
            const roomLinkPart = name === 'part' && openRooms && validPmRef(ref) && validPmRef(f.roomLinkRetry)
                && typeof f.ch === 'string' && /^#[a-z0-9-]{2,30}$/.test(f.ch) && args.length === 0;
            const roomLinkRetry = (roomLinkJoin || roomLinkPart) && validPmRef(f.roomLinkRetry) ? f.roomLinkRetry : undefined;
            let roomFull = false, retryAfter = 0;
            const roomLink = roomLinkJoin || roomLinkPart ? {
                roomInvite: roomLinkJoin, roomLinkRetry, onFull: () => { roomFull = true; }, onRateLimit: seconds => { retryAfter = seconds; }
            } : null;
            const outcome = command(c, f.ch, name, args, ref, roomLink || result, f);
            if (name === 'invite' && validPmRef(f.roomPersonInvite)) {
                out(c, { t: 'room-person-invite-result', request: f.roomPersonInvite, sent: outcome === true });
            }
            const offerRequest = validPmRef(f.roomOfferJoin) ? f.roomOfferJoin : '';
            if (name === 'join' && (offerRequest || roomLinkJoin) && validPmRef(ref) && /^#[a-z0-9-]{2,30}$/.test(args[0])) {
                const room = ch(args[0]);
                const available = room?.keepRef === ref;
                const stalePublicLink = openGuestDemo && roomLinkJoin && !available;
                out(c, { t: 'room-invite-result', room: args[0], ref, accepted: available && room.members.has(c.id),
                    ...(offerRequest ? { offerRequest, available } : stalePublicLink ? { available: false } : {}),
                    ...(roomFull ? { retry: 'full' } : {}),
                    ...(available && retryAfter ? { retry: 'rate-limit' } : {}), ...(roomLinkRetry ? { roomLinkRetry } : {}) });
            }
            if (roomLinkPart) {
                const room = ch(f.ch);
                out(c, { t: 'room-link-part-result', room: f.ch, ref, roomLinkRetry,
                    retryAfter: room?.keepRef === ref && room.members.has(c.id) ? retryAfter : 0 });
            }
            return outcome;
        }
        case 'report':
            if (roomReportId(f.id)) return reportRoom(c, f);
            return !c.gameGuest && personReportId(f.id)
                ? reportPerson(c, f) : report(c, String(f.id || ''), f.text, openGuestDemo ? f : null);
        case 'cam': return cam(c, f.ch, !!f.on, f.adult18 === true, f.roomInstance);
        case 'act': return roomAct(c, f);
        case 'admin-refresh': {
            if (!isStaff(c) || !c.admin) return undefined;
            if (f.ch === undefined) return out(c, { t: 'admin', state: { ...adminState(), capabilities: capabilities(c) } });
            const room = typeof f.ch === 'string' && ch(f.ch);
            if (!room || room.kind === 'lobby' || f.roomInstance !== room.keepRef) return bot(c, 'That room changed. Refresh the panel and choose it again.', 'error');
            return out(c, { t: 'admin-room-bans', ch: room.name, roomInstance: room.keepRef, bans: banReviewRows(room.bans) });
        }
        default: return kill(c, 4400, 'bad frame');
        }
        } finally {
            // Existing durable/controlled output staging also withholds this
            // result. A failed transaction discards it with the actual output.
            if (feedback) out(c, { t: 'message-result', id: feedback.id, status: feedback.status });
            // Request feedback carries no room capability or authority. It is
            // staged with real output and never added to connection/storage state.
            if (jamFeedback) out(c, { t: 'jam-share-result', id: jamFeedback.id, status: jamFeedback.status });
        }
    }

    function safetyOnlyMessage(c, frame) {
        if (!limited(c, 'command', 10, 1, true)) return;
        if (frame.t === 'report') return report(c, String(frame.id || ''), frame.text);
        if (frame.t === 'cam' && frame.on === false) return bot(c, 'Your camera and sharing are off.');
        if (frame.t === 'entry-source' && frame.source === '') return out(c, { t: 'entry-source', source: '', accepted: true });
        let name, args;
        if (frame.t === 'cmd' && typeof frame.name === 'string' && Array.isArray(frame.args)) {
            name = lc(frame.name); args = frame.args.slice(0, 8).map(value => String(value).slice(0, 300));
        } else if (frame.t === 'say' && typeof frame.text === 'string' && frame.text.startsWith('/') && !frame.text.startsWith('//')) {
            args = normalize(frame.text, 400).slice(1).split(' '); name = lc(args.shift());
        }
        name = ({ h: 'help', '?': 'help', exit: 'quit', bye: 'quit', leave: 'part', deny: 'decline' })[name] || name;
        const intent = personEnvelope(c, frame, name);
        if (!intent) return stalePerson(c);
        if (frame.t === 'cmd' && ['block', 'ignore', 'unignore'].includes(name) && !intent.bound && !intent.pmBound && !intent.named) return stalePerson(c);
        if (frame.t === 'cmd' && isPrivateContext(frame.ch) && ['block', 'ignore', 'unignore'].includes(name)
            && !intent.named && !Object.hasOwn(frame, 'pmPeer') && !Object.hasOwn(frame, 'pmRef')) return stalePm(c);
        if (name === 'quit') return kill(c, 1000, 'Sharing session ended');
        if (name === 'help') return bot(c, 'Sharing is stopped. You can report messages already delivered here, /block nick, /ignore nick, or /quit. Leave this beta to end your session.');
        if (name === 'part' || name === 'decline') return bot(c, 'You have left the rooms and private conversations. Reporting remains available here.');
        if (name === 'pm' && lc(args[0]) === 'off') return out(c, { t: 'pm-setting', off: true, text: 'PMs are off.' });
        if (name === 'ignore' || name === 'unignore') {
            const bound = intent.bound || intent.pmBound;
            const peer = intent.bound ? selectedPerson(c, frame) : intent.pmBound ? boundSafetyPeer(c, frame) : null;
            if (bound && !peer) return stalePm(c);
            if (peer) personDependency(peer, intent.bound ? ch(frame.ch) : null);
            return handlers[name](c, null, args, undefined, undefined, peer);
        }
        if (name === 'block') {
            const bound = intent.bound || intent.pmBound;
            const person = intent.bound ? selectedPerson(c, frame, true) : intent.pmBound ? boundSafetyPeer(c, frame, true) : target(c, args[0]);
            if (bound && !person) return stalePm(c); if (!person) return;
            if (bound) personDependency(person, intent.bound ? ch(frame.ch) : null);
            if ((!c.blocks.has(person.dev) && c.blocks.size >= SESSION_PREFERENCES)
                || (!bound && person.nick && !c.ignores.has(lc(person.nick)) && c.ignores.size + c.ignoredPeerIds.size >= SESSION_PREFERENCES)) return bot(c, 'Your block or ignore list is full (50 each).', 'error');
            rememberSafetyCollection(c.blocks);
            rememberSafetyCollection(c.ignores);
            c.blocks.add(person.dev); if (!bound && person.nick) c.ignores.add(lc(person.nick));
            bot(c, `Blocked ${person.nick || 'this visitor'}. Sharing and private conversations remain off.`);
            return personPreferences(c);
        }
        return bot(c, 'Sharing is stopped. Reporting, blocking and leaving remain available.', 'error');
    }

    function kill(c, code, reason) { if (closeBatch) closeBatch.push([c.id, code, reason]); else close(c.id, code, reason); disconnect(c.id, reason); }

    function gameGuestNick(seed) {
        for (const prefix of ['Guest', 'Player', 'Arcade']) {
            for (let offset = 0; offset < 8; offset++) {
                const suffix = String((seed + offset) % 1_000_000).padStart(6, '0');
                const candidate = checkNick(`${prefix}-${suffix}`, net.lists);
                if (candidate.ok && !byNick(candidate.nick, { includePanel: true })) return candidate;
            }
        }
        return { ok: false, reason: 'Couldn’t assign a guest name. Ask your host for a fresh invitation.' };
    }

    function hello(c, f, returningPlayer) {
        if (c.nick) return bot(c, 'Already here. Use /nick to change.', 'error');
        if (!isStaff(c) && f.age13 !== true) return bot(c, 'Tick "I\'m 13+ and will be cool" to chat.', 'error');
        const game = c.gameGuest && invitedGameRoom(c.gameGuest, returningPlayer);
        if (c.gameGuest && (!game || game.host?.blocks.has(c.dev))) return out(c, { t: 'nick-error', text: 'Your host’s room is unavailable. Ask them to send a fresh invitation.' });
        const v = c.gameGuest ? gameGuestNick(c.gameGuest.nameSeed) : checkNick(f.nick, net.lists, { band: isBand(c) });
        if (!v.ok) return out(c, { t: 'nick-error', text: v.reason });
        if (byNick(v.nick, { includePanel: true })) return out(c, { t: 'nick-error', text: 'That nick is taken right now.' });
        if (!isBand(c) && banned(net.bans, { ...c, nick: v.nick })) { kill(c, 4403, 'banned'); return undefined; }
        requireParticipation(c, 'publicArtifact');
        c.nick = v.nick;
        c.dashboardOnly = c.admin && f.dashboardOnly === true;
        c.entrySource = game ? '' : normalizeEntrySource(f.entrySource, entrySites);
        c.lastNick = now();
        const admitted = () => {
            if (f.sameRoomGameOffers === 1) c.sameRoomGameOffers = 1;
            if (!c.dashboardOnly) { statHour().joins += 1; statPeak(); }
            out(c, { t: 'welcome', id: c.id, nick: c.nick, role: c.role, band: isBand(c), moderator: c.role === 'moderator', verified: !!c.account, capabilities: capabilities(c) });
            personPreferences(c);
        };
        if (game) {
            if (!enter(c, game.room, { gameInvitation: true, admitted })) {
                c.nick = '';
                return out(c, { t: 'nick-error', text: 'The Game Night room cannot admit you right now. Ask the host to check room access.' });
            }
        } else {
            admitted();
            out(c, { t: 'list', rooms: directory(c) });
            // Opening the staff panel does not join public chat. Staff use the
            // regular lobby connection when they want to talk to visitors.
            if (!c.dashboardOnly) enter(c, ch(LOBBY));
        }
        if (c.admin) {
            out(c, { t: 'admin', state: { ...adminState(), capabilities: capabilities(c) } });
            pushAdmin();
        }
        return undefined;
    }

    // Every typed line funnels through here; tap buttons send {t:'cmd'} which lands in command() the same way.
    function runLine(c, where, text, frame) {
        const parts = normalize(text, 400).slice(1).split(' ');
        const name = lc(parts.shift());
        const ruleRoom = name === 'unban' && /^(dev|account|iph|nick):/i.test(parts[0] || '') ? ch(where)?.keepRef : undefined;
        return command(c, where, name, parts, ruleRoom, undefined, { ...frame, ...(['msg', 'm'].includes(name) ? { pmExplicit: true } : {}) },
            isPrivateContext(where) && name === 'slap' && parts[0] ? parts[0] : undefined);
    }

    function allowed(c, scope, chan) {
        if (scope === 'any') return true;
        if (scope === 'moderator') return isStaff(c);
        if (scope === 'band') return isBand(c);
        if (scope === 'chanop') return !!chan && chan.kind !== 'lobby' ? isOp(c, chan) : isStaff(c); // lobby ops = band only
        return false;
    }

    function command(c, where, name, args, roomInstance, messageResult, frame, typedMention) {
        if (c.gameGuest && !['part', 'leave', 'quit', 'exit', 'bye', 'me', 'help', 'h', '?', 'block', 'unblock', 'ignore', 'unignore'].includes(name)) {
            return bot(c, 'This invitation is for playing and chatting in your Game Night room.', 'error');
        }
        if (!limited(c, 'command', 10, 1, true, { onRateLimit: messageResult?.onRateLimit })) return;
        if (roomsBroken && !['help', 'list', 'names', 'whois', 'part', 'quit', 'lobby', 'log'].includes(name)) return bot(c, 'Storage needs administrator recovery before changes can continue.', 'error');
        const alias = { j: 'join', leave: 'part', m: 'msg', q: 'query', w: 'whois', who: 'names', exit: 'quit', bye: 'quit', h: 'help', '?': 'help', deny: 'decline', approveheld: 'approve' };
        name = alias[name] || name;
        const scope = COMMANDS[name];
        if (!scope) return bot(c, `Unknown command /${String(name).slice(0, 20)}. Try /help.`, 'error');
        frame ||= {};
        const intent = personEnvelope(c, frame, name);
        if (!intent) return stalePerson(c);
        const rankMode = name === 'mode' && /[ov]/.test(String(/^#/.test(args[0] || '') ? args[1] || '' : args[0] || ''));
        if (frame.t === 'cmd' && name !== 'mode' && NAMED_PERSON_COMMANDS.has(name) && !intent.bound && !intent.pmBound && !intent.named && !intent.account
            && !(name === 'msg' && frame.pmExplicit === true)) return stalePerson(c);
        if (frame.t === 'cmd' && name === 'mode' && (rankMode ? !intent.named : Object.hasOwn(frame, 'personNamed'))) return stalePerson(c);
        if (frame?.t === 'cmd' && isPrivateContext(where) && ['block', 'ignore', 'unignore', 'whois', 'query', 'accept', 'decline'].includes(name)
            && !intent.named && !Object.hasOwn(frame, 'pmPeer') && !Object.hasOwn(frame, 'pmRef')) return stalePm(c);
        if ((Object.hasOwn(frame || {}, 'pmPeer') || Object.hasOwn(frame || {}, 'pmRef'))
            && ['msg', 'me', 'slap'].includes(name) && !isPrivateContext(where) && !(name === 'msg' && frame?.pmExplicit === true)) return stalePm(c);
        let boundPeer;
        if (intent.bound) {
            boundPeer = selectedPerson(c, frame, ['block', 'unblock'].includes(name));
            if (!boundPeer) return stalePerson(c);
        }
        if (['accept', 'decline', 'block', 'whois', 'ignore', 'unignore', 'query'].includes(name) && (Object.hasOwn(frame || {}, 'pmPeer') || Object.hasOwn(frame || {}, 'pmRef'))) {
            boundPeer = ['block', 'whois', 'ignore', 'unignore'].includes(name) ? boundSafetyPeer(c, frame, name === 'block')
                : boundPm(c, frame, 'pending') || (name === 'query' ? boundPm(c, frame) : null);
            if (!boundPeer) return stalePm(c);
        }
        if (isPrivateContext(where) && ['me', 'slap', 'msg'].includes(name) && !(name === 'msg' && frame?.pmExplicit === true)) {
            const peer = where === `pm:${frame?.pmRef}` && boundPm(c, frame);
            if (!peer) return stalePm(c);
            // Only runLine can supply a deliberate typed mention. The route
            // remains bound; stale quick-button arguments never resolve names.
            const mentioned = name === 'slap' && typedMention !== undefined ? target(c, typedMention) : peer;
            if (!mentioned) return undefined;
            const text = name === 'me' ? args.join(' ') : name === 'slap' ? `slaps ${mentioned.nick} around a bit with a large trout` : args.slice(1).join(' ');
            return privmsg(c, peer.nick, text, name !== 'msg', messageResult, peer);
        }
        // Channel-scoped op commands may name the channel as the first argument (/mode #room +m, /close #room).
        let chan = ch(where);
        if (['mode', 'close', 'lock', 'invite'].includes(name) && /^#/.test(args[0] || '') && ch(args[0])) {
            if (name !== 'invite') chan = ch(args.shift());
        }
        if (name === 'invite' && args[1] && ch(args[1])) chan = ch(args[1]);
        if (['part', 'names'].includes(name) && args[0] && ch(args[0])) chan = ch(args[0]);
        if (intent.bound && PERSON_ROOM_COMMANDS.has(name)
            && (!chan || chan.name !== where || frame.roomInstance !== chan.keepRef || !c.channels.has(chan.name) && !isStaff(c))) return stalePerson(c);
        if (roomInstance !== undefined && !['join', 'register'].includes(name)
            && (typeof roomInstance !== 'string' || !validPmRef(roomInstance) || chan?.keepRef !== roomInstance)) return stalePerson(c);
        if (!chan && where && !CONTEXT_INDEPENDENT_COMMANDS.has(name))
            return bot(c, 'Choose a channel before using this command. Your private conversation is not the lobby.', 'error');
        chan ||= ch(LOBBY);
        const exactRule = name === 'unban' && /^(dev|account|iph|nick):/i.test(args[0] || '');
        if (exactRule && (!validPmRef(roomInstance) || chan.keepRef !== roomInstance)) return stalePerson(c);
        const reviewsRule = Object.hasOwn(frame, 'banReviewRef');
        if (reviewsRule && (frame.t !== 'cmd' || !exactRule || !isStaff(c) || !c.admin || !validPmRef(frame.banReviewRef))) return stalePerson(c);
        if (!allowed(c, scope, chan)) {
            log(nickOf(c), 'denied', `/${name}`, 'not permitted', chan ? chan.name : '');
            return out(c, { t: 'denied', cmd: name, text: `* /${name}: permission denied. ${scope === 'band' ? 'Band administrators only.' : scope === 'moderator' ? 'Site moderators only.' : `You need @ in ${chan ? channelLabel(chan.name) : 'that room'}.`}` });
        }
        if (c.role === 'moderator' && chan.kind === 'lobby' && ['mode', 'lock', 'op', 'deop', 'voice', 'devoice', 'topic'].includes(name)) return bot(c, 'Site configuration is restricted to band administrators.', 'error');
        const directInvite = name === 'invite' && intent.bound && validPmRef(frame.roomPersonInvite);
        // Leave room for bounded metadata changes and disconnect bookkeeping. Cleanup
        // remains available when storage is full; refuse growth before side effects.
        const growsRoom = chan.kind !== 'lobby' && (
            ['register', 'transfer', 'acceptowner', 'op', 'voice', 'ban'].includes(name)
            || name === 'invite' && !(directInvite && openAdmission(chan)) && !sameOpenGameRoom(chan, boundPeer)
            || name === 'topic' && args.length > 0
            || name === 'lock' && lc(args[0]) !== 'off'
            || name === 'cohost' && args[0] === 'add'
            || name === 'mode' && String(args[0] || '').startsWith('+'));
        if (growsRoom && !roomCapacity()) return bot(c, 'Room storage is full. Clear an idle canvas or remove unused room grants before adding more.', 'error');
        if (boundPeer) personDependency(boundPeer, intent.bound ? ch(frame.ch) : null);
        if (intent.account) personDependency(null, chan);
        if (exactRule) personDependency(null, chan);
        const fn = handlers[name];
        return fn(c, chan, args, roomInstance, messageResult, boundPeer, intent.account, reviewsRule ? frame.banReviewRef : undefined, directInvite);
    }

    const target = (c, nick) => {
        const t = byNick(nick);
        if (!t) bot(c, `No such nick: ${String(nick || '').slice(0, 20)}`, 'error');
        return t;
    };

    function consumeDaily(c) {
        const day = new Date(now()).toISOString().slice(0, 10);
        const keys = [c.dev, ...(c.account ? [c.account] : [])];
        if (devStats.size + keys.filter((key) => !devStats.has(key)).length > 5000) { bot(c, 'Daily allowance storage is busy. Try again later.', 'error'); return false; }
        const rows = keys.map((key) => { const old = devStats.get(key) || {}; return [key, old.day === day ? old : { ...old, day, msgs: 0 }]; });
        if (rows.some(([, st]) => st.msgs >= L.perDeviceDay)) { bot(c, 'That’s 200 lines today. Come back tomorrow.', 'error'); return false; }
        for (const [key, st] of rows) devStats.set(key, { ...st, msgs: (st.msgs || 0) + 1 });
        return true;
    }
    function limited(c, kind, cap, refill, ip = false, { onRateLimit, reportRejection } = {}) {
        if (isBand(c)) return true;
        const keys = [`dev:${c.dev}`, ...(c.account ? [`account:${c.account}`] : [])];
        let retry = rates.take(keys, kind, cap, refill);
        if (ip) retry = Math.max(retry, rates.take([c.iph], 'ip-command', 120, 2));
        if (!retry) return true;
        const text = `Please wait ${retry}s before trying again.`;
        onRateLimit?.(retry);
        if (reportRejection) reportRejection(text);
        else if (!c.rateNotice || now() - c.rateNotice >= 5000) {
            c.rateNotice = now(); out(c, { t: 'rate-limit', scope: kind, retryAfter: retry, text });
        }
        return false;
    }
    function ownerOnly(c, room) {
        if (room.kind === 'lobby' || !owns(c, room)) { bot(c, 'Only the registered room owner can do that.', 'error'); return false; }
        return true;
    }
    function removeDeviceOp(room, dev) { room.ops.delete(dev); room.opAccounts.delete(dev); }
    function removeCohost(room, account) {
        room.cohosts.delete(account); delete room.cohostLabels[account];
        if (room.transfer?.to === account) room.transfer = null;
        // Grant-time bindings survive disconnect/restart. Legacy unmapped grants
        // can also be identified by an exact admitted account/device binding,
        // but never by a retained label or a subsequently reused nickname.
        for (const [dev, grantedAccount] of room.opAccounts) if (grantedAccount === account) removeDeviceOp(room, dev);
        for (const person of conns.values()) if (person.account === account && !room.opAccounts.has(person.dev)) removeDeviceOp(room, person.dev);
    }
    // The opaque nonce fences socket data across clear/replacement and is
    // stripped by a legacy reader that rewrites the previous room schema.
    const roomMetadata = room => ({ ...roomRecord(room), keepRef: room.keepRef, opAccounts: [...room.opAccounts],
        ...(room.kind === 'jam' && validPmRef(room.nativeJamulusResume) ? { nativeJamulusResume: room.nativeJamulusResume } : {}) });
    function roomSnapshot() { return { version: 1, rooms: [...channels.values()].filter((r) => r.kind !== 'lobby').map(roomMetadata) }; }
    function validOpAccounts(room) {
        // The optional field keeps existing ops arrays readable without inventing
        // historical identity associations. Each current grant adds at most one.
        const rows = room.opAccounts;
        return rows === undefined || Array.isArray(rows) && rows.length <= room.ops.length
            && rows.every((row) => Array.isArray(row) && row.length === 2 && row.every(moderationIdentity) && room.ops.includes(row[0]))
            && new Set(rows.map(([dev]) => dev)).size === rows.length;
    }
    // Metadata belongs to an already admitted WebSocket, never to a returning nickname.
    // The adapter supplies the exact live socket identities again after hibernation.
    function sessionMetadata() {
        const live = [...conns.values()].filter((c) => c.nick || c.safetyOnly);
        return { version: 1, lobbyInstance: ch(LOBBY).keepRef, connections: live.map((c) => ({
            id: c.id, dev: c.dev, iph: c.iph, account: c.account || '', role: c.role, admin: c.admin,
            nick: c.nick, entrySource: c.entrySource, channels: [...c.channels], away: c.away, ignores: [...c.ignores], ...(c.ignoredPeerIds.size ? { ignoredPeerIds: [...c.ignoredPeerIds] } : {}), blocks: [...c.blocks], pmOff: c.pmOff,
            cams: [...c.cams], since: c.since, lastNick: c.lastNick, tokens: c.tokens, last: c.last, frames: c.frames,
            lastSaid: Object.fromEntries(Object.entries(c.lastSaid).filter(([name]) => c.channels.has(name))),
            actTokens: c.actTokens, actLast: c.actLast, camReports: c.camReports || 0,
            ...(c.sameRoomGameOffers === 1 ? { sameRoomGameOffers: 1 } : {}),
            ...(c.dashboardOnly ? { dashboardOnly: true } : {}),
            ...(c.safetyOnly ? { safetyOnly: true } : {})
        })), pm: [...pm].filter(([, p]) => p.state === 'open' && conns.has(p.fromId) && conns.has(p.toId))
            .map(([key, p]) => ({ key, from: p.from, fromId: p.fromId, toId: p.toId, state: 'open', ...(p.ref ? { ref: p.ref } : {}) })),
        pendingPm: [...pm].filter(([, p]) => p.state === 'pending' && conns.has(p.fromId) && conns.has(p.toId))
            .map(([key, p]) => ({ key, from: p.from, fromId: p.fromId, toId: p.toId, at: p.at, hadFirst: !!p.first || !!p.lostFirst, ...(p.ref ? { ref: p.ref } : {}) })) };
    }
    function sessionSnapshot() {
        return { ...sessionMetadata(), receipts: [...receipts.values()].map((r) => ({ ...r, recipients: [...r.recipients] })) };
    }
    function restoreSessions(saved, liveIdentities = []) {
        const rejected = [], resumed = [];
        const rejectAll = (reason) => ({ resumed, rejected: liveIdentities.map((a) => ({ id: a.id, reason })) });
        if (!saved) return rejectAll('session-missing');
        const obj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
        const time = (v) => Number.isFinite(v) && v >= 0 && v <= now();
        const namesList = (list, max, valid) => Array.isArray(list) && list.length <= max && new Set(list).size === list.length && list.every(valid);
        const chanName = (v) => typeof v === 'string' && /^#[a-z0-9-]{2,30}$/.test(v);
        const nick = (v) => typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_\-[\]{}^`|]{2,19}$/.test(v);
        const numeric = (v, max) => Number.isFinite(v) && v >= 0 && v <= max;
        const valid = (s) => obj(s) && ['id', 'dev', 'iph'].every((k) => moderationIdentity(s[k]))
            && (s.account === '' || moderationIdentity(s.account)) && ['fan', 'moderator', 'band', 'owner'].includes(s.role)
            && typeof s.admin === 'boolean' && (!Object.hasOwn(s, 'safetyOnly') || s.safetyOnly === true)
            && (!Object.hasOwn(s, 'sameRoomGameOffers') || s.sameRoomGameOffers === 1)
            && (!Object.hasOwn(s, 'dashboardOnly') || s.dashboardOnly === true && s.admin)
            && (s.safetyOnly ? s.nick === '' : nick(s.nick)) && namesList(s.channels, 31, chanName)
            && typeof s.away === 'string' && s.away.length <= 80
            && namesList(s.ignores, SESSION_PREFERENCES, nick)
            && (!Object.hasOwn(s, 'ignoredPeerIds') || namesList(s.ignoredPeerIds, SESSION_PREFERENCES, moderationIdentity))
            && !(s.ignoredPeerIds || []).includes(s.id) && s.ignores.length + (s.ignoredPeerIds?.length || 0) <= SESSION_PREFERENCES
            && namesList(s.blocks, SESSION_PREFERENCES, moderationIdentity)
            && typeof s.pmOff === 'boolean' && namesList(s.cams, 30, chanName) && s.cams.every((name) => s.channels.includes(name))
            && (!s.safetyOnly || !s.channels.length && !s.cams.length && s.entrySource === '' && s.away === '' && s.pmOff)
            && time(s.since) && time(s.lastNick) && time(s.last) && time(s.actLast)
            && numeric(s.tokens, L.burst) && numeric(s.actTokens, L.actBurst)
            && Number.isInteger(s.frames) && numeric(s.frames, L.framesPerConnection)
            && Number.isInteger(s.camReports) && numeric(s.camReports, L.lobbyMax)
            && obj(s.lastSaid) && Object.keys(s.lastSaid).length <= 31 && Object.entries(s.lastSaid).every(([name, at]) => s.channels.includes(name) && time(at));
        try {
            if (conns.size || saved.version !== 1 || Object.hasOwn(saved, 'lobbyInstance') && !validPmRef(saved.lobbyInstance)
                || !Array.isArray(saved.connections) || saved.connections.length > SESSION_CONNECTIONS
                || encoder.encode(JSON.stringify(saved)).byteLength > SESSION_STATE_BYTES || saved.connections.some((s) => !valid(s))
                || new Set(saved.connections.map((s) => s.id)).size !== saved.connections.length
                || new Set(saved.connections.filter(s => !s.safetyOnly).map((s) => lc(s.nick))).size !== saved.connections.filter(s => !s.safetyOnly).length
                || !Array.isArray(saved.pm) || saved.pm.length > SESSION_PM_PAIRS || saved.pm.some((p) => !obj(p) || p.state !== 'open' || typeof p.key !== 'string'
                    || p.key.split('|').length !== 2 || !p.key.split('|').every(moderationIdentity) || pairKey(...p.key.split('|')) !== p.key
                    || Object.hasOwn(p, 'ref') && !validPmRef(p.ref) || !moderationIdentity(p.from) || (p.fromId === undefined && p.toId === undefined ? !p.key.split('|').includes(p.from)
                        : !moderationIdentity(p.fromId) || !moderationIdentity(p.toId) || p.fromId === p.toId || pairKey(p.fromId, p.toId) !== p.key))) return rejectAll('session-invalid');
        } catch { return rejectAll('session-invalid'); }
        const refs = [...saved.pm, ...(Array.isArray(saved.pendingPm) && saved.pendingPm.length <= SESSION_PM_PENDING ? saved.pendingPm : [])].filter(p => p && Object.hasOwn(p, 'ref')).map(p => p.ref);
        if (refs.some(ref => !validPmRef(ref)) || new Set(refs).size !== refs.length) return rejectAll('session-invalid');
        const legacyLobbyInstance = !Object.hasOwn(saved, 'lobbyInstance');
        if (!legacyLobbyInstance) ch(LOBBY).keepRef = saved.lobbyInstance;
        const records = new Map(saved.connections.map((s) => [s.id, s]));
        for (const identity of liveIdentities) {
            const s = records.get(identity.id);
            const deny = (reason) => rejected.push({ id: identity.id, reason });
            if (!s || s.dev !== identity.dev || s.iph !== identity.iph || s.account !== (identity.account || '')
                || s.role !== (identity.role || 'fan') || s.admin !== !!identity.admin) { deny('session-identity'); continue; }
            if (identity.expiresAt !== undefined && (!Number.isFinite(identity.expiresAt) || identity.expiresAt <= now())) { deny('session-expired'); continue; }
            if (identity.gameGuest && s.channels.some(name => name !== identity.gameGuest.room || ch(name)?.keepRef !== identity.gameGuest.ref)) { deny('session-room'); continue; }
            if (!s.safetyOnly && !checkNick(s.nick, net.lists, { band: isBand(identity) }).ok) { deny('session-nickname'); continue; }
            if (!isStaff(identity) && (net.lock === 'closed' || budgetLevel() === 'closed' || banned(net.bans, s) || (net.kicks[s.dev] || 0) > now())) { deny('session-admission'); continue; }
            if (s.channels.some((name) => {
                const room = ch(name);
                return !room || !isStaff(identity) && !owns(identity, room) && (banned(room.bans, s) || (room.kicks[s.dev] || 0) > now());
            })) { deny('session-room'); continue; }
            const active = new Set([...channels.values()].filter((room) => room.kind !== 'lobby' && room.members.size).map((room) => room.name));
            for (const name of s.channels) if (name !== LOBBY) active.add(name);
            if (active.size > L.roomsListed) { deny('session-capacity'); continue; }
            const c = { ...s, entrySource: normalizeEntrySource(s.entrySource, entrySites), email: identity.email || '', channels: new Set(s.channels), ignores: new Set(s.ignores), ignoredPeerIds: new Set(s.ignoredPeerIds || []), blocks: new Set(s.blocks),
                cams: new Set(s.cams.filter((name) => !net.shield && ch(name)?.modes.C)), lastSaid: { ...s.lastSaid } };
            for (const key of bindingFields) delete c[key];
            Object.assign(c, connectionBinding(identity));
            conns.set(c.id, c);
            for (const name of c.channels) { const room = ch(name); room.members.add(c.id); room.emptySince = null; }
            resumed.push(c.id);
        }
        for (const p of saved.pm) {
            const from = conns.get(p.fromId), to = conns.get(p.toId);
            if (from && to && !from.safetyOnly && !to.safetyOnly && from.dev === p.from && !from.blocks.has(to.dev) && !to.blocks.has(from.dev)) pm.set(p.key, { state: 'open', from: p.from, fromId: p.fromId, toId: p.toId, ...(p.ref ? { ref: p.ref } : {}) });
            else {
                if (from && p.toId) out(from, { t: 'pm-closed', with: records.get(p.toId)?.nick || 'the other visitor', ...pmMetadata(p, { id: p.toId }) });
                if (to && p.fromId) out(to, { t: 'pm-closed', with: records.get(p.fromId)?.nick || 'the other visitor', ...pmMetadata(p, { id: p.fromId }) });
            }
        }
        restorePendingPm(saved.pendingPm, records);
        restoreReceipts(saved.receipts);
        for (const c of conns.values()) {
            const hadPeers = c.ignoredPeerIds.size > 0;
            for (const id of c.ignoredPeerIds) if (!conns.has(id)) c.ignoredPeerIds.delete(id);
            if (hadPeers || c.ignores.size) personPreferences(c);
        }
        for (const id of resumed) {
            const c = conns.get(id), s = records.get(id);
            if (c.safetyOnly) { out(c, { t: 'sharing-stopped' }); continue; }
            // Older snapshots did not retain the permanent lobby's correlation
            // nonce. Ordinary mode may refresh metadata without replaying text.
            // C3 restore precedes fresh withdrawal checks: never disclose a
            // roster from saved participation state on this synchronous path.
            if (legacyLobbyInstance && !participationConfigured && c.channels.has(LOBBY)) out(c, { t: 'chan', ch: chanView(ch(LOBBY), c) });
            for (const name of s.cams) if (!c.cams.has(name)) out(c, { t: 'cam', ch: name, on: false, by: BOT });
            if (participationConfigured && [...c.channels].some(name => ch(name)?.act.video || membersOf(ch(name)).some(member => member.cams.has(name))))
                noteParticipationMedia(c, 'restored-media-rejoin-required');
        }
        return { resumed, rejected };
    }
    function roomCapacity(extraRoom) {
        const snapshot = roomSnapshot();
        if (extraRoom) snapshot.rooms.push(roomMetadata(extraRoom));
        return encoder.encode(JSON.stringify(snapshot)).byteLength <= roomStateLimit - ROOM_GROWTH_RESERVE;
    }
    function restoreRooms(saved) {
        if (saved === undefined) return;
        if (!saved || saved.version !== 1 || !Array.isArray(saved.rooms) || saved.rooms.length > 1030 || encoder.encode(JSON.stringify(saved)).byteLength > roomStateLimit || saved.rooms.some((r) => !validRoom(r, now()) || !validOpAccounts(r)) || new Set(saved.rooms.map((r) => r.name)).size !== saved.rooms.length) {
            roomsBroken = true; net.lock = 'readonly'; net.lockAuto = true; return;
        }
        for (const r of saved.rooms) {
            const room = mkChannel(r.name, r.kind, r.title, r.founder);
            Object.assign(room, r, { ops: new Set(r.ops), opAccounts: new Map(r.opAccounts || []), voice: new Set(r.voice), invites: new Set(r.invites), cohosts: new Set(r.cohosts), emptySince: r.emptySince ?? now(),
                transfer: r.transfer?.until > now() ? { ...r.transfer } : null });
            // Older records can keep their room names and access controls in chat.
            if (room.kind === 'art') {
                room.kind = 'chat';
                room.modes = { ...room.modes, C: false };
                room.act = { strokes: [], video: null };
                channels.set(room.name, room);
                continue;
            }
            // Game Night persists as a chat room, which older Workers can also read.
            // Calls and boards are live-only, and Game Night returns as invite-only.
            room.gameCall = null;
            room.gameOutside = null;
            room.jam = room.kind === 'jam' ? { desktop: '', web: '' } : null;
            room.nativeJamulus = null;
            room.nativeJamulusPauseBy = undefined;
            room.nativeJamulusResume = jamulusSocketsEnabled && room.kind === 'jam' && validPmRef(r.nativeJamulusResume)
                ? r.nativeJamulusResume : undefined;
            if (roomKind(room) === 'game') { room.modes.i = true; room.modes.C = false; }
            // Decode through the activity validators; malformed media state cannot become a frame.
            room.act = { strokes: [], video: null };
            for (const stroke of r.act.strokes) applyStroke(room, stroke);
            if (r.act.video) {
                const restoredAt = now();
                const savedAnchor = r.act.video.t;
                // The saved position belongs to its original relay time. Using
                // the restore time here rewinds a playing lesson for late guests.
                const anchor = Number.isFinite(savedAnchor) && savedAnchor >= 0 && savedAnchor <= restoredAt
                    ? savedAnchor : restoredAt;
                applyVideo(room, r.act.video, anchor);
            }
            channels.set(room.name, room);
        }
        // Record the first observed empty instant so repeated hibernation cannot reset cleanup.
        if (JSON.stringify(saved) !== JSON.stringify(roomSnapshot())) return persist('rooms', roomSnapshot());
    }
    // Keep the version 1 record readable by workers rolling back to the older schema.
    function abuseSnapshot() { return { version: 1, buckets: rates.snapshot(), devices: [...devStats], ips: [] }; }
    function restoreAbuse(saved) {
        if (saved === undefined) return;
        try {
            if (saved?.version !== 1 || !Array.isArray(saved.devices) || saved.devices.length > 5000 || !Array.isArray(saved.ips) || saved.ips.length > 5000) throw new Error('invalid abuse state');
            rates.restore(saved.buckets);
            for (const [k, v] of saved.devices) {
                if (!moderationIdentity(k) || !v || !Number.isFinite(v.msgs ?? 0) || !Number.isFinite(v.lastRoom ?? 0) || typeof (v.day ?? '') !== 'string') throw new Error('invalid device allowance');
                devStats.set(k, v);
            }
        } catch { net.lock = 'readonly'; net.lockAuto = true; roomsBroken = true; }
    }
    // Buffer success frames until durable writes finish. The DO serializes these operations.
    function durable(fn, args) {
        const before = JSON.stringify(roomSnapshot());
        const rateBefore = JSON.stringify(abuseSnapshot());
        const sessionsBefore = JSON.stringify(sessionMetadata());
        const receiptsBefore = receiptRevision;
        outputBatch = []; closeBatch = []; evidenceWrites = [];
        let result;
        try { result = fn(...args); } catch (error) {
            outputBatch = null; closeBatch = null; evidenceWrites = null; roomBanAlert = undefined;
            throw error;
        }
        const frames = outputBatch; const closing = closeBatch; const writes = evidenceWrites;
        outputBatch = null; closeBatch = null; evidenceWrites = null;
        const after = roomSnapshot();
        const alert = roomBanAlert;
        roomBanAlert = undefined;
        if (!roomsBroken && JSON.stringify(after) !== before) writes.push(persist('rooms', after, alert ? [alert] : undefined));
        const abuse = abuseSnapshot();
        if (JSON.stringify(abuse) !== rateBefore) writes.push(persist('abuse', abuse));
        const metadata = sessionMetadata();
        const metadataJson = JSON.stringify(metadata);
        if (receiptRevision !== receiptsBefore || metadataJson !== sessionsBefore) {
            // Receipt mutations are tracked separately. Serialize their full bounded
            // state only for the required commit, not for both change comparisons.
            // Replacing metadata's closing brace with ,"receipts":<array>} adds
            // exactly this ASCII property and the incrementally measured array.
            const bytes = encoder.encode(metadataJson).byteLength + ',"receipts":'.length + receiptBytes;
            if (bytes > SESSION_STATE_BYTES) writes.push(Promise.reject(new Error('session allowance exceeded')));
            // Stored receipt records are immutable; replacement/pruning creates
            // new records, so an outstanding storage write keeps its exact snapshot.
            else writes.push(persist('sessions', { ...metadata, receipts: [...receipts.values()] }));
        }
        const flush = () => {
            for (const [id, frame, marker] of frames) try {
                if (marker) deferPresence(marker); else send(id, frame);
            } catch { /* one gone socket must not stop delivery to everyone else */ }
            for (const args of closing) try { close(...args); } catch { /* already gone */ }
            return result;
        };
        if (writes.some((w) => w && typeof w.then === 'function')) {
            pendingCommits += 1;
            const finished = () => { pendingCommits -= 1; if (!pendingCommits && deferredAdmin) { deferredAdmin = false; pushAdmin(); } };
            return Promise.all(writes).then(() => { finished(); return flush(); }).catch(() => {
                finished();
                if (controlled) throw Object.assign(new Error('participation-capacity'), { participationDenied: true, reason: 'participation-capacity' });
                storageUnavailable();
                // A failed ban/kick commit may already have removed an endpoint
                // from engine memory. End its actual socket with a service error
                // rather than leaving an admitted connection that can never act.
                for (const [id] of closing) {
                    try { send(id, { t: 'notice', from: BOT, kind: 'error', text: 'Storage is unavailable. Changes are not confirmed; reconnect after administrator recovery.', ts: now() }); } catch { /* gone */ }
                    try { close(id, 1011, 'storage unavailable'); } catch { /* gone */ }
                }
            });
        }
        return flush();
    }

    function storageUnavailable() {
        net.lock = 'readonly'; net.lockAuto = true; roomsBroken = true;
        for (const c of conns.values()) {
            out(c, { t: 'net', lock: 'readonly', shield: net.shield });
            // A failed write discards buffered success frames, including camera
            // revocation frames. Stop captures explicitly even if state changed.
            for (const name of c.channels) {
                const room = ch(name);
                if (room && room.kind !== 'chat' && room.kind !== 'lobby') out(c, { t: 'cam', ch: name, on: false, by: BOT });
            }
            c.cams.clear();
            bot(c, 'Storage is unavailable. Changes are not confirmed; reconnect after administrator recovery.', 'error');
        }
        // The public failure notices above remain available. A configured
        // lifecycle fence has not authorized private evidence after this failure.
        if (!effectCommitConfigured) pushAdmin();
    }

    const handlers = {
        register(c, room, _args, roomInstance) {
            if (roomInstance !== undefined && (typeof roomInstance !== 'string' || !/^[a-f0-9]{32}$/.test(roomInstance) || room.keepRef !== roomInstance))
                return bot(c, 'That room changed or closed. Choose the current room before keeping it.', 'error');
            if (roomsBroken || net.lock !== 'off' || net.shield) return bot(c, 'Registration is paused while the community is restricted.', 'error');
            if (!c.account) return bot(c, 'Sign in with email to keep a room across visits.', 'error');
            if (room.kind === 'lobby' || room.owner || room.founder !== c.dev || !room.members.has(c.id)) return bot(c, 'Only this temporary room’s founder can register it.', 'error');
            if ([...channels.values()].filter((r) => r.owner === c.account).length >= 3 || [...channels.values()].filter((r) => r.owner).length >= 1000) return bot(c, 'Registered room allowance reached (3 per account; 1,000 sitewide).', 'error');
            requireParticipation(c, 'registerRoom');
            room.owner = c.account; removeDeviceOp(room, c.dev); room.renewed = now();
            log(c.nick, 'room-register', room.name); sendChan(room); pushList();
            bot(c, 'Room registered. Ownership expires after 90 days without an owner or verified co-host visit.');
        },
        cohost(c, room, [action, nick], _roomInstance, _messageResult, boundPeer, exactAccount) {
            if (!ownerOnly(c, room)) return;
            if (!['add', 'remove'].includes(action)) return bot(c, '/cohost add|remove nick', 'error');
            if (exactAccount && !room.cohosts.has(nick)) return bot(c, 'That exact co-host grant is no longer present. Nothing was removed.', 'error');
            if (!boundPeer && action === 'remove' && room.cohosts.has(nick)) {
                removeCohost(room, nick);
                log(c.nick, 'cohost-remove', 'verified co-host', '', room.name); sendChan(room); pushList(); return;
            }
            const t = boundPeer || target(c, nick); if (!t || !t.account || !room.members.has(t.id)) return bot(c, 'Choose an email-verified member of this room.', 'error');
            if (owns(t, room)) return bot(c, 'The owner already has host access.', 'error');
            if (action === 'add' && room.cohosts.size >= 20) return bot(c, 'This room already has 20 verified co-hosts.', 'error');
            if (action === 'add') { room.cohosts.add(t.account); room.cohostLabels[t.account] = t.nick; } else removeCohost(room, t.account);
            if (room.transfer?.to === t.account) room.transfer = null;
            log(c.nick, `cohost-${action}`, t.nick, '', room.name); sendChan(room); pushList();
        },
        transfer(c, room, [nick], _roomInstance, _messageResult, boundPeer) {
            if (!ownerOnly(c, room)) return;
            const t = boundPeer || target(c, nick); if (!t?.account || !room.cohosts.has(t.account) || !room.members.has(t.id)) return bot(c, 'Choose a verified co-host in this room.', 'error');
            room.transfer = { from: c.account, to: t.account, until: now() + OWNER_TRANSFER_TTL };
            out(t, { t: 'owner-offer', ch: room.name, by: c.nick });
            bot(c, 'Ownership offered for 10 minutes. The co-host must accept.');
        },
        acceptowner(c, room) {
            const offer = room.transfer;
            if (!c.account || !offer || offer.to !== c.account || offer.from !== room.owner || offer.until <= now() || !room.cohosts.has(c.account) || !room.members.has(c.id)) return bot(c, 'No valid ownership offer.', 'error');
            if ([...channels.values()].filter((r) => r.owner === c.account).length >= 3) return bot(c, 'You already own three rooms.', 'error');
            room.cohosts.add(room.owner); room.cohostLabels[room.owner] = membersOf(room).find((m) => owns(m, room))?.nick || 'Previous owner'; room.cohosts.delete(c.account); delete room.cohostLabels[c.account]; room.owner = c.account; room.renewed = now(); room.transfer = null;
            // The original guest identity must not retain ownership privileges after transfer.
            removeDeviceOp(room, room.founder); room.founder = c.dev;
            log(c.nick, 'room-transfer', room.name); sendChan(room); pushList();
        },
        unregister(c, room) {
            if (!ownerOnly(c, room)) return;
            return closeRoom(room, c.nick, 'registration removed by owner');
        },
        help(c) { HELP.forEach((h) => bot(c, h)); },
        join(c, _chan, [rawName, key = '', ...titleWords], roomInstance, roomLink) {
            let name = String(rawName || '');
            if (!name.startsWith('#')) name = `#${name}`;
            name = name.toLowerCase();
            if (name.startsWith('&')) return bot(c, 'Private rooms live outside the lobby and are end-to-end encrypted. Use “Start a private room”.', 'error');
            if (!/^#[a-z0-9-]{2,30}$/.test(name)) return bot(c, 'Room names look like #bobross-tuesday (letters, numbers, dashes).', 'error');
            const existing = commandRoom(name);
            if (roomInstance !== undefined && (typeof roomInstance !== 'string' || !/^[a-f0-9]{32}$/.test(roomInstance) || !existing || existing.keepRef !== roomInstance)) {
                if (openGuestDemo && roomLink?.roomInvite) {
                    // Older clients still read this notice. The current client has a persistent room-link status.
                    const context = roomLink.roomLinkRetry ? { roomLinkUnavailable: roomLink.roomLinkRetry } : undefined;
                    return bot(c, 'This room link is no longer available.', 'error', context);
                }
                return bot(c, 'That room changed or closed. Choose a room to continue.', 'error');
            }
            if (name === LOBBY_LABEL && existing?.kind === 'lobby' && c.channels.has(LOBBY)) {
                return bot(c, 'Select the shared lobby tab at the top of Chat to return.');
            }
            if (existing) return enter(c, existing, { key, ...roomLink });
            const reason = create(c, name, key, titleWords.join(' '));
            if (reason) return bot(c, reason, 'error');
        },
        gameopen(c, _chan, [request]) {
            if (!gameNight || !gameNightRoomName(request)) return bot(c, 'Open Game Night from the room picker.', 'error');
            let room = [...channels.values()].find(candidate => roomKind(candidate) === 'game'
                && candidate.modes.i && candidate.founder === c.dev && hosts(c, candidate));
            let reason;
            if (room) enter(c, room);
            else if (!ch(request)) {
                // Moderation can reject a generated name. Pick an approved candidate before creating the room once.
                for (let attempt = 0; attempt < 4; attempt++) {
                    const name = attempt === 0 ? request : newGameNightRoomName();
                    if (ch(name) || roomNameFilter(name).verdict !== 'ok') continue;
                    reason = create(c, name, '', '');
                    if (reason) bot(c, reason, 'error', { gameOpenRequest: request });
                    room = ch(name);
                    break;
                }
            }
            const opened = room?.members.has(c.id);
            return out(c, { t: 'game-room-open', request, ok: !!opened, ...(opened ? { room: room.name, ref: room.keepRef } : reason ? { reason } : {}) });
        },
        part(c, chan, [maybe]) {
            const target_ = commandRoom(maybe) || chan;
            if (target_.kind === 'lobby' && !isBand(c)) return bot(c, `You can’t leave ${LOBBY_LABEL} without quitting Hang Out. Use /quit to disconnect.`, 'error');
            return leave(c, target_);
        },
        quit(c, _chan, args) {
            const reason = commitConfigured ? 'Quit' : screenPublicNotice(c, args.join(' '), 'Quit', 'quit-note');
            kill(c, 1000, reason);
        },
        nick(c, _chan, [n]) {
            if (now() - c.lastNick < L.nickEvery && !isBand(c)) return bot(c, 'One nick change per minute.', 'error');
            const v = checkNick(n, net.lists, { band: isBand(c) });
            if (!v.ok) return bot(c, v.reason, 'error');
            const existing = byNick(v.nick, { includePanel: true });
            if (existing && existing !== c) return bot(c, 'That nick is taken right now.', 'error');
            if (!isBand(c) && banned(net.bans, { ...c, nick: v.nick })) return bot(c, 'That nick is banned.', 'error');
            requireParticipation(c, 'publicArtifact');
            const old = c.nick;
            c.nick = v.nick;
            c.lastNick = now();
            for (const p of pm.values()) if (p.state === 'pending' && p.fromId === c.id) {
                const recipient = conns.get(p.toId);
                if (recipient) {
                    out(recipient, { t: 'pm-request-ended', from: old, ...pmMetadata(p, c) });
                    out(recipient, { t: 'pm-request', from: c.nick, band: isBand(c), ...pmMetadata(p, c) });
                }
            }
            for (const p of pm.values()) if (p.state === 'open' && (p.fromId === c.id || p.toId === c.id)) {
                const other = conns.get(p.fromId === c.id ? p.toId : p.fromId);
                if (other && p.ref) out(other, { t: 'pm-peer', with: c.nick, ...pmMetadata(p, c) });
            }
            out(c, { t: 'welcome', id: c.id, nick: c.nick, role: c.role, band: isBand(c), moderator: c.role === 'moderator', verified: !!c.account, capabilities: capabilities(c) });
            for (const name of c.channels) { const chn = ch(name); event(chn, `${old} is now known as ${c.nick}`); sendChan(chn); }
            return pushAdmin();
        },
        me(c, chan, args) { return say(c, chan.name, args.join(' '), true); },
        slap(c, chan, [n], _roomInstance, _messageResult, boundPeer) {
            const t = boundPeer || byNick(n);
            if (!t) return bot(c, `No such nick: ${String(n || '').slice(0, 20)}`, 'error');
            return say(c, chan.name, `slaps ${t.nick} around a bit with a large trout`, true);
        },
        msg(c, chan, [to, ...words], _roomInstance, messageResult, boundPeer) {
            if (boundPeer) return privmsg(c, boundPeer.nick, words.join(' '), false, messageResult, boundPeer);
            if (/^#/.test(to || '')) { const room = ch(to); if (!room || !room.members.has(c.id)) return bot(c, `You're not in ${String(to).slice(0, 30)}.`, 'error'); return say(c, room.name, words.join(' '), false); }
            if (lc(to) === lc(BOT)) return handlers.help(c);
            return privmsg(c, to, words.join(' '), false, messageResult, boundPeer);
        },
        query(c, _chan, [to], _roomInstance, _messageResult, boundPeer) { return privmsg(c, to, '', false, undefined, boundPeer); },
        accept(c, _chan, [n], _roomInstance, _messageResult, boundPeer) {
            const t = boundPeer || target(c, n); if (!t) return undefined;
            const k = pairKey(c.id, t.id);
            const p = pm.get(k);
            if (!p || p.state !== 'pending' || p.from !== t.dev || p.fromId !== t.id || p.toId !== c.id) return bot(c, `No PM request from ${t.nick}.`, 'error');
            if (now() - p.at >= PM_PENDING_TTL || !pendingPmAllowed(t, c)) {
                endPendingPm(k, p, 'The PM request expired or is no longer allowed.');
                return bot(c, 'This PM request expired or is no longer allowed. Ask for a new request if you want to chat.', 'error');
            }
            if ([...pm.values()].filter((item) => item.state === 'open').length >= SESSION_PM_PAIRS) return bot(c, 'Private conversation allowance is full. Try again later.', 'error');
            requireParticipation(c, 'acceptDirectContact', t);
            p.state = 'open';
            out(c, { t: 'pm-open', with: t.nick, ...pmMetadata(p, t) });
            out(t, { t: 'pm-open', with: c.nick, ...pmMetadata(p, c) });
            if (p.first) deliverPm(t, c, p.first, p.firstMe === true);
            if (p.lostFirst) {
                bot(t, `Your PM with ${c.nick} is open. Your undelivered first message was not retained during a server restart. Please send it again.`);
                bot(c, `Your PM with ${t.nick} is open. Their undelivered first message was not retained during a server restart; ask them to resend it.`);
                p.lostFirst = false;
            }
            p.first = '';
            p.firstMe = false;
            return undefined;
        },
        decline(c, _chan, [n], _roomInstance, _messageResult, boundPeer) {
            const t = boundPeer || byNick(n); if (!t) return bot(c, 'Request cleared.');
            const p = pm.get(pairKey(c.id, t.id));
            if (p?.state === 'pending' && (p.toId !== c.id || p.fromId !== t.id)) return bot(c, 'That PM request belongs to a different connection.', 'error');
            if (p?.state === 'pending') endPendingPm(pairKey(c.id, t.id), p, 'The request was declined.');
            else if (p) {
                pm.delete(pairKey(c.id, t.id));
                out(t, { t: 'pm-closed', with: c.nick, ...pmMetadata(p, c) });
                out(c, { t: 'pm-closed', with: t.nick, ...pmMetadata(p, t) });
            }
            out(t, { t: 'notice', from: BOT, text: `${c.nick} said no thanks to a PM.`, kind: 'info', ts: now() });
            return bot(c, `Declined ${t.nick}.`);
        },
        block(c, _chan, [n], _roomInstance, _messageResult, boundPeer) {
            const t = boundPeer || target(c, n); if (!t) return undefined;
            if ((!c.blocks.has(t.dev) && c.blocks.size >= SESSION_PREFERENCES) || (!boundPeer && t.nick && !c.ignores.has(lc(t.nick)) && c.ignores.size + c.ignoredPeerIds.size >= SESSION_PREFERENCES)) return bot(c, 'Your block or ignore list is full (50 each). Remove an entry before adding another.', 'error');
            const mediaChanged = !c.blocks.has(t.dev);
            rememberSafetyCollection(c.blocks);
            rememberSafetyCollection(c.ignores);
            rememberSafetyCollection(pm);
            c.blocks.add(t.dev); if (!boundPeer && t.nick) c.ignores.add(lc(t.nick));
            const closing = pm.get(pairKey(c.id, t.id));
            for (const [key, pending] of pm) if ((pending.fromId === c.id && conns.get(pending.toId)?.dev === t.dev)
                || (pending.toId === c.id && conns.get(pending.fromId)?.dev === t.dev)) {
                if (pending.state === 'pending') endPendingPm(key, pending, 'The conversation was blocked.');
                else {
                    const from = conns.get(pending.fromId), to = conns.get(pending.toId);
                    if (from && to) { out(from, { t: 'pm-closed', with: to.nick, ...pmMetadata(pending, to) }); out(to, { t: 'pm-closed', with: from.nick, ...pmMetadata(pending, from) }); }
                    pm.delete(key);
                }
            }
            if (!closing) { out(t, { t: 'pm-closed', with: c.nick }); out(c, { t: 'pm-closed', with: t.nick }); }
            if (mediaChanged) refreshBlockedMedia(c, t.dev);
            bot(c, `Blocked ${t.nick || 'this visitor'}. They can't PM you and you won't see them.`);
            return personPreferences(c);
        },
        unblock(c, _chan, [n], _roomInstance, _messageResult, boundPeer) { const t = boundPeer || byNick(n); if (t) { const mediaChanged = c.blocks.delete(t.dev); if (!boundPeer) c.ignores.delete(lc(t.nick)); if (mediaChanged) refreshBlockedMedia(c, t.dev); } bot(c, `Unblocked ${String(t?.nick || n || 'this visitor').slice(0, 20)}.`); return personPreferences(c); },
        pm(c, _chan, [v]) { c.pmOff = lc(v) === 'off'; if (c.pmOff) for (const [k, p] of pm) if ((p.fromId === c.id || p.toId === c.id) && p.state === 'pending') endPendingPm(k, p, 'PM requests were turned off.'); return out(c, { t: 'pm-setting', off: c.pmOff, text: c.pmOff ? 'PMs are off. Nobody can send you requests.' : 'PMs are on (accept-first).' }); },
        whois(c, _chan, [n], _roomInstance, _messageResult, boundPeer) {
            const t = boundPeer || target(c, n); if (!t) return undefined;
            const mins = Math.round((now() - t.since) / MIN);
            const visible = [...t.channels].filter((name) => { const room = ch(name); return room && visibleRoom(c, room); });
            const away = t.away === 'away' || badLink(t.away, true) ? ' · away' : t.away ? ` · away: ${t.away}` : '';
            return bot(c, `${t.nick}${isBand(t) ? ' ⭐ BAND' : ''} · on ${visible.map(channelLabel).join(' ')} · here ${mins}m${away}`);
        },
        away(c, _chan, args) {
            const note = args.join(' ');
            if (note.trim()) requireParticipation(c, 'publicArtifact');
            c.away = note.trim() ? screenPublicNotice(c, note, 'away', 'away-note', LOBBY, '') : '';
            for (const name of c.channels) sendChan(ch(name));
            return bot(c, !c.away ? 'Welcome back.' : c.away === 'away' ? 'You’re marked away.' : `You're marked away: ${c.away}`);
        },
        ignore(c, _chan, [n], _roomInstance, _messageResult, boundPeer) {
            if (boundPeer) {
                if (!c.ignoredPeerIds.has(boundPeer.id) && c.ignores.size + c.ignoredPeerIds.size >= SESSION_PREFERENCES) return bot(c, 'Your ignore list is full (50). Remove an entry before adding another.', 'error');
                c.ignoredPeerIds.add(boundPeer.id); bot(c, `Ignoring ${boundPeer.nick}.`); return personPreferences(c);
            }
            if (!n) return bot(c, `Ignoring: ${[...c.ignores].join(', ') || 'nobody'}`);
            const value = lc(n);
            if (!/^[a-z][a-z0-9_\-[\]{}^`|]{2,19}$/.test(value)) return bot(c, 'Use a nickname to ignore someone.', 'error');
            if (!c.ignores.has(value) && c.ignores.size + c.ignoredPeerIds.size >= SESSION_PREFERENCES) return bot(c, 'Your ignore list is full (50). Remove an entry before adding another.', 'error');
            c.ignores.add(value); bot(c, `Ignoring ${String(n).slice(0, 20)}.`); return personPreferences(c);
        },
        unignore(c, _chan, [n], _roomInstance, _messageResult, boundPeer) { if (boundPeer) c.ignoredPeerIds.delete(boundPeer.id); else c.ignores.delete(lc(n)); bot(c, `Unignored ${String(boundPeer?.nick || n || '').slice(0, 20)}.`); return personPreferences(c); },
        list(c) { return out(c, { t: 'list', rooms: directory(c), show: true }); },
        names(c, chan, [maybe]) { const room = commandRoom(maybe) || chan; if (!visibleRoom(c, room)) return bot(c, 'That room is unavailable.', 'error'); return bot(c, `${channelLabel(room.name)}: ${names(room).map((n) => `${n.prefix}${n.nick}`).join(' ')}`); },
        topic(c, chan, args) {
            if (!visibleRoom(c, chan) || args.length && !chan.members.has(c.id) && !isOp(c, chan)) return bot(c, 'Join the room to view or change its topic.', 'error');
            if (!args.length) return bot(c, `${channelLabel(chan.name)} topic: ${roomTopic(chan) || '(none)'}`);
            if (chan.modes.t && !isOp(c, chan) || (chan.kind === 'lobby' && !isBand(c))) { log(nickOf(c), 'denied', '/topic', 'not op', chan.name); return out(c, { t: 'denied', cmd: 'topic', text: '* /topic: only @ can set the topic (+t).' }); }
            requireParticipation(c, 'publicArtifact');
            const listed = publiclyListed(chan);
            const v = checkText(args.join(' '), net.lists, { rejectForwarding: listed });
            if (v.verdict !== 'ok') {
                if (listed) logPublicFieldRejection(c, 'room-topic', v, chan.name);
                return bot(c, 'Not cool here. Topic not set.', 'error');
            }
            chan.topic = v.text.slice(0, 160);
            event(chan, `${c.nick} changes topic to '${chan.topic}'`);
            return sendChan(chan);
        },
        report(c, chan, [n]) {
            const t = target(c, n); if (!t) return undefined;
            const last = [...lines.values()].reverse().find((l) => l.from === t.nick && l.ch === chan.name);
            if (!last) return bot(c, `Nothing recent from ${t.nick} here to report. Use the 🚩 on a message.`, 'error');
            return report(c, last.id);
        },
        cam(c, chan, [v, adult]) { return cam(c, chan.name, lc(v) === 'on', adult === '18+'); },
        // ---- room @ ----
        kick(c, chan, [n, ...why], _roomInstance, _messageResult, boundPeer) {
            const t = boundPeer || target(c, n); if (!t) return undefined;
            if (isStaff(t) && !isBand(c)) return bot(c, 'Only band administrators can act on site staff.', 'error');
            if (owns(t, chan) && !isStaff(c)) return bot(c, 'Only site moderators can remove a registered room owner.', 'error');
            if (!chan.members.has(t.id)) return bot(c, `${t.nick} isn't in ${channelLabel(chan.name)}.`, 'error');
            const note = why.join(' ');
            const reason = publiclyListed(chan) && !isStaff(c)
                ? screenPublicNotice(c, note, 'kicked', 'room-kick-note', chan.name)
                : normalize(note, 80) || 'kicked';
            if (chan.kind === 'lobby') {
                event(chan, `${t.nick} was kicked by ${c.nick} (${reason})`);
                net.kicks[t.dev] = now() + L.kickCooldown;
                log(c.nick, 'kick', t.nick, reason, chan.name);
                if (isStaff(c)) resolveActionedReports(report => report.authorDev === t.dev);
                out(t, { t: 'kicked', ch: chan.name, by: c.nick, reason });
                return kill(t, 4001, 'kicked');
            }
            for (const [dev, until] of Object.entries(chan.kicks)) if (until <= now()) delete chan.kicks[dev];
            if (Object.keys(chan.kicks).length >= 150 && !chan.kicks[t.dev]) return bot(c, 'Room cooldown list is full; ask a site moderator for help.', 'error');
            chan.kicks[t.dev] = now() + L.kickCooldown;
            event(chan, `${t.nick} was kicked by ${c.nick} (${reason})`);
            out(t, { t: 'kicked', ch: chan.name, by: c.nick, reason });
            log(c.nick, 'kick', t.nick, reason, chan.name);
            return leave(t, chan, 'kicked');
        },
        ban(c, chan, [n, ...why], _roomInstance, _messageResult, boundPeer) {
            if (chan.kind === 'lobby') return handlers.gban(c, chan, [n, ...why], undefined, undefined, boundPeer);
            const t = boundPeer || target(c, n); if (!t) return undefined;
            if (isStaff(t)) return bot(c, 'Site staff access is managed by the owner.', 'error');
            if (owns(t, chan) && !isStaff(c)) return bot(c, 'Only site moderators can act on a registered room owner.', 'error');
            const note = why.join(' ');
            const reason = publiclyListed(chan) && !isStaff(c)
                ? screenPublicNotice(c, note, 'banned', 'room-ban-note', chan.name)
                : normalize(note, 80) || 'banned';
            chan.bans.push({ mask: `dev:${t.dev}`, ...(boundPeer ? { displayNick: t.nick } : {}), reason, by: c.nick, at: now() });
            if (!boundPeer) chan.bans.push({ mask: `nick:${lc(t.nick)}`, reason, by: c.nick, at: now() },
                { mask: `iph:${t.iph}`, nick: t.nick, reason, by: c.nick, at: now(), until: now() + L.ipBan });
            if (t.account) chan.bans.push({ mask: `account:${t.account}`, ...(boundPeer ? { displayNick: t.nick } : {}), reason, by: c.nick, at: now() });
            if (chan.bans.length > L.roomBanMax) chan.bans = chan.bans.slice(-L.roomBanMax); // keep the newest
            event(chan, `${c.nick} sets mode +b ${t.nick}`);
            log(c.nick, 'ban', t.nick, reason, chan.name);
            roomBanAlert = alertEvent('ban-issued', t.entrySource || c.entrySource);
            for (const person of membersOf(chan)) if (!isStaff(person) && !owns(person, chan) && banned(chan.bans, person)) {
                if (boundPeer) personDependency(person, chan);
                out(person, { t: 'kicked', ch: chan.name, by: c.nick, reason, banned: true });
                leave(person, chan, 'banned');
            }
            return undefined;
        },
        unban(c, chan, [mask], _roomInstance, _messageResult, _boundPeer, _account, reviewRef) {
            const exactRule = /^(dev|account|iph|nick):/i.test(String(mask || ''));
            const m = exactRule ? String(mask) : lc(mask);
            const list = chan.kind === 'lobby' ? net.bans : chan.bans;
            const before = list.length;
            let keep;
            if (reviewRef) {
                const selected = list.find(rule => activeBanRule(rule) && rule.mask === m && banReviewRefs.get(rule) === reviewRef);
                if (!selected) return bot(c, 'That stored rule has changed. Refresh bans and choose it again.', 'error');
                keep = list.filter(rule => rule !== selected);
            } else {
                keep = list.filter((b) => exactRule ? b.mask !== m : !(b.mask === m || b.mask === `nick:${m}` || b.nick && lc(b.nick) === m));
            }
            if (keep.length === before) return bot(c, `No ban matching ${String(mask || '').slice(0, 30)}.`, 'error');
            if (chan.kind === 'lobby') { net.bans = keep; saveNet(); } else { chan.bans = keep; }
            event(chan, exactRule ? `${c.nick} removes a ban rule` : `${c.nick} sets mode -b ${mask}`);
            log(c.nick, 'unban', mask, '', chan.name);
            return undefined;
        },
        invite(c, chan, [n, , game, match], roomInstance, _messageResult, boundPeer, _account, _review, directInvite) {
            const t = boundPeer || target(c, n); if (!t) return undefined;
            if (chan.kind === 'lobby') return bot(c, '/invite nick #room', 'error');
            if (!canReceiveRoomInvite(t)) return directInvite ? false : bot(c, 'That connection cannot receive room invitations.', 'error');
            const blocked = c.blocks.has(t.dev) || t.blocks.has(c.dev) || ignoredBy(t, c);
            if (directInvite && (!t.channels.has(LOBBY) || t.channels.has(chan.name) || blocked)) return false;
            const gameRoom = roomKind(chan) === 'game';
            const jamChess = webJamChess && privateWebJam(chan) && chan.modes.i && !!boundPeer && game === 'chess';
            const arcade = (gameRoom || jamChess) && roomInstance === chan.keepRef ? gameNightInvite(game, match) : null;
            if (sameOpenGameRoom(chan, t)) {
                if (!boundPeer || !arcade || !chan.members.has(c.id) || blocked || t.sameRoomGameOffers !== 1)
                    return bot(c, 'That person cannot receive this table invitation.', 'error');
            } else if (!directInvite || !openAdmission(chan)) {
                // The direct prompt in an open room needs no stored admission grant.
                if (chan.invites.size >= 150 && !chan.invites.has(t.dev)) return bot(c, 'Room invitation list is full.', 'error');
                chan.invites.add(t.dev);
            }
            out(t, { t: 'invite', ch: chan.name, by: c.nick, ...(directInvite || gameRoom || jamChess && arcade ? { roomInstance: chan.keepRef } : {}),
                ...(directInvite ? { roomKind: roomKind(chan), joinResult: true } : {}), ...(arcade ? { arcade } : {}) });
            if (directInvite) return true;
            return arcade ? bot(c, `Invitation sent to ${t.nick} for ${gameNightLabels[arcade.game]}.`, 'game-invite-sent')
                : bot(c, `Invited ${t.nick} to ${chan.name}.`);
        },
        op(c, chan, [n], _r, _m, peer) { return setRank(c, chan, n, 'ops', true, '+o', peer); },
        deop(c, chan, [n], _r, _m, peer) { return setRank(c, chan, n, 'ops', false, '-o', peer); },
        voice(c, chan, [n], _r, _m, peer) { return setRank(c, chan, n, 'voice', true, '+v', peer); },
        devoice(c, chan, [n], _r, _m, peer) { return setRank(c, chan, n, 'voice', false, '-v', peer); },
        mode(c, chan, [flag, arg]) {
            const m = /^([+-])([miklSCQ])$/.exec(String(flag || ''));
            if (!m) return bot(c, `${chan.name} modes: ${modeString(chan)}. Usage: /mode +m|+i|+k key|+l N|+S secs|+C|+Q`);
            const on = m[1] === '+';
            const k = m[2];
            if (openAdmission(chan) && (k === 'i' || k === 'k')) return bot(c, 'Demo rooms are open to guests.', 'error');
            if (chan.kind === 'lobby' && ['k', 'i'].includes(k)) return bot(c, `Use /lobby lock|readonly for ${LOBBY_LABEL}.`, 'error');
            if (roomKind(chan) === 'game' && k === 'i' && !on) return bot(c, 'Game Night stays invite-only. Use Invite players to bring someone in.', 'error');
            if (k === 'k') { if (on && !/^[A-Za-z0-9]{3,20}$/.test(arg || '')) return bot(c, '+k needs a 3-20 letter key.', 'error'); chan.modes.k = on ? arg : ''; }
            else if (k === 'l') { const n = Number(arg); const cap = chan.kind === 'lobby' ? L.lobbyMax : L.roomMax; chan.modes.l = on && Number.isInteger(n) && n > 0 ? Math.min(n, cap) : cap; }
            else if (k === 'S') { const n = Number(arg); chan.modes.S = on ? (Number.isInteger(n) && n >= 0 ? Math.min(n, 300) : 5) : 0; }
            else if (k === 'C') { if (on && (chan.kind === 'chat' || chan.kind === 'lobby')) return bot(c, 'Cameras belong in activity rooms.', 'error'); if (on && net.shield) return bot(c, 'Shield is on: cameras stay off.', 'error'); chan.modes.C = on; if (!on) camsOff(chan, c.nick); }
            else chan.modes[k] = on;
            if (on && (k === 'i' || k === 'k')) aiRoomEpoch.set(chan, {});
            event(chan, `${c.nick} sets mode ${flag}${k === 'k' && on ? ' ****' : arg && k !== 'k' ? ` ${arg}` : ''}`);
            log(c.nick, 'mode', `${chan.name} ${flag}${arg && k !== 'k' ? ` ${arg}` : ''}`, '', chan.name);
            sendChan(chan);
            return pushList();
        },
        // Hand-off to WebJam: the host pastes the invite WebJam's desktop app made. We store and relay it, nothing more;
        // WebJam owns signaling, the mailbox, TURN and Jamulus. `web` is the Web Join (#388) hook, off until an
        // allowed origin is configured.
        jamlink(c, chan, [which, link], instance, result) {
            if (!chan.jam) return bot(c, '/jamlink only works in a #jam room.', 'error');
            if (which === 'jamulus' || which === 'band') {
                if (instance !== chan.keepRef || !chan.members.has(c.id) || !isOp(c, chan))
                    return bot(c, 'Choose your current Jam room to share a server.', 'error');
                const reply = status => out(c, { t: 'jamulus-result', ch: chan.name, ref: chan.keepRef, status });
                const useBand = which === 'band';
                if (useBand && (link !== undefined || !bandServer)) return reply('unavailable');
                if (useBand || link !== '') {
                    if (net.shield || !participationAllows(c, 'publicArtifact')) return reply('unavailable');
                    const address = useBand ? bandServer : validJamulusAddress(link);
                    if (!address) return reply('invalid');
                    replaceJamulusHandoff(chan, c.id, address);
                    syncJamulusSocket(chan);
                } else if (chan.nativeJamulus) clearJamulusHandoff(chan);
                sendChan(chan);
                return reply(link === '' ? 'removed' : 'shared');
            }
            if (which === 'audio') {
                if (instance !== chan.keepRef || !chan.members.has(c.id) || !isOp(c, chan))
                    return bot(c, 'Choose your current Jam room to switch audio.', 'error');
                if (!['talk', 'music'].includes(link)) return bot(c, 'Choose room talk or music.', 'error');
                if (net.shield) return bot(c, 'Jam audio changes are paused while the shield is on.', 'error');
                if (link === 'music' && chan.jam.audioMode !== 'music' && !openGuestDemo && !hasJamMusicConnection(chan))
                    return bot(c, 'Share a music connection before switching to music.', 'error');
                if (link === 'talk' && chan.nativeJamulusPauseBy) clearJamulusHandoff(chan);
                else if (link === 'music' && openGuestDemo && jamulusSocketsEnabled && !hasJamMusicConnection(chan) &&
                    chan.nativeJamulusPauseBy !== c.id) replaceJamulusHandoff(chan, c.id);
                chan.jam.audioMode = link;
                syncJamulusSocket(chan);
                return sendChan(chan);
            }
            if (!chan.members.has(c.id) && !isStaff(c))
                return bot(c, 'Join this Jam room to share or clear WebJam links.', 'error');
            if (lc(which) === 'clear') {
                const hadWebJamConnection = hasWebJamConnection(chan.jam);
                const { audioMode } = chan.jam;
                chan.jam = { desktop: '', web: '', ...(audioMode === 'music' ? { audioMode } : {}) };
                if (hadWebJamConnection) restoreJamTalkAfterRemoval(chan);
                event(chan, `${c.nick} cleared the WebJam links`);
                return sendChan(chan);
            }
            if (net.shield) return bot(c, 'WebJam invitation sharing is paused while the shield is on.', 'error');
            requireParticipation(c, 'publicArtifact');
            const v = which === 'web' ? validWebJoin(link, L.webJoinOrigins) : which === 'invitation' ? validWebjamInvitation(link) : validWebjamInvite(which === 'desktop' ? link : which);
            if (!v) return bot(c, which === 'web' ? 'Browser joining is not configured for this beta.' : 'Paste the complete message from WebJam’s Copy Invite into the room’s invitation box (maximum 8 KB).', 'error');
            if (which === 'web') {
                const expiresAt = webJoinDeadline(v);
                const at = now();
                if (expiresAt !== null && (expiresAt <= at || expiresAt > at + WEB_JOIN_MAX_WINDOW_MS))
                    return bot(c, 'This Web Join invite is invalid or expired. Ask the host for a new link.', 'error');
                rememberSafetyFields(chan.jam, 'web', 'webExpiresAt');
                chan.jam.web = v;
                if (expiresAt !== null) chan.jam.webExpiresAt = expiresAt;
                else delete chan.jam.webExpiresAt;
            } else { chan.jam.invitation = v; chan.jam.desktop = validWebjamInvite(v); }
            event(chan, which === 'web'
                ? `${c.nick} shared a WebJam browser invitation. Use Join in browser; headphones required. Browser audio has higher delay.`
                : `${c.nick} shared a WebJam desktop invitation. Copy the full invitation into WebJam’s Join screen. Ethernet beats Wi-Fi.`);
            log(c.nick, 'jamlink', chan.name, which === 'web' ? 'web' : 'desktop', chan.name);
            sendChan(chan);
            result?.('published');
        },
        discord(c, chan, [value], instance) {
            if (roomKind(chan) !== 'game' || !chan.members.has(c.id) || instance !== chan.keepRef)
                return bot(c, 'Choose your current Game Night room to manage the call link.', 'error');
            if (value === 'clear') {
                chan.gameCall = null;
                return sendChan(chan);
            }
            // Outbound Discord links have their own preview scope. Leave the
            // participation authority's provider qualification closed.
            if (participationConfigured || net.shield)
                return bot(c, 'Discord sharing is unavailable in this session.', 'error');
            const url = discordCallLink(value);
            if (!url) return bot(c, 'Use a Discord server invite or a server channel link.', 'error');
            chan.gameCall = { url, by: c.id };
            return sendChan(chan);
        },
        gameoutside(c, chan, [value], instance) {
            if (roomKind(chan) !== 'game' || !chan.members.has(c.id) || instance !== chan.keepRef)
                return bot(c, 'Choose your current Game Night room to manage the game link.', 'error');
            if (value === 'clear') {
                chan.gameOutside = null;
                return sendChan(chan);
            }
            if (participationConfigured || net.shield)
                return bot(c, 'External game links are unavailable in this session.', 'error');
            const destination = externalGameLink(value);
            if (!destination) return bot(c, 'Use a Chess.com challenge or a Board Game Arena table link.', 'error');
            chan.gameOutside = { url: destination.url, by: c.id };
            return sendChan(chan);
        },
        lock(c, chan, [v]) {
            if (chan.kind === 'lobby') return handlers.lobby(c, chan, [v === 'off' ? 'unlock' : 'readonly']);
            if (openAdmission(chan)) return bot(c, 'Demo rooms are open to guests.', 'error');
            chan.modes.locked = lc(v) !== 'off';
            if (chan.modes.locked) aiRoomEpoch.set(chan, {});
            event(chan, `${c.nick} ${chan.modes.locked ? 'locked' : 'unlocked'} ${chan.name}`);
            log(c.nick, chan.modes.locked ? 'lock-room' : 'unlock-room', chan.name, '', chan.name);
            sendChan(chan);
            return pushList();
        },
        close(c, chan) {
            if (chan.kind === 'lobby') return bot(c, `${LOBBY_LABEL} can’t be closed. Use /lobby lock.`, 'error');
            if (chan.owner && !owns(c, chan) && !isStaff(c)) return bot(c, 'Only the owner or site moderators can close a registered room.', 'error');
            return closeRoom(chan, c.nick, isBand(c) ? 'closed by the band' : 'closed by the host');
        },
        // ---- band @ ----
        gban(c, chan, [n, ...why], _roomInstance, _messageResult, boundPeer) {
            const t = boundPeer || target(c, n); if (!t) return undefined;
            if (isStaff(t)) return bot(c, 'Site staff access must be removed through the staff allowlist and Cloudflare Access.', 'error');
            const reason = normalize(why.join(' '), 80);
            if (!reason) return bot(c, 'A ban needs a reason: /ban nick why', 'error');
            net.bans.push({ mask: `dev:${t.dev}`, ...(!boundPeer ? { nick: t.nick } : { displayNick: t.nick }), reason, by: c.nick, at: now() });
            if (!boundPeer) net.bans.push({ mask: `iph:${t.iph}`, nick: t.nick, reason, by: c.nick, at: now(), until: now() + L.ipBan },
                { mask: `nick:${lc(t.nick)}`, nick: t.nick, reason, by: c.nick, at: now() });
            if (t.account) net.bans.push({ mask: `account:${t.account}`, ...(boundPeer ? { displayNick: t.nick } : {}), reason, by: c.nick, at: now() });
            if (net.bans.length > L.banMax) net.bans = net.bans.slice(-L.banMax); // keep the newest
            for (const name of t.channels) event(ch(name), `${t.nick} was banned by ${c.nick} (${reason})`);
            log(c.nick, 'ban', t.nick, reason, 'network');
            resolveActionedReports(report => report.authorDev === t.dev);
            saveNet(alertEvent('ban-issued', t.entrySource || c.entrySource));
            for (const person of [...conns.values()]) if (!isStaff(person) && banned(net.bans, person)) {
                if (boundPeer) personDependency(person);
                out(person, { t: 'kicked', ch: LOBBY, by: c.nick, reason, banned: true });
                kill(person, 4003, 'banned');
            }
            return undefined;
        },
        mute(c, chan, [n, dur], _roomInstance, _messageResult, boundPeer) {
            const t = boundPeer || target(c, n); if (!t) return undefined;
            if (isStaff(t) && !isBand(c)) return bot(c, 'Staff privileges are managed by the owner.', 'error');
            const ms = Math.min(parseDuration(dur, 10 * MIN), DAY);
            net.mutes[t.dev] = now() + ms;
            if (t.account) net.mutes[t.account] = now() + ms;
            bot(t, `You're muted for ${Math.round(ms / MIN)} min. You can still read.`, 'error');
            log(c.nick, 'mute', t.nick, `${Math.round(ms / MIN)}m`, chan.name);
            resolveActionedReports(report => report.authorDev === t.dev);
            return saveNet();
        },
        purge(c, chan, [what], _roomInstance, _messageResult, boundPeer) {
            const t = boundPeer || byNick(what);
            if (t && isStaff(t) && !isBand(c)) return bot(c, 'Staff actions require a band administrator.', 'error');
            const window = /^\d+[smh]$/.test(what || '') ? parseDuration(what, 5 * MIN) : 0;
            const ids = [...new Set([...lines.keys(), ...receipts.keys()])].filter((id) => {
                const line = lines.get(id) || receipts.get(id);
                const author = lineMeta.get(id)?.authorDev || receipts.get(id)?.authorDev;
                return t ? author === t.dev : window ? line.ts >= now() - window : false;
            });
            if (!ids.length) return bot(c, 'Nothing to purge.', 'error');
            deleteIds(ids);
            if (t) resolveActionedReports(report => report.authorDev === t.dev);
            return log(c.nick, 'purge', t ? t.nick : what, `${ids.length} lines`, chan.name);
        },
        delete(c, chan, [id]) {
            if (personReportId(id) || roomReportId(id)) return bot(c, 'This report does not include a message to delete.', 'error');
            if (!lines.has(id) && !receipts.has(id) && !held.has(id) && !aiReviews.has(id) && !reports.has(id)) return bot(c, 'No such message.', 'error');
            if (held.delete(id)) { heldChannels.delete(id); saveModerationQueue(); }
            deleteIds([id]);
            resolveActionedReports((_report, reportId) => reportId === id);
            return log(c.nick, 'delete', id, '', chan.name);
        },
        reportdelete(c, chan, [id, ref]) {
            if (!c.admin) return bot(c, 'Report review requires a staff sign-in.', 'error');
            const r = reports.get(id);
            if (!reportIsOpen(r)) return reportAlreadyHandled(c);
            if (!ref || ref !== reportReviewRefs.get(r)) return reportReviewChanged(c);
            if (personReportId(id) || roomReportId(id)) return bot(c, 'This report does not include a message to delete.', 'error');
            handlers.delete(c, chan, [id]);
            return bot(c, 'Message deleted and report closed.', 'staff-action');
        },
        shield(c) { return shield(true, c.nick); },
        shieldoff(c) { return shield(false, c.nick); },
        lobby(c, chan, [v]) {
            const mode = { lock: 'closed', closed: 'closed', readonly: 'readonly', unlock: 'off', off: 'off' }[lc(v)];
            if (!mode) return bot(c, '/lobby lock|readonly|unlock', 'error');
            net.lock = mode;
            net.lockAuto = false;
            event(ch(LOBBY), `${c.nick} sets the lobby to ${mode === 'off' ? 'open' : mode === 'readonly' ? 'read-only for fans' : 'locked (back soon)'}`);
            for (const x of conns.values()) out(x, { t: 'net', lock: net.lock, shield: net.shield });
            log(c.nick, 'lobby', mode);
            saveNet();
            if (mode === 'closed') for (const x of [...conns.values()]) if (!isBand(x)) { out(x, { t: 'kicked', ch: LOBBY, by: BOT, reason: 'Back soon' }); kill(x, 4503, 'locked'); }
            return undefined;
        },
        slow(c, chan, [n]) { return handlers.mode(c, ch(LOBBY), [Number(n) > 0 ? '+S' : '-S', String(n || 0)]); },
        filter(c, _chan, [list, ...words]) {
            const word = lc(normalize(words.join(' '), 40));
            if (!['block', 'hold', 'allow', 'del'].includes(lc(list)) || !word) return bot(c, `Filter lists: block=${net.lists.block.length} hold=${net.lists.hold.length} allow=${net.lists.allow.length}. /filter block|hold|allow|del word`);
            for (const k of ['block', 'hold', 'allow']) net.lists[k] = net.lists[k].filter((w) => w !== word);
            if (lc(list) !== 'del') {
                if (net.lists[lc(list)].length >= L.listMax) return bot(c, `The ${lc(list)} list is full (${L.listMax}). /filter del a word first.`, 'error');
                net.lists[lc(list)].push(word);
            }
            log(c.nick, `filter-${lc(list)}`, word);
            return saveNet();
        },
        camoff(c, chan, [scope]) {
            const all = lc(scope) === 'all';
            for (const room of all ? channels.values() : [chan]) camsOff(room, c.nick);
            return log(c.nick, 'camoff', all ? 'all' : chan.name);
        },
        approve(c, _chan, [id]) {
            pruneModerationQueue();
            const h = held.get(id);
            if (!h) return bot(c, 'Nothing held with that id.', 'error');
            const room = ch(h.ch);
            const releaseBlock = heldReleaseBlock(h);
            if (releaseBlock === 'room-unavailable') return bot(c, 'The original room is no longer available. Dismiss or delete this held message.', 'error');
            if (releaseBlock === 'public-link-policy') return bot(c, 'This message contains a link that is blocked in public rooms. Dismiss or delete it.', 'error');
            held.delete(id); heldChannels.delete(id); saveModerationQueue();
            const { reason: _r, dev, ...clean } = h;
            publish(room, clean, dev);
            return log(c.nick, 'approve', h.from, h.reason, h.ch);
        },
        dismiss(c, _chan, [id, ref]) {
            if (held.delete(id)) { heldChannels.delete(id); if (!lines.has(id)) lineMeta.delete(id); saveModerationQueue(); return log(c.nick, 'reject-held', id); }
            const r = reports.get(id);
            if (!reportIsOpen(r)) return reportAlreadyHandled(c);
            if ((ref || r.requiresReviewRef) && (!ref || ref !== reportReviewRefs.get(r))) return reportReviewChanged(c);
            rememberSafetyFields(r, 'done', 'hidden');
            r.done = true;
            // Dismissing a report updates moderation state only. Rebroadcasting old text
            // would disclose pre-join messages to people who arrived afterward.
            r.hidden = false;
            saveModerationQueue();
            log(c.nick, 'dismiss-report', r.from, '', r.ch);
            return bot(c, 'Report dismissed.', 'staff-action');
        },
        aidismiss(c, _chan, [id]) {
            if (!aiReviews.delete(id)) return bot(c, 'No AI review with that message id.', 'error');
            saveAiReviews();
            return log(c.nick, 'ai-dismiss', id);
        },
        privatereport(c, _chan, [action, id, ...extra]) {
            if (!c.admin) return bot(c, 'Private report review requires a staff sign-in.', 'error');
            if (extra.length || !['resolve', 'dismiss'].includes(action) || !/^[A-Za-z0-9_-]{1,64}$/.test(id || '')) {
                return bot(c, 'Use /privatereport resolve|dismiss report-id.', 'error');
            }
            // Return an intent only. The DO executes it after this synchronous
            // command's required accounting writes have committed.
            return { privateReportAction: { connection: c.id, action, id } };
        },
        log(c) { return out(c, { t: 'modlog', entries: net.modlog.slice(-50) }); }
    };

    function completePrivateReportAction(connection, result) {
        const c = conns.get(connection);
        if (!c || !isStaff(c) || !c.admin) return;
        if (!result?.ok || !['resolved', 'dismissed'].includes(result.status)
            || !/^[A-Za-z0-9_-]{1,64}$/.test(result.id || '')) {
            return bot(c, 'Private report changes are not confirmed. Check staff sign-in and storage, then retry.', 'error');
        }
        if (result.duplicate) return bot(c, `Private report was already ${result.status}. No new action was taken.`, 'staff-action');
        log(c.nick, `private-report-${result.status === 'resolved' ? 'resolve' : 'dismiss'}`, result.id);
        return bot(c, `Private report ${result.status}. No chat was deleted or participant punished.`, 'staff-action');
    }

    function setRank(c, chan, n, set, on, flag, boundPeer) {
        if (chan.kind === 'lobby') return bot(c, `In ${LOBBY_LABEL}, site moderators manage the chat. Use this command in an activity room.`, 'error');
        const t = boundPeer || target(c, n); if (!t) return undefined;
        if (!chan.members.has(t.id)) return bot(c, `${t.nick} isn't in ${channelLabel(chan.name)}.`, 'error');
        if (chan.owner && set === 'ops' && !owns(c, chan) && !isBand(c)) return bot(c, 'Only the owner manages co-hosts.', 'error');
        if (!on && owns(t, chan)) return bot(c, 'The room owner keeps host access.', 'error');
        if (on && chan[set].size >= 150) return bot(c, 'Room grants are full; remove an existing grant first.', 'error');
        if (on) chan[set].add(t.dev); else chan[set].delete(t.dev);
        if (set === 'ops') {
            if (on && t.account) chan.opAccounts.set(t.dev, t.account);
            else chan.opAccounts.delete(t.dev);
        }
        event(chan, `${c.nick} sets mode ${flag} ${t.nick}`);
        log(c.nick, `mode ${flag}`, t.nick, '', chan.name);
        return sendChan(chan);
    }

    function modeString(chan) {
        const m = chan.modes;
        return `+t${m.m ? 'm' : ''}${m.i ? 'i' : ''}${m.k ? 'k' : ''}${m.C ? 'C' : ''}${m.Q ? 'Q' : ''} l=${m.l}${m.S ? ` S=${m.S}s` : ''}${m.locked ? ' (locked)' : ''}`;
    }

    function roomNameFilter(name) {
        return checkText(name.slice(1).replace(/-/g, ' '), net.lists, { handles: false });
    }

    function logPublicFieldRejection(person, field, check, channel = LOBBY) {
        if (check.reason === 'empty') return;
        // Staff get a reason code without retaining the rejected content.
        // A room that never opened has no channel reference.
        const category = check.reason.split(':', 1)[0];
        log(BOT, 'filter-block', person.nick, `${category}:${field}`, channel);
    }

    function screenPublicNotice(person, raw, fallback, field, channel = LOBBY, empty = fallback) {
        const note = normalize(raw, 80);
        if (!note) return empty;
        const checked = checkText(note, net.lists, { rejectForwarding: true });
        if (checked.verdict === 'ok') return checked.text;
        logPublicFieldRejection(person, field, checked, channel);
        return fallback;
    }

    function create(c, name, key, titleText) {
        const kind = gameNight && gameNightRoomName(name) ? 'game'
            : Object.keys(KINDS).find((k) => k !== 'game' && (name === `#${k}` || name.startsWith(`#${k}-`))) || 'chat';
        if (net.shield && !isBand(c)) return 'Shield is on, so new rooms are paused. Try again later.';
        if (roomsBroken) return 'Room storage needs administrator recovery.';
        const listed = [...channels.values()].filter((x) => x.kind !== 'lobby' && !x.owner).length;
        if (listed >= L.roomsListed) return 'All 30 room slots are busy. Join one from the list.';
        const keyed = !openRooms && /^[A-Za-z0-9]{3,20}$/.test(key);
        const inviteOnly = !openGuestDemo && (kind === 'jam' || kind === 'game');
        const listedToGuests = openRooms || !keyed && !inviteOnly;
        const title = titleText ? checkText(titleText, net.lists, { rejectForwarding: listedToGuests })
            : { verdict: 'ok', text: defaultRoomTitle(kind) };
        if (title.verdict !== 'ok') {
            if (listedToGuests) logPublicFieldRejection(c, 'room-title', title);
            return 'Not cool here. Pick another title.';
        }
        const nameCheck = roomNameFilter(name);
        if (nameCheck.verdict !== 'ok') {
            if (listedToGuests) logPublicFieldRejection(c, 'room-name', nameCheck);
            return 'Not cool here. Pick another room name.';
        }
        requireParticipation(c, 'createRoom');
        const room = mkChannel(name, kind === 'game' ? 'chat' : kind, title.text.slice(0, 40), c.dev);
        if (c.account) room.opAccounts.set(c.dev, c.account);
        if (keyed) room.modes.k = key;
        if (net.shield) room.modes.C = false;
        // Game Night uses internal invitations even when admission is open.
        if (kind === 'game' || inviteOnly) room.modes.i = true;
        if (!roomCapacity(room)) return 'Room storage is full. Join an existing room or try again after an idle activity is cleared.';
        bump(net.stats.kinds, kind);
        channels.set(name, room);
        log(c.nick, 'room-open', name, title.text.slice(0, 40), name);
        enter(c, room, { key, created: true });
        event(room, `${BOT} sets mode +o ${c.nick} (founder)`);
        sendChan(room);
        pushList();
    }

    function closeRoom(chan, by, why) {
        clearJamulusHandoff(chan);
        for (const m of membersOf(chan)) { out(m, { t: 'closed', ch: chan.name, by, reason: why }); m.channels.delete(chan.name); m.cams.delete(lc(chan.name)); }
        channels.delete(lc(chan.name));
        for (const [id, pending] of aiPending) if (pending.chan === chan) aiPending.delete(id);
        log(by, 'room-close', chan.name, why, chan.name);
        pushList();
    }

    function camsOff(chan, by) {
        if (roomKind(chan) === 'chat') chan.cameraRevision = (chan.cameraRevision || 0) + 1;
        let any = false;
        for (const m of membersOf(chan)) if (m.cams.delete(lc(chan.name))) { any = true; out(m, { t: 'cam', ch: chan.name, on: false, by }); }
        if (any || !chan.modes.C) sendChan(chan);
    }

    function cam(c, where, on, adult18, roomInstance) {
        const chan = ch(where);
        if (!chan || !chan.members.has(c.id)) return bot(c, 'Join the room first.', 'error');
        if (on && roomInstance !== undefined && chan.keepRef !== roomInstance) return bot(c, 'The camera room changed. Choose the current room again.', 'error');
        if (!on) { c.cams.delete(lc(chan.name)); out(c, { t: 'cam', ch: chan.name, on: false }); return sendChan(chan); }
        if (chan.kind === 'lobby') return bot(c, `No cameras in ${LOBBY_LABEL}. Start or join an activity room.`, 'error');
        if (chan.kind === 'chat') return bot(c, 'Cameras belong in activity rooms. Start or join one to turn yours on.', 'error');
        if (net.shield) return bot(c, 'Shield is on: cameras are off everywhere for now.', 'error');
        if (!chan.modes.C) return bot(c, `Cameras are off in ${chan.name} (-C).`, 'error');
        if (!adult18) return out(c, { t: 'cam-gate', ch: chan.name, roomInstance: chan.keepRef, text: 'Cameras in open rooms are 18+. Tick the box to turn yours on.' });
        if ((c.camReports || 0) >= L.reportsCamOff) return bot(c, 'Your camera is off pending moderator review.', 'error');
        requireParticipation(c, 'sendCamera');
        c.cams.add(lc(chan.name));
        noteParticipationMedia(c, 'sendCamera');
        out(c, { t: 'cam', ch: chan.name, on: true });
        return sendChan(chan);
    }

    function actAllowed(c) {
        if (isBand(c)) return true;
        if (net.lock === 'readonly' || budgetLevel() !== 'ok') return false;
        return true;
    }

    function takeActToken(c) {
        const t = now();
        c.actTokens = Math.min(L.actBurst, c.actTokens + ((t - c.actLast) / 1000) * L.actPerSecond);
        c.actLast = t;
        if (c.actTokens < 1) return false;
        c.actTokens -= 1;
        return true;
    }

    function castAct(chan, msg) {
        cast(chan, msg, member => {
            if (msg.kind !== 'video') return true;
            if (!participationAllows(member, 'receiveMedia') || !participationAllows(member, 'externalProvider')) return false;
            noteParticipationMedia(member, 'receiveMedia', 'externalProvider'); return true;
        });
    }

    function roomAct(c, raw) {
        const f = parseActFrame(raw);
        if (!f) return kill(c, 4400, 'bad frame');
        const chan = ch(f.ch);
        if (!chan || !chan.members.has(c.id)) return bot(c, 'Join the room first.', 'error');
        const jamCamera = chan.kind === 'jam';
        if (chan.kind === 'lobby' || chan.kind === 'chat' || jamCamera && f.kind !== 'rtc') return bot(c, 'Not in that kind of room.', 'error');
        if (!actAllowed(c)) return bot(c, 'The lobby is read-only right now.', 'error');
        if (!takeActToken(c)) return bot(c, 'Easy on the paint brush.', 'error');
        const relayT = now();
        if (f.kind === 'stroke') {
            if (!PAINT_KINDS.has(chan.kind)) return undefined;
            requireParticipation(c, 'publicArtifact');
            const previous = structuredClone(chan.act.strokes);
            const stroke = applyStroke(chan, f.stroke);
            if (!stroke) return undefined;
            while (JSON.stringify(chan.act.strokes).length > 250000) chan.act.strokes.shift();
            if (!roomCapacity()) { chan.act.strokes = previous; return bot(c, 'Room storage is full. Clear a canvas before adding more paint.', 'error'); }
            return castAct(chan, { t: 'act', ch: chan.name, kind: 'stroke', stroke, from: c.id, ts: relayT });
        }
        if (f.kind === 'clear') {
            if (!isOp(c, chan)) return bot(c, 'Only @ can clear the canvas.', 'error');
            requireParticipation(c, 'publicArtifact');
            if (!applyClear(chan)) return undefined;
            return castAct(chan, { t: 'act', ch: chan.name, kind: 'clear', by: c.nick, ts: relayT });
        }
        if (f.kind === 'video') {
            if (!VIDEO_KINDS.has(chan.kind)) return undefined;
            if (!isOp(c, chan)) return bot(c, 'Only @ drives the video in open rooms.', 'error');
            requireParticipation(c, 'publicArtifact');
            requireParticipation(c, 'externalProvider');
            const previous = chan.act.video;
            const video = applyVideo(chan, f, relayT);
            if (!video) return undefined;
            if (!roomCapacity()) { chan.act.video = previous; return bot(c, 'Room storage is full. Clear an idle canvas before adding more activity.', 'error'); }
            return castAct(chan, { t: 'act', ch: chan.name, kind: 'video', video, by: c.nick, ts: relayT });
        }
        if (f.kind === 'rtc') {
            if (net.shield || !chan.modes.C) return undefined;
            const rtc = cleanRtc(f);
            if (!rtc) return undefined;
            const target = conns.get(rtc.to);
            if (!target || !chan.members.has(target.id)) return undefined;
            if (c.blocks.has(target.dev) || target.blocks.has(c.dev)) return undefined;
            const sending = c.cams.has(lc(chan.name)), receiving = target.cams.has(lc(chan.name));
            if (!sending && !receiving) return undefined;
            // Jam cameras have their own connection. The room call owns speech,
            // including when the host pauses it to move everyone to WebJam.
            if (jamCamera && rtc.sdp && !allowedMediaDescription(rtc.sdp.sdp, { video: sending }, ['video'])) return undefined;
            if (!jamCamera) for (const person of [c, target]) if (participationMedia.get(person.id)?.has('sendAudio')) requireParticipation(person, 'sendAudio');
            if (sending) { requireParticipation(c, 'sendCamera'); requireParticipation(target, 'receiveMedia'); noteParticipationMedia(c, 'sendCamera'); noteParticipationMedia(target, 'receiveMedia'); }
            if (receiving) { requireParticipation(target, 'sendCamera'); requireParticipation(c, 'receiveMedia'); noteParticipationMedia(target, 'sendCamera'); noteParticipationMedia(c, 'receiveMedia'); }
            if (rtc.sdp && /^m=audio\s/m.test(rtc.sdp.sdp)) { requireParticipation(c, 'sendAudio'); requireParticipation(target, 'sendAudio'); noteParticipationMedia(c, 'sendAudio'); noteParticipationMedia(target, 'sendAudio'); }
            return out(target, { t: 'act', ch: chan.name, kind: 'rtc', from: c.id, sdp: rtc.sdp, ice: rtc.ice });
        }
        return undefined;
    }

    function say(c, where, rawText, action, messageResult) {
        if (!limited(c, 'chat', L.burst, L.perSecond)) return;
        const chan = ch(where);
        if (!chan || !chan.members.has(c.id)) return bot(c, 'You are not in that room.', 'error');
        if (!isBand(c)) {
            if (Math.max(net.mutes[c.dev] || 0, net.mutes[c.account] || 0) > now()) return bot(c, 'You’re muted for now. You can still read.', 'error');
            if (net.lock === 'readonly' || budgetLevel() !== 'ok') return bot(c, 'The lobby is read-only right now.', 'error');
            if (chan.modes.m && !chan.voice.has(c.dev) && !hosts(c, chan)) return bot(c, `${chan.name} is +m: only @ and + can talk.`, 'error');
            if (chan.modes.Q) return bot(c, 'Quick lines only right now (+Q). Tap a quick line.', 'error');
            const t = now();
            c.tokens = Math.min(L.burst, c.tokens + ((t - c.last) / 1000) * L.perSecond);
            c.last = t;
            if (c.tokens < 1) return bot(c, 'Easy, speed racer.', 'error');
            const slow = net.shield && chan.kind === 'lobby' ? Math.max(30, chan.modes.S) : chan.modes.S;
            if (slow && c.lastSaid[chan.name] && t - c.lastSaid[chan.name] < slow * 1000) return bot(c, `Slow mode: one line every ${slow}s.`, 'error');
            if (!consumeDaily(c)) return;
            c.tokens -= 1;
            c.lastSaid[chan.name] = t;
        }
        if (String(rawText || '').length > L.maxChars * 2) return bot(c, `Keep it under ${L.maxChars} characters.`, 'error');
        const norm = lc(normalize(rawText));
        if (!isBand(c) && c.lastText === norm && now() - (c.lastTextAt || 0) < 30000) { log(BOT, 'filter-block', c.nick, 'spam:repeat', chan.name); return bot(c, 'Heard you the first time. 🦜', 'error'); }
        c.lastText = norm; c.lastTextAt = now();
        const publicRoom = publiclyListed(chan);
        const v = checkText(rawText, net.lists, { rejectForwarding: publicRoom });
        const line = { t: 'line', id: `m${now().toString(36)}${(seq += 1).toString(36)}`, ch: chan.name, from: c.nick, entrySource: c.entrySource, prefix: prefix(c, chan), band: isBand(c), moderator: c.role === 'moderator', me: !!action, text: v.text, ts: now() };
        if (v.verdict === 'block' && !(isBand(c) && v.reason.startsWith('link'))) {
            if (v.reason !== 'empty') { bot(c, v.reason.startsWith('personal-info') ? 'Not cool here: no phone numbers, emails, addresses or socials in public chat.' : v.reason === 'link' ? (publicRoom ? 'Only direct YouTube links are allowed.' : 'Only YouTube links are allowed.') : v.reason === 'threat' ? 'Nope. No threats. Don’t be a dick.' : v.reason === 'spam' ? 'Easy on the keyboard mash.' : 'Don’t be a dick. Message not sent.', 'error'); log(BOT, 'filter-block', c.nick, v.reason, chan.name); }
            return undefined;
        }
        requireParticipation(c, 'publicText');
        // Kept only alongside the already-bounded live/held line metadata.
        // Restored moderation rows deliberately have no reconstructed author.
        lineMeta.set(line.id, { authorDev: c.dev, authorPeer: c.id, roomInstance: chan.keepRef, recipients: new Set() });
        if (v.verdict === 'hold' && !isBand(c)) {
            held.set(line.id, { ...line, reason: v.reason, dev: c.dev });
            heldChannels.set(line.id, chan);
            while (held.size > MODERATION_QUEUE_MAX) { const oldest = held.keys().next().value; held.delete(oldest); heldChannels.delete(oldest); if (!lines.has(oldest)) lineMeta.delete(oldest); }
            saveModerationQueue();
            bot(c, 'Your message is waiting for a moderator to OK it.');
            log(BOT, 'filter-hold', c.nick, v.reason, chan.name);
            messageResult?.('held');
            return undefined;
        }
        const published = publish(chan, line, c.dev, true);
        messageResult?.('published');
        return published;
    }

    function publish(chan, line, dev, reviewNewPublicLine = false) {
        const original = lineMeta.get(line.id), originalId = original?.authorPeer;
        const currentAuthor = conns.get(originalId);
        const author = currentAuthor?.dev === dev && original.roomInstance === chan.keepRef ? currentAuthor : null;
        if (participationConfigured) {
            if (!author) throw Object.assign(new Error('participation-denied'), { participationDenied: true });
            requireParticipation(author, 'publicText');
        }
        statHour().lines += 1;
        if (!author) for (const member of membersOf(chan)) if (member.ignoredPeerIds.size && !member.unprovenHeldNotified) {
            member.unprovenHeldNotified = true;
            bot(member, 'A queued message could not be shown under your identity-ignore settings.');
        }
        const recipients = membersOf(chan).filter((m) => !m.ignores.has(lc(line.from)) && !(dev && m.blocks.has(dev))
            && (author ? !m.ignoredPeerIds.has(author.id) : m.ignoredPeerIds.size === 0));
        rememberLine(line, { authorDev: dev, ...(author ? { authorPeer: author.id, roomInstance: original.roomInstance } : {}), recipients: new Set(recipients.map((m) => m.id)),
            ...(incidentSources && publicChannel(chan) ? { publicOrigin: { v: 1, at: now() } } : {}) });
        chan.moderationContext.push(line);
        if (chan.moderationContext.length > L.moderationContext) chan.moderationContext.shift();
        // Correlation is wire-only, after the unchanged receipt/digest is made.
        for (const member of recipients) out(member, { ...line,
            ...(author ? { personPeer: author.id, personSelf: member.id === author.id, roomInstance: original.roomInstance } : {}) });
        if (reviewNewPublicLine) requestAiReview(chan, line);
    }

    function rememberLine(line, meta) {
        lines.set(line.id, line); lineMeta.set(line.id, meta);
        while (lines.size > 1000) { const oldest = lines.keys().next().value; lines.delete(oldest); lineMeta.delete(oldest); aiPending.delete(oldest); }
        rememberDelivery(line, meta);
    }

    function rememberDelivery(line, meta) {
        setReceipt(line.id, messageReceipt(line, meta));
        pruneReceipts(false);
    }

    function setReceipt(id, value) {
        const size = encoder.encode(JSON.stringify(value)).byteLength;
        rememberSafetyCollection(receipts);
        rememberSafetyCollection(receiptSizes);
        if (receipts.has(id)) receiptBytes += size - receiptSizes.get(id);
        else receiptBytes += size + (receipts.size ? 1 : 0);
        receipts.set(id, value); receiptSizes.set(id, size); receiptRevision += 1;
    }
    function deleteReceipt(id) {
        if (!receipts.has(id)) return;
        rememberSafetyCollection(receipts);
        rememberSafetyCollection(receiptSizes);
        receiptBytes -= receiptSizes.get(id) + (receipts.size > 1 ? 1 : 0);
        receipts.delete(id); receiptSizes.delete(id); receiptRevision += 1;
    }
    function pruneReceipts(pruneWitnesses = true) {
        const time = now();
        for (const [id, r] of receipts) {
            if (!r.recipients.length || time - r.ts >= DAY) { deleteReceipt(id); continue; }
            if (pruneWitnesses) {
                const recipients = r.recipients.filter((recipient) => { const current = conns.get(recipient); return current && (current.nick || current.safetyOnly); });
                if (!recipients.length) deleteReceipt(id);
                else if (recipients.length !== r.recipients.length) setReceipt(id, { ...r, recipients });
            }
        }
        // A popular lobby can have many delivery witnesses per line. Cap serialized
        // metadata as well as record count so it cannot exhaust the session record.
        while (receipts.size > RECEIPT_MAX || receiptBytes > RECEIPT_STATE_BYTES) deleteReceipt(receipts.keys().next().value);
    }

    function restoreReceipts(stored) {
        receipts.clear(); receiptSizes.clear(); receiptBytes = 2; receiptRevision += 1;
        // Old session records have no receipts. Invalid evidence never grants a
        // report, and need not destroy otherwise valid live chat sessions.
        if (!Array.isArray(stored) || stored.length > RECEIPT_MAX
            || encoder.encode(JSON.stringify(stored)).byteLength > RECEIPT_STATE_BYTES) return;
        for (const r of stored) {
            if (!r || typeof r !== 'object' || Array.isArray(r) || !moderationId(r.id)
                || !['line', 'pm'].includes(r.t) || !moderationChannel(r.ch) || !moderationNick(r.from)
                || !moderationIdentity(r.authorDev) || !/^[a-f0-9]{64}$/.test(r.digest)
                || Object.hasOwn(r, 'publicOrigin') && (r.t !== 'line' || !r.id.startsWith('m') || !r.ch.startsWith('#') || !validPublicReportOrigin(r.publicOrigin, now()) || r.publicOrigin.at < r.ts)
                || !moderationTime(r.ts) || typeof r.prefix !== 'string' || !['', '@', '+'].includes(r.prefix)
                || ['band', 'moderator', 'me'].some((key) => typeof r[key] !== 'boolean')
                || typeof r.to !== 'string' || (r.t === 'pm' ? !moderationNick(r.to) || r.ch !== `pm:${r.from}>${r.to}` || !r.id.startsWith('p') : !!r.to || !r.ch.startsWith('#') || !r.id.startsWith('m'))
                || !Array.isArray(r.recipients) || !r.recipients.length || r.recipients.length > SESSION_CONNECTIONS
                || r.recipients.some((id) => !moderationIdentity(id)) || new Set(r.recipients).size !== r.recipients.length) continue;
            const eligible = r.recipients.filter((id) => conns.has(id));
            if (eligible.length) setReceipt(r.id, { t: r.t, id: r.id, ch: r.ch, from: r.from, to: r.to,
                prefix: r.prefix, band: r.band, moderator: r.moderator, me: r.me, ts: r.ts,
                authorDev: r.authorDev, digest: r.digest, recipients: eligible,
                ...(r.publicOrigin ? { publicOrigin: { ...r.publicOrigin } } : {}) });
        }
    }

    function deleteIds(ids) {
        const set = new Set(ids);
        for (const chan of channels.values()) {
            rememberSafetyFields(chan, 'moderationContext');
            chan.moderationContext = chan.moderationContext.filter((h) => !set.has(h.id));
        }
        rememberSafetyCollection(lines);
        rememberSafetyCollection(lineMeta);
        rememberSafetyCollection(aiPending);
        rememberSafetyCollection(aiReviews);
        let aiChanged = false;
        for (const id of ids) { lines.delete(id); lineMeta.delete(id); deleteReceipt(id); aiPending.delete(id); if (aiReviews.delete(id)) aiChanged = true; }
        if (aiChanged) saveAiReviews();
        for (const x of conns.values()) if (x.nick) out(x, { t: 'delete', ids });
        pushAdmin();
    }

    function pendingPmAllowed(from, to) {
        return !!from && !!to && !!from.nick && !!to.nick && !to.pmOff
            && !from.blocks.has(to.dev) && !to.blocks.has(from.dev)
            && !ignoredBy(from, to) && !ignoredBy(to, from);
    }
    function endPendingPm(key, pending, reason) {
        pm.delete(key);
        const from = conns.get(pending.fromId), to = conns.get(pending.toId);
        if (to && from) out(to, { t: 'pm-request-ended', from: from.nick, reason, ...pmMetadata(pending, from) });
        if (from) bot(from, `PM request${to ? ` to ${to.nick}` : ''} cleared. ${reason}`);
    }
    function prunePendingPm() {
        for (const [key, p] of pm) if (p.state === 'pending' && (now() - p.at >= PM_PENDING_TTL
            || !pendingPmAllowed(conns.get(p.fromId), conns.get(p.toId)))) endPendingPm(key, p, 'The request expired or is no longer allowed.');
    }
    function restorePendingPm(stored, records) {
        if (!Array.isArray(stored) || stored.length > SESSION_PM_PENDING) return;
        const perSender = new Map();
        for (const p of stored) {
            if (!p || typeof p !== 'object' || Array.isArray(p) || !moderationIdentity(p.from)
                || !moderationIdentity(p.fromId) || !moderationIdentity(p.toId) || p.fromId === p.toId
                || typeof p.key !== 'string' || !Number.isFinite(p.at) || p.at < 0 || p.at > now() || typeof p.hadFirst !== 'boolean') continue;
            const from = conns.get(p.fromId), to = conns.get(p.toId);
            if (!from || !to) {
                const original = records.get(p.fromId);
                if (to && original?.dev === p.from && pairKey(p.fromId, p.toId) === p.key) out(to, { t: 'pm-request-ended', from: original.nick, reason: 'The other visitor disconnected.', ...pmMetadata(p, original) });
                continue;
            }
            if (from.dev !== p.from || pairKey(from.id, to.id) !== p.key || pm.has(p.key)) continue;
            const entry = { state: 'pending', from: p.from, fromId: p.fromId, toId: p.toId, at: p.at, first: '', lostFirst: p.hadFirst, ...(p.ref ? { ref: p.ref } : {}) };
            if (now() - p.at >= PM_PENDING_TTL || !pendingPmAllowed(from, to) || (perSender.get(p.from) || 0) >= L.pmPendingMax) {
                endPendingPm(p.key, entry, 'The request expired or is no longer allowed.'); continue;
            }
            pm.set(p.key, entry); perSender.set(p.from, (perSender.get(p.from) || 0) + 1);
        }
    }

    function privmsg(c, to, rawText, action = false, messageResult, boundPeer) {
        prunePendingPm();
        const t = boundPeer || byNick(to);
        if (!t || t === c) return bot(c, `No such nick: ${String(to || '').slice(0, 20)}`, 'error');
        if (lc(to) === lc(BOT)) return handlers.help(c);
        const k = pairKey(c.id, t.id);
        let p = pm.get(k);
        if (!isBand(c) && (net.lock === 'readonly' || budgetLevel() !== 'ok')) return bot(c, 'The lobby is read-only right now, PMs too.', 'error');
        requireParticipation(c, 'requestDirectContact', t);
        // An old record cannot acquire a usable binding by reinterpretation.
        // A deliberate named request starts a fresh consent incarnation.
        if (p && !p.ref) {
            if (p.state === 'pending') endPendingPm(k, p, 'Request a new private conversation to confirm the current peer.');
            else pm.delete(k);
            p = null;
        }
        if (p && p.state === 'open') {
            if (!rawText) return out(c, { t: 'pm-open', with: t.nick, ...pmMetadata(p, t) });
            return deliverPm(c, t, rawText, action, messageResult);
        }
        if (!pendingPmAllowed(c, t)) return bot(c, `${t.nick} isn't taking PMs.`, 'error');
        if ([...pm.values()].filter((x) => x.state === 'pending').length >= SESSION_PM_PENDING) return bot(c, 'Private request allowance is full. Try again later.', 'error');
        const pending = [...pm.values()].filter((x) => x.from === c.dev && x.state === 'pending').length;
        if (pending >= L.pmPendingMax) return bot(c, 'Too many PM requests waiting. Give people a minute.', 'error');
        if (!isBand(c)) {
            if (net.shield) return bot(c, 'Shield is on: new PM requests are paused.', 'error');
            if (Math.max(net.mutes[c.dev] || 0, net.mutes[c.account] || 0) > now()) return bot(c, 'You’re muted for now.', 'error');
            if (now() - c.since < L.pmMinLobbyMs) return bot(c, `Hang in the lobby for ${Math.ceil(L.pmMinLobbyMs / MIN)} minutes before sending PM requests.`, 'error');
        }
        if (!limited(c, 'pm-request', 3, 3 / 60)) return;
        // Normalize/bound protocol text, without public-content classification.
        // The first body stays volatile only until acceptance/expiry/disconnect.
        const first = rawText ? normalize(rawText, L.maxChars) : '';
        if (p && p.state === 'pending') return bot(c, `Still waiting for ${t.nick} to accept.`);
        const ref = crypto.randomUUID().replace(/-/g, '');
        if (ref && [...pm.values()].some(pair => pair.ref === ref)) throw Error('private-conversation-reference-collision');
        p = { state: 'pending', from: c.dev, fromId: c.id, toId: t.id, first, firstMe: !!action, at: now(), ...(ref ? { ref } : {}) };
        pm.set(k, p);
        out(t, { t: 'pm-request', from: c.nick, band: isBand(c), ...pmMetadata(p, c) });
        bot(c, `PM request sent to ${t.nick}. It opens if they accept.`);
        messageResult?.('pending');
        return undefined;
    }

    function deliverPm(from, to, rawText, action = false, messageResult) {
        if (!limited(from, 'chat', L.burst, L.perSecond)) return;
        if (!isBand(from) && !consumeDaily(from)) return;
        if (!isBand(from) && (net.lock === 'readonly' || budgetLevel() !== 'ok')) return bot(from, 'The lobby is read-only right now, PMs too.', 'error');
        if (!isBand(from) && Math.max(net.mutes[from.dev] || 0, net.mutes[from.account] || 0) > now()) return bot(from, 'You’re muted for now.', 'error');
        if (to.blocks.has(from.dev)) return bot(from, `${to.nick} isn't taking PMs.`, 'error');
        const text = normalize(rawText, L.maxChars);
        if (!text) return undefined;
        requireParticipation(from, 'requestDirectContact', to);
        const msg = { t: 'pm', id: `p${now().toString(36)}${(seq += 1).toString(36)}`, from: from.nick, entrySource: from.entrySource, to: to.nick, text, me: !!action, band: isBand(from), ts: now() };
        const recipients = new Set([from.id]);
        if (!ignoredBy(to, from)) recipients.add(to.id);
        // Keep bounded delivery metadata/digest, not a recent private-body log.
        // Staff receive the exact selected text only when a participant reports it.
        rememberDelivery({ ...msg, ch: `pm:${from.nick}>${to.nick}` }, { authorDev: from.dev, recipients });
        const pair = pm.get(pairKey(from.id, to.id));
        out(from, { ...msg, ...pmMetadata(pair, to), ...(pair?.ref ? { with: to.nick, self: true } : {}) });
        if (!ignoredBy(to, from)) out(to, { ...msg, ...pmMetadata(pair, from), ...(pair?.ref ? { with: from.nick, self: false } : {}) });
        messageResult?.('published');
        return undefined;
    }

    function reportSpace() {
        rememberSafetyCollection(reports);
        pruneModerationQueue();
        // Completed entries need no active-queue capacity. Keep pending evidence.
        for (const [id, row] of reports) {
            if (reports.size < MODERATION_QUEUE_MAX) break;
            if (row.done) reports.delete(id);
        }
        if (reports.size < MODERATION_QUEUE_MAX) return true;
        // Record a staff-only clock value, with no report content or identity.
        // Coalesce repeated refusals to bound writes and staff updates.
        const at = now();
        if (net.lastReportCapacityRefusalAt === undefined || at - net.lastReportCapacityRefusalAt >= MIN) {
            rememberSafetyFields(net, 'lastReportCapacityRefusalAt');
            net.lastReportCapacityRefusalAt = at;
            log(BOT, REPORT_CAPACITY_REFUSAL_LOG);
        }
        return false;
    }

    function addSafetyFollowUp(row, reporter, reason, details) {
        if (reason !== 'threat' || row.safetyConcern || !row.devs.has(reporter.dev)) return false;
        rememberSafetyFields(row, 'context', 'safetyConcern', 'staffAlert');
        row.safetyConcern = true;
        row.staffAlert = alertEvent('safety-report', reporter.entrySource);
        row.context = [`Reporter’s follow-up · ${details}`, ...row.context.slice(0, 10)];
        return true;
    }

    function reportRoom(c, { id, ch: channel, roomInstance, reason, note, listingTitle }) {
        const reject = text => out(c, { t: 'report-status', id, submitted: false, text });
        if (!limited(c, 'report', 5, 5 / 60, true, { reportRejection: reject })) return;
        if (reportNoteContainsCredential(note)) return reject(reportCredentialHint);
        const details = reportDetails(reason, note);
        if (!details) return reject('Choose a reason and keep the note within 200 characters.');
        const room = typeof channel === 'string' && ch(channel);
        const listing = listingTitle !== undefined;
        const permitted = listing ? canReportListing(c, room) && roomTitle(room) === listingTitle : room?.members.has(c.id);
        if (!room || room.kind === 'lobby' || room.keepRef !== roomInstance || id.slice(6, 38) !== roomInstance || !permitted) {
            return reject(listing ? 'That listing changed or is no longer public. Use House rules to contact moderators.'
                : 'That room changed. Open the current room or use the moderation contact in House rules.');
        }
        const confirm = (duplicate = false) => {
            saveModerationQueue();
            return out(c, { t: 'report-status', id, submitted: true, ...(duplicate ? { text: REPORT_ALREADY_QUEUED_NOTICE } : {}) });
        };
        const existing = reports.get(id);
        if (existing && now() - existing.at < MODERATION_QUEUE_TTL) {
            if (!existing.devs.has(c.dev)) return reject('Try again from the room’s Report room button.');
            return existing.done ? reject(REPORT_REVIEWED_NOTICE) : confirm(true);
        }
        for (const [otherId, row] of reports) {
            if (roomReportId(otherId) && otherId.slice(6, 38) === roomInstance && row.ch === room.name && !row.done
                && now() - row.at < 10 * MIN && (row.devs.has(c.dev) || row.iphs.has(c.iph))) {
                const followedUp = addSafetyFollowUp(row, c, reason, details);
                if (followedUp) personDependency(null, room);
                return confirm(!followedUp);
            }
        }
        if (!reportSpace()) return reject('The report queue is full. Try again later or use the moderation contact in House rules.');
        personDependency(null, room);
        rememberSafetyFields(net.stats.reports, 'made');
        net.stats.reports.made += 1;
        reports.set(id, { ch: room.name, from: 'Room', text: details, at: now(), hidden: false,
            context: [listing ? `Public room listing: ${roomTitle(room)}` : 'Room report. No chat, audio or video was attached.'],
            authorDev: roomReportSubject, devs: new Set([c.dev]), iphs: new Set([c.iph]),
            ...(reason === 'threat' ? { safetyConcern: true, staffAlert: alertEvent('safety-report', c.entrySource) } : {}) });
        return confirm();
    }

    function reportPerson(c, { id, ch: channel, roomInstance, peer, reason, note }) {
        const reject = (text, roomFallback = false) => out(c, { t: 'report-status', id, submitted: false, text, ...(roomFallback ? { roomFallback: true } : {}) });
        if (!limited(c, 'report', 5, 5 / 60, true, { reportRejection: reject })) return;
        const saved = (duplicate = false) => {
            saveModerationQueue();
            return out(c, { t: 'report-status', id, submitted: true, ...(duplicate ? { text: REPORT_ALREADY_QUEUED_NOTICE } : {}) });
        };
        if (reportNoteContainsCredential(note)) return reject(reportCredentialHint);
        const details = reportDetails(reason, note);
        if (!details) return reject('Choose a reason and keep the note within 200 characters.');
        const boundRoom = personReportRoom(id);
        if (boundRoom && boundRoom !== roomInstance) return reject('Try again from the person’s menu.');
        const previous = reports.get(id);
        if (previous && now() - previous.at < MODERATION_QUEUE_TTL) {
            if (!previous.devs.has(c.dev)) return reject('Try again from the person’s menu.');
            return previous.done ? reject(REPORT_REVIEWED_NOTICE) : saved(true);
        }
        const room = typeof channel === 'string' && ch(channel), subject = moderationIdentity(peer) && conns.get(peer);
        if (!subject?.nick || subject.dev === c.dev || !room || room.keepRef !== roomInstance
            || !room.members.has(c.id) || !room.members.has(subject.id)) {
            const canReportRoom = room && room.kind !== 'lobby' && room.keepRef === roomInstance && room.members.has(c.id);
            return reject('That person or room changed. Use the moderation contact in House rules if they left.', canReportRoom);
        }
        for (const [otherId, row] of reports) {
            if (personReportId(otherId) && personReportRoom(otherId) === boundRoom && !row.done && now() - row.at < 10 * MIN && row.ch === room.name && row.authorDev === subject.dev
                && (row.devs.has(c.dev) || row.iphs.has(c.iph))) {
                const followedUp = boundRoom && addSafetyFollowUp(row, c, reason, details);
                if (followedUp) personDependency(subject, room);
                return saved(!followedUp);
            }
        }
        if (!reportSpace()) return reject('The report queue is full. Try again later or use the moderation contact in House rules.');
        personDependency(subject, room);
        rememberSafetyFields(net.stats.reports, 'made');
        net.stats.reports.made += 1;
        reports.set(id, { ch: room.name, from: subject.nick, text: details, at: now(), hidden: false,
            context: ['Participant report. No chat, audio or video was attached.'],
            authorDev: subject.dev, devs: new Set([c.dev]), iphs: new Set([c.iph]),
            ...(reason === 'threat' ? { safetyConcern: true, staffAlert: alertEvent('safety-report', c.entrySource) } : {}) });
        return saved();
    }

    function report(c, id, text, form) {
        const reportId = moderationId(id) ? id : undefined;
        const reject = (text, notifyLegacy = false) => {
            if (reportId) out(c, { t: 'report-status', id: reportId, submitted: false, text });
            if (notifyLegacy) return bot(c, text, 'error', reportId ? { reportId } : undefined);
        };
        if (!limited(c, 'report', 5, 5 / 60, false, { reportRejection: reject })) return;
        if (reportNoteContainsCredential(form?.note)) return reject(reportCredentialHint, true);
        let l = lines.get(id);
        let meta = lineMeta.get(id);
        if (!l) {
            const receipt = receipts.get(id);
            if (receipt && now() - receipt.ts < DAY && typeof text === 'string' && moderationText(text, L.maxChars)
                && receipt.digest === receiptDigest(receipt, receipt.authorDev, text)) {
                l = { ...receipt, text };
                meta = { authorDev: receipt.authorDev, recipients: new Set(receipt.recipients),
                    ...(receipt.publicOrigin ? { publicOrigin: { ...receipt.publicOrigin } } : {}) };
            }
        }
        // Preserve notice-only rejection for missing or unverified evidence.
        if (!l) return bot(c, 'That message is gone already.', 'error');
        if (!meta || !meta.recipients.has(c.id)) return bot(c, 'You can only report a message delivered to this connection.', 'error');
        if (meta.authorDev === c.dev) return bot(c, 'You can’t report yourself.', 'error');
        let r = reports.get(id);
        const retained = r && now() - r.at < MODERATION_QUEUE_TTL;
        const previouslyReviewed = retained && r.done;
        if (retained && (r.reviewedDevs?.has(c.dev) || (r.done && r.devs.has(c.dev)))) return reject(REPORT_REVIEWED_NOTICE, true);
        if (!reportIsOpen(r)) {
            // A new witness gets a new review and contributes only evidence they received.
            // Keep prior voters in memory while the message remains appealable. Review
            // references and already dismissed reports do not change the stored format.
            const reviewedDevs = previouslyReviewed ? new Set([...(r.reviewedDevs ?? []), ...r.devs].slice(-L.lobbyMax)) : undefined;
            if (!reportSpace())
                return reject('The report queue is full. Try again later or use the moderation contact in House rules.', true);
            const chan = ch(l.ch);
            const history = chan?.moderationContext || [];
            const index = history.findIndex(line => line.id === id);
            // A report can include a small amount of nearby delivered chat.
            // Exclude messages sent before joining and messages this connection
            // did not receive because of an ignore or block.
            const nearby = index < 0 ? [l] : history.slice(Math.max(0, index - 5), index + 6)
                .filter(line => line.id === id || lineMeta.get(line.id)?.recipients?.has(c.id));
            const context = nearby.map(line => `<${line.from}> ${line.text}`);
            r = { devs: new Set(), iphs: new Set(), ch: l.ch, from: l.from, text: l.text, hidden: false, context, at: now(), authorDev: meta.authorDev,
                ...(reviewedDevs ? { reviewedDevs, requiresReviewRef: true } : {}),
                ...(meta.publicOrigin ? { publicOrigin: { ...meta.publicOrigin } } : {}) };
            reports.set(id, r);
        }
        // Spoof-proof: one vote per signed device AND per daily IP hash.
        if (r.devs.has(c.dev) || r.iphs.has(c.iph)) {
            // A previous write may have failed after updating memory. A retry is
            // acknowledged only after storing the evidence again, without a vote.
            saveModerationQueue();
            out(c, { t: 'report-status', id, submitted: true });
            return bot(c, REPORT_ALREADY_QUEUED_NOTICE);
        }
        rememberSafetyCollection(r.devs);
        rememberSafetyCollection(r.iphs);
        const details = reportDetails(form?.reason, form?.note);
        if (details) {
            rememberSafetyFields(r, 'context', 'safetyConcern', 'staffAlert');
            if (form.reason === 'threat' && !r.safetyConcern) {
                r.safetyConcern = true;
                r.staffAlert = alertEvent('safety-report', c.entrySource);
            }
            r.context = [`Reporter’s reason · ${details}`, ...r.context.slice(0, 10)];
        }
        rememberSafetyFields(net.stats.reports, 'made');
        r.devs.add(c.dev); r.iphs.add(c.iph);
        net.stats.reports.made += 1;
        const offenders = [...conns.values()].filter((person) => person.dev === r.authorDev);
        if (r.devs.size >= net.reportsToHide && !r.hidden) {
            rememberSafetyFields(r, 'hidden');
            r.hidden = true;
            deleteIds([id]);
            log(BOT, 'auto-hide', l.from, `${r.devs.size} reports`, l.ch);
        }
        if (r.devs.size >= L.reportsCamOff) {
            for (const offender of offenders) {
                rememberSafetyFields(offender, 'camReports');
                rememberSafetyCollection(offender.cams);
                offender.camReports = Math.max(offender.camReports || 0, r.devs.size);
                for (const name of [...offender.cams]) { offender.cams.delete(name); out(offender, { t: 'cam', ch: name, on: false, by: BOT }); const room = ch(name); if (room) sendChan(room); }
            }
        }
        saveModerationQueue();
        pushAdmin();
        out(c, { t: 'report-status', id, submitted: true });
        return bot(c, REPORT_QUEUED_NOTICE);
    }

    function shield(on, by) {
        net.shield = on;
        net.shieldAuto = false;
        if (on) for (const room of channels.values()) {
            room.gameCall = null;
            room.gameOutside = null;
            clearJamulusHandoff(room);
            if (room.jam) room.jam = { desktop: '', web: '' };
            if (room.kind !== 'lobby') { room.modes.C = false; camsOff(room, by); }
        }
        else for (const room of channels.values()) if (room.kind !== 'lobby' && room.kind !== 'chat') room.modes.C = true;
        event(ch(LOBBY), on ? `${by} raised the shield: slow mode 30s, cameras off, new rooms and PM requests paused` : `${by} lowered the shield`);
        for (const x of conns.values()) out(x, { t: 'net', lock: net.lock, shield: net.shield });
        for (const room of channels.values()) sendChan(room);
        log(by, on ? 'shield' : 'shield-off');
        saveNet();
        pushList();
    }

    // Called by the DO alarm / dev relay timer. Expirations and empty-room cleanup only.
    let lastStatSave = '';
    function tick() {
        const t = now();
        rates.prune();
        if (hourKey() !== lastStatSave) { lastStatSave = hourKey(); saveNet(); } // stats: ~24 row writes/day
        const allowanceDay = new Date(now()).toISOString().slice(0, 10);
        for (const [key, v] of devStats) if (v.day !== allowanceDay) devStats.delete(key);
        for (const [d, until] of Object.entries(net.kicks)) if (until <= t) delete net.kicks[d];
        for (const [d, until] of Object.entries(net.mutes)) if (until <= t) delete net.mutes[d];
        net.bans = net.bans.filter((b) => !b.until || b.until > t);
        for (const room of [...channels.values()]) {
            for (const [key, until] of Object.entries(room.kicks)) if (until <= t) delete room.kicks[key];
            if (room.kind === 'lobby') continue;
            if (webJoinExpired(room.jam, t)) {
                rememberSafetyFields(room.jam, 'web', 'webExpiresAt');
                room.jam.web = '';
                delete room.jam.webExpiresAt;
                // The native app may already have accepted this browser guest.
                // Retire the link without changing the host's current audio mode.
                sendChan(room);
            }
            if (room.transfer?.until <= t) room.transfer = null;
            if (room.owner && membersOf(room).some((m) => owns(m, room) || m.account && room.cohosts.has(m.account))) room.renewed = t;
            if (room.owner && t - room.renewed >= ROOM_TTL) { closeRoom(room, BOT, 'registration expired after 90 inactive days'); continue; }
            if (!room.members.size && room.emptySince !== null && t - room.emptySince >= L.emptyRoomClose) {
                if (!room.owner) closeRoom(room, BOT, 'empty for 10 minutes');
                else { room.act = { strokes: [], video: null }; if (room.jam) room.jam = { desktop: '', web: '' }; }
            }
        }
        net.modlog = net.modlog.filter((e) => now() - e.at < LOG_TTL).slice(-L.modlogKeep);
        const bandOn = [...conns.values()].some(isBand);
        if (bandOn) net.lastBand = t;
        // Community conversations stay open without band presence. Only explicit
        // moderation actions, budgets or invalid saved state change admission.
        pruneAiReviews();
        pruneModerationQueue();
        pruneReceipts();
        prunePendingPm();
    }

    function snapshot() {
        return { bans: net.bans, kicks: net.kicks, mutes: net.mutes, lock: net.lock, shield: net.shield, shieldAuto: net.shieldAuto, lockAuto: net.lockAuto, lists: net.lists, lastBand: net.lastBand, budget: net.budget, reportsToHide: net.reportsToHide, stats: net.stats };
    }
    function restore(s = {}) {
        // Fail closed: empty or wiped storage comes back read-only for fans until a band op runs /lobby unlock.
        if (!s || typeof s !== 'object' || !['off', 'readonly', 'closed'].includes(s.lock)) { s = { ...(s && typeof s === 'object' ? s : {}), lock: 'readonly', lockAuto: true }; }
        s = { ...s };
        // Bans: keep only well-formed entries. If any were malformed a ban may be lost, so lock read-only too.
        if (s.bans !== undefined) {
            const okBan = (b) => b && typeof b === 'object' && typeof b.mask === 'string' && /^(?:dev|iph|nick|account):.+/.test(b.mask)
                && (b.until === undefined || b.until === null || Number.isFinite(b.until))
                && (!Object.hasOwn(b, 'displayNick') || moderationNick(b.displayNick));
            const list = Array.isArray(s.bans) ? s.bans : [];
            const good = list.filter(okBan);
            if (!Array.isArray(s.bans) || good.length !== list.length) { s.lock = 'readonly'; s.lockAuto = true; }
            // Over the cap: keep the newest, and lock read-only since some bans were dropped.
            if (good.length > L.banMax) { s.lock = 'readonly'; s.lockAuto = true; }
            s.bans = good.slice(-L.banMax);
        }
        const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
        const failClosed = () => { s.lock = 'readonly'; s.lockAuto = true; };
        // Kicks: dev -> until (number), same rule as mutes.
        if (s.kicks !== undefined) {
            const src = s.kicks && typeof s.kicks === 'object' && !Array.isArray(s.kicks) ? s.kicks : {};
            const good = Object.fromEntries(Object.entries(src).filter(([, v]) => Number.isFinite(v)));
            if (src !== s.kicks || Object.keys(good).length !== Object.keys(src).length) failClosed();
            s.kicks = good;
        }
        // Shield / auto flags must be booleans; anything else raises the shield.
        for (const k of ['shield', 'shieldAuto', 'lockAuto']) if (s[k] !== undefined && typeof s[k] !== 'boolean') { failClosed(); s.shield = true; if (k !== 'shield') s[k] = true; }
        // lastBand is informational; malformed persisted fields still require explicit recovery.
        if (s.lastBand !== undefined && !(Number.isFinite(s.lastBand) && s.lastBand >= 0 && s.lastBand <= now() + MIN)) { s.lastBand = 0; failClosed(); }
        // reportsToHide: integer 1..20, else the default (and read-only for a band look).
        if (s.reportsToHide !== undefined && !(Number.isInteger(s.reportsToHide) && s.reportsToHide >= 1 && s.reportsToHide <= 20)) { s.reportsToHide = L.reportsToHide; failClosed(); }
        // Mutes: dev -> until (number). Drop bad entries; any loss locks read-only.
        if (s.mutes !== undefined) {
            const src = isObj(s.mutes) ? s.mutes : {};
            const good = Object.fromEntries(Object.entries(src).filter(([, v]) => Number.isFinite(v)));
            if (!isObj(s.mutes) || Object.keys(good).length !== Object.keys(src).length) failClosed();
            s.mutes = good;
        }
        // Filter lists: block/hold/allow arrays of strings. A lost block word must not quietly reopen it.
        if (s.lists !== undefined) {
            const src = isObj(s.lists) ? s.lists : {};
            const out = defaultLists();
            let bad = !isObj(s.lists);
            for (const k of ['block', 'hold', 'allow']) {
                if (src[k] === undefined) continue;
                if (!Array.isArray(src[k])) { bad = true; continue; }
                const words = src[k].filter((w) => typeof w === 'string' && w.length > 0 && w.length <= 40);
                if (words.length !== src[k].length || words.length > L.listMax) bad = true;
                out[k] = words.slice(0, L.listMax);
            }
            if (bad) failClosed();
            s.lists = out;
        }
        // Stats: shape-check; malformed -> fresh stats (and read-only so a band op takes a look).
        if (s.stats !== undefined) {
            const nums = (o) => isObj(o) && Object.values(o).every(Number.isFinite);
            const st = s.stats;
            const ok = isObj(st) && isObj(st.hours) && Object.values(st.hours).every((h) => isObj(h) && ['joins', 'peak', 'lines'].every((k) => Number.isFinite(h[k])))
                && nums(st.kinds) && nums(st.rooms) && nums(st.mod)
                && isObj(st.reports) && ['made', 'autoHidden', 'dismissed', 'actioned'].every((k) => Number.isFinite(st.reports[k]));
            if (!ok) { s.stats = { hours: {}, kinds: {}, rooms: {}, mod: {}, reports: { made: 0, autoHidden: 0, dismissed: 0, actioned: 0 } }; failClosed(); }
            else {
                // Older snapshots stored user-selected titles in this map. Keep only fixed activity keys.
                s.stats = { ...st, rooms: Object.fromEntries(Object.entries(st.rooms).filter(([kind]) => Object.hasOwn(KINDS, kind))) };
            }
        }
        // Budget: malformed counts as spent for today (fans read-only/closed) rather than a fresh free day.
        if (s.budget !== undefined) {
            const b = s.budget;
            const okBudget = b && typeof b === 'object' && typeof b.day === 'string' && Number.isFinite(b.requests) && b.requests >= 0;
            if (!okBudget) { s.budget = { day: new Date(now()).toISOString().slice(0, 10), requests: L.requestBudget }; s.lock = 'readonly'; s.lockAuto = true; }
        }
        for (const k of ['bans', 'kicks', 'mutes', 'lock', 'shield', 'shieldAuto', 'lockAuto', 'lists', 'lastBand', 'budget', 'reportsToHide', 'stats']) if (s[k] !== undefined) net[k] = s[k];
    }
    function restoreLog(entries = []) {
        net.modlog = entries.filter(e => Number.isFinite(e.at) && now() - e.at < LOG_TTL).slice(-L.modlogKeep);
        net.lastReportCapacityRefusalAt = net.modlog.findLast(e => e.action === REPORT_CAPACITY_REFUSAL_LOG && e.by === BOT && e.at <= now())?.at;
    }

    const execute = (fn, args, safe = false) => commitConfigured ? controlledRun(fn, args, safe) : durable(fn, args);
    return { connect: (...args) => commitConfigured ? controlledRun(connect, args) : connect(...args),
        disconnect: (...args) => execute(disconnect, args, true), message: (id, raw, { returningPlayer = false } = {}) => {
            if (!commitConfigured) return durable(message, [id, raw, false, returningPlayer]);
            const c = conns.get(id);
            if (c) { c.frames += 1; spend(1 / 20); if (c.frames > L.framesPerConnection) { closeImpl(c.id, 4429, 'frame cap'); return Promise.resolve({ ok: false, reason: 'frame-cap' }); } }
            return controlledRun(message, [id, raw, true, returningPlayer], safetyMessage(raw));
        }, flushPresence,
        transportControlReady, reserveTransportControl: (...args) => execute(reserveTransportControl, args, true),
        arcadeActor, mediaActor, jamMusicRef, invitedGameHost: guest => invitedGameRoom(guest)?.host?.id, invitedGameHostAway, arcadeRoomRef: (name, allowWebJamChess = false) => {
            const room = ch(name);
            return room && (roomKind(room) === 'game' || (allowWebJamChess && privateWebJam(room))) ? room.keepRef : null;
        }, approveArcade: id => execute(approveArcade, [id]),
        approveGameMedia: (scope, ...args) => execute(approveGameMedia, [scope.actor, scope, ...args]),
        completePrivateReportAction: (...args) => execute(completePrivateReportAction, args, true), tick: (...args) => execute(tick, args, false),
        roomSnapshot, restoreRooms: (...args) => commitConfigured ? controlledRun(restoreRooms, args) : restoreRooms(...args),
        sessionSnapshot, restoreSessions, abuseSnapshot, restoreAbuse, snapshot, restore, restoreLog,
        restoreModerationQueue: (...args) => commitConfigured ? controlledRun(restoreModerationQueue, args, true) : restoreModerationQueue(...args),
        restoreAiReviews: (...args) => commitConfigured ? controlledRun(restoreAiReviews, args, true) : restoreAiReviews(...args),
        applyAiReview: (...args) => commitConfigured ? controlledRun(applyAiReview, args, true) : applyAiReview(...args),
        restoreJamulusHandoffs,
        refreshParticipation: () => commitConfigured ? controlledRun(refreshParticipationState, [], true) : undefined,
        // The DO's separately awaited private-queue delivery must check current
        // engine readiness too; a stored staff role alone is not this fence.
        privateAdminReady: id => { const c = conns.get(id); return !!c && !c.safetyOnly && isStaff(c) && c.admin === true; },
        notifyAiStatus: pushAdmin, adminState, budgetLevel, spend, get modlog() { return net.modlog.slice(); }, _debug: { conns, channels, net, pm, reports, held, lines } };
}
