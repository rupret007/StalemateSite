import { GAME_NIGHT_LENGTH } from './game-night-lifetime.mjs';
import { gameNightEnabled } from './game-night-invitations.mjs';
import { gameNightPassRecord, readGameNightPass } from './game-night-pass.mjs';
import { GameNightChess, GameNightChessComputer, GameNightChessFlexible } from './game-night-chess.mjs';
import { GameNightCrapeights, GameNightCrapeightsFlexible } from './game-night-crapeights.mjs';
import { GameNightTurdRummy, GameNightTurdRummyFlexible } from './game-night-turdrummy.mjs';
import { GameNightTurdSpades, GameNightSpadesPartners, GameNightSpadesThree, GameNightSpadesFlexible } from './game-night-turdspades.mjs';
import { GameNightTurdJack, GameNightTurdJackFlexible } from './game-night-turdjack.mjs';
import { GameNightTurdtris, GameNightTurdtrisFlexible } from './game-night-turdtris.mjs';
import { GameNightTurdomania, GameNightTurdomaniaFlexible } from './game-night-turdomania.mjs';
import { GameNightTurdRush, GameNightTurdRushFlexible } from './game-night-turdrush.mjs';
import { GameNightTurdanoid, GameNightTurdanoidComputer, GameNightTurdanoidFlexible } from './game-night-turdanoid.mjs';
import { createGameNightSockets } from './game-night-sockets.mjs';
import { gameNightRoomName } from '../../r/45662413410ed051/lobby/game-night.mjs';
export { arcadeRoomRequest } from './game-night-sockets.mjs';

export const ARCADE_TAG = 'game-night-match';
export const ARCADE_PROTOCOL = 'game-night.v1';
const CONNECTED_CLAIM_TTL = 60_000;
// A connected watcher's sync counts as guest activity at most this often.
export const WATCH_ACTIVITY_INTERVAL = 60_000;
const MATCH_CAP = 60;
const adapters = new Map([
    ['chess', { flag: 'HANGOUT_ARCADE_CHESS', Table: GameNightChess, modes: new Map([['computer', GameNightChessComputer], ['flex', GameNightChessFlexible]]) }],
    ['crapeights', { flag: 'HANGOUT_ARCADE_CRAPEIGHTS', Table: GameNightCrapeights, modes: new Map([['flex', GameNightCrapeightsFlexible]]) }],
    ['turdrummy', { flag: 'HANGOUT_ARCADE_TURDRUMMY', Table: GameNightTurdRummy, modes: new Map([['flex', GameNightTurdRummyFlexible]]) }],
    ['turdspades', { flag: 'HANGOUT_ARCADE_TURDSPADES', Table: GameNightTurdSpades, modes: new Map([['partners', GameNightSpadesPartners], ['three', GameNightSpadesThree], ['flex', GameNightSpadesFlexible]]) }],
    ['turdjack', { flag: 'HANGOUT_ARCADE_TURDJACK', Table: GameNightTurdJack, modes: new Map([['flex', GameNightTurdJackFlexible]]) }],
    ['turdtris', { flag: 'HANGOUT_ARCADE_TURDTRIS', Table: GameNightTurdtris, modes: new Map([['flex', GameNightTurdtrisFlexible]]), tableCap: 4 }],
    ['turdomania', { flag: 'HANGOUT_ARCADE_TURDOMANIA', Table: GameNightTurdomania, modes: new Map([['flex', GameNightTurdomaniaFlexible]]), tableCap: 8 }],
    ['turdrush', { flag: 'HANGOUT_ARCADE_TURDRUSH', Table: GameNightTurdRush, modes: new Map([['flex', GameNightTurdRushFlexible]]), tableCap: 4 }],
    ['turdanoid', { flag: 'HANGOUT_ARCADE_TURDANOID', Table: GameNightTurdanoid, modes: new Map([['computer', GameNightTurdanoidComputer], ['flex', GameNightTurdanoidFlexible]]), tableCap: 4 }]
]);

export const arcadeGames = Object.freeze([...adapters.keys()]);
const tagFor = game => game === 'chess' ? ARCADE_TAG : ARCADE_TAG + ':' + game;
const gamesByTag = new Map(arcadeGames.map(game => [tagFor(game), game]));
export const arcadeSocketGame = socket => gamesByTag.get(socket.deserializeAttachment?.()?.kind);
export const isArcadeSocket = socket => !!arcadeSocketGame(socket);
const gamesByPath = new Map(arcadeGames.flatMap(game => {
    const prefix = game === 'chess' ? '/beta/arcade' : '/beta/arcade-' + game;
    return [[prefix + '-ticket', game], [prefix + '-match', game]];
}));
export const arcadeGame = path => gamesByPath.get(path);
export const arcadePath = path => gamesByPath.has(path);
export function arcadeEnabled(env = {}, game) {
    if (!gameNightEnabled(env) || env.HANGOUT_OPEN === '0') return false;
    return game ? env[adapters.get(game)?.flag] === '1' : arcadeGames.some(name => arcadeEnabled(env, name));
}

// Call from the same Durable Object's serialized lobby event path. The
// callbacks resolve membership and participation against the committed lobby.
export function createArcadeTransport({ state, current, active, guestActivity = async () => {}, approve, charge, allowed, name = 'chess', now = () => Date.now(), uuid = () => crypto.randomUUID() }) {
    const { Table, modes, tableCap = MATCH_CAP } = adapters.get(name);
    const tag = tagFor(name), prefix = name === 'chess' ? ARCADE_TAG + ':' : 'game-night-' + name + ':';
    const pendingRevocations = new Map();
    const { issue, upgrade, member, sockets, send, close } = createGameNightSockets({
        state, current, active, charge, now, uuid, tag, protocol: ARCADE_PROTOCOL,
        readyType: 'match-ready', readyFeatures: { ping: true }, snapshots: true, replaceByPlayer: true,
        allowed: scope => !pendingRevocations.has(scope?.ref) && allowed()
    });
    const key = scope => prefix + scope.ref;
    const restore = record => (modes?.get(record.mode) ?? Table).restore(record);
    const liveClaims = (claims, time) => (claims || []).filter(claim => claim.until > time);
    async function scheduleTableAlarm(expiresAt, claims, afterAlarm = false) {
        if (typeof state.storage.getAlarm !== 'function') return;
        const due = Math.min(expiresAt, ...claims.map(claim => claim.until));
        const existing = await state.storage.getAlarm();
        if (!Number.isFinite(existing) || existing > due || afterAlarm && existing <= now()) await state.storage.setAlarm(due);
    }
    function savedRecord(scope, game, expiresAt, claims, seq) {
        return { room: scope.room, expiresAt, seq, [name]: game.checkpoint(), ...(claims.length ? { claims } : {}) };
    }
    async function expireTable(scope, seq) {
        await state.storage.delete(key(scope));
        publish(scope, null, null, [], seq + 1);
    }
    async function load(scope, reportExpiry = false) {
        const record = await state.storage.get(key(scope));
        if (!record || record.room !== scope.room) return null;
        const time = now();
        if (record.expiresAt <= time) {
            await expireTable(scope, record.seq ?? 0);
            // A socket command can skip its reply when the broadcast already sent the new view.
            return reportExpiry ? { expired: true } : null;
        }
        const game = restore(record[name]);
        recheckQueue(scope, game);
        return { expiresAt: record.expiresAt, seq: record.seq ?? 0, game, claims: liveClaims(record.claims, time) };
    }
    // Privacy ruling #557/#560: an explicit watch invitation is read-only. It is
    // never lined up, never treated as seated and never shown a seat's view,
    // whatever the stored table says.
    const watchOnly = binding => !!binding?.gameGuest?.watch;
    const seatOf = (game, binding) => watchOnly(binding) ? null : game?.seat(binding.betaSid) ?? null;
    function roomBindings(scope) {
        const bindings = new Map();
        for (const socket of sockets()) {
            const attachment = socket.deserializeAttachment();
            if (attachment?.ref !== scope.ref || attachment.room !== scope.room) continue;
            const binding = member(attachment);
            if (binding) bindings.set(binding.betaSid, binding);
        }
        return bindings;
    }
    // A queued request is not a seat grant. Membership and blocks can change
    // between requesting a seat and the next game.
    function recheckQueue(scope, game, bindings = roomBindings(scope)) {
        const peers = game.subjects;
        const queueOnHold = new Set();
        game.filterQueue(subject => {
            const binding = bindings.get(subject);
            if (!binding) return true; // A reconnect can still arrive before the rematch.
            if (watchOnly(binding)) return false;
            if (game.mode !== 'flex') return true;
            if (!binding.canPlay || !canView(game, binding, scope, true)) return false;
            const absent = peer => binding.isPresent?.(peer) === false;
            if (!peers.every(peer => absent(peer) || binding.canJoin(peer))) return false;
            // Preserve the opt-in until visibility can be checked again. An
            // absent peer never grants permission to promote a new player.
            if (peers.some(absent)) queueOnHold.add(subject);
            else peers.push(subject);
            return true;
        });
        return queueOnHold;
    }
    function sameGuestTable(game, invitation, subject) {
        return !!game && (game.mode === 'flex' || invitation.host === game.host) && !game.closed && !!invitation.tableId &&
            invitation.tableId === game.tableId && invitation.host === game.inviteHost &&
            !invitation.watch && !!game.seat(subject);
    }
    async function resumeGuest(invitation, subject) {
        if (!invitation?.tableId || invitation.game !== name || !gameNightRoomName(invitation.room) ||
            invitation.watch || pendingRevocations.has(invitation.ref) || !allowed()) return false;
        const record = await load(invitation);
        return sameGuestTable(record?.game, invitation, subject);
    }
    async function guestTableId(scope, match, host) {
        const record = await load(scope);
        return record?.game.hasGuestSeat(match, host, record.claims.length) ? record.game.tableId : null;
    }
    async function hasGuestSeat(scope, match, host) {
        return !!await guestTableId(scope, match, host);
    }
    async function watchTableId(scope) {
        const record = name === 'turdspades' && await load(scope);
        if (!record || record.game.host !== scope.host) return null;
        if (scope.tableId) return scope.tableId === record.game.tableId ? scope.tableId : null;
        const view = record.game.view(scope.host, now());
        return !record.game.closed && view.id === scope.match && !view.waiting
            && view.occupied?.length === 4 ? record.game.tableId : null;
    }
    async function guestNightEndsAt(scope) {
        const record = await load(scope);
        return record && record.game.tableId === scope.tableId && record.game.host === scope.host ? record.expiresAt : 0;
    }
    async function reserveGuestSeat(scope, sid, until, invitationKey, accepted, passHash) {
        const record = await load(scope);
        if (!record?.game.hasGuestSeat(scope.match, scope.host, record.claims.length) ||
            scope.tableId && scope.tableId !== record.game.tableId) return false;
        const claims = [...record.claims, { sid, until }];
        await scheduleTableAlarm(record.expiresAt, claims);
        // Commit the invitation redemption and its temporary seat together.
        await state.storage.put({
            [key(scope)]: savedRecord(scope, record.game, record.expiresAt, claims, record.seq + 1),
            [invitationKey]: accepted,
            ...gameNightPassRecord({ scope: accepted.scope ?? scope, sid, exp: accepted.exp }, passHash, accepted.version)
        });
        publish(scope, record.game, null, claims, record.seq + 1);
        return true;
    }
    async function releaseGuestClaim(scope, sid) {
        const record = await load(scope);
        if (!record || !record.claims.some(claim => claim.sid === sid)) return;
        const claims = record.claims.filter(claim => claim.sid !== sid);
        await state.storage.put(key(scope), savedRecord(scope, record.game, record.expiresAt, claims, record.seq + 1));
        publish(scope, record.game, null, claims, record.seq + 1);
    }
    async function grantTable(scope) {
        const record = await load(scope);
        if (!record || record.game.host !== scope.host) return null;
        const view = record.game.view(scope.host, now());
        return view.id === scope.match ? { ...record, view } : null;
    }
    const roomGrants = {
        atomic: true,
        async status(scope) {
            const record = await grantTable(scope);
            if (!record) return null;
            return { host: scope.host, hostSeat: record.view.seat, waiting: record.view.waiting,
                tableId: record.game.tableId, nightEndsAt: record.expiresAt, free: record.game.guestSeats(scope.match, scope.host).length };
        },
        async hold(scope, { holder, until, write }) {
            const record = await grantTable(scope);
            if (!record?.game.hasGuestSeat(scope.match, scope.host, record.claims.length)) return false;
            const seat = record.game.guestSeats(scope.match, scope.host)
                .find(side => !record.claims.some(claim => claim.seat === side));
            if (!seat) return false;
            const claims = [...record.claims, { sid: holder, until, seat, grant: true }];
            await scheduleTableAlarm(record.expiresAt, claims);
            await state.storage.put({ ...write, [key(scope)]: savedRecord(scope, record.game, record.expiresAt, claims, record.seq + 1) });
            publish(scope, record.game, null, claims, record.seq + 1);
            return true;
        },
        async seat(scope, { subject, holder, until, write }) {
            const record = await grantTable(scope);
            const held = record?.claims.find(claim => claim.grant && claim.sid === holder);
            if (!held || !record.game.guestSeats(scope.match, scope.host).includes(held.seat)) return null;
            const claims = record.claims.map(claim => claim === held ? { sid: subject, until, seat: held.seat } : claim);
            await scheduleTableAlarm(record.expiresAt, claims);
            await state.storage.put({ ...write, [key(scope)]: savedRecord(scope, record.game, record.expiresAt, claims, record.seq + 1) });
            publish(scope, record.game, null, claims, record.seq + 1);
            return held.seat;
        },
        async releaseHold(scope, holder) {
            const record = await grantTable(scope);
            if (record?.claims.some(claim => claim.grant && claim.sid === holder)) await releaseGuestClaim(scope, holder);
        }
    };
    // A match the viewer may not see is still reported as open, so the page never
    // tells them to wait for the host. A guest invited to another table learns
    // only that this one is unavailable.
    const otherTable = (game, invitation, scope, subject) => !!invitation && (invitation.game !== name || invitation.room !== scope.room ||
        invitation.ref !== scope.ref ||
        (invitation.host !== game.host && !sameGuestTable(game, invitation, subject)) ||
        (game.requireGuestTableId || !!invitation.tableId) && invitation.tableId !== game.tableId);
    function hiddenMatch(game, binding, scope) {
        const open = game?.openMatch;
        if (!open) return undefined;
        if (binding && otherTable(game, binding.gameGuest, scope, binding.betaSid)) return { phase: 'unavailable', id: null };
        return { phase: open.finished ? 'finished' : 'playing', id: open.id };
    }
    function supportsMode(mode, room) {
        return mode === 'computer' || (mode === 'flex' && name === 'chess') ? gameNightRoomName(room) : true;
    }
    function sendView(socket, attachment, view, canOpen, seq, seat = view?.seat ?? null, reopenMode, hidden) {
        const frame = { t: 'match-state', version: 1, room: attachment.room, state: view, canOpen,
            ...(modes?.has('partners') ? { partners: true } : {}), ...(modes?.has('three') ? { three: true } : {}),
            ...(modes?.has('flex') && supportsMode('flex', attachment.room) ? { flexible: true } : {}),
            ...(modes?.has('computer') && supportsMode('computer', attachment.room) ? { computer: true } : {}), ...(reopenMode ? { reopenMode } : {}) };
        if (!attachment.snapshot) return send(socket, frame);
        if (!view && hidden) {
            return send(socket, { ...frame, t: 'snapshot', seq, phase: hidden.phase, currentMatchId: hidden.id, yourSeat: seat, turn: null });
        }
        const match = view?.match;
        return send(socket, { ...frame, t: 'snapshot', seq, phase: match?.result ? 'finished' : match ? 'playing' : 'lobby',
            currentMatchId: match?.id ?? null, yourSeat: seat,
            turn: match?.turn ?? match?.turnSeat ?? (name === 'turdjack' ? match?.active ?? null : null) });
    }
    function connectedPlayers(scope) {
        return new Set(roomBindings(scope).keys());
    }
    function nextGameMembership(scope, game, bindings = roomBindings(scope)) {
        return { connected: new Set(bindings.keys()), queueOnHold: recheckQueue(scope, game, bindings) };
    }
    function startReadyRematch(game, membership) {
        if (!game.openMatch?.finished) return;
        const nextId = uuid();
        if (game.startReadyRematch(nextId, now(), membership)) return nextId;
    }
    // Anyone already on a full table is lined up before a rematch or a new game starts.
    function queueArrivals(scope, game) {
        if (game.mode === 'flex') return false;
        let added = false;
        for (const peer of sockets()) {
            const attachment = peer.deserializeAttachment();
            if (!attachment || attachment.ref !== scope.ref || attachment.room !== scope.room) continue;
            const peerBinding = member(attachment);
            // An explicit watch invite is read-only: it is never lined up for a seat (#557/#560).
            if (peerBinding?.canPlay && !watchOnly(peerBinding) && canView(game, peerBinding, attachment)
                && game.enqueue(peerBinding.betaSid)) added = true;
        }
        return added;
    }
    function canView(game, binding, scope, withAbsentPeer = !!seatOf(game, binding)) {
        if (game && otherTable(game, binding.gameGuest, scope, binding.betaSid)) return false;
        return !game || game.subjects.every(subject =>
            binding.canSee(subject) || withAbsentPeer && binding.isPresent?.(subject) === false);
    }
    function publish(scope, game, requester, claims, seq, nextMatch) {
        const online = connectedPlayers(scope);
        for (const socket of requester ? [requester] : sockets()) {
            const recipient = socket.deserializeAttachment();
            if (recipient?.ref !== scope.ref || recipient.room !== scope.room) continue;
            const binding = member(recipient);
            if (!binding) { close(socket, 4403, 'room membership ended'); continue; }
            const subjects = game?.subjects ?? [];
            const permitted = canView(game, binding, recipient);
            const invitation = binding.gameGuest;
            // A watch-only invitation is projected as a spectator before anything is
            // derived from a seat: no seat, no hand, no playable list, no place in line.
            const spectator = watchOnly(binding);
            const seat = permitted && game ? seatOf(game, binding) : null;
            const view = permitted && game && !game.closed ? game.view(spectator ? null : binding.betaSid, now()) : null;
            if (view && spectator) view.watchOnly = true;
            if (view?.canQueue && (spectator || !binding.canPlay || !subjects.every(peer => binding.canJoin(peer)))) delete view.canQueue;
            if (view?.upNext && game.mode === 'flex' && binding.canPlay) view.canCancelQueue = true;
            if (view?.seat) {
                view.disconnectedSeats = subjects.filter(subject => !online.has(subject)).map(subject => game.seat(subject));
                view.canStartRematch = game.host === binding.betaSid && binding.canOpen;
            }
            const shown = view ? undefined : hiddenMatch(game, binding, recipient);
            const { hidden: _stale, ...kept } = recipient;
            // reconcile() has no table in hand. Keep the redacted match when this
            // viewer is blocked, or the next wake replays a lobby snapshot.
            const remembered = shown ?? (game?.openMatch ? hiddenMatch(game) : undefined);
            try { socket.serializeAttachment({ ...kept, subjects: permitted ? subjects : [],
                playerId: binding.betaSid, seat, seq, ...(remembered ? { hidden: remembered } : {}) }); }
            catch { close(socket, 1011, 'match connection unavailable'); continue; }
            if (view?.waiting && !view.watchOnly) {
                const reserved = claims.find(claim => claim.sid === binding.betaSid);
                const unreservedSeat = game.hasGuestSeat(view.id, game.host, claims.length);
                view.hasOpenSeat = !!reserved || unreservedSeat;
                if (!view.seat && (name === 'turdspades' || name === 'turdjack' || name === 'crapeights' && game.mode === 'flex')) {
                    const openSeats = view.hasOpenSeat && binding.canPlay && subjects.every(peer => binding.canJoin(peer))
                        ? game.guestSeats(view.id, game.host) : [];
                    view.joinableSeats = reserved?.seat
                        ? openSeats.filter(seat => seat === reserved.seat)
                        : openSeats.filter(seat => !claims.some(claim => claim.seat === seat));
                }
                if (invitation && unreservedSeat && !reserved && view.id !== invitation.match && invitation.game === name
                    && invitation.room === recipient.room && invitation.ref === recipient.ref && invitation.host === game.host) {
                    view.replacementAvailable = true;
                }
                if (claims.length) {
                    if (view.canStart) view.canStart = false;
                    if (binding.canOpen && view.seat) view.pendingGuestMs = Math.max(1, Math.min(...claims.map(claim => claim.until)) - now());
                }
            }
            if (view && nextMatch) send(socket, { t: 'rematch', matchId: nextMatch });
            const canOpen = !invitation?.watch && binding.canOpen;
            const reopenMode = modes?.has('flex') && permitted && game?.closed && game.subjects.length > 1
                && canOpen && game.host === binding.betaSid ? game.mode ?? (name === 'turdspades' ? 'four' : 'duel') : undefined;
            sendView(socket, recipient, view, canOpen, seq, seat, reopenMode, shown);
        }
    }
    async function receive(socket, raw) {
        if (socket.readyState !== 1) return;
        const scope = socket.deserializeAttachment();
        const binding = member(scope);
        if (!binding || !await active(binding)) return close(socket, 4403, 'room membership ended');
        if (!await charge(socket, scope.actor)) return close(socket, 4429, 'match allowance exhausted');
        if (typeof raw !== 'string' || raw.length > 768) return close(socket, 4400, 'bad match frame');
        let frame;
        try { frame = JSON.parse(raw); } catch { return close(socket, 4400, 'bad match frame'); }
        if (frame?.version === 1 && frame.action === 'ping') {
            if (Number.isSafeInteger(frame.nonce)) send(socket, { t: 'pong', nonce: frame.nonce });
            return;
        }
        try {
            if (frame?.version === 1 && frame.t === 'hello' && Number.isSafeInteger(frame.lastSeq) && frame.lastSeq >= 0) {
                if (frame.pass !== undefined) {
                    const pass = await readGameNightPass(state.storage, binding.gameGuest?.tableId, frame.pass);
                    if (!pass || pass.sid !== binding.betaSid || pass.exp <= now() || pass.version !== String(binding.betaInviteVersion)) {
                        return close(socket, 4403, 'table pass unavailable');
                    }
                }
                socket.serializeAttachment({ ...scope, snapshot: true });
                frame = { version: 1, action: 'sync' };
            }
            if (frame?.version !== 1 || typeof frame.action !== 'string') return close(socket, 4400, 'bad match frame');
            const record = await load(scope, true);
            let game = record?.game;
            const seq = record?.seq ?? 0;
            const subject = binding.betaSid;
            let claims = record?.claims || [];
            // Closing the handed-off table ends its seats and invitations. The
            // original room operator may start a new table without viewing it.
            const replaceClosedTransfer = frame.action === 'open' && game?.closed && game.mode === 'flex' &&
                game.host !== subject && game.inviteHost === subject && game.subjects.length === 1 &&
                binding.canOpen && !binding.gameGuest;
            if (!replaceClosedTransfer && !canView(game, binding, scope)) {
                const attachment = socket.deserializeAttachment();
                if (frame.action === 'sync' && attachment.snapshot) {
                    const hidden = hiddenMatch(game, binding, scope);
                    const { hidden: _stale, ...kept } = attachment;
                    socket.serializeAttachment({ ...kept, subjects: [], playerId: subject, seat: null, seq, ...(hidden ? { hidden } : {}) });
                    sendView(socket, attachment, null, false, seq, null, undefined, hidden);
                    return;
                }
                return send(socket, { t: 'match-error', reason: 'unavailable' });
            }
            // Lost join replies can be retried after the host closes or reopens the table.
            if (frame.action === 'join' && seatOf(game, binding)) frame = { version: 1, action: 'sync' };
            let changed = game?.expire(now()) || false;
            if (game && !game.closed && queueArrivals(scope, game)) changed = true;
            const resume = frame.action === 'sync' && seatOf(game, binding) && !scope.synced;
            let expiresAt = record?.expiresAt;
            let error = '', nextMatch;
            if (frame.action !== 'sync') {
                if (watchOnly(binding) || !binding.canPlay || !await approve(scope.actor)) error = 'unavailable';
                else if (frame.action === 'open') {
                    const SelectedTable = frame.mode === undefined ? Table : modes?.get(frame.mode);
                    if (!binding.canOpen || !SelectedTable || !supportsMode(frame.mode, scope.room)) error = 'unavailable';
                    else if (game?.closed && game.reopen(subject, uuid(), frame.mode, now(), nextGameMembership(scope, game))) {
                        claims = [];
                        changed = true;
                    } else if (game && !replaceClosedTransfer && !(game.closed && game.host === subject && game.subjects.length === 1)) error = 'unavailable';
                    else if (!game && (await state.storage.list({ prefix, limit: tableCap })).size >= tableCap) error = 'unavailable';
                    else {
                        const tableId = replaceClosedTransfer ? undefined : game?.tableId;
                        // Older guest scopes had no table ID. They must not inherit
                        // the new table just because its host is the same.
                        game = SelectedTable.open(uuid(), subject, tableId, now(),
                            { requireGuestTableId: replaceClosedTransfer || game?.requireGuestTableId });
                        changed = true;
                        expiresAt ??= now() + GAME_NIGHT_LENGTH;
                    }
                } else if (!game || game.closed) error = 'match-changed';
                else if (frame.action === 'join') {
                    const otherClaims = claims.filter(claim => claim.sid !== subject);
                    const held = claims.find(claim => claim.sid === subject);
                    const heldSeats = otherClaims.flatMap(claim => claim.seat ? [claim.seat] : []);
                    const seat = held?.seat ?? frame.seat;
                    if ((binding.gameGuest && held && binding.gameGuest.match !== frame.id) ||
                        !game.subjects.every(peer => binding.canJoin(peer)) ||
                        !game.join(subject, frame.id, now(), seat, otherClaims.length, heldSeats)) error = 'seat-unavailable';
                    else { claims = otherClaims; changed = true; }
                } else if (frame.action === 'queue-next') {
                    const view = game.view(subject, now());
                    if (game.mode !== 'flex' || view.id !== frame.id || !game.subjects.every(peer => binding.canJoin(peer)) ||
                        (!view.upNext && !game.enqueue(subject))) error = 'seat-unavailable';
                    else if (!view.upNext) changed = true;
                } else if (frame.action === 'cancel-next') {
                    const view = game.view(subject, now());
                    if (game.mode !== 'flex' || view.id !== frame.id || view.seat) error = 'match-changed';
                    else if (game.dequeue(subject)) changed = true;
                } else if (frame.action === 'start') {
                    if (claims.length || !binding.canOpen || !game.start(subject, frame.id, now())) error = 'start-unavailable';
                    else { changed = true; }
                } else if (frame.action === 'leave') {
                    if (!game.seat(subject) || game.view(subject, now()).id !== frame.id) error = 'match-changed';
                    else if (game.yieldSeat(subject)) {
                        nextMatch = startReadyRematch(game, nextGameMembership(scope, game));
                        changed = true;
                    }
                    else if ((binding.canOpen || game.mode === 'flex') && game.close(subject, frame.id)) { claims = []; changed = true; }
                    // Only the host can end the table. A guest frees the seat, or keeps it
                    // while a match is being played, and the roster and tableId stay.
                    else if (game.releaseSeat(subject) || game.vacate(subject, uuid())) changed = true;
                    else error = 'seat-held';
                } else if (frame.action === 'rematch' || frame.action === 'start-rematch') {
                    const force = frame.action === 'start-rematch';
                    const candidate = uuid();
                    if (force && !binding.canOpen ||
                        !game.requestRematch(subject, frame.id, candidate, now(), { ...nextGameMembership(scope, game), force })) {
                        error = 'rematch-unavailable';
                    } else {
                        if (game.view(subject, now()).id === candidate) nextMatch = candidate;
                        changed = true;
                    }
                } else {
                    const outcome = game.command(subject, frame, now());
                    changed ||= outcome.ok || outcome.changed === true;
                    if (!outcome.ok) error = outcome.reason;
                }
            }
            if (frame.action === 'sync' && !scope.synced) {
                const claim = claims.find(entry => entry.sid === subject && !entry.connected);
                if (claim && binding.gameGuest?.game === name &&
                    game?.hasGuestSeat(binding.gameGuest.match, binding.gameGuest.host, claims.length - 1)) {
                    claim.connected = true;
                    claim.until = Math.min(expiresAt, Math.max(claim.until, now() + CONNECTED_CLAIM_TTL));
                    changed = true;
                }
            }
            if (game?.mode === 'flex' && game.advanceAbsent(connectedPlayers(scope), now())) changed = true;
            if (game && !game.closed && queueArrivals(scope, game)) changed = true;
            if (changed) {
                if (game) {
                    await scheduleTableAlarm(expiresAt, claims);
                    await state.storage.put(key(scope), savedRecord(scope, game, expiresAt, claims, seq + 1));
                } else await state.storage.delete(key(scope));
                publish(scope, game, null, claims, seq + 1, nextMatch);
                // The registry may be a separate Durable Object. Renew only after the
                // match commits so a failed write does not extend guest access.
                if (!error && binding.gameGuest && seatOf(game, binding) && frame.action !== 'sync') {
                    try { await guestActivity(binding); } catch { /* Keep the existing idle deadline. */ }
                }
            } else if (!record?.expired) publish(scope, game, resume ? null : socket, claims, seq);
            if (frame.action === 'sync') {
                if (!scope.synced) socket.serializeAttachment({ ...socket.deserializeAttachment(), synced: true });
                // Watching is the watcher's only activity. A sync that shows the open
                // table renews the idle deadline; the registry still caps it at the
                // night deadline and the invite's expiry.
                const time = now();
                if (binding.gameGuest?.watch && game && !game.closed
                    && !(time - scope.watchActiveAt < WATCH_ACTIVITY_INTERVAL)) {
                    try {
                        await guestActivity(binding);
                        socket.serializeAttachment({ ...socket.deserializeAttachment(), watchActiveAt: time });
                    } catch { /* Keep the existing idle deadline. */ }
                }
            }
            if (error) send(socket, { t: 'match-error', reason: error });
        } catch {
            send(socket, { t: 'match-error', reason: 'storage-unavailable' });
        }
    }
    async function presenceChanged(scope) {
        const playerId = scope?.playerId ?? scope?.betaSid;
        if (!playerId) return;
        const record = await load(scope);
        if (!record || record.game.closed || !record.game.seat(playerId)) return;
        const membership = nextGameMembership(scope, record.game);
        const { connected } = membership;
        if (connected.has(playerId)) return;
        const nextMatch = startReadyRematch(record.game, membership);
        const advanced = record.game.mode === 'flex' && record.game.advanceAbsent(connected, now());
        if (nextMatch || advanced) {
            const seq = record.seq + 1;
            await state.storage.put(key(scope), savedRecord(scope, record.game, record.expiresAt, record.claims, seq));
            publish(scope, record.game, null, record.claims, seq, nextMatch);
        } else publish(scope, record.game, null, record.claims, record.seq);
    }
    function reconcile() {
        for (const ws of sockets()) {
            const scope = ws.deserializeAttachment(), binding = member(scope);
            if (!binding) close(ws, 4403, 'room membership ended');
            else if (scope.subjects?.some(subject => !binding.canSee(subject) &&
                !(scope.seat && binding.isPresent?.(subject) === false))) {
                const hidden = scope.hidden;
                try { ws.serializeAttachment({ ...scope, subjects: [], seat: null, ...(hidden ? { hidden } : {}) }); }
                catch { close(ws, 1011, 'match connection unavailable'); continue; }
                sendView(ws, scope, null, false, scope.seq ?? 0, null, undefined, hidden);
            }
        }
    }
    async function revoke(scope, subject, { voluntary = false } = {}) {
        // The write fence temporarily hides every member from socket admission.
        const bindings = voluntary && modes?.has('flex') ? roomBindings(scope) : null;
        bindings?.delete(subject);
        const pending = pendingRevocations.get(scope.ref) ?? new Set();
        pending.add(subject);
        pendingRevocations.set(scope.ref, pending);
        try {
            const record = await load(scope);
            const game = record?.game, occupied = !!game?.seat(subject);
            const claims = record?.claims.filter(claim => claim.sid !== subject) || [];
            const released = !!record && claims.length < record.claims.length;
            let remaining = null, nextMatch;
            if (occupied) {
                if (voluntary && game.yieldSeat(subject) || game.releaseSeat(subject)) {
                    remaining = game;
                    if (bindings && game.mode === 'flex') {
                        const membership = nextGameMembership(scope, game, bindings);
                        nextMatch = startReadyRematch(game, membership);
                        game.advanceAbsent(membership.connected, now());
                    }
                    await state.storage.put(key(scope), savedRecord(scope, game, record.expiresAt, claims, record.seq + 1));
                } else await state.storage.delete(key(scope));
            }
            if (!occupied && released) {
                remaining = game;
                await state.storage.put(key(scope), savedRecord(scope, game, record.expiresAt, claims, record.seq + 1));
            }
            pending.delete(subject);
            if (!pending.size) pendingRevocations.delete(scope.ref);
            if (occupied || released) publish(scope, remaining, null, claims, record.seq + 1, nextMatch);
            return true;
        } catch {
            for (const ws of sockets()) if (ws.deserializeAttachment()?.ref === scope.ref) close(ws, 1011, 'match storage unavailable');
            return false;
        }
    }
    async function maintain() {
        reconcile();
        const records = await state.storage.list({ prefix, limit: MATCH_CAP });
        for (const [storageKey, record] of records) {
            const scope = { room: record.room, ref: storageKey.slice(prefix.length) };
            if (record.expiresAt <= now()) {
                await expireTable(scope, record.seq ?? 0);
            } else {
                const game = restore(record[name]);
                const time = now(), claims = liveClaims(record.claims, time);
                await scheduleTableAlarm(record.expiresAt, claims, true);
                const expiredClaim = claims.length < (record.claims?.length || 0);
                const advanced = game.mode === 'flex' && game.advanceAbsent(connectedPlayers(scope), now());
                if (!game.expire(time) && !expiredClaim && !advanced) continue;
                await state.storage.put(storageKey, savedRecord(scope, game, record.expiresAt, claims, (record.seq ?? 0) + 1));
                publish(scope, game, null, claims, (record.seq ?? 0) + 1);
            }
        }
    }
    async function retireDisabled() {
        const records = await state.storage.list({ prefix, limit: MATCH_CAP });
        if (records.size) await state.storage.delete([...records.keys()]);
    }
    return { issue, upgrade, receive, reconcile, presenceChanged, revoke, maintain, retireDisabled, hasGuestSeat, guestTableId, watchTableId, guestNightEndsAt, resumeGuest, reserveGuestSeat, releaseGuestClaim, roomGrants };
}
