/* #stalemate lobby client. Hidden preview. Everything is rendered with textContent;
 * the server enforces permissions, rate limits and public-content policies. */
import * as entrance from '../entry-sites.mjs';
import { createChatAnnouncements } from './chat-announcements.mjs';
import { createEntrySharing } from './entry-sharing.mjs';
import { mountGameNightSound, unlockGameNightAudio } from './game-night-audio.mjs';
import { createIdleHeartbeat } from './idle-heartbeat.mjs';
import { discordCallLink, externalGameLink, gameInviteCode, GAME_NIGHT_LOBBY_ORDER, gameNightDescriptions, gameNightInvite, gameNightLabels, gameNightReturnHint, gameNightRoomName, multiplayerCover, newGameNightRoomName, placeArcadePanelInLobbyOrder, watchWaitingText, webJamRoomName } from './game-night.mjs';
(() => {
    'use strict';
    const { createEntrySiteRegistry, entryBadge, entryReturn, entrySourceFromParams, normalizeEntrySource, ENTRY_HANDOFF_KEY, entryHandoff,
        readEntryHandoff, KEEP_ROOM_INTENT_KEY, KEEP_ROOM_INTENT_TTL, keepRoomIntent, readKeepRoomIntent, consumeKeepRoomIntent,
        GAME_NIGHT_QUERY, gameNightEntry, gameNightFragment, openRoomTarget, openRoomFragment } = entrance;
    const $ = (s, el = document) => el.querySelector(s);
    const $$ = (s, el = document) => [...el.querySelectorAll(s)];
    const musicPlatform = detectMusicPlatform();
    const fullscreenButton = $('[data-fullscreen]');
    const fullscreenRoot = document.documentElement;
    const gameStage = $('[data-game-night]');
    const videoActivity = $('[data-activity]');
    const videoPlayer = $('[data-act-player]');
    const videoStatus = $('[data-act-video-status]');
    const compactVideoScreen = window.matchMedia?.(
        '(max-width: 900px), (max-width: 980px) and (max-height: 450px) and (orientation: landscape)'
    );
    const gameBoardSelector = ':is([data-card-table], [data-chess-playing])';
    const playfieldSelector = '.tris-primary canvas, [data-race-track], [data-brick-board],'
        + ' .mania-own button[tabindex="0"], #board button[tabindex="0"]';
    const nativeFullscreen = () => document.fullscreenElement === fullscreenRoot;
    const canUseNativeFullscreen = () => document.fullscreenEnabled && typeof fullscreenRoot.requestFullscreen === 'function';
    const openGameBoard = () => document.body.dataset.show === 'chat' && !gameStage.hidden
        ? gameStage.querySelector(`:scope > details[open]:not([hidden]) ${gameBoardSelector}:not([hidden])`)
        : null;
    let gameFullscreen = '', fullscreenPending = false;
    let expandedVideo = null;
    let inRoomMusic = null;
    let musicTabRef = null;
    // Ephemeral room reference only. Never retain the iframe or its invitation.
    let interruptedMusic = null, requestedMusicReturn = null;
    function canReturnToMusic(offer) {
        return !!interruptedMusic && offer === gameReturnOffer && offer?.ref === interruptedMusic.ref
            && offer.room === interruptedMusic.room && !shieldActive && roomMusic;
    }
    function currentVideoRoom() {
        if (document.body.dataset.show !== 'chat' || videoActivity.hidden || !videoActivity.open
            || videoPlayer.hidden || $('#chat-pane').dataset.activityView === 'chat') return null;
        return app.chans.get(app.active) || null;
    }

    const stageSwitch = $('.stage-switch');
    const stageMedia = $('[data-stage-media]');
    const stagePeople = $('[data-stage-people]');
    const cameraStrip = $('[data-act-camera-strip]');
    function revealPlayback() {
        // Keep the host's search and page, but clear the space above the player.
        $('[data-paint-lessons]').open = false;
        videoActivity.scrollTop = 0;
    }
    function selectStage(people) {
        if (!expandedVideo) return;
        expandedVideo.people = people;
        reflectFullscreen();
        revealPlayback();
        room()?.playCameras();
    }
    stageMedia.addEventListener('click', () => selectStage(false));
    stagePeople.addEventListener('click', () => selectStage(true));
    new MutationObserver(reflectFullscreen).observe(cameraStrip, { attributes: true, attributeFilter: ['hidden'] });

    function expandableVideoRoom() {
        const room = currentVideoRoom();
        if (!cameraStrip.hidden && room) return room;
        if (!compactVideoScreen?.matches) return null;
        if (!room || videoStatus.textContent) return null;
        const { width, height } = videoPlayer.getBoundingClientRect();
        // The YouTube controls need a player viewport of at least 200 × 200.
        return width > 0 && height > 0 && (width < 200 || height < 200) ? room : null;
    }

    function reflectFullscreen() {
        const board = openGameBoard();
        const native = nativeFullscreen();
        if (gameFullscreen === 'native' && !native) gameFullscreen = '';
        if (gameFullscreen && !board) {
            if (gameFullscreen === 'native' && native) void document.exitFullscreen().catch(() => {});
            gameFullscreen = '';
        }

        const videoClosed = expandedVideo && expandedVideo.room !== currentVideoRoom();
        const videoButtonFocused = videoClosed && document.activeElement === fullscreenButton;
        if (videoClosed) expandedVideo = null;
        const videoExpanded = Boolean(expandedVideo);
        const restoreFocus = stageSwitch.contains(document.activeElement);
        stageSwitch.hidden = !videoExpanded || cameraStrip.hidden;
        if (stageSwitch.hidden && expandedVideo) expandedVideo.people = false;
        const people = Boolean(expandedVideo?.people);
        document.body.toggleAttribute('data-people-view', people);
        stageMedia.textContent = expandedVideo?.room.kind === 'bobross' ? 'Lesson' : 'Video';
        stageMedia.setAttribute('aria-pressed', String(!people));
        stagePeople.setAttribute('aria-pressed', String(people));
        if (restoreFocus && stageSwitch.hidden && videoExpanded) fullscreenButton.focus({ preventScroll: true });
        document.body.toggleAttribute('data-video-expanded', videoExpanded);
        const video = !native && !board && !videoExpanded && expandableVideoRoom();
        const active = native || gameFullscreen === 'expanded' || videoExpanded;
        document.body.toggleAttribute('data-game-expanded', Boolean(gameFullscreen));
        fullscreenButton.hidden = !canUseNativeFullscreen() && !board && !active && !video;
        fullscreenButton.toggleAttribute('data-game-view', Boolean(board || gameFullscreen));
        fullscreenButton.toggleAttribute('data-video-view', videoExpanded || Boolean(video));
        const label = native ? 'Exit full screen' : videoExpanded ? 'Back to room' : active ? 'Exit game view'
            : board ? (canUseNativeFullscreen() ? 'Full screen game' : 'Expand game')
                : video ? (video.kind === 'bobross' ? 'Expand lesson' : 'Expand video') : 'Full screen';
        if (fullscreenButton.textContent !== label) fullscreenButton.textContent = label;
        fullscreenButton.setAttribute('aria-label', label);
        fullscreenButton.setAttribute('aria-pressed', String(active));
        if (videoButtonFocused && fullscreenButton.hidden && !$('dialog[open]')) {
            ($('[data-tabs] [aria-selected="true"]') || $('[data-connection]')).focus({ preventScroll: true });
        }
    }
    function keepSprintInView() {
        const field = openGameBoard()?.querySelector('.tris-primary canvas');
        if (!field) return;
        const bounds = field.getBoundingClientRect();
        if (!bounds.height || bounds.height > gameStage.clientHeight) return;
        const top = gameStage.getBoundingClientRect().top + gameStage.clientTop;
        const bottom = top + gameStage.clientHeight;
        if (bounds.bottom > bottom) gameStage.scrollTop += Math.ceil(bounds.bottom - bottom);
        else if (bounds.top < top) gameStage.scrollTop -= Math.ceil(top - bounds.top);
    }
    document.addEventListener('fullscreenchange', () => {
        reflectFullscreen();
        requestAnimationFrame(keepSprintInView);
    });
    window.addEventListener('resize', () => {
        if (gameFullscreen !== 'expanded') return;
        requestAnimationFrame(() => {
            if (gameFullscreen === 'expanded') keepSprintInView();
        });
    });
    function closeExpandedVideo() {
        const { scrollTop } = expandedVideo;
        expandedVideo = null;
        reflectFullscreen();
        videoActivity.scrollTop = scrollTop;
        room()?.playCameras();
        const target = fullscreenButton.hidden ? $('[data-act-video]') : fullscreenButton;
        target.focus({ preventScroll: true });
    }
    fullscreenButton.addEventListener('click', async () => {
        if (fullscreenPending) return;
        if (!nativeFullscreen()) {
            if (expandedVideo) {
                closeExpandedVideo();
                return;
            }
            const video = expandableVideoRoom();
            if (video) {
                expandedVideo = { room: video, scrollTop: videoActivity.scrollTop };
                reflectFullscreen();
                revealPlayback();
                fullscreenButton.focus({ preventScroll: true });
                return;
            }
        }
        fullscreenPending = true;
        const board = openGameBoard();
        const previousView = gameFullscreen;
        const previousFocus = document.activeElement;
        try {
            if (nativeFullscreen()) {
                await document.exitFullscreen();
                return;
            }
            if (gameFullscreen === 'expanded') {
                gameFullscreen = '';
                return;
            }
            if (canUseNativeFullscreen()) {
                await fullscreenRoot.requestFullscreen();
                if (board && !openGameBoard() && nativeFullscreen()) {
                    await document.exitFullscreen();
                    return;
                }
            }
            if (board && openGameBoard()) gameFullscreen = nativeFullscreen() ? 'native' : 'expanded';
        } catch {
            if (board && openGameBoard() && !nativeFullscreen()) gameFullscreen = 'expanded';
            else toast('Full screen is unavailable here. You can keep chatting in this window.');
        } finally {
            fullscreenPending = false;
            reflectFullscreen();
            if (gameFullscreen !== previousView) {
                if ([fullscreenButton, previousFocus, document.body].includes(document.activeElement)) {
                    openGameBoard()?.querySelector(playfieldSelector)?.focus({ preventScroll: true });
                }
                requestAnimationFrame(keepSprintInView);
            }
        }
    });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || $('dialog[open], [data-game-room-options][open]')) return;
        if (expandedVideo && !document.fullscreenElement) {
            event.preventDefault();
            closeExpandedVideo();
            return;
        }
        if (gameFullscreen !== 'expanded') return;
        event.preventDefault();
        gameFullscreen = '';
        reflectFullscreen();
        fullscreenButton.focus({ preventScroll: true });
    });
    if (window.ResizeObserver) new ResizeObserver(reflectFullscreen).observe(videoPlayer);
    new MutationObserver(reflectFullscreen).observe(videoStatus, { childList: true });
    compactVideoScreen?.addEventListener?.('change', reflectFullscreen);
    gameStage.addEventListener('toggle', reflectFullscreen, true);
    new MutationObserver(records => {
        if (records.some(({ target }) => target === gameStage || target.matches(gameBoardSelector))) reflectFullscreen();
    }).observe(gameStage, { subtree: true, attributes: true, attributeFilter: ['hidden'] });

    const Discovery = window.HangoutDiscovery;
    // The shared lobby retains its original protocol identifier.
    const channelLabel = name => name === '#stalemate' ? Discovery.LOBBY_LABEL : name === Discovery.LOBBY_LABEL ? '#lobby (room)' : name;
    const params = new URLSearchParams(location.search);
    const readTab = key => { try { return sessionStorage.getItem(key); } catch { return null; } };
    const writeTab = (key, value) => { try { sessionStorage.setItem(key, value); } catch { /* Tab storage is optional for ordinary chat. */ } };
    const removeTab = key => { try { sessionStorage.removeItem(key); } catch { /* A failed Keep read is handled separately. */ } };
    const readRemembered = key => { try { return localStorage.getItem(key); } catch { return null; } };
    const writeRemembered = (key, value) => { try { localStorage.setItem(key, value); } catch { /* Remembering this device is optional. */ } };
    // Only the protected shell adds this marker. Its current display/admission
    // hints also live in memory, independent of optional tab storage.
    const betaShell = !!$('script[src="/beta/bootstrap.js"], script[src^="/beta/bootstrap.js?game-guest=1"]');
    const betaBootstrap = betaShell && window.HangoutBootstrap;
    const openDemo = betaBootstrap?.openDemo === true;
    if (openDemo) {
        document.body.classList.add('open-demo');
        $('[data-gate-copy]').textContent = 'Open a room to chat, watch a video, paint, or jam together.';
        $('#mode-chat-description').textContent = 'Chat with friends.';
        $('[data-private]').hidden = true;
        $('[data-owner-signin]').hidden = true;
        $('[data-room-details-heading]').textContent = 'About rooms';
        $('[data-room-details-keeping]').hidden = true;
        $('[data-room-details-temporary]').hidden = false;
        $('[data-jam-start-label]').textContent = 'Jam (chat)';
        $('[data-jam-start-hint]').textContent = 'Get together and play music.';
        $('#jam-title').textContent = 'Jam room chat';
        $('[data-jam-chat-only]').hidden = false;
        $('[data-jam-live]').hidden = true;
    }
    const gameGuest = betaBootstrap?.gameGuest;
    const watchingGuest = gameGuest?.watch === true;
    const roomMusic = openDemo && !gameGuest && betaBootstrap.roomMusic === true;
    const gameGuestQuery = gameGuest ? '?game-guest=1' + (gameGuest.tableId ? '&table=' + gameGuest.tableId : '') : '';
    const guestInvitationChanged = gameGuest && history.state?.gameSessionRef && history.state.gameSessionRef !== gameGuest.sessionRef;
    let gameGuestExit = gameGuest && ['left', 'canceled', 'closed', 'removed'].includes(history.state?.gameExit) ? history.state.gameExit : '';
    let gameGuestSeated = false, gameGuestReloadOffered = false;
    if (gameGuest) {
        document.body.classList.add('game-guest');
    }
    let gameEntry = betaShell ? gameNightEntry?.(params, location.hash) : null;
    const startsInArcade = openDemo && !gameGuest && !!gameEntry?.table && !location.hash
        && params.getAll('arcade').length === 1 && params.get('arcade') === '1';
    const arcadeOnly = startsInArcade || openDemo && !gameGuest && history.state?.arcadeOnly === true;
    const arcadeEntryQuery = startsInArcade
        ? '?' + new URLSearchParams({ 'game-night': '1', arcade: '1', table: gameEntry.table }) : '';
    let openingArcadeRoom = startsInArcade;

    const entrySites = createEntrySiteRegistry(window.HangoutEntrySites);
    const ARCADE_RESUME_KEY = 'hangout-arcade-resume';
    const savedArcade = readTab(ARCADE_RESUME_KEY);
    removeTab(ARCADE_RESUME_KEY);
    let arcadeResume = null, resumeEntry = null;
    let pendingArcadeResume = null, arcadeResumeAbandoned = false;
    if (betaShell && !gameGuest && typeof savedArcade === 'string' && savedArcade.length <= 512
        && !gameEntry && !params.has('via') && !location.hash && performance.getEntriesByType?.('navigation')[0]?.type === 'reload') {
        try {
            const saved = JSON.parse(savedArcade);
            const intent = readKeepRoomIntent(saved?.intent);
            if (intent && gameNightRoomName(intent.room)) {
                arcadeResume = { ...intent, game: typeof saved.game === 'string' ? saved.game : 'chess' };
                if (arcadeOnly) pendingArcadeResume = { ...arcadeResume, intent: saved.intent };
                resumeEntry = readEntryHandoff(saved.entry, Date.now(), entrySites);
            }
        } catch { /* Tab state only restores navigation; the server authorizes entry. */ }
    }
    let handoff = null;
    try {
        if (params.get('entry-return') === '1') handoff = readEntryHandoff(sessionStorage.getItem(ENTRY_HANDOFF_KEY), Date.now(), entrySites);
        sessionStorage.removeItem(ENTRY_HANDOFF_KEY);
    } catch { /* A blocked tab store must not prevent ordinary chat. */ }
    const demoEntry = openDemo && !params.has('via') ? history.state?.openDemoEntry : null;
    const entrySource = params.has('via') ? entrySourceFromParams(params, entrySites)
        : handoff?.source || resumeEntry?.source || normalizeEntrySource(demoEntry?.source, entrySites);
    const gameArcadeBrand = entrySource === 'rad-dad' ? entrySites['rad-dad'] : entrySites.stalemate;
    const externalArcade = $('[data-game-arcade-external]');
    const arcadePicker = $('[data-arcade-game]');
    const arcadePickerHome = document.createComment('Game picker');
    arcadePicker.before(arcadePickerHome);
    const compactGameScreen = window.matchMedia?.(
        '(max-width: 560px) and (orientation: portrait), (max-width: 980px) and (max-height: 400px) and (orientation: landscape)'
    );
    const gameRoomOptions = $('[data-game-room-options]');
    const gameRoomOptionsSummary = gameRoomOptions.querySelector('summary');
    const gameRoomOptionsPanel = $('[data-game-room-options-panel]');
    const gameRoomActions = ['[data-roomtools]', '[data-room-share]', '[data-report-room]', '[data-leave]'].map(selector => {
        const button = $(selector);
        const home = document.createComment('Room action');
        button.before(home);
        return { button, home };
    });
    const arcadeUrl = new URL('play/#hub-games', gameArcadeBrand.home).href;
    const multiplayerUrl = new URL('/multiplayer/', location.origin);
    if (entrySource) multiplayerUrl.searchParams.set('via', entrySource);
    if (arcadeOnly) {
        if (!startsInArcade && !arcadeResume) {
            location.replace(multiplayerUrl);
            return;
        }
        document.body.classList.add('arcade-only');
        $('.brand b').textContent = 'ARCADE';
        document.title = 'Multiplayer Arcade';
        $('[data-show="rooms"]').hidden = true;
        $('#rooms-pane').hidden = true;
        $('[data-app] > h1').textContent = 'Multiplayer Arcade';
        $('#game-night-title').textContent = 'Multiplayer room';
        const back = $('[data-arcade-entry-back]');
        back.hidden = false;
        back.href = multiplayerUrl;
        back.addEventListener('click', (event) => {
            if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            // Leave the abandoned player-name screen out of the Back history.
            event.preventDefault();
            location.replace(back.href);
        });
        $('.gate-intro .eyebrow').textContent = 'MULTIPLAYER ARCADE';
        $('[data-gate-title]').textContent = gameNightLabels[gameEntry?.table || arcadeResume?.game] || 'Multiplayer Arcade';
        $('[data-gate-copy]').textContent = startsInArcade
            ? 'Start a room, then invite friends or add computer players.' : 'Return to your room and pick up your game.';
        $('.gate-card h2').textContent = 'Player name';
        $('[data-enter]').textContent = startsInArcade ? 'I’m 13+ · Start game' : 'I’m 13+ · Return to game';
    }
    const activityGames = $('[data-activity-games]');
    const startGame = $('[data-start="game"]');
    const soloArcade = $('[data-arcade-solo]');
    const soloPicker = $('#solo-arcade');
    const soloGames = $('[data-solo-games]', soloPicker);
    const soloDetails = {
        chess: ['Royal Flush Chess', 'Play the computer or share a device.'],
        turdspades: ['TurdSpades', 'Bid tricks or go Nil.'],
        turdanoid: ['Turdanoid', 'Break bricks and grab boosts.'],
        crapeights: ['Crappy Eights', 'Match cards and race to 200.'],
        turdrummy: ['TurdRummy', 'Play Gin Rummy and knock.'],
        turdjack: ['Crapjack 21', 'Play blackjack against the dealer.'],
        turdtris: ['Turdtris', 'Stack blocks and clear lines.'],
        turdomania: ['Turdomania', 'Pop piles and clear the board.'],
        turdrush: ['Turd Rush', 'Dash, jump, and slide through the sewer.']
    };
    activityGames.hidden = soloArcade.hidden = !openDemo;
    function closeSoloPicker(restoreFocus = false) {
        if (soloPicker.hidden) return;
        soloPicker.hidden = true;
        soloArcade.setAttribute('aria-expanded', 'false');
        if (!restoreFocus) return;
        if (soloArcade.getClientRects().length) soloArcade.focus();
        else showRoomChoices(soloArcade);
    }
    soloArcade.addEventListener('click', () => {
        if (!soloPicker.hidden) return closeSoloPicker(true);
        if (!soloGames.childElementCount) {
            for (const game of GAME_NIGHT_LOBBY_ORDER) {
                const [label, description] = soloDetails[game];
                const file = game === 'turdanoid' ? 'TurdAnoid' : game;
                const item = document.createElement('li');
                const link = document.createElement('a');
                link.href = new URL(`play/${file}.html`, gameArcadeBrand.home).href;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                const image = document.createElement('img');
                image.src = multiplayerCover(game);
                image.alt = '';
                image.width = 42;
                image.height = 36;
                image.decoding = 'async';
                image.addEventListener('error', () => image.remove(), { once: true });
                const name = document.createElement('strong');
                name.id = 'solo-game-' + game;
                name.textContent = label;
                const hint = document.createElement('span');
                hint.id = name.id + '-description';
                hint.textContent = description;
                link.setAttribute('aria-labelledby', name.id);
                link.setAttribute('aria-describedby', hint.id + ' solo-arcade-note');
                link.append(image, name, hint);
                item.append(link);
                soloGames.append(item);
            }
        }
        show('chat');
        soloPicker.hidden = false;
        soloPicker.scrollTop = 0;
        soloArcade.setAttribute('aria-expanded', 'true');
        $('#solo-arcade-title').focus({ preventScroll: true });
    });
    $('[data-solo-close]', soloPicker).addEventListener('click', () => closeSoloPicker(true));
    $('[data-call-toggle]').addEventListener('click', () => closeSoloPicker());
    soloPicker.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            event.preventDefault();
            closeSoloPicker(true);
        }
    });
    if (!betaShell) {
        externalArcade.href = arcadeUrl;
        externalArcade.hidden = false;
    }
    let shareEntry = (handoff || resumeEntry || demoEntry)?.share !== false;
    const demoEntryState = () => openDemo && (entrySource || arcadeOnly) ? {
        ...history.state, openDemoEntry: { source: entrySource, share: shareEntry },
        ...(arcadeOnly ? { arcadeOnly: true } : {})
    } : null;
    let entrySourcesSupported = null;
    let privateMessageContextSupported = false, privateMessagePeersSupported = false, personTargetsSupported = false;
    let cameraConsent = null;
    const cameraGate = $('[data-cam-gate]');
    let guestReportForm = false;
    let roomReportForm = false, directoryReportForm = false, participantReportForm = 0;
    let paletteContext = null;
    let keepSupported = false, keepReturnChecked = false, pendingKeep = null, keepTimer;
    // With an older server, only commands with an explicit target or global
    // meaning are safe in a private tab. Its channel fallback cannot route PM
    // actions, so refuse them locally without clearing the visitor's draft.
    const legacyPrivateCommands = new Set(['join', 'j', 'quit', 'exit', 'bye', 'nick', 'msg', 'm', 'query', 'q', 'whois', 'w', 'who',
        'away', 'ignore', 'unignore', 'list', 'help', 'h', '?', 'accept', 'decline', 'deny', 'block', 'unblock', 'pm',
        'mute', 'gban', 'purge', 'shield', 'shieldoff', 'lobby', 'filter', 'slow', 'approve', 'approveheld',
        'dismiss', 'aidismiss', 'privatereport', 'log', 'delete']);
    let ownerSession = !gameGuest && (params.get('owner') === '1' || (betaBootstrap ? betaBootstrap.owner === true : readTab('hangout-owner') === '1'));
    if (ownerSession) writeTab('hangout-owner', '1');
    const isLocal = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
    // Read the preview key once, then drop the query from the address bar (keeps it out of history,
    // screenshots and page analytics).
    const previewKey = params.get('preview') || (typeof betaBootstrap?.preview === 'string' ? betaBootstrap.preview : '') || readTab('hangout-preview') || '';
    if (params.get('preview')) writeTab('hangout-preview', params.get('preview'));
    const relayBase = ((isLocal && (params.get('relay') || readTab('hangout-relay'))) || $('meta[name="hangout-relay"]').content || '').replace(/\/$/, '');
    const turnUrl = ((isLocal && params.get('turn')) || $('meta[name="hangout-turn"]').content || '').trim();
    if (isLocal && params.get('relay')) writeTab('hangout-relay', params.get('relay'));
    if (location.search) {
        const state = gameGuest ? { gameSessionRef: history.state?.gameSessionRef || gameGuest.sessionRef, gameExit: gameGuestExit } : demoEntryState();
        history.replaceState(state, '', location.pathname + (arcadeEntryQuery || gameGuestQuery) + location.hash);
    }
    const siteKey = $('meta[name="hangout-turnstile"]').content || '';
    const inviteHash = new URLSearchParams(location.hash.slice(1));
    let roomLinkTarget = openDemo || betaShell && !gameGuest && !gameEntry ? openRoomTarget(location.hash) : null;
    const pendingRoomFromInvite = roomLinkTarget?.room || (openDemo || gameEntry ? '' : inviteHash.get('room') || '');
    let pendingRoomRef = roomLinkTarget?.ref ?? (openDemo ? undefined : inviteHash.get('ref'));
    let roomInviteResults = false, roomPersonInvites = false, roomInviteSocket = null;
    let roomLinkRetryReason = '', roomLinkRetryTimer = null, roomLinkRetryRequest;
    const roomLinkDepartures = new Map();
    const roomLinkRequests = [];
    let latestRoomJoin;
    const roomLinkRetryPanel = $('[data-room-link-retry]'), roomLinkBrowse = $('[data-room-link-browse]');
    const roomSharePath = /^\/join\/[a-f0-9]{64}$/.test(betaBootstrap?.roomSharePath || '') ? betaBootstrap.roomSharePath : '';
    if (gameEntry) history.replaceState(demoEntryState(), '', location.pathname + (arcadeEntryQuery || gameGuestQuery));

    // GoatCounter: fixed, privacy-safe event names only (no nicks, no room names, no query string).
    const count = (event) => { try { if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({ path: `hangout-${event}`, title: 'Hang Out', event: true, referrer: '' }); } catch (e) { /* analytics never breaks chat */ } };
    count('lobby-view');
    const KIND_ICON = { lobby: '#', chat: '#', bobross: '🎨', watch: '📺', jam: '🎸', game: '🎮' };
    const KIND_NAME = { chat: 'Hang Out room', bobross: 'Bob Ross paint-along', watch: 'Watch together', jam: 'Jam', game: 'Game Night' };
    const WORDS = ['happy', 'little', 'gross', 'loud', 'feral', 'fuzzy', 'mighty', 'snotty', 'rad', 'grumpy', 'soggy', 'mosh'];
    const THINGS = ['tree', 'cloud', 'possum', 'riff', 'taco', 'goat', 'ghost', 'drip', 'squirrel', 'pickle', 'van', 'amp'];
    const pick = (a) => a[Math.floor(Math.random() * a.length)];
    const slug = () => `${pick(WORDS)}-${pick(THINGS)}`.replace(/[^a-z0-9-]/g, '');

    const app = window.__lobby = { ws: null, me: '', role: 'fan', band: false, chans: new Map(), pms: new Map(), active: '#stalemate', rooms: [], ignores: new Set(), peerIgnores: new Set(), selfId: '', pending: null, confirmedGathering: null, approvedCreation: null, pendingRoomJoin: pendingRoomFromInvite || '' };
    // Same words as REPORT_QUEUED_LABEL in the lobby engine. This page does not
    // import that engine. A queued flag is not proof a moderator is reading it.
    const REPORT_QUEUED_LABEL = 'Queued for review when a moderator is available';
    // Copies are tab memory only. Weak context IDs do not retain a departed
    // room's transcript, and no copy or nonce enters browser storage/analytics.
    const savedMessages = new Map();
    const recoveryContexts = new WeakMap(), recoveryDrafts = new WeakMap();
    let nextRecoveryContext = 0, recoveryBytes = 2, messageEpoch = 0, recoveryLifecycle = 0;
    let messageResultsSupported = false, copyingMessage = null;
    function recoveryContext() {
        const view = store(app.active);
        if (!view) return null;
        if (!recoveryContexts.has(view)) recoveryContexts.set(view, ++nextRecoveryContext);
        return { key: app.active, context: recoveryContexts.get(view), revision: recoveryDrafts.get(view) || 0 };
    }
    function recoveryDraftChanged() {
        const view = store(app.active);
        if (view) recoveryDrafts.set(view, (recoveryDrafts.get(view) || 0) + 1);
        drawMessageRecovery();
    }
    function canRestoreMessage(record) {
        const current = recoveryContext();
        return connectionState === 'connected' && !sessionEnded && !app.localMediaPaused && !app.sharingStopped
            && record.status !== 'waiting' && record.epoch === messageEpoch && current
            && current.key === record.key && current.context === record.context && current.revision === record.revision
            && (!record.key.startsWith('pm:') || store(record.key)?.open === true && privateMessagePeersSupported) && !$('[data-text]').value;
    }
    function forgetSavedMessage(record) {
        if (savedMessages.get(record.id) !== record) return;
        clearTimeout(record.timer); savedMessages.delete(record.id); recoveryBytes -= record.bytes;
        if (copyingMessage === record.id) closeMessageCopy();
        drawMessageRecovery();
    }
    function closeMessageCopy() {
        const dialog = $('[data-message-copy]'), id = copyingMessage;
        const restore = dialog.contains(document.activeElement) || id && document.activeElement === document.body;
        copyingMessage = null; $('[data-message-copy-text]').value = ''; $('[data-message-copy-label]').textContent = '';
        if (dialog.open) dialog.close();
        if (restore) {
            const row = [...$('[data-message-recovery-list]').children].find(node => node.dataset.messageId === id);
            const copy = savedMessages.has(id) && row?.querySelector('[data-message-action="copy"]');
            const target = [copy, $('[data-text]'), $('[data-reconnect]'), $('[data-sharing-leave]')]
                .find(node => node && !node.disabled && !node.closest('[hidden]') && getComputedStyle(node).display !== 'none');
            target?.focus({ preventScroll: true });
        }
    }
    function clearMessageRecovery() {
        recoveryLifecycle++; messageEpoch++;
        for (const record of savedMessages.values()) clearTimeout(record.timer);
        savedMessages.clear(); recoveryBytes = 2; closeMessageCopy(); drawMessageRecovery();
    }
    function messageTarget(record) { return record.key.startsWith('pm:') ? `PM with ${store(record.key)?.nick || record.targetLabel || 'this visitor'}` : record.key; }
    async function copySavedMessage(record) {
        if (savedMessages.get(record.id) !== record) return;
        const lifecycle = recoveryLifecycle;
        try {
            if (!navigator.clipboard?.writeText) throw Error('manual-copy');
            await navigator.clipboard.writeText(record.text);
            if (lifecycle === recoveryLifecycle && savedMessages.get(record.id) === record) toast('Saved text copied. Nothing was sent again.');
        } catch {
            // An auth/session change during clipboard work must not revive its
            // private fallback text in a later visitor's admitted session.
            if (lifecycle !== recoveryLifecycle || savedMessages.get(record.id) !== record) return;
            copyingMessage = record.id;
            $('[data-message-copy-label]').textContent = `Saved locally for ${messageTarget(record)}. It may already have arrived.`;
            $('[data-message-copy-text]').value = record.text;
            $('[data-message-copy]').showModal(); $('[data-message-copy-text]').focus(); $('[data-message-copy-text]').select();
        }
    }
    function drawMessageRecovery() {
        const region = $('[data-message-recovery]'), list = $('[data-message-recovery-list]');
        const focused = region.contains(document.activeElement) ? {
            id: document.activeElement.closest('[data-message-id]')?.dataset.messageId,
            action: document.activeElement.dataset.messageAction
        } : null;
        const wasVisible = !region.hidden;
        const hasSavedMessages = savedMessages.size > 0;
        region.hidden = !hasSavedMessages; $('.chat').classList.toggle('has-saved-messages', hasSavedMessages); list.replaceChildren();
        const counts = ['waiting', 'rejected', 'held', 'pending', 'uncertain'].flatMap(status => {
            const count = [...savedMessages.values()].filter(record => record.status === status).length;
            return count ? [`${count} ${{ waiting: 'awaiting result', rejected: 'not sent', held: 'held for review', pending: 'PM request pending', uncertain: 'unconfirmed' }[status]}`] : [];
        });
        const summary = savedMessages.size ? `${savedMessages.size} saved message ${savedMessages.size === 1 ? 'copy' : 'copies'}: ${counts.join(', ')}. `
            + (connectionState === 'offline' ? 'A message may have arrived. Copy or discard it before choosing Try again; reconnecting clears these copies.' : 'Only in this tab. Restore never sends automatically.') : '';
        if ($('[data-message-recovery-status]').textContent !== summary) $('[data-message-recovery-status]').textContent = summary;
        const context = recoveryContext();
        for (const record of savedMessages.values()) {
            const row = document.createElement('li'); row.dataset.messageId = record.id;
            const label = document.createElement('p');
            const status = { waiting: 'Waiting for the server result.', rejected: 'Message was not sent.', held: 'Held for moderator review instead of publishing. It may be approved later.',
                pending: 'PM request queued instead of delivering. It may arrive after acceptance.', uncertain: record.legacy ? 'This server cannot confirm this send. It may have arrived.' : 'Send result is unconfirmed. It may have arrived.' }[record.status];
            label.textContent = `${messageTarget(record)} — ${status}`; row.append(label);
            if (record.epoch === messageEpoch && context?.key === record.key && context.context === record.context) {
                const text = document.createElement('p'); text.className = 'saved-message-text'; text.textContent = record.text; row.append(text);
            }
            const actions = document.createElement('div'); actions.className = 'saved-message-actions';
            const button = (label, action, fn) => {
                const control = document.createElement('button'); control.type = 'button'; control.className = 'btn btn--small';
                control.dataset.messageAction = action; control.textContent = label; control.addEventListener('click', fn); actions.append(control); return control;
            };
            button('Restore draft', 'restore', () => {
                if (!canRestoreMessage(record)) return;
                if (record.status !== 'rejected' && !confirm('This message may still arrive or be published. Restoring can create a duplicate if you send it again, and does not cancel the original. Restore the draft?')) return;
                $('[data-text]').value = record.text; saveDraft(record.key, record.text);
                recoveryDraftChanged(); forgetSavedMessage(record); $('[data-text]').focus({ preventScroll: true });
            }).disabled = !canRestoreMessage(record);
            button('Copy', 'copy', () => copySavedMessage(record)).setAttribute('aria-label', 'Copy saved text');
            button('Discard', 'discard', () => forgetSavedMessage(record)).setAttribute('aria-label', 'Discard saved copy');
            row.append(actions); list.append(row);
        }
        if (focused) {
            const row = [...list.children].find(node => node.dataset.messageId === focused.id);
            const target = row?.querySelector(`[data-message-action="${focused.action}"]`);
            if (target && !target.disabled) target.focus({ preventScroll: true });
            else {
                const fallback = [$('[data-text]'), $('[data-reconnect]'), $('[data-sharing-leave]')]
                    .find(node => node && !node.disabled && !node.closest('[hidden]') && getComputedStyle(node).display !== 'none');
                fallback?.focus({ preventScroll: true });
            }
        }
        if (wasVisible !== hasSavedMessages) revealFocusedComposer();
    }
    function rememberMessage(text) {
        const context = recoveryContext();
        if (!context || text.length > 300) { toast('Keep this draft under 300 characters and choose its conversation first.'); return null; }
        const token = [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, '0')).join('');
        const record = { id: token, text, ...context, ...(app.active.startsWith('pm:') ? { targetLabel: store(app.active)?.nick || 'this visitor' } : {}), epoch: messageEpoch, legacy: !messageResultsSupported, status: messageResultsSupported ? 'waiting' : 'uncertain' };
        // Conservative metadata/status/timer allowance plus exact UTF-8 text.
        record.bytes = new Blob([JSON.stringify(record)]).size + 64;
        if (savedMessages.size >= 8 || recoveryBytes + record.bytes > 12 * 1024) {
            toast('Saved message copies are full. Copy or discard an earlier one first. Your current draft stays here.'); return null;
        }
        savedMessages.set(token, record); recoveryBytes += record.bytes;
        if (!record.legacy) record.timer = setTimeout(() => {
            if (savedMessages.get(token) === record && record.status === 'waiting') { record.status = 'uncertain'; drawMessageRecovery(); }
        }, 10000);
        drawMessageRecovery(); return record;
    }
    function messageResult(frame) {
        if (!messageResultsSupported || !['published', 'held', 'pending', 'rejected'].includes(frame.status)
            || Object.keys(frame).some(key => !['t', 'id', 'status', 'transportSeq'].includes(key))) return;
        const record = savedMessages.get(frame.id);
        if (!record || record.epoch !== messageEpoch || record.status !== 'waiting' || record.legacy) return;
        clearTimeout(record.timer);
        if (frame.status === 'published') forgetSavedMessage(record);
        else { record.status = frame.status; drawMessageRecovery(); }
    }
    function uncertainMessages() {
        for (const record of savedMessages.values()) if (record.status === 'waiting') { clearTimeout(record.timer); record.status = 'uncertain'; }
        drawMessageRecovery();
    }
    $('[data-text]').addEventListener('input', recoveryDraftChanged);
    $('[data-message-copy-close]').addEventListener('click', closeMessageCopy);
    $('[data-message-copy]').addEventListener('close', () => {
        // A native close event can be queued until after another copy opens.
        // An old event must not close/clear that newer dialog.
        if (!$('[data-message-copy]').open) closeMessageCopy();
    });
    window.addEventListener('pagehide', clearMessageRecovery);
    const sharingControls = betaShell && window.HangoutParticipationControls === true;
    let sharingState = null, sharingBusy = false, sharingCleanup = 'unknown', sharingConfirmation = 0;
    const sharingRegion = $('[data-sharing-region]');
    const sharingStatus = text => { $('[data-sharing-status]').textContent = text; };
    function closeSharingConfirm() {
        const focused = $('[data-sharing-confirm]').contains(document.activeElement);
        $('[data-sharing-confirm]').hidden = true;
        if (focused) $('[data-sharing-stop]').focus({ preventScroll: true });
    }
    function drawSharing(value) {
        sharingState = value;
        $('[data-sharing-leave]').disabled = sessionEnded || !app.me || app.ws?.readyState !== 1;
        if (value.state !== 'withdrawn') sharingCleanup = 'unknown';
        else if (value.cleanup === 'confirmed') sharingCleanup = 'confirmed';
        else if (value.cleanup === 'unconfirmed') sharingCleanup = 'unconfirmed';
        const labels = { authorized: 'Sharing is available for the approved purposes shown below.', withdrawn: app.me && app.ws?.readyState === 1 ? 'Sharing is stopped. Reporting, blocking and leaving remain available in this session.' : 'Sharing is stopped. No new sharing is available.',
            unknown: 'No current sharing permission is recorded. Email verification does not grant it.', expired: 'Sharing permission has expired.', pending: 'Sharing permission is pending. Sharing is unavailable.',
            'policy-unavailable': 'Sharing is unavailable under the current policy.', 'policy-review-required': 'Sharing requires a policy review.', declined: 'Sharing is unavailable.', unavailable: 'Sharing permission could not be confirmed.' };
        const names = { 'public-text': 'public chat', 'public-disclosure': 'public display', 'direct-contact': 'direct contact', 'audio': 'audio', 'camera': 'camera', 'external-provider': 'external services', 'public-artifact': 'shared creative work', 'room-creation': 'creating rooms', 'room-registration': 'keeping rooms', 'media-reception': 'receiving media', 'ai-public-review': 'AI review' };
        const purposes = Array.isArray(value.purposes) ? value.purposes.map(p => names[p] || p).join(', ') : '';
        sharingStatus((labels[value.state] || labels.unavailable) + (value.available && purposes ? ` Approved: ${purposes}.` : '')
            + (app.localMediaPaused && value.state !== 'withdrawn' ? ' Local media remains off in this tab; checking permissions does not restart it.' : '')
            + (value.state === 'withdrawn' && sharingCleanup !== 'confirmed' ? ' The permission withdrawal is saved. Local media is off; server cleanup is unconfirmed. Retry stopping live sharing; close this tab if your browser still indicates capture.' : ''));
        $('[data-sharing-stop]').textContent = value.state === 'withdrawn' && sharingCleanup !== 'confirmed' ? 'Retry stopping live sharing' : 'Stop all my sharing';
        $('[data-sharing-stop]').disabled = !value.canStop || value.state === 'withdrawn' && sharingCleanup === 'confirmed';
    }
    async function sharingRequest(stop = false) {
        if (!sharingControls || sharingBusy) return;
        sharingBusy = true;
        if (stop) pauseLocalMedia();
        const confirmedBefore = sharingConfirmation;
        if (sharingRegion.contains(document.activeElement)) sharingRegion.focus({ preventScroll: true });
        for (const button of sharingRegion.querySelectorAll('button:not([data-sharing-leave])')) button.disabled = true;
        sharingStatus(stop ? 'Local media is off. Stopping new sharing… Waiting for server confirmation.' : 'Checking current sharing…');
        try {
            const response = await fetch(stop ? '/beta/participation/stop' : '/beta/participation', { credentials: 'same-origin', cache: 'no-store',
                ...(stop ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedRevision: sharingState?.revision }) } : {}) });
            if (!response.ok) throw Error('unconfirmed');
            const value = await response.json();
            if (value.ok !== true || !Number.isSafeInteger(value.revision) || typeof value.canStop !== 'boolean') throw Error('unconfirmed');
            drawSharing(value);
            if (value.state === 'withdrawn') stopLocalSharing();
        } catch {
            if (sharingConfirmation > confirmedBefore) {
                drawSharing({ ok: true, state: 'withdrawn', available: false, purposes: [], revision: sharingState?.revision || 0, canStop: true, cleanup: 'confirmed' });
            } else if (sharingState?.state === 'withdrawn') {
                if (stop) sharingCleanup = 'unconfirmed'; drawSharing({ ...sharingState, cleanup: sharingCleanup === 'confirmed' ? 'confirmed' : 'unconfirmed' });
            } else {
                sharingState = null; sharingCleanup = 'unknown'; sharingStatus(stop ? 'Local media remains off. The server withdrawal could not be confirmed. Check my sharing before trying again; close this tab if your browser still indicates capture.' : 'Sharing status is unknown. Check again; email verification does not authorize sharing.');
            }
        } finally {
            sharingBusy = false; $('[data-sharing-confirm]').hidden = true;
            $('[data-sharing-check]').disabled = false;
            $('[data-sharing-accept]').disabled = false; $('[data-sharing-cancel]').disabled = false;
            $('[data-sharing-stop]').disabled = !sharingState?.canStop || sharingState.state === 'withdrawn' && sharingCleanup === 'confirmed';
            if (document.activeElement === sharingRegion) $('[data-sharing-check]').focus({ preventScroll: true });
        }
    }
    // Local opt-out is immediate and separate from saved server permission.
    // onLeave invalidates capture/room generations as well as live tracks/PCs.
    function pauseLocalMedia() {
        app.localMediaPaused = true;
        gameEntry = null;
        gameInvites.clear();
        gameReturnOffer = null;
        clearSavedGameReturn();
        clearPendingGameJoin();
        drawGameOffer();
        clearGameLinks();
        clearJamInvitations();
        if (roomApi) roomApi.onLeave();
        $('[data-activity]').hidden = true; $('[data-jam]').hidden = true; $('[data-cam]').hidden = true;
        drawRoomVideoLayout();
        drawRoomShare();
        drawRoomCall();
        $('[data-quick]').hidden = true;
        $('[data-text]').disabled = true; $('[data-send]').disabled = true; $('[data-palette-open]').disabled = true;
        for (const button of $$('[data-start]')) button.disabled = true;
        $('[data-roomtools]').hidden = true;
        $('[data-private]').hidden = true;
        closeCameraGate();
        $('[data-adult]').checked = false;
        drawMessageRecovery();
    }
    function leaveSharingChat() {
        if (sessionEnded || !app.ws) return;
        pauseLocalMedia();
        const socket = app.ws; socket.onclose = null; socket.onmessage = null;
        if (socket.readyState === 0 || socket.readyState === 1) socket.close(1000, 'Left chat');
        endSession('left');
        $('[data-sharing-leave]').disabled = true;
    }
    function stopLocalSharing() {
        if (!sharingControls) return;
        app.sharingStopped = true; app.capabilities = {};
        pauseLocalMedia();
        if (pendingKeep) clearKeep('Sharing is stopped. No room action was confirmed here.');
        $('[data-activity]').hidden = true; $('[data-roombar]').hidden = true; $('[data-jam]').hidden = true;
        $('[data-pmreqs]').replaceChildren();
        $('[data-text]').disabled = true; $('[data-say] button[type="submit"]').disabled = true;
        $('[data-self-role]').textContent = 'Sharing stopped · safety controls available';
        for (const channel of app.chans.values()) { channel.names = []; channel.readOnly = true; }
        for (const channel of app.pms.values()) { channel.names = []; channel.readOnly = true; }
        app.rooms = []; drawRooms();
        drawPeopleRoster(store(app.active), app.active.startsWith('pm:'));
    }
    if (sharingControls) {
        $('[data-sharing-controls]').hidden = false;
        // Status and reduction remain reachable before permission to join.
        $('.gate-card').append($('[data-sharing-controls]'));
        $('[data-sharing-check]').addEventListener('click', () => sharingRequest());
        $('[data-sharing-leave]').addEventListener('click', leaveSharingChat);
        $('[data-sharing-stop]').addEventListener('click', () => { $('[data-sharing-confirm]').hidden = false; $('[data-sharing-accept]').focus(); });
        $('[data-sharing-cancel]').addEventListener('click', closeSharingConfirm);
        $('[data-sharing-accept]').addEventListener('click', () => sharingRequest(true));
        // One initial read and explicit refresh only; never poll private status.
        Promise.resolve().then(() => sharingRequest());
    }
    const entrySharing = createEntrySharing({ source: entrySource, enabled: shareEntry, registry: entrySites, send: (frame) => send(frame), onChange: () => drawEntryChoice() });
    function prepareOwnerSignin(current = null) {
        const intent = current ? keepRoomIntent(current, Date.now()) : null;
        if (current && (!keepSupported || !intent)) {
            toast('This chat version cannot return safely to this room. Use the email sign-in link, then choose the current room.');
            return false;
        }
        try {
            sessionStorage.removeItem(KEEP_ROOM_INTENT_KEY);
            sessionStorage.setItem(ENTRY_HANDOFF_KEY, entryHandoff(entrySource, shareEntry, Date.now(), entrySites));
            if (intent) sessionStorage.setItem(KEEP_ROOM_INTENT_KEY, intent);
        } catch { toast('This tab cannot save your sign-in return. You can keep chatting; allow tab storage before trying again.'); return false; }
        clearMessageRecovery();
        return true;
    }
    function clearKeep(message = '') {
        const prompt = $('[data-keep-prompt]'), heldFocus = prompt.contains(document.activeElement);
        clearTimeout(keepTimer); pendingKeep = null;
        prompt.hidden = true;
        if (heldFocus) {
            const current = app.chans.get(app.active);
            const visible = element => element && !element.disabled && !element.closest('[hidden]') && getComputedStyle(element).display !== 'none';
            const host = current && current.kind !== 'lobby' && amOp(current) ? $('[data-roomtools]') : null;
            const target = [host, $('[data-text]')].find(visible);
            target?.focus({ preventScroll: true });
        }
        if (message) toast(message);
    }
    function drawKeepPrompt() {
        if (!pendingKeep || pendingKeep.stage === 'joining') return;
        const current = app.chans.get(pendingKeep.room);
        if (Date.now() - pendingKeep.at >= KEEP_ROOM_INTENT_TTL || Date.now() < pendingKeep.at)
            return clearKeep(pendingKeep.stage === 'submitted' ? 'Keeping this room was not confirmed. Check Host tools before trying again.' : 'Your room return expired. Choose the current room before keeping it.');
        if (connectionState !== 'connected' || !app.verified || !current || current.keepRef !== pendingKeep.ref)
            return clearKeep(pendingKeep.stage === 'submitted' ? 'The room or sign-in changed before confirmation. Check Host tools after signing in again.' : 'That room or sign-in changed. Nothing was kept.');
        if (current.persistent) return clearKeep('This room is registered. Check Host tools for your current access.');
        if (!amOp(current)) return clearKeep(pendingKeep.stage === 'submitted' ? 'Your host controls changed before confirmation. Check Host tools for the current status.' : 'Your host controls changed. Nothing was kept.');
        $('[data-keep-prompt]').hidden = app.active !== pendingKeep.room;
        $('[data-keep-message]').textContent = pendingKeep.stage === 'submitted'
            ? `Asking the server to keep ${pendingKeep.room}…`
            : `Email verified. Keep ${pendingKeep.room} across visits?`;
        // Keep focus in the labelled region before disabling its focused button.
        // An acknowledgement must not later steal focus if the visitor moved away.
        if (pendingKeep.stage === 'submitted' && $('[data-keep-prompt]').contains(document.activeElement))
            $('[data-keep-prompt]').focus({ preventScroll: true });
        $('[data-keep-accept]').disabled = pendingKeep.stage === 'submitted';
        $('[data-keep-cancel]').disabled = pendingKeep.stage === 'submitted';
    }
    function returnToKeepRoom() {
        if (keepReturnChecked) return;
        keepReturnChecked = true;
        let result;
        try { result = consumeKeepRoomIntent(sessionStorage, Date.now()); }
        catch { result = { unavailable: true }; }
        if (result.unavailable) return toast('This tab could not read your room return. Chat is available; choose the current room manually.');
        if (!result.intent) { if (result.hadIntent) toast('Your room return expired or was not recognized. Nothing was kept.'); return; }
        if (!app.verified || !keepSupported || params.get('owner') !== '1' || params.get('entry-return') !== '1')
            return toast('The room return was not confirmed by this sign-in. Choose the current room manually.');
        pendingKeep = { ...result.intent, stage: 'joining' };
        keepTimer = setTimeout(() => clearKeep(pendingKeep?.stage === 'submitted' ? 'Keeping this room was not confirmed. Check Host tools before trying again.' : 'Your room return expired. Nothing was kept.'), KEEP_ROOM_INTENT_TTL - (Date.now() - pendingKeep.at));
        if (!cmd('join', [pendingKeep.room], '#stalemate', pendingKeep.ref)) clearKeep('The room return could not be sent. Nothing was kept.');
    }

    function drawEntryChoice() {
        $$('[data-entry-context]').forEach((element) => { element.hidden = !entrySource || entrySourcesSupported === false; });
        $$('[data-entry-unavailable]').forEach((element) => { element.hidden = !entrySource || entrySourcesSupported !== false; });
        $$('[data-entry-label]').forEach((element) => { element.textContent = entryBadge(entrySource, entrySites); });
        $$('[data-entry-share]').forEach((element) => { element.checked = shareEntry; element.disabled = entrySourcesSupported === false; });
        const sharing = entrySharing.snapshot();
        $$('[data-entry-context]').forEach((element) => {
            let status = $('[data-entry-status]', element);
            if (!status) {
                status = document.createElement('p'); status.className = 'small';
                status.dataset.entryStatus = ''; status.setAttribute('role', 'status'); element.append(status);
            }
            status.hidden = sharing.state === 'offline' || sharing.state === 'unavailable';
            status.textContent = sharing.state === 'rejected'
                ? (shareEntry ? 'Entrance sharing was not updated. Choose again or reconnect.' : 'Your entrance is still shared. Try hiding again or reconnect before sending.')
                : sharing.state === 'pending'
                    ? (shareEntry ? 'Updating entrance sharing…' : 'Hiding your entrance… Messages wait for confirmation.')
                    : (shareEntry ? 'Entrance shared with People and new messages.' : 'Entrance hidden from People and new messages.');
        });
        const back = entryReturn(entrySource, entrySites);
        $$('[data-entry-return]').forEach((element) => {
            element.hidden = !back || (betaShell && !openDemo);
            if (element.hidden) element.removeAttribute('href');
            else {
                element.href = back.href;
                element.setAttribute('aria-label', back.label);
                const prefix = document.createElement('span');
                prefix.className = 'entry-return-prefix';
                prefix.textContent = 'Back to ';
                element.replaceChildren(prefix, back.label.slice('Back to '.length));
            }
        });
    }
    $$('[data-entry-share]').forEach((element) => element.addEventListener('change', () => {
        shareEntry = element.checked;
        if (openDemo && entrySource) history.replaceState(demoEntryState(), '');
        drawEntryChoice();
        entrySharing.setEnabled(shareEntry);
    }));
    drawEntryChoice();
    // Drafts are tab-local only. Chat, PMs and invitation links are never copied into browser storage.
    const drafts = new Map();
    function saveDraft(key, text) {
        const channel = app.chans.get(key);
        // A room-removal handler saves the draft before deleting the channel.
        // The subsequent switch must not overwrite it without the room identity.
        if (!channel && key !== '#stalemate' && !key.startsWith('pm:')) return;
        if (text) drafts.set(key, { text, roomInstance: channel?.keepRef });
        else drafts.delete(key);
    }
    const pendingReports = new Map();
    const guestReportDialog = $('[data-guest-report]');
    const guestReportSubmit = $('[data-guest-report-form] button[type="submit"]');
    const guestReportStatus = $('[data-guest-report-status]');
    const guestReportFields = $('[data-guest-report-form]');
    const guestReportRoom = $('[data-guest-report-room]');
    const guestReportLeave = $('[data-guest-report-leave]');
    let activeGuestReport = null;
    let connectionState = 'offline';
    let sessionEnded = false;
    let endedPmLabel = null; // Display only; never a view, endpoint or send context.
    let inviteContext = null;
    let replaying = false;
    const announcements = createChatAnnouncements($('[data-buffer]'));
    $('[data-chat-announcements]').addEventListener('change', (event) => announcements.setEnabled(event.currentTarget.checked));
    let belowFold = 0;
    let roomApi = null;
    let jamContext = null;
    let pendingJamShare = null;
    let jamShareResultsSupported = false, jamShareTimer;
    let nativeJamulusSupported = false, nativeJamRoom = null, nativeAddressRevealed = false;
    let bandEndedTimer = 0;
    let nativeJamCopyAttempt = 0, webJamCopyAttempt = 0;
    let gameNightSupported = false, gameOpenSupported = false, gameGuestInvitesSupported = false, discordLinksSupported = false, outsideGameLinksSupported = false, openRoomsSupported = false, shieldActive = false, gameEditorRoom = null;
    let sameRoomGameInvites = false;
    const gameShareButton = $('[data-game-share]'), gameShareDialog = $('[data-game-share-dialog]'), gameShareValue = $('[data-game-share-value]');
    async function loadGameModule(path) {
        try {
            return await import(path);
        } catch (error) {
            // A rejected import can be cached. Retry the module once at a
            // distinct URL, never the mount, seat request or match command.
            if (navigator.onLine === false) throw error;
            return import(path + (path.includes('?') ? '&' : '?') + 'retry=1');
        }
    }
    const arcadeTableDefs = {
        chess: { label: 'Royal Flush Chess', load: () => loadGameModule('./arcade-chess.mjs?v=b6fcf17f2c040ac7').then(module => module.mountArcadeChess) },
        crapeights: { label: 'Crappy Eights', load: () => loadGameModule('./arcade-crapeights.mjs?v=67221bb13e6cdef8').then(module => module.mountArcadeCrapeights) },
        turdrummy: { label: 'TurdRummy', load: () => loadGameModule('./arcade-turdrummy.mjs?v=b1ba7a4870aacf65').then(module => module.mountArcadeTurdRummy) },
        turdspades: { label: 'TurdSpades', load: () => loadGameModule('./arcade-turdspades.mjs?v=7b27c7ac7a4c4d71').then(module => module.mountArcadeTurdSpades) },
        turdjack: { label: 'Crapjack 21', load: () => loadGameModule('./arcade-turdjack.mjs?v=c5df526cd94e8ca5').then(module => module.mountArcadeTurdJack) },
        turdtris: { label: 'Turdtris Sprint', load: () => loadGameModule('./arcade-turdtris.mjs?v=4789c5898f56d9a6').then(module => module.mountArcadeTurdtris) },
        turdomania: { label: 'Turdomania Duel', load: () => loadGameModule('./arcade-turdomania.mjs?v=73085013bea5c94d').then(module => module.mountArcadeTurdomania) },
        turdrush: { label: 'Turd Rush Race', load: () => loadGameModule('./arcade-turdrush.mjs?v=5e20039efb723299').then(module => module.mountArcadeTurdRush) },
        turdanoid: { label: 'Turdanoid Brick Race', load: () => loadGameModule('./arcade-turdanoid.mjs?v=257dcfc5b78811c3').then(module => module.mountArcadeTurdanoid) }
    };
    const arcadeTables = new Map(GAME_NIGHT_LOBBY_ORDER.map(game => [game, arcadeTableDefs[game]]));
    const gameLabel = game => arcadeTables.get(game)?.label || gameNightLabels[game] || 'Game Night';
    let arcadeReturning = null, arcadeInvitation = null, arcadeShareIntent = null;
    let webJamChessSupported = false, webJamHostSeatPending = false, webJamWaitingTable = null, webJamReservation = null;
    const webJamHostSeat = $('[data-webjam-host-seat]');
    const webJamHostSeatStatus = $('[data-webjam-host-seat-status]');
    let arcadeMediaSupported = false, arcadeMedia = null, arcadeMediaLoading = false;
    const mediaJoin = $('[data-room-media-join]');
    const entryMic = $('[data-entry-mic]'), entryCamera = $('[data-entry-camera]'), entryAdult = $('[data-entry-adult]');
    let mediaOffer = null;
    let newRoomInvite = null;
    const gameReturnKey = 'hangout-game-return';
    const gameInvites = new Map();
    const gameOfferAlternate = $('[data-game-offer-alternate]');
    let gameInviteSelected = false;
    let gameReturn = null, gameReturnOffer = null, joiningGameRoom = '', joiningGameOffer = null;
    let joiningRoomInvite = null;
    let gameOpenPending = null, gameOpenError = '';
    let gameJoinTimer;
    const jamRoomName = webJamRoomName;
    const offerRoomName = name => {
        if (gameNightRoomName(name)) return gameNightSupported;
        return jamRoomName(name) || (openRoomsSupported && typeof name === 'string'
            && name !== '#stalemate' && /^#[a-z0-9-]{2,30}$/.test(name));
    };
    let webJamReturn = null;
    function stopLocalCamera(channel) {
        const c = app.chans.get(channel);
        if (!c) return false;
        if (app.active === channel) roomApi?.cancelPendingCam?.();
        c.myCam = false;
        roomApi?.onCam(channel, false);
        if (app.active === channel) drawChan();
        return send({ t: 'cam', ch: channel, on: false });
    }
    function room() {
        if (pageLeaving || app.sharingStopped || app.localMediaPaused) return null;
        if (!roomApi && window.LobbyRoom) {
            roomApi = window.LobbyRoom.attach({ app, send, $, previewKey, turnUrl, jamCameraTurn: betaBootstrap?.jamCameraTurn === true, isLocal, params, onCameraFailure: stopLocalCamera });
        }
        return roomApi;
    }
    const activityAvailable = c => connectionState === 'connected' && !sessionEnded && !app.localMediaPaused && !app.sharingStopped && !c.readOnly;
    const activityRoom = c => c && ['bobross', 'watch'].includes(c.kind) && activityAvailable(c);
    const jamCameraRoom = c => !!jamCameraSlot && c?.kind === 'jam' && c.jam?.cameras === true;
    const activityCameraRoom = c => activityRoom(c) || jamCameraRoom(c) && activityAvailable(c);
    function activitySnapshot(snapshot) {
        const state = window.HangoutCore.emptyState();
        // The shared decoder copies nested strokes/video. The renderer's
        // optimistic local state must never become a joined room's cache.
        window.HangoutCore.apply(state, { type: 'snapshot', state: snapshot });
        return { strokes: state.strokes.slice(-400), video: state.video };
    }
    function cacheActivity(c, m) {
        if (!c.actSnap) c.actSnap = activitySnapshot();
        if (m.kind === 'stroke') window.HangoutCore.apply(c.actSnap, { type: 'stroke', stroke: m.stroke });
        if (m.kind === 'clear') window.HangoutCore.apply(c.actSnap, { type: 'clear' });
        if (m.kind === 'video' && m.video) window.HangoutCore.apply(c.actSnap,
            { type: 'video', source: m.video.source, playing: m.video.playing, pos: m.video.pos }, { t: m.video.t });
        if (c.actSnap.strokes.length > 400) c.actSnap.strokes.splice(0, c.actSnap.strokes.length - 400);
    }
    const nickInput = $('[data-nick]');
    nickInput.value = nickInput.value || readRemembered('hangout-nick') || ''; // blank by default; remembered on this device
    const reroll = $('[data-reroll]');
    reroll.addEventListener('click', (e) => {
        const r = window.StaleNames.roll();
        nickInput.value = r.name;
        e.currentTarget.textContent = '🎲 Roll again';
        gateStatus(r.legendary ? '✨ LEGENDARY name! Keep it, it’s rare.' : '');
        nickInput.focus();
    });

    reroll.disabled = false;

    const gateStatus = (t) => { $(gameGuest ? '[data-game-guest-status]' : '[data-gate-status]').textContent = t; };
    function demoEntryHref() {
        const url = new URL('/', location.origin);
        if (entrySource) url.searchParams.set('via', entrySource);
        if (app.pendingRoomJoin === roomLinkTarget?.room) url.hash = openRoomFragment(roomLinkTarget);
        return url.pathname + url.search + url.hash;
    }
    function describeJoinLink() {
        $('[data-gate-copy]').textContent = roomLinkTarget?.table
            ? `Choose a nickname to join ${gameLabel(roomLinkTarget.table)}.`
            : 'Choose a nickname to join the room you were invited to.';
    }
    if (pendingRoomFromInvite || gameEntry?.target) describeJoinLink();
    if (!previewKey) {
        $('[data-gate-copy]').textContent = 'Not open yet. The band is still building this one.';
        $('[data-enter]').hidden = true;
        $('.nickrow').hidden = true;
    }

    let tsWidget = null;
    let tsScript = null;
    let challengeDone = null;
    function loadTurnstile() {
        if (!siteKey) return Promise.resolve('');
        $('[data-guest-check]').hidden = false;
        if (!tsScript) tsScript = new Promise((resolve) => {
            const s = document.createElement('script');
            const timeout = setTimeout(() => fail(), 20000);
            const fail = () => { clearTimeout(timeout); tsScript = null; s.remove(); $('[data-guest-check]').hidden = true; resolve(false); };
            window.__tsReady = () => { clearTimeout(timeout); resolve(true); };
            s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=__tsReady&render=explicit';
            s.async = true;
            s.onerror = fail;
            document.head.append(s);
        });
        return tsScript.then((loaded) => loaded ? new Promise((resolve) => {
            // Turnstile responses are single-use: every socket admission gets a new challenge.
            if (challengeDone) challengeDone('');
            let settled = false;
            const timeout = setTimeout(() => finish(''), 20000);
            const finish = (token) => {
                if (settled) return; settled = true;
                clearTimeout(timeout); if (challengeDone === finish) challengeDone = null;
                $('[data-guest-check]').hidden = true; resolve(token);
            };
            challengeDone = finish;
            try {
                if (tsWidget !== null) window.turnstile.reset(tsWidget);
                else tsWidget = window.turnstile.render($('[data-turnstile]'), {
                    sitekey: siteKey, size: 'flexible',
                    callback: (token) => { if (challengeDone) challengeDone(token); },
                    'error-callback': () => { if (challengeDone) challengeDone(''); },
                    'expired-callback': () => { if (challengeDone) challengeDone(''); }
                });
            } catch (err) { tsWidget = null; finish(''); }
        }) : '');
    }

    $('[data-enter]').addEventListener('click', async () => {
        if (openingArcadeRoom && connectionState === 'connected' && app.chans.has('#stalemate')) {
            startSelectedArcadeGame();
            return;
        }
        if (openingArcadeRoom && !nickInput.value.trim()) nickInput.value = window.StaleNames.roll().name;
        const nick = nickInput.value.trim();
        if (!/^[A-Za-z][A-Za-z0-9_\-[\]{}^`|]{2,19}$/.test(nick)) { nickInput.focus(); return gateStatus('Type a nick (3-20 letters or numbers, start with a letter), or tap 🎲 for a fun one.'); }
        if (!relayBase) return gateStatus('The chat server isn’t switched on yet.');
        gateStatus(openingArcadeRoom ? 'Connecting to your game…' : 'Getting you in…');
        connect(nickInput.value.trim());
    });
    $('[data-enter]').disabled = !previewKey || !relayBase;
    nickInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('[data-enter]').click(); });

    let retry = 0, networkRetryPaused = false;
    let retryTimer, channelJoinTimer;
    let connectionAttempt = 0;
    function setConnection(state) {
        connectionState = state;
        if (state !== 'connected') {
            roomLinkRequests.length = 0;
            for (const name of roomLinkDepartures.keys()) clearRoomLinkDeparture(name);
            newRoomInvite = null;
            if (gameOpenPending) {
                clearTimeout(gameOpenPending.timer); gameOpenPending = null;
                gameOpenError = 'Connection interrupted. Reconnect and try opening Game Night again.';
            }
            const willRetry = state === 'reconnecting' || state === 'offline' && networkRetryPaused;
            if (openDemo && roomInviteResults && willRetry) {
                // Keep unanswered public-room offers through automatic or manual
                // network recovery. The new socket still requests exact admission.
                for (const [key, offer] of gameInvites) {
                    if (!offer.joinResult || offer.arcade) gameInvites.delete(key);
                }
            } else gameInvites.clear();
            gameReturnOffer = null; clearPendingGameJoin(); drawGameOffer();
            finishArcadeInvitation();
            // Keep a reconnecting player's seat, but release devices immediately.
            // The separate call socket can outlive the lobby connection.
            if (state === 'reconnecting') drawRoomCall();
            else clearGameLinks();
            clearJamInvitations();
            if (pendingKeep) clearKeep(pendingKeep.stage === 'submitted' ? 'Keeping this room was not confirmed. Check Host tools after reconnecting.' : 'Your room return was interrupted. Nothing was kept.');
        }
        const label = { offline: 'Offline', connecting: 'Connecting…', reconnecting: 'Reconnecting…', connected: 'Connected', ended: 'Session ended' }[state];
        $('[data-connection]').textContent = label;
        $('[data-connection]').dataset.state = state;
        $('[data-send]').disabled = state !== 'connected';
        for (const button of [$('[data-roomtools]'), $('[data-palette-open]')])
            button.disabled = state !== 'connected' || app.localMediaPaused;
        $('[data-enter]').disabled = state === 'connecting' || state === 'reconnecting' || state === 'ended' && betaShell;
        if (gameGuest) $('[data-game-guest-retry]').hidden = state !== 'offline' && !gameGuestReloadOffered;
        $('[data-reconnect]').hidden = !(state === 'offline' || state === 'ended' && !betaShell) || !app.me;
        $$('[data-start]').forEach((b) => { b.disabled = state !== 'connected' || app.localMediaPaused || app.sharingStopped; });
        if (state !== 'connected' && app.pendingChannel) {
            setChannelPending();
            $('[data-channel-error]').textContent = 'Connection lost. Reconnect and try this channel again.';
        }
        drawCommunity(); drawRooms(); drawRoomShare(); drawMessageRecovery();
        if (state !== 'connected') {
            if ($('[data-invite-dialog]').open) closeInviteDialog();
            const palette = $('[data-palette]');
            if (palette.open) {
                palette.close();
                const reconnect = $('[data-reconnect]');
                (reconnect.hidden ? $('[data-connection]') : reconnect).focus({ preventScroll: true });
            }
            drawPeopleRoster(store(app.active), app.active.startsWith('pm:'));
        }
        refreshPaletteCohosts();
    }
    const JOIN_TIMEOUT_MS = 20_000;
    const GAME_GUEST_RETRY_DELAY_MS = 5_000;
    let cancelTransportAck = () => {};
    let cancelEntryCheck = () => {}, pageLeaving = false;
    window.addEventListener('pagehide', event => {
        pageLeaving = true;
        arcadeMedia?.onPageHide(event.persisted);
        cancelEntryCheck();
        const channel = app.active;
        const active = app.chans.get(channel);
        if (active && (active.myCam || roomApi?.hasCameraIntent(channel))) {
            active.cameraRetiring = true;
            stopLocalCamera(channel);
        }
        closeCameraGate();
        dismissMediaJoin();
        roomApi?.onLeave();
    });
    window.addEventListener('pageshow', event => {
        pageLeaving = false;
        if (!event.persisted || connectionState !== 'connected' || sessionEnded) return;
        // Back can restore the old view before the browser delivers the close
        // event. Offer a retry without starting media or a second auto-retry.
        if (app.ws?.readyState !== WebSocket.OPEN) {
            networkRetryPaused = true;
            setConnection('offline');
            return;
        }
        if (app.chans.has(app.active)) switchTo(app.active, { freshJoin: true });
    });
    function privateAccessMissing() {
        cancelEntryCheck();
        return new Promise((resolve) => {
            const controller = new AbortController();
            let settled = false;
            const finish = (missing) => {
                if (settled) return;
                settled = true; clearTimeout(timer); controller.abort();
                if (cancelEntryCheck === cancel) cancelEntryCheck = () => {};
                resolve(missing);
            };
            const cancel = () => finish(false);
            const timer = setTimeout(cancel, 3000);
            cancelEntryCheck = cancel;
            // WebSocket handshake failures hide their HTTP status. Probe only
            // the protected shell's own read-only endpoint, without retrying,
            // following redirects, refreshing access or exposing credentials.
            try {
                fetch('/beta/state' + gameGuestQuery, { credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal })
                    .then((response) => finish(response.status === 401), cancel);
            } catch { cancel(); }
        });
    }
    function retryConnection(nick, announceDisconnect = false) {
        // Only a welcome confirms admission and resets this retry budget.
        if (retry >= 5) {
            networkRetryPaused = true;
            setConnection('offline');
            if (app.me) line(app.active, { event: true, text: '* Still offline. Choose Try again to reconnect.' });
            else gateStatus('Still offline. Try joining again.');
            return;
        }
        if (announceDisconnect) line(app.active, { event: true, text: '* Disconnected. Reconnecting…' });
        networkRetryPaused = false;
        // onClose already released devices, cleared invitations and updated
        // the room. Scheduling its retry must not repeat that whole transition.
        if (connectionState !== 'reconnecting') setConnection('reconnecting');
        const delay = Math.min(10000, 1000 * (2 ** Math.min(retry++, 4))) * (0.75 + Math.random() * 0.25);
        retryTimer = setTimeout(() => connect(app.me || nick, 'automatic'), delay);
    }
    async function connect(nick, retryMode = 'manual') {
        if (sessionEnded && betaShell) return;
        if (savedMessages.size && !confirm('A saved message may already have arrived. Reconnecting clears every saved copy in this tab. Copy any text you need first. Reconnect and clear the copies?')) return;
        const retryFromNetworkPause = retryMode === 'manual' && networkRetryPaused;
        if (retryFromNetworkPause) retry = 0;
        clearMessageRecovery(); messageResultsSupported = false;
        sessionEnded = false; $('[data-session-ended]').hidden = true; $('[data-text]').readOnly = false;
        const attempt = ++connectionAttempt;
        cancelEntryCheck();
        const privateEntry = $('[data-gate-private-entry]');
        if (privateEntry) privateEntry.hidden = true;
        cancelTransportAck();
        entrySharing.disconnect();
        privateMessageContextSupported = false; keepSupported = false;
        entrySourcesSupported = null; drawEntryChoice();
        clearTimeout(retryTimer);
        // An automatic socket attempt is part of the same retry. Keep the
        // current status stable until admission, failure or a manual action.
        if (retryMode !== 'automatic' || connectionState !== 'reconnecting')
            setConnection(app.me ? 'reconnecting' : 'connecting');
        if (gameGuest && !gameGuestSeated) {
            gameGuestReloadOffered = false;
            gateStatus(app.me ? 'Reconnecting…' : 'Connecting…');
            $('[data-game-guest-retry]').hidden = true;
        }
        const tsToken = ownerSession ? '' : await loadTurnstile();
        if (attempt !== connectionAttempt) return;
        if (!ownerSession && siteKey && !tsToken) { setConnection('offline'); return gateStatus('The guest check couldn’t finish. Please try again.'); }
        const q = new URLSearchParams({ preview: previewKey, 'device-in-hello': '1' });
        if (gameGuest) {
            q.set('game-guest', '1');
            q.set('game-room', gameGuest.ref);
            if (gameGuest.tableId) q.set('table', gameGuest.tableId);
        }
        const dev = readRemembered('hangout-dev');
        if (dev) q.set('dev', dev);
        if (tsToken) q.set('ts', tsToken);
        if (app.ws) { app.ws.onclose = null; app.ws.onmessage = null; app.ws.close(1000); }
        const ws = new WebSocket(`${relayBase}/${ownerSession ? 'lobby-owner' : 'lobby'}?${q}`);
        app.ws = ws;
        const heartbeat = createIdleHeartbeat(ws, () => attempt === connectionAttempt && app.ws === ws);
        let opened = false, receivedFrame = false;
        let sessionNick = nick;
        let joinTimer, guestRetryTimer, ackTimer, ackSeq = 0, ackFrames = 0, ackSentAt = -Infinity;
        cancelTransportAck = () => {
            clearTimeout(joinTimer);
            clearTimeout(guestRetryTimer);
            clearTimeout(ackTimer); ackTimer = null; ackFrames = 0; heartbeat.stop();
        };
        const flushAck = () => {
            clearTimeout(ackTimer); ackTimer = null;
            if (attempt === connectionAttempt && ws.readyState === 1 && ackFrames) {
                // Coalesce a busy room's handled frames without exceeding the
                // server's 20-controls/second allowance during join bursts.
                const remaining = 50 - (performance.now() - ackSentAt);
                if (remaining > 0) { ackTimer = setTimeout(flushAck, remaining); return; }
                ws.send(JSON.stringify({ t: 'transport-ack', seq: ackSeq }));
                ackSentAt = performance.now();
            }
            ackFrames = 0;
        };
        ws.onopen = () => {
            opened = true;
            if (attempt === connectionAttempt) networkRetryPaused = false;
        };
        ws.onmessage = (e) => {
            if (attempt !== connectionAttempt) return;
            receivedFrame = true;
            let m; try { m = JSON.parse(e.data); } catch (err) { return; }
            if (!m || typeof m !== 'object') return;
            heartbeat.received();
            if (m.t === 'hello') heartbeat.negotiate(m.features?.transportPing);
            if (m.t === 'welcome' || m.t === 'nick-error') {
                clearTimeout(joinTimer);
                clearTimeout(guestRetryTimer);
            }
            if (m.t === 'welcome') sessionNick = m.nick;
            if (m.t !== 'transport-pong') handle(m, sessionNick);
            if (Number.isSafeInteger(m.transportSeq) && m.transportSeq > 0) {
                ackSeq = Math.max(ackSeq, m.transportSeq); ackFrames += 1;
                if (ackFrames >= 8) flushAck();
                else if (!ackTimer) ackTimer = setTimeout(flushAck, 50);
            }
        };
        const retryInterruptedConnection = () => {
            if (attempt !== connectionAttempt || app.ws !== ws || sessionEnded || pageLeaving) return;
            // A transient failed upgrade does not end an established session.
            retryConnection(nick);
        };
        const onClose = async (e, timedOut = false) => {
            if (attempt !== connectionAttempt) return;
            // Ordinary 4403 can follow a temporary loss of room membership.
            const banned = (e.code === 4003 || e.code === 4403) && e.reason === 'banned';
            const removed = e.code === 4001 || banned;
            const networkDrop = opened && !timedOut && !savedMessages.size
                && !removed && !app.kicked && ![1009, 4400, 4413, 4429, 4003, 4503, 4401, 1000].includes(e.code);
            if (arcadeOnly) {
                if (removed || [4003, 4401, 4503].includes(e.code) || e.code === 1000 && !timedOut) clearPendingArcadeResume();
                else if (networkDrop && !pageLeaving && !arcadeResumeAbandoned && !shieldActive) {
                    // A second interruption can follow welcome before the game room joins.
                    pendingArcadeResume = arcadeResumeForCurrentTable();
                }
            }
            cancelTransportAck();
            entrySharing.disconnect();
            privateMessageContextSupported = false; privateMessagePeersSupported = false; personTargetsSupported = false; roomPersonInvites = false; guestReportForm = false; roomReportForm = false; directoryReportForm = false; participantReportForm = 0; app.selfId = '';
            personPreferencePending = null;
            resetPendingReports();
            uncertainMessages();
            if (removed && app.me) {
                if (gameGuest) return leaveGameGuest('removed');
                return endSession('removed');
            }
            const interruptedRetry = !opened && (retryMode === 'automatic' || retryFromNetworkPause) && app.me && e.code === 1006
                && !timedOut && !app.kicked && !savedMessages.size;
            if (networkDrop && inRoomMusic && !pageLeaving && !shieldActive) {
                interruptedMusic = { room: inRoomMusic.room.name, ref: inRoomMusic.ref };
            } else if (!networkDrop && !interruptedRetry) interruptedMusic = null;
            if (networkDrop) arcadeMedia?.markInterrupted?.();
            // An empty retry socket never established a new session or
            // changed room capabilities. Keep one outage announcement and
            // leave the existing reconnect view in place. Even a hello can
            // change that view, so any received frame requires normal cleanup.
            const stillWaiting = retryMode === 'automatic' && app.me && !receivedFrame
                && connectionState === 'reconnecting' && (networkDrop || interruptedRetry);
            if (!stillWaiting) setConnection(networkDrop || interruptedRetry ? 'reconnecting' : 'offline');
            if (roomApi) roomApi.onLeave();
            if (timedOut) {
                const message = 'Hang Out took too long to respond. Try again.';
                gateStatus(message);
                if (app.me) line(app.active, { event: true, text: `* ${message}` });
                return;
            }
            if (e.code === 4401) return endSession();
            if (interruptedRetry && pageLeaving) {
                window.addEventListener('pageshow', retryInterruptedConnection, { once: true });
                return;
            }
            if (!opened && betaShell && !pageLeaving) {
                const missing = await privateAccessMissing();
                if (attempt !== connectionAttempt || app.ws !== ws || sessionEnded) return;
                if (pageLeaving) {
                    // pagehide aborted the probe. Resume this retry only if
                    // Back restores the same document and connection attempt.
                    if (interruptedRetry) window.addEventListener('pageshow', retryInterruptedConnection, { once: true });
                    return;
                }
                if (missing) {
                    clearPendingArcadeResume();
                    if (app.me) return endSession(openDemo ? 'expired' : 'private-access');
                    if (openDemo) {
                        gateStatus('Your guest session expired. Open Hang Out again to join.');
                        if (privateEntry) {
                            privateEntry.href = demoEntryHref();
                            privateEntry.textContent = 'Open Hang Out';
                        }
                    } else gateStatus(gameGuest ? 'Your game access expired. Ask your host for a fresh invitation.' : 'Your private access needs renewal. Reopen your invitation link or enter its code.');
                    if (privateEntry) privateEntry.hidden = false;
                    return;
                }
            }
            if (interruptedRetry) return retryInterruptedConnection();
            if (!opened && app.me) return endSession('admission');
            if (ownerSession && !opened) {
                $('[data-gate]').hidden = false; $('[data-app]').hidden = true;
                $('[data-gate-guest]').hidden = false;
                return gateStatus('Email sign-in is unavailable or expired. Sign in again to manage your rooms, or continue as a guest.');
            }
            if (!opened) return gateStatus('Couldn’t connect. Try again shortly, or ask the host if this continues.');
            if (savedMessages.size) {
                clearTimeout(retryTimer);
                gateStatus('A message may have arrived. Copy or discard saved text, then choose Try again. Reconnecting clears saved copies.');
                return;
            }
            if ([1009, 4400, 4413, 4429].includes(e.code)) {
                clearTimeout(retryTimer);
                const message = 'Connection paused to protect community capacity. Choose Try again when ready; reload if this keeps happening.';
                gateStatus(message);
                line(app.active, { event: true, text: `* ${message}` });
                return;
            }
            if (removed || [4003, 4503].includes(e.code) || app.kicked || e.code === 1000) return;
            retryConnection(nick, !stillWaiting);
        };
        ws.onclose = onClose;
        if (gameGuest && !gameGuestSeated) guestRetryTimer = setTimeout(() => {
            if (attempt !== connectionAttempt || app.ws !== ws) return;
            gateStatus('Still connecting to your game…');
            $('[data-game-guest-retry]').hidden = false;
        }, GAME_GUEST_RETRY_DELAY_MS);
        joinTimer = setTimeout(() => {
            if (attempt !== connectionAttempt || app.ws !== ws) return;
            // An open socket alone does not confirm that the visitor joined.
            ws.onopen = ws.onmessage = ws.onclose = null;
            ws.close(1000);
            void onClose({ code: 1000 }, true);
        }, JOIN_TIMEOUT_MS);
    }
    function endSession(reason = 'expired') {
        const wasVerified = ownerSession || app.verified;
        const privateView = app.active.startsWith('pm:') ? store(app.active) : null;
        endedPmLabel = privateView?.nick ? { key: app.active, nick: privateView.nick }
            : endedPmLabel?.key === app.active ? endedPmLabel : null;
        clearMessageRecovery(); messageResultsSupported = false;
        sessionEnded = true; networkRetryPaused = false; connectionAttempt++;
        arcadeMedia?.forgetInterruption();
        cancelEntryCheck();
        clearTimeout(retryTimer); cancelTransportAck();
        // Keep the unsent text under its original channel/PM key. Never move a
        // private draft into #stalemate or persist it during re-authentication.
        saveDraft(app.active, $('[data-text]').value);
        clearSavedGameReturn();
        gameReturnOffer = null;
        arcadeReturning = null;
        app.chans.clear(); app.pms.clear(); app.rooms = []; setChannelPending();
        app.band = false; app.verified = false; app.role = 'fan'; app.capabilities = {};
        ownerSession = false; removeTab('hangout-owner');
        $('[data-owner-signout]').hidden = true; $('[data-gate-guest]').hidden = true;
        $('[data-self-role]').textContent = 'Session ended';
        $('[data-room-filter] option[value=mine]').disabled = true;
        if ($('[data-room-filter]').value === 'mine') $('[data-room-filter]').value = 'active';
        app.ignores.clear(); app.peerIgnores.clear(); app.selfId = ''; personPreferencePending = null; $('[data-pmreqs]').replaceChildren();
        clearTimeout(toastTimer); toastRegion.replaceChildren(); toastRegion.hidden = true;
        resetPendingReports();
        clearGuestReportDraft();
        for (const dialog of $$('dialog')) if (dialog.open) dialog.close();
        inviteContext = null; $('[data-invite-nick]').value = ''; $('[data-invite-options]').replaceChildren();
        $('[data-sheet-buttons]').replaceChildren(); $('[data-palette-buttons]').replaceChildren();
        $('[data-adult]').checked = false;
        document.body.classList.remove('is-band', 'am-op');
        announcements.replace(() => $('[data-chat-lines]').replaceChildren());
        setConnection('ended'); drawTabs(); drawChan();
        $('[data-text]').readOnly = true;
        const draftHint = $('[data-session-draft]');
        if (draftHint) draftHint.hidden = !$('[data-text]').value.trim();
        const ended = reason === 'private-access' ? 'Your private community access needs renewal.'
            : reason === 'removed' ? 'You were removed from this session.'
            : reason === 'left' ? 'You left this chat. Your sign-in and any recorded sharing withdrawal have not been changed.' : reason === 'admission'
            ? 'Couldn’t reconnect. The service may be unavailable or your sign-in may have expired.'
            : wasVerified ? 'Your verified sign-in expired or was revoked.' : 'Your guest session expired or was revoked.';
        const next = openDemo ? (reason === 'removed' ? '' : 'Open Hang Out again to start a fresh session.')
            : reason === 'left' ? 'Return to the community to start a new chat session.' : betaShell
            ? wasVerified ? 'Return to your invitation, then verify your email again to recover your rooms.' : 'Return to your private invitation to join again.'
            : wasVerified ? 'Choose Try again to continue as a guest. Sign in again to recover your registered rooms.' : 'Choose Try again to start a fresh session.';
        $('[data-session-reason]').textContent = gameGuest ? `${gameGuestExitMessage(reason)} Ask your host for a fresh invitation.` : [ended, next, 'Cameras are off.'].filter(Boolean).join(' ');
        const reentry = $('[data-session-reentry]');
        reentry.hidden = !betaShell || !!gameGuest || (openDemo && reason === 'removed');
        reentry.textContent = openDemo ? 'Open Hang Out' : reason === 'left' ? 'Return to community' : 'Return to invitation';
        if (openDemo) reentry.href = demoEntryHref();
        if (gameGuest) $('[data-game-guest-connecting]').hidden = true;
        $('[data-session-ended]').hidden = false;
        show('chat'); $('#session-ended-title').focus({ preventScroll: true });
    }
    function gameGuestExitMessage(reason) {
        return { left: 'You left Game Night.', canceled: 'You canceled joining Game Night.', closed: 'This Game Night room closed.', removed: 'You were removed from Game Night.' }[reason] || 'Your Game Night access ended.';
    }
    function leaveGameGuest(reason) {
        if (reason === 'canceled' && app.ws) {
            app.ws.onclose = null;
            app.ws.onmessage = null;
            if (app.ws.readyState < WebSocket.CLOSING) app.ws.close(1000);
        }
        gameGuestExit = reason;
        history.replaceState({ gameSessionRef: gameGuest.sessionRef, gameExit: reason }, '', location.pathname + gameGuestQuery);
        endSession(reason);
        void closeGameGuestAccess();
    }
    async function closeGameGuestAccess() {
        const status = $('[data-session-reason]'), retry = $('[data-game-guest-exit-retry]');
        const message = gameGuestExitMessage(gameGuestExit);
        retry.hidden = true;
        status.textContent = `${message} Closing the invitation…`;
        try {
            const response = await fetch('/beta/game-night/invitation/leave', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionRef: gameGuest.sessionRef, tableId: gameGuest.tableId }), keepalive: true,
                signal: AbortSignal.timeout(10000)
            });
            if (!response.ok || (await response.json()).ok !== true) throw new Error('Invitation close unconfirmed');
            status.textContent = `${message} Ask your host for a fresh invitation.`;
        } catch {
            status.textContent = `${message} The invitation could not be closed. Try again.`;
            retry.hidden = false;
        }
    }
    const send = (obj, onTransportFailure) => {
        const commandName = obj.t === 'cmd' ? String(obj.name || '').toLowerCase()
            : obj.t === 'say' && /^\/(?!\/)/.test(obj.text || '') ? obj.text.slice(1).split(/\s/, 1)[0].toLowerCase() : '';
        if (arcadeOnly && (['quit', 'exit', 'bye'].includes(commandName)
            || ['part', 'leave'].includes(commandName) && obj.ch === app.active)) abandonArcadeResume();
        const safeCommand = ['block', 'unblock', 'ignore', 'unignore', 'part', 'leave', 'quit', 'exit', 'bye', 'help', 'h', '?', 'camoff', 'decline', 'deny'].includes(commandName);
        if (app.sharingStopped || app.localMediaPaused) {
            if (obj.t !== 'report' && !safeCommand) return false;
        }
        if (!app.ws || app.ws.readyState !== 1 || (obj.t !== 'hello' && connectionState !== 'connected')) {
            onTransportFailure?.();
            return false;
        }
        if (typeof obj.ch === 'string' && obj.ch.startsWith('pm:')) {
            const text = typeof obj.text === 'string' ? obj.text : '';
            const name = obj.t === 'cmd' ? String(obj.name || '').toLowerCase()
                : /^\/(?!\/)/.test(text) ? text.slice(1).split(/\s/, 1)[0].toLowerCase() : '';
            const implicit = obj.t === 'say' && (!name || ['me', 'slap'].includes(name))
                || obj.t === 'cmd' && ['me', 'slap', 'msg', 'm'].includes(name) && obj.pmExplicit !== true;
            if (implicit) {
                const view = store(obj.ch);
                if (!privateMessagePeersSupported || !view?.open || !view.peer || !view.ref) {
                    pmDraftNotice(view); return false;
                }
                if (!privateMessageContextSupported && ['me', 'slap'].includes(name)) {
                    toast('This command is unavailable in private chat on this server. Your draft stays here.'); return false;
                }
                obj = { ...obj, pmPeer: view.peer, pmRef: view.ref };
            } else if (!privateMessageContextSupported && !legacyPrivateCommands.has(name)) {
                toast('This command is unavailable in private chat on this server. Your draft stays here.'); return false;
            }
        }
        const writesMessage = obj.t === 'say' && !safeCommand || obj.t === 'cmd' && ['me', 'slap', 'msg', 'm'].includes(String(obj.name || '').toLowerCase());
        if (writesMessage && !entrySharing.canSend()) {
            toast('Wait for confirmation that your entrance is hidden, or reconnect. Your draft stays here.');
            return false;
        }
        const payload = JSON.stringify(obj);
        if (Number.isFinite(app.ws.bufferedAmount) && app.ws.bufferedAmount + new Blob([payload]).size > 2 * 1024 * 1024) {
            app.ws.close(4413, 'outgoing connection fell behind');
            onTransportFailure?.();
            return false;
        }
        try {
            app.ws.send(payload);
            if (commandName === 'join' || commandName === 'j') {
                const target = obj.t === 'cmd' ? obj.args?.[0] : obj.text.split(/\s+/)[1];
                if (typeof target === 'string' && /^#?[a-z0-9-]{2,30}$/i.test(target)) {
                    const room = (target.startsWith('#') ? target : '#' + target).toLowerCase();
                    latestRoomJoin = { room, ref: obj.roomInstance, attempt: connectionAttempt, link: obj.roomInvite === true };
                    const departure = roomLinkDepartures.get(room);
                    if (departure && departure.retryTimer !== null) queueMicrotask(() => resumeRoomLinkDeparture(departure));
                }
            }
            if (['quit', 'exit', 'bye'].includes(commandName)) clearMessageRecovery();
            return true;
        } catch {
            onTransportFailure?.();
            return false;
        }
    };
    const cmd = (name, args = [], ch = app.active, roomInstance, onTransportFailure) => send({ t: 'cmd', name, args, ch, ...(['msg', 'm'].includes(name) ? { pmExplicit: true } : {}), ...(roomInstance === undefined ? {} : { roomInstance }) }, onTransportFailure);
    // Named intent is explicit at prompt/API call sites, never added by the
    // generic command wrapper used by selected-person controls.
    const namedPersonCommands = new Set(['query', 'q', 'whois', 'w', 'ignore', 'unignore', 'block', 'unblock', 'accept', 'decline', 'deny', 'slap', 'invite', 'kick', 'ban', 'gban', 'mute', 'purge', 'op', 'deop', 'voice', 'devoice', 'cohost', 'transfer', 'report']);
    const namedCmd = (name, args = [], ch = app.active, roomInstance, onTransportFailure) => {
        const command = String(name).toLowerCase();
        if (ch.startsWith('pm:') && command === 'slap') return send({ t: 'say', ch, text: `/slap ${args.join(' ')}` }, onTransportFailure);
        const rankMode = command === 'mode' && /[ov]/.test(String(/^#/.test(args[0] || '') ? args[1] || '' : args[0] || ''));
        return namedPersonCommands.has(command) || rankMode
            ? send({ t: 'cmd', name, args, ch, personNamed: true, ...(roomInstance === undefined ? {} : { roomInstance }) }, onTransportFailure)
            : cmd(name, args, ch, roomInstance, onTransportFailure);
    };
    app.cmd = namedCmd;
    const personId = value => typeof value === 'string' && value.length > 0 && value.length <= 160 && !/\s|[\u0000-\u001f\u007f]/.test(value);
    const roomNonce = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
    let personPreferencePending = null, personSheetSelection = null;
    const findPerson = id => { for (const channel of app.chans.values()) { const person = channel.names?.find(row => row.id === id); if (person) return person; } return null; };
    const personLabel = context => findPerson(context.peer)?.nick || context.label || 'this visitor';
    function personContext(peer, channel, instance, label) { return { peer, channel, instance, label }; }
    function personContextValid(context) {
        return personTargetsSupported && personId(context?.peer) && !!app.selfId && context.peer !== app.selfId
            && typeof context.channel === 'string' && context.channel.startsWith('#') && roomNonce(context.instance);
    }
    function personCommand(context, name, args = []) {
        const current = context && app.chans.get(context.channel);
        const safety = ['block', 'ignore', 'unignore'].includes(name);
        if (!personContextValid(context) || connectionState !== 'connected' || !current || current.keepRef !== context.instance
            || !safety && !findPerson(context.peer)) {
            personSheetStatus('That person or room is no longer confirmed. Choose a current person.'); return false;
        }
        const values = [...args]; if (values.length) values[0] = personLabel(context);
        const sent = send({ t: 'cmd', name, args: values, ch: context.channel, roomInstance: context.instance, personContext: 1, personPeer: context.peer });
        if (!sent) personSheetStatus('The action was not sent. Reconnect before trying again.');
        return sent;
    }
    function personSheetStatus(text) {
        const sheet = $('[data-sheet]');
        let status = sheet.querySelector('[data-person-status]');
        if (sheet.open) {
            if (!status) { status = document.createElement('p'); status.dataset.personStatus = ''; status.className = 'status'; status.setAttribute('role', 'status'); sheet.append(status); }
            status.textContent = text;
        } else toast(text);
    }
    function acknowledgePersonPreferences(frame) {
        const names = frame.names, peers = frame.peers;
        if (!personTargetsSupported || !Array.isArray(names) || !Array.isArray(peers) || names.length + peers.length > 50
            || new Set(names).size !== names.length || new Set(peers).size !== peers.length
            || !names.every(name => typeof name === 'string' && /^[a-z][a-z0-9_\-\[\]{}^`|]{2,19}$/.test(name)) || !peers.every(personId)) return;
        app.ignores = new Set(names); app.peerIgnores = new Set(peers);
        if (personPreferencePending) {
            const pending = personPreferencePending;
            const matched = pending.named ? pending.name === 'unignore' && !app.ignores.has(pending.named)
                : pending.name === 'ignore' ? app.peerIgnores.has(pending.peer) : pending.name === 'unignore' && !app.peerIgnores.has(pending.peer);
            if (matched) { personPreferencePending = null; personSheetStatus('Your preference is confirmed.'); }
        }
        const ignore = $('[data-sheet] [data-person-ignore]');
        if (ignore && personSheetSelection) ignore.textContent = app.peerIgnores.has(personSheetSelection.peer) ? 'Unignore' : 'Ignore';
    }

    function updateAway(away) {
        app.away = away;
        const shortcut = $('[data-quick-cmd="away"]');
        shortcut.textContent = away ? '↩ Back' : '💤 Away';
        shortcut.setAttribute('aria-label', away ? 'Mark yourself back' : 'Mark yourself away');
    }
    function syncOwnPresence(names) {
        const self = app.selfId && Array.isArray(names) && names.find(member => member.id === app.selfId);
        if (typeof self?.away === 'boolean') updateAway(self.away);
    }

    function handle(m, nick) {
        switch (m.t) {
        case 'rate-limit':
            if (personPreferencePending) { personPreferencePending = null; personSheetStatus('That preference was not confirmed. Try again when the connection is ready.'); }
            if (pendingKeep) clearKeep('The Keep request was not confirmed. Choose the current room and try again later.');
            if (m.scope === 'report') resetPendingReports();
            if (connectionState !== 'connected') { setConnection('offline'); gateStatus(m.text); app.ws?.close(1000); }
            else if (m.scope === 'command' && app.pendingChannel && $('[data-channel-dialog]').open) {
                setChannelPending();
                reportChannelNameError(m.text, { invalid: false });
            } else {
                if (m.scope === 'command' && joiningGameRoom && !joiningRoomInvite) {
                    clearPendingGameJoin();
                    drawGameOffer();
                }
                toast(m.text);
            }
            break;
        case 'report-status':
            if (m.submitted === true) finishReport(m.id, true, m.text);
            else if (m.submitted === false && pendingReports.has(m.id)) {
                finishReport(m.id, false, m.text);
                if (m.roomFallback === true && guestReportDialog.open && activeGuestReport?.id === m.id
                    && activeGuestReport.person && !activeGuestReport.leftRoom)
                    offerRoomReport(activeGuestReport.person);
            }
            break;
        case 'message-result': messageResult(m); break;
        case 'jam-share-result': jamShareResult(m); break;
        case 'jamulus-result': {
            const c = currentJam();
            if (!c || c !== nativeJamRoom || c.name !== m.ch || c.keepRef !== m.ref || !amOp(c)) break;
            const status = $('[data-jam-native-status]');
            if (m.status === 'shared') {
                if ($('[data-jam-native-input]').value.trim() === c.jam?.nativeAddress) $('[data-jam-native-input]').value = '';
                status.textContent = 'Server address shared.';
            } else if (m.status === 'removed') {
                if (bandEndedTimer) {
                    clearTimeout(bandEndedTimer);
                    bandEndedTimer = 0;
                    drawNativeJamulus(c);
                }
                status.textContent = 'Server address removed. Disconnect in Jamulus if you joined.';
            } else if (m.status === 'invalid') status.textContent = 'Enter a server name or address, optionally followed by a port.';
            else status.textContent = 'Sharing a server address is unavailable right now.';
            break;
        }
        case 'ownership': { const c = store(m.ch); if (c) c.cohosts = m.cohosts; refreshPaletteCohosts(); break; }
        case 'owner-offer': toast(`${m.by} offered you ownership of ${m.ch}`, [['Accept ownership', () => { if (confirm(`Accept ownership of ${m.ch}?`)) cmd('acceptowner', [], m.ch); }]]); break;
        case 'sharing-stopped':
            sharingConfirmation++; sharingCleanup = 'confirmed';
            stopLocalSharing();
            if (sharingControls) { drawSharing({ ok: true, state: 'withdrawn', available: false, purposes: [], revision: sharingState?.revision || 0, canStop: true, cleanup: 'confirmed' }); }
            break;
        case 'device': writeRemembered('hangout-dev', m.token); break;
        case 'hello':
            if (typeof m.deviceToken === 'string' && m.deviceToken) writeRemembered('hangout-dev', m.deviceToken);
            endedPmLabel = null;
            messageResultsSupported = m.features?.messageResults === 1;
            jamShareResultsSupported = m.features?.jamShareResults === 1;
            nativeJamulusSupported = m.features?.nativeJamulus === 1;
            gameNightSupported = m.features?.gameNight === 1;
            gameOpenSupported = m.features?.gameOpen === 1;
            gameGuestInvitesSupported = m.features?.gameGuestInvites === 1;
            sameRoomGameInvites = m.features?.sameRoomGameInvites === 1;
            webJamChessSupported = m.features?.webJamChess === 1;
            arcadeTables.get('chess').supported = m.features?.arcadeChess === 1;
            arcadeTables.get('crapeights').supported = m.features?.arcadeCrapeights === 1;
            arcadeTables.get('turdrummy').supported = m.features?.arcadeTurdRummy === 1;
            arcadeTables.get('turdspades').supported = m.features?.arcadeTurdSpades === 1;
            arcadeTables.get('turdjack').supported = m.features?.arcadeTurdJack === 1;
            arcadeTables.get('turdtris').supported = m.features?.arcadeTurdtris === 1;
            arcadeTables.get('turdomania').supported = m.features?.arcadeTurdomania === 1;
            arcadeTables.get('turdrush').supported = m.features?.arcadeTurdRush === 1;
            arcadeTables.get('turdanoid').supported = m.features?.arcadeTurdanoid === 1;
            arcadeMediaSupported = m.features?.arcadeMedia === 1;
            if (openDemo && arcadeMediaSupported) {
                $('#mode-chat-description').textContent = 'Talk and chat with friends.';
                $('[data-jam-start-label]').textContent = 'Jam';
                $('#jam-title').textContent = 'Jam room';
                $('[data-jam-chat-only]').textContent = 'Talk here and open WebJam to play music together.';
            } else if (!openDemo) {
                $('#jam-title').textContent = nativeJamulusSupported ? 'Live music' : 'Live music with WebJam';
            }
            discordLinksSupported = m.features?.discordLinks === true;
            outsideGameLinksSupported = m.features?.outsideGameLinks === true;
            openRoomsSupported = m.features?.openRooms === 1;
            roomInviteResults = openRoomsSupported && m.features?.openRoomInviteResult === 1;
            roomPersonInvites = m.features?.roomPersonInvite === 1;
            shieldActive = m.shield === true;
            if (shieldActive) {
                clearPendingArcadeResume();
                if (arcadeOnly && arcadeResume && !app.me) {
                    location.replace(multiplayerUrl);
                    break;
                }
            }
            startGame.hidden = !gameNightSupported || !!gameGuest;
            soloArcade.hidden = !!gameGuest || (!openDemo && !gameNightSupported);
            activityGames.hidden = startGame.hidden && soloArcade.hidden;
            entrySourcesSupported = m.features?.entrySources === 1;
            privateMessageContextSupported = m.features?.privateMessageContext === 1;
            privateMessagePeersSupported = m.features?.privateMessagePeers === 1;
            personTargetsSupported = m.features?.personTargets === 1; app.selfId = ''; personPreferencePending = null;
            guestReportForm = openDemo && m.features?.guestReportForm === 1;
            roomReportForm = m.features?.roomReportForm === 1;
            directoryReportForm = m.features?.directoryReportForm === 1;
            participantReportForm = gameGuest ? 0 : [1, 2].includes(m.features?.participantReportForm)
                ? m.features.participantReportForm : Number(guestReportForm);
            app.ignores.clear(); app.peerIgnores.clear();
            entrySharing.setSupported(entrySourcesSupported); drawEntryChoice();
            keepSupported = m.features?.roomKeep === 1;
            if (app.verified !== (m.verified === true) || app.role !== m.role) gameInvites.clear();
            app.role = m.role; app.verified = m.verified === true; app.capabilities = m.capabilities || {}; $('[data-owner-signout]').hidden = !ownerSession; app.netLock = m.lock; app.budget = m.budget;
            if (app.me) {
                app.resetSession = true; setConnection('reconnecting');
                saveDraft(app.active, $('[data-text]').value);
                if (roomApi) roomApi.onLeave();
                // A rehearsal outlasts the return window. Restart it at the
                // reconnect, not at the last time the room tab was opened.
                const returning = app.chans.get(gameReturn?.room);
                if (returning) rememberGameReturn(returning, gameReturn.game);
                app.chans.clear();
                for (const [ref, view] of app.pms) {
                    // A new socket starts a fresh received transcript. Only
                    // an unsent draft keeps a closed, non-rebindable old tab.
                    if (!drafts.has(`pm:${ref}`)) { app.pms.delete(ref); continue; }
                    view.open = false; view.lines = []; view.unread = 0; view.mentions = 0;
                    recoveryContexts.delete(view);
                }
                app.rooms = []; app.active = '#stalemate';
                updateAway(false); app.ignores.clear(); app.peerIgnores.clear();
                app.restorePmOff = $('[data-pm-off]').checked;
                $('[data-pmreqs]').replaceChildren();
                $('[data-text]').value = drafts.get('#stalemate')?.text || '';
            }
            send({ t: 'hello', nick, age13: true, entrySource: entrySharing.helloSource(), transport: 1,
                ...(sameRoomGameInvites ? { sameRoomGameOffers: 1 } : {}) });
            break;
        case 'person-preferences': acknowledgePersonPreferences(m); break;
        case 'game-room-open':
            if (gameOpenPending?.request === m.request) finishGameOpen(m);
            break;
        case 'entry-source': entrySharing.acknowledge(m); break;
        case 'nick-error':
            setConnection('offline'); gateStatus(m.text);
            $(gameGuest ? '[data-game-guest-connecting]' : '[data-gate]').hidden = false;
            $('[data-app]').hidden = true;
            break;
        case 'welcome': {
            if (!app.me || app.resetSession || app.verified !== (m.verified === true)) clearMessageRecovery();
            if (sharingControls) { $('.chat').insertBefore($('[data-sharing-controls]'), $('[data-roombar]')); $('[data-sharing-leave]').disabled = false; }
            const wasIn = !!app.me;
            if (!wasIn) count('lobby-join');
            app.verified = m.verified === true; app.capabilities = m.capabilities || app.capabilities;
            $('[data-room-filter] option[value=mine]').disabled = !app.verified;
            app.me = m.nick; app.selfId = personId(m.id) ? m.id : '';
            for (const view of app.pms.values()) updatePmName(view, view.nick);
            app.band = m.band; if (!gameGuest) writeRemembered('hangout-nick', m.nick);
            $('[data-self-nick]').textContent = m.nick;
            $('[data-self-role]').textContent = app.capabilities.configure ? 'Site administrator' : app.capabilities.moderate ? 'Community moderator' : app.verified ? 'Room owner account' : 'Guest access';
            app.kicked = false; retry = 0; setConnection('connected');
            entrySharing.joined();
            if (!gameGuest) returnToKeepRoom();
            const pending = readPendingArcadeResume();
            const resume = arcadeOnly ? pending : arcadeResume;
            let returningToSeat = false;
            if (resume) {
                const { room, ref, game } = resume;
                if (arcadeTables.get(game)?.supported && !app.sharingStopped && !pendingKeep &&
                    cmd('join', [room], '#stalemate', ref)) {
                    arcadeReturning = { room, ref, game, seat: !!pending && wasIn };
                    if (pending) {
                        returningToSeat = true;
                        const attempt = connectionAttempt;
                        setTimeout(() => {
                            if (attempt !== connectionAttempt || connectionState !== 'connected'
                                || pending !== pendingArcadeResume || app.chans.get(room)?.keepRef === ref) return;
                            clearPendingArcadeResume();
                            location.replace(multiplayerUrl);
                        }, JOIN_TIMEOUT_MS);
                    }
                } else if (pending) {
                    clearPendingArcadeResume();
                    location.replace(multiplayerUrl);
                }
            } else if (pendingArcadeResume) {
                clearPendingArcadeResume();
                if (!wasIn) location.replace(multiplayerUrl);
            }
            arcadeResume = null;
            // Recover seats in the lobby when the direct Arcade return did not start a join.
            if (wasIn && app.resetSession && !arcadeReturning && !arcadeResumeAbandoned && !gameGuest && !app.sharingStopped && !pendingKeep) {
                const hint = readGameReturn();
                if (hint?.game && arcadeTables.get(hint.game)?.supported
                    && cmd('join', [hint.room], '#stalemate', hint.ref)) {
                    arcadeReturning = { ...hint, seat: true };
                    gameReturn = hint;
                    returningToSeat = true;
                }
            }
            followPendingRoomJoin();
            if (app.restorePmOff) { cmd('pm', ['off']); app.restorePmOff = false; }
            if (openingArcadeRoom) {
                $('[data-enter]').disabled = true;
            } else {
                $('[data-gate]').hidden = true;
                if (gameGuest && !gameGuestSeated) gateStatus('Connecting…');
                else {
                    $('[data-app]').hidden = false;
                    $('[data-game-guest-connecting]').hidden = true;
                }
            }
            if (!gameGuest && (!wasIn || app.resetSession)) {
                if (!returningToSeat) {
                    gameReturn = readGameReturn();
                    gameReturnOffer = gameReturn;
                }
                drawGameOffer();
            }
            if (wasIn && app.resetSession) {
                if (!gameGuest && !gameReturnOffer && !returningToSeat) toast('Connected. Room ownership and settings are kept; chat starts fresh. Choose a room to rejoin. Cameras stay off.');
            }
            else if (wasIn) line(app.active, { event: true, text: `* You are now ${m.nick}` });
            app.resetSession = false;
            document.body.classList.toggle('is-band', !!m.band);
            break;
        }
        case 'room-invite-result': {
            if (m.offerRequest) { finishRoomOfferJoin(m); break; }
            if (typeof m.accepted !== 'boolean') break;
            const request = roomLinkReply(m.room, m.ref, m.roomLinkRetry, true);
            if (roomLinkTarget && roomInviteSocket === app.ws && m.room === app.pendingRoomJoin && m.ref === pendingRoomRef
                && request === roomLinkRetryRequest) {
                if (!m.accepted && (m.retry === 'full' || m.retry === 'rate-limit')) {
                    roomLinkRetryReason = m.retry;
                    clearRoomLinkRetry();
                    drawRoomLinkRetry();
                } else {
                    const focused = document.activeElement;
                    const retryFocused = roomLinkRetryPanel.contains(focused);
                    finishPendingRoomJoin({ unavailable: openDemo && !m.accepted && m.available === false });
                    if (roomLinkRetryReason === 'unavailable' && !roomLinkRetryPanel.hidden
                        && (retryFocused || focused === document.body || $('[data-gate]').contains(focused))) roomLinkBrowse.focus();
                    else if (retryFocused) focusChannelTab(app.active);
                }
            }
            break;
        }
        case 'room-link-part-result':
            roomLinkPartResult(m);
            break;
        case 'room-person-invite-result':
            finishRoomPersonInvite(m.request, m.sent);
            break;
        case 'join': {
            const c = { ...m.ch, lines: [] };
            const linkedRoomJoined = roomLinkTarget && c.name === app.pendingRoomJoin && c.keepRef === pendingRoomRef;
            const openingOwnGame = m.roomLinkRetry === undefined && gameOpenPending && c.kind === 'game' && amOp(c);
            const request = openingOwnGame ? undefined : roomLinkReply(c.name, c.keepRef, m.roomLinkRetry);
            if (roomNonce(request) && roomNonce(c.keepRef) && !wantsRetriedRoom(c)) {
                if (app.chans.get(c.name)?.keepRef !== c.keepRef) releaseRoomLinkSeat({ ...m, roomLinkRetry: request });
                break;
            }
            const focusLinkedRoom = linkedRoomJoined && roomLinkRetryPanel.contains(document.activeElement);
            const linkedTable = linkedRoomJoined && roomLinkTarget.table;
            if (linkedRoomJoined) finishPendingRoomJoin();
            const gameOfferAccepted = joiningGameRoom === c.name && (!joiningRoomInvite || joiningRoomInvite.offer.ref === c.keepRef);
            const invite = gameOfferAccepted ? joiningGameOffer : null;
            const invitedArcade = invite?.arcade && invite.ref === c.keepRef && (c.kind === 'game' ||
                webJamChessSupported && c.kind === 'jam' && invite.arcade.game === 'chess') ? invite.arcade : null;
            const returningToGame = gameReturnOffer?.room === c.name && gameReturnOffer.ref === c.keepRef;
            const returningGame = returningToGame && gameReturnOffer.game;
            const reopenMusic = returningToGame && gameOfferAccepted && invite === requestedMusicReturn
                && canReturnToMusic(invite) && c.kind === 'jam';
            const joiningLinkedGame = gameEntry?.target?.room === c.name;
            if (joiningLinkedGame || (gameOfferAccepted && c.kind === 'game' && !gameEntry?.target && !gameEntry?.webJamGrant)) {
                gameEntry = null;
            }
            if (gameOfferAccepted) clearPendingGameJoin();
            if (returningToGame) {
                if (returningGame && !invitedArcade)
                    arcadeReturning = { ...gameReturnOffer, seat: true };
                gameReturnOffer = null;
            }
            if (linkedTable && !invitedArcade && !returningGame) selectLinkedTable(c, linkedTable);
            if (removeRoomOffers(c.name) || gameOfferAccepted || returningToGame || joiningLinkedGame) drawGameOffer();
            if (app.pendingChannel === m.ch.name) {
                setChannelPending();
                $('[data-channel-dialog]').close();
            }
            const draft = drafts.get(c.name);
            if (c.name !== '#stalemate' && draft && (!roomNonce(c.keepRef) || draft.roomInstance !== c.keepRef)) {
                drafts.delete(c.name);
            }
            app.chans.set(m.ch.name, c);
            syncOwnPresence(c.names);
            if (invitedArcade) {
                if (arcadeReturning?.room === c.name && arcadeReturning.ref === c.keepRef) arcadeReturning = null;
                beginArcadeInvitation(c, invitedArcade);
            }
            if (gameGuest && c.name === gameGuest.room && c.keepRef === gameGuest.ref) beginArcadeInvitation(c, gameGuest);
            if (pendingKeep?.stage === 'joining' && c.name === pendingKeep.room) {
                if (c.keepRef === pendingKeep.ref) pendingKeep.stage = 'confirm';
                else clearKeep('That room changed while you signed in. Nothing was kept.');
            }
            // Classic IRC: joining begins a fresh buffer; never render pre-join backlog.
            if (activityRoom(c)) c.actSnap = activitySnapshot(m.act);
            switchTo(m.ch.name, { freshJoin: true, promptInvite: m.created === true, activityTimestamp: m.ts });
            if (returningToGame || c.kind === 'jam') interruptedMusic = null;
            if (reopenMusic && currentJam() === c) musicOpen.click();
            if (c.name === '#stalemate' && openingArcadeRoom) startSelectedArcadeGame();
            if (c.name === '#stalemate' && opensActivityPicker()) {
                gameEntry = null;
                if (!currentGameOffer() && !arcadeReturning && !pendingKeep) showRoomChoices(gameNightSupported ? startGame : null);
            }
            if (c.name === '#stalemate' && webJamReturn) {
                const requestedReturn = webJamReturn;
                webJamReturn = null;
                if (gameReturnOffer?.room === requestedReturn.room && gameReturnOffer.ref === requestedReturn.ref) {
                    $('[data-game-offer-join]').click();
                }
            }
            if (focusLinkedRoom || gameOfferAccepted && !arcadeInvitation && !returningGame) focusChannelTab(c.name);
            followPendingRoomJoin();
            break;
        }
        case 'media-policy': {
            const c = app.chans.get(m.ch);
            if (!c || !Array.isArray(m.changes) || m.changes.length > 200) break;
            const members = new Set((c.names || []).map(member => member.id));
            const denied = new Set((Array.isArray(c.mediaBlocked) ? c.mediaBlocked : []).filter(id => members.has(id)));
            for (const change of m.changes) {
                if (!change || typeof change.id !== 'string' || typeof change.blocked !== 'boolean' || !members.has(change.id)) continue;
                if (change.blocked) denied.add(change.id); else denied.delete(change.id);
            }
            c.mediaBlocked = [...denied];
            const r = room();
            if (r) r.onChan(c);
            break;
        }
        case 'chan': {
            const c = app.chans.get(m.ch.name);
            if (c) {
                const hadJamCamera = jamCameraRoom(c);
                Object.assign(c, m.ch);
                syncOwnPresence(m.ch.names);
                const jamDraft = confirmJamShare(c);
                if (app.active === c.name) {
                    const hasJamCamera = jamCameraRoom(c);
                    if (hadJamCamera && !hasJamCamera) {
                        const gate = $('[data-cam-gate]');
                        if (gate.open) gate.close();
                        $('[data-adult]').checked = false;
                        if (c.myCam || roomApi?.hasCameraIntent(c.name)) {
                            c.cameraRetiring = true;
                            stopLocalCamera(c.name);
                        }
                        roomApi?.onLeave();
                    }
                    drawChan();
                    if (!hadJamCamera && hasJamCamera && activityCameraRoom(c)) room()?.onJoin(c);
                } else if (c.name === '#stalemate') drawRoomShare();
                // An own-share confirmation changes the room's invitation
                // context. Keep a newer edit through that synchronous redraw,
                // only while the same connected host still owns this editor.
                if (jamDraft && currentJam() === c && amOp(c)) $('[data-jam-link]').value = jamDraft;
                const r = room();
                if (r) r.onChan(c);
            }
            drawCommunity();
            break;
        }
        case 'act': {
            const c = app.chans.get(m.ch);
            if (m.kind === 'rtc' && jamCameraRoom(c)) {
                if (m.ch === app.active && activityCameraRoom(c)) room()?.onAct(m);
                break;
            }
            if (!activityRoom(c)) break;
            cacheActivity(c, m);
            if (m.ch === app.active) room()?.onAct(m);
            // Observe relay time when received, never when a cached playing
            // video is selected later. Background activity creates no renderer.
            else roomApi?.observeTimestamp?.(m.ts);
            break;
        }
        case 'part': case 'closed': {
            clearRoomLinkDeparture(m.ch);
            arcadeMedia?.forgetInterruption(m.ch);
            if (gameGuest && m.ch === gameGuest.room) {
                leaveGameGuest(m.t === 'closed' ? 'closed' : gameGuestExit === 'removed' ? 'removed' : 'left');
                break;
            }
            if (m.t === 'part' && !app.chans.has(m.ch)) break;
            const leavingGame = app.chans.get(m.ch)?.kind === 'game';
            const leavingFromButton = app.active === m.ch && document.activeElement === $('[data-leave]');
            forgetGameRoom(m.ch);
            if (app.active === m.ch) saveDraft(m.ch, $('[data-text]').value);
            app.chans.delete(m.ch);
            if (arcadeOnly && leavingGame && app.active === m.ch) {
                location.replace(multiplayerUrl);
                break;
            }
            if (m.t === 'closed') toast(`${m.ch} was ${m.reason}.`);
            if (app.active === m.ch) switchTo('#stalemate');
            drawTabs();
            if ((leavingGame || leavingFromButton) && app.active === '#stalemate') focusChannelTab('#stalemate');
            break;
        }
        case 'line': pushLine(m.ch, m); break;
        case 'event': pushLine(m.ch, { ...m, event: true }); break;
        case 'notice':
            if (openDemo && roomLinkTarget && roomInviteSocket === app.ws && m.roomLinkUnavailable
                && m.roomLinkUnavailable === roomLinkRetryRequest) break;
            line(app.active, { notice: true, from: m.from === 'StaleBot' ? 'Hang Out' : m.from, text: m.text, kind: m.kind });
            if (m.reportId || (gameOpenPending && m.gameOpenRequest === gameOpenPending.request)) break;
            if (m.kind === 'error') {
                const failedGameJoin = !!joiningGameRoom && !joiningRoomInvite;
                if (failedGameJoin) {
                    const failedRoom = joiningGameRoom;
                    const failedOffer = joiningGameOffer;
                    clearPendingGameJoin();
                    dismissGameOffer(failedOffer);
                    toast(jamRoomName(failedRoom) || !gameNightRoomName(failedRoom) ? `Couldn’t join ${failedRoom}. It may have closed. Ask the host to invite you again.`
                        : 'Couldn’t join Game Night. Ask the host for a fresh invitation.');
                }
                if (personPreferencePending) { personPreferencePending = null; personSheetStatus('That preference was not confirmed. Check the current person and try again.'); }
                if (pendingKeep) clearKeep();
                resetPendingReports();
                if (app.pendingChannel && $('[data-channel-dialog]').open) {
                    setChannelPending();
                    reportChannelNameError(m.text);
                } else if (!failedGameJoin) toast(m.text);
            }
            break;
        case 'denied': if (personPreferencePending) { personPreferencePending = null; personSheetStatus('That preference was not confirmed. Check the current person and try again.'); } if (pendingKeep) clearKeep(); roomApi?.cancelPendingCam?.(); line(app.active, { notice: true, from: 'Hang Out', text: m.text, kind: 'error' }); break;
        case 'list': app.rooms = m.rooms; drawRooms(); if (m.show) show('rooms'); break;
        case 'delete': for (const c of [...app.chans.values(), ...app.pms.values()]) c.lines = c.lines.filter((l) => !m.ids.includes(l.id)); $$('[data-id]').forEach((li) => { if (m.ids.includes(li.dataset.id)) li.remove(); }); break;
        case 'pm-request': pmRequest(m); break;
        case 'pm-request-ended': clearPmRequest(m); if (m.reason) toast(m.reason); break;
        case 'pm-open': openPm(m, true); break;
        case 'pm-peer': {
            const view = pmFrameView(m);
            if (view?.open) { updatePmName(view, m.with); drawTabs(); if (store(app.active) === view) drawChan(); drawMessageRecovery(); }
            break;
        }
        case 'pm-closed': {
            const previous = pmFrameView(m);
            if (previous) { previous.open = false; recoveryContexts.delete(previous); drawTabs(); if (store(app.active) === previous) { drawChan(); pmDraftNotice(previous); } else toast(`PM with ${previous.nick} closed. Your draft stays in this tab.`); }
            clearPmRequest(m); drawMessageRecovery(); break;
        }
        case 'pm': {
            const other = privateMessagePeersSupported ? m.with : m.from === app.me ? m.to : m.from;
            const view = openPm({ ...m, with: other }, false, false);
            if (view) pushLine(`pm:${view.ref}`, { ...m, ch: `pm:${view.ref}` }); break;
        }
        case 'pm-setting': $('[data-pm-off]').checked = m.off; toast(m.text); break;
        case 'invite': {
            if (app.localMediaPaused || app.sharingStopped) break;
            const ref = roomNonce(m.roomInstance) ? m.roomInstance : undefined;
            const kind = ref && Object.hasOwn(KIND_NAME, m.roomKind) ? m.roomKind : null;
            if (kind || jamRoomName(m.ch) || gameNightSupported && gameNightRoomName(m.ch) && ref) {
                const joined = app.chans.get(m.ch);
                const jamChess = webJamChessSupported && jamRoomName(m.ch) && m.arcade?.game === 'chess' && ref;
                const arcade = (gameNightRoomName(m.ch) || jamChess) && arcadeTables.get(m.arcade?.game)?.supported
                    ? gameNightInvite(m.arcade.game, m.arcade.match) : null;
                if (!joined || arcade && sameRoomGameInvites && joined.kind === 'game' && joined.openAdmission && joined.keepRef === ref) {
                    queueRoomOffer({ room: m.ch, ref, by: m.by, arcade, kind, joinResult: !!kind && m.joinResult === true });
                }
            } else toast(`${m.by} invited you to ${m.ch}`, [['Join', () => cmd('join', [m.ch])]]);
            break;
        }
        case 'kicked': {
            clearRoomLinkDeparture(m.ch);
            if (gameGuest && m.ch === gameGuest.room) { gameGuestExit = 'removed'; break; }
            arcadeMedia?.forgetInterruption(m.ch);
            forgetGameRoom(m.ch);
            app.kicked = m.ch === '#stalemate';
            toast(`${m.banned ? 'Banned' : 'Kicked'} from ${m.ch} by ${m.by}: ${m.reason}`);
            if (app.kicked) {
                clearPendingArcadeResume();
                clearGameLinks();
                clearJamInvitations();
                $('[data-gate]').hidden = false; $('[data-app]').hidden = true; gateStatus(`You got the boot (${m.reason}). Take a breather.`);
            } else {
                if (app.active === m.ch) saveDraft(m.ch, $('[data-text]').value);
                app.chans.delete(m.ch);
                if (app.active === m.ch) switchTo('#stalemate');
                drawTabs();
            }
            break;
        }
        case 'cam': {
            const c = app.chans.get(m.ch);
            if (!c || m.on && c.cameraRetiring) break;
            if (m.on && c.kind === 'jam' && !jamCameraRoom(c)) {
                c.cameraRetiring = true;
                stopLocalCamera(c.name);
                break;
            }
            if (!m.on) c.cameraRetiring = false;
            c.myCam = m.on;
            if (app.active === m.ch) drawChan();
            const r = room();
            if (r) r.onCam(m.ch, m.on);
            if (m.by && !m.on) toast(`Camera switched off by ${m.by}.`);
            break;
        }
        case 'cam-gate': {
            const c = store(app.active);
            if (activityCameraRoom(c) && c?.name === m.ch && c.keepRef === m.roomInstance) openCameraGate(c);
            break;
        }
        case 'net':
            app.netLock = m.lock; shieldActive = m.shield === true;
            if (shieldActive) {
                clearPendingArcadeResume();
                clearGameLinks();
                for (const c of app.chans.values()) if (c.jam) delete c.jam.nativeAddress;
            } else drawGameNight();
            drawJam();
            drawCommunity(); if (m.shield) toast('🛡️ Shield’s up: slow mode, cameras off for a bit.'); break;
        case 'modlog': m.entries.forEach((e) => line(app.active, { notice: true, from: 'log', text: `${new Date(e.at).toLocaleTimeString()} ${e.by} ${e.action} ${e.target} ${e.reason}` })); break;
        default: break;
        }
    }

    function store(key) { return key.startsWith('pm:') ? app.pms.get(key.slice(3)) : app.chans.get(key); }
    function pushLine(key, l) {
        const c = store(key);
        if (!c) return;
        c.lines.push(l);
        if (c.lines.length > 300) c.lines.shift();
        const active = app.active === key;
        if (active) appendLine(l);
        const hiddenRoomChat = active && $('#chat-pane').hasAttribute('data-camera-focus');
        const incoming = !l.event && !l.notice && l.from !== app.me;
        if (active && (!hiddenRoomChat || !incoming)) return;
        if (incoming) {
            c.unread = (c.unread || 0) + 1;
            if (Discovery.isMention(l.text, app.me)) c.mentions = (c.mentions || 0) + 1;
        }
        if (hiddenRoomChat) drawRoomChatUnread(c.unread);
        drawTabs();
    }
    function line(key, l) { pushLine(store(key) ? key : '#stalemate', l); }

    const hhmm = (ts) => { const d = ts ? new Date(ts) : new Date(); return `[${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}]`; };
    const colorOf = (nick) => { let h = 0; for (const ch of String(nick || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return `hsl(${h % 360} 80% 70%)`; };
    function revealFocusedChatAction(button) {
        if (document.activeElement !== button) return;
        requestAnimationFrame(() => {
            if (document.activeElement !== button) return;
            const shortWorkspace = innerWidth <= 980 && innerHeight <= 450;
            if (shortWorkspace || button.matches(':focus-visible'))
                button.scrollIntoView({ block: shortWorkspace ? 'center' : 'nearest', inline: 'nearest', behavior: 'instant' });
        });
    }
    function finishReport(id, submitted, status) {
        const pending = pendingReports.get(id);
        if (pending) { clearTimeout(pending.timer); pendingReports.delete(id); }
        if (guestReportDialog.open && activeGuestReport?.id === id) {
            guestReportSubmit.disabled = activeGuestReport.leftRoom === true && !activeGuestReport.line;
            if (submitted) guestReportDialog.close();
            else guestReportStatus.textContent = status || 'Report not confirmed. Try again or use the moderation contact.';
        }
        if (submitted && pending?.fromForm) toast(status || REPORT_QUEUED_LABEL);
        if (!submitted && pending && !pending.fromForm && status) toast(status);
        if (submitted) for (const c of [...app.chans.values(), ...app.pms.values()]) {
            const l = c.lines.find((line) => line.id === id); if (l) l.reported = true;
        }
        const button = pending?.button || $$('[data-id]').find((line) => line.dataset.id === id)?.querySelector('.flag');
        if (button) {
            if (submitted) {
                button.setAttribute('aria-disabled', 'true');
                button.tabIndex = -1;
            } else {
                button.removeAttribute('aria-disabled');
                button.tabIndex = 0;
            }
            button.textContent = submitted ? '✓' : '🚩';
            button.title = submitted ? REPORT_QUEUED_LABEL : 'Report this message';
            if (submitted) button.setAttribute('aria-label', REPORT_QUEUED_LABEL);
            revealFocusedChatAction(button);
        }
    }
    const pmReportDialog = $('[data-pm-report-dialog]');
    let pmReportIntent = null;
    pmReportDialog?.querySelector('[data-pm-report-cancel]').addEventListener('click', () => pmReportDialog.close());
    pmReportDialog?.addEventListener('close', () => {
        if (!pmReportDialog.open) pmReportIntent = null;
    });
    pmReportDialog?.querySelector('[data-pm-report-send]').addEventListener('click', () => {
        const intent = pmReportIntent;
        pmReportIntent = null;
        pmReportDialog.close();
        if (!intent?.button.isConnected || intent.line.reported || pendingReports.has(intent.line.id)) return;
        const { line, button } = intent;
        if (!sendReport({ t: 'report', id: line.id, text: line.text }, button)) toast('You are offline. Reconnect before reporting this message.');
    });
    function resetPendingReports() {
        pmReportIntent = null;
        if (pmReportDialog?.open) pmReportDialog.close();
        for (const id of [...pendingReports.keys()]) finishReport(id, false);
    }
    function sendReport(frame, button, fromForm = false) {
        if (pendingReports.has(frame.id) || !send(frame)) return false;
        if (button) { button.setAttribute('aria-disabled', 'true'); button.textContent = '…'; }
        const timer = setTimeout(() => {
            finishReport(frame.id, false);
            if (!fromForm) toast('Report confirmation did not arrive. Try again or use the moderation contact.');
        }, 10000);
        pendingReports.set(frame.id, { button, timer, fromForm });
        return true;
    }
    function canReportRoom(channel, instance) {
        const room = app.chans.get(channel);
        return roomReportForm && roomNonce(instance) && room?.keepRef === instance && room.kind !== 'lobby';
    }
    function offerRoomReport(person) {
        guestReportRoom.hidden = !canReportRoom(person.channel, person.instance);
        guestReportStatus.textContent = guestReportRoom.hidden
            ? 'That person or room changed. Use the moderation contact in House rules if they left.'
            : 'That person is no longer available to report. You can send your note as a room report.';
    }
    function roomReportTarget(channel, instance, listingTitle) {
        return { id: `m0room${instance}${crypto.randomUUID().replaceAll('-', '')}`, room: { channel, instance, listingTitle } };
    }
    function selectGuestReportTarget(target) {
        const channel = target.person?.channel ?? target.room?.channel ?? target.line?.ch;
        const room = app.chans.get(channel);
        const instance = target.person?.instance ?? target.room?.instance ?? room?.keepRef;
        const canLeave = !gameGuest && channel === app.active && room?.kind !== 'lobby'
            && roomNonce(instance) && room?.keepRef === instance && target.room?.listingTitle === undefined;
        activeGuestReport = { ...target, ...(canLeave ? { exitRoom: { channel, instance } } : {}) };
        guestReportSubmit.disabled = false;
        guestReportRoom.hidden = true;
        guestReportLeave.hidden = !canLeave;
        guestReportStatus.textContent = '';
        $('[data-guest-report-target]').textContent = target.room
            ? target.room.listingTitle === undefined
                ? `Site moderators will see the room name (${target.room.channel}) and what you share below.`
                : `Site moderators will see this listing (${target.room.listingTitle}, ${target.room.channel}) and what you share below.`
            : target.line ? `Message from ${target.line.from}. Site moderators will see this message and your note.${target.line.t === 'pm' ? '' : ' Nearby chat you received may also be included.'}`
                : `Site moderators will see who you reported (${personLabel(target.person)}), the room name, and what you share below. No audio or video is attached.`;
    }
    function clearGuestReportDraft() {
        activeGuestReport = null;
        guestReportFields.reset();
        $('[data-guest-report-target]').textContent = '';
        guestReportStatus.textContent = '';
        guestReportSubmit.disabled = false;
        guestReportRoom.hidden = true;
        guestReportLeave.hidden = true;
    }
    function openGuestReport(target) {
        guestReportFields.reset();
        selectGuestReportTarget(target);
        guestReportDialog.showModal();
    }
    guestReportLeave.addEventListener('click', () => {
        const target = activeGuestReport;
        const exit = target?.exitRoom;
        const room = exit && app.chans.get(exit.channel);
        if (!exit || app.active !== exit.channel || room?.keepRef !== exit.instance) {
            guestReportLeave.hidden = true;
            guestReportStatus.textContent = 'The room changed. Your draft is still here.';
            $('[data-guest-report-contact]').focus();
            return;
        }
        target.leftRoom = true;
        guestReportLeave.hidden = true;
        guestReportRoom.hidden = true;
        leaveRoom(exit.channel);
        if (target.line) {
            guestReportStatus.textContent = 'Your report is still here. Send it when you’re ready.';
            guestReportSubmit.focus();
        } else {
            guestReportSubmit.disabled = true;
            guestReportStatus.textContent = 'Your draft is still here. Use the moderation contact to report after leaving.';
            $('[data-guest-report-contact]').focus();
        }
    });
    guestReportRoom.addEventListener('click', () => {
        const person = activeGuestReport?.person;
        if (!person || !canReportRoom(person.channel, person.instance)) {
            guestReportRoom.hidden = true;
            guestReportStatus.textContent = 'That room changed. Use the moderation contact in House rules.';
            return;
        }
        selectGuestReportTarget(roomReportTarget(person.channel, person.instance));
        guestReportSubmit.focus();
    });
    guestReportFields.addEventListener('submit', (event) => {
        event.preventDefault();
        const target = activeGuestReport;
        if (!target || guestReportSubmit.disabled) return;
        const fields = event.currentTarget.elements;
        const frame = { t: 'report', id: target.id, reason: fields.reason.value, note: fields.note.value };
        if (target.line) frame.text = target.line.text;
        else if (target.room) {
            const { channel, instance, listingTitle } = target.room;
            if (listingTitle !== undefined) {
                if (!directoryReportForm || !app.rooms.some(room => room.name === channel && room.reportRef === instance && room.title === listingTitle)) {
                    guestReportStatus.textContent = 'That listing changed or is no longer public. Use House rules to contact moderators.';
                    return;
                }
                frame.listingTitle = listingTitle;
            } else if (!canReportRoom(channel, instance)) {
                guestReportStatus.textContent = 'That room changed. Open the current room or use the moderation contact in House rules.';
                return;
            }
            Object.assign(frame, { ch: channel, roomInstance: instance });
        } else {
            const { peer, channel, instance } = target.person;
            const room = app.chans.get(channel);
            if (!personContextValid(target.person) || room?.keepRef !== instance || !room.names?.some(person => person.id === peer)) {
                offerRoomReport(target.person);
                return;
            }
            Object.assign(frame, { ch: channel, roomInstance: instance, peer });
        }
        if (!sendReport(frame, target.button, true)) {
            guestReportStatus.textContent = 'Report could not be sent. Reconnect and try again.';
            return;
        }
        guestReportSubmit.disabled = true;
        guestReportStatus.textContent = 'Waiting for confirmation…';
    });
    $('[data-guest-report-cancel]').addEventListener('click', () => guestReportDialog.close());
    guestReportDialog.addEventListener('close', () => {
        if (guestReportDialog.open) return;
        if (activeGuestReport?.leftRoom && app.active === '#stalemate') focusChannelTab('#stalemate');
        clearGuestReportDraft();
    });
    window.addEventListener('pagehide', () => {
        resetPendingReports();
        if (guestReportDialog.open) guestReportDialog.close();
        clearGuestReportDraft();
    });
    function appendLine(l) {
        const buf = $('[data-buffer]');
        const lines = $('[data-chat-lines]');
        const li = document.createElement('li');
        if (l.id) li.dataset.id = l.id;
        const ts = document.createElement('span'); ts.className = 'ts'; ts.textContent = hhmm(l.ts); li.append(ts, ' ');
        if (l.event) { li.className = 'ev'; li.append(l.text.startsWith('*') ? l.text : `* ${l.text}`); }
        else if (l.notice) { li.className = `notice ${l.kind || ''}`; const b = document.createElement('b'); b.textContent = `-${l.from}-`; li.append(b, ' ', l.text); }
        else {
            if (l.from !== app.me && Discovery.isMention(l.text, app.me)) li.classList.add('mention');
            const who = document.createElement('button');
            who.type = 'button'; who.className = 'who'; who.style.color = colorOf(l.from);
            who.textContent = l.me ? `* ${l.prefix || ''}${l.from}` : `<${l.prefix || ''}${l.from}>`;
            if (l.t === 'pm') {
                // Historical display names never select a new live endpoint.
                who.disabled = l.self !== false || !pmFrameValid(l);
                if (!who.disabled) who.addEventListener('click', () => nickSheet(l.from, l));
            } else {
                const context = personContext(l.personPeer, l.ch, l.roomInstance, l.from);
                who.disabled = l.personSelf !== false || !personContextValid(context);
                if (!who.disabled) who.addEventListener('click', () => nickSheet(l.from, { ...context, message: l }));
            }
            li.append(who);
            const entryText = entryBadge(l.entrySource, entrySites);
            if (entryText) { const entry = document.createElement('span'); entry.className = 'entry-badge'; entry.textContent = entryText; li.append(' ', entry); }
            if (l.moderator) { const badge = document.createElement('span'); badge.className = 'badge'; badge.textContent = 'MOD'; li.append(' ', badge); }
            if (l.band) { const s = document.createElement('span'); s.className = 'badge'; s.textContent = '⭐ BAND'; li.append(' ', s); }
            li.append(' ', l.text);
            if (l.id && (l.t === 'pm' ? l.self !== true : l.personSelf !== true)) {
                const r = document.createElement('button'); r.type = 'button'; r.className = 'flag'; r.textContent = '🚩'; r.setAttribute('aria-label', `Report this ${l.t === 'pm' ? 'private ' : ''}message from ${l.from}`);
                if (l.reported) { r.setAttribute('aria-disabled', 'true'); r.tabIndex = -1; r.textContent = '✓'; r.title = REPORT_QUEUED_LABEL; r.setAttribute('aria-label', REPORT_QUEUED_LABEL); }
                else if (pendingReports.has(l.id)) { r.setAttribute('aria-disabled', 'true'); r.textContent = '…'; pendingReports.get(l.id).button = r; }
                r.addEventListener('focus', () => revealFocusedChatAction(r));
                r.addEventListener('click', () => {
                    if (l.reported || pendingReports.has(l.id)) return;
                    if (guestReportForm) return openGuestReport({ id: l.id, line: l, button: r });
                    if (l.t === 'pm') {
                        if (!pmReportDialog) return toast('Reload Hang Out before reporting a private message.');
                        if (pmReportDialog.open) return;
                        pmReportIntent = { line: l, button: r };
                        return pmReportDialog.showModal();
                    }
                    if (!sendReport({ t: 'report', id: l.id, text: l.text }, r)) return toast('You are offline. Reconnect before reporting this message.');
                });
                li.append(r);
            }
            if (l.me) li.classList.add('act');
        }
        // The server sends the report notice separately from its acknowledgement.
        // New lines must not scroll a focused nickname or report control out of the chat.
        const active = document.activeElement;
        const focusedAction = active?.matches('.flag, .who') && buf.contains(active) ? active : null;
        const outgoing = !replaying && (l.t === 'pm' ? l.self === true : l.personSelf === true);
        const stick = !focusedAction && (outgoing || buf.scrollHeight - buf.scrollTop - buf.clientHeight < 60);
        lines.append(li);
        while (lines.children.length > 300) lines.firstChild.remove();
        if (stick) {
            buf.scrollTop = buf.scrollHeight;
            if (!replaying && !jumpToLatest.hidden) { belowFold = 0; drawNewMessages(); }
        } else if (!replaying && !l.event) { belowFold += 1; drawNewMessages(); }
        if (focusedAction) {
            if (focusedAction.isConnected) revealFocusedChatAction(focusedAction);
            else focusConversation(buf); // The oldest line expired at the history limit.
        }
        if (outgoing) revealFocusedComposer();
    }

    const jumpToLatest = $('[data-new-messages]');
    function focusConversation(buf) {
        // Return keyboard focus to the log without opening a phone keyboard.
        if (!buf.hasAttribute('tabindex')) buf.tabIndex = 0;
        buf.focus({ preventScroll: true });
    }
    function drawNewMessages(reading = false) {
        const hidden = !reading && belowFold === 0;
        if (hidden && document.activeElement === jumpToLatest) focusConversation($('[data-buffer]'));
        jumpToLatest.hidden = hidden;
        if (hidden) return;
        const label = belowFold ? `${belowFold} new message${belowFold === 1 ? '' : 's'} ↓` : 'Jump to latest';
        if (jumpToLatest.textContent !== label) jumpToLatest.textContent = label;
    }
    jumpToLatest.addEventListener('click', () => {
        const buf = $('[data-buffer]');
        focusConversation(buf);
        belowFold = 0; drawNewMessages();
        buf.scrollTop = buf.scrollHeight;
    });
    $('[data-buffer]').addEventListener('scroll', () => {
        const buf = $('[data-buffer]');
        if (!buf.clientHeight) return;
        const gap = buf.scrollHeight - buf.scrollTop - buf.clientHeight;
        if (gap < 60) {
            belowFold = 0; drawNewMessages();
        } else if (jumpToLatest.hidden) drawNewMessages(true);
    });

    const activityPanel = videoActivity;
    const roomCameras = cameraStrip;
    const activityCameraSlot = roomCameras.parentElement;
    const jamCameraSlot = $('[data-jam-cameras]');
    const roomChatToggle = $('[data-room-chat-toggle]');
    const jamChatAudioResume = $('[data-jam-chat-audio-resume]');
    const mobileRoomLabel = $('[data-mobile-room-label]'), mobileRoomIcon = $('[data-mobile-room-icon]');
    const roomVideoJump = $('[data-room-video-jump]');
    const roomCamerasJump = $('[data-room-cameras-jump]');
    const jamulusSetup = $('[data-jam-native-alternative]');
    const cameraFocusScreen = window.matchMedia?.('(max-width: 900px) and (min-height: 451px)');
    const activityFocusScreen = window.matchMedia?.(
        '(max-width: 900px) and (min-height: 256px), ' +
        '(max-width: 980px) and (min-height: 256px) and (max-height: 450px) and (orientation: landscape)'
    );
    const shortActivityScreen = window.matchMedia?.('(max-height: 620px)');
    const activityReturnLabel = { bobross: 'Back to lesson', watch: 'Back to video', jam: 'Back to Jam', game: 'Back to game' };
    function mobileActivityKind(room) {
        if (!activityFocusScreen?.matches || !room || !Object.hasOwn(activityReturnLabel, room.kind)) return '';
        // Keep the camera and conversation layout when a protected Watch room
        // is already showing its camera strip on a portrait phone.
        const cameraFirst = room.kind === 'watch' && !room.openAdmission && room.name === app.active
            && cameraFocusScreen?.matches && !roomCameras.hidden;
        if (cameraFirst) return '';
        const jamSetup = room.kind === 'jam' && nativeJamulusSupported
            && (openDemo || !amOp(room) || shortActivityScreen?.matches || jamulusSetup.open);
        return ['watch', 'bobross', 'game'].includes(room.kind) || jamSetup || room.openAdmission ? room.kind : '';
    }
    const roomChatContent = '[data-buffer], [data-new-messages], [data-pmreqs], [data-quick], [data-message-recovery], [data-say]';
    let roomChatOpen = null;

    function drawRoomChatUnread(count) {
        roomChatToggle.toggleAttribute('data-unread', count > 0);
        const label = count ? `${count} unread chat message${count === 1 ? '' : 's'}` : '';
        const description = $('#room-chat-unread');
        if (description.textContent !== label) description.textContent = label;
    }

    function drawRoomVideoLayout() {
        if (!activityPanel.isConnected) return;
        const current = store(app.active);
        const activityKind = app.localMediaPaused || app.sharingStopped || $('[data-roombar]').hidden ? '' : mobileActivityKind(current);
        const videoLayout = !!activityKind && !activityPanel.hidden;
        if (videoLayout && !activityPanel.open) activityPanel.open = true;
        const desktopJam = !activityFocusScreen?.matches && current?.kind === 'jam'
            && !app.localMediaPaused && !app.sharingStopped && !$('[data-roombar]').hidden && !$('[data-jam]').hidden;
        const cameraLayout = desktopJam || !!activityKind || !!cameraFocusScreen?.matches && !activityPanel.hidden && activityPanel.open && !roomCameras.hidden;
        const chat = $('#chat-pane');
        const focused = document.activeElement;
        if (cameraLayout && focused?.closest(roomChatContent)) roomChatOpen = true;
        // Only an explicit choice should survive a switch between desktop and phone.
        const showChat = roomChatOpen ?? (desktopJam && !roomMusic);
        const cameraFocus = cameraLayout && !showChat;
        chat.toggleAttribute('data-camera-focus', cameraFocus);
        chat.toggleAttribute('data-desktop-jam', desktopJam);
        if (activityKind) chat.dataset.activityView = showChat ? 'chat' : videoLayout ? 'video' : 'stage';
        else delete chat.dataset.activityView;
        const jamCallInStage = activityKind === 'jam' && cameraFocus && (current.openAdmission || !openDemo);
        const videoCallInStage = videoLayout && cameraFocus && shortActivityScreen?.matches
            && (activityKind === 'watch' || activityKind === 'bobross');
        placeRoomMediaOffer(jamCallInStage, videoCallInStage);
        const sectionLabel = arcadeOnly ? 'Game' : activityKind ? 'Room' : 'Chat';
        const sectionIcon = arcadeOnly ? '🎮' : activityKind ? '♯' : '💬';
        if (mobileRoomLabel.textContent !== sectionLabel) mobileRoomLabel.textContent = sectionLabel;
        if (mobileRoomIcon.textContent !== sectionIcon) mobileRoomIcon.textContent = sectionIcon;
        roomCamerasJump.hidden = videoLayout || activityPanel.hidden || roomCameras.hidden;
        roomChatToggle.hidden = !cameraLayout;
        roomChatToggle.setAttribute('aria-expanded', String(!cameraFocus));
        const chatAction = cameraFocus ? 'Show room chat' : activityReturnLabel[activityKind] || 'Hide room chat';
        roomChatToggle.textContent = cameraFocus && !desktopJam ? 'Room chat' : chatAction;
        roomChatToggle.setAttribute('aria-label', chatAction);
        if (!cameraFocus && current?.unread) {
            current.unread = 0;
            current.mentions = 0;
            drawTabs();
        }
        drawRoomChatUnread(cameraFocus ? current?.unread : 0);
        roomVideoJump.hidden = current?.kind === 'jam' || videoLayout || !cameraFocus;
        reflectFullscreen();
        if ((!cameraLayout && focused === roomChatToggle) || (!cameraFocus && focused === roomVideoJump)) {
            (activityPanel.hidden ? chat.querySelector('[data-tabs] [aria-selected="true"]') : activityPanel.querySelector('summary'))?.focus({ preventScroll: true });
        }
    }

    roomChatToggle.addEventListener('click', () => {
        closeSoloPicker();
        dismissMediaJoin();
        roomChatToggle.focus({ preventScroll: true });
        roomChatOpen = roomChatToggle.getAttribute('aria-expanded') === 'false';
        drawRoomVideoLayout();
        if (roomChatOpen) {
            const buffer = $('[data-buffer]');
            buffer.scrollTop = buffer.scrollHeight;
        } else {
            revealPlayback();
            const jam = $('[data-jam]');
            if (!jam.hidden) jam.scrollTop = 0;
            room()?.playCameras();
        }
    });
    roomCamerasJump.addEventListener('click', () => {
        dismissMediaJoin();
        activityPanel.open = true;
        room()?.playCameras();
        if ($('[data-act-tiles]').tabIndex === 0) $('[data-act-tiles]').focus({ preventScroll: true });
        roomCameras.scrollIntoView({ block: 'nearest' });
    });
    roomVideoJump.addEventListener('click', () => {
        const video = $('[data-act-video]');
        video.focus({ preventScroll: true });
        video.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
    function openRoomChat() {
        if (!roomChatToggle.hidden && roomChatToggle.getAttribute('aria-expanded') === 'false') roomChatToggle.click();
    }
    new MutationObserver(drawRoomVideoLayout).observe(roomCameras, { attributes: true, attributeFilter: ['hidden'] });
    activityPanel.addEventListener('toggle', drawRoomVideoLayout);
    jamulusSetup.addEventListener('toggle', drawRoomVideoLayout);
    shortActivityScreen?.addEventListener?.('change', () => {
        placeJamAudioControls();
        drawRoomVideoLayout();
    });
    cameraFocusScreen?.addEventListener?.('change', drawRoomVideoLayout);
    activityFocusScreen?.addEventListener?.('change', () => {
        drawJam();
        drawRoomVideoLayout();
        drawRoomCall();
    });

    function switchTo(key, { freshJoin = false, promptInvite = false, activityTimestamp } = {}) {
        const focusedRoomControl = document.activeElement?.matches('#rooms-pane :is(button.room, [data-start])');
        const prev = app.active;
        const outgoing = app.chans.get(prev);
        if ((prev !== key || freshJoin) && outgoing && (outgoing.myCam || roomApi?.hasCameraIntent(prev))) {
            // Switching tabs stops capture. Ignore an older on acknowledgement
            // until the relay has confirmed that this camera is off.
            outgoing.cameraRetiring = true;
            stopLocalCamera(prev);
        }
        if (prev !== key || freshJoin) {
            closeSoloPicker();
            closeCameraGate();
        }
        const focusActivityRoom = prev !== key && (mobileActivityKind(store(key)) || store(key)?.kind === 'jam')
            && document.activeElement?.closest(roomChatContent);
        if (prev !== key) {
            if (focusActivityRoom) document.activeElement.blur();
            $('[data-quick]').scrollLeft = 0;
            saveDraft(prev, $('[data-text]').value);
            $('[data-text]').value = drafts.get(key)?.text || '';
            roomChatOpen = null;
        }
        app.active = key;
        const c = store(key);
        if (freshJoin || prev !== key) {
            newRoomInvite = promptInvite && !(c?.kind === 'jam' && roomMusic) ? c : null;
            mediaOffer = freshJoin && !(c?.kind === 'jam' && roomMusic) ? { room: c, automatic: true } : null;
            mediaJoin.reset();
        }
        rememberGameReturn(c);
        if (c && !mobileActivityKind(c)) { c.unread = 0; c.mentions = 0; }
        belowFold = 0; drawNewMessages(); replaying = true;
        announcements.replace(() => {
            $('[data-chat-lines]').replaceChildren();
            (c ? c.lines : []).forEach(appendLine);
        });
        replaying = false;
        drawTabs(); drawChan(); drawMessageRecovery();
        drawCommunity(); drawRooms();
        show('chat');
        if (prev !== key && gameEntry && !gameEntry.target && !gameEntry.webJamGrant) drawGameOffer();
        if (focusActivityRoom || focusedRoomControl && !$('#rooms-pane').getClientRects().length) focusChannelTab(key);
        const buf = $('[data-buffer]'); buf.scrollTop = buf.scrollHeight;
        const r = room();
        if (r) {
            const attach = c && c.kind !== 'lobby' && (c.kind !== 'jam' || jamCameraRoom(c));
            if ((prev !== key || freshJoin) && attach) {
                // Sample fresh relay time before applying the older playback anchor.
                if (Number.isFinite(activityTimestamp)) r.observeTimestamp?.(activityTimestamp);
                r.onJoin(c, c.actSnap);
            }
            else if (!attach) r.onLeave();
        }
    }

    function drawTabs() {
        const nav = $('[data-tabs]');
        const focusKey = nav.contains(document.activeElement) ? document.activeElement.dataset.channelKey : null;
        nav.replaceChildren();
        let totalUnread = 0;
        const mk = (key, label, unread, mentions, title) => {
            const b = document.createElement('button');
            b.type = 'button'; b.role = 'tab'; b.textContent = unread ? `${label} (${unread}${mentions ? ' · @you' : ''})` : label;
            b.dataset.channelKey = key;
            if (title) b.title = title;
            b.setAttribute('aria-selected', String(app.active === key));
            b.tabIndex = app.active === key ? 0 : -1;
            b.classList.toggle('has-mention', !!mentions);
            totalUnread += unread || 0;
            b.addEventListener('click', () => switchTo(key));
            nav.append(b);
        };
        const gameRooms = [...app.chans.values()].filter(c => c.kind === 'game');
        for (const c of app.chans.values()) {
            if (arcadeOnly && c.kind === 'lobby') continue;
            if (c.kind === 'game') {
                const label = arcadeOnly && gameRooms.length === 1 ? 'Game room'
                    : gameRooms.length === 1 ? 'Game Night' : `Game Night ${gameRooms.indexOf(c) + 1}`;
                mk(c.name, label, c.unread, c.mentions, c.name);
            } else mk(c.name, `${KIND_ICON[c.kind] === '#' ? '' : `${KIND_ICON[c.kind]} `}${channelLabel(c.name)}`, c.unread, c.mentions);
        }
        for (const [ref, p] of app.pms) mk(`pm:${ref}`, `✉ ${p.nick}${p.open ? '' : ' (closed)'}`, p.unread, p.mentions);
        if (focusKey) {
            const sameTab = $$('[role="tab"]', nav).find((tab) => tab.dataset.channelKey === focusKey);
            const nextTab = sameTab || $('[role="tab"][aria-selected="true"]', nav);
            nextTab?.focus({ preventScroll: Boolean(sameTab) });
        }
        document.title = `${totalUnread ? `(${totalUnread}) ` : ''}${arcadeOnly ? 'Multiplayer Arcade' : `${Discovery.LOBBY_LABEL} · Hang Out`}`;
    }
    $('[data-tabs]').addEventListener('keydown', (e) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
        const tabs = $$('[role="tab"]', e.currentTarget);
        const at = tabs.indexOf(document.activeElement); if (at < 0) return;
        const index = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (at + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        e.preventDefault(); tabs[index].click(); $$('[role="tab"]', e.currentTarget)[index]?.focus();
    });

    const amOp = (c) => app.band || (c && c.names && c.names.some((n) => n.nick === app.me && n.prefix === '@'));
    function clearPendingJamShare() {
        clearTimeout(jamShareTimer); pendingJamShare = null;
        $('[data-jam-form] button[type="submit"]').disabled = false;
    }
    function waitForJamShare(pending) {
        clearTimeout(jamShareTimer);
        $('[data-jam-form] button[type="submit"]').disabled = true;
        $('[data-jam-share-status]').textContent = 'Waiting for confirmation. You can edit the next paste.';
        jamShareTimer = setTimeout(() => {
            if (pendingJamShare === pending && currentJam() === pending.room && amOp(pending.room))
                $('[data-jam-share-status]').textContent = 'Still waiting. Your edit is kept; copy it before leaving or reconnecting.';
        }, Math.max(0, pending.deadline - Date.now()));
    }
    function jamShareResult(frame) {
        const pending = pendingJamShare;
        if (!jamShareResultsSupported || !pending?.requestId || frame.id !== pending.requestId
            || !['published', 'rejected'].includes(frame.status) || pending.context !== jamContext
            || currentJam() !== pending.room || !amOp(pending.room)) return;
        if (frame.status === 'published' && pending.confirmed && $('[data-jam-link]').value === pending.value) $('[data-jam-link]').value = '';
        clearPendingJamShare();
        $('[data-jam-share-status]').textContent = frame.status === 'rejected' ? 'Share rejected. Edit the paste and try again.'
            : pending.confirmed ? 'Invitation shared.' : 'The result arrived without matching room state. Your paste is kept.';
    }
    function resetJamControls(keepEditor = false, keepPending = false) {
        if (!keepPending) {
            clearPendingJamShare();
            $('[data-jam-share-status]').textContent = '';
        }
        if (!keepEditor) $('[data-jam]').hidden = true;
        const desktop = $('[data-jam-desktop]'); desktop.hidden = true; desktop.removeAttribute('href');
        $('[data-jam-desktop-help]').hidden = true;
        $('[data-jam-copy]').hidden = true;
        $('[data-jam-copy-fallback]').hidden = true; $('[data-jam-copy-value]').value = '';
        $('[data-jam-invite-copy]').hidden = true;
        $('[data-jam-invite-copy-fallback]').hidden = true; $('[data-jam-invite-copy-value]').value = '';
        $('[data-jam-invite-qr-toggle]').hidden = true;
        $('[data-jam-invite-qr-panel]').hidden = true;
        clearJamInviteQr();
        $('[data-jam-invite-qr-toggle]').setAttribute('aria-expanded', 'false');
        $('[data-jam-invite-qr-toggle]').textContent = 'Show QR code';
        if (!keepEditor) {
            $('[data-jam-link]').value = '';
            $('[data-jam-form]').hidden = true;
        }
        $('[data-jam-host-steps]').hidden = true;
        $('[data-jam-invite-room]').hidden = true;
        $('[data-jam-wait]').hidden = false;
        const web = $('[data-jam-web]'); web.hidden = true; web.disabled = true; web.onclick = null;
        $('[data-jam-audio-note]').hidden = true;
    }
    function browserInviteLink(context) {
        return context?.webReady && /^https:\/\//.test(context.web) ? context.web : '';
    }
    function roomLinkReply(room, ref, request, settled = false) {
        // Older relays omit request IDs. Their replies arrive in request order for each exact room.
        if (request !== undefined && !settled) return request;
        const index = roomLinkRequests.findIndex(attempt => attempt.room === room && attempt.ref === ref
            && (request === undefined || attempt.request === request));
        if (index < 0) return request;
        const { request: matched } = roomLinkRequests[index];
        if (settled) roomLinkRequests.splice(index, 1);
        return matched;
    }
    function wantsRetriedRoom(c) {
        const target = openDemo ? openRoomTarget(location.hash) : roomLinkTarget;
        return target?.room === c.name && target.ref === c.keepRef
            || latestRoomJoin?.attempt === connectionAttempt && !latestRoomJoin.link && latestRoomJoin.room === c.name
                && (latestRoomJoin.ref === undefined || latestRoomJoin.ref === c.keepRef);
    }
    function clearRoomLinkDeparture(name) {
        const departure = roomLinkDepartures.get(name);
        if (!departure) return;
        clearTimeout(departure.expiry);
        clearTimeout(departure.retryTimer);
        roomLinkDepartures.delete(name);
    }
    function sendRoomLinkDeparture(departure) {
        const { ch, roomLinkRetry } = departure.join;
        if (roomLinkDepartures.get(ch.name) !== departure || departure.socket !== app.ws || Date.now() >= departure.until) return;
        departure.retryTimer = null;
        if (!send({ t: 'cmd', name: 'part', args: [], ch: ch.name, roomInstance: ch.keepRef, roomLinkRetry })) {
            clearRoomLinkDeparture(ch.name);
        }
    }
    function releaseRoomLinkSeat(join) {
        const { name } = join.ch;
        clearRoomLinkDeparture(name);
        const departure = { join, socket: app.ws, retryTimer: null, until: Date.now() + JOIN_TIMEOUT_MS };
        departure.expiry = setTimeout(() => clearRoomLinkDeparture(name), JOIN_TIMEOUT_MS);
        roomLinkDepartures.set(name, departure);
        sendRoomLinkDeparture(departure);
    }
    function resumeRoomLinkDeparture(departure) {
        const { ch } = departure.join;
        if (roomLinkDepartures.get(ch.name) !== departure || departure.socket !== app.ws || !wantsRetriedRoom(ch)) return false;
        clearRoomLinkDeparture(ch.name);
        handle(departure.join, app.me);
        return true;
    }
    function roomLinkPartResult(message) {
        const departure = roomLinkDepartures.get(message.room);
        if (!departure || departure.socket !== app.ws || departure.join.ch.keepRef !== message.ref
            || departure.join.roomLinkRetry !== message.roomLinkRetry) return;
        const delay = message.retryAfter * 1000;
        if (!Number.isSafeInteger(message.retryAfter) || delay <= 0 || Date.now() + delay >= departure.until) {
            clearRoomLinkDeparture(message.room);
            return;
        }
        if (resumeRoomLinkDeparture(departure)) return;
        clearTimeout(departure.retryTimer);
        departure.retryTimer = setTimeout(() => {
            if (!resumeRoomLinkDeparture(departure)) sendRoomLinkDeparture(departure);
        }, delay);
    }
    function followPendingRoomJoin(retry = false) {
        const room = app.pendingRoomJoin;
        if (!room || connectionState !== 'connected' || sessionEnded || app.localMediaPaused || app.sharingStopped) return;
        if (retry ? !roomLinkRetryReason || roomLinkRetryTimer !== null : roomLinkRetryReason) return;
        const ref = pendingRoomRef || undefined;
        const joined = app.chans.get(room);
        if (roomLinkTarget && joined?.keepRef === ref) {
            const tableSelected = selectLinkedTable(joined, roomLinkTarget.table);
            finishPendingRoomJoin();
            if (app.active !== room) switchTo(room);
            else if (tableSelected) drawGameNight();
            return;
        }
        if (roomLinkTarget && roomInviteResults) {
            if (!retry && roomInviteSocket === app.ws) return;
            const request = crypto.randomUUID().replaceAll('-', '');
            if (send({ t: 'cmd', name: 'join', args: [room], ch: '#stalemate', roomInstance: ref, roomInvite: true, roomLinkRetry: request })) {
                if (roomLinkRequests.length >= 32) roomLinkRequests.shift();
                roomLinkRequests.push({ room, ref, request });
                roomInviteSocket = app.ws;
                roomLinkRetryRequest = request;
                if (retry) {
                    roomLinkRetryTimer = setTimeout(() => {
                        clearRoomLinkRetry();
                        drawRoomLinkRetry();
                    }, JOIN_TIMEOUT_MS);
                    drawRoomLinkRetry();
                }
            }
        } else if (cmd('join', [room], '#stalemate', ref)) finishPendingRoomJoin();
    }
    function clearRoomLinkRetry() {
        clearTimeout(roomLinkRetryTimer);
        roomLinkRetryTimer = null;
    }
    function drawRoomLinkRetry() {
        const visible = roomLinkRetryReason && !sessionEnded && !app.localMediaPaused && !app.sharingStopped;
        const connected = connectionState === 'connected';
        if (!visible || !connected) clearRoomLinkRetry();
        const trying = roomLinkRetryTimer !== null;
        const unavailable = roomLinkRetryReason === 'unavailable';
        roomLinkRetryPanel.hidden = !visible;
        const status = $('[data-room-link-status]');
        const retryMessage = roomLinkRetryReason === 'full' ? `${app.pendingRoomJoin} is full. Retry when a spot opens.`
            : `Wait a moment, then retry joining ${app.pendingRoomJoin}.`;
        const message = !visible ? '' : unavailable ? 'This room link is no longer available. Ask your host for a fresh link.'
            : !connected ? 'Waiting for a connection. Retry once you’re connected.'
            : trying ? 'Joining the room…' : retryMessage;
        if (status.textContent !== message) status.textContent = message;
        const button = $('[data-room-link-try]');
        button.hidden = unavailable;
        button.setAttribute('aria-disabled', String(!connected || trying));
        roomLinkBrowse.hidden = !unavailable;
        const dismiss = $('[data-room-link-dismiss]');
        dismiss.textContent = unavailable ? 'Dismiss' : 'Not now';
        dismiss.disabled = trying;
    }
    $('[data-room-link-try]').addEventListener('click', () => followPendingRoomJoin(true));
    roomLinkBrowse.addEventListener('click', () => {
        if (roomLinkRetryReason !== 'unavailable') return;
        finishPendingRoomJoin();
        browseOpenRooms();
    });
    $('[data-room-link-dismiss]').addEventListener('click', () => {
        if (!roomLinkRetryReason || roomLinkRetryTimer !== null) return;
        finishPendingRoomJoin();
        focusChannelTab(app.active);
    });
    function finishPendingRoomJoin({ unavailable = false } = {}) {
        // A join can finish after a new link is opened but before hashchange runs.
        const latest = openDemo && openRoomTarget(location.hash);
        const newerLink = latest && (latest.room !== app.pendingRoomJoin || latest.ref !== pendingRoomRef
            || latest.table !== roomLinkTarget?.table);
        app.pendingRoomJoin = '';
        roomInviteSocket = null;
        roomLinkTarget = null;
        pendingRoomRef = undefined;
        roomLinkRetryRequest = undefined;
        roomLinkRetryReason = unavailable && !newerLink ? 'unavailable' : '';
        clearRoomLinkRetry();
        drawRoomLinkRetry();
        if (!newerLink) history.replaceState(history.state, '', location.pathname + gameGuestQuery);
    }
    if (openDemo) window.addEventListener('hashchange', () => {
        const target = openRoomTarget(location.hash);
        if (!target) {
            if (roomLinkTarget) finishPendingRoomJoin();
            return;
        }
        if (target.room === app.pendingRoomJoin && target.ref === pendingRoomRef) {
            roomLinkTarget = target;
            if (!app.me && previewKey) describeJoinLink();
            return;
        }
        roomLinkTarget = target;
        pendingRoomRef = target.ref;
        app.pendingRoomJoin = target.room;
        roomInviteSocket = null;
        roomLinkRetryRequest = undefined;
        roomLinkRetryReason = '';
        drawRoomLinkRetry();
        if (!app.me && previewKey) describeJoinLink();
        followPendingRoomJoin();
    });
    function focusChannelTab(key, { preventScroll = true } = {}) {
        const tab = $$('[data-tabs] [data-channel-key]').find(tab => tab.dataset.channelKey === key);
        tab?.focus({ preventScroll });
        if (document.activeElement !== tab) $('.phonetabs [aria-current="true"]')?.focus({ preventScroll });
    }
    function readGameReturn() {
        let saved = gameReturn;
        if (!saved) {
            try { saved = JSON.parse(readTab(gameReturnKey)); } catch { /* Ignore stale tab data. */ }
        }
        const hint = gameNightReturnHint(saved, offerRoomName);
        if (hint) {
            writeTab(gameReturnKey, JSON.stringify(hint));
            return hint;
        }
        removeTab(gameReturnKey);
        return null;
    }
    function rememberGameReturn(room, previousGame) {
        if (app.localMediaPaused || app.sharingStopped || !room
            || (room.kind !== 'game' && room.kind !== 'jam' && room.openAdmission !== true)
            || !offerRoomName(room.name) || !roomNonce(room.keepRef)) return;
        // Tab-local room reference only. Admission, nicknames and match state stay elsewhere.
        const savedGame = gameReturn?.ref === room.keepRef && gameReturn.room === room.name ? gameReturn.game : '';
        const activeGame = room.kind === 'game' && (previousGame || (arcadeReturning?.ref === room.keepRef ? arcadeReturning.game : '') || savedGame);
        gameReturn = { room: room.name, ref: room.keepRef, until: Date.now() + 30 * 60 * 1000,
            ...(activeGame ? { game: activeGame } : {}) };
        writeTab(gameReturnKey, JSON.stringify(gameReturn));
    }
    function selectLinkedTable(room, table) {
        if (room.kind !== 'game' || !arcadeTables.get(table)?.supported) return false;
        arcadeReturning = { room: room.name, ref: room.keepRef, game: table };
        return true;
    }
    function clearSavedGameReturn() {
        interruptedMusic = null;
        gameReturn = null;
        clearPendingArcadeResume();
        removeTab(gameReturnKey);
    }
    const roomOfferKey = offer => [offer.room, offer.ref, offer.arcade?.game, offer.arcade?.match].join(':');
    function queueRoomOffer(offer) {
        const key = roomOfferKey(offer);
        if (gameInvites.has(key)) return;
        if (gameInvites.size === 5) {
            const shown = currentGameOffer();
            const queued = [...gameInvites].find(([, entry]) => entry !== shown && entry !== joiningGameOffer);
            if (queued) gameInvites.delete(queued[0]);
        }
        gameInvites.set(key, offer);
        drawGameOffer();
    }
    function removeRoomOffers(name) {
        let removed = false;
        for (const [key, offer] of gameInvites) {
            if (offer.room === name) removed = gameInvites.delete(key) || removed;
        }
        return removed;
    }
    function forgetGameRoom(name) {
        if (pendingArcadeResume?.room === name) clearPendingArcadeResume();
        const removed = removeRoomOffers(name);
        const linked = gameEntry?.target?.room === name;
        const offered = gameReturnOffer?.room === name;
        const saved = gameReturn?.room === name;
        if (linked) gameEntry = null;
        if (offered) gameReturnOffer = null;
        if (saved) clearSavedGameReturn();
        if (removed || linked || offered || saved) drawGameOffer();
    }
    function dismissGameOffer(offer) {
        if (!offer) return;
        if (offer === gameReturnOffer) {
            gameReturnOffer = null;
            if (gameReturn?.room === offer.room && gameReturn.ref === offer.ref) clearSavedGameReturn();
        } else if (offer === gameEntry?.target) gameEntry = null;
        else gameInvites.delete(roomOfferKey(offer));
        drawGameOffer();
    }
    function clearPendingGameJoin() {
        requestedMusicReturn = null;
        clearTimeout(gameJoinTimer);
        joiningGameRoom = '';
        joiningGameOffer = null;
        joiningRoomInvite = null;
    }
    function finishRoomOfferJoin(result) {
        if (!joiningRoomInvite || result.offerRequest !== joiningRoomInvite.request
            || typeof result.available !== 'boolean' || typeof result.accepted !== 'boolean') return;
        const { offer } = joiningRoomInvite;
        if (result.room !== offer.room || result.ref !== offer.ref) return;
        clearPendingGameJoin();
        if (result.accepted || !result.available) dismissGameOffer(offer);
        else drawGameOffer();
        if (!result.available) toast(`Couldn’t join ${offer.room}. It may have closed. Ask the host to invite you again.`);
    }
    function currentGameOffer() {
        const invitation = gameInvites.values().next().value;
        if (joiningGameOffer) return joiningGameOffer;
        if (gameReturnOffer && !(gameInviteSelected && invitation)) return gameReturnOffer;
        return invitation || (gameNightSupported ? gameEntry?.target : null);
    }
    function startSelectedArcadeGame() {
        if (gameOpenPending) return;
        if (!gameNightSupported || !gameOpenSupported || !arcadeTables.get(gameEntry?.table)?.supported) {
            $('[data-enter]').disabled = false;
            gateStatus('This game is temporarily unavailable. Choose another game.');
            return;
        }
        gateStatus(`Opening ${gameNightLabels[gameEntry.table]}…`);
        if (openGameRoom(true)) $('[data-enter]').disabled = true;
        else {
            $('[data-enter]').disabled = false;
            gateStatus('Couldn’t start the game. Reconnect and try again.');
        }
    }

    function finishGameOpen(result) {
        const pending = gameOpenPending;
        if (!pending) return;
        clearTimeout(pending.timer);
        gameOpenPending = null;
        const room = result?.ok && store(result.room);
        if (room?.kind === 'game' && room.keepRef === result.ref) {
            const requestedGame = pending.fromEntry && gameEntry?.table;
            if (arcadeTables.get(requestedGame)?.supported) {
                arcadeReturning = { room: room.name, ref: room.keepRef, game: requestedGame };
                arcadeShareIntent = gameEntry.prepareShare && gameGuestInvitesSupported ? arcadeReturning : null;
            }
            if (pending.fromEntry) gameEntry = null;
            if (openingArcadeRoom) {
                openingArcadeRoom = false;
                history.replaceState(demoEntryState(), '', location.pathname);
                $('[data-gate]').hidden = true;
                $('[data-app]').hidden = false;
            }
            if (app.active !== room.name) switchTo(room.name);
            else if (arcadeReturning) drawGameNight();
            if (startsInArcade && pending.fromEntry) focusChannelTab(room.name);
        } else {
            gameOpenError = typeof result?.reason === 'string' && result.reason
                ? result.reason
                : 'Couldn’t open Game Night. Try again or return to your room from the room list.';
            if (openingArcadeRoom) {
                $('[data-enter]').disabled = false;
                gateStatus(result?.reason || 'Couldn’t open the game. Try again.');
            }
        }
        drawGameOffer();
    }
    function openGameRoom(fromEntry = false) {
        if (gameOpenPending) return;
        const request = newGameNightRoomName();
        count('room-start-game');
        if (!gameOpenSupported) {
            if (fromEntry) { gameEntry = null; drawGameOffer(); }
            cmd('join', [request]);
            return;
        }
        gameOpenError = '';
        if (!cmd('gameopen', [request])) { toast('Reconnect before opening Game Night.'); return false; }
        gameOpenPending = { request, fromEntry, timer: setTimeout(() => finishGameOpen(null), 8000) };
        drawGameOffer();
        return true;
    }
    function opensActivityPicker() {
        return openRoomsSupported && gameEntry && !gameEntry.target && !gameEntry.table && !gameEntry.webJamGrant;
    }
    function drawGameOffer() {
        const opening = !!gameOpenPending;
        startGame.setAttribute('aria-disabled', String(opening));
        const roomStatus = $('[data-game-start-status]');
        const roomMessage = opening ? 'Opening Game Night…' : gameOpenError;
        if (roomStatus.textContent !== roomMessage) roomStatus.textContent = roomMessage;

        const canSwitchOffer = !!gameOfferAlternate && !!gameReturnOffer && gameInvites.size > 0;
        if (!canSwitchOffer) gameInviteSelected = false;
        const canAct = connectionState === 'connected' && !app.localMediaPaused && !app.sharingStopped;
        const offer = canAct ? currentGameOffer() : null;
        const returning = !!offer && offer === gameReturnOffer;
        const start = !openingArcadeRoom && !offer && gameNightSupported && gameEntry && !gameEntry.target && !opensActivityPicker()
            && (app.active === '#stalemate' || gameEntry.webJamGrant)
            && canAct;
        const panel = $('[data-game-offer]'), status = $('[data-game-offer-status]');
        const button = $('[data-game-offer-join]');
        const hadFocus = panel.contains(document.activeElement);
        panel.hidden = (!offer && !start) || (!offer && !!gameEntry?.webJamGrant && !!currentJam());
        if (panel.hidden) {
            status.textContent = '';
            if (hadFocus) focusChannelTab(app.active);
            return;
        }
        const jam = jamRoomName(offer?.room);
        const returningToActivity = returning && !gameNightRoomName(offer.room);
        const roomLabel = offer?.kind ? KIND_NAME[offer.kind] : jam || returningToActivity ? offer.room : 'Game Night';
        const gameLabel = arcadeTables.get(offer?.arcade?.game)?.label;
        const selectedGame = arcadeTables.get(gameEntry?.table)?.label;
        let message;
        if (start && gameEntry.webJamGrant) message = webJamChessSupported
            ? 'Open your WebJam room, then open a Chess match to reserve your guest’s seat.'
            : 'WebJam Chess invitations are unavailable in this session.';
        else if (start) message = gameOpenPending ? 'Opening Game Night…' : gameOpenError || (selectedGame
            ? `Start a Game Night for ${selectedGame}.`
            : 'Start a private Game Night or wait for your host’s invitation.');
        else if (joiningGameRoom === offer.room) message = `Joining ${roomLabel}…`;
        else if (returning) {
            message = canReturnToMusic(offer) ? 'Jam disconnected. Your camera and mic are off. Return to get a fresh music invitation.'
                : returningToActivity ? `You were disconnected from ${offer.room}. Chat starts fresh.`
                : offer.game ? 'You disconnected. Return to your game to check your seat.'
                    : 'Game Night disconnected. Return to the room to check your match.';
            if (canSwitchOffer) message += ' You also have a room invitation.';
        } else if (offer.by) message = gameLabel ? `${offer.by} invited you to play ${gameLabel}.` : `${offer.by} invited you to ${roomLabel}.`;
        else message = openRoomsSupported ? 'Your link opens this Game Night room.'
            : 'Your link points to a private Game Night. The host’s invitation is required.';
        if (status.textContent !== message) status.textContent = message;
        button.textContent = start ? (gameEntry.webJamGrant ? 'Go to WebJam rooms' : 'Start Game Night')
            : canReturnToMusic(offer) ? 'Return to Jam'
            : returning ? (offer.game ? 'Back to my seat' : 'Return to room')
            : gameLabel ? `Play ${gameLabel}` : jam || offer?.kind && offer.kind !== 'game' ? 'Join room' : 'Join Game Night';
        const busy = !!joiningGameRoom || start && (!!gameOpenPending || !!gameEntry.webJamGrant && !webJamChessSupported);
        panel.toggleAttribute('data-passive-return', returningToActivity && !canSwitchOffer && !busy);
        button.setAttribute('aria-disabled', String(busy));
        $('[data-game-offer-dismiss]').disabled = busy;
        if (gameOfferAlternate) {
            const alternateHadFocus = document.activeElement === gameOfferAlternate;
            gameOfferAlternate.hidden = !canSwitchOffer;
            gameOfferAlternate.disabled = busy;
            const alternateLabel = returning ? 'See invitation' : 'See return option';
            if (gameOfferAlternate.textContent !== alternateLabel) gameOfferAlternate.textContent = alternateLabel;
            if (alternateHadFocus && (!canSwitchOffer || busy)) button.focus();
        }
    }
    if (betaShell) mountGameNightSound($('[data-game-sound]'), $('[data-game-night]'));
    $('[data-game-offer-join]').addEventListener('click', event => {
        const offer = currentGameOffer();
        if (joiningGameRoom || connectionState !== 'connected' || sessionEnded || app.localMediaPaused || app.sharingStopped) return;
        if (!offer) {
            if (!gameNightSupported || !gameEntry || gameEntry.target) return;
            if (gameEntry.webJamGrant) {
                if (webJamChessSupported) {
                    show('rooms');
                    $('[data-room-directory-title]').focus();
                }
                return;
            }
            return openGameRoom(true);
        }
        unlockGameNightAudio(event);
        const joined = app.chans.get(offer.room);
        if (offer.arcade && sameRoomGameInvites && joined?.kind === 'game' && joined.openAdmission && joined.keepRef === offer.ref) {
            dismissGameOffer(offer);
            beginArcadeInvitation(joined, offer.arcade);
            if (app.active !== joined.name) switchTo(joined.name);
            else drawGameNight();
            const controller = arcadeTables.get(offer.arcade.game)?.controller;
            // Opening a closed panel loads its match state. An open panel needs a fresh snapshot.
            if (controller?.isOpen()) controller.sync();
            revealArcadeTable(controller);
            return;
        }
        const confirmedJoin = offer.joinResult || (roomInviteResults && offer === gameReturnOffer);
        const request = confirmedJoin ? crypto.randomUUID().replaceAll('-', '') : '';
        const sent = request ? send({ t: 'cmd', name: 'join', args: [offer.room], ch: app.active, roomInstance: offer.ref, roomOfferJoin: request })
            : cmd('join', [offer.room], app.active, offer.ref);
        if (!sent) {
            return toast(gameNightRoomName(offer.room) ? 'Reconnect before joining Game Night.' : 'Reconnect before joining the room.');
        }
        requestedMusicReturn = event.isTrusted && canReturnToMusic(offer) ? offer : null;
        joiningGameRoom = offer.room;
        joiningGameOffer = offer;
        joiningRoomInvite = request ? { offer, request } : null;
        gameJoinTimer = setTimeout(() => {
            clearPendingGameJoin();
            drawGameOffer();
            toast('The room didn’t open. Try again.');
        }, JOIN_TIMEOUT_MS);
        drawGameOffer();
    });
    $('[data-game-offer-dismiss]').addEventListener('click', () => {
        const offer = currentGameOffer();
        if (offer && !joiningGameRoom) dismissGameOffer(offer);
        else if (!offer && gameEntry) { gameEntry = null; drawGameOffer(); }
    });
    gameOfferAlternate?.addEventListener('click', () => {
        if (joiningGameRoom || !gameReturnOffer || !gameInvites.size) return;
        gameInviteSelected = !gameInviteSelected;
        drawGameOffer();
        $('[data-game-offer-join]').focus();
    });
    window.addEventListener('pagehide', () => {
        const c = app.chans.get(gameReturn?.room);
        if (connectionState === 'connected') rememberGameReturn(c);
    });
    function clearJamInviteQr() {
        const canvas = $('[data-jam-invite-qr]');
        canvas.width = canvas.width; // Reset the backing bitmap and drawing state.
        canvas.removeAttribute('data-invite-url');
    }
    function drawJamInviteQr(link) {
        clearJamInviteQr();
        const canvas = $('[data-jam-invite-qr]');
        if (!link || !window.HangoutQrLite?.draw) { canvas.removeAttribute('data-invite-url'); return; }
        window.HangoutQrLite.draw(canvas, link);
    }
    function clearJamInvitations() {
        closeInRoomMusic();
        // A disconnected tab has no current room admission. Purge cached
        // capabilities too, so selecting an old tab cannot reveal them again.
        for (const c of app.chans.values()) if (c.kind === 'jam') c.jam = null;
        jamContext = null;
        resetJamControls();
        drawNativeJamulus(null);
        drawJamAudioMode(null);
    }
    function currentJam() {
        const c = app.chans.get(app.active);
        return !gameGuest && connectionState === 'connected' && !app.localMediaPaused && !app.sharingStopped
            && c?.kind === 'jam' && c.names?.some(n => n.nick === app.me) ? c : null;
    }
    function confirmJamShare(c) {
        const pending = pendingJamShare;
        if (pending?.requestId) return; // Correlated feedback, not a state echo, completes this request.
        if (!pending || pending.room !== c || pending.context !== jamContext || currentJam() !== c || !amOp(c)) return;
        const confirmed = pending.web ? c.jam?.web : c.jam?.invitation || c.jam?.desktop;
        if (confirmed !== pending.sharedValue) return;
        const input = $('[data-jam-link]');
        const newerDraft = input.value === pending.value ? '' : input.value;
        if (input.value === pending.value) input.value = '';
        pendingJamShare = null;
        return newerDraft;
    }
    function webJamInviteReady(links) {
        return !!(links?.invitation || links?.desktop || links?.webReady);
    }

    function drawJam() {
        const c = currentJam();
        if (inRoomMusic && (inRoomMusic.room !== c || inRoomMusic.ref !== c?.keepRef || shieldActive)) closeInRoomMusic();
        const nativeAddressFirst = drawNativeJamulus(c);
        if (openDemo) {
            $('[data-jam]').hidden = !c;
            $('[data-jam-chat-only]').hidden = drawJamAudioMode(c);
            return;
        }
        if (app.sharingStopped || app.localMediaPaused) { drawJamAudioMode(null); resetJamControls(); $('[data-jam]').hidden = true; return; }
        const links = shieldActive ? null : c?.jam;
        const next = c ? { room: c, host: !!amOp(c), invitation: links?.invitation || links?.desktop || '',
            desktop: links?.desktop || '', web: links?.web || '', webReady: links?.webReady === true } : null;
        const unchanged = jamContext && next && Object.keys(next).every(key => next[key] === jamContext[key]);
        const pending = pendingJamShare;
        // Keep the editor and outstanding request tied to the same authorized room
        // even when a co-host changes its links while the result is in flight.
        const keepEditor = !shieldActive && jamContext?.room === c && jamContext.host && next?.host;
        const keepPending = keepEditor && pending?.requestId && pending.room === c && pending.context === jamContext;
        if (keepPending && (pending.web ? next.web : next.invitation) === pending.sharedValue) pending.confirmed = true;
        if (!unchanged) {
            resetJamControls(keepEditor, keepPending); jamContext = next;
            if (keepPending) pending.context = jamContext;
        }
        const roomAudioVisible = drawJamAudioMode(c, !!(next?.invitation || next?.webReady || c?.jam?.nativeAddress));
        if (!next) return;
        $('[data-jam]').hidden = false;
        $('[data-jam-shield]').hidden = !shieldActive;
        $('[data-jam-form]').hidden = !next.host || shieldActive;
        $('[data-jam-invite-room]').hidden = shieldActive || !next.host || !!roomSharePath && c.openAdmission;
        const desktop = $('[data-jam-desktop]');
        const desktopInvite = /^webjam:\/\//.test(next.desktop);
        const openInApp = desktopInvite && musicPlatform === 'macos';
        desktop.hidden = !openInApp;
        if (openInApp) desktop.setAttribute('href', next.desktop);
        else desktop.removeAttribute('href');
        const desktopHelp = $('[data-jam-desktop-help]');
        desktopHelp.hidden = !desktopInvite || openInApp;
        if (!desktopHelp.hidden) {
            const mobile = musicPlatform === 'ios' || musicPlatform === 'android';
            desktopHelp.textContent = mobile
                ? (next.webReady ? 'Choose Join in browser to play here, or copy the invitation for a computer with WebJam.'
                    : 'Copy this invitation for a computer with WebJam. To play on this device, ask your host for a browser invite or a Jamulus server address.')
                : 'Copy the invitation, then paste it into the Join screen in the WebJam desktop app.';
        }
        const shared = webJamInviteReady(next);
        $('[data-jam-host-steps]').hidden = shieldActive || !next.host || shared;
        $('[data-jam-actions]').hidden = shieldActive || !shared && (next.host || nativeAddressFirst);
        const waiting = $('[data-jam-wait]');
        waiting.textContent = nativeJamulusSupported
            ? 'Waiting for a WebJam invite from the host. You can also use Jamulus on iPhone or desktop.'
            : 'Waiting for a WebJam invite from the host. Room chat is available.';
        waiting.hidden = shared || (roomAudioVisible && c.jam?.audioMode === 'music');
        $('[data-jam-copy]').hidden = !next.invitation;
        const browserLink = browserInviteLink(next);
        $('[data-jam-invite-copy]').hidden = !browserLink;
        $('[data-jam-invite-qr-toggle]').hidden = !browserLink;
        if (!browserLink) {
            clearJamInviteQr();
            $('[data-jam-invite-qr-panel]').hidden = true;
            $('[data-jam-invite-qr-toggle]').setAttribute('aria-expanded', 'false');
            $('[data-jam-invite-qr-toggle]').textContent = 'Show QR code';
        } else if (!$('[data-jam-invite-qr-panel]').hidden) drawJamInviteQr(browserLink);
        const web = $('[data-jam-web]'); web.hidden = !next.webReady; web.disabled = !next.webReady;
        $('[data-jam-audio-note]').hidden = !next.webReady;
        web.title = 'Open the host’s browser invitation; headphones and audio consent are required there';
        const context = jamContext;
        web.onclick = () => {
            if (jamContext === context && currentJam() === context.room && context.webReady && /^https:\/\//.test(context.web))
                window.open(context.web, '_blank', 'noopener,noreferrer');
        };
    }
    function placeJamAudioControls() {
        const mode = $('[data-jam-audio-mode]');
        const title = $('#jam-title');
        const alternative = jamulusSetup;
        const form = $('[data-jam-native-form]');
        const compactNativeJam = activityFocusScreen?.matches && !$('[data-jam-native]').hidden;
        const shortHostSetup = compactNativeJam && !openDemo && !form.hidden && shortActivityScreen?.matches;
        const focused = document.activeElement;
        if (!openDemo) {
            const setupAnchor = shortHostSetup ? title : $('[data-jam-invite-room]');
            if (setupAnchor.nextElementSibling !== alternative) setupAnchor.after(alternative);
        }
        let audioAnchor = title;
        if (roomMusic && !$('[data-room-music]').hidden) audioAnchor = alternative;
        else if (compactNativeJam && openDemo) audioAnchor = form;
        else if (compactNativeJam && (shortHostSetup || alternative.hasAttribute('data-address-first'))) audioAnchor = alternative;
        if (audioAnchor.nextElementSibling !== mode) audioAnchor.after(mode);
        if (document.activeElement !== focused && (alternative.contains(focused) || mode.contains(focused))) {
            focused.focus({ preventScroll: true });
        }
    }

    const rehearsal = $('[data-rehearse]');
    const musicOpen = $('[data-music-in-room]');
    const musicClose = $('[data-music-close]');
    const restoreTalk = $('[data-restore-talk]');
    restoreTalk.addEventListener('click', () => {
        if (!musicTabRef || currentJam()?.keepRef !== musicTabRef) return;
        musicTabRef = null;
        drawRoomCall();
        musicOpen.focus();
    });
    const musicPanel = $('#jam-music-panel');
    const musicStatus = $('[data-music-status]');
    const musicClient = $('[data-music-client]');
    const musicRetry = $('[data-music-retry]');
    function retryMusic(attempt) {
        if (!attempt || attempt !== inRoomMusic || currentJam() !== attempt.room ||
            attempt.room.keepRef !== attempt.ref || shieldActive) return;
        closeInRoomMusic();
        musicOpen.click();
    }
    musicRetry.addEventListener('click', () => retryMusic(inRoomMusic));
    function closeInRoomMusic(restoreFocus = false) {
        if (!inRoomMusic) return;
        inRoomMusic.controller.abort();
        inRoomMusic = null;
        musicClient.replaceChildren();
        musicStatus.textContent = '';
        musicRetry.hidden = true;
        musicPanel.hidden = musicClose.hidden = true;
        musicOpen.hidden = false;
        musicOpen.setAttribute('aria-expanded', 'false');
        if (restoreFocus) musicOpen.focus();
    }
    musicClose.addEventListener('click', () => { closeInRoomMusic(true); drawRoomCall(); });
    musicOpen.addEventListener('click', async () => {
        const room = currentJam();
        if (!roomMusic || !room || shieldActive || inRoomMusic || room.keepRef === musicTabRef) return;
        const attempt = inRoomMusic = { room, ref: room.keepRef, controller: new AbortController() };
        const active = () => inRoomMusic === attempt && currentJam() === room && room.keepRef === attempt.ref && !shieldActive;
        dismissMediaJoin();
        drawRoomCall();
        musicOpen.hidden = true;
        musicOpen.setAttribute('aria-expanded', 'true');
        musicPanel.hidden = musicClose.hidden = false;
        musicClose.focus({ preventScroll: true });
        musicStatus.textContent = 'Preparing music…';
        const timer = setTimeout(() => attempt.controller.abort(), 35000);
        try {
            const response = await fetch('/jam-music', {
                method: 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal: attempt.controller.signal,
                headers: { 'X-Join-Rehearsal': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ room: room.name })
            });
            const result = response.ok ? await response.json() : null;
            if (!active()) return;
            if (!/^#k=[A-Za-z0-9_-]{43}&s=[a-f0-9]{64}&g=1&e=\d{10}$/.test(result?.invite || '')) {
                // A new tab uses the same issuer. Retrying a superseded request
                // can also interrupt the player's newer session.
                musicRetry.hidden = [401, 403, 409].includes(response.status);
                if (response.status === 409) {
                    musicStatus.textContent = 'Music is unavailable here. Use your newer music panel or tab.';
                } else if (musicRetry.hidden) {
                    musicStatus.textContent = 'Music is unavailable here. Close this panel and rejoin the Jam room.';
                } else if (response.status === 429) {
                    musicStatus.textContent = 'Music is busy. Wait a few seconds before trying again.';
                } else {
                    musicStatus.textContent = 'Music is unavailable right now. Close this panel to use Room call, or try music again later.';
                }
                return;
            }
            const frame = document.createElement('iframe');
            frame.title = 'Join music in this room';
            frame.allow = "microphone 'self'";
            frame.referrerPolicy = 'no-referrer';
            // Bind only the current same-origin player. A new invite must never
            // start capture or take the place of a different room's session.
            frame.addEventListener('load', () => {
                if (!active()) return;
                const headphones = frame.contentDocument?.getElementById('headphones');
                const monitor = () => {
                    if (!active()) return;
                    attempt.monitor = !!headphones?.checked;
                    drawRoomCall();
                };
                monitor();
                headphones?.addEventListener('change', monitor, { signal: attempt.controller.signal });
                const button = frame.contentDocument?.getElementById('rejoin-room');
                if (!button) return;
                button.addEventListener('click', event => {
                    if (event.isTrusted && button.getClientRects().length) retryMusic(attempt);
                }, { signal: attempt.controller.signal });
                button.hidden = false;
                const help = frame.contentDocument.getElementById('rejoin-help');
                if (help) help.textContent = 'Get a fresh invitation. Your microphone stays off until you join.';
            });
            musicClient.replaceChildren(frame);
            // Keep the invitation out of the parent document and storage.
            frame.contentWindow.location.replace('/join/?in-room=1' + result.invite);
            musicStatus.textContent = '';
        } catch {
            if (active()) {
                musicRetry.hidden = false;
                musicStatus.textContent = 'Couldn’t open music. Check your connection and try again.';
            }
        } finally {
            clearTimeout(timer);
        }
    });
    rehearsal?.addEventListener('click', event => {
        if (!roomMusic || !currentJam() || shieldActive) { event.preventDefault(); return; }
        closeInRoomMusic();
        // With noopener the lobby cannot observe tab closure. Restore controls
        // only after explicit confirmation, and never restore a live microphone.
        musicTabRef = currentJam().keepRef;
        dismissMediaJoin();
        // Stop our own room talk (including pending captures). Other musicians
        // keep their call and the public room never receives a private link.
        arcadeMedia?.setRoom(null);
        drawRoomCall();
        const nonce = crypto.randomUUID();
        const room = app.active;
        rehearsal.hash = nonce;
        // A short, one-time tab handoff. Never store a music invite or put
        // the room in a URL. The Worker separately validates membership.
        const key = 'hangout-music-start';
        try {
            localStorage.setItem(key, JSON.stringify({ nonce, room, at: Date.now() }));
            setTimeout(() => {
                try {
                    if (JSON.parse(localStorage.getItem(key))?.nonce === nonce) localStorage.removeItem(key);
                } catch { /* Storage may be disabled. */ }
            }, 60000);
        } catch {
            if (typeof BroadcastChannel === 'function') {
                const channel = new BroadcastChannel(key + nonce);
                channel.onmessage = () => { channel.postMessage(room); channel.close(); };
                setTimeout(() => channel.close(), 60000);
            }
        }
    });

    const jamNativeInput = $('[data-jam-native-input]');
    const jamCustomToggle = $('[data-jam-custom-toggle]');
    const jamCustomEditor = $('#jam-custom-editor');
    function showJamEditor(open) {
        jamCustomEditor.hidden = !open;
        jamNativeInput.disabled = !open;
        jamCustomToggle.setAttribute('aria-expanded', String(open));
        jamCustomToggle.textContent = open ? 'Hide server entry' : 'Use another server';
    }
    jamCustomToggle.addEventListener('click', () => showJamEditor(jamCustomEditor.hidden));

    function revealJamulusInput() {
        if (!openDemo || innerWidth > 980 || innerHeight > 450 || innerWidth <= innerHeight) return;
        requestAnimationFrame(() => {
            if (document.activeElement !== jamNativeInput) return;
            const stage = jamNativeInput.closest('#chat-pane[data-activity-view="stage"] > [data-jam]');
            if (!stage || getComputedStyle(stage).overflowY !== 'auto') return;
            const input = jamNativeInput.getBoundingClientRect();
            const area = stage.getBoundingClientRect();
            const height = stage.clientHeight;
            if (height < input.height) return;
            const inset = Math.min(6, (height - input.height) / 2);
            const top = area.top + stage.clientTop + inset;
            const bottom = top + height - 2 * inset;
            if (input.top < top) stage.scrollTop -= top - input.top;
            else if (input.bottom > bottom) stage.scrollTop += input.bottom - bottom;
        });
    }

    // Tab has moved focus by the time the key is released.
    jamNativeInput.addEventListener('keyup', event => {
        if (event.key === 'Tab') revealJamulusInput();
    });

    function detectMusicPlatform() {
        const ua = navigator.userAgent;
        if (/iPhone|iPad|iPod/i.test(ua) || (/MacIntel/i.test(navigator.platform) && navigator.maxTouchPoints > 1)) return 'ios';
        if (/Android/i.test(ua)) return 'android';
        if (/Windows NT/i.test(ua)) return 'windows';
        if (/Macintosh|Mac OS X/i.test(ua)) return 'macos';
        if (/Linux/i.test(ua) && !/CrOS/i.test(ua)) return 'linux';
        return '';
    }
    function drawJamServerHelp() {
        const help = $('#jam-native-share-help');
        let guidance = 'Using your own server? Everyone in this room can see the address you share.';
        if ($('[data-jam-native-ready]').hidden && $('[data-jam-band-choice]').hidden) {
            guidance = roomMusic ? 'Only enter a server you want everyone in this room to see.'
                : $('[data-jam-native]').classList.contains('jam-app-confirmed')
                ? 'Everyone here can see what you share. For a private rehearsal, leave this blank. In Jamulus, tap Connect and paste the address there or choose a recent server.'
                : 'No band server available here. Use room talk or share your own address with everyone in this room.';
        }
        if (help.textContent !== guidance) help.textContent = guidance;
    }

    function prioritizeJamulusInstaller() {
        if (!musicPlatform) return;
        const primary = $('[data-jam-install-primary]');
        const installer = $(`[data-jam-platform-install="${musicPlatform}"]`);
        primary.append(installer);
        if (musicPlatform === 'ios' && $('[data-jam-app-choice]')) {
            // iOS has no supported server URL. Keep the store link independent of the address.
            installer.setAttribute('aria-label', 'Get Jamulus for iPhone and iPad on the App Store');
            installer.textContent = 'App Store ↗';
            const heading = $('#jam-native-title');
            heading.after(primary);
            const panel = heading.parentElement;
            panel.classList.add('jam-native-ios');
            const choice = $('[data-jam-app-choice]');
            const purpose = $('#jam-native-purpose');
            const description = purpose.textContent;
            const platforms = $('[data-jam-install-platforms]');
            const key = 'hangout-jamulus-ios-confirmed';
            // This is a user's preference, never a signal from a store visit,
            // clipboard operation or tab switch. Do not persist a server address.
            function showChoice(installed) {
                panel.classList.toggle('jam-app-confirmed', installed);
                drawJamServerHelp();
                purpose.textContent = installed ? '✓ App installed' : description;
                choice.textContent = installed ? 'Change' : 'I have Jamulus';
                if (installed) choice.setAttribute('aria-label', 'Change Jamulus installation status');
                else choice.removeAttribute('aria-label');
                (installed ? platforms : primary).prepend(installer);
                $('[data-jam-native-install] summary').textContent = installed
                    ? 'Open or reinstall Jamulus' : 'Install on another device';
            }
            choice.hidden = false;
            purpose.setAttribute('aria-live', 'polite');
            $('[data-jam-ios-open]').hidden = false;
            showChoice(readRemembered(key) === '1');
            choice.addEventListener('click', () => {
                const installed = !panel.classList.contains('jam-app-confirmed');
                showChoice(installed);
                writeRemembered(key, installed ? '1' : '0');
            });
            window.addEventListener('storage', event => {
                if (event.key === key || event.key === null) showChoice(readRemembered(key) === '1');
            });
        } else {
            $('[data-jam-native-install] summary').textContent = 'Install on another device';
        }
        primary.hidden = false;
    }
    prioritizeJamulusInstaller();

    function drawNativeJamulus(c) {
        const next = nativeJamulusSupported && !shieldActive ? c : null;
        const panel = $('[data-jam-native]');
        const alternative = $('[data-jam-native-alternative]');
        const summary = alternative.querySelector('summary');
        if (!openDemo && panel.parentElement !== alternative) alternative.append(panel);
        const form = $('[data-jam-native-form]');
        const field = $('[data-jam-native-address]');
        const ready = $('[data-jam-native-ready]');
        const remove = $('[data-jam-native-remove]');
        const bandButton = $('[data-jam-band-use]');
        const address = next?.jam?.nativeAddress || '';
        const changedRoom = nativeJamRoom !== next;
        const changedAddress = field.value !== address;
        const host = !!next && amOp(next);
        const nativeAddressFirst = !openDemo && !host && !!address
            && (activityFocusScreen?.matches || !webJamInviteReady(next?.jam));
        const wasFirst = alternative.hasAttribute('data-address-first');
        const changedAuthority = form.hidden === host;

        const bandSelected = !!address && next.jam.bandServer === true;
        const canPickBand = host && next.jam?.bandServerAvailable === true && !bandSelected;
        const bandMarker = $('[data-jam-band-selected]');
        if (changedRoom || address) {
            clearTimeout(bandEndedTimer);
            bandEndedTimer = 0;
        } else if (!bandMarker.hidden) {
            bandEndedTimer = setTimeout(() => {
                bandEndedTimer = 0;
                drawNativeJamulus(currentJam());
            }, 30_000);
        }
        const focused = document.activeElement;
        const removedAddress = !changedRoom && !address && !!field.value;
        const restoreInput = removedAddress && host && focused === remove;
        const revealInput = restoreInput && remove.matches(':focus-visible');
        if (changedRoom || changedAuthority) jamNativeInput.value = '';
        // Lead with the ready mixer. Keep a co-host's draft and keyboard focus
        // through roster updates, server changes and orientation changes.
        const musicPanel = $('[data-room-music]');
        const showMusic = roomMusic && !!next && !canPickBand && !bandSelected;
        if (musicPanel) musicPanel.hidden = !showMusic;
        if (roomMusic) {
            if (showMusic && panel.parentElement !== alternative) alternative.append(panel);
            if (!showMusic && panel.parentElement === alternative) alternative.after(panel);
            summary.textContent = 'Use the Jamulus app instead';
        }
        const offerCustom = canPickBand || (host && bandSelected);
        if (changedRoom || changedAuthority || jamCustomToggle.hidden === offerCustom) {
            jamCustomToggle.hidden = !offerCustom;
            showJamEditor(!offerCustom || !!jamNativeInput.value || jamCustomEditor.contains(focused));
        }
        if (changedRoom || changedAddress || changedAuthority) $('[data-jam-native-status]').textContent = '';
        if (changedRoom) {
            for (const disclosure of panel.querySelectorAll('details')) disclosure.open = false;
            alternative.open = !openDemo && host && !!shortActivityScreen?.matches && !!activityFocusScreen?.matches;
        }
        // A ready address can remove an extra step without moving focus or closing a guest's chosen panel.
        if (changedRoom || !address) nativeAddressRevealed = false;
        if (nativeAddressFirst && !nativeAddressRevealed) {
            alternative.open = true;
            nativeAddressRevealed = true;
        }
        if (nativeAddressFirst !== wasFirst) {
            alternative.toggleAttribute('data-address-first', nativeAddressFirst);
            summary.textContent = nativeAddressFirst ? 'Jamulus music' : 'Jamulus setup';
        }
        if (changedRoom || changedAddress) {
            // The native app stays on the old mixer until the player reconnects.
            const replaced = !changedRoom && !!field.value && !!address;
            nativeJamCopyAttempt++;
            field.value = address;
            $('[data-jam-native-copy-status]').textContent = replaced
                ? 'The music server changed. Copy the new address and reconnect in Jamulus.' : '';
        }
        nativeJamRoom = next;
        panel.hidden = !next;
        alternative.hidden = openDemo && !showMusic || !next;
        if (showMusic && address && (changedRoom || changedAddress)) alternative.open = true;
        ready.hidden = !address;
        $('[data-jam-band-choice]').hidden = !canPickBand;
        drawJamServerHelp();
        $('[data-jam-band-audience]').hidden = !canPickBand && !bandSelected;
        bandMarker.hidden = !bandSelected;
        const ended = $('[data-jam-band-ended]');
        ended.hidden = !bandEndedTimer;
        const recovery = canPickBand ? 'Choose Use band server to share it again.'
            : host ? 'You can share another server address.' : 'Ask a room host to share it again.';
        const endedText = bandEndedTimer ? 'Band server sharing ended. Disconnect in Jamulus if you joined. ' + recovery : '';
        if (ended.textContent !== endedText) ended.textContent = endedText;
        $('[data-jam-native-wait]').hidden = host || !!address || !!bandEndedTimer;
        form.hidden = !host;
        remove.hidden = !address;
        placeJamAudioControls();
        if (bandSelected && focused === bandButton) $('[data-jam-native-copy]').focus();
        else if (restoreInput) {
            if (jamCustomEditor.hidden) bandButton.focus();
            else {
                jamNativeInput.focus();
                if (revealInput) revealJamulusInput();
            }
        } else if (removedAddress && ready.contains(focused)) $('#jam-native-title').focus();
        return nativeAddressFirst;
    }

    function shareNativeJamulus(address) {
        const c = currentJam();
        if (!c || c !== nativeJamRoom || !amOp(c) || !roomNonce(c.keepRef)) return;
        $('[data-jam-native-status]').textContent = cmd('jamlink', ['jamulus', address], c.name, c.keepRef)
            ? '' : 'Reconnect to share or remove the address.';
    }
    $('[data-jam-native-form]').addEventListener('submit', event => {
        event.preventDefault();
        const address = jamNativeInput.value.trim();
        if (address) shareNativeJamulus(address);
    });
    $('[data-jam-native-remove]').addEventListener('click', () => shareNativeJamulus(''));
    $('[data-jam-band-use]').addEventListener('click', () => {
        const c = currentJam();
        if (!c || c !== nativeJamRoom || !amOp(c) || c.jam?.bandServerAvailable !== true || !roomNonce(c.keepRef)) return;
        $('[data-jam-native-status]').textContent = cmd('jamlink', ['band'], c.name, c.keepRef)
            ? '' : 'Reconnect to choose the band server.';
    });
    $('[data-jam-native-copy]').addEventListener('click', async event => {
        const copy = event.currentTarget;
        const initialFocus = document.activeElement;
        const c = nativeJamRoom;
        const field = $('[data-jam-native-address]');
        const value = field.value;
        if (!c || !value || currentJam() !== c) return;
        const attempt = ++nativeJamCopyAttempt;
        const isCurrent = () => attempt === nativeJamCopyAttempt && currentJam() === c && field.value === value;
        const status = $('[data-jam-native-copy-status]');
        const focusStayedWithCopy = () => {
            const focused = document.activeElement;
            return focused === copy || (focused === initialFocus && !focused?.matches('input, textarea, select, [contenteditable]'));
        };
        try {
            await navigator.clipboard.writeText(value);
        } catch {
            if (!isCurrent()) return;
            if (focusStayedWithCopy()) {
                field.focus();
                field.select();
                status.textContent = 'Copy the selected server address, then paste it in Jamulus.';
            } else {
                status.textContent = 'Select and copy the server address, then paste it in Jamulus.';
            }
            return;
        }
        if (!isCurrent()) return;
        status.textContent = 'Copied. Open Jamulus and paste the address in Connect.';
        if (focusStayedWithCopy()) status.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    });

    const browserMediaAvailable = () => !!(navigator.mediaDevices?.getUserMedia && window.RTCPeerConnection);
    function drawJamAudioMode(c, musicLinkReady = false) {
        const mode = $('[data-jam-audio-mode]');
        const visible = !!c && arcadeMediaSupported && !shieldActive && (!openDemo || jamCameraRoom(c));
        mode.hidden = !visible;
        const music = visible && c.jam?.audioMode === 'music';
        $('[data-jam-chat-audio-note]').hidden = !music;
        if (jamChatAudioResume) {
            const resumeHadFocus = document.activeElement === jamChatAudioResume;
            jamChatAudioResume.hidden = !music || !amOp(c);
            if (resumeHadFocus && jamChatAudioResume.hidden) {
                // Wait for the call or reconnect controls to reflect the new state.
                requestAnimationFrame(() => {
                    const focused = document.activeElement;
                    if (currentJam() !== c || (focused !== jamChatAudioResume && focused !== document.body)) return;
                    const targets = c ? [$('[data-call-toggle]'), roomChatToggle, $('[data-leave]')] : [$('[data-reconnect]')];
                    const target = targets.find(button => !button.disabled && button.getClientRects().length);
                    target?.focus({ preventScroll: true });
                });
            }
        }
        // Keep the live message outside the stage so changing views cannot announce it again.
        const announcement = $('[data-jam-audio-announcement]');
        const unavailable = 'Room calls aren’t supported in this browser. You can still use room chat.';
        const unavailableStatus = music ? 'Room talk paused for music. ' + unavailable : unavailable;
        const canTalk = browserMediaAvailable();
        const talkAvailable = 'Room talk is available.';
        const spoken = !visible ? '' : !canTalk ? unavailableStatus : music ? 'Room talk paused for music.' : talkAvailable;
        if (announcement.textContent !== spoken) announcement.textContent = spoken;
        if (!visible) return false;
        const native = !!c.jam?.nativeAddress;
        const currentAudio = !canTalk ? unavailableStatus : native
            ? music ? 'Room talk paused. Use Jamulus for music. Cameras can stay on.'
                : talkAvailable
            : openDemo
            ? music ? (nativeJamulusSupported ? 'Room talk paused. Cameras can stay on.'
                : 'Room talk paused. Cameras can stay on. Use WebJam for music.')
                : (nativeJamulusSupported ? talkAvailable : (talkAvailable + ' Use WebJam for music.'))
            : music ? (musicLinkReady ? 'WebJam music is active. Join WebJam to play.'
                : 'Room talk paused. Waiting for a fresh music invitation.')
                : nativeJamulusSupported ? talkAvailable
                    : (talkAvailable + ' The host switches to WebJam when it’s time to play.');
        const audioStatus = $('[data-jam-audio-current]');
        if (audioStatus.textContent !== currentAudio) audioStatus.textContent = currentAudio;
        const audioSwitch = $('[data-jam-audio-switch]');
        audioSwitch.hidden = !amOp(c) || !(openDemo || music || musicLinkReady);
        audioSwitch.textContent = openDemo || native
            ? (music ? 'Resume room talk' : 'Pause room talk for music')
            : (music ? 'Switch to room talk' : 'Switch to WebJam music');
        return true;
    }
    function switchJamAudio(resumeOnly = false) {
        const c = currentJam();
        if (!c || !amOp(c) || !roomNonce(c.keepRef) || (openDemo && !jamCameraRoom(c))) return;
        const music = c.jam?.audioMode === 'music';
        if (resumeOnly && (shieldActive || !music)) return;
        cmd('jamlink', ['audio', music ? 'talk' : 'music'], c.name, c.keepRef);
    }
    $('[data-jam-audio-switch]').addEventListener('click', () => switchJamAudio());
    jamChatAudioResume?.addEventListener('click', () => switchJamAudio(true));
    function currentGameNight() {
        const c = app.chans.get(app.active);
        return gameNightSupported && connectionState === 'connected' && !app.sharingStopped && !app.localMediaPaused
            && (c?.kind === 'game' || (gameGuest?.game === 'chess' && c?.kind === 'jam' && c.name === gameGuest.room))
            && c.names?.some(member => member.id === app.selfId) ? c : null;
    }
    function clearGameLinks() {
        for (const c of app.chans.values()) if (c.kind === 'game') { c.gameCall = ''; c.gameOutside = ''; }
        drawGameNight();
    }
    function drawGameRoomOptions(room) {
        const ref = room?.kind === 'game' && compactGameScreen?.matches ? room.keepRef : '';
        const previousRef = gameRoomOptions.dataset.room || '';
        if (previousRef === ref) return;
        const focused = document.activeElement;
        const movedFocus = gameRoomActions.some(({ button }) => button === focused);
        gameRoomOptions.dataset.room = ref;
        gameRoomOptions.open = false;
        gameRoomOptions.hidden = !ref;
        for (const { button, home } of gameRoomActions) {
            if (ref) gameRoomOptionsPanel.append(button);
            else home.after(button);
        }
        if (ref && movedFocus) gameRoomOptionsSummary.focus({ preventScroll: true });
        else if (!ref && movedFocus && room?.keepRef === previousRef && focused.getClientRects().length) {
            focused.focus({ preventScroll: true });
        } else if (!ref && focused === gameRoomOptionsSummary) {
            if (!arcadePicker.hidden) arcadePicker.focus({ preventScroll: true });
            else focusFirstGameShelf();
        }
    }
    gameRoomOptions.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !gameRoomOptions.open) return;
        event.preventDefault();
        event.stopPropagation();
        gameRoomOptions.open = false;
        gameRoomOptionsSummary.focus({ preventScroll: true });
    });
    document.addEventListener('pointerdown', event => {
        if (gameRoomOptions.open && !gameRoomOptions.contains(event.target) && !$('dialog[open]')) {
            gameRoomOptions.open = false;
        }
    });
    compactGameScreen?.addEventListener?.('change', () => {
        const c = currentGameNight();
        drawGameRoomOptions(c);
        drawGameWaiting(c);
        drawRoomCall();
    });
    function drawGameNight() {
        const c = currentGameNight();
        drawGameRoomOptions(c);
        const jam = webJamChessSupported ? currentJam() : null;
        if (arcadeInvitation && c?.keepRef !== arcadeInvitation.ref && jam?.keepRef !== arcadeInvitation.ref) finishArcadeInvitation();
        const canCall = !gameGuest && discordLinksSupported && !shieldActive;
        const canPlayOutside = !gameGuest && outsideGameLinksSupported && !shieldActive;
        const canManage = c && (canCall || canPlayOutside) && amOp(c) && roomNonce(c.keepRef);
        const editor = $('[data-game-editor]');
        if (gameEditorRoom !== (canManage ? c : null)) {
            gameEditorRoom = canManage ? c : null;
            editor.open = false;
            $('[data-game-form]').reset();
            $('[data-game-error]').textContent = '';
            $('[data-game-outside-editor]').open = false;
            $('[data-game-outside-form]').reset();
            $('[data-game-outside-error]').textContent = '';
        }
        const link = canCall ? discordCallLink(c?.gameCall) : '';
        const input = $('[data-game-link]');
        if (canManage && link && discordCallLink(input.value) === link) input.value = '';
        const open = $('[data-game-open]');
        if (link) open.href = link; else open.removeAttribute('href');
        open.hidden = !link;
        const status = $('[data-game-call-status]');
        const guidance = !c ? '' : link ? link.includes('/channels/')
            ? 'Discord channel. You may need to join its server first.'
            : 'Discord server invite. Hang Out stays open.'
            : canCall ? 'A host can share a Discord link for voice chat.'
                : watchingGuest ? 'Discord calls are unavailable in this session. You can still watch and chat.'
                    : 'Discord calls are unavailable in this session. You can still play and chat.';
        if (status.textContent !== guidance) status.textContent = guidance;
        editor.hidden = !canManage || !canCall;
        $('[data-game-clear]').hidden = !link;
        const outside = canPlayOutside ? externalGameLink(c?.gameOutside) : null;
        const outsideInput = $('[data-game-outside-link]');
        if (canManage && outside && externalGameLink(outsideInput.value)?.url === outside.url) outsideInput.value = '';
        const openOutside = $('[data-game-outside-open]');
        if (outside) {
            openOutside.href = outside.url;
            openOutside.textContent = 'Join game on ' + outside.provider;
        } else {
            openOutside.removeAttribute('href');
            openOutside.textContent = 'Join game';
        }
        openOutside.hidden = !outside;
        $('[data-game-outside-editor]').hidden = !canManage || !canPlayOutside;
        $('[data-game-outside-clear]').hidden = !outside;
        $('[data-game-link-audience]').textContent = c?.openAdmission
            ? 'Anyone who joins this open room can use the Discord link.'
            : 'Everyone in this Game Night can open the Discord link.';
        $('[data-game-invite]').hidden = !c || !amOp(c);
        const canShare = betaShell && gameNightFragment && c && amOp(c) && roomNonce(c.keepRef);
        if (gameShareButton) gameShareButton.hidden = !canShare || !!roomSharePath && c.openAdmission;
        if (gameShareDialog?.open && (!canShare || gameShareDialog.dataset.room !== c.keepRef)) gameShareDialog.close();
        $('[data-game-admission]').textContent = c ? c.openAdmission ? 'Open to guests' : 'Invite-only room' : '';
        $('[data-game-night]').hidden = !c;
        for (const [game, table] of arcadeTables) drawArcadeTable(c, game, table);
        drawGameWaiting(c);
        drawWebJamHostSeat();
        drawRoomCall();
    }
    function seatReturnController(room) {
        if (!room || gameReturn?.room !== room.name || gameReturn?.ref !== room.keepRef) return null;
        const controller = arcadeTables.get(gameReturn.game)?.controller;
        if (!controller || controller.panel.hidden || controller.isOpen()) return null;
        return controller;
    }
    function focusFirstGameShelf() {
        $('[data-game-night]:not([hidden])[data-choose-game] > details:not([hidden]) > summary')
            ?.focus({ preventScroll: true });
    }
    function drawGameWaiting(room) {
        const section = $('[data-game-night]');
        const status = $('[data-game-waiting]');
        const tables = [...arcadeTables.values()];
        const seat = seatReturnController(room);
        const waiting = room && !seat && !gameGuest && !tables.some(table =>
            table.matchRef === room.keepRef || table.controller?.isOpen() && !table.controller.panel.hidden);
        const pickerSupported = room && !gameGuest && tables.some(table => table.supported);
        const ready = pickerSupported && Array.from(arcadePicker.options).some(option => option.value && !option.disabled);
        const loading = tables.some(table => table.supported && table.loading);
        const shelvesOnly = openDemo && waiting && room.openAdmission;
        const slow = tables.filter(table => table.supported && table.loading && table.slow);
        const failed = tables.filter(table => table.supported && table.loadFailed);
        const shelvesLoading = shelvesOnly && loading && (!ready || !slow.length);
        const canChoose = waiting && ready && !shelvesLoading;
        const focused = document.activeElement === arcadePicker;
        arcadePicker.hidden = !pickerSupported || shelvesOnly;
        arcadePicker.disabled = !!pickerSupported && !ready;
        section.toggleAttribute('data-arcade-catalog-loading', !!shelvesLoading);
        section.toggleAttribute('data-choose-game', !!canChoose);
        if (focused && shelvesOnly) {
            if (canChoose) focusFirstGameShelf();
            else {
                const heading = section.querySelector('.jam-title');
                heading.tabIndex = -1;
                heading.focus({ preventScroll: true });
            }
        }

        const resultActions = compactGameScreen?.matches && !arcadePicker.hidden && ready
            ? section.querySelector(':scope > details[open]:not([hidden]):has(> [data-arcade-result]) > [data-action-finish-options]:has(button:not([hidden]))')
            : null;
        if (arcadePicker.parentNode !== (resultActions ?? arcadePickerHome.parentNode)) {
            if (resultActions) resultActions.append(arcadePicker);
            else arcadePickerHome.after(arcadePicker);
            if (focused && !arcadePicker.hidden && ready) arcadePicker.focus({ preventScroll: true });
        }
        const returnArea = $('[data-game-seat-return-area]');
        const returnButton = $('[data-game-seat-return]');
        const returnGame = $('#game-seat-return-game');
        if (returnArea) returnArea.hidden = !seat;
        if (returnButton) returnButton.hidden = !seat;
        if (returnGame) {
            const label = seat ? gameLabel(gameReturn.game) : '';
            if (returnGame.textContent !== label) returnGame.textContent = label;
        }
        let message = '';
        if (waiting && (shelvesLoading || arcadePicker.disabled)) {
            if (shieldActive) message = 'Games are paused while Shield is on.';
            else message = loading ? 'Loading games…'
                : 'The games couldn’t load. Refresh Hang Out and return to this room.';
        } else if (canChoose && (slow.length || failed.length)) {
            const label = list => list.length === 1 ? list[0].label : list.length + ' games';
            message = [
                failed.length && `Unavailable now — ${label(failed)}.`,
                slow.length && `Still loading — ${label(slow)}.`,
                'You can play any game shown.'
            ].filter(Boolean).join(' ');
        } else if (waiting && amOp(room)) {
            if (betaShell && pickerSupported) message = 'Choose a game, then invite friends or add computer players.';
        } else if (waiting) {
            if (!room.names.some(member => member.prefix === '@')) {
                message = 'No room host is online. You can check the games or wait here.';
            } else if (sameRoomGameInvites && room.openAdmission) {
                message = 'Pick the same game as your friends, or ask the host to invite you to their table.';
            } else {
                message = 'Choose a game to see whether a table is open.';
            }
        }
        if (status.textContent !== message) status.textContent = message;
        status.hidden = !message;
    }
    function currentRoomCall() {
        const c = store(app.active);
        return arcadeMediaSupported && !pageLeaving && !shieldActive && !app.sharingStopped && !app.localMediaPaused
            && connectionState === 'connected' && c && ['chat', 'watch', 'bobross', 'game', 'jam'].includes(c.kind)
            && (!gameGuest || c.kind === 'game')
            && (c.kind !== 'jam' || c.keepRef !== musicTabRef && (inRoomMusic?.room !== c || inRoomMusic.monitor))
            && c.jam?.audioMode !== 'music' && roomNonce(c.keepRef)
            && c.names?.some(member => member.id === app.selfId) ? c : null;
    }
    function dismissMediaJoin() {
        mediaOffer = null;
        mediaJoin.hidden = true;
    }
    const callOwnsCamera = c => c?.kind === 'game' || c?.kind === 'chat';
    const canStartActivityCamera = c => activityCameraRoom(c) && c.modes.C && !c.myCam && !roomApi?.cameraInUse?.(c.name);
    function placeRoomMediaOffer(inJamStage, inVideoStage) {
        const native = $('[data-jam-native]');
        const hasJamPriority = inJamStage && nativeJamulusSupported && !native.hidden;
        const music = native.closest('[data-jam-native-alternative]') || native;
        const audio = $('[data-jam-audio-mode]');
        const afterMusic = music.nextElementSibling === audio ? audio : music;
        const embedded = hasJamPriority || inVideoStage;
        const anchor = hasJamPriority ? afterMusic : $(inVideoStage ? '[data-act-source]' : '[data-room-call-slot]');
        if ((embedded ? anchor.nextElementSibling : anchor.previousElementSibling) === mediaJoin) return;
        const focused = document.activeElement;
        // Keep the actual form in the visual and keyboard order without resetting device choices.
        if (embedded) anchor.after(mediaJoin);
        else anchor.before(mediaJoin);
        if (!mediaJoin.hidden) drawMediaJoin(currentRoomCall());
        if (!mediaJoin.hidden && mediaJoin.contains(focused)) focused.focus();
    }
    function drawMediaJoin(c) {
        const offerInToolbar = c?.kind === 'game' && mediaOffer?.automatic && (arcadeOnly || compactGameScreen?.matches);
        mediaJoin.hidden = !c || mediaOffer?.room !== c || !arcadeMedia?.supported || offerInToolbar;
        if (mediaJoin.hidden) return;
        mediaJoin.toggleAttribute('data-open-room', !!c.openAdmission);
        const hangOut = c.kind === 'chat';
        const jamCall = c.kind === 'jam' && nativeJamulusSupported && !mediaJoin.parentElement.matches('[data-jam]');
        $('#jam-call-hint').hidden = !jamCall;
        if (jamCall) mediaJoin.setAttribute('aria-describedby', 'jam-call-hint');
        else mediaJoin.removeAttribute('aria-describedby');
        $('#room-media-title').textContent = mediaJoin.parentElement.matches('[data-jam]')
            ? 'Room call (optional)' : hangOut ? 'Join room call' : 'Join room audio';
        $('[data-entry-skip]').textContent = hangOut ? 'Chat only' : 'Skip for now';
        const camera = callOwnsCamera(c) || canStartActivityCamera(c);
        entryCamera.closest('label').hidden = !camera;
        if (!camera) entryCamera.checked = entryAdult.checked = false;
        entryAdult.closest('label').hidden = !entryCamera.checked;
        const join = $('[data-entry-audio]');
        const needsConsent = entryCamera.checked && !entryAdult.checked;
        join.disabled = needsConsent;
        join.textContent = needsConsent ? 'Confirm age first'
            : entryCamera.checked ? (entryMic.checked ? 'Join with mic and camera' : 'Join with camera')
                : entryMic.checked ? 'Join with mic' : 'Join muted';
    }
    function startRoomCamera(c, capture = null) {
        const api = room();
        if (!canStartActivityCamera(c) || !send({ t: 'cam', ch: c.name, on: true, adult18: true, roomInstance: c.keepRef })) return false;
        const pending = api?.prepareCam?.(c.name, true, capture);
        if ($('#chat-pane').dataset.activityView === 'chat') roomChatToggle.click();
        return pending;
    }
    function captureRoomEntryDevices(options, canRetry) {
        const capture = navigator.mediaDevices.getUserMedia(options);
        if (!options.audio || !options.video) return capture;
        return capture.catch(async error => {
            // Keep the normal combined capture. Recover at most one selected
            // device after a rejection, only when it needs no new permission.
            for (const [kind, permission] of [['audio', 'microphone'], ['video', 'camera']]) {
                if (!canRetry(kind)) continue;
                try {
                    const status = await navigator.permissions?.query({ name: permission });
                    if (status?.state !== 'granted' || !canRetry(kind)) continue;
                    const stream = await navigator.mediaDevices.getUserMedia({
                        audio: kind === 'audio' && options.audio,
                        video: kind === 'video' && options.video
                    });
                    if (!canRetry(kind)) {
                        stream.getTracks().forEach(track => track.stop());
                        continue;
                    }
                    toast(kind === 'audio' ? 'Camera couldn’t start. Your camera is off.' : 'Microphone couldn’t start. Your microphone is muted.');
                    return stream;
                } catch { /* This device is unavailable. Check the other selected device. */ }
            }
            throw error;
        });
    }
    entryCamera.addEventListener('change', () => {
        if (!entryCamera.checked) entryAdult.checked = false;
        drawMediaJoin(currentRoomCall());
    });
    entryAdult.addEventListener('change', () => drawMediaJoin(currentRoomCall()));
    entryMic.addEventListener('change', () => drawMediaJoin(currentRoomCall()));
    $('[data-entry-skip]').addEventListener('click', () => {
        const stage = mediaJoin.closest('[data-jam], [data-activity]');
        dismissNewRoomInvite();
        dismissMediaJoin();
        if (stage) stage.scrollTop = 0;
        // At high text zoom the lesson can sit below the folded call form.
        const player = stage?.querySelector('[data-act-player]');
        if (player?.getClientRects().length) player.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        $('[data-call-toggle]').focus({ preventScroll: true });
    });
    function reopenMediaJoin() {
        const c = currentRoomCall();
        if (inRoomMusic) return false;
        const embedded = mediaJoin.parentElement.matches('[data-jam], [data-act-video]');
        if (embedded && c?.openAdmission && mediaOffer?.room === c && !mediaJoin.hidden) {
            entryMic.focus();
            return true;
        }
        dismissMediaJoin();
        if (!c?.openAdmission) return false;
        mediaOffer = { room: c, automatic: false };
        mediaJoin.reset();
        drawMediaJoin(c);
        entryMic.focus({ preventScroll: !embedded });
        return true;
    }
    mediaJoin.addEventListener('submit', event => {
        event.preventDefault();
        const c = currentRoomCall();
        if (!c || c !== mediaOffer?.room || mediaJoin.hidden) return;
        const camera = entryCamera.checked && (callOwnsCamera(c) || canStartActivityCamera(c));
        if (camera && !entryAdult.checked) return;
        dismissNewRoomInvite();
        const mic = entryMic.checked;
        const activityCamera = camera && !callOwnsCamera(c);
        let selection, cameraRequest;
        const canRetry = kind => selection?.isCurrent?.(kind) && currentRoomCall() === c
            && (kind !== 'video' || !activityCamera
                || activityCameraRoom(c) && c.modes.C && cameraRequest && !cameraRequest.discarded);
        const capture = mic || camera ? captureRoomEntryDevices({
            audio: mic && { echoCancellation: true, noiseSuppression: true },
            video: camera && { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 360 } }
        }, canRetry) : Promise.resolve(new MediaStream());
        const callTracks = capture.then(stream => stream.getTracks()
            .filter(track => !activityCamera || track.kind !== 'video')
            .sort((a, b) => a.kind.localeCompare(b.kind)));
        selection = arcadeMedia.joinWithDevices(callTracks, {
            manageCamera: callOwnsCamera(c) && amOp(c),
            adult18: camera && entryAdult.checked
        });
        if (!selection) {
            void callTracks.then(tracks => tracks.forEach(track => track.stop()), () => {});
        }
        if (activityCamera) {
            const video = capture.then(stream => new MediaStream(stream.getVideoTracks()));
            cameraRequest = startRoomCamera(c, video);
            if (!cameraRequest) void video.then(stream => stream.getTracks().forEach(track => track.stop()), () => {});
        }
        dismissMediaJoin();
        $('[data-call-toggle]').focus({ preventScroll: true });
    });
    function drawRoomCall() {
        const separate = !!musicTabRef && currentJam()?.keepRef === musicTabRef;
        restoreTalk.hidden = !separate;
        musicOpen.hidden = separate || !!inRoomMusic;
        const c = currentRoomCall();
        const listening = !!c && inRoomMusic?.room === c;
        if (listening) dismissMediaJoin();
        drawMediaJoin(c);
        const scope = c && (c.kind !== 'jam' || browserMediaAvailable()) ? { actor: app.selfId, room: c.name, ref: c.keepRef,
            jamTalk: roomMusic && c.kind === 'jam', listenOnly: listening,
            audioOnly: !callOwnsCamera(c), hangOut: c.kind === 'chat' } : null;
        if (arcadeMedia) {
            if (c) {
                const panel = $('#game-night-call');
                const parent = c.kind === 'game' && !mobileActivityKind(c) ? $('[data-game-night] .game-call') : $('[data-room-call-slot]');
                if (panel.parentElement !== parent) parent.prepend(panel);
            }
            arcadeMedia.setRoom(scope);
            return;
        }
        if (!scope || arcadeMediaLoading) return;
        arcadeMediaLoading = true;
        import('./game-night-call.mjs').then(module => {
            arcadeMedia = module.mountGameNightCall($('#game-night-call'), $('[data-call-toggle]'), {
                quickMic: $('[data-call-quick-mic]'),
                jamTalk: $('[data-jam-talk]'),
                jamPlay: $('[data-jam-play-talk]'),
                jamSendOnly: $('[data-jam-send-only]'),
                dismissMediaJoin,
                entryNotice: toast,
                reopenMediaJoin,
                personActions(peer) {
                    const room = currentRoomCall(), target = room?.names?.find(person => person.id === peer);
                    if (target) nickSheet(target.nick, personContext(peer, room.name, room.keepRef, target.nick));
                }
            });
            drawRoomCall();
        }).catch(() => toast('Call controls could not load. Reopen the room to try again.'))
            .finally(() => { arcadeMediaLoading = false; });
    }
    function webJamHostTarget() {
        const room = currentJam();
        const waiting = webJamReservation && webJamReservation.hash === gameEntry?.webJamGrant
            ? webJamReservation.table : webJamWaitingTable;
        return webJamChessSupported && !shieldActive && !!gameEntry?.webJamGrant && room?.modes.i && amOp(room)
            && waiting?.room === room.name && waiting.ref === room.keepRef ? waiting : null;
    }
    webJamHostSeat?.addEventListener('click', async () => {
        const table = webJamHostTarget();
        if (webJamHostSeatPending || !table) return;
        const hash = gameEntry.webJamGrant;
        webJamReservation = { hash, table };
        webJamHostSeatPending = webJamHostSeat.disabled = true;
        webJamHostSeatStatus.textContent = 'Reserving the Chess seat…';
        try {
            const register = async () => {
                const response = await fetch('/beta/game-night/room-grant/register', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ...table, hashes: [hash], recover: true }),
                    signal: AbortSignal.timeout(10000)
                });
                return { response, result: await response.json() };
            };
            const { response, result } = await register().catch(() => {
                webJamHostSeatStatus.textContent = 'Reconnecting to confirm the Chess seat…';
                return register();
            });
            if (!response.ok || result.granted !== 1) {
                webJamHostSeatStatus.textContent = response.status === 429 ? result.error
                    : 'Couldn’t confirm the seat. Check the match or start a fresh offer in WebJam.';
                return;
            }
            if (gameEntry?.webJamGrant === hash) gameEntry = null;
            webJamReservation = null;
            webJamHostSeatStatus.textContent = 'Chess seat reserved. Your guest can join now.';
            drawGameOffer();
        } catch {
            webJamHostSeatStatus.textContent = 'Couldn’t confirm the seat. Try confirming again.';
        } finally {
            webJamHostSeatPending = false;
            drawWebJamHostSeat();
        }
    });
    function drawWebJamHostSeat() {
        if (!webJamHostSeat) return;
        webJamHostSeat.hidden = !webJamHostSeatPending && !webJamHostTarget();
        webJamHostSeat.disabled = webJamHostSeatPending;
    }
    function drawArcadeTable(c, game, table) {
        const jam = game === 'chess' && webJamChessSupported && !gameGuest ? currentJam() : null;
        if (jam?.modes.i) c = jam;
        const inWebJam = !!jam?.modes.i;
        const container = $(inWebJam ? '[data-jam-chess]' : '[data-game-night]');
        const scope = table.supported && (!gameGuest || gameGuest.game === game) && !shieldActive && c && roomNonce(c.keepRef)
            ? {
                actor: app.selfId, room: c.name, ref: c.keepRef,
                isCurrent() {
                    return connectionState === 'connected' && app.selfId === this.actor
                        && app.chans.get(this.room)?.keepRef === this.ref;
                }
            } : null;
        const option = $(`[data-arcade-game] option[value="${game}"]`);
        option.hidden = option.disabled = inWebJam || !scope || !table.controller;
        if (table.controller) {
            const moved = table.controller.panel.parentElement !== container;
            if (!inWebJam) placeArcadePanelInLobbyOrder(container, table.controller.panel, game);
            else if (moved) container.append(table.controller.panel);
            table.controller.setRoom(scope);
            if (inWebJam && scope && (moved || table.webJamRef !== scope.ref)) table.controller.open();
            table.webJamRef = inWebJam ? scope?.ref : undefined;
            updateTableInvite(table, c);
            if (scope && arcadeInvitation?.game === game && arcadeInvitation.ref === scope.ref) table.controller.open();
            if (scope && game === arcadeReturning?.game && scope.room === arcadeReturning.room && scope.ref === arcadeReturning.ref) {
                const returning = arcadeReturning;
                arcadeReturning = null;
                const panel = table.controller.open();
                if (returning.seat && panel?.open) panel.querySelector('summary').focus({ preventScroll: true });
            }
            return;
        }
        if (!scope || table.loading || table.loadFailed) return;
        table.loading = true;
        // Keep the normal single reveal but don't let a stalled import hide
        // every other game. Late arrivals keep the existing catalog order.
        const delay = setTimeout(() => {
            table.slow = true;
            drawGameWaiting(currentGameNight());
        }, 3000);
        table.load().then(mount => {
            const gameNight = $('[data-game-night]');
            table.controller = mount(gameNight, (room, state, sendMatch, reconnecting, snapshot, failed) =>
                arcadeMatchState(game, table, room, state, sendMatch, reconnecting, snapshot, failed));
            placeArcadePanelInLobbyOrder(gameNight, table.controller.panel, game);
            const summary = table.controller.panel.querySelector('summary');
            if (openDemo && !gameGuest) {
                const cover = document.createElement('img');
                cover.className = 'game-choice-art';
                cover.alt = '';
                cover.width = 42;
                cover.height = 36;
                cover.loading = 'lazy';
                cover.decoding = 'async';
                cover.addEventListener('error', () => {
                    const fallback = document.createElement('span');
                    fallback.className = 'game-choice-art game-choice-letter';
                    fallback.setAttribute('aria-hidden', 'true');
                    fallback.textContent = gameNightLabels[game][0];
                    cover.replaceWith(fallback);
                }, { once: true });
                cover.src = multiplayerCover(game);
                const title = document.createElement('span');
                title.className = 'game-choice-name';
                title.textContent = gameNightLabels[game];
                const description = document.createElement('span');
                description.className = 'game-choice-description';
                description.id = 'game-choice-description-' + game;
                description.textContent = gameNightDescriptions[game];
                summary.setAttribute('aria-label', title.textContent);
                summary.setAttribute('aria-describedby', description.id);
                summary.replaceChildren(cover, title, description);
            }
            const reconnect = document.createElement('span');
            reconnect.className = 'arcade-reconnect';
            reconnect.textContent = 'Reconnecting…';
            reconnect.setAttribute('aria-hidden', 'true');
            reconnect.hidden = true;
            summary.append(reconnect);
            summary.addEventListener('click', event => {
                if (table.controller.isOpen()) return;
                event.preventDefault();
                dismissMediaJoin();
                revealArcadeTable(table.controller);
            });
            table.reconnect = reconnect;
            table.controller.panel.addEventListener('toggle', () => drawGameWaiting(currentGameNight()));
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'btn btn--small arcade-invite-friend';
            button.textContent = 'Invite a friend';
            button.setAttribute('aria-haspopup', 'dialog');
            button.hidden = true;
            button.addEventListener('click', () => {
                if (table.invite && arcadeInviteTarget() === table.invite) openInviteDialog(button);
            });
            summary.nextElementSibling.after(button);
            table.inviteButton = button;
            drawArcadeTable(currentGameNight(), game, table);
        }).catch(() => {
            table.loadFailed = true;
            if (gameGuest && !gameGuestSeated) {
                finishArcadeInvitation();
                offerGameGuestReload(`${table.label} could not load. Try again.`);
            } else if (currentGameNight() || game === 'chess' && currentJam()) {
                toast(`${table.label} couldn’t load. Refresh to retry that game.`);
            }
        }).finally(() => {
            clearTimeout(delay);
            table.slow = false;
            table.loading = false;
            drawGameWaiting(currentGameNight());
        });
    }
    function beginArcadeInvitation(room, target) {
        finishArcadeInvitation();
        arcadeInvitation = { ...target, room: room.name, ref: room.keepRef, sent: false,
            timer: setTimeout(() => {
                if (gameGuest && !gameGuestSeated) offerGameGuestReload(watchingGuest ? 'Still connecting to the table. Try again.' : 'Still waiting for your seat. Try again.');
                else finishArcadeInvitation('The seat could not be confirmed. Ask the host for a fresh game invitation.');
            }, 15000) };
    }
    function offerGameGuestReload(message) {
        gateStatus(message);
        const retryGame = $('[data-game-guest-retry]');
        retryGame.hidden = false;
        if (!gameGuestReloadOffered) retryGame.focus({ preventScroll: true });
        gameGuestReloadOffered = true;
    }
    function finishArcadeInvitation(message) {
        clearTimeout(arcadeInvitation?.timer);
        arcadeInvitation = null;
        if (message) {
            if (gameGuest && !gameGuestSeated) {
                gameGuestReloadOffered = false;
                $('[data-game-guest-retry]').hidden = true;
                gateStatus(message);
            } else toast(message);
        }
    }
    function updateTableInvite(table, room) {
        if (table.inviteButton)
            table.inviteButton.hidden = room?.kind !== 'game' || !!gameGuest || !table.invite || !amOp(room)
                || !(gameGuestInvitesSupported || sameRoomGameInvites && room.openAdmission && personTargetsSupported);
        if (room?.kind === 'game' && inviteContext === room && inviteInstance === room.keepRef &&
            $('[data-invite-dialog]').open && !pendingGuestLink && gameGuestInvitesSupported && amOp(room)) {
            const target = guestLinkTarget();
            const moveFocus = !target && document.activeElement === createGuestLink;
            drawGuestInviteChoice(target, true);
            if (moveFocus) $('[data-game-invite-cancel]').focus();
        }
    }
    function arcadeMatchState(game, table, scope, state, sendMatch, reconnecting, snapshot, failed) {
        if (table.reconnect) table.reconnect.hidden = !reconnecting;
        const pendingInvite = arcadeInvitation?.game === game && arcadeInvitation.room === scope?.room && arcadeInvitation.ref === scope?.ref;
        if (failed && pendingInvite && gameGuest && !gameGuestSeated) {
            clearTimeout(arcadeInvitation.timer);
            offerGameGuestReload(watchingGuest ? 'Couldn’t reconnect to the table. Try again.' : 'Couldn’t reconnect to your seat. Try again.');
        }
        if (reconnecting) {
            if (pendingInvite) {
                arcadeInvitation.sent = false;
                if (gameGuest && !gameGuestSeated) gateStatus('Reconnecting…');
            }
            table.invite = null;
            table.watchInvite = null;
            updateTableInvite(table, currentGameNight());
            return;
        }
        if (sendMatch && pendingArcadeResume?.game === game &&
            pendingArcadeResume.room === scope?.room && pendingArcadeResume.ref === scope.ref) clearPendingArcadeResume();
        table.matchRef = scope && state?.id ? scope.ref : null;
        const seat = snapshot ? snapshot.yourSeat : state?.seat;
        table.seatRef = scope && seat ? scope.ref : null;
        const room = currentGameNight();
        if (room && mediaOffer?.automatic && mediaOffer.room === room && table.seatRef === room.keepRef) {
            dismissMediaJoin();
        }
        if (table.seatRef && room?.keepRef === table.seatRef) {
            if (state?.match && newRoomInvite === room) dismissNewRoomInvite();
            rememberGameReturn(room, game);
        } else if (sendMatch && !seat && scope?.ref === room?.keepRef && gameReturn?.ref === scope?.ref
            && gameReturn?.room === scope?.room && gameReturn?.game === game) {
            const { room, ref, until } = gameReturn;
            gameReturn = { room, ref, until };
            writeTab(gameReturnKey, JSON.stringify(gameReturn));
        }
        drawGameWaiting(room);
        const inviteTarget = scope && state?.seat ? gameNightInvite(game, state.id) : null;
        table.invite = state?.waiting && state.hasOpenSeat !== false ? inviteTarget : null;
        table.watchInvite = inviteTarget && game === 'turdspades' && state.seat === 'south' &&
            !state.waiting && state.occupied?.length === 4 ? { ...inviteTarget, watch: true } : null;
        updateTableInvite(table, currentGameNight());
        if (game === 'chess') {
            webJamWaitingTable = table.invite && state.seat === 'w' && jamRoomName(scope.room) ? { ...scope, ...table.invite } : null;
            const prior = webJamReservation?.table;
            if (prior && sendMatch && scope?.room === prior.room && scope.ref === prior.ref
                && (state?.id !== prior.match || state.seat !== 'w')) webJamReservation = null;
            drawWebJamHostSeat();
        }
        const share = arcadeShareIntent;
        if (share && table.invite && table.controller?.isOpen() && scope.room === share.room && scope.ref === share.ref && game === share.game) {
            arcadeShareIntent = null;
            const room = currentGameNight();
            if (room?.keepRef === share.ref && amOp(room) && !document.querySelector('dialog[open]')) {
                openInviteDialog(null, table.invite);
                if ($('[data-invite-dialog]').open) void prepareGuestLink(table.invite, true);
            }
        }
        const invite = arcadeInvitation;
        if (!sendMatch || !invite || game !== invite.game || scope?.room !== invite.room || scope.ref !== invite.ref) return;
        if (gameGuest && !state && snapshot?.phase === 'lobby' && !snapshot.currentMatchId) {
            clearTimeout(invite.timer);
            gameGuestReloadOffered = false;
            $('[data-game-guest-retry]').hidden = true;
            gateStatus('Waiting for the host to open the table. This link still works.');
            return;
        }
        if (watchingGuest && !state && (snapshot?.phase === 'playing' || snapshot?.phase === 'finished')) {
            clearTimeout(invite.timer);
            gameGuestReloadOffered = false;
            $('[data-game-guest-retry]').hidden = true;
            gateStatus(watchWaitingText);
            return;
        }
        const canSeeReplacement = gameGuest && state?.replacementAvailable === true;
        if (watchingGuest && state?.tableId === gameGuest.tableId || canSeeReplacement || state?.seat && (state.id === invite.match || gameGuest)) {
            if (gameGuest && !gameGuestSeated) {
                gameGuestSeated = true;
                gameGuestReloadOffered = false;
                $('[data-game-guest-retry]').hidden = true;
                $('[data-app]').hidden = false;
                $('[data-game-guest-connecting]').hidden = true;
                table.controller.panel.querySelector('summary').focus({ preventScroll: true });
            }
            return finishArcadeInvitation();
        }
        if (state?.id !== invite.match || !state.waiting || state.hasOpenSeat === false) {
            const message = currentJam()?.keepRef === invite.ref
                ? state?.id === invite.match ? 'The Chess table is full. You can wait here for an open seat.'
                    : 'That Chess match has ended. You can still join an open match here.'
                : 'This game invitation no longer has an open seat. Ask the host for a fresh invitation.';
            return finishArcadeInvitation(message);
        }
        if (!watchingGuest && !invite.sent) invite.sent = sendMatch({ action: 'join', id: invite.match, seat: 'next' });
    }
    $('[data-game-seat-return]')?.addEventListener('click', () => revealArcadeTable(seatReturnController(currentGameNight())));
    $('[data-arcade-game]').addEventListener('change', event => {
        dismissMediaJoin();
        const game = event.target.value;
        event.target.value = '';
        if (currentGameNight() && game) revealArcadeTable(arcadeTables.get(game)?.controller);
    });
    function revealArcadeTable(controller) {
        const wasOpen = controller?.isOpen();
        const panel = controller?.open();
        if (!panel) return;
        if (pendingArcadeResume) pendingArcadeResume = arcadeResumeForCurrentTable() || pendingArcadeResume;
        dismissNewRoomInvite();
        if ($('#chat-pane').dataset.activityView === 'chat') roomChatToggle.click();
        const heading = panel.querySelector('summary');
        heading.focus({ preventScroll: true });
        const reveal = () => {
            const target = panel.offsetHeight < panel.parentElement.clientHeight ? panel : heading;
            target.scrollIntoView({ block: 'center', behavior: 'instant' });
        };
        reveal();
        // Some games reset the scroll position as their panel opens.
        if (!wasOpen) panel.addEventListener('toggle', () => {
            if (panel.open && document.activeElement === heading) reveal();
        }, { once: true });
        // The start controls can appear after the match service responds.
        const resize = new ResizeObserver(() => {
            if (panel.open && document.activeElement === heading) reveal();
        });
        resize.observe(panel);
        heading.addEventListener('blur', () => resize.disconnect(), { once: true });
    }
    function openArcadeGame() {
        return [...arcadeTables].find(([, table]) => table.controller?.isOpen() && !table.controller.panel.hidden)?.[0];
    }
    function publicRoomFragment(room) {
        const table = room.kind === 'game' && room === currentGameNight() ? openArcadeGame() : undefined;
        return openRoomFragment({ room: room.name, ref: room.keepRef, table });
    }
    function arcadeResumeSnapshot() {
        const current = currentGameNight();
        const game = openArcadeGame();
        if (gameGuest || sessionEnded || app.kicked || shieldActive || !current || !arcadeTables.get(game)?.supported) return null;
        const intent = keepRoomIntent(current);
        return intent ? { room: current.name, ref: current.keepRef, game, intent } : null;
    }
    function readPendingArcadeResume() {
        if (sessionEnded || app.kicked || app.localMediaPaused || app.sharingStopped || shieldActive) return null;
        return readKeepRoomIntent(pendingArcadeResume?.intent) ? pendingArcadeResume : null;
    }
    function arcadeResumeForCurrentTable() {
        const current = arcadeResumeSnapshot();
        const pending = pendingArcadeResume;
        if (pending && (!current || (current.room === pending.room && current.ref === pending.ref && current.game === pending.game))) {
            return readPendingArcadeResume();
        }
        return current;
    }
    function clearPendingArcadeResume() {
        if (!arcadeOnly) return;
        const pending = pendingArcadeResume;
        pendingArcadeResume = null;
        if (pending && arcadeReturning?.room === pending.room &&
            arcadeReturning.ref === pending.ref && arcadeReturning.game === pending.game) arcadeReturning = null;
        removeTab(ARCADE_RESUME_KEY);
    }
    function abandonArcadeResume() {
        if (!arcadeOnly) return;
        arcadeResumeAbandoned = true;
        clearPendingArcadeResume();
    }
    window.addEventListener('pagehide', () => {
        const resume = arcadeResumeAbandoned ? null : arcadeResumeForCurrentTable();
        if (resume) {
            const { intent, game } = resume;
            writeTab(ARCADE_RESUME_KEY, JSON.stringify({ intent, game, entry: entryHandoff(entrySource, shareEntry, Date.now(), entrySites) }));
        } else if (arcadeOnly) removeTab(ARCADE_RESUME_KEY);
    });
    function changeGameLink(value, command = 'discord') {
        const c = currentGameNight();
        return !!(c && c === gameEditorRoom && amOp(c) && cmd(command, [value], c.name, c.keepRef));
    }
    $('[data-game-invite]').addEventListener('click', event => openInviteDialog(event.currentTarget));
    // Clipboard permission can resolve after the visitor tabs to another action.
    // Keep manual copy available without redirecting a later keyboard choice.
    async function copyInvitation(link, field, notice, current, success, fallback) {
        const focus = document.activeElement;
        notice.textContent = '';
        try {
            await navigator.clipboard.writeText(link);
            if (current()) notice.textContent = success;
        } catch {
            if (!current()) return;
            if (document.activeElement !== focus) {
                notice.textContent = 'Copy unavailable. Select the link to copy it manually.';
                return;
            }
            field.focus();
            field.select();
            notice.textContent = fallback;
        }
    }

    let gameShareAction = 0;
    gameShareButton?.addEventListener('click', () => {
        const c = currentGameNight();
        if (!betaShell || !gameShareDialog || !c || !amOp(c)) return;
        const target = { room: c.name, ref: c.keepRef };
        const publicRoom = openDemo && c.openAdmission;
        const fragment = publicRoom ? publicRoomFragment(c) : gameNightFragment?.(target);
        if (!fragment) return;
        const url = new URL(publicRoom ? '/' : '/beta/?' + GAME_NIGHT_QUERY, location.origin);
        if (entrySource === 'stalemate' || entrySource === 'rad-dad') url.searchParams.set('via', entrySource);
        $('[data-game-share-audience]').textContent = c.openAdmission
            ? publicRoom ? 'This link opens Game Night. It doesn’t reserve a seat. To invite someone to a specific table, use Invite players at that table.'
                : 'Share this link in Discord. Anyone who already has access to this Hang Out can join the room.'
            : 'Players with a room invitation can use this address. Use Invite players to send a friend a game invitation.';
        // Reopening the same room can reuse the URL while an earlier copy is pending.
        gameShareAction++;
        gameShareValue.value = url.href + fragment;
        gameShareDialog.dataset.room = c.keepRef;
        $('[data-game-share-status]').textContent = '';
        gameShareDialog.showModal();
        gameShareValue.select();
    });
    $('[data-game-share-copy]')?.addEventListener('click', async () => {
        const link = gameShareValue.value;
        if (!gameShareDialog.open || !link) return;
        const action = ++gameShareAction;
        const current = () => action === gameShareAction && gameShareDialog.open && gameShareValue.value === link;
        await copyInvitation(link, gameShareValue, $('[data-game-share-status]'), current,
            'Room address copied.', 'Select and copy the room address.');
    });
    $('[data-game-share-close]')?.addEventListener('click', () => gameShareDialog.close());
    gameShareDialog?.addEventListener('close', () => {
        if (!gameShareDialog.open) { gameShareValue.value = ''; delete gameShareDialog.dataset.room; }
    });
    $('[data-game-form]').addEventListener('submit', event => {
        event.preventDefault();
        const input = $('[data-game-link]');
        const link = discordCallLink(input.value);
        const error = $('[data-game-error]');
        if (!link) {
            error.textContent = 'Paste a Discord invite or a server channel link.';
            input.focus();
        } else if (changeGameLink(link)) error.textContent = '';
        else error.textContent = 'Reconnect and open Host tools before trying again.';
    });
    $('[data-game-clear]').addEventListener('click', () => {
        $('[data-game-error]').textContent = changeGameLink('clear') ? '' : 'Reconnect before removing the link.';
        $('[data-game-link]').focus();
    });


    $('[data-game-outside-form]').addEventListener('submit', event => {
        event.preventDefault();
        const input = $('[data-game-outside-link]');
        const destination = externalGameLink(input.value);
        const error = $('[data-game-outside-error]');
        if (!destination) {
            error.textContent = 'Paste a Chess.com challenge or Board Game Arena table link.';
            input.focus();
        } else error.textContent = changeGameLink(destination.url, 'gameoutside') ? '' : 'Reconnect before sharing the game link.';
    });
    $('[data-game-outside-clear]').addEventListener('click', () => {
        $('[data-game-outside-error]').textContent = changeGameLink('clear', 'gameoutside') ? '' : 'Reconnect before removing the game link.';
        $('[data-game-outside-link]').focus();
    });

    const emailInvite = $('[data-email-invite]'), emailAddress = $('[data-email-invite-address]');
    const emailForm = $('[data-email-invite-form]'), emailStatus = $('[data-email-invite-status]');
    const emailLaunch = $('[data-email-invite-launch]'), emailCopy = $('[data-email-invite-copy]');
    const emailLink = $('[data-email-invite-link]');
    let emailDraft = null;
    function resetEmailForm() {
        emailForm.reset();
        emailStatus.textContent = '';
        emailLink.hidden = true;
        emailLink.value = '';
    }
    function currentEmailLink(draft) {
        return draft?.parent.open && draft.currentLink();
    }
    function openEmailInvite(parent, title, message, currentLink) {
        if (!parent.open || emailInvite.open) return;
        emailDraft = { parent, title, message, currentLink, action: 0 };
        resetEmailForm();
        emailInvite.showModal();
    }
    emailForm.addEventListener('submit', event => {
        event.preventDefault();
        const draft = emailDraft;
        const link = currentEmailLink(draft);
        if (!link) {
            emailStatus.textContent = 'This invitation is no longer available. Go back and open a fresh one.';
            return;
        }
        draft.action++;
        const recipient = encodeURIComponent(emailAddress.value.trim()).replace('%40', '@');
        const subject = encodeURIComponent(draft.title);
        const body = encodeURIComponent(draft.message + '\r\n\r\n' + link);
        emailLaunch.href = `mailto:${recipient}?subject=${subject}&body=${body}`;
        emailLaunch.click();
        emailLaunch.removeAttribute('href');
        emailStatus.textContent = 'If your email app didn’t open, use Copy invite link.';
    });
    emailCopy.addEventListener('click', async () => {
        const draft = emailDraft;
        if (!draft || !emailInvite.open) return;
        const action = ++draft.action;
        const link = currentEmailLink(draft);
        const current = () => emailInvite.open && draft === emailDraft &&
            action === draft.action && currentEmailLink(draft) === link;
        if (!link) {
            emailLink.hidden = true;
            emailLink.value = '';
            emailStatus.textContent = 'This invitation is no longer available. Go back and open a fresh one.';
            return;
        }
        try {
            await navigator.clipboard.writeText(link);
            if (!current()) return;
            if (document.activeElement === emailLink) emailCopy.focus({ preventScroll: true });
            emailLink.hidden = true;
            emailLink.value = '';
            emailStatus.textContent = 'Invite link copied.';
        } catch {
            if (!current()) return;
            emailLink.value = link;
            emailLink.hidden = false;
            emailLink.focus();
            emailLink.select();
            emailStatus.textContent = 'Select and copy the invite link.';
        }
    });
    $('[data-email-invite-back]').addEventListener('click', () => emailInvite.close());
    emailInvite.addEventListener('close', () => {
        if (emailInvite.open) return;
        emailDraft = null;
        resetEmailForm();
    });
    for (const selector of ['[data-room-share-dialog]', '[data-game-share-dialog]', '[data-invite-dialog]']) {
        $(selector).addEventListener('close', event => {
            if (!event.currentTarget.open && emailDraft?.parent === event.currentTarget) emailInvite.close();
        });
    }
    $('[data-game-share-email]').addEventListener('click', () => {
        const room = currentGameNight();
        if (!room) return;
        gameShareAction++;
        openEmailInvite(gameShareDialog, 'Join me for Game Night', 'Here’s the Hang Out room address for Game Night.',
            () => currentGameNight() === room && amOp(room) && gameShareDialog.dataset.room === room.keepRef
                ? gameShareValue.value : '');
    });

    const shareRoomButton = $('[data-room-share]'), shareLobbyButton = $('[data-lobby-share]'), sharePeopleButton = $('[data-people-share]');
    const shareRoomDialog = $('[data-room-share-dialog]');
    const shareRoomBody = $('[data-room-share-body]');
    const shareRoomField = $('[data-room-share-value]'), shareRoomNotice = $('[data-room-share-status]');
    const shareRoomNative = $('[data-room-share-native]'), roomShareLink = $('[data-room-share-link]');
    const roomInvitePicker = $('[data-room-invite-picker]'), roomInvitePeople = $('[data-room-invite-people]');
    const roomInviteSearch = $('[data-room-invite-search]'), roomInviteFilter = $('[data-room-invite-filter]');
    const roomInviteEmpty = $('[data-room-invite-empty]');
    const roomInviteStatus = $('[data-room-invite-status]');
    const newRoomInvitePrompt = $('[data-new-room-invite]');
    const newRoomInviteStatus = $('[data-new-room-invite-status]');
    const newRoomInviteAction = $('[data-new-room-invite-action]'), newRoomInviteSkip = $('[data-new-room-invite-skip]');
    const roomInviteDeliveries = new Map();
    let roomShareView = null, roomInviteView = null, nativeSharePending = false;
    const roomInviteKey = (ref, id) => `${ref}:${id}`;
    const currentRoomShare = (view, action) => shareRoomDialog.open && roomShareView === view && view.action === action;
    const canInvitePeople = c => roomPersonInvites && connectionState === 'connected' && !gameGuest
        && !app.sharingStopped && !app.localMediaPaused && c?.kind !== 'lobby' && roomNonce(c?.keepRef) && amOp(c);
    function shareableRoom() {
        const c = store(app.active);
        return (openDemo || roomSharePath) && !gameGuest && !app.sharingStopped && !app.localMediaPaused
            && connectionState === 'connected' && (c?.kind === 'lobby' || c?.openAdmission && roomNonce(c.keepRef)) ? c : null;
    }
    const shareReference = c => c?.kind === 'lobby' ? c.name : c?.keepRef;
    function drawRoomShare() {
        if (roomLinkRetryReason) drawRoomLinkRetry();
        const c = shareableRoom();
        const current = store(app.active), canInvite = canInvitePeople(current);
        const people = canInvite ? roomInviteCandidates(current) : [];
        const showNewRoomInvite = newRoomInvite === current && people.length > 0;
        const restoreFocus = !showNewRoomInvite && newRoomInvitePrompt.contains(document.activeElement);
        if (newRoomInvitePrompt.hidden === showNewRoomInvite) {
            newRoomInvitePrompt.hidden = !showNewRoomInvite;
            newRoomInviteStatus.textContent = showNewRoomInvite ? 'Room open. Invite someone who’s online.' : '';
        }
        newRoomInviteAction.hidden = !c;
        shareLobbyButton.hidden = c?.kind !== 'lobby';
        shareRoomButton.hidden = showNewRoomInvite || !canInvite && (!c || c.kind === 'lobby');
        shareRoomButton.textContent = canInvite ? 'Invite people' : 'Invite link';
        sharePeopleButton.hidden = !c && !canInvite;
        if (shareRoomDialog.open && shareRoomDialog.dataset.room !== shareReference(c || (canInvite ? current : null))) {
            shareRoomDialog.close();
        }
        drawRoomInvitePeople(canInvite && (showNewRoomInvite || shareRoomDialog.open) ? current : null, people, showNewRoomInvite);
        if (restoreFocus && !shareRoomButton.hidden) shareRoomButton.focus({ preventScroll: true });
    }
    function roomInviteCandidates(c, includeRoom = false) {
        const outside = (app.chans.get('#stalemate')?.names || [])
            .filter(person => !c.names.some(member => member.id === person.id));
        return (includeRoom ? [...c.names, ...outside] : outside).filter(person =>
            personId(person.id) && person.id !== app.selfId && person.canReceiveRoomInvite !== false);
    }
    function drawRoomInvitePeople(c, people, inline) {
        roomInvitePicker.hidden = !c;
        if (roomInviteView?.room !== c?.keepRef) clearRoomInvitePeople();
        if (!c) return;
        roomInviteView ||= { room: c.keepRef, rows: new Map() };
        const pickerParent = inline ? newRoomInvitePrompt : shareRoomBody;
        if (roomInvitePicker.parentElement !== pickerParent) {
            const before = inline ? newRoomInvitePrompt.firstElementChild : roomShareLink;
            pickerParent.insertBefore(roomInvitePicker, before);
        }
        const present = new Set(people.map(person => person.id));
        for (const [id, entry] of roomInviteView.rows) {
            if (present.has(id)) continue;
            if (entry.button === document.activeElement) {
                const fallback = inline ? newRoomInviteSkip : $('[data-room-share-close]');
                fallback.focus({ preventScroll: true });
            }
            entry.row.remove();
            roomInviteView.rows.delete(id);
        }
        for (const person of people) {
            const entry = roomInviteView.rows.get(person.id) || addRoomInvitePerson(person.id);
            const state = roomInviteDeliveries.get(roomInviteKey(c.keepRef, person.id));
            const label = state?.request ? 'Sending…' : state?.sent ? 'Invited' : 'Invite';
            const personAction = `${label} ${person.nick}`;
            entry.name.hidden = inline;
            entry.name.textContent = person.nick;
            entry.button.textContent = inline ? personAction : label;
            entry.button.setAttribute('aria-label', personAction);
            entry.button.setAttribute('aria-disabled', String(!!(state?.request || state?.sent)));
        }
        if (roomInviteSearch) roomInviteSearch.hidden = inline || people.length < 5 && !roomInviteFilter.value;
        filterRoomInvitePeople();
    }
    function filterRoomInvitePeople() {
        const query = roomInviteSearch?.hidden ? '' : roomInviteFilter?.value.trim().toLowerCase() || '';
        let visible = 0;
        for (const { row, name } of roomInviteView?.rows.values() || []) {
            row.hidden = !!query && !name.textContent.toLowerCase().includes(query);
            if (!row.hidden) visible++;
        }
        roomInviteEmpty.hidden = visible > 0;
        roomInviteEmpty.textContent = query ? 'No names match your search.' : 'No one else is available to invite.';
    }
    roomInviteFilter?.addEventListener('input', filterRoomInvitePeople);
    function addRoomInvitePerson(id) {
        const row = document.createElement('li'), name = document.createElement('span'), button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn--small btn--ghost';
        button.addEventListener('click', () => sendRoomPersonInvite(id));
        row.append(name, button);
        roomInvitePeople.append(row);
        const entry = { row, name, button };
        roomInviteView.rows.set(id, entry);
        return entry;
    }
    function sendRoomPersonInvite(id) {
        const c = store(app.active), view = roomInviteView;
        if (!view || !canInvitePeople(c) || c.keepRef !== view.room) return;
        const key = roomInviteKey(c.keepRef, id);
        if (roomInviteDeliveries.has(key)) return;
        const person = roomInviteCandidates(c).find(visitor => visitor.id === id);
        if (!person) return drawRoomShare();
        const request = crypto.randomUUID().replaceAll('-', '');
        if (!send({ t: 'cmd', name: 'invite', args: roomInviteArgs(person.nick, c), ch: c.name, roomInstance: c.keepRef,
            personContext: 1, personPeer: person.id, roomPersonInvite: request })) {
            roomInviteStatus.textContent = 'Reconnect before inviting someone.';
            return;
        }
        const timer = setTimeout(() => finishRoomPersonInvite(request, false), JOIN_TIMEOUT_MS);
        roomInviteDeliveries.set(key, { room: c.keepRef, id, request, nick: person.nick, timer });
        roomInviteStatus.textContent = `Inviting ${person.nick}…`;
        drawRoomShare();
    }
    function finishRoomPersonInvite(request, sent) {
        if (!roomNonce(request) || typeof sent !== 'boolean') return;
        for (const [key, result] of roomInviteDeliveries) {
            if (result.request !== request) continue;
            clearTimeout(result.timer);
            if (sent) {
                // Keep the cooldown even when the picker closes or moves out of the room.
                result.request = null;
                result.sent = true;
                setTimeout(() => {
                    roomInviteDeliveries.delete(key);
                    if (roomInviteView?.room === result.room) drawRoomShare();
                }, JOIN_TIMEOUT_MS);
            } else roomInviteDeliveries.delete(key);
            if (roomInviteView?.room === result.room) {
                const nick = roomInviteView.rows.get(result.id)?.name.textContent || result.nick;
                roomInviteStatus.textContent = sent ? `Invitation sent to ${nick}.` : `Couldn’t invite ${nick}. You can try again.`;
                drawRoomShare();
            }
            return;
        }
    }
    function openRoomShare(event, { focusLink = false, opener = event.currentTarget } = {}) {
        const linkRoom = shareableRoom(), current = store(app.active);
        const c = linkRoom || (canInvitePeople(current) ? current : null);
        if (!c || shareRoomDialog.open) return;
        newRoomInvite = null;
        let href = '';
        if (linkRoom) {
            const url = new URL(openDemo ? '/' : roomSharePath, location.origin);
            if (c.kind !== 'lobby') {
                if (openDemo) url.hash = publicRoomFragment(c);
                else {
                    url.searchParams.set('room', c.name);
                    url.searchParams.set('room-ref', c.keepRef);
                }
            }
            if (entrySource === 'rad-dad' || entrySource === 'stalemate') url.searchParams.set('via', entrySource);
            href = url.href;
        }
        roomShareView = { url: href, action: 0, opener };
        shareRoomField.value = roomShareView.url;
        roomShareLink.hidden = !linkRoom;
        shareRoomNotice.textContent = '';
        shareRoomDialog.dataset.room = shareReference(c);
        shareRoomNative.hidden = typeof navigator.share !== 'function';
        shareRoomNative.setAttribute('aria-disabled', String(nativeSharePending));
        shareRoomDialog.showModal();
        drawRoomShare();
        shareRoomBody.scrollTop = 0;
        const pickPerson = !focusLink && event.currentTarget !== newRoomInviteAction && !roomInvitePicker.hidden;
        const firstPerson = roomInvitePeople.querySelector('li:not([hidden]) > button');
        ((pickPerson && firstPerson) || $(linkRoom ? '[data-room-share-copy]' : '[data-room-share-close]')).focus();
    }
    shareLobbyButton.addEventListener('click', openRoomShare);
    shareRoomButton.addEventListener('click', openRoomShare);
    sharePeopleButton.addEventListener('click', openRoomShare);
    newRoomInviteAction.addEventListener('click', openRoomShare);
    newRoomInviteSkip.addEventListener('click', () => {
        dismissNewRoomInvite();
        shareRoomButton.focus({ preventScroll: true });
    });
    $('#chat-pane').addEventListener('input', event => {
        // When a host starts editing an activity link, move the initial
        // invite prompt out of the way before they press Share or Load.
        if (newRoomInvite && event.target.matches('[data-jam-link], [data-jam-native-input], [data-act-url], [data-game-link], [data-game-outside-link]') &&
            newRoomInvite === store(app.active)) {
            dismissNewRoomInvite();
        }
    });
    function dismissNewRoomInvite() {
        if (!newRoomInvite) return;
        newRoomInvite = null;
        drawRoomShare();
    }
    $('[data-room-share-email]').addEventListener('click', () => {
        const room = shareableRoom();
        if (!room) return;
        openEmailInvite(shareRoomDialog, 'Join me in Hang Out', 'Open this link, choose a nickname, and join me in Hang Out.',
            () => shareableRoom() === room && shareRoomDialog.dataset.room === shareReference(room) ? shareRoomField.value : '');
    });
    $('[data-room-share-copy]').addEventListener('click', async () => {
        const view = roomShareView;
        if (!shareRoomDialog.open || !view) return;
        const action = ++view.action;
        await copyInvitation(view.url, shareRoomField, shareRoomNotice,
            () => currentRoomShare(view, action), 'Link copied.', 'Copy the selected link.');
    });
    shareRoomNative.addEventListener('click', async () => {
        const view = roomShareView;
        if (!shareRoomDialog.open || !view || nativeSharePending) return;
        const action = ++view.action;
        shareRoomNotice.textContent = '';
        // The pending guard blocks duplicate requests without blurring Share.
        nativeSharePending = true;
        shareRoomNative.setAttribute('aria-disabled', 'true');
        try {
            await navigator.share({ title: 'Join my Hang Out room', url: view.url });
        } catch (error) {
            if (error.name !== 'AbortError' && currentRoomShare(view, action)) shareRoomNotice.textContent = 'Use Copy link to share it.';
        } finally {
            nativeSharePending = false;
            shareRoomNative.setAttribute('aria-disabled', 'false');
        }
    });
    $('[data-room-share-close]').addEventListener('click', () => shareRoomDialog.close());
    function clearRoomInvitePeople() {
        roomInvitePeople.replaceChildren();
        if (roomInviteFilter) roomInviteFilter.value = '';
        if (roomInviteSearch) roomInviteSearch.hidden = true;
        roomInviteStatus.textContent = '';
        roomInviteView = null;
    }
    shareRoomDialog.addEventListener('close', () => {
        if (shareRoomDialog.open) return;
        const opener = roomShareView?.opener;
        roomShareView = null;
        shareRoomField.value = '';
        delete shareRoomDialog.dataset.room;
        drawRoomShare();
        if (document.activeElement === document.body || shareRoomDialog.contains(document.activeElement)) {
            // The People sidebar can disappear while the invite sheet is open.
            for (const button of [opener, shareRoomButton, shareLobbyButton, sharePeopleButton]) {
                if (!button?.getClientRects().length || button.matches(':disabled, [aria-disabled="true"]')) continue;
                button.focus();
                if (document.activeElement === button) return;
            }
            if (connectionState === 'connected') focusChannelTab(app.active, { preventScroll: false });
            else {
                const reconnect = $('[data-reconnect]');
                (reconnect.hidden ? $('[data-connection]') : reconnect).focus({ preventScroll: true });
            }
        }
    });

    function drawChan() {
        drawKeepPrompt();
        refreshPaletteCohosts();
        const key = app.active;
        const c = store(key);
        const isPm = key.startsWith('pm:');
        const pmLabel = c?.nick || (sessionEnded && endedPmLabel?.key === key ? endedPmLabel.nick : 'unconfirmed visitor');
        $('[data-chat-context]').textContent = isPm ? `PM · ${pmLabel}` : channelLabel(key);
        const topic = openDemo && c?.kind === 'lobby' && c.topic === 'Say hello here or start a room. Type /help for chat commands.'
            ? 'Both bands share this lobby. Say hello!' : c?.topic || '';
        $('[data-topic]').textContent = isPm ? `Private chat with ${pmLabel}${c?.open ? '' : ' · replies unconfirmed; draft kept'} · not end-to-end encrypted · report shares selected text · tap their name to block` : topic;
        const room = !isPm && c && c.kind !== 'lobby';
        if (inviteContext && (inviteContext !== c || connectionState !== 'connected' || !amOp(c))) closeInviteDialog();
        $('[data-roombar]').hidden = app.sharingStopped || app.localMediaPaused || !room;
        $('[data-report-room]').hidden = !roomReportForm || !room || !roomNonce(c?.keepRef);
        drawJam();
        drawGameNight();
        drawRoomShare();
        const cameraSlot = jamCameraRoom(c) ? jamCameraSlot : activityCameraSlot;
        if (roomCameras.parentElement !== cameraSlot) cameraSlot.prepend(roomCameras);
        const showAct = !app.sharingStopped && !app.localMediaPaused && room && ['bobross', 'watch'].includes(c.kind);
        $('[data-activity]').hidden = !showAct;
        $('[data-activity-title]').textContent = showAct ? c.kind === 'bobross' ? 'Paint Along lesson' : 'Watching together' : 'Shared activity';
        $('[data-act-stage]').hidden = !showAct;
        roomVideoJump.textContent = c?.kind === 'bobross' ? 'Go to lesson' : 'Go to shared video';
        drawRoomVideoLayout();
        document.body.classList.toggle('am-op', !app.localMediaPaused && !!(c && amOp(c)));
        if (room) {
            const m = c.openAdmission ? { ...c.modes, i: false, k: false, locked: false } : c.modes;
            const hosts = c.names.filter((n) => n.prefix === '@').map((n) => n.nick);
            $('[data-host-status]').textContent = (c.persistent ? `Registered · expires ${new Date(c.expiresAt).toLocaleDateString()} · ` : 'Temporary · ') + (amOp(c) ? 'Use Host tools to manage this room.' : hosts.length ? `Hosts: ${hosts.map((nick) => `@${nick}`).join(', ')}` : 'No host is online. A host can return, or a moderator can help.');
            const restrictions = amOp(c) && !c.openAdmission
                ? [`+t${m.m ? 'm' : ''}${m.i ? 'i' : ''}${m.k ? 'k' : ''}${m.C ? 'C' : ''}${m.Q ? 'Q' : ''}`]
                : [m.i && 'Invite only', m.k && 'Room key required', m.m && 'Moderated chat', c.openAdmission && m.Q && 'Quick messages only'];
            $('[data-modes]').textContent = [
                KIND_NAME[c.kind], `${c.count} of ${m.l} here`, ...restrictions,
                m.S && `Slow chat · ${m.S}s`, m.locked && 'Room locked'
            ].filter(Boolean).join(' · ');
            const cam = $('[data-cam]');
            cam.hidden = app.localMediaPaused || (!c.myCam && !browserMediaAvailable()) || ['chat', 'game'].includes(c.kind) || c.kind === 'jam' && !jamCameraRoom(c);
            cam.setAttribute('aria-pressed', String(!!c.myCam));
            cam.textContent = c.myCam ? 'Turn off camera' : m.C ? 'Turn on camera' : 'Cameras off here';
            cam.disabled = !m.C && !c.myCam;
        }
        drawPeopleRoster(c, isPm);
    }

    function syncListRows(list, rows) {
        // Keep unchanged rows attached so a live update cannot interrupt a press.
        const wanted = new Set(rows);
        for (const child of [...list.children]) if (!wanted.has(child)) child.remove();
        rows.forEach((row, index) => {
            if (list.children[index] !== row) list.insertBefore(row, list.children[index] || null);
        });
    }

    function setRowText(element, label) {
        // WebKit can drop a click in progress if its hit-tested text node is replaced.
        const text = element.firstChild;
        if (!text) element.append(document.createTextNode(label));
        else if (text.nodeValue !== label) text.nodeValue = label;
    }

    function drawPeopleRoster(c, isPm) {
        const connected = connectionState === 'connected';
        const names = (connected && !app.sharingStopped && c?.names) || [];
        const peopleHeading = $('[data-people-title]');
        const peopleRoom = $('[data-people-room]'), peopleCount = $('[data-people-count]');
        peopleRoom.textContent = isPm ? 'Private conversation' : channelLabel(c?.name || '');
        peopleRoom.hidden = !peopleRoom.textContent;
        peopleCount.hidden = !connected || !c || isPm || app.sharingStopped;
        peopleCount.textContent = peopleCount.hidden ? '' : `${c.count || names.length} here`;
        $('[data-people-unavailable]').hidden = connected || !app.me || app.sharingStopped || sessionEnded;
        drawInlinePeople(peopleCount.hidden ? null : c, names);
        const ul = $('[data-nicks]');
        const focusedPerson = ul.contains(document.activeElement) && document.activeElement.matches('button.nick') ? document.activeElement : null;
        const focusedId = focusedPerson?.dataset.connectionId;
        const previous = new Map([...ul.children].filter(li => li.dataset.connectionId).map(li => [li.dataset.connectionId, li]));
        const rows = names.map((n) => {
            // Reuse only a server connection identity, never a nickname. Keeping
            // the button also preserves a still-present person's dialog opener.
            const id = typeof n.id === 'string' && n.id ? n.id : null;
            const li = id && previous.get(id) || document.createElement('li');
            const b = li.querySelector('button.nick') || document.createElement('button');
            if (id) { li.dataset.connectionId = id; b.dataset.connectionId = id; }
            b.type = 'button'; b.className = 'nick'; b.style.setProperty('--nick-color', colorOf(n.nick));
            b.dataset.self = String(!!app.selfId && n.id === app.selfId);
            const label = `${n.prefix}${n.nick}${n.band ? ' ⭐' : n.moderator ? ' MOD' : ''}${n.cam ? ' 📷' : ''}${n.away ? ' 💤' : ''}`;
            setRowText(b, label);
            if (isPm) {
                b.disabled = !privateMessagePeersSupported || !pmFrameValid({ peer: c.peer, ref: c.ref }) || id !== c.peer;
                b.onclick = () => nickSheet(c.nick);
            } else {
                const context = personContext(id, c.name, c.keepRef, n.nick);
                b.disabled = !personContextValid(context);
                b.onclick = () => nickSheet(n.nick, context);
            }
            if (b.disabled) b.removeAttribute('aria-haspopup');
            else b.setAttribute('aria-haspopup', 'dialog');
            if (!b.parentElement) li.append(b);
            const entryText = entryBadge(n.entrySource, entrySites);
            const entry = li.querySelector('.entry-badge');
            if (entryText) {
                const badge = entry || document.createElement('span');
                badge.className = 'entry-badge';
                setRowText(badge, entryText);
                if (!badge.parentElement) li.append(badge);
            } else entry?.remove();
            return li;
        });
        syncListRows(ul, rows);
        if (focusedPerson) {
            const target = (focusedId && rows.find(li => li.dataset.connectionId === focusedId)?.querySelector('button.nick')) || peopleHeading;
            if (document.activeElement !== target) {
                if (target === peopleHeading) target.focus();
                else target.focus({ preventScroll: true });
            }
        }
    }

    function drawInlinePeople(channel, names) {
        const bar = $('[data-channel-roster]');
        let list = $('[data-channel-roster-names]');
        const listHadFocus = document.activeElement === list;
        const lostFocus = bar.contains(document.activeElement);
        bar.hidden = !channel || names.length === 0;
        if (bar.hidden && lostFocus) focusChannelTab(app.active);
        const currentChannel = channel?.name || '';
        if (bar.dataset.channel !== currentChannel) {
            bar.dataset.channel = currentChannel;
            // A prior room's native keyboard scroll can continue after a reset.
            const replacement = list.cloneNode(false);
            list.replaceWith(replacement);
            list = replacement;
        }
        const nicks = bar.hidden ? [] : names.map(member => member.nick);
        if (list.children.length !== nicks.length || nicks.some((nick, index) => list.children[index].textContent !== nick)) {
            list.replaceChildren(...nicks.map(nick => {
                const item = document.createElement('li');
                item.textContent = nick;
                item.title = nick;
                return item;
            }));
        }
        if (bar.hidden) return;
        list.tabIndex = nicks.length > 2 ? 0 : -1;
        if (listHadFocus && document.activeElement !== list) list.focus({ preventScroll: true });
        const open = $('[data-channel-roster-open]');
        open.textContent = `People · ${channel.count || nicks.length}`;
        open.setAttribute('aria-label', `${open.textContent} in ${channelLabel(channel.name)}`);
    }

    // HTML and scripts can reach a visitor from different release versions.
    // Install missing controls before connecting, even on the previous page.
    if (!$('[data-lobby-rooms]')) {
        const shortcut = document.createElement('button');
        shortcut.type = 'button';
        shortcut.className = 'btn btn--small lobby-rooms';
        shortcut.hidden = true;
        shortcut.dataset.lobbyRooms = '';
        shortcut.setAttribute('aria-controls', 'rooms-pane');
        shareLobbyButton.before(shortcut);
    }
    if (!$('[data-key-dialog]')) {
        const dialog = document.createElement('dialog');
        dialog.className = 'sheet';
        dialog.dataset.keyDialog = '';
        dialog.setAttribute('aria-labelledby', 'key-heading');
        const heading = document.createElement('h3');
        heading.id = 'key-heading';
        const name = document.createElement('span');
        name.dataset.keyDestination = '';
        heading.append('Join ', name);
        const form = document.createElement('form');
        form.method = 'dialog';
        form.autocomplete = 'off';
        const label = document.createElement('label');
        label.className = 'channel-label';
        label.htmlFor = 'room-key';
        label.textContent = 'Room key';
        const input = document.createElement('input');
        Object.assign(input, { id: 'room-key', type: 'password', maxLength: 20, autocomplete: 'off',
            autocapitalize: 'none', spellcheck: false, required: true, autofocus: true });
        input.dataset.keyInput = '';
        const hint = document.createElement('p');
        hint.id = 'key-hint';
        hint.textContent = 'Ask the host for the key. Use 3–20 letters or numbers.';
        input.setAttribute('aria-describedby', hint.id);
        const actions = document.createElement('div');
        actions.className = 'sheet-buttons';
        const submit = document.createElement('button');
        Object.assign(submit, { type: 'submit', className: 'btn', textContent: 'Join room' });
        const cancel = document.createElement('button');
        Object.assign(cancel, { type: 'button', className: 'btn btn--ghost', textContent: 'Cancel' });
        cancel.dataset.keyCancel = '';
        actions.append(submit, cancel);
        form.append(label, input, hint, actions);
        dialog.append(heading, form);
        $('[data-channel-dialog]').before(dialog);
    }

    function roomWords(value) {
        return value.toLowerCase().replace(/[-#]+/g, ' ').trim();
    }

    function showRoomKey(room) {
        const dialog = $('[data-key-dialog]');
        if (dialog.open) return;
        dialog.dataset.destination = room.name;
        $('[data-key-destination]').textContent = channelLabel(room.name);
        const input = $('[data-key-input]');
        input.value = '';
        input.setCustomValidity('');
        dialog.showModal();
        input.focus();
    }
    function clearRoomKey() {
        const dialog = $('[data-key-dialog]');
        $('[data-key-input]').value = '';
        delete dialog.dataset.destination;
        if (dialog.open) dialog.close();
    }
    $('[data-key-cancel]').addEventListener('click', clearRoomKey);
    $('[data-key-dialog]').addEventListener('cancel', clearRoomKey);
    $('[data-key-input]').addEventListener('input', event => event.target.setCustomValidity(''));
    $('[data-key-dialog] form').addEventListener('submit', event => {
        event.preventDefault();
        const dialog = $('[data-key-dialog]');
        const input = $('[data-key-input]');
        const name = dialog.dataset.destination;
        if (!dialog.open || !keyRoomAvailable(name)) return clearRoomKey();
        const key = input.value;
        if (!/^[A-Za-z0-9]{3,20}$/.test(key)) {
            input.setCustomValidity('Use 3–20 letters or numbers.');
            input.reportValidity();
            return;
        }
        clearRoomKey();
        cmd('join', [name, key]);
    });
    function keyRoomAvailable(name) {
        return connectionState === 'connected' && !app.localMediaPaused && !app.sharingStopped &&
            !app.chans.has(name) && app.rooms.some(r => r.name === name && r.key && r.count < r.max);
    }

    function drawRooms(announce = false) {
        const ul = $('[data-roomlist]');
        const focusedRoom = ul.contains(document.activeElement) && document.activeElement.matches('button.room, [data-report-listing]') ? document.activeElement : null;
        const focusedName = focusedRoom?.closest('[data-room-key]')?.dataset.roomKey;
        const previous = new Map([...ul.children].filter(li => li.dataset.roomKey).map(li => [li.dataset.roomKey, li]));
        const query = $('[data-room-search]').value.trim().toLowerCase();
        const filter = $('[data-room-filter]').value;
        const keyDialog = $('[data-key-dialog]');
        if (keyDialog.open && !keyRoomAvailable(keyDialog.dataset.destination)) clearRoomKey();
        const directory = Discovery.describeRooms(app.rooms, [...app.chans.keys()]);
        const active = directory.filter(r => r.count > 0 || !r.persistent);
        // This shortcut always opens the unfiltered directory. Never count a
        // hidden room, or change the count while someone edits a search.
        const shortcut = $('[data-lobby-rooms]');
        const hideShortcut = app.active !== '#stalemate' || !active.length || connectionState !== 'connected' ||
            app.sharingStopped || app.localMediaPaused || gameGuest;
        if (hideShortcut && document.activeElement === shortcut) focusChannelTab(app.active);
        shortcut.hidden = !!hideShortcut;
        if (!hideShortcut) setRowText(shortcut, active.length === 1 ? '1 active room' : active.length + ' active rooms');
        const terms = roomWords(query).split(/\s+/);
        const candidates = filter === 'active' ? active : directory.filter(r => filter === 'mine' ? r.mine : r.persistent);
        const rooms = candidates.filter(r => {
            const words = roomWords([channelLabel(r.name), r.title, KIND_NAME[r.kind], r.kind,
                r.kind === 'watch' ? 'YouTube' : r.kind === 'game' ? 'multiplayer games' : ''].join(' '));
            return terms.every(term => words.includes(term));
        });
        $('[data-room-count]').textContent = String(rooms.length);
        const status = $('[data-room-search-status]');
        if (status) {
            // Empty results have their own live message. Keep background updates quiet during chat.
            const reading = announce === true || document.activeElement?.matches('[data-room-search], [data-room-filter]');
            const message = reading && rooms.length ? `${rooms.length} ${rooms.length === 1 ? 'room' : 'rooms'} shown.` : '';
            if (status.textContent !== message) status.textContent = message;
        }
        $('[data-rooms-empty]').hidden = rooms.length > 0;
        $('[data-room-search-clear]').hidden = !query;
        if (rooms.length === 0) {
            const message = query ? 'No rooms match your search.'
                : { active: 'No rooms open right now.', registered: 'No registered rooms.', mine: 'You haven’t kept a room yet.' }[filter];
            const emptyMessage = $('[data-room-empty-message]');
            if (emptyMessage.textContent !== message) emptyMessage.textContent = message;
        }
        const rows = rooms.map(r => {
            const li = previous.get(r.name) || document.createElement('li');
            let b = li.firstElementChild;
            if (!b) {
                li.dataset.roomKey = r.name;
                b = document.createElement('button');
                b.type = 'button'; b.className = 'room'; b.dataset.room = r.name;
                const action = document.createElement('span');
                action.className = 'room-action';
                b.append(document.createElement('b'), document.createElement('span'), action);
                li.append(b);
            }
            b.dataset.state = r.state;
            b.disabled = app.localMediaPaused || !r.canJoin || connectionState !== 'connected';
            const [title, details, action] = b.children;
            const roomName = channelLabel(r.name);
            const namedChat = r.kind === 'chat' && r.title === 'Chat';
            const roomTitle = namedChat ? roomName : `${KIND_ICON[r.kind]} ${r.title}`;
            const roomDetails = `${namedChat ? 'Chat' : roomName} · ${r.count}/${r.max} here · ${r.persistent ? 'Registered' : 'Temporary'} · ${r.hostPresent ? 'Host here' : 'Host away'}`;
            const roomAction = `${r.statusLabel} · ${r.actionLabel}`;
            setRowText(title, roomTitle);
            setRowText(details, roomDetails);
            setRowText(action, roomAction);
            b.onclick = () => {
                if (app.chans.has(r.name)) return switchTo(r.name);
                if (r.key) return showRoomKey(r);
                return cmd('join', [r.name]);
            };
            const existingReport = li.querySelector('[data-report-listing]');
            if (directoryReportForm && !r.joined && roomNonce(r.reportRef) && connectionState === 'connected') {
                const report = existingReport || document.createElement('button');
                report.type = 'button';
                report.dataset.reportListing = '';
                report.className = 'activity-link room-listing-report';
                report.textContent = 'Report listing';
                report.setAttribute('aria-label', `Report listing for ${r.title} (${roomName})`);
                report.onclick = () => openGuestReport(roomReportTarget(r.name, r.reportRef, r.title));
                if (!existingReport) li.append(report);
            } else existingReport?.remove();
            return li;
        });
        syncListRows(ul, rows);
        if (focusedRoom) {
            const row = rows.find(li => li.dataset.roomKey === focusedName);
            const current = row?.querySelector(focusedRoom.matches('button.room') ? 'button.room' : '[data-report-listing], button.room:only-child');
            const target = current && !current.disabled ? current : $(openDemo ? '[data-room-search]' : '[data-room-filter]');
            if (target?.isConnected && target.getClientRects().length && document.activeElement !== target) {
                target.focus({ preventScroll: target === current });
            }
        }
    }

    $('[data-room-filter]').addEventListener('change', () => drawRooms(true));
    $('[data-room-search]').addEventListener('input', () => drawRooms(true));
    $('[data-room-search-clear]').addEventListener('click', () => {
        const search = $('[data-room-search]');
        search.value = '';
        search.focus();
        drawRooms();
    });
    $('[data-owner-signin]').href = relayBase ? `${relayBase.replace(/^ws/, 'http')}/lobby-owner/login?entry-return=1` : '#';
    $('[data-owner-signin]').addEventListener('click', event => { if (!prepareOwnerSignin()) event.preventDefault(); });
    $('[data-keep-cancel]').addEventListener('click', () => clearKeep('Room not kept. You can keep it later from Host tools.'));
    $('[data-keep-accept]').addEventListener('click', () => {
        drawKeepPrompt();
        if (!pendingKeep || pendingKeep.stage !== 'confirm' || app.active !== pendingKeep.room) return;
        pendingKeep.stage = 'submitted'; drawKeepPrompt();
        if (pendingKeep && !cmd('register', [], pendingKeep.room, pendingKeep.ref)) clearKeep('The Keep request was not confirmed. Check Host tools before trying again.');
    });
    $('[data-gate-guest]').hidden = !ownerSession;
    $('[data-gate-guest]').addEventListener('click', () => { clearMessageRecovery(); ownerSession = false; removeTab('hangout-owner'); $('[data-gate-guest]').hidden = true; connect(app.me || nickInput.value); });
    $('[data-owner-signout]').addEventListener('click', () => {
        abandonArcadeResume();
        clearMessageRecovery(); ownerSession = false; removeTab('hangout-owner'); connect(app.me || nickInput.value);
    });
    let gatheringReminder = null;
    function resolvedTimeZone() {
        try {
            const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
            if (typeof zone === 'string' && zone) return zone;
        } catch { /* A missing time zone is shown in UTC by describeVisit. */ }
        return '';
    }
    function drawCommunity() {
        const lobby = app.chans.get('#stalemate');
        const connected = connectionState === 'connected';
        // confirmedGathering and approvedCreation stay null until a later slice
        // supplies a real record. This visit does not invent either one.
        const visit = Discovery.describeVisit({
            connection: connectionState, channel: lobby, me: app.me,
            gathering: app.confirmedGathering, creation: app.approvedCreation,
            now: Date.now(), timeZone: resolvedTimeZone()
        });
        const view = Discovery.visitView(visit);
        $('[data-owner-signin]').hidden = openDemo || sessionEnded;
        $('[data-lobby-count]').textContent = view.lobbyCount;
        $('[data-presence-title]').textContent = view.presenceTitle;
        $('[data-presence-detail]').textContent = view.presenceDetail;
        const gathering = $('[data-gathering]');
        gathering.hidden = !view.showGathering || (openRoomsSupported && !visit.gathering);
        $('[data-gathering-heading]').textContent = view.gatheringHeading;
        $('[data-gathering-host]').textContent = view.gatheringHost;
        $('[data-gathering-when]').textContent = view.gatheringWhen;
        $('[data-gathering-activity]').textContent = view.gatheringActivity;
        $('[data-gathering-note]').textContent = view.gatheringNote;
        $('[data-gathering-save]').hidden = !view.showSave;
        gatheringReminder = view.showSave ? visit.gathering : null;
        const creation = $('[data-creation]');
        creation.hidden = !view.showCreation || (openRoomsSupported && !visit.creation);
        $('[data-creation-heading]').textContent = view.creationHeading;
        $('[data-creation-title]').textContent = view.creationTitle;
        $('[data-creation-detail]').textContent = view.creationDetail || view.creationMissing;
        const paused = !app.band && (app.netLock === 'readonly' || app.budget === 'readonly');
        const note = $('[data-network-note]');
        note.hidden = sessionEnded ? !$('[data-text]').value.trim() : !paused && connected;
        note.textContent = sessionEnded ? 'This session is closed. Your unsent message is available to copy.'
            : !connected ? 'You’re offline. Your draft stays here until you reconnect.' : 'Chat is read-only for now. Your unsent draft stays here.';
    }
    $('[data-gathering-save]').addEventListener('click', () => {
        if (!gatheringReminder) return;
        const ics = Discovery.calendarReminder(gatheringReminder, Date.now());
        if (!ics) return toast('This reminder could not be saved.');
        const blob = new Blob([ics], { type: 'text/calendar' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'hangout-gathering.ics';
        link.rel = 'noopener';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
    });
    $('[data-lobby-home]').addEventListener('click', () => { if (app.chans.has('#stalemate')) switchTo('#stalemate'); });
    $('[data-reconnect]').addEventListener('click', () => connect(app.me || nickInput.value.trim(), 'manual'));

    // Activity tiles pick a name; plain chat lets guests name their own channel.
    $$('[data-start]').forEach((b) => b.addEventListener('click', () => {
        if (b.dataset.start === 'chat') {
            clearChannelNameError();
            $('[data-channel-dialog]').showModal();
            $('[data-channel-name]').focus();
            return;
        }
        const kind = b.dataset.start;
        if (kind === 'game') {
            if (gameNightSupported) openGameRoom();
            return;
        }
        const label = slug();
        let suffix = '';
        if (kind === 'jam') {
            // Hexadecimal suffixes can look like blocked words to the text filter.
            // Keep the same random bits and encode them as consonants instead.
            const digits = Number.parseInt(crypto.randomUUID().slice(0, 8), 16).toString().padStart(10, '0');
            suffix = `-${Array.from(digits, digit => 'bdghjqvwxz'[digit]).join('')}`;
        }
        count(`room-start-${kind}`);
        cmd('join', [`#${kind}-${label}${suffix}`]);
    }));
    function setChannelPending(name = '') {
        clearTimeout(channelJoinTimer);
        app.pendingChannel = name;
        const form = $('[data-channel-form]');
        form.setAttribute('aria-busy', String(!!name));
        form.querySelector('[type=submit]').disabled = !!name;
        $('[data-channel-name]').readOnly = !!name;
        if (name) {
            channelJoinTimer = setTimeout(() => {
                setChannelPending();
                reportChannelNameError('The channel didn’t open. Try again.');
            }, JOIN_TIMEOUT_MS);
        }
    }
    function clearChannelNameError() {
        $('[data-channel-name]').removeAttribute('aria-invalid');
        $('[data-channel-error]').textContent = '';
    }
    function reportChannelNameError(message, { invalid = true } = {}) {
        const input = $('[data-channel-name]');
        if (invalid) input.setAttribute('aria-invalid', 'true');
        else input.removeAttribute('aria-invalid');
        $('[data-channel-error]').textContent = message;
        input.focus();
    }
    $('[data-channel-name]').addEventListener('input', () => {
        if (!app.pendingChannel) clearChannelNameError();
    });
    $('[data-channel-cancel]').addEventListener('click', () => $('[data-channel-dialog]').close());
    $('[data-channel-dialog]').addEventListener('close', () => {
        // A queued close event may belong to an earlier opening. Preserve the
        // current request if the visitor has already opened the dialog again.
        if (!$('[data-channel-dialog]').open) setChannelPending();
    });
    $('[data-channel-form]').addEventListener('submit', (e) => {
        e.preventDefault();
        if (app.pendingChannel) return;
        const name = `#${$('[data-channel-name]').value.trim().replace(/^#/, '').toLowerCase()}`;
        if (!/^#[a-z0-9-]{2,30}$/.test(name)) {
            reportChannelNameError('Use 2–30 letters, numbers or dashes.');
            return;
        }
        if (app.chans.has(name)) {
            $('[data-channel-dialog]').close();
            switchTo(name);
            return;
        }
        if (name === Discovery.LOBBY_LABEL && !app.rooms.some(room => room.name === name)) {
            reportChannelNameError('That name is used for the shared lobby. Choose a different name.');
            return;
        }
        if ((/^#(?:watch|bobross|jam)(?:-|$)/.test(name) || gameNightSupported && gameNightRoomName(name)) && !app.rooms.some((r) => r.name === name)) {
            reportChannelNameError('That name starts an activity room. Choose another name for chat, or use the activity buttons.');
            return;
        }
        if (!cmd('join', [name])) {
            $('[data-channel-error]').textContent = 'Reconnect before joining a channel. Your name stays here.';
            return;
        }
        setChannelPending(name);
        $('[data-channel-error]').textContent = 'Joining…';
        count('room-start-chat');
    });
    $('[data-private]').addEventListener('click', () => count('room-start-private'));

    let legacyPmSequence = 0;
    const pmFrameValid = m => typeof m?.peer === 'string' && m.peer.length > 0 && m.peer.length <= 160
        && typeof m.ref === 'string' && /^[a-f0-9]{32}$/.test(m.ref);
    function pmFrameView(m) {
        if (!pmFrameValid(m)) return null;
        const view = app.pms.get(m.ref);
        return view?.peer === m.peer ? view : null;
    }
    function updatePmName(view, nick) {
        if (typeof nick !== 'string' || !nick || nick.length > 20) return;
        view.nick = nick;
        view.names = [{ id: view.peer, nick, prefix: '' }, { nick: app.me, prefix: '' }];
    }
    function openPm(m, focus, allowCreate = true) {
        if (typeof m.with !== 'string' || !m.with || m.with.length > 20) return null;
        if (privateMessagePeersSupported && !pmFrameValid(m)) return null;
        const bound = privateMessagePeersSupported && pmFrameValid(m);
        let view = bound ? pmFrameView(m) : !allowCreate ? [...app.pms.values()].filter(p => p.legacy && p.nick === m.with).at(-1) : null;
        if (bound && app.pms.has(m.ref) && (!view || !view.open)) return null;
        if (!view) {
            if (!allowCreate && bound) return null;
            const ref = bound ? m.ref : `unconfirmed-${++legacyPmSequence}`;
            view = { ref, peer: bound ? m.peer : null, open: bound, legacy: !bound, lines: [], unread: 0 };
            updatePmName(view, m.with); app.pms.set(ref, view);
        } else updatePmName(view, m.with);
        drawTabs();
        if (focus) switchTo(`pm:${view.ref}`);
        return view;
    }
    function pmDraftNotice(view) {
        const key = app.active, input = $('[data-text]');
        toast('Private replies are not confirmed. Your draft stays here.', [
            ['Copy draft', async () => {
                const lifecycle = recoveryLifecycle;
                if (app.active !== key || store(key) !== view) return;
                const current = () => lifecycle === recoveryLifecycle && app.active === key && store(key) === view;
                try { await navigator.clipboard.writeText(input.value); if (current()) toast('Draft copied. Nothing was sent.'); }
                catch { if (current()) { input.focus(); input.select(); toast('Select and copy this draft. Nothing was sent.'); } }
            }],
            ['Discard draft', () => { if (app.active === key && store(key) === view) { input.value = ''; drafts.delete(key); recoveryDraftChanged(); } }]
        ]);
    }
    function pmRequest(m) {
        if (typeof m.from !== 'string' || !m.from || m.from.length > 20) return;
        clearPmRequest(m);
        const box = $('[data-pmreqs]'), bound = privateMessagePeersSupported && pmFrameValid(m);
        const div = document.createElement('div');
        div.className = 'req'; div.dataset.pmFrom = m.from;
        if (bound) div.dataset.pmRef = m.ref;
        const p = document.createElement('span'); p.textContent = `✉ ${m.from}${m.band ? ' ⭐' : ''} wants to chat`;
        div.append(p);
        for (const [label, name] of [['Accept', 'accept'], ['No thanks', 'decline'], ['Block', 'block']]) {
            const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn--small'; b.textContent = label;
            b.addEventListener('click', () => {
                if (!bound) return toast('This server cannot confirm the request’s original peer. Use an explicit /accept nickname or /decline nickname, or choose a current person.');
                if (name === 'block' && !personTargetsSupported) return toast('Identity-safe blocking is unavailable on this server. You can deliberately type /block nickname, report an exact message, or leave.');
                if (send({ t: 'cmd', name, args: [m.from], ch: app.active, pmPeer: m.peer, pmRef: m.ref })) div.remove();
                else toast('You are offline. Reconnect before answering a PM request.');
            });
            div.append(b);
        }
        box.append(div);
    }
    function clearPmRequest(m) {
        $$('[data-pm-from]', $('[data-pmreqs]')).forEach(request => {
            if (pmFrameValid(m) ? request.dataset.pmRef === m.ref : !request.dataset.pmRef && request.dataset.pmFrom === m.from) request.remove();
        });
    }

    let personSheetReturn = null;
    function nickSheet(nick, context) {
        const c = store(app.active);
        const pmContext = context?.t === 'pm';
        const pmView = pmContext ? pmFrameView(context) : !context && app.active.startsWith('pm:') && c?.nick === nick ? c : null;
        if (pmContext && !pmView) return toast('That private peer is no longer confirmed. Choose a current person for a new request.');
        const selected = pmView ? { peer: pmView.peer } : context;
        if (!pmView && !personContextValid(selected)) return toast('Person actions are unavailable here. Use a deliberately typed nickname command or report an exact message.');
        nick = pmView?.nick || personLabel(selected);
        if (!nick) return;
        const peerCommand = (name, args = []) => {
            if (!pmView) return personCommand(selected, name, args);
            if (!privateMessagePeersSupported || !pmView.peer || !pmView.ref || !pmView.open && !['block', 'ignore', 'unignore', 'whois'].includes(name)) { pmDraftNotice(pmView); return false; }
            if (name === 'block' && !personTargetsSupported) { personSheetStatus('Identity-safe blocking is unavailable on this server. You can deliberately type /block nickname, report an exact message, or leave.'); return false; }
            const sent = send({ t: 'cmd', name, args, ch: `pm:${pmView.ref}`, pmPeer: pmView.peer, pmRef: pmView.ref });
            if (!sent) personSheetStatus('The action was not sent. Reconnect before trying again.');
            return sent;
        };
        const sheet = $('[data-sheet]');
        const opener = document.activeElement;
        personSheetReturn = $('[data-nicks]').contains(opener) && opener.matches('button.nick') ? { opener, channel: app.active } : null;
        personSheetSelection = selected;
        $('[data-sheet-title]').textContent = nick;
        sheet.querySelector('[data-person-status]')?.remove();
        const box = $('[data-sheet-buttons]'); box.replaceChildren();
        const act = (label, fn, cls = '', keepOpen = false) => {
            const b = document.createElement('button'); b.type = 'button'; b.className = `btn ${cls}`; b.textContent = label;
            b.addEventListener('click', () => { if (fn() !== false && !keepOpen) sheet.close(); }); box.append(b); return b;
        };
        const ignore = act(app.peerIgnores.has(selected.peer) ? 'Unignore' : 'Ignore', () => {
            const name = app.peerIgnores.has(selected.peer) ? 'unignore' : 'ignore';
            if (!peerCommand(name, [pmView?.nick || personLabel(selected)])) return false;
            personPreferencePending = { peer: selected.peer, name };
            personSheetStatus('Sent. Waiting for the server to confirm your preference.'); return true;
        }, '', true);
        ignore.dataset.personIgnore = '';
        if (!personTargetsSupported) { ignore.disabled = true; ignore.title = 'Confirmed identity preferences are unavailable on this server.'; }
        const named = nick.toLowerCase();
        if (app.ignores.has(named)) act(`Remove named ignore: ${nick}`, () => {
            if (!namedCmd('unignore', [named])) return false;
            personPreferencePending = { name: 'unignore', named };
            personSheetStatus('Sent. Waiting for the server to confirm removal of the named rule.'); return true;
        }, 'btn--ghost', true);
        if (app.localMediaPaused || app.sharingStopped) {
            act('Block', () => peerCommand('block', [nick]), 'btn--ghost'); sheet.showModal(); return;
        }
        act('✉ PM', () => peerCommand('query', [nick]));
        act('🐟 Slap', () => peerCommand('slap', [nick]));
        act('Who?', () => peerCommand('whois', [nick]));
        act('Block', () => peerCommand('block', [nick]), 'btn--ghost');
        act('🚩 Report', () => {
            const message = !pmView && context?.message;
            if (participantReportForm && !pmView && !message) {
                sheet.close();
                const instance = participantReportForm === 2 ? selected.instance : '';
                openGuestReport({ id: `m0person${instance}${crypto.randomUUID().replaceAll('-', '')}`, person: selected });
                return false;
            }
            if (!message?.id || typeof message.text !== 'string') { personSheetStatus('Use the report flag beside the exact message you want to share.'); return false; }
            const flag = $$('[data-buffer] li').find(row => row.dataset.id === message.id)?.querySelector('.flag');
            if (flag && flag.getAttribute('aria-disabled') !== 'true') { sheet.close(); flag.click(); return false; }
            personSheetStatus('Use the report flag beside that exact message. Its confirmation may already be pending.'); return false;
        }, 'btn--ghost');
        const origin = !pmView && app.chans.get(selected.channel);
        if (origin && amOp(origin)) {
            act('Kick', () => peerCommand('kick', [nick, 'take a breather']), 'btn--danger');
            act('Ban', () => { const why = prompt(`Ban ${personLabel(selected)}. Reason?`); return why?.trim() ? peerCommand('ban', [nick, ...why.trim().split(' ')]) : false; }, 'btn--danger');
            if (origin.kind !== 'lobby') { act('Add guest co-host', () => peerCommand('op', [nick])); act('Give voice', () => peerCommand('voice', [nick])); act('Invite here', () => peerCommand('invite', [nick, origin.name])); }
            if (app.band) act('Mute 10m', () => peerCommand('mute', [nick, '10m']), 'btn--danger');
        }
        sheet.showModal();
    }
    $('[data-sheet-close]').addEventListener('click', () => $('[data-sheet]').close());
    $('[data-sheet]').addEventListener('close', event => {
        // A queued close event must not consume a newer open sheet's return.
        const sheet = event.currentTarget;
        if (sheet.open) return;
        const destination = personSheetReturn;
        personSheetReturn = null;
        // Recover only body focus or a control in this now-closed sheet.
        // An intentionally focused control elsewhere keeps its focus.
        const focused = document.activeElement;
        if (!destination || destination.opener.isConnected || app.active !== destination.channel
            || focused !== document.body && !sheet.contains(focused) || $('dialog[open]')) return;
        const heading = $('[data-people-title]');
        if (heading?.isConnected && heading.getClientRects().length) heading.focus();
    });

    // Command palette: every slash command as a button.
    const PALETTE = [
        ['/me', 'me', 'does what? (e.g. moshes)'], ['/nick', 'nick', 'new nick'], ['/away', 'away', 'reason (blank = back)'], ['/list', 'list'], ['/names', 'names'],
        ['/topic', 'topic'], ['/whois', 'whois', 'nick'], ['/msg', 'msg', 'nick then message'], ['/ignore', 'ignore', 'nick'], ['/join', 'join', '#room'],
        ['/slap', 'slap', 'nick'], ['/help', 'help'], ['/quit', 'quit']
    ];
    const OP_PALETTE = [['Invite guest', 'invite-guest'], ['/mode +m', 'mode', null, ['+m']], ['/mode -m', 'mode', null, ['-m']], ['/mode +i', 'mode', null, ['+i']], ['/mode -i', 'mode', null, ['-i']], ['Slow 10s', 'mode', null, ['+S', '10']], ['Slow off', 'mode', null, ['-S']],
        ['Cams off', 'mode', null, ['-C']], ['Cams allowed', 'mode', null, ['+C']], ['/topic …', 'topic', 'new topic'], ['🔒 Lock', 'lock'], ['🔓 Unlock', 'lock', null, ['off']], ['Add guest co-host', 'op', 'nickname'], ['Remove guest co-host', 'deop', 'nickname'], ['Keep this room', 'register'], ['Add verified co-host', 'cohost', 'add nickname'], ['Remove verified co-host', 'cohost', 'remove nickname'], ['Transfer ownership', 'transfer', 'verified co-host nickname'], ['Delete registration', 'unregister'], ['Close room', 'close']];
    function paletteArgs(name, value) {
        const text = value.trim();
        if (!text) return [];
        // Text bodies occupy one bounded argument; word count is not an argument count.
        if (['me', 'away', 'topic'].includes(name)) return [text];
        if (name === 'msg') {
            const separator = text.search(/\s/);
            return separator < 0 ? [text] : [text.slice(0, separator), text.slice(separator).trimStart()];
        }
        return text.split(' ');
    }
    function paletteCohosts(origin) {
        const current = origin && app.chans.get(origin.channel);
        return origin?.ops && paletteContext === origin && $('[data-palette]').open && connectionState === 'connected'
            && personTargetsSupported && app.active === origin.channel && roomNonce(origin.instance) && current?.keepRef === origin.instance
            && current.names?.some(n => n.nick === app.me && n.owner) && Array.isArray(current.cohosts) ? current.cohosts : [];
    }
    function refreshPaletteCohosts() {
        const box = $('[data-palette-buttons]'), origin = paletteContext;
        const existing = new Map($$('[data-cohost-account]', box).map(button => [button.dataset.cohostAccount, button]));
        const focused = document.activeElement;
        for (const host of paletteCohosts(origin)) {
            let button = existing.get(host.id);
            if (!button) {
                button = document.createElement('button'); button.type = 'button'; button.className = 'btn btn--small';
                button.dataset.cohostAccount = host.id;
                button.addEventListener('click', () => {
                    const currentHost = paletteCohosts(origin).find(current => current.id === host.id);
                    if (!button.isConnected || !currentHost) return toast('That room or co-host changed. Choose current Host tools before trying again.');
                    if (!confirm(`Remove ${currentHost.label} as a verified co-host?`)) return;
                    if (!paletteCohosts(origin).some(current => current.id === host.id)) return toast('That room or co-host changed. Choose current Host tools before trying again.');
                    if (send({ t: 'cmd', name: 'cohost', args: ['remove', host.id], ch: origin.channel, roomInstance: origin.instance, cohostAccount: true })) $('[data-palette]').close();
                    else toast('Co-host removal was not sent. Reconnect before trying again.');
                });
                box.append(button);
            }
            button.textContent = `Remove verified co-host: ${host.label}`;
            existing.delete(host.id);
        }
        for (const button of existing.values()) button.remove();
        // Keep every surviving command's DOM identity and focus. If a focused
        // co-host action was retired, return focus inside the still-open dialog.
        if (existing.size && [...existing.values()].includes(focused) && $('[data-palette]').open)
            (box.querySelector('button') || $('[data-palette-close]')).focus();
    }
    function openPalette(ops) {
        const dialog = $('[data-palette]'), status = $('[data-palette-status]');
        const box = $('[data-palette-buttons]');
        if (status) status.textContent = '';
        const submit = (command, args) => {
            if (!status) {
                dialog.close();
                return command(...args);
            }
            status.textContent = '';
            let transportFailed = false;
            command(...args, () => { transportFailed = true; });
            if (transportFailed) status.textContent = 'Couldn’t send that command. Check your connection and try again.';
            else dialog.close();
        };
        const current = store(app.active);
        const origin = paletteContext = { channel: app.active, instance: current?.keepRef, ops };
        const owner = current?.names?.find((n) => n.nick === app.me)?.owner;
        box.replaceChildren();
        for (const [label, name, ask, fixed] of (ops ? OP_PALETTE : PALETTE)) {
            if (name === 'register' && (openDemo || current?.persistent)) continue;
            if (['cohost', 'transfer', 'unregister'].includes(name) && !owner) continue;
            if (current?.persistent && ['op', 'deop', 'close'].includes(name) && !owner && !app.capabilities?.configure) continue;
            if (['chat', 'game'].includes(current?.kind) && name === 'mode' && ['+C', '-C'].includes(fixed?.[0])) continue;
            if (current?.kind === 'game' && name === 'mode' && ['+i', '-i'].includes(fixed?.[0])) continue;
            if (openDemo && name === 'invite-guest') continue;
            if (openDemo && (name === 'lock' || name === 'mode' && ['+i', '-i', '+k', '-k'].includes(fixed?.[0]))) continue;
            const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn--small'; b.textContent = label;
            b.addEventListener('click', () => {
                if (ops && (!roomNonce(origin.instance) || app.chans.get(origin.channel)?.keepRef !== origin.instance)) {
                    dialog.close();
                    return toast('That room changed. Reopen Host tools to try again.');
                }
                const channel = ops ? origin.channel : app.active, instance = ops ? origin.instance : undefined;
                if (name === 'invite-guest') { dialog.close(); return openInviteDialog(); }
                if (['deop', 'unregister', 'transfer', 'close'].includes(name) && !confirm(current?.persistent && ['close', 'unregister'].includes(name) ? `Permanently delete ${app.active} and release its registered name?` : `${label} in ${app.active}?`)) return dialog.close();
                if (name === 'register' && !app.verified) { dialog.close(); if (prepareOwnerSignin(current)) location.assign($('[data-owner-signin]').href); return; }
                if (name === 'register' && current?.keepRef) return submit(cmd, [name, [], origin.channel, origin.instance]);
                if (name === 'cohost') { const who = prompt(`${label}: nickname`); if (!who) return dialog.close(); if (label.startsWith('Remove') && !confirm(`Remove ${who} as co-host?`)) return dialog.close(); return submit(namedCmd, [name, [label.startsWith('Remove') ? 'remove' : 'add', who.trim()], channel, instance]); }
                if (fixed) return submit(cmd, [name, fixed, channel, instance]);
                if (ask) { const v = prompt(`${label}: ${ask}`); if (v === null) return dialog.close(); return submit(namedCmd, [name, paletteArgs(name, v), channel, instance]); }
                return submit(cmd, [name, [], channel, instance]);
            });
            box.append(b);
        }
        dialog.showModal();
        refreshPaletteCohosts();
    }
    $('[data-palette-open]').addEventListener('click', () => openPalette(false));
    $('[data-roomtools]').addEventListener('click', () => openPalette(true));
    $('[data-palette-close]').addEventListener('click', () => $('[data-palette]').close());
    $('[data-palette]').addEventListener('close', () => { if (!$('[data-palette]').open) paletteContext = null; });

    const gameInviteRoomLink = $('[data-game-invite-room-link]');
    let inviteInstance = '', invitePeople = new Map(), jamInviteOpener = null;
    function closeInviteDialog() {
        inviteInstance = ''; invitePeople.clear();
        inviteContext = null; $('[data-invite-nick]').value = ''; $('[data-invite-options]').replaceChildren();
        $('[data-game-invite-people]').replaceChildren();
        resetGuestLink();
        if ($('[data-invite-dialog]').open) $('[data-invite-dialog]').close();
    }
    function openInviteDialog(opener = null, exactTable = null) {
        const current = store(app.active);
        if (connectionState !== 'connected' || !current || current.kind === 'lobby' || !amOp(current)) return;
        dismissNewRoomInvite();
        jamInviteOpener = opener ? { button: opener, room: current } : null;
        inviteContext = current; inviteInstance = current.keepRef; invitePeople.clear(); $('[data-invite-room]').textContent = current.name; $('[data-invite-error]').textContent = '';
        $('[data-invite-nick]').value = ''; $('[data-invite-options]').replaceChildren();
        const isGame = current.kind === 'game';
        if (gameInviteRoomLink) gameInviteRoomLink.hidden = !isGame || shareableRoom() !== current;
        const roster = $('[data-game-invite-people]');
        roster.replaceChildren();
        $('[data-invite-explainer]').hidden = isGame;
        const dialog = $('[data-invite-dialog]');
        if (isGame) dialog.removeAttribute('aria-describedby');
        else dialog.setAttribute('aria-describedby', 'invite-dialog-intro');
        $('[data-invite-form]').hidden = isGame;
        $('[data-game-invite-picker]').hidden = !isGame;
        const placeholder = document.createElement('option'); placeholder.value = ''; placeholder.textContent = 'Choose a current person'; $('[data-invite-options]').append(placeholder);
        const seatInvite = isGame && sameRoomGameInvites && current.openAdmission ? arcadeInviteTarget() : null;
        for (const person of roomInviteCandidates(current, !!seatInvite)) {
            const context = personContext(person.id, current.name, inviteInstance, person.nick);
            invitePeople.set(person.id, context);
            if (isGame) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'btn btn--ghost';
                button.textContent = `Invite ${person.nick}`;
                button.disabled = !personTargetsSupported || !roomNonce(inviteInstance);
                button.addEventListener('click', () => inviteCurrentPerson(context, seatInvite));
                roster.append(button);
            } else {
                const option = document.createElement('option'); option.value = person.id; option.textContent = person.nick; $('[data-invite-options]').append(option);
            }
        }
        const canInviteNew = isGame && gameGuestInvitesSupported;
        const target = canInviteNew && (exactTable || guestLinkTarget());
        drawGuestInviteChoice(target, canInviteNew);
        $('[data-invite-person-send]').disabled = !personTargetsSupported || !roomNonce(inviteInstance);
        $('[data-invite-dialog]').showModal();
        if (isGame) {
            const shareLink = gameInviteRoomLink && !gameInviteRoomLink.hidden ? gameInviteRoomLink : null;
            const first = roster.querySelector('button:enabled') || shareLink || $('[data-game-invite-cancel]');
            (target ? createGuestLink : first).focus();
        }
        else $('[data-invite-nick]').focus();
    }
    function drawGuestInviteChoice(target, canInviteNew) {
        const inviteHint = $('[data-game-invite-empty]');
        inviteHint.hidden = !!target || (!canInviteNew && !!$('[data-game-invite-people]').childElementCount);
        inviteHint.textContent = canInviteNew ? 'Open a game with a free seat to invite a friend.'
            : gameInviteRoomLink && !gameInviteRoomLink.hidden
                ? 'No one else is online to invite. Share the room link with a friend.'
                : 'No one else is available to invite.';
        $('[data-game-invite-link]').hidden = !target;
        if (target) {
            const label = target.watch ? 'Invite a friend to watch' : `Invite a friend to ${gameLabel(target.game)}`;
            if (createGuestLink.textContent !== label) createGuestLink.textContent = label;
        }
    }
    function roomInviteArgs(nick, room) {
        const target = room.kind === 'game' ? arcadeInviteTarget()
            : webJamChessSupported && room.kind === 'jam' ? arcadeTables.get('chess')?.invite : null;
        return target ? [nick, room.name, target.game, target.match] : [nick, room.name];
    }
    function arcadeInviteTarget() {
        return [...arcadeTables.values()].find(table => table.invite && table.controller?.isOpen())?.invite;
    }
    function guestLinkTarget() {
        const spades = arcadeTables.get('turdspades');
        return arcadeInviteTarget() || (spades?.controller?.isOpen() ? spades.watchInvite : null);
    }
    const createGuestLink = $('[data-game-invite-new]'), shareGuestLink = $('[data-game-invite-share]');
    const emailGuestLink = $('[data-game-invite-email]');
    const copyGuestLink = $('[data-game-invite-copy]'), guestLinkStatus = $('[data-game-invite-link-status]');
    const guestLinkExpiry = $('[data-game-invite-expiry]');
    const guestLinkDeadline = guestLinkExpiry?.querySelector('time');
    let pendingGuestLink = null;
    function resetGuestLink() {
        if (guestLinkDeadline) {
            guestLinkExpiry.hidden = true;
            guestLinkDeadline.removeAttribute('datetime');
            guestLinkDeadline.textContent = '';
        }
        pendingGuestLink = null;
        createGuestLink.hidden = false; createGuestLink.disabled = false;
        copyGuestLink.hidden = true; shareGuestLink.hidden = true; emailGuestLink.hidden = true; guestLinkStatus.textContent = '';
    }
    function readyGuestLink() {
        const request = pendingGuestLink, target = guestLinkTarget();
        if (request?.link && request.room === currentGameNight() &&
            request.target.game === target?.game && request.target.match === target.match && request.target.watch === target.watch) {
            if (request.expiresAt === undefined || request.expiresAt > Date.now()) return request;
            resetGuestLink();
            guestLinkStatus.textContent = 'This invitation expired. Create a new one to share.';
            createGuestLink.focus();
            return;
        }
        resetGuestLink();
        guestLinkStatus.textContent = 'The table changed. Prepare a new invitation.';
    }
    createGuestLink.addEventListener('click', () => void prepareGuestLink(guestLinkTarget()));
    // Clipboard and share sheets can finish out of order for the same invitation.
    function beginGuestDelivery(request) {
        const action = ++request.action;
        return () => pendingGuestLink === request && request.action === action && readyGuestLink() === request;
    }
    async function prepareGuestLink(target, preferEmail = false) {
        const room = inviteContext;
        if (!target || !room || room !== currentGameNight() || room.keepRef !== inviteInstance || !amOp(room)) {
            guestLinkStatus.textContent = 'Open a game table with a free seat first.';
            return;
        }
        const request = { room, target, preferEmail, action: 0 };
        pendingGuestLink = request;
        createGuestLink.disabled = true;
        guestLinkStatus.textContent = 'Preparing an invitation…';
        try {
            const response = await fetch('/beta/game-night/invitation/issue', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10000),
                body: JSON.stringify({ actor: app.selfId, room: room.name, ref: room.keepRef, ...target })
            });
            const value = await response.json();
            if (pendingGuestLink !== request || room !== currentGameNight()) return;
            if (!response.ok || !gameInviteCode(value.code)) throw new Error(value.error || 'The invitation could not be prepared. Try again.');
            request.link = new URL('/beta/game-night/guest#invite=' + value.code, location.origin).href;
            createGuestLink.hidden = true;
            const canShare = typeof navigator.share === 'function';
            copyGuestLink.hidden = typeof navigator.clipboard?.writeText !== 'function';
            shareGuestLink.hidden = false;
            shareGuestLink.textContent = canShare ? 'Share invite' : 'Email invite';
            emailGuestLink.hidden = !canShare;
            const sharePrimary = canShare || preferEmail || copyGuestLink.hidden;
            copyGuestLink.classList.toggle('btn--ghost', sharePrimary);
            shareGuestLink.classList.toggle('btn--ghost', !sharePrimary);
            guestLinkStatus.textContent = target.watch ? 'This link lets one friend watch this table.'
                : 'This link is for one guest. Send it now while your table has a seat available.';
            const expiresAt = value.inviteExpiresAt ?? value.until;
            if (Number.isSafeInteger(expiresAt) && expiresAt > 0 && expiresAt <= 8.64e15) {
                request.expiresAt = expiresAt;
                const formatted = new Intl.DateTimeFormat(undefined, {
                    dateStyle: 'medium', timeStyle: 'short'
                }).format(expiresAt);
                if (guestLinkDeadline) {
                    guestLinkDeadline.dateTime = new Date(expiresAt).toISOString();
                    guestLinkDeadline.textContent = formatted;
                    guestLinkExpiry.hidden = false;
                } else guestLinkStatus.textContent += ` Expires ${formatted}.`;
            }
            if (!readyGuestLink()) return;
            (sharePrimary ? shareGuestLink : copyGuestLink).focus();
        } catch (error) {
            if (pendingGuestLink !== request) return;
            guestLinkStatus.textContent = error.name === 'TimeoutError' ? 'The invitation took too long. Try again.' : error.message;
        } finally {
            if (pendingGuestLink === request) createGuestLink.disabled = false;
        }
    }
    copyGuestLink.addEventListener('click', async () => {
        const request = readyGuestLink();
        if (!request) return;
        const current = beginGuestDelivery(request);
        try {
            await navigator.clipboard.writeText(request.link);
            if (current()) guestLinkStatus.textContent = 'Invitation copied. Send it to your friend in a message.';
        } catch {
            if (!current()) return;
            const fallback = shareGuestLink.textContent;
            guestLinkStatus.textContent = `Couldn’t copy the invitation. You can still use ${fallback}.`;
        }
    });
    function emailPreparedInvite(request) {
        request.action++;
        const watching = request.target.watch;
        const title = `${watching ? 'Watch' : 'Join me for'} ${gameLabel(request.target.game)}`;
        openEmailInvite($('[data-invite-dialog]'), title, `${watching ? 'Watch this table' : 'Take a seat at this table'} in Hang Out.`,
            () => readyGuestLink() === request ? request.link : '');
    }
    emailGuestLink.addEventListener('click', () => {
        const request = readyGuestLink();
        if (request) emailPreparedInvite(request);
    });
    shareGuestLink.addEventListener('click', async () => {
        const request = readyGuestLink();
        if (!request) return;
        const title = `${request.target.watch ? 'Watch' : 'Join me for'} ${gameLabel(request.target.game)}`;
        if (shareGuestLink.textContent === 'Email invite') {
            emailPreparedInvite(request);
            return;
        }
        const current = beginGuestDelivery(request);
        try {
            await navigator.share({ title, url: request.link });
            if (current()) closeInviteDialog();
        } catch (error) {
            if (!current() || error.name === 'AbortError') return;
            shareGuestLink.textContent = 'Email invite';
            emailGuestLink.hidden = true;
            shareGuestLink.classList.toggle('btn--ghost', !request.preferEmail && !copyGuestLink.hidden);
            copyGuestLink.classList.toggle('btn--ghost', request.preferEmail);
            guestLinkStatus.textContent = copyGuestLink.hidden
                ? 'Sharing didn’t open. You can send the invitation by email.'
                : 'Sharing didn’t open. Copy or email the invitation.';
        }
    });
    $('[data-jam-invite-room]').addEventListener('click', event => openInviteDialog(event.currentTarget));
    $('[data-invite-cancel]').addEventListener('click', closeInviteDialog);
    $('[data-game-invite-cancel]').addEventListener('click', closeInviteDialog);
    gameInviteRoomLink?.addEventListener('click', event => {
        const room = currentGameNight();
        if (!room || room !== inviteContext || room.keepRef !== inviteInstance || !amOp(room) || shareableRoom() !== room) return;
        const opener = jamInviteOpener?.button;
        closeInviteDialog();
        openRoomShare(event, { focusLink: true, opener });
    });
    $('[data-invite-dialog]').addEventListener('close', () => {
        if ($('[data-invite-dialog]').open) return;
        const opener = jamInviteOpener;
        jamInviteOpener = null;
        closeInviteDialog();
        if (shareRoomDialog.open) return;
        if (connectionState !== 'connected') {
            const reconnect = $('[data-reconnect]');
            (reconnect.hidden ? $('[data-connection]') : reconnect).focus({ preventScroll: true });
            return;
        }
        const current = store(app.active);
        const host = amOp(current);
        const target = host && opener && opener.room === current && !opener.button.hidden
            ? opener.button : $(host ? '[data-roomtools]' : '[data-text]');
        const visibleTarget = target.getClientRects().length ? target : roomChatToggle;
        visibleTarget.focus({ preventScroll: true });
        if (document.activeElement !== visibleTarget) focusChannelTab(app.active);
    });
    function inviteCurrentPerson(context, seatInvite = null) {
        const current = store(app.active);
        if (!inviteContext || inviteContext !== current || current.keepRef !== inviteInstance || !amOp(current) || !context) {
            $('[data-invite-error]').textContent = 'Choose a current person in the original room.'; return;
        }
        const person = findPerson(context.peer);
        if (!person || !personContextValid(context) || person.canReceiveRoomInvite === false) {
            $('[data-invite-error]').textContent = 'That person is no longer available to invite.'; return;
        }
        const inRoom = current.names.some(member => member.id === context.peer);
        const activeTable = inRoom && sameRoomGameInvites && current.kind === 'game' && current.openAdmission ? arcadeInviteTarget() : null;
        if (inRoom && (!seatInvite || seatInvite.game !== activeTable?.game || seatInvite.match !== activeTable?.match)) {
            $('[data-invite-error]').textContent = 'The table changed. Open invites again to choose a current game.'; return;
        }
        const args = inRoom ? [person.nick, current.name, seatInvite.game, seatInvite.match] : roomInviteArgs(person.nick, current);
        if (send({ t: 'cmd', name: 'invite', args, ch: context.channel, roomInstance: context.instance, personContext: 1, personPeer: context.peer })) closeInviteDialog();
        else $('[data-invite-error]').textContent = 'The invitation was not sent. Reconnect before trying again.';
    }
    $('[data-invite-person-send]').addEventListener('click', () => inviteCurrentPerson(invitePeople.get($('[data-invite-options]').value)));
    $('[data-invite-form]').addEventListener('submit', event => {
        event.preventDefault();
        const current = store(app.active), nick = $('[data-invite-nick]').value.trim();
        if (!inviteContext || inviteContext !== current || current.keepRef !== inviteInstance || connectionState !== 'connected' || !amOp(current)) return closeInviteDialog();
        if (!/^[A-Za-z][A-Za-z0-9_\-[\]{}^`|]{2,19}$/.test(nick)) {
            $('[data-invite-error]').textContent = 'Use their current nickname: 3–20 letters, numbers or IRC nickname symbols.';
            $('[data-invite-nick]').focus(); return;
        }
        // This is only an affordance. The server checks the current host,
        // recipient and room before granting an invitation.
        const args = roomInviteArgs(nick, current);
        if (namedCmd('invite', args.length === 2 ? [nick] : args, current.name, inviteInstance)) closeInviteDialog();
        else $('[data-invite-error]').textContent = 'Reconnect before sending an invitation.';
    });

    // At deep zoom, focus and updates after sending can leave the edge of the
    // composer outside the viewport even while its focused control is visible.
    const composer = $('[data-say]');
    function revealFocusedComposer() {
        if (innerWidth > 980 || innerHeight > 450 || !composer.contains(document.activeElement)) return;
        const bounds = composer.getBoundingClientRect();
        if (bounds.top < 0 || bounds.bottom > innerHeight)
            composer.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    let composerFocusFrame = 0;
    composer.addEventListener('focusin', () => {
        if (innerWidth > 980 || innerHeight > 450) return;
        cancelAnimationFrame(composerFocusFrame);
        composerFocusFrame = requestAnimationFrame(() => {
            composerFocusFrame = 0;
            revealFocusedComposer();
        });
    });
    window.addEventListener('pagehide', () => {
        if (composerFocusFrame) cancelAnimationFrame(composerFocusFrame);
        composerFocusFrame = 0;
    });

    $('[data-say]').addEventListener('submit', (e) => {
        e.preventDefault();
        const input = $('[data-text]');
        const text = input.value.trim();
        if (!text) return;
        if (connectionState !== 'connected') return toast('Not connected yet. Your draft is still here.');
        if (!app.band && (app.netLock === 'readonly' || app.budget === 'readonly') && !text.startsWith('/')) return toast('Chat is paused. Your draft is still here.');
        // Joining an existing tab selects it without replaying a server join or clearing its history.
        const joined = /^\/join\s+(#[a-z0-9-]{2,30})$/i.exec(text);
        const requested = joined?.[1].toLowerCase();
        const joinedKey = requested === Discovery.LOBBY_LABEL && app.chans.has('#stalemate') ? '#stalemate' : requested;
        if (joinedKey && app.chans.has(joinedKey)) {
            input.value = '';
            drafts.delete(app.active);
            switchTo(joinedKey);
            return;
        }
        const ordinary = !text.startsWith('/') || text.startsWith('//');
        const record = ordinary ? rememberMessage(text) : null;
        if (ordinary && !record) return;
        const frame = { t: 'say', ch: app.active, text };
        if (record && !record.legacy) frame.clientMessageId = record.id;
        const sent = sendWithFeedback(frame, 'Couldn’t send your message. Your draft is still here. Try sending it again.');
        if (sent) { input.value = ''; drafts.delete(app.active); drawMessageRecovery(); }
        else if (record) forgetSavedMessage(record);
    });
    function sendWithFeedback(frame, failure) {
        const sent = send(frame, () => toast(failure));
        // A successful retry must not dismiss a different notice or its actions.
        if (sent && toastRegion.textContent === failure) {
            clearTimeout(toastTimer);
            toastRegion.hidden = true;
            toastRegion.replaceChildren();
        }
        return sent;
    }
    $$('[data-quick-line]').forEach((b) => b.addEventListener('click', () =>
        sendWithFeedback({ t: 'say', ch: app.active, text: b.dataset.quickLine }, 'Couldn’t send that shortcut. Try it again.')));
    $$('[data-quick-me]').forEach((b) => b.addEventListener('click', () => cmd('me', [b.dataset.quickMe])));
    $$('[data-quick-cmd]').forEach((b) => b.addEventListener('click', () => {
        const name = b.dataset.quickCmd;
        if (name === 'slap') { if (app.active.startsWith('pm:')) return cmd('slap'); const c = store(app.active); const others = (c && c.names || []).filter((n) => n.nick !== app.me); const who = others.length ? pick(others) : null; return who ? personCommand(personContext(who.id, c.name, c.keepRef, who.nick), 'slap', [who.nick]) : toast('Nobody here to slap. Yet.'); }
        if (name === 'away') {
            const away = !app.away;
            const args = away ? ['grabbing', 'a', 'snack'] : [];
            const sent = sendWithFeedback({ t: 'cmd', name, args, ch: app.active }, 'Couldn’t change your away status. Try again.');
            // Only a legacy server without a self ID needs a local fallback.
            if (sent && !app.selfId) updateAway(away);
            return;
        }
        return cmd(name, []);
    }));
    $('[data-report-room]').addEventListener('click', () => {
        const channel = app.active;
        const room = app.chans.get(channel);
        if (canReportRoom(channel, room?.keepRef)) openGuestReport(roomReportTarget(channel, room.keepRef));
    });
    function leaveRoom(channel) {
        const leaving = app.chans.get(channel);
        if (!leaving || leaving.kind === 'lobby') return;
        arcadeMedia?.forgetInterruption(channel);
        // Retire local media before the relay confirms room membership changed.
        if (!gameGuest && !arcadeOnly && app.chans.has('#stalemate')) {
            switchTo('#stalemate');
            if (!guestReportDialog.open) focusChannelTab('#stalemate');
        } else {
            dismissMediaJoin();
            closeCameraGate();
            arcadeMedia?.setRoom(null);
            roomApi?.onLeave();
        }
        const instance = roomNonce(leaving.keepRef) ? leaving.keepRef : undefined;
        if (!cmd('part', [channel], channel, instance)) toast('Leaving the room was not confirmed. Try again after reconnecting.');
    }
    $('[data-leave]').addEventListener('click', () => leaveRoom(app.active));
    $('[data-pm-off]').addEventListener('change', (e) => cmd('pm', [e.target.checked ? 'off' : 'on']));
    function closeCameraGate() {
        cameraConsent = null;
        if (cameraGate.open) cameraGate.close();
    }
    function openCameraGate(room) {
        if (app.localMediaPaused || app.sharingStopped || !roomNonce(room?.keepRef) || cameraGate.open) return;
        cameraConsent = { name: room.name, instance: room.keepRef };
        $('[data-adult]').checked = false;
        $('[data-camera-room]').textContent = room.name;
        cameraGate.showModal();
    }
    $('[data-cam]').addEventListener('click', () => {
        dismissMediaJoin();
        if (app.localMediaPaused) return toast('Local media stays off while this Stop request is unresolved.');
        const c = store(app.active);
        if (!c) return;
        if (c.cameraRetiring) {
            stopLocalCamera(c.name);
            return toast('Waiting for the camera to finish stopping. Try again in a moment.');
        }
        if (c.myCam) return stopLocalCamera(c.name);
        openCameraGate(c);
    });
    $('[data-cam-yes]').addEventListener('click', () => {
        if (app.localMediaPaused || app.sharingStopped || !cameraGate.open) return;
        const room = store(app.active);
        if (!cameraConsent || room?.name !== cameraConsent.name || room.keepRef !== cameraConsent.instance || connectionState !== 'connected') {
            closeCameraGate();
            return toast('The camera room changed. Choose the current room again.');
        }
        if (!$('[data-adult]').checked) return toast('Tick the 18+ box first.');
        startRoomCamera(room);
        closeCameraGate();
    });
    $('[data-cam-no]').addEventListener('click', closeCameraGate);
    $('[data-jam-help]').addEventListener('toggle', (e) => {
        const help = e.currentTarget, panel = $('[data-jam]');
        if (!help.open || panel.hidden || !currentJam()) return;
        // Reveal the first steps immediately, including while a toast uses
        // workspace height. Keep native keyboard focus on the summary.
        panel.scrollTop += help.getBoundingClientRect().top - panel.getBoundingClientRect().top - 8;
    });
    $('[data-jam-form]').addEventListener('submit', (e) => {
        e.preventDefault();
        const c = currentJam(), input = $('[data-jam-link]');
        if (!c || jamContext?.room !== c || !jamContext.host || !amOp(c)) { clearPendingJamShare(); input.value = ''; return; }
        if (pendingJamShare?.requestId) return; // requestSubmit() must respect the same one-in-flight bound.
        // Copy browser invite produces one HTTPS URL. Only route that explicit
        // paste to the existing server-gated browser hook; keep complete
        // desktop invitations, including sealed replies, byte-for-byte.
        const value = input.value, web = /^https:\/\//i.test(value.trim());
        if (!value) return;
        let sharedValue = web ? value.trim() : value;
        // Match the server's URL spelling only for confirmation. This does
        // not approve an origin or rewrite an opaque desktop invitation.
        if (web) try { sharedValue = new URL(sharedValue).href; } catch { /* The server supplies the rejection. */ }
        let requestId;
        if (jamShareResultsSupported) {
            const bytes = new Uint8Array(16); crypto.getRandomValues(bytes);
            requestId = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
        }
        pendingJamShare = { room: c, context: jamContext, value, sharedValue, web, requestId, confirmed: false, deadline: Date.now() + 8000 };
        // Retain the paste until current room state confirms it. Rejection
        // leaves it editable; disconnect/room/power/Stop fences still purge it.
        const args = [web ? 'web' : 'invitation', web ? value.trim() : value];
        const sent = requestId ? send({ t: 'cmd', name: 'jamlink', args, ch: c.name, roomInstance: c.keepRef, jamRequestId: requestId }) : cmd('jamlink', args, c.name);
        if (!sent) { clearPendingJamShare(); $('[data-jam-share-status]').textContent = 'Share was not sent. Your paste is kept.'; }
        else if (requestId && pendingJamShare?.requestId === requestId) waitForJamShare(pendingJamShare);
    });
    $('[data-jam-copy]').addEventListener('click', async () => {
        const c = currentJam(), context = jamContext;
        const link = context?.room === c && context.invitation;
        if (!link) return;
        const attempt = ++webJamCopyAttempt;
        const isCurrent = () => attempt === webJamCopyAttempt && jamContext === context && currentJam() === c;
        try {
            await navigator.clipboard.writeText(link);
            if (isCurrent()) toast('Invite copied. Open WebJam, choose Join, and paste it there.');
        } catch (_) {
            // Clipboard access is unavailable in some embedded browsers. Keep the
            // invitation in this room only; never place its bearer in storage.
            if (!isCurrent()) return;
            $('[data-jam-copy-fallback]').hidden = false;
            const input = $('[data-jam-copy-value]');
            input.value = link; input.focus(); input.select();
        }
    });
    $('[data-jam-invite-copy]').addEventListener('click', async () => {
        const c = currentJam(), context = jamContext;
        const link = context?.room === c && browserInviteLink(context);
        if (!link) return;
        const attempt = ++webJamCopyAttempt;
        const isCurrent = () => attempt === webJamCopyAttempt && jamContext === context && currentJam() === c;
        try {
            await navigator.clipboard.writeText(link);
            if (isCurrent()) toast('Browser invite link copied. Send it to your bandmate.');
        } catch (_) {
            if (!isCurrent()) return;
            $('[data-jam-invite-copy-fallback]').hidden = false;
            const input = $('[data-jam-invite-copy-value]');
            input.value = link; input.focus(); input.select();
        }
    });
    $('[data-jam-invite-qr-toggle]').addEventListener('click', () => {
        const c = currentJam(), context = jamContext;
        const link = context?.room === c && browserInviteLink(context);
        if (!link) return;
        const panel = $('[data-jam-invite-qr-panel]');
        const open = panel.hidden;
        panel.hidden = !open;
        const toggle = $('[data-jam-invite-qr-toggle]');
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        toggle.textContent = open ? 'Hide QR code' : 'Show QR code';
        if (open) {
            drawJamInviteQr(link);
            // Reveal the complete code inside this pane, without scrolling
            // the page or moving the message composer off screen.
            const scroller = $('[data-jam]');
            const bounds = scroller.getBoundingClientRect();
            const bottom = bounds.top + scroller.clientTop + scroller.clientHeight;
            const code = $('[data-jam-invite-qr]').getBoundingClientRect();
            scroller.scrollTop += Math.max(0, code.bottom - bottom + 1);
        } else clearJamInviteQr();
    });

    const sectionButtons = $$('.phonetabs [data-show]');
    function show(pane) {
        if (arcadeOnly && pane === 'rooms') pane = 'chat';
        if (pane !== 'chat') closeSoloPicker();
        document.body.dataset.show = pane;
        sectionButtons.forEach((b) => (b.dataset.show === pane ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
        reflectFullscreen();
    }
    function showRoomChoices(preferred = null) {
        show('rooms');
        const roomsPane = $('#rooms-pane');
        roomsPane.scrollTop = 0;
        const target = preferred?.getClientRects().length ? preferred : $('.start-heading', roomsPane);
        target.focus({ preventScroll: true });
        const bounds = target.getBoundingClientRect();
        if (bounds.top < 0 || bounds.bottom > innerHeight) {
            target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
    }
    function showPeople() {
        show('people');
        $('[data-people-title]').focus();
    }
    sectionButtons.forEach((button) => button.addEventListener('click', () => {
        const pane = button.dataset.show;
        if (pane === 'rooms') return showRoomChoices();
        if (pane === 'people') return showPeople();
        show(pane);
        if (pane === 'chat') {
            const activityView = $('#chat-pane').dataset.activityView;
            if (activityView === 'chat') roomChatToggle.click();
            else if (!activityView) openRoomChat();
            focusChannelTab(app.active, { preventScroll: false });
        }
    }));
    $('[data-channel-roster-open]').addEventListener('click', showPeople);
    function browseOpenRooms() {
        show('rooms');
        $('[data-room-filter]').value = 'active';
        $('[data-room-search]').value = '';
        drawRooms();
        $('[data-room-directory-title]').focus();
    }
    $('[data-lobby-rooms]').addEventListener('click', browseOpenRooms);
    $('[data-room-browse]').addEventListener('click', browseOpenRooms);
    for (const button of $$('.startroom, [data-room-start-shortcut]')) {
        button.addEventListener('click', () => showRoomChoices());
    }
    show('chat');

    let toastTimer, toastDuration = 4000;
    const toastRegion = $('[data-toast]');
    if (gameGuest) {
        $('[data-gate]').hidden = true;
        $('[data-game-guest-exit-retry]').addEventListener('click', () => void closeGameGuestAccess());
        if (guestInvitationChanged) {
            $('[data-game-guest-connecting]').hidden = false;
            gateStatus('This browser accepted a different invitation. Ask your host for a new invitation for this game.');
        } else if (gameGuestExit) leaveGameGuest(gameGuestExit);
        else {
            $('[data-game-guest-connecting]').hidden = false;
            const cancel = $('[data-game-guest-cancel]');
            cancel.hidden = false;
            cancel.addEventListener('click', () => {
                if (!gameGuestSeated && !sessionEnded) leaveGameGuest('canceled');
            });
            $('[data-game-guest-retry]').addEventListener('click', () => {
                if (gameGuestReloadOffered) {
                    $('[data-game-guest-retry]').disabled = true;
                    gateStatus('Reloading the game…');
                    location.reload();
                } else void connect('');
            });
            void connect('');
        }
    }
    if (betaShell && !gameGuest && document.body.hasAttribute('data-webjam-return')) {
        const savedRoom = readGameReturn();
        if (savedRoom && jamRoomName(savedRoom.room)) {
            webJamReturn = savedRoom;
            if (nickInput.value.trim()) $('[data-enter]').click();
        }
    }
    function scheduleToastDismiss() {
        clearTimeout(toastTimer);
        if (toastRegion.hidden || toastRegion.contains(document.activeElement)) return;
        toastTimer = setTimeout(() => {
            if (!toastRegion.contains(document.activeElement)) toastRegion.hidden = true;
        }, toastDuration);
    }
    toastRegion.addEventListener('focusin', () => clearTimeout(toastTimer));
    toastRegion.addEventListener('focusout', () => queueMicrotask(scheduleToastDismiss));
    function toast(text, actions = []) {
        const t = $('[data-toast]');
        t.replaceChildren(text);
        for (const [label, fn] of actions) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn--small'; b.textContent = label; b.addEventListener('click', () => { fn(); t.hidden = true; }); t.append(' ', b); }
        t.hidden = false;
        toastDuration = actions.length ? 12000 : 4000;
        scheduleToastDismiss();
    }
})();
