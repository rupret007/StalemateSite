// Policy-event fixtures, not real-provider or physical-device acceptance.
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { test, expect } = require('@playwright/test');
const { hangoutRelayWsBase } = require('../../scripts/lib/e2e-test-server.cjs');

const ROOT = '/r/45662413410ed051/';
const KEY = 'local-preview-key-0001';
const VIDEO = 'BtnyqIHTDMM';
const FAKE_YT = path.join(__dirname, 'support/fake-youtube.js');
const contexts = new Set();
test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium covers policy-event recovery');
test.afterEach(async () => {
    await Promise.all([...contexts].map(context => context.close()));
    contexts.clear();
});

async function visitor(browser, blocked, policy = {}) {
    const context = await browser.newContext();
    contexts.add(context);
    await context.addInitScript(({ blocked, policy }) => {
        window.__ytAutoplayControl = { blocked, deferPlaying: false, playCalls: 0, seekCalls: 0, blockedEvents: 0, players: [], ...policy };
        window.__autoplayTrustedTap = false;
        document.addEventListener('click', event => {
            if (event.target.closest('[data-tap], [data-act-tap]')) window.__autoplayTrustedTap = event.isTrusted;
        }, true);
        const addListener = EventTarget.prototype.addEventListener;
        EventTarget.prototype.addEventListener = function (type, listener, options) {
            if (type === 'click' && this instanceof HTMLElement && this.matches('[data-act-tap]')) {
                const callback = listener;
                listener = function (event) {
                    window.__autoplayInTap = event.isTrusted;
                    try { return callback.call(this, event); }
                    finally { window.__autoplayInTap = false; }
                };
            }
            return addListener.call(this, type, listener, options);
        };
    }, { blocked, policy });
    await context.route(/youtube\.com|ytimg|googlevideo/, route => route.abort());
    await context.route('https://www.youtube.com/iframe_api', route => route.fulfill({ path: FAKE_YT, contentType: 'text/javascript' }));
    const page = await context.newPage();
    let videoPublications = 0;
    page.on('websocket', socket => socket.on('framesent', ({ payload }) => {
        try {
            const frame = JSON.parse(String(payload));
            if (frame.t === 'act' && frame.kind === 'video') videoPublications += 1;
        } catch (_) { /* Encrypted/private and non-JSON frames are handled separately. */ }
    }));
    return { page, publications: async () => videoPublications + await page.evaluate(() => window.__autoplayHostPublications || 0) };
}

async function pair(browser, baseURL, surface, blocked = 'guest', { hostPolicy = {}, guestPolicy = {}, lateGuest = false } = {}) {
    const host = await visitor(browser, blocked === 'host', hostPolicy);
    const guest = await visitor(browser, blocked === 'guest', guestPolicy);
    const relay = hangoutRelayWsBase(baseURL, 'watch-autoplay-' + randomUUID());
    let joinGuest;
    if (surface === 'private') {
        await host.page.goto(ROOT + '?preview=' + KEY + '&relay=' + encodeURIComponent(relay));
        await host.page.fill('[data-name]', 'AutoplayHost');
        await host.page.check('[data-room-age13]');
        await host.page.click('[data-enter]');
        await expect(host.page.locator('[data-room]')).toBeVisible();
        await guest.page.goto(host.page.url());
        await guest.page.fill('[data-name]', 'AutoplayGuest');
        await guest.page.check('[data-room-age13]');
        await guest.page.click('[data-enter]');
        await expect(host.page.locator('[data-peers]')).toContainText('AutoplayGuest');
        await guest.page.evaluate(() => {
            const seal = window.HangoutCore.seal;
            window.__autoplayHostPublications = 0;
            window.HangoutCore.seal = function (key, message) {
                if (message.type === 'host' && message.body?.kind === 'video') window.__autoplayHostPublications += 1;
                return seal.call(this, key, message);
            };
        });
    } else {
        const channel = surface === 'paint' ? '#bobross-autoplay' : '#watch-autoplay';
        const joinLobbyChannel = async (visitor, nick) => {
            await visitor.page.goto(ROOT + 'lobby/?preview=' + KEY + '&relay=' + encodeURIComponent(relay));
            await visitor.page.fill('[data-nick]', nick);
            await visitor.page.click('[data-enter]');
            await expect(visitor.page.locator('[data-app]')).toBeVisible();
            await visitor.page.fill('[data-text]', '/join ' + channel);
            await visitor.page.press('[data-text]', 'Enter');
            await expect.poll(() => visitor.page.evaluate(() => window.__lobby.active)).toBe(channel);
        };
        // A normal guest founder receives @ through the actual local relay.
        await joinLobbyChannel(host, 'AutoplayHost');
        joinGuest = async () => {
            await joinLobbyChannel(guest, 'AutoplayGuest');
            await expect.poll(() => host.page.evaluate(ch => window.__lobby.chans.get(ch).names.length, channel)).toBe(2);
            expect(await guest.page.evaluate(ch => window.__lobby.chans.get(ch).names.find(n => n.nick === window.__lobby.me).prefix, channel)).toBe('');
        };
        if (!lateGuest) await joinGuest();
    }
    const tap = surface === 'private' ? '[data-tap]' : '[data-act-tap]';
    const shared = page => page.evaluate(surface => {
        const video = surface === 'private' ? window.__hangout.state.video : window.__lobbyRoom.state.room.video;
        return video && { source: video.source, playing: video.playing, pos: video.pos };
    }, surface);
    const selectVideo = async (id = VIDEO) => {
        if (surface === 'private') await host.page.click('[data-pick-yt="' + id + '"]');
        else {
            await host.page.fill('[data-act-url]', 'https://youtu.be/' + id);
            await host.page.press('[data-act-url]', 'Enter');
        }
    };
    const load = async () => {
        await selectVideo();
        await expect.poll(() => guest.page.evaluate(() => window.__ytLog?.length || 0)).toBe(1);
        await expect.poll(async () => (await shared(guest.page))?.source.id).toBe(VIDEO);
    };
    return { host, guest, tap, shared, load, selectVideo, joinGuest };
}

async function expectBlocked(page, tap) {
    await expect.poll(() => page.evaluate(() => window.__ytAutoplayControl.blockedEvents)).toBeGreaterThan(0);
    // This UI assertion is the old-code negative: void playVideo() has no catch.
    await expect(page.locator(tap)).toBeVisible();
    expect(await page.evaluate(() => window.__ytLog[0].getPlayerState())).not.toBe(1);
}

async function deliverStaleBlocked(page) {
    await page.evaluate(() => {
        window.__ytAutoplayControl.players[0].emitAutoplayBlocked();
        return new Promise(resolve => requestAnimationFrame(() => resolve()));
    });
}

const providerPosition = page => page.evaluate(() => window.__ytLog.at(-1).getCurrentTime());

for (const surface of ['private', 'channel']) {
    test(surface + ' guest retries void YouTube play with a trusted tap and waits for actual playback', async ({ browser, baseURL }) => {
        const room = await pair(browser, baseURL, surface);
        await room.load();
        await expectBlocked(room.guest.page, room.tap);
        const publications = await room.guest.publications();
        const playCalls = await room.guest.page.evaluate(requiresTap => {
            const policy = window.__ytAutoplayControl;
            policy.blocked = false; policy.deferPlaying = true;
            policy.requiresTap = requiresTap;
            return policy.playCalls;
        }, surface === 'channel');
        if (surface === 'channel') {
            await expect(room.guest.page.locator(room.tap)).toHaveText('Play with sound');
            await room.guest.page.locator(room.tap).focus();
        }
        await room.guest.page.click(room.tap);
        await expect.poll(() => room.guest.page.evaluate(() => window.__ytAutoplayControl.playCalls)).toBeGreaterThan(playCalls);
        expect(await room.guest.page.evaluate(() => window.__autoplayTrustedTap)).toBe(true);
        if (surface === 'channel') expect(await room.guest.page.evaluate(() => window.__ytAutoplayControl.playCallsInTap)).toBe(1);
        expect(await room.guest.page.evaluate(() => window.__ytLog[0].getPlayerState())).not.toBe(1);
        await expect(room.guest.page.locator(room.tap)).toBeVisible();
        await room.guest.page.evaluate(() => window.__ytAutoplayControl.players[0].finishPlayback());
        await expect(room.guest.page.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
        await expect(room.guest.page.locator(room.tap)).toBeHidden();
        if (surface === 'channel') {
            await expect(room.guest.page.getByRole('button', { name: 'Mute video', exact: true })).toBeFocused();
        }
        // A delayed denial from the earlier attempt must not re-latch the
        // prompt or suspend synchronization after playback has recovered.
        await deliverStaleBlocked(room.guest.page);
        expect(await room.guest.page.locator(room.tap).evaluate(node => node.hidden)).toBe(true);
        expect(await room.guest.publications()).toBe(publications);
        expect((await room.shared(room.host.page)).playing).toBe(true);
        expect((await room.shared(room.guest.page)).playing).toBe(true);
    });

    test(surface + ' blocked host keeps shared playback requested across automatic synchronization', async ({ browser, baseURL }) => {
        const room = await pair(browser, baseURL, surface, 'host');
        await room.load();
        await expectBlocked(room.host.page, room.tap);
        const calls = await room.host.page.evaluate(() => window.__ytAutoplayControl.playCalls);
        // Cross both the 900ms applying window and the real 2s host interval.
        // No clock override: the relay timestamps and client timer stay genuine.
        await room.host.page.waitForTimeout(2300);
        expect((await room.shared(room.host.page)).playing).toBe(true);
        expect((await room.shared(room.guest.page)).playing).toBe(true);
        expect(await room.host.page.evaluate(() => window.__ytAutoplayControl.playCalls)).toBe(calls);
        await expect(room.host.page.locator(room.tap)).toBeVisible();
    });

    test(surface + ' delayed autoplay policy callbacks cannot revive prompts after shared pause or teardown', async ({ browser, baseURL }) => {
        const room = await pair(browser, baseURL, surface);
        await room.load();
        await expectBlocked(room.guest.page, room.tap);
        // Guest readiness is independent of the host iframe. Wait for actual
        // host playback before asking that player's controls to pause it.
        await expect.poll(() => room.host.page.evaluate(() => window.__ytLog?.[0]?.getPlayerState())).toBe(1);
        await room.host.page.evaluate(() => window.__ytLog[0].pauseVideo());
        await expect.poll(async () => (await room.shared(room.guest.page))?.playing).toBe(false);
        expect(await room.guest.page.locator(room.tap).evaluate(node => node.hidden)).toBe(true);
        await deliverStaleBlocked(room.guest.page);
        expect(await room.guest.page.locator(room.tap).evaluate(node => node.hidden)).toBe(true);
        if (surface === 'private') {
            await room.guest.page.evaluate(() => window.__hangout.ws.close(4401, 'Synthetic session expiry'));
            await expect.poll(() => room.guest.page.evaluate(() => window.__hangout.ended)).toBe(true);
        } else {
            await room.guest.page.fill('[data-text]', '/part #watch-autoplay');
            await room.guest.page.press('[data-text]', 'Enter');
            await expect.poll(() => room.guest.page.evaluate(() => window.__lobbyRoom.state.ch)).toBe(null);
        }
        await deliverStaleBlocked(room.guest.page);
        // Check hidden itself: a closed room's ancestor must not mask revival.
        expect(await room.guest.page.locator(room.tap).evaluate(node => node.hidden)).toBe(true);
    });

    test(surface + ' host pause and play remain authoritative inside the initial synchronization window', async ({ browser, baseURL }) => {
        const room = await pair(browser, baseURL, surface);
        // Keep Date.now inside the 900ms command-echo window while actual
        // browser timers, YouTube callbacks, signatures and sockets still run.
        await room.host.page.clock.setFixedTime(new Date());
        await room.load();
        await expect.poll(() => room.host.page.evaluate(() => window.__ytLog?.[0]?.getPlayerState())).toBe(1);
        await room.host.page.evaluate(() => window.__ytLog[0].pauseVideo());
        await expect.poll(async () => (await room.shared(room.guest.page))?.playing).toBe(false);
        await room.host.page.evaluate(() => window.__ytLog[0].playVideo());
        await expect.poll(async () => (await room.shared(room.guest.page))?.playing).toBe(true);
    });

    test(surface + ' an initializing paused host cannot publish shared pause before delayed autoplay denial', async ({ browser, baseURL }) => {
        const room = await pair(browser, baseURL, surface, 'host', { hostPolicy: { emitPausedOnBlocked: true, blockedDelayMs: 600 } });
        await room.load();
        await expectBlocked(room.host.page, room.tap);
        expect((await room.shared(room.host.page)).playing).toBe(true);
        expect((await room.shared(room.guest.page)).playing).toBe(true);
    });

    test(surface + ' a host can scrub an initially paused source that has never played', async ({ browser, baseURL }) => {
        const room = await pair(browser, baseURL, surface, 'guest', { hostPolicy: { deferReady: true } });
        await room.load(); await expectBlocked(room.guest.page, room.tap);
        await expect.poll(() => room.host.page.evaluate(() => window.__ytLog?.length || 0)).toBe(1);
        expect(await room.host.page.evaluate(() => window.__ytAutoplayControl.readyEvents || 0)).toBe(0);
        if (surface === 'private') { await room.host.page.click('[data-bob-toggle]'); await room.host.page.click('[data-bob-hold]'); }
        else await room.host.page.evaluate(video => window.__lobby.ws.send(JSON.stringify({ t: 'act', kind: 'video', ch: '#watch-autoplay', source: video.source, playing: false, pos: 0 })), await room.shared(room.host.page));
        await expect.poll(async () => (await room.shared(room.guest.page))?.playing).toBe(false);
        await room.host.page.evaluate(() => window.__ytAutoplayControl.players[0].finishReady());
        await expect.poll(() => room.host.page.evaluate(() => window.__ytAutoplayControl.readyEvents || 0)).toBe(1);
        expect(await room.host.page.evaluate(() => window.__ytLog[0].getPlayerState())).toBe(2);
        await room.host.page.evaluate(() => window.__ytLog[0].seekTo(42));
        await expect.poll(async () => (await room.shared(room.guest.page))?.pos).toBeCloseTo(42, 1);
        expect((await room.shared(room.guest.page)).playing).toBe(false);
    });
}

test('Paint Along restores muted or silent lesson audio on each device', async ({ browser, baseURL }) => {
    const room = await pair(browser, baseURL, 'paint', 'none', { hostPolicy: { volume: 0 }, guestPolicy: { muted: true } });
    const hostSound = room.host.page.locator('[data-act-sound]');
    const guestSound = room.guest.page.locator('[data-act-sound]');
    const soundState = page => page.evaluate(() => {
        const player = window.__ytLog[0];
        return { muted: player.isMuted(), volume: player.getVolume() };
    });
    for (const { page } of [room.host, room.guest]) {
        await expect(page.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
        await expect(page.locator('[data-act-sound]')).toHaveText('Unmute video');
    }
    const publications = await room.guest.publications();
    await hostSound.click();
    await expect(hostSound).toHaveText('Mute video');
    expect(await soundState(room.host.page)).toEqual({ muted: false, volume: 70 });
    expect(await soundState(room.guest.page)).toEqual({ muted: true, volume: 100 });

    await guestSound.click();
    await expect(guestSound).toHaveText('Mute video');
    expect(await soundState(room.guest.page)).toEqual({ muted: false, volume: 100 });
    await guestSound.click();
    await expect(guestSound).toHaveText('Unmute video');
    expect(await soundState(room.host.page)).toEqual({ muted: false, volume: 70 });
    expect(await room.guest.publications()).toBe(publications);
    expect((await room.shared(room.host.page)).playing).toBe(true);
    expect((await room.shared(room.guest.page)).playing).toBe(true);
});

for (const surface of ['paint', 'channel']) {
    test(`${surface} keeps the guest video muted when the host changes the source`, async ({ browser, baseURL }) => {
        const room = await pair(browser, baseURL, surface, 'none');
        if (surface === 'channel') await room.load();
        const host = room.host.page;
        const guest = room.guest.page;
        const sound = guest.locator('[data-act-sound]');
        const playing = page => page.locator('[data-fake-yt]');
        await expect(playing(guest)).toHaveAttribute('data-state', 'playing');
        await expect(sound).toHaveText('Mute video');
        await sound.click();
        await expect(sound).toHaveText('Unmute video');
        await guest.evaluate(() => {
            const Player = window.YT.Player;
            window.__mutedOnPlay = [];
            window.YT.Player = function (...args) {
                const player = new Player(...args);
                const play = player.playVideo;
                player.playVideo = () => {
                    window.__mutedOnPlay.push(player.isMuted());
                    play();
                };
                return player;
            };
        });
        const next = 'sS-hNYgDUak';
        const publications = await room.guest.publications();
        if (surface === 'paint') {
            await host.getByText('Choose a lesson', { exact: true }).click();
            await host.getByRole('button', { name: 'S7 E11 · Grey Winter', exact: true }).click();
        } else {
            // A browser may still require a human gesture to resume playback.
            await guest.evaluate(() => { window.__ytAutoplayControl.requiresTap = true; });
            const url = host.getByRole('textbox', { name: 'YouTube URL' });
            await url.fill('https://youtu.be/' + next);
            await url.press('Enter');
        }
        await expect(playing(guest)).toHaveAttribute('data-video-id', next);
        await expect.poll(() => guest.evaluate(() => window.__mutedOnPlay[0])).toBe(true);
        if (surface === 'channel') {
            const retry = guest.locator(room.tap);
            await expect(retry).toHaveText('Play muted');
            await retry.click();
            expect(await guest.evaluate(() => window.__autoplayTrustedTap)).toBe(true);
        }
        await expect(playing(guest)).toHaveAttribute('data-state', 'playing');
        await expect(sound).toHaveText('Unmute video');
        expect(await guest.evaluate(() => window.__mutedOnPlay.every(Boolean))).toBe(true);
        await expect(host.locator('[data-act-sound]')).toHaveText('Mute video');
        expect(await room.guest.publications()).toBe(publications);
    });

    test(`${surface} catches up on the first confirmed playback after one late guest tap`, async ({ browser, baseURL }) => {
        const room = await pair(browser, baseURL, surface, 'none');
        if (surface === 'channel') await room.load();
        const host = room.host.page, guest = room.guest.page;
        await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
        await guest.getByRole('button', { name: 'Mute video', exact: true }).click();
        await guest.evaluate(() => Object.assign(window.__ytAutoplayControl, {
            deferReady: true, requiresTap: true, deferPlaying: true,
            bufferDeferredPlay: true, ignoreSeekBeforePlaying: true
        }));
        const next = 'sS-hNYgDUak';
        if (surface === 'paint') {
            await host.getByText('Choose a lesson', { exact: true }).click();
            await host.getByRole('button', { name: 'S7 E11 · Grey Winter', exact: true }).click();
        } else await room.selectVideo(next);
        await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', next);
        await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
        await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', next);
        expect(await guest.evaluate(() => window.__ytAutoplayControl.readyEvents)).toBe(1);
        await host.evaluate(() => window.__ytLog[1].seekTo(43));
        await expect.poll(async () => (await room.shared(guest)).pos).toBeGreaterThanOrEqual(43);
        await guest.evaluate(() => window.__ytAutoplayControl.players[1].finishReady());
        const retry = guest.locator(room.tap);
        await expect(retry).toHaveText('Play muted');
        const publications = await room.guest.publications();
        await retry.click();
        await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'buffering');
        const atTap = await guest.evaluate(() => {
            const p = window.__ytAutoplayControl;
            return { tap: window.__autoplayTrustedTap, play: p.playCalls, seek: p.seekCalls, inTap: p.playCallsInTap };
        });
        expect(atTap).toMatchObject({ tap: true, inTap: 1 });

        // A host update during this guest's buffering must not restart the provider.
        await host.evaluate(() => window.__ytLog[1].seekTo(71));
        await expect.poll(async () => (await room.shared(guest)).pos).toBeGreaterThanOrEqual(71);
        // Cross a full real 2s synchronization cycle while the provider still buffers.
        await guest.waitForTimeout(2200);
        const hostBefore = await providerPosition(host);
        const recovered = await guest.evaluate(() => {
            const p = window.__ytAutoplayControl;
            const commands = { play: p.playCalls, seek: p.seekCalls };
            p.players[1].finishPlayback();
            const { state, player } = window.__lobbyRoom;
            const expected = window.HangoutCore.expectedPosition(state.room.video, state.clock.relayNow());
            const actual = player.yt.getCurrentTime();
            return { ...commands, actual, gap: Math.abs(actual - expected), muted: player.yt.isMuted() };
        });
        const hostAfter = await providerPosition(host);
        // Inspect in the provider event's browser turn: a later retry tick must
        // not be the first time a guest joins the rest of the room's timeline.
        expect(recovered.gap).toBeLessThan(1);
        expect(recovered.actual).toBeGreaterThanOrEqual(hostBefore - 1);
        expect(recovered.actual).toBeLessThanOrEqual(hostAfter + 1);
        expect(recovered).toMatchObject({ play: atTap.play, seek: atTap.seek, muted: true });
        await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
        await expect(retry).toBeHidden();
        await expect(guest.getByRole('button', { name: 'Unmute video', exact: true })).toBeVisible();
        expect(await room.guest.publications()).toBe(publications);
    });

    test(`${surface} quiet room starts the late guest near the host despite a fast device clock`, async ({ browser, baseURL }) => {
        const room = await pair(browser, baseURL, surface, 'none', { lateGuest: true });
        const host = room.host.page, guest = room.guest.page;
        if (surface === 'channel') await room.selectVideo();
        await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
        await host.evaluate(() => window.__ytLog[0].seekTo(36));
        await expect.poll(async () => (await room.shared(host)).pos).toBeGreaterThanOrEqual(36);
        const publications = await room.host.publications();
        await guest.clock.install({ time: new Date(Date.now() + 30000) });
        const before = await providerPosition(host);
        await room.joinGuest();
        await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
        const actual = await providerPosition(guest);
        const after = await providerPosition(host);
        expect(await room.host.publications()).toBe(publications);
        expect(actual).toBeGreaterThanOrEqual(before - 1);
        expect(actual).toBeLessThanOrEqual(after + 1);
    });

    test(`${surface} keeps a late guest paused at the latest room position until the host plays`, async ({ browser, baseURL }) => {
        const room = await pair(browser, baseURL, surface, 'none', {
            lateGuest: true, guestPolicy: { startCued: true }
        });
        const host = room.host.page, guest = room.guest.page;
        if (surface === 'channel') await room.selectVideo();
        await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
        await host.evaluate(() => {
            const player = window.__ytLog.at(-1);
            player.pauseVideo();
            player.seekTo(52);
        });
        await expect.poll(() => room.shared(host)).toMatchObject({ playing: false, pos: 52 });

        await room.joinGuest();
        const guestPlayer = guest.locator('[data-fake-yt]');
        await expect(guestPlayer).toHaveAttribute('data-state', 'cued');
        await expect.poll(() => providerPosition(guest)).toBe(52);
        await host.evaluate(() => window.__ytLog.at(-1).seekTo(85));
        await expect.poll(() => room.shared(guest)).toMatchObject({ playing: false, pos: 85 });
        await expect.poll(() => providerPosition(guest)).toBe(85);
        expect(await guest.evaluate(() => window.__ytAutoplayControl.playStarts || [])).toEqual([]);

        await host.evaluate(() => window.__ytLog.at(-1).playVideo());
        await expect(guestPlayer).toHaveAttribute('data-state', 'playing');
        expect(await guest.evaluate(() => window.__ytAutoplayControl.playStarts)).toEqual([85]);
    });
}

test('Paint Along host buffering does not pause the lesson for the guest', async ({ browser, baseURL }) => {
    const room = await pair(browser, baseURL, 'paint', 'none');
    const host = room.host.page, guest = room.guest.page;
    await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    const publications = await room.host.publications();
    await host.evaluate(() => window.__ytAutoplayControl.players[0].startBuffering());
    // Cross the host's actual 2s publish interval before the provider resumes.
    await host.waitForTimeout(2200);
    expect((await room.shared(guest)).playing).toBe(true);
    expect(await room.host.publications()).toBe(publications);
    const beforeResume = await providerPosition(guest);
    await host.evaluate(() => window.__ytAutoplayControl.players[0].finishPlayback());
    await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    await expect.poll(async () => {
        const hostTime = await providerPosition(host);
        const guestTime = await providerPosition(guest);
        return Math.abs(hostTime - guestTime);
    }).toBeLessThan(1);
    expect(await room.host.publications()).toBe(publications);
    expect(await providerPosition(guest)).toBeGreaterThanOrEqual(beforeResume);
});

test('Paint Along applies an intentional host scrub even when the player buffers', async ({ browser, baseURL }) => {
    const room = await pair(browser, baseURL, 'paint', 'none');
    const host = room.host.page, guest = room.guest.page;
    await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    await host.evaluate(() => {
        window.__ytAutoplayControl.bufferNextSeek = true;
        window.__ytLog[0].seekTo(42);
    });
    await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'buffering');
    await host.evaluate(() => window.__ytAutoplayControl.players[0].finishPlayback());
    await expect.poll(async () => (await room.shared(guest)).pos).toBeGreaterThanOrEqual(42);
    await expect.poll(() => providerPosition(guest)).toBeGreaterThanOrEqual(42);
    expect((await room.shared(guest)).playing).toBe(true);
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
});

test('Paint Along preserves a small deliberate host scrub through a long buffer', async ({ browser, baseURL }) => {
    const room = await pair(browser, baseURL, 'paint', 'none');
    const host = room.host.page, guest = room.guest.page;
    await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    await host.evaluate(() => window.__ytLog[0].seekTo(42));
    await expect.poll(async () => (await room.shared(guest)).pos).toBeGreaterThanOrEqual(42);

    const publications = await room.host.publications();
    const priorTimestamp = await guest.evaluate(() => window.__lobbyRoom.state.room.video.t);
    const target = await host.evaluate(() => {
        const player = window.__ytLog[0];
        const target = player.getCurrentTime() - 0.75;
        window.__ytAutoplayControl.bufferNextSeek = true;
        player.seekTo(target);
        return target;
    });
    await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'buffering');
    // Allow the synthetic provider stall to cross a normal publish interval.
    await host.waitForTimeout(2200);
    await host.evaluate(() => window.__ytAutoplayControl.players[0].finishPlayback());
    await expect.poll(() => guest.evaluate(({ priorTimestamp, target }) => {
        const video = window.__lobbyRoom.state.room.video;
        return video.t > priorTimestamp && video.playing ? Math.abs(video.pos - target) : Infinity;
    }, { priorTimestamp, target })).toBeLessThan(0.3);
    await expect.poll(room.host.publications).toBeGreaterThan(publications);
    expect((await room.shared(guest)).playing).toBe(true);
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
});

test('Paint Along shared pause wins over a late guest buffering callback', async ({ browser, baseURL }) => {
    const room = await pair(browser, baseURL, 'paint', 'none', {
        guestPolicy: { deferPlaying: true, bufferDeferredPlay: true }
    });
    const host = room.host.page, guest = room.guest.page;
    await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'buffering');
    const publications = await room.guest.publications();
    await host.evaluate(() => window.__ytLog[0].pauseVideo());
    await expect.poll(async () => (await room.shared(guest)).playing).toBe(false);
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'paused');
    const stillPaused = await guest.evaluate(() => {
        window.__ytAutoplayControl.players[0].finishPlayback();
        return window.__ytLog[0].getPlayerState() === window.YT.PlayerState.PAUSED;
    });
    expect(stillPaused).toBe(true);
    await expect(guest.locator(room.tap)).toBeHidden();
    expect(await room.guest.publications()).toBe(publications);
});

test('Paint Along lets the guest play after a correction that caused buffering', async ({ browser, baseURL }) => {
    const room = await pair(browser, baseURL, 'paint', 'none');
    const host = room.host.page, guest = room.guest.page;
    await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    await guest.evaluate(() => { window.__ytAutoplayControl.bufferNextSeek = true; });
    await host.evaluate(() => window.__ytLog[0].seekTo(43));
    await expect.poll(async () => (await room.shared(guest)).pos).toBeGreaterThanOrEqual(43);
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'buffering');
    const atSeek = await guest.evaluate(() => window.__ytAutoplayControl.seekCalls);
    // Buffer beyond the ordinary correction interval. Resuming cannot
    // immediately issue another seek and send the provider back to buffering.
    await guest.waitForTimeout(2200);
    const commands = await guest.evaluate(() => {
        const p = window.__ytAutoplayControl;
        const buffering = window.__ytLog[0].getPlayerState() === window.YT.PlayerState.BUFFERING;
        const before = p.seekCalls;
        p.players[0].finishPlayback();
        return { buffering, before, after: p.seekCalls };
    });
    expect(commands).toEqual({ buffering: true, before: atSeek, after: atSeek });
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
});

test('Paint Along host returning to the room does not rewind the lesson', async ({ browser, baseURL }) => {
    const room = await pair(browser, baseURL, 'paint', 'none');
    const host = room.host.page, guest = room.guest.page;
    await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    await host.evaluate(() => window.__ytLog[0].seekTo(36));
    await expect.poll(async () => (await room.shared(guest)).pos).toBeGreaterThanOrEqual(36);
    await expect.poll(() => providerPosition(guest)).toBeGreaterThanOrEqual(36);
    const original = await room.shared(guest);
    const publications = await room.host.publications();

    await host.evaluate(() => { window.__ytAutoplayControl.ignoreSeekBeforePlaying = true; });
    await host.locator('[data-tabs] [data-channel-key="#stalemate"]').click();
    await expect.poll(() => host.evaluate(() => window.__lobbyRoom.state.ch)).toBe(null);
    await host.locator('[data-tabs] [data-channel-key="#bobross-autoplay"]').click();
    await expect.poll(() => host.evaluate(() => window.__ytLog.length)).toBe(2);
    await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    // Cross the host's real 2s publishing cycle as well as the startup callback.
    await host.waitForTimeout(2200);
    expect(await room.host.publications()).toBe(publications);
    expect(await room.shared(guest)).toEqual(original);
    const [hostTime, guestTime] = await Promise.all([providerPosition(host), providerPosition(guest)]);
    expect(guestTime).toBeGreaterThan(36);
    expect(Math.abs(hostTime - guestTime)).toBeLessThan(1);
});

test('Paint Along keeps the guest video muted while switching tabs', async ({ browser, baseURL }) => {
    const room = await pair(browser, baseURL, 'paint', 'none');
    const host = room.host.page, guest = room.guest.page;
    const sound = guest.locator('[data-act-sound]');
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    await sound.click();
    await expect(sound).toHaveText('Unmute video');

    await guest.locator('[data-tabs] [data-channel-key="#stalemate"]').click();
    await expect(guest.locator('[data-act-video]')).toBeHidden();
    await host.getByText('Choose a lesson', { exact: true }).click();
    await host.getByRole('button', { name: 'S7 E11 · Grey Winter', exact: true }).click();
    await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', 'sS-hNYgDUak');
    await guest.locator('[data-tabs] [data-channel-key="#bobross-autoplay"]').click();
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-video-id', 'sS-hNYgDUak');
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    await expect(sound).toHaveText('Unmute video');
    expect(await guest.evaluate(() => window.__ytLog.at(-1).isMuted())).toBe(true);
    await expect(host.locator('[data-act-sound]')).toHaveText('Mute video');

    await sound.click();
    await expect(sound).toHaveText('Mute video');
    await guest.locator('[data-tabs] [data-channel-key="#stalemate"]').click();
    await guest.locator('[data-tabs] [data-channel-key="#bobross-autoplay"]').click();
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    await expect(sound).toHaveText('Mute video');
});

test('Paint Along stays in sync after a guest device clock is corrected mid-lesson', async ({ browser, baseURL }) => {
    const room = await pair(browser, baseURL, 'paint', 'none');
    const host = room.host.page, guest = room.guest.page;
    await expect(host.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    await expect(guest.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
    await expect.poll(() => guest.evaluate(() => window.__lobbyRoom.state.clock.offset)).not.toBeNull();
    await guest.evaluate(() => {
        const wallNow = Date.now.bind(Date);
        Date.now = () => wallNow() + 30000;
    });
    // A fresh relay time sample arrives with a real host seek. The guest's
    // wall clock correction must not move its playback away from the host.
    await host.evaluate(() => window.__ytLog[0].seekTo(36));
    await expect.poll(async () => (await room.shared(guest)).pos).toBeGreaterThanOrEqual(36);
    await expect.poll(async () => {
        const before = await providerPosition(host);
        const actual = await providerPosition(guest);
        const after = await providerPosition(host);
        return Math.max(0, before - actual, actual - after);
    }).toBeLessThan(1);
});

test('private guest readiness cannot stand in for the host iframe becoming ready', async ({ browser, baseURL }) => {
    const room = await pair(browser, baseURL, 'private', 'guest', { hostPolicy: { deferReady: true } });
    await room.load(); await expectBlocked(room.guest.page, room.tap);
    await expect.poll(() => room.host.page.evaluate(() => window.__ytLog?.length || 0)).toBe(1);
    expect(await room.host.page.evaluate(() => window.__ytAutoplayControl.readyEvents || 0)).toBe(0);
    // The provider is not ready to receive controls yet; its preready event
    // is deliberately ignored, and subsequent initial play remains shared.
    await room.host.page.evaluate(() => window.__ytLog[0].pauseVideo());
    await room.host.page.evaluate(() => window.__ytAutoplayControl.players[0].finishReady());
    await expect.poll(() => room.host.page.evaluate(() => window.__ytLog?.[0]?.getPlayerState())).toBe(1);
    expect((await room.shared(room.guest.page)).playing).toBe(true);
    await room.host.page.evaluate(() => window.__ytLog[0].pauseVideo());
    await expect.poll(async () => (await room.shared(room.guest.page))?.playing).toBe(false);
});

test('private delayed YouTube policy callback cannot revive its prompt after a paused file source', async ({ browser, baseURL }) => {
    const room = await pair(browser, baseURL, 'private');
    await room.load();
    await expectBlocked(room.guest.page, room.tap);
    // Send a genuine host-signed paused-file action. Keeping it paused isolates
    // the stale YouTube event from the independent native-file autoplay policy.
    await room.host.page.evaluate(async () => {
        const app = window.__hangout;
        const body = { kind: 'video', seq: Math.max(Date.now(), app.lastHostSeq + 1),
            source: { kind: 'file', id: 'manic' }, playing: false, pos: 0, t: app.clock.relayNow() };
        const bytes = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, app.hostPriv,
            new TextEncoder().encode(JSON.stringify(body))));
        const signature = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        await window.__hangoutSend({ type: 'host', body, sig: signature });
    });
    await expect.poll(async () => (await room.shared(room.guest.page))?.source.kind).toBe('file');
    await expect(room.guest.page.locator('[data-file]')).toBeVisible();
    expect(await room.guest.page.locator(room.tap).evaluate(node => node.hidden)).toBe(true);
    await deliverStaleBlocked(room.guest.page);
    expect(await room.guest.page.locator(room.tap).evaluate(node => node.hidden)).toBe(true);
});

for (const surface of ['paint', 'channel']) {
    test(`${surface} provider-ended guest stays stopped until the host restarts the video`, async ({ browser, baseURL }) => {
        const duration = 1;
        const { host, guest, tap, shared, load, selectVideo } = await pair(browser, baseURL, surface, 'host', {
            guestPolicy: { duration }
        });
        if (surface === 'channel') await load();
        else await expect(guest.page.locator('[data-fake-yt]')).toHaveAttribute('data-state', 'playing');
        await expectBlocked(host.page, tap);
        expect((await shared(guest.page)).playing).toBe(true);
        await expect.poll(() => guest.page.evaluate(() => window.__ytLog[0].getCurrentTime())).toBeGreaterThanOrEqual(duration);
        const before = await guest.page.evaluate(() => {
            const policy = window.__ytAutoplayControl;
            policy.players[0].finishAtEnd();
            return { reads: policy.playerStateReads, plays: policy.playCalls };
        });
        // Let one ordinary room correction read the provider's terminal state.
        await expect.poll(() => guest.page.evaluate(() => window.__ytAutoplayControl.playerStateReads)).toBeGreaterThan(before.reads);
        const after = await guest.page.evaluate(() => ({
            phase: window.__ytLog[0].getPlayerState(), plays: window.__ytAutoplayControl.playCalls
        }));
        expect(after).toEqual({ phase: 0, plays: before.plays });

        // A deliberate same-source restart puts the room back inside its known duration.
        if (surface === 'channel') await selectVideo();
        else {
            const id = (await shared(guest.page)).source.id;
            await host.page.getByText('Choose a lesson', { exact: true }).click();
            await host.page.locator(`[data-lesson="${id}"]`).click();
        }
        await expect.poll(() => guest.page.evaluate(() => window.__ytAutoplayControl.playCalls)).toBeGreaterThan(before.plays);
        await expect.poll(() => guest.page.evaluate(() => window.__ytLog[0].getPlayerState())).toBe(1);
    });
}
