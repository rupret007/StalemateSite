import { openGameNightPeer } from './game-night-peer.mjs';

const protocol = 'game-night-media.v1';
const off = () => ({ audio: false, video: false });
const types = ['audio', 'video'];
const directIce = [{ urls: 'stun:stun.cloudflare.com:3478' }];
const device = { audio: 'microphone', video: 'camera' };
const reportMarkup = `
    <h3 id="call-report-title">Report call participant</h3>
    <p data-call-report-target></p>
    <p>Community staff receive the participant’s name, the room reference and your description. Calls are unrecorded.</p>
    <form>
        <label>What happened?
            <textarea name="reason" rows="4" maxlength="380" required data-call-report-reason></textarea>
        </label>
        <label class="call-report-consent"><input type="checkbox" required data-call-report-consent> Share these details with community staff</label>
        <p role="status" data-call-report-status></p>
        <div class="sheet-buttons">
            <button class="btn" type="submit" data-call-report-send>Send report</button>
            <button class="btn btn--ghost" type="button" data-call-report-close>Cancel</button>
        </div>
    </form>`;

export function mountGameNightCall(container, toggle, { quickMic, jamTalk, jamPlay, jamSendOnly, dismissMediaJoin, personActions, entryNotice, reopenMediaJoin }) {
    const document = container.ownerDocument;
    const $ = selector => container.querySelector(selector);
    const join = $('[data-call-join]'), leave = $('[data-call-leave]');
    const hide = $('[data-call-hide]'), stage = container.closest('[data-game-night]');
    const status = $('[data-call-status]'), peersHost = $('[data-call-peers]');
    const selfView = $('[data-call-self]'), selfVideo = selfView.querySelector('video');
    selfVideo.muted = true;
    const selfPresentation = window.LobbyCamera?.attach(selfVideo);
    const adult = $('[data-call-adult]'), cameraPolicy = $('[data-call-policy]');
    const buttons = { audio: $('[data-call-mic]'), video: $('[data-call-camera]') };
    const report = document.createElement('dialog');
    report.className = 'sheet';
    report.setAttribute('aria-labelledby', 'call-report-title');
    report.innerHTML = reportMarkup;
    document.body.append(report);
    const reportForm = report.querySelector('form');
    const reportReason = report.querySelector('[data-call-report-reason]'), reportConsent = report.querySelector('[data-call-report-consent]');
    const reportStatus = report.querySelector('[data-call-report-status]'), reportSend = report.querySelector('[data-call-report-send]');
    const reportClose = report.querySelector('[data-call-report-close]');
    const recent = document.createElement('details'), recentTitle = document.createElement('summary');
    const recentList = document.createElement('ul');
    recent.className = 'game-call-recent';
    recentList.className = 'game-call-peers';
    recentTitle.textContent = 'Report a recent call participant';
    recent.hidden = true;
    recent.append(recentTitle, recentList);
    peersHost.after(recent);
    const peers = new Map(), tracks = new Map(), awaitingMute = new Set();
    let scope = null, socket = null, request = null, timer, joined = false;
    let relayAvailable = false, relayTimer = null, iceServers = directIce;
    let reportsAvailable = false, reportDraft = null, reportTimer = null;
    let recentSignature = '';
    let allowed = off(), canUseCamera = false, canManageCamera = false, pending = null;
    const supported = !!(navigator.mediaDevices?.getUserMedia && window.RTCPeerConnection);
    let notice = '', entry = null, interruptedCall = null;
    let previousView = null;
    // The phone can send speech while the musician listens on another device.
    // This is a local playback choice, never a change to anyone else's mix.
    let micOnly = false;
    const quietPeers = new Set();
    const micOnlyNote = $('[data-mic-only-note]');

    const callWasInterrupted = () => !!scope && interruptedCall?.room === scope.room && interruptedCall?.ref === scope.ref;
    const resumeMicOnly = () => callWasInterrupted() && interruptedCall.micOnly && scope.jamTalk && !scope.listenOnly;
    function markInterrupted() {
        if (joined && scope) interruptedCall = { room: scope.room, ref: scope.ref, micOnly, quiet: [...quietPeers] };
    }
    const blockedAudio = () => [...peers.values()].filter(peer => !peer.audio.muted && peer.needsPlayback);
    function draw() {
        const connectionFailed = joined && [...peers.values()].some(peer => peer.connectionFailed);
        const waitingForDevices = joined && entry && !entry.ready;
        const listening = scope?.listenOnly;
        const resumeLabel = resumeMicOnly() ? 'Rejoin mic only' : '';
        const busy = !!request || !!socket;
        toggle.hidden = !scope || (listening && !busy && !joined && container.hidden);
        if (micOnlyNote) micOnlyNote.hidden = !micOnly;
        if (jamSendOnly) jamSendOnly.hidden = !scope?.jamTalk || !supported || listening || joined || busy;
        if (jamPlay) {
            const retryFocused = container.ownerDocument.activeElement === jamPlay;
            jamPlay.hidden = !listening || !blockedAudio().length;
            if (retryFocused && jamPlay.hidden && listening && joined) jamTalk.focus({ preventScroll: true });
        }
        if (jamTalk) {
            jamTalk.hidden = !scope?.jamTalk || !supported;
            jamTalk.disabled = busy && !joined;
            jamTalk.textContent = joined ? (listening ? 'Stop hearing talk' : 'Talk controls')
                : busy ? 'Joining talk…' : listening ? 'Hear room talk' : resumeLabel || 'Join talk muted';
        }
        toggle.textContent = blockedAudio().length ? 'Play audio' : connectionFailed ? 'Call issue'
            : joined ? (listening ? 'Talk controls' : micOnly ? 'Mic only' : 'Call joined') : entry ? 'Joining audio…' : resumeLabel || (callWasInterrupted() ? 'Rejoin call' : 'Room call');
        toggle.setAttribute('aria-expanded', String(!container.hidden));
        status.textContent = connectionFailed ? 'A call connection failed. Leave and rejoin the call to try again.'
            : notice || (waitingForDevices ? 'Starting selected devices…' : joined ? (listening ? 'Listening only. Your mic stays with music.' : 'You’re in the call.') : 'Your mic and camera start off.');
        const selfTrack = scope?.hangOut ? tracks.get('video') || null : null;
        selfView.hidden = !selfTrack;
        if ((selfVideo.srcObject?.getVideoTracks()[0] || null) !== selfTrack) {
            selfPresentation?.reset();
            selfVideo.srcObject = selfTrack ? new MediaStream([selfTrack]) : null;
        }
        join.textContent = resumeLabel || 'Join call';
        join.hidden = joined;
        join.disabled = !!request || !!socket || !supported;
        leave.hidden = !joined && !request && !socket;
        cameraPolicy.hidden = !joined || !canManageCamera;
        adult.closest('label').hidden = !joined || !canUseCamera || !!tracks.get('video');
        for (const kind of types) {
            const live = !!tracks.get(kind);
            const button = buttons[kind];
            button.hidden = !!listening || !joined || kind === 'video' && !canUseCamera;
            button.disabled = !live && (!!pending || waitingForDevices || kind === 'video' && !adult.checked);
            button.setAttribute('aria-pressed', String(live));
            button.textContent = live ? (kind === 'audio' ? 'Mute mic' : 'Turn camera off')
                : pending?.kind === kind ? 'Starting…' : (kind === 'audio' ? 'Unmute mic' : 'Turn camera on');
        }
        if (quickMic) {
            quickMic.hidden = !!listening || !joined || !container.hidden;
            quickMic.disabled = buttons.audio.disabled;
            quickMic.textContent = buttons.audio.textContent;
        }
    }

    function send(action, details) {
        if (socket?.readyState !== WebSocket.OPEN) return false;
        try { socket.send(JSON.stringify({ version: 1, action, ...details })); return true; }
        catch { return false; }
    }

    function detachTrack(kind) {
        tracks.get(kind)?.stop();
        tracks.delete(kind);
        for (const peer of peers.values()) peer.link.setTrack(kind, null);
    }

    function closePeer(id) {
        const peer = peers.get(id);
        if (!peer) return;
        peers.delete(id);
        peer.link.close();
        clearTimeout(peer.audioTimer);
        clearTimeout(peer.videoTimer);
        peer.presentation?.reset();
        for (const media of [peer.audio, peer.video]) media.srcObject = null;
        peer.row.remove();
    }

    function cancelPendingTrack() {
        if (!pending) return;
        clearTimeout(pending.timer);
        pending.track?.stop();
        pending = null;
    }

    function entryTracks(selection, captured) {
        if (!selection.cameraRevoked) return captured;
        return captured.filter(track => {
            if (track.kind !== 'video') return true;
            track.stop();
            return false;
        });
    }

    function stop(message = '') {
        clearTimeout(timer);
        clearTimeout(relayTimer);
        clearTimeout(reportTimer);
        relayTimer = null;
        relayAvailable = false;
        iceServers = directIce;
        cancelPendingTrack();
        if (scope?.listenOnly && container.hidden && message && (request || socket)) entryNotice(message);
        if (entry) {
            for (const track of entry.tracks) track.stop();
            if (message && !joined) entryNotice(message);
            entry = null;
        }
        request?.abort(); request = null;
        const prior = socket;
        socket = null;
        const unconfirmedReport = !!reportDraft?.attempt;
        if (prior && prior.readyState < WebSocket.CLOSING) prior.close(1000);
        for (const id of peers.keys()) closePeer(id);
        for (const kind of types) detachTrack(kind);
        allowed = off();
        awaitingMute.clear();
        adult.checked = false;
        micOnly = false;
        canUseCamera = canManageCamera = joined = false;
        reportsAvailable = false;
        drawRecentReports([]);
        notice = unconfirmedReport && message ? message + ' Report delivery was unconfirmed.' : message;
        draw();
        if (report.open) closeReport();
    }

    function drawReport(waiting) {
        reportReason.disabled = reportConsent.disabled = reportClose.disabled = waiting;
        reportSend.disabled = waiting || !reportConsent.checked;
    }

    function openReport(id, nick, opener) {
        if (!joined || !reportsAvailable || report.open) return;
        reportDraft = { id, opener, attempt: null, waiting: false };
        reportForm.reset();
        report.querySelector('[data-call-report-target]').textContent = nick;
        reportStatus.textContent = '';
        drawReport(false);
        report.showModal();
        reportReason.focus();
    }

    function closeReport() {
        clearTimeout(reportTimer);
        const opener = reportDraft?.opener;
        reportDraft = null;
        report.close();
        reportForm.reset();
        reportStatus.textContent = '';
        if (!scope) return;
        const target = opener?.isConnected && opener.getClientRects().length && !container.hidden && joined ? opener : toggle;
        target.focus({ preventScroll: true });
    }

    function drawRecentReports(people) {
        const signature = JSON.stringify(people);
        if (signature === recentSignature) return;
        recentSignature = signature;
        recent.hidden = people.length === 0;
        if (recent.hidden) recent.open = false;
        recentList.replaceChildren(...people.map(({ id, nick }) => {
            const row = document.createElement('li'), flag = document.createElement('button');
            flag.type = 'button';
            flag.className = 'btn btn--small btn--ghost';
            flag.textContent = 'Report ' + nick;
            flag.addEventListener('click', () => openReport(id, nick, flag));
            row.append(flag);
            return row;
        }));
    }

    function finishReportWait(message) {
        clearTimeout(reportTimer);
        reportDraft.waiting = false;
        reportStatus.textContent = message;
        drawReport(false);
    }

    function receiveReport(frame) {
        const attempt = reportDraft?.attempt;
        if (!report.open || !attempt || attempt.request !== frame.request || attempt.reason !== reportReason.value.trim()) return;
        if (frame.status === 'queued') {
            closeReport();
            notice = 'Queued for review when a moderator is available.';
            draw();
            return;
        }
        const messages = {
            invalid: 'Check the description and remove any invitation links or access codes.',
            limited: 'The report allowance is full. Wait before trying again.',
            conflict: 'This report conflicts with an earlier submission. Close this form and try again.',
            'peer-unavailable': 'This call participant is no longer available to report.'
        };
        finishReportWait(messages[frame.status] || 'Report delivery is unconfirmed. Retry the same details to check.');
    }

    reportForm.addEventListener('submit', event => {
        event.preventDefault();
        if (!reportDraft || reportDraft.waiting || !joined || !reportsAvailable || !reportConsent.checked) return;
        const reason = reportReason.value.trim();
        if (!reason) {
            reportStatus.textContent = 'Describe what happened.';
            reportReason.focus();
            return;
        }
        if (reportDraft.attempt?.reason !== reason) {
            const bytes = crypto.getRandomValues(new Uint8Array(18));
            const request = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_');
            reportDraft.attempt = { request, reason };
        }
        if (!send('report', { target: reportDraft.id, ...reportDraft.attempt, consent: true })) {
            finishReportWait('Call disconnected. Report delivery is unconfirmed.');
            return;
        }
        reportDraft.waiting = true;
        drawReport(true);
        reportStatus.textContent = 'Waiting for confirmation…';
        reportTimer = setTimeout(() => finishReportWait('Report delivery is unconfirmed. Retry the same details to check.'), 12000);
    });
    reportConsent.addEventListener('change', () => drawReport(false));
    reportClose.addEventListener('click', closeReport);
    report.addEventListener('cancel', event => {
        event.preventDefault();
        if (!reportDraft?.waiting) closeReport();
    });

    function retryRelay(delay) {
        clearTimeout(relayTimer);
        relayTimer = setTimeout(() => {
            relayTimer = null;
            requestRelay();
        }, delay);
    }

    function requestRelay() {
        if (relayAvailable && peers.size && !relayTimer && send('relay')) retryRelay(60_000);
    }

    function changeTracks(kind, on) {
        const next = {
            audio: kind === 'audio' ? on : tracks.has('audio') || (pending?.kind === 'audio' && pending.sent === true),
            video: kind === 'video' ? on : tracks.has('video') || (adult.checked && pending?.kind === 'video' && pending.sent === true)
        };
        if (!send('tracks', { ...next, adult18: next.video && (adult.checked || !!tracks.get('video')) })) {
            markInterrupted();
            stop('Call disconnected. Join again when you’re ready.');
            return false;
        }
        return true;
    }

    function disable(kind) {
        // Muting the mic leaves an independent camera request active while consent remains.
        if (pending?.kind === kind || (pending?.kind === 'video' && !adult.checked)) cancelPendingTrack();
        detachTrack(kind);
        if (allowed[kind]) awaitingMute.add(kind);
        changeTracks(kind, false);
        draw();
    }

    function attachTrack(attempt) {
        const { kind, track } = attempt;
        clearTimeout(attempt.timer);
        if (track.readyState !== 'live') {
            notice = `Your ${device[kind]} stopped.`;
            disable(kind);
            return;
        }
        pending = null;
        tracks.set(kind, track);
        for (const peer of peers.values()) peer.link.setTrack(kind, track);
        track.addEventListener('ended', () => {
            if (tracks.get(kind) !== track) return;
            notice = `Your ${device[kind]} stopped.`;
            disable(kind);
        }, { once: true });
        notice = '';
    }

    function sendTrackRequest(attempt) {
        if (!changeTracks(attempt.kind, true)) return false;
        attempt.sent = true;
        return true;
    }

    function requestTrack(attempt, track) {
        attempt.track = track;
        // Capture in the tap for Safari, but let the server confirm the old
        // mute before asking to send a new track for the same device.
        if (!awaitingMute.has(attempt.kind) && !sendTrackRequest(attempt)) return;
        attempt.timer = setTimeout(() => {
            if (pending !== attempt) return;
            notice = 'The device request timed out. Try again.';
            if (attempt.fromEntry || container.hidden) entryNotice(notice);
            disable(attempt.kind);
            applyEntryTracks();
        }, 8000);
    }

    function applyEntryTracks() {
        if (!entry || !joined || pending || !entry.ready) return;
        const track = entry.tracks[0];
        if (!track) {
            if (entry.captureFailed) {
                notice = 'Couldn’t start your selected devices. Check browser permissions and try again in call controls.';
                entryNotice(notice);
            }
            entry = null;
            return;
        }
        if (track.kind === 'video' && !canUseCamera) {
            if (entry.manageCamera && canManageCamera) {
                if (!entry.requestedCamera) entry.requestedCamera = send('camera-policy', { on: true });
                if (entry.requestedCamera) return;
            }
            track.stop();
            entry = null;
            entryNotice('Camera is off. The host can allow cameras in call controls.');
            return;
        }
        entry.tracks.shift();
        if (track.readyState !== 'live') {
            entryNotice('A selected device stopped. You can turn it back on in call controls.');
            applyEntryTracks();
            return;
        }
        pending = { kind: track.kind, fromEntry: true };
        requestTrack(pending, track);
    }

    async function capture(attempt) {
        const { kind } = attempt;
        try {
            // Safari may require capture to start in the click itself. Keep
            // the track local until the room acknowledges permission to send.
            const stream = await navigator.mediaDevices.getUserMedia(kind === 'audio'
                ? { audio: { echoCancellation: true, noiseSuppression: true }, video: false }
                : { audio: false, video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 270 }, frameRate: { ideal: 15, max: 24 } } });
            const [track] = stream.getTracks();
            if (pending !== attempt || !track || track.kind !== kind || track.readyState !== 'live') {
                for (const invalid of stream.getTracks()) invalid.stop();
                if (pending === attempt) throw Error('Device did not start');
                return;
            }
            requestTrack(attempt, track);
        } catch {
            if (pending !== attempt) return;
            cancelPendingTrack();
            notice = `Couldn’t start your ${device[kind]}. Check browser permissions and try again.`;
            if (container.hidden) entryNotice(notice);
        }
        draw();
    }

    function switchTrack(kind) {
        if (!joined || scope.listenOnly) return;
        if (tracks.has(kind)) {
            notice = '';
            disable(kind);
            return;
        }
        if (pending || entry && !entry.ready || kind === 'video' && (!canUseCamera || !adult.checked)) return;
        pending = { kind };
        notice = `Waiting for ${device[kind]} permission…`;
        void capture(pending);
        draw();
    }

    function addPeer({ id, nick }) {
        const row = document.createElement('li'), name = document.createElement('button');
        const actions = document.createElement('div'), flag = document.createElement('button');
        const video = document.createElement('video'), audio = document.createElement('audio');
        const playCamera = document.createElement('button');
        const play = document.createElement('button'), devices = document.createElement('span');
        name.type = play.type = 'button';
        name.className = play.className = 'btn btn--small btn--ghost';
        name.textContent = nick;
        name.setAttribute('aria-label', `Actions for ${nick}`);
        name.addEventListener('click', () => personActions(id));
        actions.className = 'game-call-peer-actions';
        flag.type = 'button';
        flag.className = name.className;
        flag.textContent = 'Report';
        flag.addEventListener('click', () => openReport(id, name.textContent, flag));
        const quiet = document.createElement('button');
        quiet.type = 'button';
        quiet.className = name.className;
        const updateQuiet = () => {
            quiet.textContent = quietPeers.has(id) ? 'Unmute for me' : 'Mute for me';
        };
        updateQuiet();
        quiet.addEventListener('click', () => {
            if (!quietPeers.delete(id)) quietPeers.add(id);
            updateQuiet();
            syncPeerAudio(peer);
            draw();
        });
        actions.append(name, quiet, flag);
        play.textContent = 'Play call audio';
        play.hidden = true;
        play.addEventListener('click', () => playRemoteAudio(peer, true));
        audio.autoplay = video.autoplay = video.playsInline = true;
        video.defaultMuted = true;
        audio.muted = video.muted = true;
        audio.addEventListener('pause', () => {
            if (audio.srcObject && audio.paused) drawAudioRetry(peer, true);
        });
        audio.addEventListener('playing', () => drawAudioRetry(peer, false));
        video.addEventListener('loadedmetadata', () => playRemoteVideo(peer));
        video.addEventListener('playing', () => {
            if (hasFrame(video)) syncCameraRetry(peer);
        });
        video.addEventListener('resize', () => {
            if (!video.paused && hasFrame(video)) syncCameraRetry(peer);
        });
        video.addEventListener('pause', () => {
            if (peer.videoTimer === null) syncCameraRetry(peer);
        });
        video.addEventListener('error', () => syncCameraRetry(peer));
        devices.className = 'small game-note';
        video.hidden = true;
        row.append(actions, devices, play, audio);
        if (!scope.audioOnly) {
            video.setAttribute('aria-label', `Camera from ${nick}`);
            playCamera.type = 'button';
            playCamera.className = play.className + ' game-call-play-camera';
            playCamera.textContent = 'Play camera';
            playCamera.hidden = true;
            playCamera.addEventListener('click', () => retryRemoteVideo(peer));
            row.append(video, playCamera);
        }
        peersHost.append(row);
        const peer = { id, row, audio, video, name, flag, devices, play, playCamera, quietButton: quiet, videoTimer: null,
            presentation: scope.audioOnly ? null : window.LobbyCamera?.attach(video),
            videoRetried: false, needsPlayback: false, connectionFailed: false, link: null };
        function recoverVisibleVideo() {
            if (peers.get(id) === peer && !video.srcObject) playRemoteVideo(peer);
        }
        try {
            peer.link = openGameNightPeer({
                initiates: scope.actor < id,
                audioOnly: scope.audioOnly,
                iceServers,
                send: frame => send('signal', { to: id, ...frame }),
                remoteTrack(track) {
                    const media = peer[track.kind];
                    if (!media || peers.get(id) !== peer) return;
                    if (media === video) {
                        // Prefer attaching once remote frames are flowing. A
                        // blank, initially muted stream can stall inline video.
                        const reveal = () => {
                            if (peers.get(id) !== peer) return;
                            const negotiated = peer.link.remoteVideoTrack();
                            if (negotiated && negotiated !== track) return;
                            attachRemoteVideo(peer, track);
                            playRemoteVideo(peer);
                        };
                        if (track.muted) {
                            track.addEventListener('unmute', reveal, { once: true });
                            recoverVisibleVideo();
                        } else reveal();
                    } else {
                        audio.srcObject = new MediaStream([track]);
                        if (!audio.muted) playRemoteAudio(peer);
                    }
                },
                connectionChanged(state) {
                    if (state === 'failed') setConnectionFailed(true);
                    if (state === 'connected') {
                        setConnectionFailed(false);
                        recoverVisibleVideo();
                    }
                },
                remoteDescriptionSettled: recoverVisibleVideo,
                failed: () => setConnectionFailed(true)
            });
        } catch {
            row.remove();
            return null;
        }
        function setConnectionFailed(failed) {
            if (peers.get(id) !== peer || peer.connectionFailed === failed) return;
            peer.connectionFailed = failed;
            draw();
        }
        peers.set(id, peer);
        for (const [kind, track] of tracks) peer.link.setTrack(kind, track);
        return peer;
    }

    function cameraVisible({ video, row }) {
        return row.isConnected && !video.hidden && !container.hidden;
    }

    function attachRemoteVideo(peer, track) {
        const { video } = peer;
        if (track?.readyState !== 'live' || video.srcObject?.getVideoTracks()[0] === track) return false;
        peer.videoRetried = false;
        peer.presentation?.reset();
        video.srcObject = new MediaStream([track]);
        return true;
    }

    function hasFrame(video) {
        return video.videoWidth > 0 && video.readyState >= 2;
    }

    function syncCameraRetry(peer) {
        clearTimeout(peer.videoTimer);
        peer.videoTimer = null;
        const { video, playCamera } = peer;
        const visible = cameraVisible(peer);
        const playing = !video.paused && hasFrame(video);
        if (visible && playing && document.activeElement === playCamera) peer.name.focus({ preventScroll: true });
        playCamera.hidden = !visible || playing;
    }

    function retryRemoteVideo(peer) {
        if (!cameraVisible(peer)) return;
        const { video } = peer;
        const stream = video.srcObject;
        if (!stream) attachRemoteVideo(peer, peer.link.remoteVideoTrack());
        else if (!hasFrame(video)) {
            // WebKit can have metadata without presenting the first frame.
            const track = peer.link.remoteVideoTrack();
            if (track?.readyState === 'live' && !track.muted && stream.getVideoTracks()[0] === track) {
                peer.presentation?.reset();
                video.srcObject = new MediaStream([track]);
            }
        }
        playRemoteVideo(peer);
    }

    function playRemoteVideo(peer) {
        if (!cameraVisible(peer)) return;
        const { video } = peer;
        if (peer.videoTimer === null) peer.videoTimer = setTimeout(() => {
            peer.videoTimer = null;
            if (!cameraVisible(peer)) return;
            if (!video.srcObject && attachRemoteVideo(peer, peer.link.remoteVideoTrack())) {
                // The receiver can already have video even if the first-frame
                // event did not reach this element.
                playRemoteVideo(peer);
            } else if (video.srcObject && !peer.videoRetried && !hasFrame(video) && !video.srcObject.getVideoTracks()[0]?.muted) {
                peer.videoRetried = true;
                retryRemoteVideo(peer);
            } else syncCameraRetry(peer);
        }, 1800);
        if (video.srcObject) void video.play().catch(error => {
            if (error.name !== 'AbortError') syncCameraRetry(peer);
        });
    }

    // Per receiver only. Keep the choice through mic toggles and same-member rejoins in this room.
    function syncPeerAudio(peer) {
        const audible = !micOnly && peer.sendingAudio && !quietPeers.has(peer.id);
        peer.quietButton.hidden = micOnly;
        const start = audible && peer.audio.muted;
        peer.audio.muted = !audible;
        peer.quietButton.setAttribute('aria-label', peer.quietButton.textContent + ' · ' + peer.name.textContent);
        peer.play.setAttribute('aria-label', 'Play call audio from ' + peer.name.textContent);
        peer.playCamera.setAttribute('aria-label', 'Play camera from ' + peer.name.textContent);
        syncAudioRetry(peer);
        if (start) playRemoteAudio(peer);
    }

    function syncAudioRetry(peer) {
        const visible = !peer.audio.muted && peer.needsPlayback;
        if (!visible && document.activeElement === peer.play) peer.name.focus({ preventScroll: true });
        peer.play.hidden = !visible;
    }

    function drawAudioRetry(peer, needsPlayback) {
        if (!peer.row.isConnected || peer.needsPlayback === needsPlayback) return;
        peer.needsPlayback = needsPlayback;
        syncAudioRetry(peer);
        draw();
    }

    function playRemoteAudio(peer, retry = false) {
        const { audio } = peer;
        const stream = audio.srcObject;
        if (!stream || audio.muted) return;
        if (retry && audio.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
            // A live remote track can leave WebKit stuck without metadata.
            // Reattach it before the playback gesture ends.
            audio.srcObject = null;
            audio.srcObject = stream;
        }
        const attempt = audio.play();
        peer.audioAttempt = attempt;
        clearTimeout(peer.audioTimer);
        // WebKit can leave play() pending instead of rejecting it.
        peer.audioTimer = setTimeout(() => showPlaybackResult(true), 1800);
        function showPlaybackResult(blocked) {
            if (peer.audioAttempt !== attempt) return;
            clearTimeout(peer.audioTimer);
            drawAudioRetry(peer, audio.paused || blocked && audio.readyState < HTMLMediaElement.HAVE_CURRENT_DATA);
        }
        attempt.then(() => showPlaybackResult(false), () => showPlaybackResult(true));
    }

    function roster(frame) {
        if (!joined) { clearTimeout(timer); joined = true; notice = ''; interruptedCall = null; }
        relayAvailable = frame.relay === true;
        reportsAvailable = frame.reports === true;
        drawRecentReports(reportsAvailable && Array.isArray(frame.recentReportPeers) ? frame.recentReportPeers : []);
        const prior = allowed;
        allowed = { audio: frame.tracks?.audio === true, video: frame.tracks?.video === true };
        const cameraWasAllowed = canUseCamera;
        canUseCamera = !scope.audioOnly && frame.cameraAllowed === true;
        canManageCamera = !scope.audioOnly && frame.canManageCamera === true;
        if (cameraWasAllowed && !canUseCamera) {
            if (pending?.kind === 'video') {
                cancelPendingTrack();
                notice = 'The room disabled cameras. Your camera is off.';
            }
            if (entry) {
                entry.cameraRevoked = true;
                entry.tracks = entryTracks(entry, entry.tracks);
            }
        }
        cameraPolicy.textContent = canUseCamera ? 'Disable room cameras' : 'Allow room cameras';
        for (const kind of types) {
            if (allowed[kind]) continue;
            // An unrelated roster can still say off before a cancelled camera
            // start is approved. Wait for the matching on → off transition.
            if (kind === 'video' && canUseCamera && !prior.video && awaitingMute.has(kind)) continue;
            const muted = awaitingMute.delete(kind);
            if (prior[kind] && pending?.kind === kind && !muted) cancelPendingTrack();
            if (tracks.has(kind)) detachTrack(kind);
        }
        // Apply all revocations before sending the next full device state.
        if (pending?.track && !pending.sent && !awaitingMute.has(pending.kind) && !sendTrackRequest(pending)) return;
        const current = new Set(frame.peers.map(peer => peer.id));
        for (const id of peers.keys()) if (!current.has(id)) closePeer(id);
        for (const state of frame.peers) {
            const peer = peers.get(state.id) || addPeer(state);
            if (!peer) continue;
            peer.name.textContent = state.nick;
            peer.name.setAttribute('aria-label', `Actions for ${state.nick}`);
            peer.flag.hidden = !reportsAvailable;
            peer.flag.setAttribute('aria-label', `Report ${state.nick} from this call`);
            const mic = `Mic ${state.audio ? 'on' : 'off'}`;
            peer.devices.textContent = scope.audioOnly ? mic : `${mic} · Camera ${state.video ? 'on' : 'off'}`;
            peer.sendingAudio = state.audio;
            syncPeerAudio(peer);
            const showCamera = state.video && peer.video.hidden;
            peer.video.hidden = !state.video;
            if (showCamera) playRemoteVideo(peer);
            peer.presentation?.update();
            if (!state.video) {
                peer.videoRetried = false;
                syncCameraRetry(peer);
            }
        }
        if (pending?.sent && allowed[pending.kind]) attachTrack(pending);
        applyEntryTracks();
        requestRelay();
        draw();
    }

    async function connect() {
        if (!scope || socket || request || !supported) return;
        // Reconnecting a companion must never turn its speakers on. Leaving
        // explicitly clears the role so the next call can be joined normally.
        if (resumeMicOnly()) micOnly = true;
        const attempt = new AbortController();
        request = attempt;
        notice = 'Joining the call…';
        draw();
        timer = setTimeout(() => stop('The call didn’t connect. Try again.'), 10000);
        try {
            const response = await fetch('/beta/game-night-media-ticket', {
                method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ actor: scope.actor, room: scope.room, ref: scope.ref }), signal: attempt.signal
            });
            if (!response.ok) throw Error('Call admission refused');
            const grant = await response.json();
            if (request !== attempt) return;
            if (grant.protocol !== protocol || !/^m[a-f0-9]{32}$/.test(grant.ticket)) throw Error('Invalid call grant');
            const url = new URL('/beta/game-night-media', location.href);
            url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
            const connection = new WebSocket(url, [protocol, grant.ticket]);
            socket = connection;
            connection.addEventListener('close', () => {
                if (socket !== connection) return;
                const document = container.ownerDocument;
                const focused = document.activeElement;
                const micHadFocus = focused === buttons.audio || focused === quickMic;
                markInterrupted();
                stop('The call ended. Chat and games are still available.');
                if (micHadFocus && focused.hidden && !toggle.hidden
                    && (document.activeElement === focused || document.activeElement === document.body)) {
                    toggle.focus({ preventScroll: true });
                }
            });
            connection.addEventListener('message', event => {
                if (socket !== connection) return;
                let frame;
                try { frame = JSON.parse(event.data); } catch { return; }
                if (frame.t === 'media-error') {
                    if (!joined) { stop('This call is full or unavailable.'); return; }
                    if (frame.reason === 'tracks-unavailable' && !allowed.video && awaitingMute.delete('video')) {
                        // A refused start never changes the roster. Release a new
                        // camera request without rejecting it for the old one.
                        if (pending?.kind === 'video' && pending.track && !pending.sent) sendTrackRequest(pending);
                    } else if (frame.reason === 'tracks-unavailable' && pending) {
                        const fromEntry = pending.fromEntry;
                        cancelPendingTrack();
                        notice = 'This device isn’t allowed in the call right now.';
                        if (fromEntry || container.hidden) entryNotice(notice);
                        applyEntryTracks();
                    } else if (frame.reason === 'camera-policy-unavailable') {
                        notice = 'Room camera settings are unavailable.';
                        if (entry?.requestedCamera) {
                            for (const track of entry.tracks) track.stop();
                            entry = null;
                            entryNotice(notice);
                        }
                    }
                    draw();
                    return;
                }
                if (frame.version !== 1) return;
                if (frame.t === 'media-ready') send('join');
                else if (frame.t === 'media-room' && Array.isArray(frame.peers)) roster(frame);
                else if (frame.t === 'media-signal') peers.get(frame.from)?.link.receive(frame);
                else if (frame.t === 'media-report') receiveReport(frame);
                else if (frame.t === 'media-relay' && relayAvailable && Array.isArray(frame.iceServers) &&
                    Number.isSafeInteger(frame.refreshInMs) && frame.refreshInMs > 0) {
                    iceServers = frame.iceServers;
                    for (const peer of peers.values()) peer.link.setIceServers(iceServers);
                    retryRelay(frame.refreshInMs);
                }
            });
        } catch {
            if (request === attempt) stop('Couldn’t join the call. Try again.');
        } finally {
            if (request === attempt) request = null;
        }
    }

    const activeGame = () => stage?.querySelector(':scope > details[open]');
    function hideControls() {
        container.hidden = true;
        for (const peer of peers.values()) syncCameraRetry(peer);
        draw();
        if (stage && previousView && previousView.game === activeGame()) stage.scrollTop = previousView.scrollTop;
        previousView = null;
        toggle.focus({ preventScroll: true });
    }
    toggle.addEventListener('click', () => {
        const paused = blockedAudio();
        if (paused.length && !container.hidden) {
            for (const peer of paused) playRemoteAudio(peer, true);
            return;
        }
        if (!joined && !socket && !request && resumeMicOnly()) {
            chooseTalk(true);
            return;
        }
        if (!joined && !socket && !request && supported && reopenMediaJoin()) {
            container.hidden = true;
            draw();
            return;
        }
        if (!container.hidden) {
            hideControls();
            return;
        }
        if (stage?.contains(container)) previousView = { game: activeGame(), scrollTop: stage.scrollTop };
        container.hidden = false;
        for (const peer of paused) playRemoteAudio(peer, true);
        for (const peer of peers.values()) playRemoteVideo(peer);
        draw();
        container.scrollIntoView({ block: 'nearest' });
        (joined ? hide || toggle : join).focus({ preventScroll: true });
    });
    hide?.addEventListener('click', hideControls);
    container.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        hideControls();
    });
    jamPlay?.addEventListener('click', () => {
        if (!scope?.listenOnly || !joined) return;
        for (const peer of blockedAudio()) playRemoteAudio(peer, true);
    });
    function chooseTalk(asMicOnly) {
        if (!scope?.jamTalk || !supported || (asMicOnly && (scope.listenOnly || joined))) return;
        dismissMediaJoin();
        if (joined && scope.listenOnly) {
            leave.click();
            jamTalk.focus();
            return;
        }
        if (!joined) {
            if (request || socket) return;
            micOnly = asMicOnly;
            void connect();
        }
        if (!scope.listenOnly) {
            container.hidden = false;
            for (const peer of blockedAudio()) playRemoteAudio(peer, true);
            draw();
            container.scrollIntoView({ block: 'nearest' });
            (joined ? buttons.audio : leave).focus({ preventScroll: true });
        }
    }
    jamSendOnly?.addEventListener('click', () => chooseTalk(true));
    jamTalk?.addEventListener('click', () => chooseTalk(false));
    join.addEventListener('click', connect);
    leave.addEventListener('click', () => {
        send('leave');
        interruptedCall = null;
        stop('You left the call.');
        hideControls();
    });
    adult.addEventListener('change', () => {
        if (!adult.checked && entry) {
            // Capture can still be awaiting permission, or the selected camera
            // may be queued behind microphone admission. Cancel both paths.
            entry.cameraRevoked = true;
            entry.tracks = entryTracks(entry, entry.tracks);
        }
        if (!adult.checked && pending?.kind === 'video') {
            const sent = pending.sent;
            cancelPendingTrack();
            notice = '';
            if (sent) {
                awaitingMute.add('video');
                if (!changeTracks('video', false)) return;
            }
            applyEntryTracks();
        }
        draw();
    });
    for (const kind of types) buttons[kind].addEventListener('click', () => switchTrack(kind));
    quickMic?.addEventListener('click', () => switchTrack('audio'));
    cameraPolicy.addEventListener('click', () => send('camera-policy', { on: !canUseCamera }));
    // Capture before the lobby's pagehide handler detaches the room. Back can
    // restore playback preferences, never an open call or a live device.
    window.addEventListener('pagehide', event => {
        if (event.persisted) markInterrupted();
        else interruptedCall = null;
        quietPeers.clear();
        stop();
    }, { capture: true });
    return {
        supported,
        markInterrupted,
        forgetInterruption(room) {
            if (room === undefined || interruptedCall?.room === room) interruptedCall = null;
        },
        joinWithDevices(capturedTracks, { manageCamera = false, adult18 = false } = {}) {
            if (!scope || scope.listenOnly || socket || request || !supported) return false;
            const start = { tracks: [], ready: false, manageCamera, requestedCamera: false };
            entry = start;
            adult.checked = !scope.audioOnly && adult18 === true;
            if (scope.hangOut) container.hidden = false;
            void capturedTracks.then(tracks => {
                if (entry !== start) {
                    for (const track of tracks) track.stop();
                    return;
                }
                start.tracks = entryTracks(start, tracks).filter(track => {
                    if (track.kind !== 'video' || (!scope.audioOnly && adult18 === true)) return true;
                    track.stop();
                    return false;
                });
                if (!start.cameraRevoked && start.tracks.length !== tracks.length) entryNotice('Camera stayed off. Confirm you’re 18 or older in call controls.');
                start.ready = true;
                applyEntryTracks();
                draw();
            }, () => {
                if (entry !== start) return;
                start.captureFailed = true;
                start.ready = true;
                applyEntryTracks();
                draw();
            });
            void connect();
            return { isCurrent: kind => entry === start && !(kind === 'video' && start.cameraRevoked) };
        },
        setRoom(next) {
            if (scope?.room === next?.room && scope?.ref === next?.ref && scope?.actor === next?.actor && scope?.listenOnly === next?.listenOnly) return;
            if (!next || scope?.room !== next.room || scope?.ref !== next.ref || scope?.actor !== next.actor) quietPeers.clear();
            scope = next;
            if (scope && !callWasInterrupted()) interruptedCall = null;
            // Our own ID may change on reconnect. Restore only exact remote
            // member IDs from this room instance, before any track can play.
            if (scope && interruptedCall) {
                for (const id of interruptedCall.quiet) quietPeers.add(id);
            }
            previousView = null;
            container.hidden = true;
            stop(next && !supported ? 'This browser doesn’t support calls here.' : '');
        }
    };
}
