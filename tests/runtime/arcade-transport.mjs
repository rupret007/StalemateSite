import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { findDuelSolution } from '../../hangout-worker/arcade/games/turdomania-duel.js';
import { unpackRushRacer } from '../../hangout-worker/arcade/games/turdrush-race.js';
import { Miniflare, convertV4MiniflareOptions } from './durable-records/node_modules/miniflare/dist/src/index.js';
import { createArcadePreviewSite } from './arcade-preview-site.mjs';

const origin = 'https://local-fixture.invalid';
const serve = process.argv.includes('--serve');
const previewHost = serve && process.env.ARCADE_PREVIEW_HOST;
const fixtureSigningKey = previewHost ? randomBytes(32).toString('hex') : 'owned-arcade-fixture-hmac-not-for-deployment-2026';
const invite = serve ? process.env.ARCADE_PREVIEW_INVITATION : 'local-arcade-fixture-invitation-2026';
if (serve && (typeof invite !== 'string' || invite.length < 32)) {
    throw new Error('Set ARCADE_PREVIEW_INVITATION to a local-only value with at least 32 characters.');
}
const preview = 'local-arcade-fixture-preview-key-2026';
const nonce = randomBytes(16).toString('hex');
const room = '#game-2ca9e1x1be34a';
const openGameNight = process.argv.includes('--open-game-night');
const browserName = process.argv.find(arg => arg.startsWith('--browser='))?.slice(10) || '';
const guestBrowser = process.argv.find(arg => arg.startsWith('--guest-browser='))?.slice('--guest-browser='.length);
const browserMedia = process.argv.includes('--media');
const webJamShare = process.argv.includes('--webjam-share');
const siteGuest = process.argv.find(arg => arg.startsWith('--site-guest='))?.slice('--site-guest='.length);
const relay = process.argv.includes('--relay');
const flexGuestResume = process.argv.includes('--flex-guest-resume');
const roomGrants = process.argv.includes('--room-grants') || flexGuestResume;
const webJamChess = process.argv.find(arg => arg.startsWith('--webjam-chess='))?.slice('--webjam-chess='.length);
const webJamHostConfirm = process.argv.includes('--webjam-host-confirm');
assert.ok(!webJamHostConfirm || webJamChess && roomGrants, 'host confirmation needs private WebJam Chess');
assert.ok(webJamChess === undefined || browserName && ['stalemate', 'rad-dad'].includes(webJamChess),
    'choose a browser and a WebJam Chess brand');
const webJamSpades = process.argv.find(arg => arg.startsWith('--webjam-spades='))?.slice('--webjam-spades='.length);
assert.ok(webJamSpades === undefined || browserName && roomGrants && ['stalemate', 'rad-dad'].includes(webJamSpades),
    'choose --room-grants, a browser and a WebJam Spades brand');
const webJamGuest = process.argv.find(arg => arg.startsWith('--webjam-guest='))?.slice('--webjam-guest='.length);
const sameWebJamRoom = process.argv.includes('--same-webjam-room');
assert.ok(!sameWebJamRoom || webJamGuest, 'the same-room grant proof needs a browser guest');
assert.ok(webJamGuest === undefined || browserName && roomGrants && ['stalemate', 'rad-dad'].includes(webJamGuest),
    'choose --room-grants, a browser and a WebJam guest brand');
const rollback = process.argv.includes('--rollback');
const rollbackRef = process.argv.find(arg => arg.startsWith('--rollback-ref='))?.slice(15);
const mixedRef = process.argv.find(arg => arg.startsWith('--mixed-ref='))?.slice('--mixed-ref='.length);
assert.ok(!serve || !browserName && !rollback && !relay && !mixedRef, 'serve the private preview on its own');
assert.ok(!openGameNight || !serve && !browserName && !relay && !roomGrants && (!rollback || rollbackRef),
    'the open Game Night rehearsal needs an isolated native Worker');
const fixtureIce = { urls: [process.env.ARCADE_TEST_TURN_URL || 'turn:fixture.invalid:3478'],
    username: 'arcade-fixture', credential: 'arcade-local-turn-only' };
assert.ok(!webJamShare || browserName && !siteGuest && !relay && !mixedRef, 'the isolated WebJam share check needs one browser');
assert.ok(!browserMedia || browserName === 'chromium', 'the synthetic device media test uses Chromium');
assert.ok(process.env.ARCADE_BRICK_LATE_AIM !== '1' || browserMedia, 'the late Turdanoid aim check requires --browser=chromium --media');
assert.ok(['', 'chromium', 'webkit'].includes(browserName), 'choose --browser=chromium or --browser=webkit');
assert.ok(!relay || !browserName || browserMedia && process.env.ARCADE_TEST_TURN_URL, 'browser relay test needs --media and a local TURN URL');
assert.ok(!rollback || !browserName, 'the rollback rehearsal uses native workerd');
assert.ok(!rollbackRef || rollback && /^[a-f0-9]{40}$/.test(rollbackRef), 'use --rollback with an exact optional source revision');
assert.ok(mixedRef === undefined || browserName && !relay && /^[a-f0-9]{40}$/.test(mixedRef), 'use --mixed-ref with a browser and exact source revision');
assert.ok(guestBrowser === undefined || ['chromium', 'webkit'].includes(guestBrowser) && browserName && guestBrowser !== browserName &&
    !browserMedia && !relay && !mixedRef && !siteGuest && !webJamShare && !webJamChess && !webJamSpades && !webJamGuest,
    'use a different --guest-browser=chromium|webkit with the browser gameplay run');
const evidence = process.env.ARCADE_BROWSER_EVIDENCE ? resolve(process.env.ARCADE_BROWSER_EVIDENCE) : null;
const app = fileURLToPath(new URL('../../', import.meta.url));
const previewSite = (browserName || serve) ? createArcadePreviewSite(app) : null;
const assets = fileURLToPath(new URL('../../.beta-assets/', import.meta.url));
if (browserName && !mixedRef) {
    const chessAssets = await readdir(join(assets, 'play/assets/chess'));
    assert.ok(chessAssets.includes('GPL-3.0.txt'), 'the packaged Chess helpers include their license');
    assert.ok(!chessAssets.some(name => /chessground/i.test(name)), 'the protected board ships without Chessground');
}
const sharedSource = process.env.ARCADE_TEST_SOURCE ? resolve(process.env.ARCADE_TEST_SOURCE) : null;
const radDad = process.env.ARCADE_TEST_RAD_DAD ? resolve(process.env.ARCADE_TEST_RAD_DAD) : null;
const stalemateSite = process.env.ARCADE_TEST_STALEMATE ? resolve(process.env.ARCADE_TEST_STALEMATE) : null;
assert.equal(!!sharedSource, !!radDad, 'provide both arcade checkouts for the cross-site browser proof');
assert.ok(!stalemateSite || sharedSource, 'the exact Stalemate entrance also requires the shared and Rad Dad checkouts');
const radDadRoot = process.env.ARCADE_PREVIEW_RAD_DAD ? resolve(process.env.ARCADE_PREVIEW_RAD_DAD) : radDad;
const radDadPreview = radDadRoot && (browserName || serve) ? createArcadePreviewSite(radDadRoot, { radDad: true }) : null;
assert.ok(siteGuest === undefined || browserName && !mixedRef && !relay &&
    (siteGuest === 'stalemate' || siteGuest === 'rad-dad' && radDadPreview),
    'choose a browser and --site-guest=stalemate or --site-guest=rad-dad (requires ARCADE_PREVIEW_RAD_DAD)');
const previousAssets = new Map();
if (mixedRef) {
    const root = 'r/45662413410ed051/';
    const files = execFileSync('git', ['ls-tree', '-r', '--name-only', '-z', mixedRef, '--', root + 'entry-sites.mjs', root + 'lobby/'],
        { cwd: app, encoding: 'utf8' }).split('\0').filter(Boolean);
    // The old page, lazy game adapters and their imports must come from the
    // same revision to model a browser tab that was open before the update.
    for (const path of files) previousAssets.set('/' + path, execFileSync('git', ['show', mixedRef + ':' + path], { cwd: app }));
}
const directory = await mkdtemp(join(tmpdir(), 'game-night-arcade-'));
const arcadeCapabilities = {
    chess: 'arcadeChess', crapeights: 'arcadeCrapeights', turdrummy: 'arcadeTurdRummy', turdspades: 'arcadeTurdSpades',
    turdjack: 'arcadeTurdJack', turdtris: 'arcadeTurdtris', turdomania: 'arcadeTurdomania', turdrush: 'arcadeTurdRush',
    turdanoid: 'arcadeTurdanoid'
};
const betaManifest = await readFile(join(app, 'hangout-worker/wrangler.beta.toml'), 'utf8');
const arcadeFlags = Object.fromEntries(Object.keys(arcadeCapabilities).map(game => {
    const flag = 'HANGOUT_ARCADE_' + game.toUpperCase();
    const value = betaManifest.match(new RegExp(`^${flag} = "([01])"$`, 'm'))?.[1];
    assert.equal(value, '1', `${game} is enabled in the protected build`);
    return [flag, value];
}));
const arcadePrefix = game => game === 'chess' ? '/beta/arcade' : '/beta/arcade-' + game;
let mf, runtime;
let heldMint;

function observe(socket) {
    const frames = [];
    let ended, receive;
    socket.addEventListener('message', event => { frames.push(JSON.parse(event.data)); receive?.(); });
    socket.addEventListener('close', event => { ended = event.code; receive?.(); });
    socket.accept();
    return {
        socket, frames,
        send: value => socket.send(JSON.stringify(value)),
        wait: (predicate, label, start = 0) => new Promise((resolve, reject) => {
            const timer = setTimeout(() => { receive = null; reject(Error('Missing ' + label + ' ' +
                JSON.stringify(frames.slice(-4).map(({ t, reason, text }) => ({ t, reason, text }))))); }, 6000);
            receive = () => {
                const found = frames.slice(start).find(predicate);
                if (found || ended) { clearTimeout(timer); receive = null; found ? resolve(found) : reject(Error('Socket ended: ' + ended)); }
            };
            receive();
        })
    };
}
const base = (cookie = '', ip = '192.0.2.11') => ({ Origin: origin, 'X-Fixture-Nonce': nonce, 'CF-Connecting-IP': ip,
    ...(cookie ? { Cookie: cookie } : {}) });
const call = (path, cookie, payload, ip) => mf.dispatchFetch(origin + path, {
    headers: { ...base(cookie, ip), 'Content-Type': 'application/json' }, method: 'POST', body: JSON.stringify(payload)
});
const reportQueueControl = payload => mf.dispatchFetch(origin + '/_fixture/game-night-reports', {
    headers: { 'X-Fixture-Nonce': nonce, 'Content-Type': 'application/json' }, method: 'POST', body: JSON.stringify(payload)
});
async function guest(nick, entrySource, ip) {
    const unlocked = openGameNight
        ? await call('/beta/demo/enter', '', {}, ip)
        : await call('/beta/unlock', '', { key: invite }, ip);
    assert.equal(unlocked.status, 200, await unlocked.clone().text());
    const cookie = unlocked.headers.get('Set-Cookie').split(';')[0];
    await unlocked.body?.cancel();
    return connectGuest(nick, entrySource, ip, cookie);
}
async function verifyOpenGameNight(reloadWorker) {
    const white = await guest('OpenWhite', 'stalemate', '192.0.2.11');
    const black = await guest('OpenBlack', 'rad-dad', '192.0.2.12');
    assert.equal(white.features.gameNight, 1);
    assert.equal(black.features.gameNight, 1);
    assert.equal(black.features.gameGuestInvites, undefined);

    white.lobby.send({ t: 'cmd', name: 'gameopen', args: [room], ch: '#stalemate' });
    const { ch } = await white.lobby.wait(frame => frame.t === 'join' && frame.ch.name === room, 'open Game Night room');
    assert.equal(ch.kind, 'game');
    const opened = await white.lobby.wait(frame => frame.t === 'game-room-open', 'host can start Game Night from the room picker');
    assert.deepEqual([opened.ok, opened.ref], [true, ch.keepRef]);
    const blocked = await call('/beta/arcade-ticket', black.cookie, { actor: black.id, room, ref: ch.keepRef });
    assert.equal(blocked.status, 403, 'a lobby guest still needs to join the actual room before getting a ticket');
    await blocked.body?.cancel();
    const listed = await black.lobby.wait(frame => frame.t === 'list' && frame.rooms.some(entry => entry.name === room), 'open Game Night in the directory');
    const directoryRoom = listed.rooms.find(entry => entry.name === room);
    assert.deepEqual([directoryRoom.kind, directoryRoom.locked, directoryRoom.key], ['game', false, false]);
    black.lobby.send({ t: 'cmd', name: 'join', args: [room], ch: '#stalemate' });
    await black.lobby.wait(frame => frame.t === 'join' && frame.ch.name === room, 'second open guest joins the room');
    assert.equal(ch.openAdmission, true);
    const reportId = 'm0person' + randomBytes(16).toString('hex');
    black.lobby.send({ t: 'report', id: reportId, ch: room, roomInstance: ch.keepRef,
        peer: white.id, reason: 'media', note: 'Local Game Night participant report' });
    const report = await black.lobby.wait(frame => frame.t === 'report-status' && frame.id === reportId, 'open room participant report');
    assert.equal(report.submitted, true, report.text);

    const whiteTicket = await grant(white, ch.keepRef);
    const borrowed = await upgrade(black.cookie, whiteTicket);
    assert.equal(borrowed.status, 403, 'a match ticket is still bound to its issuing session');
    await borrowed.body?.cancel();
    const first = await upgrade(white.cookie, whiteTicket);
    const second = await upgrade(black.cookie, await grant(black, ch.keepRef));
    assert.equal(first.status, 101);
    assert.equal(second.status, 101);
    const a = observe(first.webSocket);
    const b = observe(second.webSocket);
    await a.wait(frame => frame.t === 'match-ready', 'first open match socket');
    await b.wait(frame => frame.t === 'match-ready', 'second open match socket');
    a.send({ version: 1, action: 'open' });
    const waiting = await b.wait(frame => frame.t === 'match-state' && frame.state?.waiting, 'second visitor sees the open match');
    b.send({ version: 1, action: 'join', id: waiting.state.id });
    const started = await a.wait(frame => frame.t === 'match-state' && frame.state?.match, 'both guests seated');
    a.send({ version: 1, action: 'move', id: started.state.id, revision: 0, move: 'e2e4' });
    await b.wait(frame => frame.state?.match?.moves?.[0] === 'e2e4', 'second brand sees the same move');

    for (const game of Object.keys(arcadeFlags).map(flag => flag.slice('HANGOUT_ARCADE_'.length).toLowerCase())) {
        if (game !== 'chess') await grant(white, ch.keepRef, arcadePrefix(game) + '-ticket');
    }
    const calls = await Promise.all([white, black].map(async player => {
        const path = '/beta/game-night-media';
        const response = await upgrade(player.cookie, await grant(player, ch.keepRef, path + '-ticket'), path);
        assert.equal(response.status, 101);
        const call = observe(response.webSocket);
        await call.wait(frame => frame.t === 'media-ready', 'open room call');
        call.send({ version: 1, action: 'join' });
        const joined = await call.wait(frame => frame.t === 'media-room', 'tracks initially off');
        assert.deepEqual(joined.tracks, { audio: false, video: false });
        return call;
    }));
    calls[0].send({ version: 1, action: 'tracks', audio: true, video: false });
    await calls[1].wait(frame => frame.peers?.some(peer => peer.id === white.id && peer.audio), 'open room mic consent');
    const [hostCall, guestCall] = calls;
    hostCall.send({ version: 1, action: 'camera-policy', on: true });
    await guestCall.wait(frame => frame.cameraAllowed === true, 'host allows camera choice');
    guestCall.send({ version: 1, action: 'tracks', audio: false, video: true, adult18: false });
    await guestCall.wait(frame => frame.t === 'media-error' && frame.reason === 'tracks-unavailable', 'age confirmation is required');
    guestCall.send({ version: 1, action: 'tracks', audio: false, video: true, adult18: true });
    await hostCall.wait(frame => frame.peers?.some(peer => peer.id === black.id && peer.video), 'adult guest enables their camera');

    const mediaPath = '/beta/game-night-media';
    const priorGameTicket = await grant(black, ch.keepRef);
    const priorCallTicket = await grant(black, ch.keepRef, mediaPath + '-ticket');
    white.lobby.send({ t: 'cmd', name: 'ban', args: ['OpenBlack', 'Local moderation test'], ch: room,
        roomInstance: ch.keepRef, personContext: 1, personPeer: black.id });
    await black.lobby.wait(frame => frame.t === 'kicked' && frame.ch === room, 'room ban applied');
    await Promise.all([
        assert.rejects(b.wait(() => false, 'room ban closes the match'), /Socket ended: 4403/),
        assert.rejects(guestCall.wait(() => false, 'room ban closes the call'), /Socket ended: 4403/)
    ]);
    for (const response of [
        await upgrade(black.cookie, priorGameTicket),
        await upgrade(black.cookie, priorCallTicket, mediaPath),
        await call('/beta/arcade-ticket', black.cookie, { actor: black.id, room, ref: ch.keepRef }),
        await call(mediaPath + '-ticket', black.cookie, { actor: black.id, room, ref: ch.keepRef })
    ]) {
        assert.equal(response.status, 403);
        await response.body?.cancel();
    }
    black.lobby.send({ t: 'cmd', name: 'join', args: [room], ch: '#stalemate' });
    await black.lobby.wait(frame => frame.t === 'notice' && frame.kind === 'error' &&
        frame.text === `You're banned from ${room}.`, 'room ban prevents a directory rejoin');
    console.log('Passed public Game Night opt-in: unlocked directory join, all nine game tickets, shared Chess, call and camera consent, and room ban revokes both live connections.');
    if (!reloadWorker) {
        for (const socket of [a.socket, hostCall.socket, white.lobby.socket, black.lobby.socket])
            socket.close(1000, 'fixture complete');
        return;
    }

    const liveTicket = await grant(white, ch.keepRef);
    const disabled = Object.fromEntries(Object.keys(arcadeFlags).map(flag => [flag, '0']));
    await reloadWorker({ ...disabled, HANGOUT_OPEN_GAME_NIGHT: '0' }, rollbackRef);
    const returningHost = await connectGuest('OpenWhite', 'stalemate', '192.0.2.11', white.cookie, white.dev);
    const returningGuest = await connectGuest('OpenBlack', 'rad-dad', '192.0.2.12', black.cookie, black.dev);
    assert.equal(returningHost.features.gameNight, undefined);
    assert.equal(returningHost.features.openRooms, 1);
    returningHost.lobby.send({ t: 'cmd', name: 'join', args: [room], ch: '#stalemate', roomInstance: ch.keepRef });
    const { ch: restored } = await returningHost.lobby.wait(frame => frame.t === 'join' && frame.ch.name === room, 'open chat room after rollback');
    assert.deepEqual([restored.keepRef, restored.kind, restored.openAdmission], [ch.keepRef, 'chat', true]);
    returningGuest.lobby.send({ t: 'cmd', name: 'join', args: [room], ch: '#stalemate' });
    await returningGuest.lobby.wait(frame => frame.t === 'notice' && frame.kind === 'error' &&
        frame.text === `You're banned from ${room}.`, 'room ban survives rollback');
    const obsolete = await upgrade(white.cookie, liveTicket);
    assert.equal(obsolete.status, 404, 'rollback removes the game endpoint and disables unused tickets');
    await obsolete.body?.cancel();
    console.log(`Passed public rollback to source ${rollbackRef} on the same storage with an active game: guest sessions, open room, and existing ban preserved.`);
}
async function connectGuest(nick, entrySource, ip, cookie, dev) {
    const url = new URL(origin + '/lobby');
    url.searchParams.set('preview', preview);
    url.searchParams.set('device-in-hello', '1');
    if (dev) url.searchParams.set('dev', dev);
    const connected = await mf.dispatchFetch(url, { headers: { ...base(cookie, ip), Upgrade: 'websocket' } });
    assert.equal(connected.status, 101);
    const lobby = observe(connected.webSocket);
    const hello = await lobby.wait(frame => frame.t === 'hello', 'lobby hello');
    lobby.send({ t: 'hello', nick, age13: true, entrySource });
    const { id } = await lobby.wait(frame => frame.t === 'welcome', 'lobby identity');
    await lobby.wait(frame => frame.t === 'join' && frame.ch.name === '#stalemate', 'lobby admission');
    return { lobby, cookie, id, dev: hello.deviceToken || dev, features: hello.features };
}
async function grant(guest, ref, path = '/beta/arcade-ticket') {
    const ticket = await call(path, guest.cookie, { actor: guest.id, room, ref });
    assert.equal(ticket.status, 200, await ticket.clone().text());
    return ticket.json();
}
function upgrade(cookie, { protocol, ticket }, path = '/beta/arcade-match') {
    return mf.dispatchFetch(origin + path, { headers: { ...base(cookie), Upgrade: 'websocket',
        'Sec-WebSocket-Protocol': `${protocol}, ${ticket}` } });
}
const pause = () => new Promise(resolve => setTimeout(resolve, 600));

async function verifyRoomGrants() {
    const host = await guest('FixtureHost', webJamGuest || 'stalemate', '192.0.2.11');
    const targetRoom = sameWebJamRoom ? '#jam-grant-fixture' : room;
    host.lobby.send({ t: 'cmd', name: 'join', args: [targetRoom], ch: '#stalemate' });
    const { ch } = await host.lobby.wait(frame => frame.t === 'join' && frame.ch.name === targetRoom, 'private game room');
    const scope = { actor: host.id, room: targetRoom, ref: ch.keepRef };
    const ticketResponse = await call('/beta/arcade-ticket', host.cookie, scope);
    assert.equal(ticketResponse.status, 200, 'host can open Chess in the exact room');
    const response = await upgrade(host.cookie, await ticketResponse.json());
    assert.equal(response.status, 101);
    const match = observe(response.webSocket);
    await match.wait(frame => frame.t === 'match-ready', 'host match upgrade');
    match.send({ version: 1, action: 'open', ...(flexGuestResume ? { mode: 'flex' } : {}) });
    const { state } = await match.wait(frame => frame.state?.waiting, 'open Chess table');
    const value = () => randomBytes(32).toString('base64url');
    const path = '/beta/game-night/room-grant';
    const register = values => call(path + '/register', host.cookie, { ...scope,
        game: 'chess', match: state.id, hashes: values.map(secret => createHash('sha256').update(secret).digest('hex')) });
    const redeem = (secret, attempt, cookie = '', ip = '192.0.2.12') => call(path + '/redeem', cookie,
        { value: secret, attempt, age13: true }, ip);

    if (!webJamGuest) {
        const expiring = value();
        const expiry = await register([expiring]);
        assert.equal(expiry.status, 200, await expiry.clone().text());
        const { until } = await expiry.json();
        await match.wait(frame => frame.state?.waiting && !frame.state.hasOpenSeat, 'reserved seat');
        const reservedAt = match.frames.length;
        await new Promise(resolve => setTimeout(resolve, Math.max(0, until - Date.now()) + 50));
        await match.wait(frame => frame.state?.id === state.id && frame.state.waiting && frame.state.hasOpenSeat,
            'alarm reopens the seat before any client command', reservedAt);
        assert.equal((await redeem(expiring, value())).status, 410);
        console.log('PASS expired grant leaves the original table waiting with its seat available.');
    }

    const seated = value(), standby = value(), attempt = value();
    const registered = await register([seated, standby]);
    assert.equal(registered.status, 200, await registered.clone().text());
    const { granted, standby: waiting } = await registered.json();
    assert.deepEqual([granted, waiting], [1, 1]);

    if (webJamGuest) {
        if (sameWebJamRoom) {
            assert.equal((await redeem(seated, value(), host.cookie)).status, 403, 'the WebJam host cannot consume the guest seat');
            const desktop = 'webjam://join?v=1#k=abcdef0123';
            host.lobby.send({ t: 'cmd', name: 'jamlink', args: [desktop], ch: targetRoom });
            await host.lobby.wait(frame => frame.t === 'chan' && frame.ch.jam?.desktop === desktop, 'host audio invite remains in room');
        }
        try { await verifyWebJamGuestBrowser(match, state.id, seated, standby, value(), targetRoom, host.lobby); }
        finally {
            match.socket.close(1000, 'fixture complete');
            host.lobby.socket.close(1000, 'fixture complete');
        }
        return;
    }

    assert.equal((await redeem(seated, value(), host.cookie)).status, 403);
    console.log('PASS a host receives 403 and the guest can still use the grant.');

    const accepted = await redeem(seated, attempt);
    assert.equal(accepted.status, 200, await accepted.clone().text());
    const cookie = accepted.headers.get('Set-Cookie')?.split(';')[0];
    assert.ok(cookie, 'a scoped guest cookie is issued');
    const retry = await redeem(seated, attempt);
    assert.equal(retry.status, 200);
    assert.ok(retry.headers.get('Set-Cookie')?.split(';')[0] === cookie, 'retry recovers the same guest session');
    assert.equal((await redeem(seated, value(), '', '192.0.2.13')).status, 410);
    console.log('PASS reuse from a different attempt receives 410 and the original attempt can recover.');

    const scoped = '?game-guest=1';
    const lobbyUrl = new URL(origin + '/lobby' + scoped);
    lobbyUrl.searchParams.set('preview', preview);
    lobbyUrl.searchParams.set('game-room', ch.keepRef);
    const admitted = await mf.dispatchFetch(lobbyUrl, { headers: { ...base(cookie, '192.0.2.12'), Upgrade: 'websocket' } });
    assert.equal(admitted.status, 101);
    const guestLobby = observe(admitted.webSocket);
    await guestLobby.wait(frame => frame.t === 'hello', 'scoped guest hello');
    guestLobby.send({ t: 'hello', age13: true });
    const { id } = await guestLobby.wait(frame => frame.t === 'welcome', 'scoped guest identity');
    await guestLobby.wait(frame => frame.t === 'join' && frame.ch.name === room, 'scoped guest room');
    const ticket = await call('/beta/arcade-ticket' + scoped, cookie, { actor: id, room, ref: ch.keepRef }, '192.0.2.12');
    assert.equal(ticket.status, 200, await ticket.clone().text());
    const guestResponse = await upgrade(cookie, await ticket.json(), '/beta/arcade-match' + scoped);
    assert.equal(guestResponse.status, 101);
    const guestMatch = observe(guestResponse.webSocket);
    await guestMatch.wait(frame => frame.t === 'match-ready', 'scoped guest match upgrade');
    guestMatch.send({ version: 1, action: 'join', id: state.id, seat: 'next' });
    await guestMatch.wait(frame => frame.state?.id === state.id && frame.state.seat === 'b' && frame.state.match,
        'scoped guest takes the reserved seat');

    const excess = await redeem(standby, value(), '', '192.0.2.13');
    assert.equal(excess.status, 409);
    assert.equal((await excess.json()).tableFull, true);
    assert.ok(!excess.headers.has('Set-Cookie'));
    console.log('PASS the standby guest receives 409 after the granted guest joins the exact table.');
    if (flexGuestResume) {
        const departedAt = guestMatch.frames.length;
        host.lobby.send({ t: 'cmd', name: 'part', args: [room], ch: room });
        const covered = await guestMatch.wait(frame => frame.state?.seat === 'b' && frame.state.match?.computerSeats?.includes('w'),
            'scoped guest sees computer take the original host’s seat', departedAt);
        assert.equal(covered.state.id, state.id);
        assert.equal(covered.state.match.moves.length, 1);
        guestMatch.socket.close(1000, 'fixture refresh');
        guestLobby.socket.close(1000, 'fixture refresh');
        await pause();

        const reloaded = await mf.dispatchFetch(lobbyUrl, { headers: { ...base(cookie, '192.0.2.12'), Upgrade: 'websocket' } });
        assert.equal(reloaded.status, 101);
        const lobby = observe(reloaded.webSocket);
        await lobby.wait(frame => frame.t === 'hello', 'returning guest hello');
        lobby.send({ t: 'hello', age13: true });
        const { id: returning } = await lobby.wait(frame => frame.t === 'welcome', 'returning guest identity');
        await lobby.wait(frame => frame.t === 'join' && frame.ch.name === room, 'returning guest admitted without the original host');
        const nextTicket = await call('/beta/arcade-ticket' + scoped, cookie, { actor: returning, room, ref: ch.keepRef }, '192.0.2.12');
        assert.equal(nextTicket.status, 200, await nextTicket.clone().text());
        const nextResponse = await upgrade(cookie, await nextTicket.json(), '/beta/arcade-match' + scoped);
        assert.equal(nextResponse.status, 101);
        const joined = observe(nextResponse.webSocket);
        await joined.wait(frame => frame.t === 'match-ready', 'returning guest match upgrade');
        joined.send({ version: 1, action: 'sync' });
        const resumed = await joined.wait(frame => frame.state?.seat === 'b' && frame.state?.match, 'returning guest gets the same seat');
        assert.equal(resumed.state.id, state.id);
        assert.equal(resumed.state.tableId, state.tableId);
        joined.send({ version: 1, action: 'move', id: state.id, revision: resumed.state.match.revision, move: 'e7e6' });
        await joined.wait(frame => frame.state?.match?.moves?.[1] === 'e7e6' && frame.state.match.moves.length === 3,
            'returning guest moves and computer replies in the existing game');
        joined.socket.close(1000, 'fixture complete');
        lobby.socket.close(1000, 'fixture complete');
        match.socket.close(1000, 'fixture complete');
        host.lobby.socket.close(1000, 'fixture complete');
        console.log('PASS scoped guest rejoins the same Chess seat after the original host leaves and continues with computer cover.');
        return;
    }
    for (const session of [guestMatch, guestLobby, match, host.lobby]) session.socket.close(1000, 'fixture complete');
}

async function verifyFourSpadesGrants() {
    const host = await guest('SpadesHost', webJamSpades, '192.0.2.11');
    host.lobby.send({ t: 'cmd', name: 'join', args: [room], ch: '#stalemate' });
    const { ch } = await host.lobby.wait(frame => frame.t === 'join' && frame.ch.name === room, 'private Spades room');
    const response = await upgrade(host.cookie, await grant(host, ch.keepRef, '/beta/arcade-turdspades-ticket'), '/beta/arcade-turdspades-match');
    assert.equal(response.status, 101);
    const match = observe(response.webSocket);
    await match.wait(frame => frame.t === 'match-ready', 'Spades host match upgrade');
    match.send({ version: 1, action: 'open' });
    const { state } = await match.wait(frame => frame.state?.waiting, 'open four-player Spades table');
    const values = Array.from({ length: 4 }, () => randomBytes(32).toString('base64url'));
    const registered = await call('/beta/game-night/room-grant/register', host.cookie, {
        actor: host.id, room, ref: ch.keepRef, game: 'turdspades', match: state.id,
        hashes: values.map(value => createHash('sha256').update(value).digest('hex'))
    });
    assert.equal(registered.status, 200);
    const { granted, standby } = await registered.json();
    assert.deepEqual([granted, standby], [3, 1]);

    const { chromium, webkit } = await import('playwright');
    const { expect } = await import('@playwright/test');
    const browser = await (browserName === 'chromium' ? chromium : webkit).launch();
    const browserOrigin = (await mf.ready).origin;
    const hands = [];
    async function open(value) {
        const context = await browser.newContext({
            viewport: { width: 390, height: 844 }, hasTouch: true, ignoreHTTPSErrors: true
        });
        const page = await context.newPage();
        const url = new URL('/beta/game-night/webjam-guest', browserOrigin);
        url.hash = new URLSearchParams({ grant: value }).toString();
        try { await page.goto(url.href); }
        catch { throw new Error('Synthetic Spades invitation could not open'); }
        const button = page.getByRole('button', { name: 'Join game', exact: true });
        await expect(button).toBeVisible();
        assert.equal((await context.cookies()).length, 0);
        assert.equal(new URL(page.url()).hash, '');
        return { page, button };
    }

    try {
        const players = [];
        for (const [index, seat] of ['West', 'North', 'East'].entries()) {
            const { page, button } = await open(values[index]);
            players.push(page);
            await button.tap();
            if (index < 2) await expect(page.locator('[data-spades-status]')).toContainText(`You’re ${seat}`);
        }
        for (const [index, page] of players.entries()) {
            const cards = page.locator('[data-spades-card]');
            await expect(cards).toHaveCount(13);
            await expect(page.locator('[data-spades-trick]')).toContainText(`${['West', 'North', 'East'][index]} (you)`);
            hands.push(...await cards.evaluateAll(nodes => nodes.map(node => node.dataset.spadesCard)));
        }
        const deal = await match.wait(frame => frame.state?.match?.phase === 'bid', 'host receives the four-player deal');
        assert.equal(deal.state.id, state.id);
        assert.equal(new Set([...deal.state.match.hand.map(card => String(card.id)), ...hands]).size, 52);

        const [west] = players;
        const originalHand = await west.locator('[data-spades-card]').evaluateAll(nodes => nodes.map(node => node.dataset.spadesCard));
        await west.context().clearCookies();
        const resumed = west.waitForResponse(reply => new URL(reply.url()).pathname === '/beta/game-night/invitation/resume');
        await west.reload();
        assert.equal((await resumed).status(), 200);
        const westCards = west.locator('[data-spades-card]');
        await expect(westCards).toHaveCount(13);
        assert.deepEqual(await westCards.evaluateAll(nodes => nodes.map(node => node.dataset.spadesCard)), originalHand);
        await expect(west.getByRole('button', { name: 'Bid for me', exact: true })).toBeInViewport();
        await west.getByRole('button', { name: 'Bid for me', exact: true }).tap();
        const bid = await match.wait(frame => frame.state?.id === state.id && frame.state.match?.bids.west !== null
            && frame.state.match?.turn === 'north', 'host confirms West bid');
        assert.ok(Number.isInteger(bid.state.match.bids.west));

        const extra = await open(values[3]);
        await extra.button.tap();
        await expect(extra.page.locator('[data-guest-status]')).toContainText('This table is full.');
        assert.equal((await extra.page.context().cookies()).length, 0);
        await expect(extra.button).toBeHidden();
        console.log(`PASS ${webJamSpades} ${browserName} four-player Spades: three private hands, same-seat pass recovery, confirmed bid and standby refusal.`);
    } finally {
        await browser.close();
        match.socket.close(1000, 'fixture complete');
        host.lobby.socket.close(1000, 'fixture complete');
    }
}

async function verifyWebJamGuestBrowser(match, matchId, seated, standby, unavailable, targetRoom, hostLobby) {
    const { chromium, webkit } = await import('playwright');
    const { expect } = await import('@playwright/test');
    const browserOrigin = (await mf.ready).origin;
    const browser = await { chromium, webkit }[browserName].launch();
    const entryPath = '/beta/game-night/webjam-guest';
    const redeemPath = '/beta/game-night/room-grant/redeem';
    if (evidence) await mkdir(evidence, { recursive: true });
    const capture = async (page, step) => {
        if (evidence) await page.screenshot({ path: join(evidence, webJamGuest + '-' + browserName + '-' + step + '.png') });
    };
    const open = async (value, phone = true, admitted = false) => {
        const context = await browser.newContext({ ignoreHTTPSErrors: true, hasTouch: phone, reducedMotion: 'reduce',
            viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
        const page = await context.newPage();
        let originalRoom;
        if (admitted) {
            const response = await context.request.post(browserOrigin + '/beta/unlock', {
                headers: { Origin: browserOrigin }, data: { key: invite }
            });
            assert.equal(response.status(), 200, 'the fixture guest already has community access');
            await response.dispose();
            await page.goto(browserOrigin + '/r/45662413410ed051/lobby/');
            await page.getByLabel('Your nick').fill(phone ? 'ReturnPhone' : 'ReturnDesktop');
            await page.locator('[data-enter]').click();
            await expect(page.locator('[data-connection]')).toHaveText('Connected');
            if (phone) await page.locator('.phonetabs [data-show="rooms"]').tap();
            // Give both guests the same display words to exercise private room name collisions.
            await page.evaluate(() => { Math.random = () => 0; });
            await page.locator('[data-start="jam"]').click();
            await expect(page.locator('[data-jam]')).toBeVisible();
            originalRoom = await page.evaluate(() => window.__lobby.active);
            assert.ok(/^#jam-/.test(originalRoom), 'fixture begins in a WebJam room');
        }
        try { await page.goto(browserOrigin + entryPath + '#grant=' + value); }
        catch { throw new Error('Could not open the synthetic WebJam handoff'); }
        await expect(page.getByRole('button', { name: 'Join game' })).toBeVisible();
        assert.equal(new URL(page.url()).hash, '', 'the grant is scrubbed before confirmation');
        return { page, originalRoom };
    };

    try {
        const { page } = await open(seated);
        const attempts = [];
        page.on('request', request => {
            if (new URL(request.url()).pathname === redeemPath) attempts.push(request.postDataJSON().attempt);
        });
        await page.reload();
        const joinGame = page.getByRole('button', { name: 'Join game' });
        await expect(joinGame).toBeVisible();
        await expect(page.getByRole('textbox')).toHaveCount(0);
        assert.equal(attempts.length, 0, 'loading and refreshing require an explicit join');
        assert.equal((await page.context().cookies()).length, 0, 'no access before consent');
        await capture(page, 'join');
        const interruptedCount = sameWebJamRoom ? 2 : 1;
        const interruptedStatuses = [];
        await page.route(url => url.pathname === redeemPath, async route => {
            const response = await route.fetch();
            interruptedStatuses.push(response.status());
            await response.dispose();
            if (sameWebJamRoom) await route.fulfill({ status: 200, contentType: 'application/json', body: '{' });
            else await route.abort();
        }, { times: interruptedCount });
        await joinGame.tap();
        if (sameWebJamRoom) {
            await expect(page.locator('[data-guest-status]')).toHaveText('Couldn’t join just now. Try again.');
            await expect(joinGame).toBeEnabled();
            await capture(page, 'interrupted');
            await page.context().clearCookies();
            await page.reload({ waitUntil: 'commit' });
        }
        await expect(page.locator('[data-chess-status]')).toContainText('You’re Black');
        if (sameWebJamRoom) {
            assert.ok(await page.evaluate(roomName => {
                const { active, chans } = window.__lobby;
                return active === roomName && chans.get(roomName)?.jam === null && chans.size === 1;
            }, targetRoom), 'scoped guest opens only the original room without its audio invitation');
            await expect(page.locator('[data-jam]')).toBeHidden();
            const offGame = await page.evaluate(async () =>
                (await fetch('/beta/arcade-turdtris-ticket?game-guest=1', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
                })).status);
            assert.equal(offGame, 403, 'the grant cannot open a different game');
        }
        assert.deepEqual(interruptedStatuses, Array(interruptedCount).fill(200), 'the server accepted before the reply was interrupted');
        assert.equal(attempts.length, interruptedCount + 1, 'automatic recovery tries at most once');
        assert.equal(new Set(attempts).size, 1, 'recovery uses the original consent attempt');
        assert.ok(await page.evaluate(() => !history.state?.webJamGameNightInvite), 'the seated page has no grant in history state');
        await match.wait(frame => frame.state?.id === matchId && frame.state?.match, 'WebJam guest enters the exact Chess match');
        match.send({ version: 1, action: 'move', id: matchId, revision: 0, move: 'e2e4' });
        await expect(page.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
        for (const square of ['d7', 'd5']) {
            const target = page.locator('[data-square="' + square + '"]');
            await target.scrollIntoViewIfNeeded();
            const box = await target.boundingBox();
            assert.ok(box && box.width > 22 && box.height > 22, 'the phone square is tappable');
            await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
        }
        await match.wait(frame => frame.state?.match?.moves?.[1] === 'd7d5', 'WebJam guest confirms the first move');
        assert.equal((await page.context().request.get(browserOrigin + '/beta/state')).status(), 401, 'guest access stays scoped');
        if (sameWebJamRoom) {
            const update = 'webjam://join?v=1#k=def0123456';
            const projection = await page.evaluateHandle(roomName => {
                const outcome = { received: false, redacted: false };
                const socket = window.__lobby.ws;
                const read = event => {
                    const frame = JSON.parse(event.data);
                    if (frame.t === 'chan' && frame.ch.name === roomName) {
                        socket.removeEventListener('message', read);
                        outcome.received = true;
                        outcome.redacted = frame.ch.jam === null;
                    }
                };
                socket.addEventListener('message', read, { signal: AbortSignal.timeout(5000) });
                return outcome;
            }, targetRoom);
            hostLobby.send({ t: 'cmd', name: 'jamlink', args: [update], ch: targetRoom });
            await hostLobby.wait(frame => frame.t === 'chan' && frame.ch.jam?.desktop === update, 'host receives the updated audio invite');
            await expect.poll(() => projection.evaluate(outcome => outcome)).toEqual({ received: true, redacted: true });
            await projection.dispose();
            await expect(page.locator('[data-jam]')).toBeHidden();
        }
        await capture(page, 'first-move');
        const resume = page.waitForResponse(response => new URL(response.url()).pathname === '/beta/game-night/invitation/resume');
        await page.context().clearCookies();
        await page.reload();
        assert.equal((await resume).status(), 200);
        await expect(page.getByRole('button', { name: 'd5, Black pawn' })).toBeVisible();
        assert.equal(attempts.length, interruptedCount + 1, 'the table pass restores the board without redeeming a grant again');
        await capture(page, 'seat-restored');

        const { page: waiting } = await open(standby, false);
        await waiting.getByRole('button', { name: 'Join game' }).click();
        await expect(waiting.locator('[data-guest-status]')).toHaveText(/This table is full/);
        await expect(waiting.getByRole('heading')).toBeFocused();
        await expect(waiting.getByRole('heading')).toHaveAccessibleDescription(/This table is full/);
        await expect(waiting.getByRole('button', { name: 'Join game' })).toBeHidden();
        assert.equal((await waiting.context().cookies()).length, 0, 'standby receives no access');
        await capture(waiting, 'standby');

        const { page: stale } = await open(unavailable, false);
        await stale.getByRole('button', { name: 'Join game' }).click();
        await expect(stale.locator('[data-guest-status]')).toHaveText('This invite is no longer available. Ask your host for a new one.');
        await expect(stale.getByRole('heading')).toBeFocused();
        await expect(stale.getByRole('heading')).toHaveAccessibleDescription('This invite is no longer available. Ask your host for a new one.');
        await expect(stale.getByRole('button', { name: 'Join game' })).toBeHidden();
        assert.equal((await stale.context().cookies()).length, 0, 'expired grant receives no access');
        await expect(stale.getByRole('link', { name: 'Return to room' })).toHaveCount(0);
        await capture(stale, 'expired');

        const originalRooms = new Set();
        for (const [value, step] of [[standby, 'standby'], [unavailable, 'expired']]) {
            const { page: member, originalRoom } = await open(value, step === 'expired', true);
            assert.match(originalRoom, /^#jam-happy-tree-[bdghjqvwxz]{10}$/, 'Jam keeps the requested room words and an opaque suffix');
            assert.ok(!originalRooms.has(originalRoom), 'each guest opens a distinct private room');
            originalRooms.add(originalRoom);
            const back = member.getByRole('link', { name: 'Return to room' });
            await expect(back).toBeHidden();
            await member.getByRole('button', { name: 'Join game' }).click();
            await expect(back).toBeVisible();
            await expect(back).toHaveAttribute('href', '/r/45662413410ed051/lobby/?webjam-return=1');
            assert.ok((await back.boundingBox()).height >= 44, 'the return action is phone sized');
            await capture(member, 'member-' + step);
            await back.click();
            await expect(member.locator('[data-connection]')).toHaveText('Connected');
            await expect.poll(() => member.evaluate(room => window.__lobby.active === room, originalRoom),
                { message: 'one Return action reopens the same WebJam room' }).toBe(true);
            if (!await member.locator('[data-jam]').isVisible()) {
                await member.locator('.phonetabs [data-show="rooms"]').tap();
            }
            await expect(member.locator('[data-jam]')).toBeVisible();
        }
        console.log('PASS synthetic WebJam handoff: consent, recovery, exact seat, first move, and room return after full or expired offers.');
    } finally {
        await browser.close();
    }
}

async function verifyWebJamChess() {
    const { chromium, webkit } = await import('playwright');
    const { expect } = await import('@playwright/test');
    const browserOrigin = (await mf.ready).origin;
    const browser = await { chromium, webkit }[browserName].launch();
    const privateLobby = browserOrigin + '/r/45662413410ed051/lobby/';
    const scope = page => page.evaluate(() => {
        const { selfId: actor, active: room, chans } = window.__lobby;
        return { actor, room, ref: chans.get(room).keepRef };
    });
    if (evidence) await mkdir(evidence, { recursive: true });
    const capture = async (page, step) => {
        if (evidence) await page.screenshot({ path: join(evidence, webJamChess + '-' + browserName + '-' + step + '.png') });
    };
    async function open(nick, phone = false, hostHash = '') {
        const context = await browser.newContext({ ignoreHTTPSErrors: true, hasTouch: phone, reducedMotion: 'reduce',
            viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
        const response = await context.request.post(browserOrigin + '/beta/unlock', {
            headers: { Origin: browserOrigin }, data: { key: invite }
        });
        assert.equal(response.status(), 200);
        await response.dispose();
        const page = await context.newPage();
        if (hostHash) {
            const route = '/beta/?game-night=1&table=chess&via=' + webJamChess;
            try { await page.goto(browserOrigin + route + '#grants=' + hostHash); }
            catch { throw new Error('Could not open the private host handoff'); }
            await page.getByRole('link', { name: 'Continue to WebJam Chess' }).click();
            await expect.poll(() => !new URL(page.url()).hash).toBe(true);
        } else await page.goto(privateLobby + '?via=' + webJamChess);
        await page.getByLabel('Your nick').fill(nick);
        await page.locator('[data-enter]').click();
        await expect(page.locator('[data-connection]')).toHaveText('Connected');
        return page;
    }
    const ticket = (page, path, target) => page.evaluate(async ({ path, target }) =>
        (await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(target) })).status,
        { path, target });

    try {
        const value = webJamHostConfirm ? randomBytes(32).toString('base64url') : '';
        const digest = value && createHash('sha256').update(value).digest('hex');
        let registrations = 0;
        const observeRegistration = request => {
            if (new URL(request.url()).pathname === '/beta/game-night/room-grant/register') registrations++;
        };
        const host = await open('RoomChessHost', false, digest);
        host.on('request', observeRegistration);
        const friend = await open('RoomChessFriend', true);
        await host.locator('[data-start="jam"]').click();
        await expect(host.locator('[data-jam]')).toBeVisible();
        const hostRoom = await scope(host);
        assert.ok(/^#jam-/.test(hostRoom.room));
        const friendIdentity = await scope(friend);
        assert.equal(await ticket(friend, '/beta/arcade-ticket', { ...hostRoom, actor: friendIdentity.actor }), 403,
            'an admitted nonmember cannot open the private Chess table');
        assert.equal(await ticket(host, '/beta/arcade-turdtris-ticket', hostRoom), 403, 'other games stay outside WebJam');
        const hostTable = host.locator('[data-jam-chess]');
        if (!roomGrants) {
            await expect(hostTable.getByRole('button', { name: 'Open Chess match' })).toHaveCount(0);
            assert.equal(await ticket(host, '/beta/arcade-ticket', hostRoom), 403, 'Chess remains disabled without the private flag');
            console.log('PASS WebJam Chess stays disabled without the private flag.');
            return;
        }
        const openMatch = hostTable.getByRole('button', { name: 'Open Chess match' });
        await expect(openMatch).toBeVisible();
        await capture(host, 'open');
        await openMatch.click();
        await expect(hostTable.locator('[data-chess-status]')).toContainText('Waiting for an opponent');
        assert.equal(await ticket(friend, '/beta/arcade-ticket', { ...hostRoom, actor: friendIdentity.actor }), 403,
            'an open table still denies community members outside the private room');

        if (webJamHostConfirm) {
            const reserve = host.getByRole('button', { name: 'Reserve Chess seat for my WebJam guest' });
            await expect(reserve).toBeVisible();
            assert.equal(registrations, 0, 'opening a room and match does not reserve a guest seat');
            await capture(host, 'confirm-host');
            const anonymous = await browser.newContext({ ignoreHTTPSErrors: true });
            const unavailable = await anonymous.request.get(browserOrigin + '/join/game-offer.js');
            assert.equal(unavailable.status(), 401, 'the protected offer module requires community admission');
            await anonymous.close();
            const webJoin = await host.context().newPage();
            const joinPage = await webJoin.goto(browserOrigin + '/join/');
            assert.equal(joinPage.status(), 200);
            const joinHeaders = joinPage.headers();
            assert.match(joinHeaders['content-security-policy'], /script-src 'self'/);
            assert.match(joinHeaders['x-robots-tag'], /noindex/);
            assert.match(joinHeaders['permissions-policy'], /microphone=\(self\)/);
            const offerCard = await webJoin.evaluate(async raw => {
                const { bindGameOfferChannel } = await import('/join/game-offer.js');
                const channel = new EventTarget();
                channel.label = 'webjoin-game-offer';
                channel.ordered = true;
                bindGameOfferChannel(channel, {
                    authorized: () => true,
                    openWindow(href) {
                        const destination = new URL(href);
                        window.fixtureChessDestination = destination.pathname + destination.hash;
                    }
                });
                channel.dispatchEvent(new MessageEvent('message', {
                    data: JSON.stringify({ game: 'chess', hostName: 'Your host', value: raw })
                }));
                return document.querySelector('#game-offer')?.hidden === false;
            }, value);
            assert.ok(offerCard, 'the private package mounts the WebJam offer card');
            await webJoin.getByRole('button', { name: 'Join game', exact: true }).click();
            const handoff = await webJoin.evaluate(() => window.fixtureChessDestination);
            assert.ok(handoff?.startsWith('/beta/game-night/webjam-guest#grant='), 'the packaged card opens the private guest route');
            await webJoin.close();
            const guest = await browser.newContext({ ignoreHTTPSErrors: true, hasTouch: true, reducedMotion: 'reduce',
                viewport: { width: 390, height: 844 } });
            const page = await guest.newPage();
            try { await page.goto(browserOrigin + handoff); }
            catch { throw new Error('Could not open the guest handoff'); }
            const joinGame = page.getByRole('button', { name: 'Join game' });
            await expect(joinGame).toBeVisible();
            await expect(page.getByRole('heading', { name: 'Royal Flush Chess' })).toBeVisible();
            await capture(page, 'accept-host-grant');
            const started = performance.now();
            await joinGame.tap();
            await expect(page.locator('[data-guest-status]')).toHaveText('Waiting for your host to reserve your Chess seat…');
            assert.equal((await guest.cookies()).length, 0, 'a waiting guest receives no access');
            await capture(page, 'waiting-for-host');
            await page.reload();
            await expect(page.locator('[data-guest-status]')).toHaveText('Waiting for your host to reserve your Chess seat…');
            await expect(page.getByRole('button', { name: 'Waiting for host…' })).toBeDisabled();
            let firstRegistrationStatus, interrupted = 0;
            await host.route('**/beta/game-night/room-grant/register', async route => {
                if (interrupted++ >= 2) return route.continue();
                const response = await route.fetch();
                firstRegistrationStatus ??= response.status();
                await response.dispose();
                await route.fulfill({ status: 200, contentType: 'application/json', body: '{' });
            });
            await reserve.click();
            const seatStatus = host.locator('[data-webjam-host-seat-status]');
            await expect(seatStatus).toHaveText('Couldn’t confirm the seat. Try confirming again.');
            await expect(reserve).toBeEnabled();
            assert.equal(firstRegistrationStatus, 200, 'the reservation committed before both responses were truncated');
            assert.equal(registrations, 2, 'one host action tries the same reservation at most twice');
            await reserve.click();
            await expect(seatStatus).toHaveText('Chess seat reserved. Your guest can join now.');
            await expect(reserve).toBeHidden();
            assert.equal(registrations, 3, 'another click recovers the original reservation');
            await expect(page.locator('[data-chess-status]')).toHaveText('You’re Black · White to move');
            assert.ok(await page.evaluate(room => window.__lobby.active === room, hostRoom.room), 'the guest plays in the exact host room');
            const scopedAsset = await page.request.get(browserOrigin + '/join/game-offer.js?game-guest=1');
            assert.equal(scopedAsset.status(), 403, 'a Chess seat does not admit the guest to Web Join');
            for (const [player, squares] of [[host, ['e2', 'e4']], [page, ['d7', 'd5']]]) {
                for (const square of squares) {
                    const target = player.locator('[data-square="' + square + '"]');
                    await target.scrollIntoViewIfNeeded();
                    const box = await target.boundingBox();
                    assert.ok(box && box.width > 22 && box.height > 22, 'the visible square is playable');
                    const x = box.x + box.width / 2, y = box.y + box.height / 2;
                    if (player === page) await player.touchscreen.tap(x, y);
                    else await player.mouse.click(x, y);
                }
                if (player === host) await expect(page.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
            }
            await expect(hostTable.getByRole('button', { name: 'd5, Black pawn' })).toBeAttached();
            const firstMove = Math.round(performance.now() - started);
            assert.ok(firstMove < 30_000, 'first confirmed move is within 30 seconds in the fixture');
            await capture(page, 'first-host-grant-move');
            const expiredGuest = await browser.newContext({ ignoreHTTPSErrors: true, hasTouch: true, reducedMotion: 'reduce',
                viewport: { width: 390, height: 844 } });
            const unconfirmed = await expiredGuest.newPage();
            await unconfirmed.clock.install();
            const unregistered = randomBytes(32).toString('base64url');
            try { await unconfirmed.goto(browserOrigin + '/beta/game-night/webjam-guest#grant=' + unregistered + '&wait=1'); }
            catch { throw new Error('Could not open the unconfirmed Chess fixture'); }
            await unconfirmed.getByRole('button', { name: 'Join game' }).tap();
            await expect(unconfirmed.getByRole('button', { name: 'Waiting for host…' })).toBeDisabled();
            await unconfirmed.clock.fastForward(25_001);
            const expired = unconfirmed.locator('[data-guest-status]');
            await expect(expired).toHaveText('Your Chess seat wasn’t confirmed. Ask your host for a new WebJam invite.');
            await expect(unconfirmed.getByRole('heading', { name: 'Royal Flush Chess' })).toBeFocused();
            await capture(unconfirmed, 'host-did-not-confirm');
            await unconfirmed.reload();
            await expect(unconfirmed.getByRole('button', { name: 'Join game' })).toBeHidden();
            console.log('PASS one early tap and reload reach the exact Chess seat; first guest move in ' + firstMove + ' ms.');
            return;
        }
        const standby = await open('RoomChessStandby', true);
        async function inviteToChess(nick, guestPage) {
            const roomInvite = host.getByRole('button', { name: 'Invite bandmate to room' });
            const roster = host.locator('[data-invite-options]');
            await expect.poll(() => host.evaluate(name =>
                window.__lobby.chans.get('#stalemate')?.names.some(person => person.nick === name), nick)).toBe(true);
            await roomInvite.click();
            await roster.selectOption({ label: nick });
            await host.getByRole('button', { name: 'Invite selected person' }).click();
            const offer = guestPage.locator('[data-game-offer]');
            await expect(offer).toContainText('RoomChessHost invited you to play Royal Flush Chess.');
            return offer.getByRole('button', { name: 'Play Royal Flush Chess', exact: true });
        }
        const standbyPlay = await inviteToChess('RoomChessStandby', standby);
        const join = await inviteToChess('RoomChessFriend', friend);
        assert.ok((await join.boundingBox()).height >= 44, 'the Chess offer is phone sized');
        await capture(friend, 'join');
        const opened = performance.now();
        await join.tap();
        await expect.poll(() => friend.evaluate(room => window.__lobby.active === room, hostRoom.room)).toBe(true);
        const guestTable = friend.locator('[data-jam-chess]');
        await expect(guestTable.locator('[data-chess-status]')).toHaveText('You’re Black · White to move');
        await expect(hostTable.locator('[data-chess-status]')).toHaveText('You’re White · Your turn');
        for (const [page, squares] of [[host, ['e2', 'e4']], [friend, ['d7', 'd5']]]) {
            for (const square of squares) {
                const target = page.locator('[data-jam-chess] [data-square="' + square + '"]');
                await target.scrollIntoViewIfNeeded();
                const box = await target.boundingBox();
                assert.ok(box && box.width > 22 && box.height > 22, 'the visible square is playable');
                const x = box.x + box.width / 2, y = box.y + box.height / 2;
                if (page === friend) await page.touchscreen.tap(x, y);
                else await page.mouse.click(x, y);
            }
            if (page === host) await expect(guestTable.locator('[data-chess-status]')).toHaveText('You’re Black · Your turn');
        }
        await expect(hostTable.getByRole('button', { name: 'd5, Black pawn' })).toBeAttached();
        const firstPlayMs = Math.round(performance.now() - opened);
        assert.ok(firstPlayMs < 30_000, 'first confirmed move is within 30 seconds in the fixture');
        await standbyPlay.tap();
        await expect.poll(() => standby.evaluate(room => window.__lobby.active === room, hostRoom.room)).toBe(true);
        await expect(standby.locator('[data-toast]')).toHaveText('The Chess table is full. You can wait here for an open seat.');
        await expect(standby.locator('[data-jam-chess]').getByRole('button', { name: 'Join Chess' })).toHaveCount(0);
        await capture(standby, 'table-full');
        assert.ok(await friend.evaluate(room => window.__lobby.active === room && ![...window.__lobby.chans.values()].some(c => c.kind === 'game'),
            hostRoom.room), 'the guest plays in the existing WebJam room without another room');
        await expect(friend.locator('[data-game-night]')).toBeHidden();
        await capture(friend, 'playing');
        await friend.locator('[data-text]').fill('Chess stays in this room');
        await friend.locator('[data-send]').tap();
        await expect(host.locator('[data-buffer]')).toContainText('Chess stays in this room');
        const friendRoom = await scope(friend);
        await friend.locator('[data-leave]').tap();
        await expect.poll(() => friend.evaluate(() => window.__lobby.active)).toBe('#stalemate');
        assert.equal(await ticket(friend, '/beta/arcade-ticket', friendRoom), 403, 'leaving retires room membership');
        console.log(`PASS direct WebJam Chess invite: one tap, same room, first move in ${firstPlayMs} ms, room chat, and full-table recovery.`);
    } finally {
        await browser.close();
    }
}

async function serveAsset(request) {
    const pathname = decodeURIComponent(new URL(request.url).pathname);
    if (radDadPreview && pathname.startsWith('/site/rad-dad/')) return radDadPreview(request);
    if (previewSite && pathname.startsWith('/site/')) return previewSite(request);
    const name = pathname.endsWith('/') ? pathname + 'index.html' : pathname;
    const file = resolve(assets, '.' + name);
    if (!file.startsWith(assets.endsWith(sep) ? assets : assets + sep)) return new Response('Not found', { status: 404 });
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.txt': 'text/plain' };
    const previous = request.headers.get('X-Fixture-Previous-Lobby') === '1' && previousAssets.get(name);
    try { return new Response(previous || await readFile(file), { headers: { 'Content-Type': mime[extname(file)] || 'application/octet-stream' } }); }
    catch { return new Response('Not found', { status: 404 }); }
}

async function previewEntrances(betaOrigin) {
    if (!sharedSource) return null;
    const receipt = await readFile(join(app, 'hangout-worker/arcade/VENDORED.txt'), 'utf8');
    const sha = /^Turdanoid@([a-f0-9]{40})\s*$/.exec(receipt)?.[1];
    assert.ok(sha, 'shared arcade source pin');
    const entries = {};
    for (const [brand, repository, script, url, publishedSite] of [
        ['stalemate', app, 'lib/sync-turdanoid.cjs', 'https://stalemate.band/play/', stalemateSite],
        ['rad-dad', radDad, 'sync-arcade.cjs', 'https://raddadband.com/play/', radDad]
    ]) {
        if (publishedSite) {
            // Keep the reviewed page and link text, routing only the public
            // multiplayer destination to the protected local fixture.
            const html = await readFile(join(publishedSite, 'play/index.html'), 'utf8');
            const publishedLink = `href="https://stalemate-hangout-demo.jeffstory007.workers.dev/?via=${brand}&amp;game-night=1"`;
            const linkStart = html.indexOf(publishedLink);
            if (linkStart >= 0) {
                const attributesAndText = html.slice(linkStart + publishedLink.length);
                const linkName = /^(?: aria-describedby="arcade-multiplayer-route")?>(Open Game Night|Play multiplayer|Open Hang Out)\b/.exec(attributesAndText)?.[1];
                assert.ok(linkName, `${brand} Arcade describes the multiplayer link`);
                const destination = new URL('/beta/', betaOrigin);
                destination.searchParams.set('via', brand);
                entries[brand] = { url, html: html.replace(publishedLink, `href="${destination.href}"`), linkName };
                continue;
            }
            assert.notEqual(brand, 'stalemate', 'the exact Stalemate candidate contains the branded multiplayer link');
        }
        const stage = join(directory, brand);
        await mkdir(stage);
        await cp(join(repository, 'scripts'), join(stage, 'scripts'), { recursive: true });
        execFileSync(process.execPath, [join(stage, 'scripts', script), '--source', sharedSource, '--game-night', betaOrigin + '/beta/', sha],
            { cwd: stage, stdio: 'pipe' });
        entries[brand] = { url, html: await readFile(join(stage, 'play/index.html'), 'utf8') };
    }
    return entries;
}

async function verifyEights(white, black, ref, chess) {
    const ticketPath = '/beta/arcade-crapeights-ticket', matchPath = '/beta/arcade-crapeights-match';
    const guestTicket = await grant(white, ref, ticketPath);
    const wrongGame = await upgrade(white.cookie, guestTicket);
    assert.equal(wrongGame.status, 403, 'an Eights grant cannot upgrade a Chess socket');
    await wrongGame.body?.cancel();
    async function connect(player, ticket) {
        const response = await upgrade(player.cookie, ticket || await grant(player, ref, ticketPath), matchPath);
        assert.equal(response.status, 101);
        const link = observe(response.webSocket);
        await link.wait(frame => frame.t === 'match-ready', 'Eights ready');
        return link;
    }
    const a = await connect(white, guestTicket), b = await connect(black);
    const spectator = await guest('FixtureWatcher', 'rad-dad', '192.0.2.13');
    await pause();
    white.lobby.send({ t: 'cmd', name: 'invite', args: ['FixtureWatcher', room], ch: room,
        roomInstance: ref, personContext: 1, personPeer: spectator.id });
    await spectator.lobby.wait(frame => frame.t === 'invite' && frame.ch === room, 'watcher invitation');
    spectator.lobby.send({ t: 'cmd', name: 'join', args: [room], ch: '#stalemate' });
    await spectator.lobby.wait(frame => frame.t === 'join' && frame.ch.name === room, 'watcher admission');
    const watch = await connect(spectator);
    a.send({ version: 1, action: 'open' });
    const open = await b.wait(frame => frame.state?.waiting, 'Eights open');
    const id = open.state.id;
    b.send({ version: 1, action: 'join', id });
    const dealt = [a, b, watch].map(link => link.wait(frame => frame.state?.match?.revision === 0, 'Eights deal'));
    const [av, bv, wv] = (await Promise.all(dealt)).map(frame => frame.state.match);
    assert.equal(av.hand.length, 7);
    assert.equal(bv.hand.length, 7);
    assert.deepEqual(wv.hand, []);
    assert.deepEqual(wv.counts, { a: 7, b: 7 });
    assert.equal(av.hand.some(card => bv.hand.some(other => card.id === other.id)), false);
    for (const projection of [av, bv, wv]) assert.ok(!('deck' in projection) && !('hands' in projection));
    watch.send({ version: 1, action: 'draw', id, revision: 0 });
    await watch.wait(frame => frame.t === 'match-error' && frame.reason === 'unavailable', 'spectator cannot draw');
    const playable = av.hand.find(card => card.playable);
    a.send({ version: 1, action: playable ? 'play' : 'draw', id, revision: 0,
        ...(playable ? { card: playable.id, suit: 'D' } : {}) });
    await watch.wait(frame => frame.state?.match?.revision === 1, 'spectator sees public move');
    const after = await b.wait(frame => frame.state?.match?.revision === 1, 'opponent sees public move');
    b.socket.close(1000, 'Eights fixture reconnect');
    const returning = await connect(black);
    returning.send({ version: 1, action: 'sync' });
    const restored = await returning.wait(frame => frame.state?.match?.revision === 1, 'restored private hand');
    assert.deepEqual(restored.state.match.hand, after.state.match.hand);
    returning.send({ version: 1, action: 'resign', id, revision: 1 });
    await a.wait(frame => frame.state?.match?.result?.winner === 'a', 'Eights resignation');
    a.send({ version: 1, action: 'rematch', id });
    await returning.wait(frame => frame.state?.rematch === 'a', 'Eights rematch invitation');
    returning.send({ version: 1, action: 'rematch', id });
    const rematch = await a.wait(frame => frame.state?.id && frame.state.id !== id, 'fresh Eights rematch');
    assert.equal(rematch.state.seat, 'a');
    assert.equal(rematch.state.match.hand.length, 7);
    assert.ok(chess.frames.every(frame => frame.state?.game !== 'crapeights'));
    assert.ok(watch.frames.every(frame => !frame.state?.match?.hand?.length));
    return { a, spectator };
}

async function verifyRummy(white, black, spectator, ref) {
    const ticketPath = '/beta/arcade-turdrummy-ticket', matchPath = '/beta/arcade-turdrummy-match';
    async function connect(guest) {
        const response = await upgrade(guest.cookie, await grant(guest, ref, ticketPath), matchPath);
        assert.equal(response.status, 101);
        const link = observe(response.webSocket);
        await link.wait(frame => frame.t === 'match-ready', 'Rummy ready');
        return link;
    }
    const a = await connect(white), b = await connect(black), watch = await connect(spectator);
    const revision = (link, value) => link.wait(frame => frame.state?.match?.revision === value, 'Rummy revision ' + value);
    a.send({ version: 1, action: 'open' });
    const id = (await b.wait(frame => frame.state?.waiting, 'Rummy open')).state.id;
    const send = (link, action, value, fields = {}) => link.send({ version: 1, action, id, revision: value, ...fields });
    send(b, 'join');
    const [host, player, spectatorView] = (await Promise.all([a, b, watch].map(link => revision(link, 0)))).map(frame => frame.state.match);
    assert.equal(host.hand.length, 10);
    assert.equal(player.hand.length, 10);
    assert.equal(host.hand.some(card => player.hand.some(other => card.id === other.id)), false);
    assert.deepEqual(spectatorView.hand, []);
    assert.deepEqual(spectatorView.top, player.top);
    send(watch, 'draw-stock', 0);
    await watch.wait(frame => frame.t === 'match-error' && frame.reason === 'unavailable', 'spectator cannot draw Rummy');
    send(b, 'draw-stock', 0);
    const [publicStockDraw, privateStockDraw, spectatorStockDraw] = (await Promise.all([a, b, watch].map(link => revision(link, 1)))).map(frame => frame.state.match);
    assert.equal(privateStockDraw.hand.length, 11);
    assert.equal(typeof privateStockDraw.drawn, 'number');
    for (const view of [publicStockDraw, spectatorStockDraw]) {
        assert.equal(view.drawn, null);
        assert.equal(view.stockCount, 30);
        assert.ok(!('stock' in view) && !('hands' in view));
    }
    b.socket.close(1000, 'Rummy fixture reconnect');
    const back = await connect(black);
    back.send({ version: 1, action: 'sync' });
    assert.deepEqual((await revision(back, 1)).state.match, privateStockDraw);
    send(back, 'discard', 1, { card: privateStockDraw.drawn });
    await revision(a, 2);
    send(a, 'draw-discard', 2);
    const picked = (await revision(a, 3)).state.match;
    assert.equal(picked.blocked, privateStockDraw.drawn);
    send(a, 'discard', 3, { card: picked.blocked });
    await a.wait(frame => frame.t === 'match-error' && frame.reason === 'return-discard', 'Rummy discard restriction');
    send(a, 'discard', 3, { card: picked.hand.find(card => card.id !== picked.blocked).id });
    await revision(back, 4);
    send(back, 'resign', 4);
    await a.wait(frame => frame.state?.match?.result?.winner === 'a', 'Rummy resignation');
    send(a, 'rematch');
    await back.wait(frame => frame.state?.rematch === 'a', 'Rummy rematch offer');
    send(back, 'rematch');
    const rematch = await a.wait(frame => frame.state?.id && frame.state.id !== id, 'fresh Rummy rematch');
    assert.equal(rematch.state.seat, 'a');
    assert.equal(rematch.state.match.hand.length, 10);
    assert.ok(watch.frames.every(frame => !frame.state?.match?.hand?.length));
    return a;
}

async function verifySpades(white, black, spectator, ref) {
    const north = await guest('FixtureNorth', 'stalemate', '192.0.2.14');
    const east = await guest('FixtureEast', 'rad-dad', '192.0.2.15');
    for (const [player, nick] of [[north, 'FixtureNorth'], [east, 'FixtureEast']]) {
        await pause();
        white.lobby.send({ t: 'cmd', name: 'invite', args: [nick, room], ch: room,
            roomInstance: ref, personContext: 1, personPeer: player.id });
        await player.lobby.wait(frame => frame.t === 'invite' && frame.ch === room, 'Spades room invitation');
        player.lobby.send({ t: 'cmd', name: 'join', args: [room], ch: '#stalemate' });
        await player.lobby.wait(frame => frame.t === 'join' && frame.ch.name === room, 'Spades room admission');
    }
    const players = { south: white, west: black, north, east };
    async function connect(player) {
        const response = await upgrade(player.cookie, await grant(player, ref, '/beta/arcade-turdspades-ticket'), '/beta/arcade-turdspades-match');
        assert.equal(response.status, 101);
        const link = observe(response.webSocket);
        await link.wait(frame => frame.t === 'match-ready', 'Spades ready');
        return link;
    }
    const links = {};
    for (const [seat, player] of Object.entries(players)) links[seat] = await connect(player);
    const watch = await connect(spectator), host = links.south;
    host.send({ version: 1, action: 'open' });
    const id = (await watch.wait(frame => frame.state?.waiting, 'Spades table open')).state.id;
    const send = (link, action, fields = {}) => link.send({ version: 1, id, action, ...fields });
    const seatsAt = (count, start = 0) => watch.wait(frame => frame.state?.occupied?.length === count, 'Spades seated ' + count, start);
    send(links.west, 'join', { seat: 'west' });
    await seatsAt(2);
    send(links.north, 'join', { seat: 'west' });
    await links.north.wait(frame => frame.t === 'match-error' && frame.reason === 'seat-unavailable', 'occupied seat refused');
    send(links.north, 'join', { seat: 'north' });
    await seatsAt(3);
    const releasedAt = watch.frames.length;
    send(links.north, 'leave');
    await seatsAt(2, releasedAt);
    send(links.north, 'join', { seat: 'north' });
    send(links.east, 'join', { seat: 'east' });
    const revision = (link, value) => link.wait(frame => frame.state?.match?.revision === value, 'Spades revision ' + value);
    let publicView = (await revision(watch, 0)).state.match;
    const initial = await Promise.all(Object.entries(links).map(async ([seat, link]) => {
        const view = (await revision(link, 0)).state;
        assert.equal(view.seat, seat);
        assert.equal(view.match.hand.length, 13);
        return view.match.hand;
    }));
    assert.equal(new Set(initial.flat().map(card => card.id)).size, 52);
    assert.deepEqual(publicView.hand, []);
    send(watch, 'bid', { revision: 0, bid: 1 });
    await watch.wait(frame => frame.t === 'match-error' && frame.reason === 'unavailable', 'Spades spectator cannot bid');
    for (const bid of [0, 3, 2, 4]) {
        send(links[publicView.turn], 'bid', { revision: publicView.revision, bid });
        publicView = (await revision(watch, publicView.revision + 1)).state.match;
    }
    const westBefore = (await revision(links.west, 4)).state.match;
    links.west.socket.close(1000, 'Spades fixture reconnect');
    links.west = await connect(black);
    send(links.west, 'sync');
    assert.deepEqual((await revision(links.west, 4)).state.match, westBefore);
    while (publicView.phase === 'play') {
        const actor = links[publicView.turn];
        const visible = (await revision(actor, publicView.revision)).state.match;
        const card = visible.hand.find(value => value.playable);
        assert.ok(card, 'legal card available');
        send(actor, 'play', { revision: publicView.revision, card: card.id });
        publicView = (await revision(watch, publicView.revision + 1)).state.match;
    }
    assert.equal(publicView.phase, 'round-end');
    assert.equal(Object.values(publicView.tricks).reduce((sum, value) => sum + value, 0), 13);
    assert.equal(publicView.lastTrick.length, 4);
    assert.equal(publicView.roundResult.length, 2);
    assert.ok(watch.frames.every(frame => !frame.state?.match?.hand?.length));
    if (!publicView.result) {
        send(host, 'next-round', { revision: publicView.revision });
        publicView = (await revision(watch, publicView.revision + 1)).state.match;
        assert.equal(publicView.round, 2);
        send(host, 'resign', { revision: publicView.revision });
        await revision(watch, publicView.revision + 1);
    }
    const watchAt = watch.frames.length;
    for (const link of Object.values(links)) send(link, 'rematch');
    const fresh = await watch.wait(frame => frame.state?.id && frame.state.id !== id, 'four-seat rematch', watchAt);
    assert.equal(fresh.state.match.round, 1);
    for (const [seat, link] of Object.entries(links)) {
        const view = await link.wait(frame => frame.state?.id === fresh.state.id, 'same Spades partnership');
        assert.equal(view.state.seat, seat);
    }
    return { host, north, east };
}

async function verifyJack(white, black, north, east, spectator, ref) {
    async function connect(player) {
        const endpoint = '/beta/arcade-turdjack';
        const ticket = await grant(player, ref, endpoint + '-ticket');
        const response = await upgrade(player.cookie, ticket, endpoint + '-match');
        assert.equal(response.status, 101);
        const link = observe(response.webSocket);
        await link.wait(frame => frame.t === 'match-ready', 'Crapjack ready');
        return link;
    }
    const players = { one: white, two: black, three: north, four: east };
    const links = {};
    for (const [seat, player] of Object.entries(players)) links[seat] = await connect(player);
    const watch = await connect(spectator), host = links.one;
    host.send({ version: 1, action: 'open' });
    const id = (await watch.wait(frame => frame.state?.waiting, 'Crapjack table open')).state.id;
    const send = (link, action, fields = {}) => link.send({ version: 1, id, action, ...fields });
    send(host, 'start');
    await host.wait(frame => frame.reason === 'start-unavailable', 'Crapjack minimum seats enforced');
    for (const [index, seat] of ['two', 'three', 'four'].entries()) {
        send(links[seat], 'join', { seat });
        await watch.wait(frame => frame.state?.occupied.length === index + 2, 'Crapjack seats');
    }
    const full = (await watch.wait(frame => frame.state?.occupied.length === 4, 'Crapjack full table')).state;
    assert.equal(full.waiting, true, 'the host still starts the round');
    assert.equal(full.hasOpenSeat, false, 'a full waiting table cannot admit another player');
    send(links.two, 'start');
    await links.two.wait(frame => frame.reason === 'start-unavailable', 'only the host can start');
    send(host, 'start');
    const revision = (link, value) => link.wait(frame => frame.state?.match?.revision === value, 'Crapjack revision ' + value);
    let publicView = (await revision(watch, 0)).state.match;
    assert.deepEqual(publicView.players, Object.keys(players));
    send(watch, 'wager', { revision: 0, chips: 10 });
    await watch.wait(frame => frame.reason === 'unavailable', 'Crapjack spectator cannot wager');
    const stakes = [10, 20, 50, 100];
    for (const [index, link] of Object.values(links).entries()) {
        send(link, 'wager', { revision: index, chips: stakes[index] });
        publicView = (await revision(watch, index + 1)).state.match;
    }
    for (const [seat, link] of Object.entries(links)) {
        const { state } = await revision(link, 4);
        assert.equal(state.seat, seat);
        assert.equal(state.match.self.hands[0].cards.length, 2);
        assert.equal(state.match.self.wager, stakes[Object.keys(links).indexOf(seat)]);
        assert.deepEqual(state.match.table, publicView.table);
        assert.ok(Object.values(state.match.table).every(player => Object.keys(player).sort().join() === 'hands,ready,wager'));
    }
    assert.equal(publicView.dealerHidden, publicView.phase !== 'settled');
    assert.ok(publicView.dealerHidden ? publicView.dealer.length === 1 : publicView.dealer.length >= 2);
    const original = (await revision(links.two, 4)).state.match;
    links.two.socket.close(1000, 'Crapjack fixture reconnect');
    links.two = await connect(black);
    send(links.two, 'sync');
    assert.deepEqual((await revision(links.two, 4)).state.match, original);
    if (publicView.phase === 'insurance') {
        for (const link of Object.values(links)) {
            send(link, 'skip-cover', { revision: publicView.revision });
            publicView = (await revision(watch, publicView.revision + 1)).state.match;
        }
    }
    while (publicView.phase === 'play') {
        send(links[publicView.active], 'stand', { revision: publicView.revision });
        publicView = (await revision(watch, publicView.revision + 1)).state.match;
    }
    assert.equal(publicView.phase, 'settled');
    assert.equal(publicView.dealerHidden, false);
    assert.ok(publicView.dealer.length >= 2);
    assert.ok(Object.values(publicView.table).every(player => player.hands[0].outcome));
    assert.ok(watch.frames.filter(frame => frame.state?.match).every(({ state: { match } }) =>
        match.self === null && match.actions.length === 0 && !('shoe' in match)));
    send(host, 'next-round', { revision: publicView.revision });
    publicView = (await revision(watch, publicView.revision + 1)).state.match;
    assert.equal(publicView.round, 2);
    assert.equal(publicView.phase, 'wager');
    send(host, 'finish', { revision: publicView.revision });
    await revision(watch, publicView.revision + 1);
    for (const [index, link] of Object.values(links).entries()) {
        const offset = watch.frames.length;
        send(link, 'rematch');
        if (index < 3) {
            await watch.wait(frame => frame.state?.rematchVotes.length === index + 1, 'Crapjack fresh session vote', offset);
        } else {
            const fresh = await watch.wait(frame => frame.state?.id && frame.state.id !== id, 'Crapjack fresh session', offset);
            assert.equal(fresh.state.match.round, 1);
            assert.deepEqual(fresh.state.occupied, Object.keys(players));
            const own = await links.two.wait(frame => frame.state?.id === fresh.state.id, 'Crapjack new private bankroll');
            assert.equal(own.state.match.self.chips, 1000);
        }
    }
    return host;
}

async function verifyTurdtris(white, black, spectator, ref) {
    const endpoint = '/beta/arcade-turdtris';
    const connect = async player => {
        const ticket = await grant(player, ref, endpoint + '-ticket');
        const response = await upgrade(player.cookie, ticket, endpoint + '-match');
        assert.equal(response.status, 101);
        const link = observe(response.webSocket);
        await link.wait(frame => frame.t === 'match-ready', 'Turdtris connection');
        return link;
    };
    const host = await connect(white), watch = await connect(spectator);
    let guest = await connect(black);
    host.send({ version: 1, action: 'open' });
    const id = (await guest.wait(frame => frame.state?.waiting, 'Turdtris open race')).state.id;
    const send = (link, action, fields = {}) => link.send({ version: 1, id, action, ...fields });
    send(guest, 'join');
    const a = (await host.wait(frame => frame.state?.match, 'Turdtris host countdown')).state.match;
    const b = (await guest.wait(frame => frame.state?.match, 'Turdtris guest countdown')).state.match;
    assert.equal(a.seed, b.seed);
    assert.equal(a.startsAt, b.startsAt);
    assert.deepEqual(a.self.board, b.self.board);
    assert.deepEqual(a.self.next, b.self.next);
    send(host, 'input', { sequence: 1, inputs: ['drop'] });
    await host.wait(frame => frame.reason === 'countdown', 'prestart drop refused');
    await new Promise(resolve => setTimeout(resolve, Math.max(0, a.startsAt - Date.now()) + 25));
    send(watch, 'input', { sequence: 1, inputs: ['drop'] });
    await watch.wait(frame => frame.reason === 'unavailable', 'Turdtris spectator cannot control a board');
    const confirmed = (link, sequence) => link.wait(frame => frame.state?.match?.self?.sequence === sequence, 'confirmed sprint input ' + sequence);
    const timings = [];
    for (let sequence = 1; sequence <= 13; sequence++) {
        const started = performance.now();
        send(host, 'input', { sequence, inputs: sequence === 1 ? ['left', 'drop'] : [sequence % 2 ? 'left' : 'right'] });
        send(guest, 'input', { sequence, inputs: sequence === 1 ? ['right', 'drop'] : [sequence % 2 ? 'right' : 'left'] });
        const frames = await Promise.all([confirmed(host, sequence), confirmed(guest, sequence)]);
        timings.push(performance.now() - started);
        assert.ok(frames.every(frame => frame.state.match.id === id));
        await new Promise(resolve => setTimeout(resolve, 90));
    }
    const publicView = (await watch.wait(frame => frame.state?.match?.revision === 26, 'Turdtris spectator sees both boards')).state.match;
    assert.equal(publicView.self, null);
    assert.notDeepEqual(publicView.boards.a.grid, publicView.boards.b.grid);
    assert.ok(publicView.boards.a.score > 0 && publicView.boards.b.score > 0);
    guest.socket.close(1000, 'Turdtris reconnect fixture');
    guest = await connect(black);
    send(guest, 'sync');
    const recovered = (await confirmed(guest, 13)).state.match;
    assert.deepEqual(recovered.boards.b.grid, publicView.boards.b.grid);
    assert.equal(recovered.startsAt, a.startsAt);
    send(guest, 'resign');
    const result = await host.wait(frame => frame.state?.match?.result?.winner === 'a', 'Turdtris forfeit');
    assert.equal(result.state.match.result.reason, 'resign');
    send(host, 'rematch');
    await guest.wait(frame => frame.state?.rematch === 'a', 'Turdtris rematch vote');
    send(guest, 'rematch');
    const fresh = await guest.wait(frame => frame.state?.match?.id && frame.state.match.id !== id, 'Turdtris rematch');
    assert.equal(fresh.state.seat, 'b');
    assert.equal(fresh.state.match.self.sequence, 0);
    timings.sort((a, b) => a - b);
    console.log(`Turdtris local workerd paired input confirmation, ${timings.length} samples: median ${timings[6].toFixed(1)} ms, max ${timings.at(-1).toFixed(1)} ms.`);
    return host;
}

async function verifyTurdomania(white, black, spectator, ref) {
    const endpoint = '/beta/arcade-turdomania';
    const connect = async player => {
        const ticket = await grant(player, ref, endpoint + '-ticket');
        const response = await upgrade(player.cookie, ticket, endpoint + '-match');
        assert.equal(response.status, 101);
        const link = observe(response.webSocket);
        await link.wait(frame => frame.t === 'match-ready', 'Turdomania connection');
        return link;
    };
    const host = await connect(white), watch = await connect(spectator);
    let guest = await connect(black);
    host.send({ version: 1, action: 'open' });
    const id = (await guest.wait(frame => frame.state?.waiting, 'Turdomania open duel')).state.id;
    const send = (link, action, fields = {}) => link.send({ version: 1, id, action, ...fields });
    send(guest, 'join');
    const a = (await host.wait(frame => frame.state?.match, 'Turdomania host countdown')).state.match;
    const b = (await guest.wait(frame => frame.state?.match, 'Turdomania guest countdown')).state.match;
    const path = findDuelSolution(a.self.board);
    assert.ok(path.length >= 5);
    assert.equal(a.startsAt, b.startsAt);
    assert.deepEqual(a.self.board, b.self.board);
    assert.equal(a.boards, null);
    assert.equal(b.boards, null);
    send(host, 'pop', { move: 0, tile: path[0] });
    await host.wait(frame => frame.reason === 'countdown', 'Turdomania rejects prestart pop');
    await new Promise(resolve => setTimeout(resolve, Math.max(0, a.startsAt - Date.now()) + 25));
    send(watch, 'pop', { move: 0, tile: path[0] });
    await watch.wait(frame => frame.reason === 'unavailable', 'Turdomania spectator cannot pop');
    const view = (link, seat, moves) => link.wait(frame => frame.state?.match?.players[seat].moves === moves, 'confirmed puzzle move ' + seat + moves);
    send(host, 'pop', { move: 0, tile: path[0] });
    const first = (await view(host, 'a', 1)).state.match;
    const watcher = (await view(watch, 'a', 1)).state.match;
    assert.equal(watcher.self, null);
    assert.deepEqual(watcher.boards.a, first.self.board);
    assert.deepEqual(watcher.boards.b, b.self.board);
    assert.deepEqual((await view(guest, 'a', 1)).state.match.self.board, b.self.board);
    send(guest, 'pop', { move: 0, tile: path[0] });
    const prior = (await view(guest, 'b', 1)).state.match;
    guest.socket.close(1000, 'Turdomania reconnect fixture');
    guest = await connect(black);
    send(guest, 'sync');
    const recovered = (await view(guest, 'b', 1)).state.match;
    assert.equal(recovered.startsAt, a.startsAt);
    assert.deepEqual(recovered.self, prior.self);
    for (const [move, tile] of path.entries()) {
        if (!move) continue;
        send(host, 'pop', { move, tile });
        send(guest, 'pop', { move, tile });
        await Promise.all([view(host, 'a', move + 1), view(guest, 'b', move + 1)]);
    }
    const result = (await watch.wait(frame => frame.state?.match?.phase === 'finished', 'Turdomania completed duel')).state.match;
    assert.deepEqual(result.boards, { a: [], b: [] });
    assert.equal(result.players.a.score, result.players.b.score);
    assert.equal(result.result.winner, null);
    assert.equal(result.result.reason, 'boards');
    send(host, 'rematch');
    await guest.wait(frame => frame.state?.rematch === 'a', 'Turdomania rematch vote');
    send(guest, 'rematch');
    const fresh = await guest.wait(frame => frame.state?.match?.id && frame.state.match.id !== id, 'Turdomania rematch');
    assert.equal(fresh.state.seat, 'b');
    assert.equal(fresh.state.match.players.a.left, 36);
    console.log(`Passed native Turdomania complete shared puzzle (${path.length} legal moves per player), independent boards, spectator permissions, reconnect, draw and rematch.`);
    return host;
}

async function verifyTurdRush(white, black, spectator, ref) {
    const endpoint = '/beta/arcade-turdrush';
    const connect = async player => {
        const ticket = await grant(player, ref, endpoint + '-ticket');
        const response = await upgrade(player.cookie, ticket, endpoint + '-match');
        assert.equal(response.status, 101);
        const link = observe(response.webSocket);
        await link.wait(frame => frame.t === 'match-ready', 'Turd Rush connection');
        return link;
    };
    const host = await connect(white), watch = await connect(spectator);
    let guest = await connect(black);
    host.send({ version: 1, action: 'open' });
    const id = (await guest.wait(frame => frame.state?.waiting, 'Turd Rush open race')).state.id;
    const send = (link, action, fields = {}) => link.send({ version: 1, id, action, ...fields });
    send(guest, 'join');
    const a = (await host.wait(frame => frame.state?.match, 'Turd Rush host countdown')).state.match;
    const b = (await guest.wait(frame => frame.state?.match, 'Turd Rush guest countdown')).state.match;
    assert.equal(a.startsAt, b.startsAt);
    assert.equal(a.seed, b.seed);
    assert.deepEqual(a.runner.run.entities, b.runner.run.entities);
    const hazards = unpackRushRacer(a.runner).run.entities.filter(entity => entity.at === 100 && ['crate', 'beam', 'barrier'].includes(entity.kind));
    const lane = hazards.find(entity => entity.lane !== 1).lane;
    const inputs = [[1, lane === 0 ? 'swipe-left' : 'swipe-right']];
    send(host, 'input', { sequence: 1, inputs });
    await host.wait(frame => frame.reason === 'countdown', 'Turd Rush prestart input refusal');
    await new Promise(resolve => setTimeout(resolve, Math.max(0, a.startsAt - Date.now()) + 20));
    send(watch, 'input', { sequence: 1, inputs });
    send(host, 'input', { sequence: 1, inputs });
    send(guest, 'input', { sequence: 1, inputs });
    await watch.wait(frame => frame.reason === 'unavailable', 'Turd Rush spectator cannot steer');
    await host.wait(frame => frame.state?.match?.runner.sequence === 1, 'Turd Rush host accepted input');
    await guest.wait(frame => frame.state?.match?.runner.sequence === 1, 'Turd Rush guest accepted input');
    guest.socket.close(1000, 'Turd Rush reconnect fixture');
    guest = await connect(black);
    await new Promise(resolve => setTimeout(resolve, Math.max(0, a.startsAt + 650 - Date.now())));
    send(guest, 'sync');
    const recovered = (await guest.wait(frame => frame.state?.match?.runner.run.player.lane === lane, 'Turd Rush recovered lane')).state.match;
    assert.equal(recovered.runner.sequence, 1);
    assert.equal(recovered.startsAt, a.startsAt);
    assert.ok(recovered.runner.run.distance > 0);
    await new Promise(resolve => setTimeout(resolve, Math.max(0, a.startsAt + 8700 - Date.now())));
    send(watch, 'sync');
    const result = (await host.wait(frame => frame.state?.match?.phase === 'finished', 'Turd Rush confirmed collision')).state.match;
    assert.equal(result.result.winner, null);
    assert.deepEqual(result.players.a, result.players.b);
    assert.equal(result.players.a.status, 'crashed');
    assert.ok(result.players.a.distance >= 99 && result.players.a.distance <= 100);
    const publicMatch = (await watch.wait(frame => frame.state?.match?.phase === 'finished', 'Turd Rush spectator result')).state.match;
    assert.deepEqual(publicMatch.result, result.result);
    send(host, 'rematch');
    await guest.wait(frame => frame.state?.rematch === 'a', 'Turd Rush rematch vote');
    send(guest, 'rematch');
    const fresh = await guest.wait(frame => frame.state?.match?.id && frame.state.match.id !== id, 'Turd Rush rematch');
    assert.equal(fresh.state.seat, 'b');
    assert.equal(fresh.state.match.runner.sequence, 0);
    console.log(`Passed native Turd Rush same course, both verified collisions, equal result, spectator refusal, reconnect and rematch. Player snapshot ${Buffer.byteLength(JSON.stringify(recovered))} bytes.`);
    return host;
}

async function verifyTurdanoid(white, black, spectator, ref) {
    const endpoint = '/beta/arcade-turdanoid';
    const connect = async player => {
        const ticket = await grant(player, ref, endpoint + '-ticket');
        const response = await upgrade(player.cookie, ticket, endpoint + '-match');
        assert.equal(response.status, 101);
        const link = observe(response.webSocket);
        await link.wait(frame => frame.t === 'match-ready', 'Turdanoid connection');
        return link;
    };
    const host = await connect(white), watch = await connect(spectator);
    let guest = await connect(black);
    host.send({ version: 1, action: 'open' });
    const id = (await guest.wait(frame => frame.state?.waiting, 'Turdanoid open race')).state.id;
    const send = (link, action, fields = {}) => link.send({ version: 1, id, action, ...fields });
    send(guest, 'join');
    const a = (await host.wait(frame => frame.state?.match, 'Turdanoid host countdown')).state.match;
    const b = (await guest.wait(frame => frame.state?.match, 'Turdanoid guest countdown')).state.match;
    assert.equal(a.startsAt, b.startsAt);
    assert.equal(a.seed, b.seed);
    assert.deepEqual(a.wall, b.wall);
    assert.deepEqual(a.runner.run.hp, b.runner.run.hp);
    const serve = { sequence: 1, inputs: [[1, 'serve']] };
    send(host, 'input', serve);
    await host.wait(frame => frame.reason === 'countdown', 'Turdanoid prestart input refusal');
    await new Promise(resolve => setTimeout(resolve, Math.max(0, a.startsAt + 20 - Date.now())));
    send(watch, 'input', serve);
    send(host, 'input', serve);
    send(guest, 'input', serve);
    await watch.wait(frame => frame.reason === 'unavailable', 'Turdanoid spectator cannot launch');
    for (const player of [host, guest]) {
        await player.wait(frame => frame.state?.match?.runner.sequence === 1, 'Turdanoid launch accepted');
    }
    guest.socket.close(1000, 'Turdanoid reconnect fixture');
    guest = await connect(black);
    await new Promise(resolve => setTimeout(resolve, Math.max(0, a.startsAt + 1800 - Date.now())));
    send(guest, 'sync');
    const scored = frame => frame.state?.match?.players.a.score > 0 && frame.state.match.players.b.score > 0;
    const recovered = (await guest.wait(scored, 'Turdanoid resumed scored board')).state.match;
    assert.equal(recovered.runner.sequence, 1);
    assert.equal(recovered.runner.run.serves, 1);
    assert.equal(recovered.startsAt, a.startsAt);
    assert.notDeepEqual(recovered.runner.run.hp, b.runner.run.hp);
    assert.deepEqual(recovered.players.a, recovered.players.b);
    assert.deepEqual((await watch.wait(scored, 'Turdanoid spectator scoreboard')).state.match.players, recovered.players);
    send(guest, 'resign');
    const result = (await host.wait(frame => frame.state?.match?.result, 'Turdanoid forfeit')).state.match.result;
    assert.equal(result.winner, 'a');
    assert.equal(result.reason, 'resign');
    send(host, 'rematch');
    await guest.wait(frame => frame.state?.rematch === 'a', 'Turdanoid rematch vote');
    send(guest, 'rematch');
    const fresh = (await guest.wait(frame => frame.state?.match?.id && frame.state.match.id !== id, 'Turdanoid rematch')).state;
    assert.equal(fresh.seat, 'b');
    assert.equal(fresh.match.runner.sequence, 0);
    assert.equal(fresh.match.players.a.score + fresh.match.players.b.score, 0);
    console.log(`Passed native Turdanoid same wall, verified brick hits on both seats, spectator refusal, reconnect, forfeit and rematch. Player snapshot ${Buffer.byteLength(JSON.stringify(recovered))} bytes.`);
    return host;
}

async function verifyMedia(white, black, ref, matchA, matchB) {
    const endpoint = '/beta/game-night-media';
    const join = async player => {
        const ticket = await grant(player, ref, endpoint + '-ticket');
        const response = await upgrade(player.cookie, ticket, endpoint);
        assert.equal(response.status, 101);
        const media = observe(response.webSocket);
        await media.wait(frame => frame.t === 'media-ready', 'media admission');
        media.send({ version: 1, action: 'join' });
        const initial = await media.wait(frame => frame.t === 'media-room', 'call with tracks off');
        assert.deepEqual(initial.tracks, { audio: false, video: false });
        assert.equal(initial.reports, true);
        return media;
    };
    const wrongChannel = await upgrade(white.cookie, await grant(white, ref), endpoint);
    assert.equal(wrongChannel.status, 403);
    await wrongChannel.body?.cancel();
    const a = await join(white), b = await join(black);
    await a.wait(frame => frame.peers?.some(peer => peer.id === black.id), 'other call participant');
    async function report(link, { request, target, reason, consent = true }) {
        const start = link.frames.length;
        link.send({ version: 1, action: 'report', request, target, reason, consent });
        return (await link.wait(frame => frame.t === 'media-report' && frame.request === request, 'call report response', start)).status;
    }
    const first = { request: 'a'.repeat(24), target: black.id, reason: 'Fixture live call concern' };
    assert.equal(await report(a, { ...first, consent: false }), 'invalid');
    assert.equal(await report(a, { ...first, target: white.id }), 'peer-unavailable');
    assert.equal(await report(a, { ...first, target: 'c' + '0'.repeat(32) }), 'peer-unavailable');
    assert.equal(await report(a, { ...first, reason: 'webjam://fixture-do-not-share' }), 'invalid');
    const armed = await reportQueueControl({ fail: true });
    assert.equal(armed.status, 200);
    assert.deepEqual(await armed.json(), { armed: true });
    assert.equal(await report(a, first), 'unavailable');
    const failed = await reportQueueControl({});
    assert.equal(failed.status, 200);
    assert.deepEqual(await failed.json(), { rollback: true, receipts: 0, reports: [] });
    assert.equal(await report(a, first), 'queued');
    assert.equal(await report(a, first), 'queued');
    assert.ok(b.frames.every(frame => frame.t !== 'media-report'));
    a.send({ version: 1, action: 'relay' });
    if (relay) {
        const allocation = await a.wait(frame => frame.t === 'media-relay', 'admitted relay credentials');
        assert.deepEqual(allocation.iceServers, [fixtureIce]);
        assert.ok(allocation.refreshInMs <= 540_000 && allocation.refreshInMs > 530_000);
        a.send({ version: 1, action: 'relay' });
        await a.wait(frame => frame.reason === 'relay-unavailable', 'early credential renewal refused');
        assert.ok(b.frames.every(frame => frame.t !== 'media-relay'));
    } else await a.wait(frame => frame.reason === 'relay-unavailable', 'relay switch off');
    const offer = { version: 1, action: 'signal', to: black.id,
        sdp: { type: 'offer', sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendonly\r\n' } };
    a.send(offer);
    await a.wait(frame => frame.t === 'media-error' && frame.reason === 'tracks-unavailable', 'unapproved send track refused');
    a.send({ version: 1, action: 'tracks', audio: true, video: false });
    await b.wait(frame => frame.peers?.some(peer => peer.id === white.id && peer.audio), 'explicit microphone consent');
    a.send(offer);
    const relayed = await b.wait(frame => frame.t === 'media-signal' && frame.from === white.id, 'targeted call offer');
    assert.deepEqual(relayed.sdp, offer.sdp);
    const attempt = b.frames.length;
    b.send({ version: 1, action: 'tracks', audio: false, video: true, adult18: true });
    await b.wait(frame => frame.t === 'media-error' && frame.reason === 'tracks-unavailable', 'default camera gate', attempt);
    a.send({ version: 1, action: 'camera-policy', on: true });
    await b.wait(frame => frame.cameraAllowed, 'host enabled camera choice');
    const ageCheck = b.frames.length;
    b.send({ version: 1, action: 'tracks', audio: false, video: true, adult18: false });
    await b.wait(frame => frame.t === 'media-error' && frame.reason === 'tracks-unavailable', 'adult eligibility required', ageCheck);
    b.send({ version: 1, action: 'tracks', audio: false, video: true, adult18: true });
    await a.wait(frame => frame.peers?.some(peer => peer.id === black.id && peer.video), 'opted-in adult camera');
    const cameraOff = b.frames.length;
    a.send({ version: 1, action: 'camera-policy', on: false });
    await b.wait(frame => frame.t === 'media-room' && !frame.cameraAllowed && !frame.tracks.video, 'host revoked camera', cameraOff);
    const blockAt = b.frames.length;
    white.lobby.send({ t: 'cmd', name: 'block', args: ['FixtureBlack'], ch: room,
        roomInstance: ref, personContext: 1, personPeer: black.id });
    await b.wait(frame => frame.peers?.length === 0, 'blocked peers removed from call', blockAt);
    const blocked = a.frames.length;
    a.send(offer);
    await a.wait(frame => frame.t === 'media-error' && frame.reason === 'peer-unavailable', 'blocked offer refused', blocked);
    const unblockAt = b.frames.length;
    white.lobby.send({ t: 'cmd', name: 'unblock', args: ['FixtureBlack'], ch: room,
        roomInstance: ref, personContext: 1, personPeer: black.id });
    await b.wait(frame => frame.peers?.some(peer => peer.id === white.id), 'unblocked peer restored to call', unblockAt);
    if (relay) {
        let arrived, release;
        const pending = new Promise(resolve => { arrived = resolve; });
        const resume = new Promise(resolve => { release = resolve; });
        heldMint = async () => { arrived(); await resume; };
        b.send({ version: 1, action: 'relay' });
        let timeout;
        try {
            await Promise.race([pending, new Promise((_, reject) => {
                timeout = setTimeout(() => reject(Error('Relay fixture did not reach the provider')), 5000);
            })]);
            white.lobby.send({ t: 'say', ch: room, text: 'Chat works during a slow relay request' });
            await black.lobby.wait(frame => frame.t === 'line' && frame.text === 'Chat works during a slow relay request', 'chat during pending TURN request');
            const departing = b.frames.length;
            a.send({ version: 1, action: 'leave' });
            await b.wait(frame => frame.peers?.length === 0, 'call leave while relay issuance is pending', departing);
        } finally {
            clearTimeout(timeout);
            heldMint = null;
            release();
        }
        // A fresh command still gets a reply after the stale provider response.
        const afterLeave = b.frames.length;
        b.send({ version: 1, action: 'signal', to: white.id });
        await b.wait(frame => frame.reason === 'peer-unavailable', 'call still responds after peer departure', afterLeave);
        assert.ok(b.frames.every(frame => frame.t !== 'media-relay'));
        console.log('Passed native Game Night TURN budget admission, credential isolation and chat/leave during a pending provider request.');
    }
    const before = b.frames.length;
    if (!relay) {
        a.send({ version: 1, action: 'leave' });
        await b.wait(frame => frame.peers?.length === 0, 'call leave published', before);
    }
    const second = { request: 'b'.repeat(24), target: white.id, reason: 'Fixture report after the peer left' };
    assert.equal(await report(b, second), 'queued');
    const readback = await reportQueueControl({});
    assert.equal(readback.status, 200);
    const queue = await readback.json();
    assert.equal(queue.receipts, 2);
    assert.equal(queue.reports.length, 2);
    for (const [item, nick, input, membership] of [
        [queue.reports[0], 'FixtureBlack', first, 'live'],
        [queue.reports[1], 'FixtureWhite', second, 'unverified']
    ]) {
        assert.match(item.id, /^pr[A-Za-z0-9_-]{43}$/);
        assert.equal(item.kind, 'member');
        assert.equal(item.claimedName, nick);
        assert.equal(item.excerpt, '');
        assert.equal(item.reason, 'Game Night call · ' + input.reason);
        assert.equal(item.targetMembership, membership);
    }
    for (const other of [white.lobby, black.lobby, matchA, matchB]) {
        assert.ok(other.frames.every(frame => !['media-signal', 'media-relay', 'media-report'].includes(frame.t)));
        assert.ok(!JSON.stringify(other.frames).includes(first.reason));
        assert.ok(!JSON.stringify(other.frames).includes(second.reason));
    }
    b.send({ version: 1, action: 'leave' });
    console.log('Passed native call reports with consent, same-call witness, queue commit, deduplication, and late-peer privacy.');
    console.log('Passed native separate call admission, receive-only default, microphone opt-in, adult camera controls and targeted signaling.');
}

async function verifyRollback(reloadWorker) {
    let white = await guest('FixtureWhite', 'stalemate', '192.0.2.11');
    let black = await guest('FixtureBlack', 'rad-dad', '192.0.2.12');
    assert.ok(white.dev && black.dev);
    assert.ok(Object.values(arcadeCapabilities).every(feature => white.features[feature] === 1));
    assert.equal(white.features.arcadeMedia, 1);
    white.lobby.send({ t: 'cmd', name: 'join', args: [room], ch: '#stalemate' });
    const { ch } = await white.lobby.wait(frame => frame.t === 'join' && frame.ch.name === room, 'rollback Game Night room');
    await pause();
    white.lobby.send({ t: 'cmd', name: 'invite', args: ['FixtureBlack', room], ch: room,
        roomInstance: ch.keepRef, personContext: 1, personPeer: black.id });
    await black.lobby.wait(frame => frame.t === 'invite' && frame.ch === room, 'rollback guest invited');
    black.lobby.send({ t: 'cmd', name: 'join', args: [room], ch: '#stalemate', roomInstance: ch.keepRef });
    await black.lobby.wait(frame => frame.t === 'join' && frame.ch.name === room, 'rollback guest admitted');

    const chess = observe((await upgrade(white.cookie, await grant(white, ch.keepRef))).webSocket);
    const chessGuest = observe((await upgrade(black.cookie, await grant(black, ch.keepRef))).webSocket);
    await chess.wait(frame => frame.t === 'match-ready', 'rollback Chess socket');
    chess.send({ version: 1, action: 'open' });
    const opened = await chessGuest.wait(frame => frame.state?.waiting, 'stored Chess table');
    chessGuest.send({ version: 1, action: 'join', id: opened.state.id });
    await chess.wait(frame => frame.state?.match, 'two seated players before rollback');
    chess.send({ version: 1, action: 'move', id: opened.state.id, revision: 0, move: 'e2e4' });
    await chessGuest.wait(frame => frame.state?.match?.moves?.[0] === 'e2e4', 'committed Chess move before rollback');
    const tris = observe((await upgrade(white.cookie, await grant(white, ch.keepRef, '/beta/arcade-turdtris-ticket'), '/beta/arcade-turdtris-match')).webSocket);
    await tris.wait(frame => frame.t === 'match-ready', 'rollback Turdtris socket');
    tris.send({ version: 1, action: 'open' });
    const originalTris = (await tris.wait(frame => frame.state?.waiting, 'stored Turdtris table')).state.id;
    await verifyMedia(white, black, ch.keepRef, chess, tris);
    const mediaPath = '/beta/game-night-media';
    const listening = observe((await upgrade(white.cookie, await grant(white, ch.keepRef, mediaPath + '-ticket'), mediaPath)).webSocket);
    await listening.wait(frame => frame.t === 'media-ready', 'media socket before rollback');
    listening.send({ version: 1, action: 'join' });
    await listening.wait(frame => frame.t === 'media-room', 'active receive-only call before rollback');
    const pending = await grant(white, ch.keepRef);
    const reportState = async () => {
        const response = await reportQueueControl({});
        assert.equal(response.status, 200);
        const { receipts, reports } = await response.json();
        return { receipts, reports };
    };
    const saved = await reportState();
    assert.equal(saved.receipts, 2);
    assert.equal(saved.reports.length, 2);
    async function rejoinRoom(player) {
        player.lobby.send({ t: 'cmd', name: 'join', args: [room], ch: '#stalemate', roomInstance: ch.keepRef });
        const restored = (await player.lobby.wait(frame => frame.t === 'join' && frame.ch.name === room, 'restored private room')).ch;
        assert.equal(restored.keepRef, ch.keepRef);
        assert.equal(restored.modes.i, true);
    }

    async function reopen(label, mediaEnabled = false) {
        white = await connectGuest('FixtureWhite', 'stalemate', '192.0.2.11', white.cookie, white.dev);
        black = await connectGuest('FixtureBlack', 'rad-dad', '192.0.2.12', black.cookie, black.dev);
        assert.equal(white.features.gameNight, 1, 'Game Night stays available for ordinary room chat');
        assert.equal(white.features.arcadeMedia, mediaEnabled ? 1 : undefined);
        white.lobby.send({ t: 'say', ch: '#stalemate', text: label });
        await black.lobby.wait(frame => frame.t === 'line' && frame.text === label, 'chat after Worker restart');
        assert.deepEqual(await reportState(), saved);
    }
    const assertDisabled = async (prefix, socketPath = prefix + '-match') => {
        const scope = { actor: white.id, room, ref: ch.keepRef };
        const ticket = await call(prefix + '-ticket', white.cookie, scope);
        assert.equal(ticket.status, 404, prefix + ' ticket after disable');
        await ticket.body?.cancel();
        const old = await upgrade(white.cookie, pending, socketPath);
        assert.equal(old.status, 404, prefix + ' upgrade after disable');
        await old.body?.cancel();
    };
    await reloadWorker({});
    await reopen('Chat after restarting the Worker with games enabled', true);
    await pause();
    await rejoinRoom(white);
    await rejoinRoom(black);
    const restoredResponse = await upgrade(black.cookie, await grant(black, ch.keepRef));
    assert.equal(restoredResponse.status, 101);
    const restoredChess = observe(restoredResponse.webSocket);
    const ready = await restoredChess.wait(frame => frame.t === 'match-ready', 'restored Chess socket');
    assert.equal(ready.snapshots, true);
    restoredChess.send({ version: 1, t: 'hello', lastSeq: 0 });
    const snapshot = await restoredChess.wait(frame => frame.t === 'snapshot', 'restored Chess snapshot');
    assert.equal(snapshot.phase, 'playing');
    assert.equal(snapshot.currentMatchId, opened.state.id);
    assert.equal(snapshot.yourSeat, 'b');
    assert.equal(snapshot.turn, 'b');
    assert.deepEqual(snapshot.state.match.moves, ['e2e4']);
    restoredChess.send({ version: 1, action: 'move', id: snapshot.currentMatchId, revision: snapshot.state.match.revision, move: 'e7e5' });
    await restoredChess.wait(frame => frame.t === 'snapshot' && frame.state?.match?.moves?.[1] === 'e7e5', 'next move after Worker restart');
    console.log('Passed enabled Worker restart: the original Chess match, seat, turn and move history survived, and the next move committed.');
    await pause();

    await reloadWorker({ HANGOUT_ARCADE_CHESS: '0' });
    await reopen('Chat after disabling Chess', true);
    assert.equal(white.features.arcadeChess, undefined);
    for (const [game, feature] of Object.entries(arcadeCapabilities)) if (game !== 'chess') assert.equal(white.features[feature], 1);
    await assertDisabled(arcadePrefix('chess'));
    await rejoinRoom(white);
    const stillAvailable = await upgrade(white.cookie, await grant(white, ch.keepRef, mediaPath + '-ticket'), mediaPath);
    assert.equal(stillAvailable.status, 101, 'media remains independently available');
    const stillCall = observe(stillAvailable.webSocket);
    await stillCall.wait(frame => frame.t === 'media-ready', 'media after disabling Chess');
    stillCall.send({ version: 1, action: 'join' });
    await stillCall.wait(frame => frame.t === 'media-room', 'joined media after disabling Chess');
    const game = await upgrade(white.cookie, await grant(white, ch.keepRef, '/beta/arcade-turdtris-ticket'), '/beta/arcade-turdtris-match');
    assert.equal(game.status, 101);
    const active = observe(game.webSocket);
    await active.wait(frame => frame.t === 'match-ready', 'enabled Turdtris after partial rollback');
    active.send({ version: 1, action: 'sync' });
    await active.wait(frame => frame.state?.waiting && frame.state.id === originalTris, 'independent game checkpoint is preserved');
    await reloadWorker({ HANGOUT_ARCADE_MEDIA: '0' });
    await reopen('Chat after disabling calls');
    assert.equal(white.features.arcadeTurdtris, 1);
    await assertDisabled(mediaPath, mediaPath);
    await reloadWorker(Object.fromEntries(Object.keys(arcadeFlags).map(key => [key, '0'])));
    await reopen('Chat after disabling all arcade games');
    for (const [game, feature] of Object.entries(arcadeCapabilities)) {
        assert.equal(white.features[feature], undefined);
        await assertDisabled(arcadePrefix(game));
    }
    await assertDisabled(mediaPath, mediaPath);
    console.log('Passed same-storage Worker restarts with per-game and media kill switches, stale grants, existing sessions, chat and private report retention.');
    // Restarts preserve the guest device's lobby command rate window.
    const allowNextCommand = () => new Promise(resolve => setTimeout(resolve, 1100));
    if (rollbackRef) {
        await reloadWorker({}, rollbackRef);
        await reopen('Chat after restoring the previous Worker source');
        for (const [game, feature] of Object.entries(arcadeCapabilities)) {
            assert.equal(white.features[feature], undefined);
            await assertDisabled(arcadePrefix(game));
        }
        await assertDisabled(mediaPath, mediaPath);
        await allowNextCommand();
        await rejoinRoom(white);
        await rejoinRoom(black);
        await allowNextCommand();
        console.log(`Passed rollback to source ${rollbackRef} with the same protected storage, sessions, private room and reports.`);
    }
    await allowNextCommand();
    await reloadWorker({ ...arcadeFlags, HANGOUT_ARCADE_MEDIA: '1' });
    white = await connectGuest('FixtureWhite', 'stalemate', '192.0.2.11', white.cookie, white.dev);
    assert.equal(white.features.arcadeChess, 1);
    assert.equal(white.features.arcadeMedia, 1);
    const stale = await upgrade(white.cookie, pending);
    assert.equal(stale.status, 403, 'an unused pre-rollback grant stays invalid after restoring the candidate');
    await stale.body?.cancel();
    assert.deepEqual(await reportState(), saved);
    await rejoinRoom(white);
    for (const name of ['chess', 'turdtris']) {
        const prefix = arcadePrefix(name);
        const response = await upgrade(white.cookie, await grant(white, ch.keepRef, prefix + '-ticket'), prefix + '-match');
        assert.equal(response.status, 101);
        const match = observe(response.webSocket);
        await match.wait(frame => frame.t === 'match-ready', name + ' restored transport');
        match.send({ version: 1, action: 'sync' });
        await match.wait(frame => frame.t === 'match-state' && frame.state === null && frame.canOpen, name + ' disabled checkpoint retired');
    }
    console.log('Passed forward restore with the prior private report queue intact and pre-rollback grants and match checkpoints retired.');
}

const fixtureWorker = fileURLToPath(new URL('./lobby-session-authority/worker.mjs', import.meta.url));

async function bundleRollbackSource(revision) {
    const previous = join(directory, 'previous-source');
    await mkdir(previous);
    const archive = execFileSync('git', ['archive', revision, 'hangout-worker', 'play/games', 'r/45662413410ed051', 'package-lock.json'],
        { cwd: app, maxBuffer: 32 * 1024 * 1024 });
    execFileSync('tar', ['-x', '-C', previous], { input: archive });
    assert.deepEqual(await readFile(join(previous, 'package-lock.json')), await readFile(join(app, 'package-lock.json')),
        'previous Worker and current fixture use the same installed dependency lock');
    await symlink(join(app, 'node_modules'), join(previous, 'node_modules'), 'dir');
    const prefix = '../../../hangout-worker/';
    const old = await rolldown({ input: fixtureWorker, platform: 'neutral', external: ['node:crypto'],
        plugins: [{ name: 'rollback-source', resolveId(id, importer) {
            if (importer === fixtureWorker && id.startsWith(prefix)) return join(previous, 'hangout-worker', id.slice(prefix.length));
        } }]
    });
    try { return (await old.generate({ format: 'esm', codeSplitting: false })).output[0].code; }
    finally { await old.close(); }
}

try {
    runtime = await rolldown({ input: fixtureWorker,
        platform: 'neutral', external: ['node:crypto'] });
    const bundled = await runtime.generate({ format: 'esm', codeSplitting: false });
    const options = {
        name: 'private-arcade-fixture', rootPath: directory, modulesRoot: directory,
        modules: [{ type: 'ESModule', path: join(directory, 'worker.mjs'), contents: bundled.output[0].code }],
        compatibilityDate: '2026-10-01', host: '127.0.0.1', port: previewHost ? Number(process.env.ARCADE_PREVIEW_PORT || 43867) : 0, https: !!browserName || serve,
        ...(previewHost ? { httpsKey: await readFile(process.env.ARCADE_PREVIEW_TLS_KEY, 'utf8'),
            httpsCert: await readFile(process.env.ARCADE_PREVIEW_TLS_CERT, 'utf8') } : {}), telemetry: { enabled: false },
        durableObjects: { LOBBY: { className: 'FixtureLobby', useSQLite: true }, QUOTA: { className: 'HangoutQuota', useSQLite: true }, ROOMS: { className: 'HangoutRoom', useSQLite: true },
            ...(openGameNight ? { BETA_SESSIONS: { className: 'BetaSessions', useSQLite: true } } : {}),
            ...(relay ? { TURN_BUDGET: { className: 'HangoutTurnBudget', useSQLite: true } } : {}) },
        bindings: { FIXTURE_NONCE: nonce, FIXTURE_ARCADE_REPORTS: '1', HANGOUT_BETA_MODE: 'protected', ...arcadeFlags,
            ...(openGameNight ? { HANGOUT_OPEN_GUEST_DEMO: '1', HANGOUT_OPEN_GAME_NIGHT: '1' }
                : { HANGOUT_SESSION_AUTHORITY: 'lobby-v1' }),
            ...(roomGrants ? { HANGOUT_GAME_NIGHT_ROOM_GRANTS: '1' } : {}),
            ...(!openGameNight ? { HANGOUT_GAME_NIGHT_GUESTS: betaManifest.match(/^HANGOUT_GAME_NIGHT_GUESTS = "([01])"$/m)?.[1] || '0' } : {}),
            ...(browserName || serve ? { FIXTURE_ARCADE_BROWSER: '1' } : {}),
            ...(previewHost ? { FIXTURE_ARCADE_PREVIEW_HOST: previewHost, HANGOUT_OPEN_ROOMS: '1',
                WEBJAM_WEB_ORIGINS: 'https://stalemate-hangout-beta.jeffstory007.workers.dev' } : {}),
            ...(previewHost || !serve && (!browserName || browserMedia) ? { HANGOUT_ARCADE_MEDIA: '1' } : {}),
            ...(relay ? { HANGOUT_ARCADE_TURN: '1', HANGOUT_CF_ACCOUNT_ID: 'f'.repeat(32), HANGOUT_TURN_MONTHLY_GB: '1',
                HANGOUT_TURN_KEY_ID: 'arcade-fixture-key', HANGOUT_TURN_API_TOKEN: 'fixture', HANGOUT_TURN_ANALYTICS_TOKEN: 'fixture' } : {}),
            HANGOUT_HMAC_KEY: fixtureSigningKey, HANGOUT_BETA_INVITE_KEY: openGameNight ? '' : invite,
            HANGOUT_BETA_INVITE_VERSION: '1', HANGOUT_PREVIEW_KEY: preview, HANGOUT_OPEN: '1', HANGOUT_AI_ENABLED: '0', HANGOUT_TURN_ENABLED: '0' },
        ...(browserName || serve ? { serviceBindings: { ASSETS: serveAsset } } : {}),
        ...(rollback ? { durableObjectsPersist: join(directory, 'state') } : {}),
        outboundService: async request => {
            if (relay && request.url === 'https://api.cloudflare.com/client/v4/graphql') {
                return Response.json({ data: { viewer: { accounts: [{ callsTurnUsageAdaptiveGroups: [] }] } } });
            }
            if (relay && request.url === 'https://rtc.live.cloudflare.com/v1/turn/keys/arcade-fixture-key/credentials/generate-ice-servers') {
                assert.deepEqual(await request.json(), { ttl: 600 });
                await heldMint?.();
                return Response.json({ iceServers: [fixtureIce] });
            }
            return new Response('fixture egress denied', { status: 503 });
        }
    };
    mf = new Miniflare(convertV4MiniflareOptions(options));
    await mf.ready;
    if (!openGameNight) {
        const initialized = await mf.dispatchFetch(origin + '/_fixture/initialize', {
            method: 'POST', headers: { 'X-Fixture-Nonce': nonce, 'Content-Type': 'application/json' }, body: '{}'
        });
        assert.equal(initialized.status, 200, await initialized.text());
    }
    if (serve) {
        const { origin: localOrigin } = await mf.ready;
        console.log(`Stalemate private Game Night preview with all nine games: ${localOrigin}/site/`);
        if (radDadPreview) console.log(`Rad Dad private Game Night preview: ${localOrigin}/site/rad-dad/`);
        await new Promise(resolve => {
            process.once('SIGINT', resolve);
            process.once('SIGTERM', resolve);
        });
    } else if (webJamChess) {
        await verifyWebJamChess();
    } else if (webJamSpades) {
        await verifyFourSpadesGrants();
    } else if (webJamGuest) {
        await verifyRoomGrants();
    } else if (browserName) {
        const { runArcadeBrowser } = await import('./arcade-browser.mjs');
        const browserOrigin = (await mf.ready).origin;
        if (mixedRef) {
            const previousArcade = previousAssets.has('/r/45662413410ed051/lobby/game-night-match-client.mjs');
            await runArcadeBrowser(browserName, browserOrigin, invite, evidence, null, browserMedia, false, { previousClient: true, previousArcade });
            options.modules[0].contents = await bundleRollbackSource(mixedRef);
            await mf.setOptions(convertV4MiniflareOptions(options));
            await runArcadeBrowser(browserName, (await mf.ready).origin, invite, evidence, null, browserMedia, false, { previousWorker: true, previousArcade });
            console.log(`Passed ${browserName} mixed lobby versions using source ${mixedRef}.`);
        } else {
            await runArcadeBrowser(browserName, browserOrigin, invite, evidence,
                siteGuest || webJamShare ? null : await previewEntrances(browserOrigin), browserMedia, relay,
                { siteGuest, webJamShare, demoSigningKey: fixtureSigningKey, guestBrowser });
        }
    } else if (roomGrants) {
        await verifyRoomGrants();
    } else if (rollback) {
        const reloadWorker = async (bindings, revision) => {
            Object.assign(options.bindings, bindings);
            options.modules[0].contents = revision ? await bundleRollbackSource(revision) : bundled.output[0].code;
            await mf.setOptions(convertV4MiniflareOptions(options));
            await mf.ready;
        };
        if (openGameNight) await verifyOpenGameNight(reloadWorker);
        else await verifyRollback(reloadWorker);
    } else if (openGameNight) {
        await verifyOpenGameNight();
    } else {
    const white = await guest('FixtureWhite', 'stalemate', '192.0.2.11');
    const black = await guest('FixtureBlack', 'rad-dad', '192.0.2.12');
    white.lobby.send({ t: 'cmd', name: 'join', args: [room], ch: '#stalemate' });
    const { ch } = await white.lobby.wait(frame => frame.t === 'join' && frame.ch.name === room, 'private game room');
    assert.equal(ch.modes.i, true);
    const denied = await call('/beta/arcade-ticket', black.cookie, { actor: white.id, room, ref: ch.keepRef });
    assert.equal(denied.status, 403);
    await denied.body?.cancel();
    await pause();
    white.lobby.send({ t: 'cmd', name: 'invite', args: ['FixtureBlack', room], ch: room,
        roomInstance: ch.keepRef, personContext: 1, personPeer: black.id });
    await black.lobby.wait(frame => frame.t === 'invite' && frame.ch === room, 'person-bound invitation');
    black.lobby.send({ t: 'cmd', name: 'join', args: [room], ch: '#stalemate' });
    await black.lobby.wait(frame => frame.t === 'join' && frame.ch.name === room, 'invited guest membership');
    const ticket = await grant(white, ch.keepRef);
    const wrong = await upgrade(black.cookie, ticket);
    assert.equal(wrong.status, 403);
    await wrong.body?.cancel();
    const response = await upgrade(white.cookie, ticket);
    assert.equal(response.status, 101, response.status === 101 ? '' : await response.text());
    const a = observe(response.webSocket);
    const replay = await upgrade(white.cookie, ticket);
    assert.equal(replay.status, 403);
    await replay.body?.cancel();
    const other = await upgrade(black.cookie, await grant(black, ch.keepRef));
    assert.equal(other.status, 101);
    const b = observe(other.webSocket);
    await a.wait(frame => frame.t === 'match-ready', 'match upgrade');
    a.send({ version: 1, action: 'open' });
    const opened = await b.wait(frame => frame.t === 'match-state' && frame.state?.waiting, 'opponent sees open match');
    b.send({ version: 1, action: 'join', id: opened.state.id });
    const started = await a.wait(frame => frame.t === 'match-state' && frame.state?.match, 'joined match');
    a.send({ version: 1, action: 'move', id: started.state.id, revision: 0, move: 'e2e4' });
    const moved = await b.wait(frame => frame.state?.match?.moves?.[0] === 'e2e4', 'cross-site move');
    assert.equal(moved.state.seat, 'b');
    b.socket.close(1000, 'fixture reconnect');
    const resumed = await upgrade(black.cookie, await grant(black, ch.keepRef));
    assert.equal(resumed.status, 101);
    const returning = observe(resumed.webSocket);
    const ready = await returning.wait(frame => frame.t === 'match-ready', 'match reconnected');
    assert.equal(ready.snapshots, true);
    returning.send({ version: 1, t: 'hello', lastSeq: 0 });
    const synced = await returning.wait(frame => frame.t === 'snapshot' && frame.state?.match?.moves?.[0] === 'e2e4', 'restored board');
    assert.deepEqual([synced.phase, synced.currentMatchId, synced.yourSeat, synced.turn], ['playing', started.state.id, 'b', 'b']);
    assert.ok(Number.isSafeInteger(synced.seq) && synced.seq > 0);
    await verifyMedia(white, black, ch.keepRef, a, returning);
    const { a: cards, spectator } = await verifyEights(white, black, ch.keepRef, a);
    const rummy = await verifyRummy(white, black, spectator, ch.keepRef);
    const { host: spades, north, east } = await verifySpades(white, black, spectator, ch.keepRef);
    const jack = await verifyJack(white, black, north, east, spectator, ch.keepRef);
    const tris = await verifyTurdtris(white, black, spectator, ch.keepRef);
    const mania = await verifyTurdomania(white, black, spectator, ch.keepRef);
    const rush = await verifyTurdRush(white, black, spectator, ch.keepRef);
    const brick = await verifyTurdanoid(white, black, spectator, ch.keepRef);
    assert.ok([...a.frames, ...cards.frames].every(frame => frame.state?.game !== 'turdrummy'));
    white.lobby.send({ t: 'say', ch: room, text: 'Good luck at Chess' });
    await black.lobby.wait(frame => frame.t === 'line' && frame.text === 'Good luck at Chess', 'chat while match is open');
    const partAt = a.frames.length, cardsPartAt = cards.frames.length, rummyPartAt = rummy.frames.length, spadesPartAt = spades.frames.length, jackPartAt = jack.frames.length, trisPartAt = tris.frames.length, maniaPartAt = mania.frames.length, rushPartAt = rush.frames.length;
    const brickPartAt = brick.frames.length;
    black.lobby.send({ t: 'cmd', name: 'part', args: [room], ch: room });
    await black.lobby.wait(frame => frame.t === 'part' && frame.ch === room, 'explicit room departure');
    await a.wait(frame => frame.t === 'match-state' && frame.state === null, 'seat retirement', partAt);
    await cards.wait(frame => frame.t === 'match-state' && frame.state === null, 'Eights seat retirement', cardsPartAt);
    await rummy.wait(frame => frame.t === 'match-state' && frame.state === null, 'Rummy seat retirement', rummyPartAt);
    await spades.wait(frame => frame.t === 'match-state' && frame.state === null, 'Spades seat retirement', spadesPartAt);
    await jack.wait(frame => frame.t === 'match-state' && frame.state === null, 'Crapjack seat retirement', jackPartAt);
    await tris.wait(frame => frame.t === 'match-state' && frame.state === null, 'Turdtris race retirement', trisPartAt);
    await mania.wait(frame => frame.t === 'match-state' && frame.state === null, 'Turdomania duel retirement', maniaPartAt);
    await rush.wait(frame => frame.t === 'match-state' && frame.state === null, 'Turd Rush race retirement', rushPartAt);
    await brick.wait(frame => frame.t === 'match-state' && frame.state === null, 'Turdanoid race retirement', brickPartAt);
    console.log('Passed native Turdtris countdown, same seed, separate boards, spectator permissions, paired inputs, reconnect, forfeit, rematch and retirement.');
    console.log('Passed native four-player Crapjack dealer settlement, hidden hands, spectator permissions, reconnect, fresh session and seat retirement.');
    console.log('Passed native four-seat TurdSpades, spectator privacy, bidding, 13 tricks, rematch and seat retirement.');
    console.log('Passed native TurdRummy private stock draws, spectator projection, mid-turn reconnect, restricted discard, rematch, and retirement.');
    console.log('Passed native Crappy Eights private hands, spectator projection, wrong-game grant rejection, rejoin, and rematch.');
    console.log('Passed native private invitations, session-bound one-use grants, two-brand Chess move and chat, match reconnection, and explicit seat retirement.');
    }
} finally {
    await mf?.dispose();
    await runtime?.close();
    await rm(directory, { recursive: true, force: true });
}
