const requestErrors = { 403: 'room', 404: 'disabled', 429: 'rate-limited' };
const socketErrors = { 4403: 'room', 4409: 'replaced', 4429: 'rate-limited' };
const RECONNECT_CAP = 10_000;
const SYNC_TIMEOUT = 8000;

export const matchConnectionErrors = Object.freeze({
    'sign-in': 'Sign in to the private beta again, then return to this room.',
    'hangout-session': 'Your Hang Out session ended. Reload this page to rejoin.',
    'invite-session': 'Your Game Night session ended. Reopen the invitation that brought you here.',
    'replaced': 'This match is open in another tab. Continue there, or reload to play here.',
    'room': 'Return to your Game Night room and try again.',
    'disabled': 'This game is unavailable in this room right now.',
    'rate-limited': 'This match reached a connection or activity limit. Try again later.'
});

// Shown in place of "Waiting for the host" when the table has a game this person cannot see.
export const matchHiddenText = 'A game is under way at this table. You can’t see it right now.';

// A guest opened an invite for a different table. This is not a hidden game.
export const matchUnavailableText = 'This table isn\'t available from this invite. Ask the host for a fresh link.';

export function canReplayWithComputers(model) {
    return model?.mode === 'flex' && !!model.seat && model.occupied?.length === 1 && model.occupied[0] === model.seat;
}

function revealMatchResult(panel, status, focusResult) {
    const document = panel.ownerDocument;
    const surface = panel.closest('[data-game-night]');
    if (!surface || !panel.open || !surface.closest('#chat-pane[data-activity-view="stage"]') ||
        !status.getClientRects().length || document.querySelector('dialog[open]')) return;
    surface.scrollTop += status.getBoundingClientRect().top - surface.getBoundingClientRect().top - 8;
    if (focusResult) status.focus({ preventScroll: true });
}

// A match connection can be replaced without changing room, chat or call.
export function createGameNightMatchClient({
    panel, resultStatus, setupStatus = resultStatus, resultParticipant = seat => seat, prefix, onStatus, onState, onError, onMatch, onRematch
}) {
    let shownMatch = null, rematchTimer, setupTrigger;
    if (resultStatus) resultStatus.tabIndex = -1;
    if (setupStatus && setupStatus !== resultStatus) setupStatus.tabIndex = -1;
    const queueNotice = panel?.querySelector('[data-next-game]');
    const legacyQueueText = queueNotice?.textContent;
    let queueButton;
    if (queueNotice) {
        queueNotice.setAttribute('role', 'status');
        queueButton = panel.ownerDocument.createElement('button');
        queueButton.type = 'button';
        queueButton.className = 'btn btn--small btn--ghost';
        queueButton.textContent = 'Join next game';
        queueButton.hidden = true;
        queueNotice.after(queueButton);
        queueButton.addEventListener('click', () => {
            if (!queueButton.hidden && shownMatch) send({ action: queueButton.dataset.action, id: shownMatch });
        });
    }
    const entry = window.HangoutBootstrap;
    const tableId = entry?.gameGuest?.tableId;
    const sessionError = entry?.gameGuest ? 'invite-session' : entry?.openDemo ? 'hangout-session' : 'sign-in';
    const passKey = tableId ? 'gn:pass:' + tableId : null;
    const guestQuery = new URLSearchParams(location.search).get('game-guest') === '1'
        ? '?game-guest=1' + (tableId ? '&table=' + tableId : '') : '';
    let scope, socket, controller, reconnectTimer, joinTimer, claimTimer, generation = 0, failures = 0, ready = false;
    let pausedForNetwork = false, terminalError = false, lastSeq = 0, matchOpen = false, matchUnavailable = false;
    // Fresh scopes and confirmed table state allow one attempt despite an offline browser hint.
    let mayTryWithoutOnlineHint = false;
    let rejectedPass, skipCachedPass = false, syncTimer, synced = false;
    // Lobby loss can temporarily refuse a ticket for an established table.
    let tableSeen = false;
    let hiddenAt, pongTimer, pingNonce = 0, supportsPing = false, waitingForPage = false;
    let playing = false, wakeLock, pendingWakeLock = false, retryWakeLock = false;
    async function updateWakeLock() {
        if (!playing || document.hidden) {
            const prior = wakeLock;
            wakeLock = null;
            if (prior) await prior.release().catch(() => {});
            return;
        }
        if (!navigator.wakeLock || wakeLock || pendingWakeLock) return;
        pendingWakeLock = true;
        try {
            const requested = await navigator.wakeLock.request('screen');
            if (!playing || document.hidden) await requested.release();
            else if (!requested.released) {
                wakeLock = requested;
                requested.addEventListener('release', () => {
                    if (wakeLock === requested) wakeLock = null;
                }, { once: true });
            }
        } catch { /* The browser can deny or lack screen wake locks. */ }
        finally {
            pendingWakeLock = false;
            if (retryWakeLock) {
                retryWakeLock = false;
                void updateWakeLock();
            }
        }
    }
    function setPlaying(active) {
        playing = active;
        void updateWakeLock();
    }
    function clearSyncTimer() {
        clearTimeout(syncTimer);
        syncTimer = undefined;
    }
    function reset(reconnecting = false, failed = false) {
        generation++;
        waitingForPage = false;
        setupTrigger = null;
        onMatch?.(scope, undefined, undefined, reconnecting, undefined, failed);
        clearTimeout(reconnectTimer);
        clearTimeout(joinTimer);
        clearSyncTimer();
        clearTimeout(claimTimer);
        clearTimeout(pongTimer);
        clearTimeout(rematchTimer);
        controller?.abort();
        controller = null;
        const prior = socket;
        socket = null;
        if (prior && prior.readyState < WebSocket.CLOSING) prior.close(1000);
        if (queueButton) queueButton.hidden = true;
        resultStatus?.removeAttribute('data-arcade-result');
        resultStatus?.removeAttribute('data-arcade-outcome');
        ready = false;
        synced = false;
        supportsPing = false;
    }
    function stop() {
        reset();
        scope = null;
        pausedForNetwork = false;
        mayTryWithoutOnlineHint = false;
        skipCachedPass = false;
        hiddenAt = undefined;
        tableSeen = false;
        setPlaying(false);
    }
    function send(frame) {
        if (!ready || socket?.readyState !== WebSocket.OPEN) return false;
        try {
            socket.send(JSON.stringify({ version: 1, ...frame }));
            // Invite acceptance can join automatically without activating a table button.
            const setupAction = frame.action === 'open' || (frame.action === 'join' && frame.seat !== 'next');
            if (setupAction && setupStatus && panel) {
                const active = panel.ownerDocument.activeElement;
                if (panel.contains(active) && active.matches('button:focus-visible')) setupTrigger = active;
            }
            // A phone can change networks without closing its old socket. Keep
            // the first unanswered state request's deadline even if polls continue.
            if (frame.action === 'sync' && synced && syncTimer === undefined) {
                const attempt = generation;
                syncTimer = setTimeout(() => retry(attempt), SYNC_TIMEOUT);
            }
            return true;
        }
        catch { socket.close(1000); return false; }
    }
    function retry(attempt, reason) {
        if (attempt !== generation || !scope) return;
        if (tableSeen && reason === 'room') reason = undefined;
        if (!reason && navigator.onLine === false && !mayTryWithoutOnlineHint) return pauseForNetwork();
        if (reason) {
            reset(false, true);
            terminalError = true;
            setPlaying(false);
            onStatus('unavailable', reason);
            return;
        }
        // An ordinary drop is never final: keep trying while the page is on screen.
        reset(true);
        onStatus('reconnecting');
        if (document.hidden) { waitingForPage = true; return; }
        const wait = Math.min(RECONNECT_CAP, 400 * 2 ** failures * (0.75 + Math.random() / 2));
        failures = Math.min(failures + 1, 8);
        reconnectTimer = setTimeout(connect, wait);
    }
    async function connect() {
        if (!scope || controller || socket) return;
        // Match retries can beat lobby re-entry on a network change.
        if (scope.isCurrent?.() === false) return retry(generation);
        if (navigator.onLine === false && !mayTryWithoutOnlineHint) return pauseForNetwork();
        mayTryWithoutOnlineHint = false;
        const attempt = ++generation;
        const request = new AbortController();
        controller = request;
        onStatus(failures ? 'reconnecting' : 'connecting');
        joinTimer = setTimeout(() => retry(attempt), 8000);
        try {
            const response = await fetch(prefix + '-ticket' + guestQuery, {
                method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ actor: scope.actor, room: scope.room, ref: scope.ref }), signal: request.signal
            });
            if (attempt !== generation) return;
            if (!response.ok) {
                retry(attempt, response.status === 401 ? sessionError : requestErrors[response.status]);
                return;
            }
            const grant = await response.json();
            if (attempt !== generation) return;
            if (scope.isCurrent?.() === false) return retry(attempt);
            if (!/^m[a-f0-9]{32}$/.test(grant.ticket) || grant.protocol !== 'game-night.v1') throw Error('Invalid match grant');
            const url = new URL(prefix + '-match' + guestQuery, location.href);
            url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
            const connection = new WebSocket(url, [grant.protocol, grant.ticket]);
            socket = connection;
            let stateFrameType, offeredPass;
            connection.addEventListener('close', event => {
                if (attempt !== generation) return;
                if (offeredPass && event.code === 4403 && event.reason === 'table pass unavailable') {
                    // The match ticket already authenticated the cookie. Reconnect without the rejected
                    // local hint, keeping any newer pass installed by another tab.
                    rejectedPass = offeredPass;
                    try {
                        if (localStorage.getItem(passKey) === offeredPass) localStorage.removeItem(passKey);
                    } catch { /* Ignore the rejected pass in memory if storage is unavailable. */ }
                    // This server response permits one retry without a pass even if the browser reports offline.
                    skipCachedPass = true;
                    mayTryWithoutOnlineHint = true;
                    return retry(attempt);
                }
                retry(attempt, socketErrors[event.code]);
            });
            connection.addEventListener('message', event => {
                if (attempt !== generation) return;
                let frame;
                try { frame = JSON.parse(event.data); } catch { return; }
                if (frame?.t === 'match-ready' && frame.version === 1) {
                    if (stateFrameType) return;
                    stateFrameType = frame.snapshots === true ? 'snapshot' : 'match-state';
                    supportsPing = frame.ping === true;
                    ready = true;
                    if (stateFrameType === 'snapshot' && passKey && !skipCachedPass) {
                        try {
                            const saved = localStorage.getItem(passKey);
                            if (saved && saved !== rejectedPass) offeredPass = saved;
                        } catch { /* The session cookie can still admit this guest. */ }
                    }
                    send(stateFrameType === 'snapshot'
                        ? { t: 'hello', lastSeq, ...(offeredPass ? { pass: offeredPass } : {}) } : { action: 'sync' });
                } else if (stateFrameType && frame?.t === stateFrameType && frame.version === 1 && frame.room === scope.room) {
                    lastSeq = Number.isSafeInteger(frame.seq) ? frame.seq : 0;
                    synced = true;
                    skipCachedPass = false;
                    mayTryWithoutOnlineHint = true;
                    clearSyncTimer();
                    clearTimeout(joinTimer);
                    failures = 0;
                    clearTimeout(claimTimer);
                    const wait = frame.state?.pendingGuestMs;
                    if (Number.isInteger(wait) && wait > 0 && wait <= 60000) {
                        claimTimer = setTimeout(() => send({ action: 'sync' }), wait);
                    }
                    const match = frame.state?.match;
                    let resultFocus;
                    if (resultStatus && playing && match?.result && frame.state.seat && shownMatch === frame.state.id) {
                        const { activeElement, body } = panel.ownerDocument;
                        if (panel.contains(activeElement)) resultFocus = 'game';
                        else if (activeElement === body) resultFocus = 'body';
                    }
                    shownMatch = frame.state?.id ?? frame.currentMatchId ?? null;
                    clearTimeout(rematchTimer);
                    // playing/finished: a game is open but hidden. unavailable: wrong-table invite.
                    matchUnavailable = !frame.state && frame.phase === 'unavailable';
                    matchOpen = !frame.state && (frame.phase === 'playing' || frame.phase === 'finished');
                    if (frame.state || frame.phase === 'lobby' || frame.canOpen) tableSeen = true;
                    setPlaying(!!match && !!frame.state.seat && frame.phase !== 'finished' && !match.result);
                    if (queueButton) {
                        const canCancel = frame.state?.canCancelQueue === true;
                        queueButton.hidden = !canCancel && !frame.state?.canQueue;
                        queueButton.dataset.action = canCancel ? 'cancel-next' : 'queue-next';
                        const label = canCancel ? 'Leave waitlist' : 'Join next game';
                        if (queueButton.textContent !== label) queueButton.textContent = label;
                        const text = frame.state?.mode === 'flex' ? 'You’re in line for the next game.' : legacyQueueText;
                        if (queueNotice.textContent !== text) queueNotice.textContent = text;
                    }
                    onState(frame);
                    if (attempt === generation) {
                        if (resultStatus) {
                            resultStatus.toggleAttribute('data-arcade-result', !!match?.result);
                            const winner = match?.result?.winner, seat = frame.state?.seat;
                            const tone = winner === null ? 'draw'
                                : winner !== undefined && seat ? winner === resultParticipant(seat) ? 'win' : 'loss' : '';
                            if (tone) {
                                if (resultStatus.dataset.arcadeOutcome !== tone) resultStatus.dataset.arcadeOutcome = tone;
                            } else resultStatus.removeAttribute('data-arcade-outcome');
                        }
                        if (resultFocus) revealMatchResult(panel, resultStatus, resultFocus === 'game');
                        if (setupTrigger && frame.state?.seat) {
                            const trigger = setupTrigger;
                            setupTrigger = null;
                            const { activeElement, body } = panel.ownerDocument;
                            // Draw can hide the trigger or reuse it as a different action.
                            if ((activeElement === body || activeElement === trigger) &&
                                panel.open && panel.closest('#chat-pane:not([data-activity-view="chat"], [data-activity-view="video"])') &&
                                setupStatus.getClientRects().length && !panel.ownerDocument.querySelector('dialog[open]')) {
                                setupStatus.focus({ preventScroll: true });
                            }
                        }
                        onMatch?.(scope, frame.state, send, false, stateFrameType === 'snapshot' ? frame : undefined);
                    }
                } else if (stateFrameType && frame?.t === 'rematch' && typeof frame.matchId === 'string'
                    && /^[a-zA-Z0-9-]{5,80}$/.test(frame.matchId) && frame.matchId !== shownMatch) {
                    // The new board normally follows at once. If it does not, ask for it.
                    onRematch?.(frame.matchId);
                    clearTimeout(rematchTimer);
                    rematchTimer = setTimeout(() => send({ action: 'sync' }), 1500);
                } else if (frame?.t === 'pong' && frame.nonce === pingNonce) clearTimeout(pongTimer);
                else if (frame?.t === 'match-error') {
                    setupTrigger = null;
                    clearSyncTimer();
                    onError(frame.reason);
                }
            });
        } catch {
            retry(attempt);
        } finally {
            if (controller === request) controller = null;
        }
    }
    function pauseForNetwork() {
        mayTryWithoutOnlineHint = false;
        if (!scope || terminalError || pausedForNetwork) return;
        pausedForNetwork = true;
        reset(true);
        onStatus('reconnecting');
    }
    function reconnect() {
        if (!scope || terminalError || controller || (socket && !ready)) return;
        // A suspended page can miss the online event even when the network has returned.
        if (pausedForNetwork && navigator.onLine === false) return;
        pausedForNetwork = false;
        failures = 1;
        reset(true);
        void connect();
    }
    window.addEventListener('offline', pauseForNetwork);
    window.addEventListener('online', () => {
        if (pausedForNetwork) reconnect();
    });
    window.addEventListener('pageshow', event => {
        if (event.persisted) reconnect();
    });
    document.addEventListener('visibilitychange', () => {
        if (pendingWakeLock && !document.hidden) retryWakeLock = true;
        void updateWakeLock();
        if (document.hidden) { hiddenAt = Date.now(); return; }
        const away = hiddenAt === undefined ? 0 : Date.now() - hiddenAt;
        hiddenAt = undefined;
        // A drop while the page was hidden waited here instead of spending retries.
        if (waitingForPage || pausedForNetwork) return reconnect();
        if (!scope || away <= 5000 || terminalError || controller || !ready && socket) return;
        clearTimeout(pongTimer);
        if (!supportsPing || !send({ action: 'ping', nonce: ++pingNonce })) return reconnect();
        pongTimer = setTimeout(reconnect, 1500);
    });
    return {
        start(next) {
            const freshScope = !scope || scope.room !== next?.room || scope.ref !== next?.ref || scope.actor !== next?.actor;
            const mayTry = freshScope || mayTryWithoutOnlineHint;
            stop();
            scope = next;
            mayTryWithoutOnlineHint = mayTry;
            terminalError = false;
            failures = 0;
            lastSeq = 0;
            matchOpen = false;
            matchUnavailable = false;
            shownMatch = null;
            void connect();
        },
        stop,
        matchOpen: () => matchOpen,
        matchUnavailable: () => matchUnavailable,
        sync: () => send({ action: 'sync' }),
        send
    };
}
