// Public display context, never authentication, band membership or a permission.
// Additional sites come only from reviewed application configuration, not links.
export const DEFAULT_ENTRY_SITES = Object.freeze([
    Object.freeze({ id: 'stalemate', label: 'Stalemate', home: 'https://stalemate.band/' }),
    Object.freeze({ id: 'rad-dad', label: 'Rad Dad', home: 'https://raddadband.com/' })
]);
const ID = /^[a-z][a-z0-9-]{0,31}$/;
const validLabel = (value) => typeof value === 'string' && value.length >= 1 && value.length <= 40
    && value === value.trim() && !/[\u0000-\u001f\u007f<>]/.test(value);
function safeHome(value) {
    if (typeof value !== 'string' || value.length > 2000) return '';
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash ? url.href : '';
    } catch { return ''; }
}

export function createEntrySiteRegistry(additional = []) {
    const registry = Object.create(null);
    for (const site of DEFAULT_ENTRY_SITES) registry[site.id] = site;
    if (Array.isArray(additional) && additional.length <= 30) {
        for (const site of additional) {
            if (!site || typeof site !== 'object' || Array.isArray(site) || typeof site.id !== 'string' || !ID.test(site.id)
                || !validLabel(site.label) || Object.hasOwn(registry, site.id)) continue;
            const home = safeHome(site.home);
            registry[site.id] = Object.freeze({ id: site.id, label: site.label, ...(home ? { home } : {}) });
        }
    }
    return Object.freeze(registry);
}
export const ENTRY_SITES = createEntrySiteRegistry();

export function entrySitesFromConfig(raw) {
    if (typeof raw !== 'string' || raw.length > 8192) return ENTRY_SITES;
    try { return createEntrySiteRegistry(JSON.parse(raw)); } catch { return ENTRY_SITES; }
}
export function normalizeEntrySource(value, registry = ENTRY_SITES) {
    return typeof value === 'string' && ID.test(value) && Object.hasOwn(registry, value) ? value : '';
}
export function entryBadge(value, registry = ENTRY_SITES) {
    const id = normalizeEntrySource(value, registry);
    return id ? `via ${registry[id].label}` : '';
}
export function entryReturn(value, registry = ENTRY_SITES) {
    const id = normalizeEntrySource(value, registry);
    return id && registry[id].home ? { href: registry[id].home, label: `Back to ${registry[id].label}` } : null;
}
export function entrySourceFromParams(params, registry = ENTRY_SITES) {
    const values = params.getAll('via');
    return values.length === 1 ? normalizeEntrySource(values[0], registry) : '';
}

function openRoomReference(room, ref) {
    return typeof room === 'string' && /^#[a-z0-9-]{2,30}$/.test(room) && room !== '#stalemate'
        && typeof ref === 'string' && /^[a-f0-9]{32}$/.test(ref) ? { room, ref } : null;
}
function validOpenRoomTable(room, table) {
    return gameNightRoomName(room) && GAME_NIGHT_TABLES.has(table);
}
export function openRoomTarget(hash) {
    const params = new URLSearchParams(hash.replace(/^#/, ''));
    const reference = openRoomReference(params.get('room'), params.get('ref'));
    if (!reference) return null;
    const keys = [...params.keys()].sort().join(',');
    if (keys === 'ref,room') return reference;
    const table = params.get('table');
    return keys === 'ref,room,table' && validOpenRoomTable(reference.room, table) ? { ...reference, table } : null;
}
export function openRoomFragment(target) {
    const reference = openRoomReference(target?.room, target?.ref);
    if (!reference) return '';
    if (target.table !== undefined) {
        if (!validOpenRoomTable(reference.room, target.table)) return '';
        reference.table = target.table;
    }
    return '#' + new URLSearchParams(reference);
}

// A room link carries navigation only. The lobby checks the invitation and
// exact room instance independently when the visitor chooses to join.
const gameNightRoomName = name => typeof name === 'string' && /^#game-[a-f0-9]{6}x[a-f0-9]{6}$/.test(name);
export const GAME_NIGHT_QUERY = 'game-night=1';
export function requestsGameNight(params) {
    const selected = params.getAll('game-night');
    return selected.length === 1 && selected[0] === '1';
}
const GAME_NIGHT_TABLES = new Set([
    'chess', 'crapeights', 'turdrummy', 'turdspades', 'turdjack',
    'turdtris', 'turdomania', 'turdrush', 'turdanoid'
]);

export function gameNightEntry(params, hash = '') {
    if (!requestsGameNight(params)) return null;
    const fragment = new URLSearchParams(hash.replace(/^#/, ''));
    const room = '#' + fragment.get('game'), ref = fragment.get('instance');
    const target = [...fragment.keys()].sort().join(',') === 'game,instance'
        && gameNightRoomName(room) && /^[a-f0-9]{32}$/.test(ref || '') ? { room, ref } : null;
    const tables = params.getAll('table');
    const table = !target && tables.length === 1 && GAME_NIGHT_TABLES.has(tables[0]) ? tables[0] : '';
    const deliveries = params.getAll('deliver');
    const grant = fragment.get('grants');
    const webJamGrant = table === 'chess' && deliveries.length === 0 && [...fragment.keys()].join(',') === 'grants'
        && /^[a-f0-9]{64}$/.test(grant || '') ? grant : null;
    const prepareShare = table && !hash && deliveries.length === 1 && deliveries[0] === 'share';
    return { target, ...(table ? { table } : {}), ...(prepareShare ? { prepareShare: true } : {}), ...(webJamGrant ? { webJamGrant } : {}) };
}

export function gameNightFragment(target) {
    return gameNightRoomName(target?.room) && typeof target.ref === 'string' && /^[a-f0-9]{32}$/.test(target.ref)
        ? '#game=' + target.room.slice(1) + '&instance=' + target.ref : '';
}

// A short-lived, one-use tab handoff carries a choice through a real sign-in
// navigation. It does not mark future direct visits or cross-tab browsing.
export const ENTRY_HANDOFF_KEY = 'hangout-entry-handoff';
export function entryHandoff(source, share, now = Date.now(), registry = ENTRY_SITES) {
    return JSON.stringify({ v: 1, source: normalizeEntrySource(source, registry), share: share === true, at: now });
}
export function readEntryHandoff(raw, now = Date.now(), registry = ENTRY_SITES) {
    if (typeof raw !== 'string' || raw.length > 256) return null;
    try {
        const value = JSON.parse(raw);
        if (value?.v !== 1 || typeof value.share !== 'boolean' || !Number.isFinite(value.at)
            || value.at > now || now - value.at >= 10 * 60 * 1000) return null;
        const source = normalizeEntrySource(value.source, registry);
        return source ? { source, share: value.share } : null;
    } catch { return null; }
}

// One-use navigation context, never an account, permission or room capability.
export const KEEP_ROOM_INTENT_KEY = 'hangout-return-room';
export const KEEP_ROOM_INTENT_TTL = 10 * 60 * 1000;
export function keepRoomIntent(room, now = Date.now()) {
    if (!room || !/^#[a-z0-9-]{2,30}$/.test(room.name) || room.name === '#stalemate'
        || typeof room.keepRef !== 'string' || !/^[a-f0-9]{32}$/.test(room.keepRef) || !Number.isFinite(now) || now < 0) return null;
    return JSON.stringify({ v: 1, room: room.name, ref: room.keepRef, at: now });
}
export function readKeepRoomIntent(raw, now = Date.now()) {
    if (!Number.isFinite(now) || typeof raw !== 'string' || raw.length > 256) return null;
    try {
        const value = JSON.parse(raw);
        if (!value || Object.keys(value).sort().join(',') !== 'at,ref,room,v' || value.v !== 1
            || !Number.isFinite(value.at) || value.at < 0 || value.at > now || now - value.at >= KEEP_ROOM_INTENT_TTL
            || keepRoomIntent({ name: value.room, keepRef: value.ref }, value.at) === null) return null;
        return { room: value.room, ref: value.ref, at: value.at };
    } catch { return null; }
}
export function consumeKeepRoomIntent(storage, now = Date.now()) {
    try {
        const raw = storage.getItem(KEEP_ROOM_INTENT_KEY);
        storage.removeItem(KEEP_ROOM_INTENT_KEY);
        return { intent: readKeepRoomIntent(raw, now), unavailable: false, hadIntent: raw !== null };
    } catch { return { intent: null, unavailable: true, hadIntent: false }; }
}
