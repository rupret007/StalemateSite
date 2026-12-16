// A guest phone loses its lobby, match and call connections during flexible
// Spades. The computer covers the seat, then the phone returns to the same
// room, table, match and seat. Media is synthetic (canvas and oscillator or
// the browser's fake device) and travels over real loopback WebRTC.
const phoneSockets = ['/lobby', '/beta/arcade-turdspades-match', '/beta/game-night-media'];
const isMatchView = frame => frame?.version === 1 && (frame.t === 'snapshot' || frame.t === 'match-state');
const cardName = card => card.rank + card.suit;
const cardFace = card => card.rank + { S: '♠', H: '♥', D: '♦', C: '♣' }[card.suit];

export async function verifyPhoneRecovery({ expect, makePage, admit, useMediaPrompt, openCallControls, expectFullCameraFrame,
    usePortraitCamera, roomName, micOn, mediaPrompt, entry, suffix, errors, pages }) {
    const touch = new Set();
    const press = (page, locator) => touch.has(page) ? locator.tap() : locator.click();
    const callToggle = page => page.locator('[data-call-toggle]');
    const call = page => page.locator('#game-night-call');
    const media = page => ({ audio: call(page).locator('[data-call-peers] audio'), video: call(page).locator('[data-call-peers] video') });
    const peerRow = (page, name) => call(page).locator('[data-call-peers] li').filter({ hasText: name });
    const spadesStatus = page => page.locator('[data-spades-status]');
    const choose = (page, game) => page.getByRole('combobox', { name: 'Switch game' }).selectOption(game);
    const inbound = (page, kind, field = 'packetsReceived') => page.evaluate(async ([kind, field]) => {
        const peer = window.liveGamePeers.find(peer => peer.connectionState === 'connected');
        if (!peer) return 0;
        return [...(await peer.getStats()).values()].filter(report => report.type === 'inbound-rtp' && (report.kind || report.mediaType) === kind)
            .reduce((sum, report) => sum + (report[field] || 0), 0);
    }, [kind, field]);
    const snapshot = async page => ({ audio: await inbound(page, 'audio'), video: await inbound(page, 'video'),
        frames: await inbound(page, 'video', 'framesDecoded') });
    async function verifyAdvancing(page, since, kinds = ['audio', 'video']) {
        for (const kind of kinds) await expect.poll(() => inbound(page, kind)).toBeGreaterThan(since[kind]);
        if (kinds.includes('video')) await expect.poll(() => inbound(page, 'video', 'framesDecoded')).toBeGreaterThan(since.frames);
    }
    async function playBoth(page) {
        if (!await call(page).isVisible()) await press(page, callToggle(page));
        const { audio, video } = media(page);
        await expect.poll(() => audio.evaluate(element => ({ good: !element.muted && !element.paused && element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA, hasAudio: element.currentTime > 0 })))
            .toEqual({ good: true, hasAudio: true });
        await expectFullCameraFrame(video, 'portrait');
    }
    // Every capture the phone makes, and whether any of it still reaches a peer.
    const phoneCapture = page => page.evaluate(() => ({
        requests: window.liveCaptureRequests,
        captures: window.liveCaptureReturns?.length ?? 0,
        live: window.liveCapturedTracks.filter(track => track.readyState === 'live').map(track => track.kind).sort(),
        sending: window.liveGamePeers.filter(peer => peer.connectionState !== 'closed').flatMap(peer => peer.getSenders())
            .filter(sender => sender.track?.readyState === 'live').map(sender => sender.track.kind).sort()
    }));
    const hostTracks = page => page.evaluate(() => ({
        captured: window.portraitCapture.getTracks().map(track => [track.kind, track.id, track.readyState]).sort(),
        sending: window.liveGamePeers.filter(peer => peer.connectionState === 'connected').flatMap(peer => peer.getSenders())
            .filter(sender => sender.track).map(sender => [sender.track.kind, sender.track.id, sender.track.readyState]).sort(),
        sockets: window.liveCallSockets.map(socket => socket.readyState)
    }));

    async function instrument(page, recordSockets) {
        await page.addInitScript(recordSockets => {
            const NativePeer = window.RTCPeerConnection;
            window.liveGamePeers = [];
            window.liveCapturedTracks = [];
            window.liveCaptureRequests = [];
            window.RTCPeerConnection = class extends NativePeer {
                constructor(configuration) {
                    super({ ...configuration, iceServers: [] });
                    window.liveGamePeers.push(this);
                }
            };
            if (!recordSockets) return;
            const NativeSocket = window.WebSocket;
            window.liveCallSockets = [];
            window.WebSocket = class extends NativeSocket {
                constructor(url, protocols) {
                    super(url, protocols);
                    if (new URL(url, location.href).pathname === '/beta/game-night-media') window.liveCallSockets.push(this);
                }
            };
        }, recordSockets);
    }
    // WebKit has no fake capture device. Serve synthetic tracks through the
    // normal getUserMedia call and keep every track for the capture checks.
    async function useSyntheticPhoneDevices(page) {
        await page.evaluate(() => {
            const fixtureCapture = async ({ audio, video }) => {
                const tracks = [];
                if (audio) {
                    const context = new AudioContext();
                    const source = context.createOscillator(), level = context.createGain();
                    level.gain.value = 0.03;
                    source.connect(level);
                    const sink = context.createMediaStreamDestination();
                    level.connect(sink);
                    source.start();
                    await context.resume();
                    tracks.push(sink.stream.getAudioTracks()[0]);
                }
                if (video) {
                    const canvas = document.createElement('canvas');
                    canvas.width = 240;
                    canvas.height = 426;
                    const draw = canvas.getContext('2d');
                    const paint = () => {
                        draw.fillStyle = '#435763';
                        draw.fillRect(0, 0, 240, 426);
                        draw.fillStyle = '#acb841';
                        draw.fillRect(65, 48, 126, 240);
                    };
                    paint();
                    const track = canvas.captureStream(15).getVideoTracks()[0];
                    tracks.push(track);
                    const timer = setInterval(() => track.readyState === 'ended' ? clearInterval(timer) : paint(), 66);
                }
                return new MediaStream(tracks);
            };
            Object.getPrototypeOf(navigator.mediaDevices).getUserMedia = async constraints => {
                window.liveCaptureRequests.push(['audio', 'video'].filter(kind => !!constraints?.[kind]));
                try {
                    const stream = await fixtureCapture(constraints);
                    window.liveCaptureReturns ??= [];
                    window.liveCaptureReturns.push({ requested: constraints, tracks: stream.getTracks().map(track => [track.kind, track.id]) });
                    window.liveCapturedTracks.push(...stream.getTracks());
                    return stream;
                } catch (error) {
                    window.liveCaptureError = String(error.stack || error);
                    throw error;
                }
            };
        });
    }
    // Every phone socket passes through a route. A drop closes the observed
    // sockets with application code 4000 on both ends; while the outage is held,
    // a new attempt stays connecting until the test releases it.
    async function gatePhoneSockets(page) {
        const links = [];
        const totals = new Map();
        let outage = null;
        const views = [];
        await page.routeWebSocket(url => phoneSockets.includes(url.pathname), async route => {
            const path = new URL(route.url()).pathname;
            totals.set(path, (totals.get(path) ?? 0) + 1);
            const link = { path, route, server: null, closed: false };
            route.onClose((code, reason) => {
                link.closed = true;
                link.server?.close({ code, reason });
            });
            if (outage) {
                outage.attempts[path]++;
                await outage.released;
                if (link.closed) return;
            }
            link.server = route.connectToServer();
            link.server.onClose((code, reason) => {
                link.closed = true;
                route.close({ code, reason });
            });
            if (path === '/beta/arcade-turdspades-match') link.server.onMessage(message => {
                if (typeof message === 'string') {
                    try {
                        const frame = JSON.parse(message);
                        if (isMatchView(frame)) views.push(frame.state);
                    } catch { /* The page parses its own frames. */ }
                }
                route.send(message);
            });
            links.push(link);
        });
        return {
            read: () => views.at(-1),
            opened: path => links.filter(link => link.path === path).length,
            totalAttempts: path => totals.get(path) ?? 0,
            async drop() {
                const live = links.filter(link => !link.closed);
                expect(live.map(link => link.path).sort()).toEqual([...phoneSockets].sort());
                let release;
                outage = { attempts: Object.fromEntries(phoneSockets.map(path => [path, 0])), released: new Promise(resolve => { release = resolve; }) };
                outage.release = release;
                await Promise.all(live.flatMap(link => {
                    link.closed = true;
                    return [link.route.close({ code: 4000, reason: 'fixture phone interrupted' }),
                        link.server.close({ code: 4000, reason: 'fixture phone interrupted' })];
                }));
            },
            attempts: path => outage?.attempts[path] ?? 0,
            release() {
                const held = outage;
                outage = null;
                held.release();
                return held.attempts;
            }
        };
    }
    function watchSpades(page) {
        let current;
        page.on('websocket', socket => {
            if (new URL(socket.url()).pathname !== '/beta/arcade-turdspades-match') return;
            socket.on('framereceived', ({ payload }) => {
                try {
                    const frame = JSON.parse(payload.toString());
                    if (isMatchView(frame)) current = frame.state;
                } catch { /* Ignore binary frames. */ }
            });
        });
        return () => current;
    }

    const host = await makePage(), guest = await makePage(true);
    touch.add(guest);
    await instrument(host, true);
    await instrument(guest, false);
    const phone = await gatePhoneSockets(guest);
    const hostView = watchSpades(host), guestView = phone.read;
    const names = ['RecoveryHost', 'RecoveryPhone'].map(name => name + suffix);
    try {
        await admit(host, entry.href, names[0]);
        await host.getByRole('button', { name: 'Multiplayer', exact: true }).click();
        await expect(roomName(host)).toHaveText(/^#game-/);
        const room = await roomName(host).textContent();
        await host.getByRole('button', { name: 'Share link or email', exact: true }).or(host.getByRole('button', { name: 'Invite people', exact: true })).click();
        const dialog = host.getByRole('dialog', { name: 'Invite to this room' });
        const link = await dialog.getByLabel('Room invite link').inputValue();
        await dialog.getByRole('button', { name: 'Done' }).click();
        await usePortraitCamera(host);
        await useMediaPrompt(host, { mic: true, camera: true });
        await openCallControls(host);
        await expect(micOn(host)).toBeVisible();
        await expect(call(host).getByRole('button', { name: 'Turn camera off', exact: true })).toBeVisible();
        await admit(guest, link, names[1]);
        await expect(roomName(guest)).toHaveText(room);
        await useSyntheticPhoneDevices(guest);
        await expect(mediaPrompt(guest)).toBeHidden();
        await expect(callToggle(guest)).toHaveText('Room call');
        await callToggle(guest).tap();
        await expect(mediaPrompt(guest).getByLabel('Microphone')).toBeFocused();
        await useMediaPrompt(guest, { mic: true, camera: true });
        await openCallControls(guest, { touch: true });
        await expect(micOn(guest)).toBeVisible();
        await expect(call(guest).getByRole('button', { name: 'Turn camera off', exact: true })).toBeVisible();
        await Promise.all([host, guest].map(playBoth));
        console.log('PASS Chromium host and iPhone WebKit guest each decoded remote audio and portrait camera frames over loopback synthetic media.');

        await choose(host, 'turdspades');
        await host.getByRole('button', { name: 'Set up Spades for 1–4 people', exact: true }).click();
        await choose(guest, 'turdspades');
        await guest.getByRole('button', { name: 'Join West', exact: true }).tap();
        await expect(spadesStatus(host)).toContainText('2/4 seated');
        await host.getByRole('button', { name: 'Start with 2 computers', exact: true }).click();
        await expect(guest.getByLabel('Your bid')).toBeEnabled();
        await guest.getByRole('button', { name: 'Place bid', exact: true }).tap();
        await expect(host.getByRole('button', { name: 'Place bid', exact: true })).toBeEnabled();
        await host.getByRole('button', { name: 'Place bid', exact: true }).click();
        await expect.poll(() => guestView()?.match && [guestView().match.phase, guestView().match.turn]).toEqual(['play', 'west']);
        await expect(guest.locator('[data-spades-card]:enabled').first()).toBeVisible();
        const seated = guestView();
        expect([seated.seat, seated.match.hand.length]).toEqual(['west', 13]);
        await expect(guest.locator('[data-spades-card]')).toHaveCount(13);
        const beforeDrop = await Promise.all([host, guest].map(snapshot));
        await Promise.all([host, guest].map((page, index) => verifyAdvancing(page, beforeDrop[index])));
        const hostBefore = await hostTracks(host);
        expect(hostBefore.captured.map(([kind, , state]) => [kind, state])).toEqual([['audio', 'live'], ['video', 'live']]);
        expect(hostBefore.sending).toEqual(hostBefore.captured);
        expect(hostBefore.sockets).toEqual([1]);
        const phoneBefore = await phoneCapture(guest);
        expect(phoneBefore).toEqual({ requests: [['audio', 'video']], captures: 1, live: ['audio', 'video'], sending: ['audio', 'video'] });
        const phoneStopped = { requests: [['audio', 'video']], captures: 1, live: [], sending: [] };
        expect(phone.totalAttempts('/beta/game-night-media')).toBe(1);
        const hostPeersBefore = await host.evaluate(() => window.liveGamePeers.length);
        console.log('PASS the phone is seated as West with 13 cards, leading the first trick, while both directions carry audio and video.');

        await phone.drop();
        await expect(guest.locator('[data-connection]')).toHaveText('Reconnecting…');
        await expect(spadesStatus(guest)).toHaveText('Reconnecting to the table… A computer can cover your seat.');
        await expect.poll(() => phoneCapture(guest)).toEqual(phoneStopped);
        await expect.poll(() => hostView()?.match?.trick?.find(card => card.seat === 'west') ?? null).not.toBeNull();
        const covered = hostView();
        const coverCard = covered.match.trick.find(card => card.seat === 'west');
        expect([covered.id, covered.match.turn, covered.match.counts.west]).toEqual([seated.id, 'south', 12]);
        expect(covered.disconnectedSeats).toEqual(['west']);
        await expect(spadesStatus(host)).toContainText('Computer playing for West. Their seat is saved.');
        await expect(host.locator('[data-spades-trick] li').nth(1).locator('[data-played-card]')).toHaveText(cardFace(coverCard));
        await expect.poll(() => phone.attempts('/lobby')).toBeGreaterThan(0);
        await expect(callToggle(host)).toHaveText('Call joined');
        const held = phone.release();
        console.log('PASS the host saw the computer play', cardName(coverCard), 'for the absent West seat while the phone retries were held', JSON.stringify(held) + '.');

        await expect(guest.locator('[data-connection]')).toHaveText('Connected');
        await expect(roomName(guest)).toHaveText(room);
        const expectedHand = seated.match.hand.filter(card => cardName(card) !== cardName(coverCard)).map(cardName);
        expect(expectedHand).toHaveLength(12);
        await expect.poll(() => guestView()?.match?.hand?.map(cardName)).toEqual(expectedHand);
        const returned = guestView();
        expect([returned.id, returned.tableId, returned.seat, returned.mode, returned.match.counts.west])
            .toEqual([seated.id, seated.tableId, 'west', 'flex', 12]);
        await expect(guest.locator('[data-spades-card]')).toHaveCount(12);
        await expect(guest.locator('[data-spades-hand-label]')).toHaveText(/^Your hand · 12 cards/);
        await expect(spadesStatus(host)).not.toContainText('Computer playing for');
        expect(await guest.locator('[data-spades-card]').evaluateAll(buttons => buttons.map(button => button.textContent)))
            .toEqual(returned.match.hand.map(cardFace));
        console.log('PASS the phone returned to the same room, table, match and West seat with the 12 cards left after computer play.');

        // A live reconnect does not reopen the call or the media prompt. The
        // guest chooses Rejoin call, then Join muted; nothing is captured until a device
        // is turned on.
        const prompt = mediaPrompt(guest);
        await expect(prompt).toBeHidden();
        await expect(callToggle(guest)).toHaveText('Rejoin call');
        await expect(call(guest).locator('[data-call-status]')).toHaveText('Your mic and camera start off.');
        expect(await phoneCapture(guest)).toEqual(phoneStopped);
        expect(phone.totalAttempts('/beta/game-night-media')).toBe(1);
        await callToggle(guest).tap();
        await expect(prompt.getByLabel('Microphone')).toBeFocused();
        await expect(prompt.getByLabel('Camera', { exact: true })).not.toBeChecked();
        await useMediaPrompt(guest);
        await openCallControls(guest, { touch: true });
        await expect(guest.getByRole('button', { name: 'Unmute mic', exact: true })).toBeVisible();
        await expect(guest.getByRole('button', { name: 'Turn camera on', exact: true })).toBeVisible();
        await playBoth(guest);
        const listening = await snapshot(guest);
        await verifyAdvancing(guest, listening);
        expect(await phoneCapture(guest)).toEqual(phoneStopped);
        expect(phone.totalAttempts('/beta/game-night-media')).toBe(2);
        await expect(peerRow(host, names[1])).toContainText('Mic off · Camera off');
        const hostAfter = await hostTracks(host);
        expect(hostAfter).toEqual(hostBefore);
        expect(await host.evaluate(() => window.liveGamePeers.map(peer => peer.connectionState)))
            .toEqual([...Array(hostPeersBefore).fill('closed'), 'connected']);
        await expect(callToggle(host)).toHaveText('Call joined');
        await expect(micOn(host)).toBeVisible();
        console.log('PASS Join muted decoded host audio and video on the phone with no phone capture; the host kept its original live tracks and call socket.');

        await guest.getByRole('button', { name: 'Unmute mic', exact: true }).tap();
        await expect(micOn(guest)).toBeVisible();
        await expect(peerRow(host, names[1])).toContainText('Mic on');
        await expect.poll(() => phoneCapture(guest)).toEqual({ requests: [['audio', 'video'], ['audio']],
            captures: 2, live: ['audio'], sending: ['audio'] });
        await guest.locator('[data-call-adult]').check();
        await guest.getByRole('button', { name: 'Turn camera on', exact: true }).tap();
        await expect(call(guest).getByRole('button', { name: 'Turn camera off', exact: true })).toBeVisible();
        await expect.poll(() => phoneCapture(guest)).toEqual({ requests: [['audio', 'video'], ['audio'], ['video']],
            captures: 3, live: ['audio', 'video'], sending: ['audio', 'video'] });
        const hearing = await snapshot(host);
        await playBoth(host);
        await verifyAdvancing(host, hearing);
        console.log('PASS after the phone explicitly unmuted and turned its camera on, the host decoded its audio and portrait frames.');

        for (let step = 0; ; step++) {
            await expect.poll(() => ['south', 'west'].includes(hostView()?.match?.turn)).toBe(true);
            if (hostView().match.turn === 'west') break;
            expect(step).toBeLessThan(4);
            const revision = hostView().match.revision;
            await host.locator('[data-spades-card]:enabled').first().click();
            await expect.poll(() => hostView().match.revision).toBeGreaterThan(revision);
        }
        await expect.poll(() => guestView()?.match?.turn).toBe('west');
        const choice = guest.locator('[data-spades-card]:enabled').first();
        const choiceId = await choice.getAttribute('data-spades-card');
        const played = guestView().match.hand.find(card => String(card.id) === choiceId);
        await choice.tap();
        // If West completed the trick, its card has moved to the last trick.
        await expect.poll(() => hostView()?.match?.counts?.west).toBe(11);
        const { trick, lastTrick } = hostView().match;
        expect(cardName(trick.find(card => card.seat === 'west') ?? lastTrick.find(card => card.seat === 'west'))).toBe(cardName(played));
        await expect(guest.locator('[data-spades-card]')).toHaveCount(11);
        expect(guestView().id).toBe(seated.id);
        expect(errors).toEqual([]);
        console.log('PASS the phone resumed play from West with', cardName(played), 'in the same match.');
        console.log('Phone socket connections by path:', JSON.stringify(Object.fromEntries(phoneSockets.map(path => [path, phone.opened(path)]))));
    } catch (error) {
        for (const page of pages) {
            if (page.isClosed()) continue;
            console.error('Diagnostic', await page.evaluate(() => ({
                connection: document.querySelector('[data-connection]')?.textContent,
                room: document.querySelector('[data-chat-context]')?.textContent,
                spades: document.querySelector('[data-spades-status]')?.textContent,
                call: document.querySelector('[data-call-status]')?.textContent,
                captureError: window.liveCaptureError, captureRequests: window.liveCaptureRequests,
                captures: JSON.stringify(window.liveCaptureReturns),
                peers: window.liveGamePeers?.map(peer => [peer.connectionState, peer.iceConnectionState]),
                media: [...document.querySelectorAll('[data-call-peers] audio, [data-call-peers] video')].map(el =>
                    ({ media: el.tagName, time: el.currentTime, muted: el.muted, paused: el.paused, ready: el.readyState, width: el.videoWidth }))
            })).catch(reason => String(reason)));
        }
        throw error;
    }
}
