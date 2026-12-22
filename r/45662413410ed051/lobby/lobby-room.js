/* Open-room paint, synced YouTube, and P2P cameras — reuses HangoutCore, HangoutVideo, BobRoss. */
(() => {
    'use strict';
    const H = window.HangoutCore;
    const V = window.HangoutVideo;
    const BOB = window.BobRoss;
    const STUN = [{ urls: 'stun:stun.cloudflare.com:3478' }];
    const CAM = { width: { ideal: 480, max: 640 }, height: { ideal: 360, max: 480 }, frameRate: { ideal: 15, max: 20 } };
    const YT = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
    const VIDEO_SYNC_MS = 2000, PLAY_START_MS = 10000, VIDEO_SELECTION_MS = 10000;
    const HOST_BUFFER_POSITION_TOLERANCE = 0.5;

    function attach(deps) {
        const { app, send: rawSend, $, previewKey, turnUrl, isLocal, params } = deps;
        const ui = {
            stage: $('[data-act-stage]'),
            paint: $('[data-act-paint]'),
            canvas: $('[data-act-canvas]'),
            swatches: $('[data-act-swatches]'),
            clear: $('[data-act-clear]'),
            video: $('[data-act-video]'),
            playerWrap: $('[data-act-player]'),
            waiting: $('[data-act-waiting]'),
            yt: $('[data-act-yt]'),
            tap: $('[data-act-tap]'),
            sound: $('[data-act-sound]'),
            videoStatus: $('[data-act-video-status]'),
            watchLink: $('[data-act-watch-link]'),
            jump: $('[data-act-jump]'),
            jumpForm: $('[data-act-jump-form]'),
            jumpTime: $('[data-act-jump-time]'),
            source: $('[data-act-source]'),
            load: $('[data-act-load]'),
            url: $('[data-act-url]'),
            watchGuide: $('[data-watch-guide]'),
            watchStart: $('[data-watch-start]'),
            submit: $('[data-act-submit]'),
            lessonBar: $('[data-lesson-bar]'),
            lessonName: $('[data-lesson-name]'),
            lessonState: $('[data-lesson-state]'),
            lessonBack: $('[data-lesson-back]'),
            lessonToggle: $('[data-lesson-toggle]'),
            follow: $('[data-follow-room]'),
            lessonPicker: $('[data-paint-lessons]'),
            bobPicks: $('[data-bob-picks]'),
            paintStart: $('[data-paint-start]'),
            tiles: $('[data-act-tiles]'), relayStatus: $('[data-act-relay-status]')
        };
        const state = {
            ch: null, kind: null, room: H.emptyState(),
            // Keep elapsed playback stable when the device adjusts its wall clock.
            clock: H.createClock(() => performance.timeOrigin + performance.now()),
            myId: null, names: new Map(), camOn: false, ice: null,
            pcs: new Map(), stream: null, peers: new Set()
        };
        const player = { yt: null, kind: null, key: '', readyKey: '', failedKey: '', loading: null,
            applying: 0, seekAt: -Infinity, seekPending: false, autoplayBlocked: false, seenPlaying: false,
            playPending: null, lastPlaying: null, bufferedAt: null, cuedPosition: null,
            bufferingSince: null, bufferingRetry: false };
        // A network change can interrupt the local video script during admission.
        // Keep chat, cameras and Jam usable. Retry only when a video is requested.
        let youtube, helperLoad;
        function loadVideoHelper() {
            if (helperLoad) return helperLoad;
            helperLoad = new Promise((resolve, reject) => {
                const script = document.createElement('script');
                const timer = setTimeout(finish, 10000);
                function finish() {
                    clearTimeout(timer);
                    script.onload = script.onerror = null;
                    script.remove();
                    if (window.HangoutYouTube?.create) resolve();
                    else reject(new Error('Video helper unavailable'));
                }
                script.onload = script.onerror = finish;
                script.src = '../youtube-player.js';
                document.head.append(script);
            }).finally(() => { helperLoad = null; });
            return helperLoad;
        }
        const createYouTube = () => window.HangoutYouTube.create({
            getElement: () => ui.yt, setElement: (element) => { ui.yt = element; },
            onStateChange: onYtState, onAutoplayBlocked: onYtAutoplayBlocked,
            onError: (error, hadFocus) => videoFailure(player.key, error, hadFocus)
        });
        let videoPublishTimer, videoSelectionTimer;
        const pendingVideoSelections = [];
        let pendingVideoJump = null;
        let pendingPlayback = null;
        // Each joined room retains its local mute choice across tab switches.
        const mutedVideoRooms = new WeakSet();
        let live = null;
        let pendingPts = [];
        let flushTimer = 0;
        let roomGeneration = 0, captureVersion = 0, turnClient = null, turnInit = null;
        let cameraFailureNotice = '';
        let pendingCamera = null;
        // The server keeps one activity allowance (burst 24, refill 10/s).
        // Drawing and camera signaling share this smaller client allowance so
        // an ICE burst queues rather than silently consuming an SDP's budget.
        const activity = { tokens: 8, at: Date.now(), queue: [], bytes: 0, timer: 0 };
        const ACT_QUEUE_FRAMES = 128, ACT_QUEUE_BYTES = 256 * 1024;

        window.__lobbyRoom = { state, player }; // test hook

        const actSend = (obj, onSent, options) => send(Object.assign({ t: 'act', ch: state.ch }, obj), null, onSent, options);
        const isOp = () => {
            const c = app.chans.get(state.ch);
            return app.band || (c && c.names && c.names.some((n) => n.nick === app.me && n.prefix === '@'));
        };
        const nickOf = (id) => state.names.get(id) || 'Friend';
        const mq = (q) => { try { return Boolean(window.matchMedia && window.matchMedia(q).matches); } catch (e) { return false; } };
        const phone = V.isPhoneDevice({ ua: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints, coarse: mq('(pointer: coarse)'), fine: mq('(any-pointer: fine)'), cores: navigator.hardwareConcurrency });

        function activityNotice(text) { ui.relayStatus.textContent = text; }
        function descriptionKey(description) {
            if (!description || typeof description.sdp !== 'string') return null;
            const lines = description.sdp.split(/\r?\n/).filter(Boolean), origin = lines.filter(line => /^o=/.test(line));
            if (!origin.length) return `${description.type}\n${lines.filter(line => !/^a=(?:candidate:|end-of-candidates$)/.test(line)).join('\n')}`;
            // API epochs bind every local-description write and incoming-offer
            // rollback. This additional identity check preserves origin, ICE,
            // media/direction and rejected-port identity without mistaking
            // native gathered transport addresses/ports for a new negotiation.
            const media = lines.filter(line => /^m=/.test(line)).map(line => {
                const [kind, port, ...format] = line.slice(2).trim().split(/\s+/);
                return [kind, port.split('/')[0] === '0' ? 'rejected' : 'active', port.includes('/') ? port.slice(port.indexOf('/')) : '', ...format];
            });
            return JSON.stringify([description.type, origin, media,
                lines.filter(line => /^a=(?:ice-(?:ufrag|pwd):|mid:|group:|sendrecv$|sendonly$|recvonly$|inactive$)/.test(line))]);
        }
        function iceGeneration(description, candidate, ufrag) {
            if (!description || typeof description.sdp !== 'string') return null;
            const session = [], media = []; let lines = session;
            for (const line of description.sdp.split(/\r?\n/).filter(Boolean)) {
                if (line.startsWith('m=')) { lines = []; media.push(lines); } lines.push(line);
            }
            // Retain the description identity fallback for legacy descriptions
            // without media sections. Native media SDP uses the exact section
            // named by this candidate, never a union of unrelated ICE tuples.
            if (!media.length) {
                if (ufrag && !session.includes(`a=ice-ufrag:${ufrag}`)) return null;
                return descriptionKey(description);
            }
            const hasMid = candidate?.sdpMid !== undefined && candidate.sdpMid !== null;
            const hasIndex = candidate?.sdpMLineIndex !== undefined && candidate.sdpMLineIndex !== null;
            if ((!hasMid && !hasIndex) || (hasMid && typeof candidate.sdpMid !== 'string') ||
                (hasIndex && (!Number.isInteger(candidate.sdpMLineIndex) || candidate.sdpMLineIndex < 0))) return null;
            const matching = hasMid ? media.filter(section => section.includes(`a=mid:${candidate.sdpMid}`)) : [];
            const indexed = hasIndex ? media[candidate.sdpMLineIndex] : null;
            const selected = hasMid ? matching.length === 1 ? matching[0] : null : indexed;
            if (!selected || (hasIndex && indexed !== selected)) return null;
            const attribute = name => {
                const prefix = `a=ice-${name}:`;
                return (selected.find(line => line.startsWith(prefix)) || session.find(line => line.startsWith(prefix)) || '').slice(prefix.length);
            };
            const fragment = attribute('ufrag'), password = attribute('pwd');
            if (!fragment || !password || (ufrag && ufrag !== fragment)) return null;
            return JSON.stringify([fragment, password]);
        }
        function currentActivity(item) {
            if (item.generation !== roomGeneration || item.channel !== state.ch || state.ch !== app.active || !state.names.has(state.myId)) return false;
            // A queued pause must never restore a video another host has replaced.
            if (item.expectedVideo && item.expectedVideo !== state.room.video) return false;
            if (item.kind === 'clear' || item.kind === 'video') return isOp();
            if (item.kind !== 'rtc') return paintActive();
            if (!item.entry?.current()) return false;
            const current = item.entry.pc.localDescription;
            if (item.sdp) return item.epoch === item.entry.descriptionEpoch && descriptionKey(item.sdp) !== null && descriptionKey(current) === descriptionKey(item.sdp);
            return !!item.iceGeneration && iceGeneration(current, item.iceSelector, item.ufrag) === item.iceGeneration;
        }
        function removeActivity(index) {
            const [item] = activity.queue.splice(index, 1); activity.bytes -= item.bytes; return item;
        }
        function purgeActivity(entry) {
            for (let index = activity.queue.length - 1; index >= 0; index--) {
                if (entry ? activity.queue[index].entry === entry : !currentActivity(activity.queue[index])) removeActivity(index);
            }
            if (!activity.queue.length) { clearTimeout(activity.timer); activity.timer = 0; }
        }
        function flushActivity() {
            clearTimeout(activity.timer); activity.timer = 0; purgeActivity();
            const at = Date.now();
            activity.tokens = Math.min(8, activity.tokens + Math.max(0, at - activity.at) * 8 / 1000); activity.at = at;
            while (activity.queue.length && activity.tokens >= 1) {
                const item = removeActivity(0); activity.tokens -= 1;
                let sent = false;
                try { sent = rawSend(JSON.parse(item.raw)) !== false; } catch (_) { /* connection ended */ }
                if (!sent) {
                    item.failed = true;
                    activityNotice('Activity connection interrupted. Rejoin this room to refresh shared activity.');
                    const pending = activity.queue.splice(0); activity.bytes = 0;
                    if (item.entry) closePc(item.to);
                    for (const queued of pending) { queued.failed = true; if (queued.entry) closePc(queued.to); }
                    cancelStroke(); redraw(); break;
                }
                item.onSent?.();
            }
            if (activity.queue.length) activity.timer = window.setTimeout(flushActivity, 125);
        }
        function send(frame, entry, onSent, { expectedVideo, fromPlayer = false } = {}) {
            if (frame.t !== 'act') return rawSend(frame) !== false;
            const raw = JSON.stringify(frame), bytes = new Blob([raw]).size;
            const ufrag = frame.ice?.usernameFragment || /(?:^|\s)ufrag\s+(\S+)/.exec(frame.ice?.candidate || '')?.[1] || '';
            const item = { raw, bytes, channel: frame.ch, generation: roomGeneration, kind: frame.kind,
                entry, to: frame.to, sdp: frame.sdp, ufrag, onSent, expectedVideo, fromPlayer,
                iceSelector: frame.ice ? { sdpMid: frame.ice.sdpMid, sdpMLineIndex: frame.ice.sdpMLineIndex } : null,
                epoch: entry?.descriptionEpoch, iceGeneration: frame.ice ? iceGeneration(entry?.pc.localDescription, frame.ice, ufrag) : null,
                priority: frame.kind === 'rtc' && !!frame.sdp };
            purgeActivity();
            if (!currentActivity(item)) return false;
            // Consecutive unsent chunks of one brush stroke can share a frame.
            // Every point stays in order, and no clear/video/other stroke is
            // crossed. This keeps ordinary 80ms brush sampling responsive while
            // all activity stays below the shared server allowance.
            const tail = activity.queue.at(-1);
            if (frame.kind === 'stroke' && tail?.kind === 'stroke' && tail.channel === item.channel && tail.generation === item.generation) {
                const previous = JSON.parse(tail.raw), a = previous.stroke, b = frame.stroke;
                if (a.id === b.id && a.color === b.color && a.size === b.size && a.pts.length + b.pts.length <= 400) {
                    previous.stroke.pts = a.pts.concat(b.pts);
                    const combined = JSON.stringify(previous), combinedBytes = new Blob([combined]).size;
                    if (combinedBytes <= 16384 && activity.bytes - tail.bytes + combinedBytes <= ACT_QUEUE_BYTES) {
                        activity.bytes += combinedBytes - tail.bytes; tail.raw = combined; tail.bytes = combinedBytes;
                        flushActivity(); return !tail.failed;
                    }
                }
            }
            if (bytes > 16384 || activity.queue.length >= ACT_QUEUE_FRAMES || activity.bytes + bytes > ACT_QUEUE_BYTES) {
                activityNotice('Activity is busy. This action was not queued; wait a moment before trying again.');
                if (entry) closePc(frame.to);
                return false;
            }
            // SDP can precede queued candidates; the receiver already buffers
            // early ICE. Preserve SDP order and the order of all paint/clear/
            // video operations. Never shed an accepted drawing to make space.
            const before = item.priority ? activity.queue.findIndex(queued => !queued.priority) : -1;
            if (before < 0) activity.queue.push(item); else activity.queue.splice(before, 0, item);
            activity.bytes += bytes; flushActivity();
            return !item.failed; // Queued locally, not acknowledged by the server.
        }

        function teardown() {
            roomGeneration += 1; captureVersion += 1;
            discardCapture(pendingCamera);
            pendingCamera = null;
            clearTimeout(activity.timer); activity.timer = 0; activity.queue = []; activity.bytes = 0;
            cancelStroke();
            clearTimeout(videoPublishTimer);
            clearVideoSelections();
            pendingVideoJump = null;
            pendingPlayback = null;
            turnClient?.stop(); turnClient = null; turnInit = null; state.ice = null;
            ui.relayStatus.textContent = '';
            cameraFailureNotice = '';
            state.ch = null;
            state.kind = null;
            state.room = H.emptyState();
            state.names.clear();
            state.peers.clear();
            for (const id of [...state.pcs.keys()]) closePc(id);
            if (state.stream) state.stream.getTracks().forEach((t) => t.stop());
            state.stream = null;
            state.camOn = false;
            resetCameraPresentation();
            ui.stage.hidden = true;
            if (ui.paint) ui.paint.hidden = true;
            ui.video.hidden = true;
            ui.lessonBar.hidden = true;
            ui.url.value = '';
            ui.watchStart.hidden = true;
            ui.url.setCustomValidity('');
            ui.jump.hidden = true;
            ui.jump.open = false;
            ui.jumpTime.value = '';
            ui.jumpTime.setCustomValidity('');
            youtube?.cancel(); player.yt = null;
            clearBufferingRetry();
            player.key = ''; player.readyKey = ''; player.failedKey = ''; player.loading = null; player.autoplayBlocked = false;
            player.seenPlaying = false; player.playPending = null; player.lastPlaying = null; player.bufferedAt = null; player.seekAt = -Infinity; player.seekPending = false;
            player.cuedPosition = null;
            setVideoStatus('');
            clearWatchLink();
            ui.tap.hidden = true;
            ui.sound.hidden = true;
        }

        function onJoin(chan, act) {
            teardown();
            const jamCamera = chan?.kind === 'jam' && chan.jam?.cameras === true;
            if (!chan || !jamCamera && !['bobross', 'watch'].includes(chan.kind)) return;
            state.ch = chan.name;
            state.kind = chan.kind;
            if (jamCamera) {
                syncNames(chan);
                return;
            }
            ui.stage.hidden = false;
            // An optional shared canvas uses Paint Along stroke state (tests may inject it).
            const paintAlong = chan.kind === 'bobross';
            if (paintAlong && !ui.paint) {
                ui.paint = $('[data-act-paint]');
                ui.canvas = $('[data-act-canvas]');
                ui.swatches = $('[data-act-swatches]');
                ui.clear = $('[data-act-clear]');
            }
            const paint = paintAlong && !!ui.canvas;
            const video = !paint;
            if (ui.paint) ui.paint.hidden = !paint;
            ui.video.hidden = !video;
            ui.waiting.textContent = paintAlong ? 'Waiting for the host to choose a lesson.' : 'Waiting for the host to choose a video.';
            ui.waiting.hidden = !video;
            ui.playerWrap.hidden = true;
            ui.submit.textContent = paintAlong ? 'Load' : 'Play video';
            ui.source.hidden = !video;
            ui.source.open = !paintAlong;
            ui.watchGuide.hidden = paintAlong;
            ui.source.querySelector('summary').hidden = !paintAlong;
            resetLessons?.();
            ui.lessonPicker.hidden = !paintAlong;
            ui.lessonPicker.open = false;
            ui.paintStart.hidden = chan.kind !== 'bobross';
            if (paint) setupCanvas();
            if (video) setupVideoUi();
            if (act) ingestSnap(act);
            syncNames(chan);
            if (video && chan.kind === 'bobross' && isOp() && !state.room.video) {
                const ep = BOB.DEFAULT_LESSON;
                hostVideo({ kind: 'yt', id: ep.id }, true, 0);
            }
        }

        function ingestSnap(act) {
            if (!act) return;
            H.apply(state.room, { type: 'snapshot', state: { strokes: act.strokes || [], video: act.video } });
            redraw();
            if (state.room.video) syncToState(true);
        }

        function syncNames(chan) {
            state.names.clear();
            (chan.names || []).forEach((n) => { if (n.id) state.names.set(n.id, n.nick); });
            state.myId = (chan.names || []).find((n) => n.nick === app.me)?.id || state.myId;
            drawRoomPlayback();
            refreshAv();
        }

        function onChan(chan) {
            if (!state.ch || chan.name !== state.ch) return;
            syncNames(chan);
            const c = app.chans.get(state.ch);
            if (!c?.modes?.C) cancelPendingCam();
            state.camOn = !!(c && c.myCam);
            refreshAv();
        }

        function onCam(ch, on) {
            if (ch !== state.ch) return;
            const wasOn = state.camOn;
            state.camOn = on;
            if (!on) {
                // The relay may confirm an off action after local cleanup.
                // Do not retire the remaining receive-only peers a second time.
                if (wasOn || pendingCamera || state.stream) stopCam();
            }
            else if (!pendingCamera) startCam();
            else if (pendingCamera.waiting) {
                const capture = pendingCamera;
                capture.waiting = false;
                clearTimeout(capture.timer);
                if (capture.discarded) {
                    // The request expired or was canceled before the relay accepted it.
                    state.camOn = false;
                    stopCam();
                    if (typeof deps.onCameraFailure === 'function') deps.onCameraFailure(ch);
                    else send({ t: 'cam', ch, on: false });
                } else startCam(capture);
            }
            refreshAv();
        }

        // A link opened in another player needs the relay's confirmed time, even
        // while this browser's playback clock estimate is ahead or behind.
        let lastRelayReceipt;
        function observeTimestamp(ts) {
            if (!Number.isFinite(ts)) return;
            state.clock.sample(ts);
            if (!lastRelayReceipt || ts > lastRelayReceipt.ts) {
                lastRelayReceipt = { ts, receivedAt: performance.now() };
            }
        }

        function onAct(m) {
            // A late frame cannot re-establish a room which was left, revoked
            // or torn down while navigation/session state was changing.
            if (!m.ch || m.ch !== app.active || m.ch !== state.ch) return;
            observeTimestamp(m.ts);
            if (m.kind === 'stroke' && m.from !== state.myId && H.apply(state.room, { type: 'stroke', stroke: m.stroke }) === 'draw') {
                const s = state.room.strokes.find((x) => x.id === m.stroke.id);
                drawStroke(s);
            }
            if (m.kind === 'clear') {
                H.apply(state.room, { type: 'clear' });
                redraw();
            }
            if (m.kind === 'video' && m.video) {
                const previous = state.room.video;
                const applied = H.apply(state.room, { type: 'video', source: m.video.source, playing: m.video.playing, pos: m.video.pos }, { t: m.video.t });
                if (applied) {
                    // Discard stale player reports, including same-source seeks.
                    // Keep later local controls across our own same-video echoes.
                    if (m.by !== app.me || previous?.source.id !== m.video.source.id) {
                        clearTimeout(videoPublishTimer);
                        for (let i = activity.queue.length - 1; i >= 0; i--) {
                            if (activity.queue[i].fromPlayer) removeActivity(i);
                        }
                    }
                    // Local player retries do not acknowledge a shared pause or resume.
                    pendingPlayback = null;
                    if (m.by === app.me && m.video.playing) confirmVideoSelection(m.video.source.id, m.video.pos);
                    const jump = pendingVideoJump;
                    const jumpConfirmed = jump?.sent && m.by === app.me && jump.sourceId === m.video.source.id
                        && jump.pos === m.video.pos && jump.playing === m.video.playing;
                    if (jumpConfirmed) jump.video = state.room.video;
                    // A queued jump is tied to the old timeline. Once it changes,
                    // currentActivity drops that frame, so no confirmation can arrive.
                    else if (jump && (!jump.sent || jump.video || jump.sourceId !== m.video.source.id)) pendingVideoJump = null;
                    syncToState(m.by !== app.me || jumpConfirmed, false, previous);
                    drawLessonBar();
                }
            }
            if (m.kind === 'rtc' && m.from) onRtc(m.from, m);
        }

        /* ---- canvas ---- */
        const paintActive = () => !!state.ch && state.ch === app.active && state.kind === 'bobross' && !!ui.canvas;
        const currentStroke = () => live && paintActive() && live.channel === state.ch && live.generation === roomGeneration;
        function cancelStroke() {
            clearTimeout(flushTimer); flushTimer = 0; live = null; pendingPts = [];
        }

        function setupCanvas() {
            if (!ui.canvas || !ui.swatches) return;
            if (!ui.swatches.dataset.ready) {
                ui.swatches.dataset.ready = '1';
                ui.swatches.dataset.color = H.COLORS[2];
                const colorNames = {
                    '#f4f0e6': 'Ivory', '#171410': 'Charcoal', '#009ee8': 'Sky blue',
                    '#b5dc08': 'Lime', '#ed2765': 'Pink', '#c98a24': 'Ochre',
                    '#7a4a2a': 'Brown', '#2f7d3a': 'Forest green', '#ffffff': 'White',
                    '#0c0040': 'Indigo', '#021e44': 'Navy', '#000000': 'Black'
                };
                H.COLORS.slice(0, 12).forEach((color) => {
                    const b = document.createElement('button');
                    b.type = 'button';
                    b.className = 'swatch';
                    b.style.background = color;
                    b.dataset.color = color;
                    b.setAttribute('aria-label', `${colorNames[color] || color} brush`);
                    b.setAttribute('aria-pressed', String(color === ui.swatches.dataset.color));
                    b.title = `${colorNames[color] || color} (${color})`;
                    b.addEventListener('click', () => {
                        ui.swatches.dataset.color = color;
                        ui.swatches.querySelectorAll('.swatch').forEach((swatch) => {
                            swatch.setAttribute('aria-pressed', String(swatch === b));
                        });
                    });
                    ui.swatches.append(b);
                });
                ui.clear.addEventListener('click', () => { if (isOp()) actSend({ kind: 'clear' }); });
                const ctx = ui.canvas.getContext('2d');
                const pos = (e) => {
                    const r = ui.canvas.getBoundingClientRect();
                    const t = e.touches ? e.touches[0] : e;
                    return [(t.clientX - r.left) / r.width, (t.clientY - r.top) / r.height];
                };
                const down = (e) => {
                    if (!paintActive() || e.type === 'mousedown' && e.button !== 0) return;
                    e.preventDefault(); cancelStroke();
                    live = { id: `s${Date.now().toString(36)}`, color: ui.swatches.dataset.color, size: 8, pts: [], channel: state.ch, generation: roomGeneration };
                    addPt(...pos(e));
                };
                const move = (e) => { if (!currentStroke()) { cancelStroke(); return; } e.preventDefault(); addPt(...pos(e)); };
                const up = () => { if (!live) return; flushStroke(); live = null; };
                ui.canvas.addEventListener('mousedown', down);
                ui.canvas.addEventListener('mousemove', move);
                ui.canvas.addEventListener('mouseup', up);
                ui.canvas.addEventListener('mouseleave', up);
                ui.canvas.addEventListener('touchstart', down, { passive: false });
                ui.canvas.addEventListener('touchmove', move, { passive: false });
                ui.canvas.addEventListener('touchend', up);
                ui.canvas.addEventListener('touchcancel', () => { cancelStroke(); redraw(); });
            }
            redraw();
        }

        function addPt(x, y) {
            const px = Math.max(0, Math.min(1, x));
            const py = Math.max(0, Math.min(1, y));
            live.pts.push([px, py]);
            pendingPts.push([px, py]);
            drawStroke(live, Math.max(0, live.pts.length - 2));
            if (pendingPts.length >= 16) flushStroke();
            else if (!flushTimer) {
                const stroke = live;
                flushTimer = window.setTimeout(() => { if (live === stroke) flushStroke(); }, 80);
            }
        }

        function flushStroke() {
            clearTimeout(flushTimer);
            flushTimer = 0;
            if (!currentStroke()) { cancelStroke(); return; }
            if (!pendingPts.length) return;
            if (!send({ t: 'act', ch: live.channel, kind: 'stroke', stroke: { id: live.id, color: live.color, size: live.size, pts: pendingPts } })) {
                cancelStroke(); redraw(); return;
            }
            H.apply(state.room, { type: 'stroke', stroke: { id: live.id, color: live.color, size: live.size, pts: pendingPts } });
            pendingPts = [];
        }

        function drawStroke(stroke, from = 0) {
            if (!ui.canvas || !stroke || !stroke.pts.length) return;
            const ctx = ui.canvas.getContext('2d');
            const w = ui.canvas.width;
            const h = ui.canvas.height;
            ctx.strokeStyle = stroke.color;
            ctx.lineWidth = stroke.size * (w / 1200);
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            const pts = stroke.pts;
            ctx.moveTo(pts[from][0] * w, pts[from][1] * h);
            for (let i = from + 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0] * w, pts[i][1] * h);
            ctx.stroke();
        }

        function redraw() {
            if (!ui.canvas) return;
            const ctx = ui.canvas.getContext('2d');
            ctx.clearRect(0, 0, ui.canvas.width, ui.canvas.height);
            state.room.strokes.forEach((s) => drawStroke(s));
        }

        /* ---- synced video ---- */
        let resetLessons;
        function setupVideoUi() {
            if (ui.bobPicks.dataset.ready) return;
            ui.bobPicks.dataset.ready = '1';
            const search = $('[data-lesson-search]');
            const season = $('[data-lesson-season]');
            const prev = $('[data-lesson-prev]');
            const next = $('[data-lesson-next]');
            const pageSize = BOB.STARTER_EPISODES.length;
            let offset = 0;
            const summary = ui.lessonPicker.querySelector('summary');
            summary.dataset.count = BOB.LESSONS.length;
            summary.setAttribute('aria-label', 'Choose a lesson (' + BOB.LESSONS.length + ')');
            for (const s of new Set(BOB.LESSONS.map(ep => ep.s).filter(Boolean))) {
                season.add(new Option('Season ' + s, String(s)));
            }
            function renderLessons(start = 0) {
                const query = search.value.trim().toLowerCase();
                if (query && season.value === 'picks') season.value = 'all';
                const matches = season.value === 'picks' ? BOB.STARTER_EPISODES : BOB.LESSONS.filter(ep =>
                    (season.value === 'all' || ep.s === Number(season.value)) && ep.title.toLowerCase().includes(query));
                offset = start;
                const end = Math.min(start + pageSize, matches.length);
                prev.disabled = start === 0;
                next.disabled = end >= matches.length;
                prev.hidden = next.hidden = matches.length <= pageSize;
                $('[data-lesson-results]').textContent = matches.length
                    ? (start + 1) + '–' + end + ' of ' + matches.length
                    : 'No matches. Try another title or season.';
                ui.bobPicks.replaceChildren();
                matches.slice(start, end).forEach(addLesson);
            }
            resetLessons = () => {
                search.value = '';
                season.value = 'picks';
                renderLessons();
            };
            search.addEventListener('input', () => renderLessons());
            season.addEventListener('change', () => {
                if (season.value === 'picks') search.value = '';
                renderLessons();
            });
            prev.addEventListener('click', () => renderLessons(offset - pageSize));
            next.addEventListener('click', () => renderLessons(offset + pageSize));
            renderLessons();
            function addLesson(ep) {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'btn btn--small btn--ghost';
                b.dataset.lesson = ep.id;
                if (ep.blurb) b.title = ep.blurb;
                b.setAttribute('aria-pressed', String(ui.bobPicks.dataset.current === ep.id));
                b.textContent = `${BOB.label(ep)} · ${ep.title}`;
                b.addEventListener('click', () => {
                    // WebKit can focus the enclosing video panel on pointer activation.
                    // Anchor the selection before waiting for the room confirmation.
                    if (document.activeElement === ui.video) b.focus({ preventScroll: true });
                    chooseVideo(ep.id);
                });
                ui.bobPicks.append(b);
            }
            ui.load.addEventListener('submit', (e) => {
                e.preventDefault();
                const id = H.parseYouTubeId(ui.url.value);
                if (!id) {
                    ui.url.setCustomValidity('Enter a YouTube video link or video ID.');
                    ui.url.reportValidity();
                    return;
                }
                const start = ui.watchStart.querySelector('input').checked ? watchStartTime() : 0;
                chooseVideo(id, ui.url.value, start);
            });
            ui.url.addEventListener('input', () => {
                ui.url.setCustomValidity('');
                const start = watchStartTime();
                ui.watchStart.hidden = !start;
                ui.watchStart.querySelector('input').checked = true;
                if (start) {
                    const stamp = Math.floor(start / 60) + ':' + String(start % 60).padStart(2, '0');
                    ui.watchStart.querySelector('span').textContent = 'Start everyone at ' + stamp;
                }
            });
            ui.jumpForm.addEventListener('submit', (event) => {
                event.preventDefault();
                const video = state.room.video;
                if (!isOp() || !video || pendingVideoSelections.length) return;
                const time = /^(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)$/.exec(ui.jumpTime.value.trim());
                const [, hours, minutes, seconds] = time || [];
                const pos = Number(hours || 0) * 3600 + Number(minutes) * 60 + Number(seconds);
                if (!time || (hours !== undefined && Number(minutes) >= 60) || pos > 86400) {
                    ui.jumpTime.setCustomValidity('Enter a time like 1:05 or 1:01:05.');
                    ui.jumpTime.reportValidity();
                    return;
                }
                const duration = player.yt?.getDuration?.();
                if (duration > 0 && pos > duration) {
                    ui.jumpTime.setCustomValidity('Enter a time before the end of the video.');
                    ui.jumpTime.reportValidity();
                    return;
                }
                requestVideoJump(video.source, video.playing, pos);
            });
            ui.jumpTime.addEventListener('input', () => ui.jumpTime.setCustomValidity(''));
            ui.tap.addEventListener('click', () => {
                if (player.bufferingRetry) {
                    // Retry only this viewer's player and follow the current room position.
                    youtube.cancel();
                    player.readyKey = '';
                } else if (player.autoplayBlocked && !explicitlyMutedVideo()) enableVideoSound();
                void syncToState(true, true);
            });
            // Preserve the keyboard path from Retry to the host's video chooser.
            ui.roomPlayback = document.createElement('button');
            ui.roomPlayback.type = 'button';
            ui.roomPlayback.className = 'btn btn--small btn--ghost op-only';
            ui.roomPlayback.dataset.actRoomPlayback = '';
            ui.roomPlayback.hidden = true;
            ui.tap.before(ui.roomPlayback);
            ui.roomPlayback.addEventListener('click', toggleRoomPlayback);
            ui.lessonBack.addEventListener('click', () => changeLesson(true));
            ui.lessonToggle.addEventListener('click', () => changeLesson(false));
            ui.follow.addEventListener('click', () => {
                if (!canFollowRoom()) return;
                void syncToState(true);
            });
            document.addEventListener('visibilitychange', () => {
                // A mobile browser may suspend its player on app switch.
                // Follow the confirmed room on return, including for the host.
                if (document.visibilityState === 'hidden') {
                    clearTimeout(videoPublishTimer);
                } else if (currentPlayer() && !player.autoplayBlocked && !player.bufferingRetry &&
                    !awaitingVideoUpdate(state.room.video)) {
                    // Treat a suspended host like a late arrival. Its first
                    // PLAYING event still contains the time from before sleep.
                    if (isOp() && state.room.video.playing && localState() === YT.PAUSED) player.seenPlaying = false;
                    void syncToState(false);
                }
            });
            ui.watchLink.addEventListener('click', refreshWatchDestination);
            ui.watchLink.addEventListener('auxclick', event => {
                if (event.button === 1) refreshWatchDestination(event);
            });
            ui.sound.addEventListener('click', () => {
                const channel = app.chans.get(state.ch);
                if (!player.yt || !channel) return;
                if (videoIsMuted()) {
                    mutedVideoRooms.delete(channel);
                    enableVideoSound();
                } else {
                    mutedVideoRooms.add(channel);
                    player.yt.mute();
                }
                drawVideoSound();
            });
        }

        function explicitlyMutedVideo() { return mutedVideoRooms.has(app.chans.get(state.ch)); }

        function videoIsMuted() {
            return player.yt?.isMuted?.() === true || player.yt?.getVolume?.() === 0;
        }

        function enableVideoSound() {
            if (player.yt?.getVolume?.() === 0) player.yt.setVolume?.(70);
            player.yt?.unMute?.();
        }

        function drawVideoSound() {
            const yt = player.yt;
            const hidden = player.autoplayBlocked || typeof yt?.mute !== 'function' || typeof yt?.unMute !== 'function';
            if (ui.sound.hidden !== hidden) ui.sound.hidden = hidden;
            if (hidden) return;
            const action = videoIsMuted() ? 'Unmute video' : 'Mute video';
            if (ui.sound.textContent !== action) ui.sound.textContent = action;
        }

        function sharedPosition(video) {
            const relayTime = lastRelayReceipt
                ? lastRelayReceipt.ts + (performance.now() - lastRelayReceipt.receivedAt)
                : state.clock.relayNow();
            return H.expectedPosition(video, relayTime);
        }

        function canControlFailedVideo(video) {
            return state.ch && state.ch === app.active && isOp() && video?.source.kind === 'yt' &&
                player.key === 'yt:' + video.source.id && player.failedKey === player.key;
        }

        function awaitingVideoUpdate(video) {
            return pendingVideoSelections.length ||
                (pendingVideoJump && !pendingVideoJump.video && performance.now() - pendingVideoJump.requestedAt < VIDEO_SELECTION_MS) ||
                (pendingPlayback?.video === video && performance.now() - pendingPlayback.at < VIDEO_SELECTION_MS);
        }

        function currentPlayer() {
            const video = state.room.video;
            return state.ch && state.ch === app.active && video?.source.kind === 'yt' &&
                player.readyKey === 'yt:' + video.source.id && player.yt && !player.failedKey;
        }

        function canFollowRoom() {
            return currentPlayer() && !isOp() && !player.autoplayBlocked && !player.bufferingRetry;
        }

        function drawLessonBar() {
            const paint = state.kind === 'bobross';
            const host = isOp();
            const visible = host ? currentPlayer() : canFollowRoom();
            const focused = document.activeElement;
            if (!visible) {
                if (ui.lessonBar.contains(focused)) {
                    (ui.tap.hidden ? ui.video : ui.tap).focus({ preventScroll: true });
                }
                ui.lessonBar.hidden = true;
                return;
            }
            ui.lessonBar.hidden = false;
            const video = state.room.video;
            const episode = paint && BOB.findEpisode(video.source.id);
            const title = episode?.title || (paint ? 'Paint Along' : 'Watch Together');
            const status = video.playing ? 'Room playing' : 'Room paused';
            if (ui.lessonName.textContent !== title) ui.lessonName.textContent = title;
            if (ui.lessonState.textContent !== status) ui.lessonState.textContent = status;
            ui.lessonBar.toggleAttribute('data-paused', !video.playing);
            ui.lessonBack.hidden = ui.lessonToggle.hidden = !host;
            ui.follow.hidden = !!host;
            if (ui.lessonBar.contains(focused) && focused.hidden) {
                (host ? ui.lessonToggle : ui.follow).focus({ preventScroll: true });
            }
            if (!host) return;
            const label = video.playing ? 'Pause all' : 'Resume all';
            if (ui.lessonToggle.textContent !== label) ui.lessonToggle.textContent = label;
            const pending = awaitingVideoUpdate(video) ? 'true' : 'false';
            for (const button of [ui.lessonBack, ui.lessonToggle]) {
                if (button.getAttribute('aria-disabled') !== pending) button.setAttribute('aria-disabled', pending);
            }
        }

        function changeLesson(back) {
            const video = state.room.video;
            if (!currentPlayer() || !isOp() || awaitingVideoUpdate(video)) return;
            const duration = player.yt.getDuration?.();
            const now = Math.min(sharedPosition(video), duration > 0 ? duration : 86400, 86400);
            if (!back) return sendRoomPlayback(video, now);
            requestVideoJump(video.source, video.playing, Math.max(0, now - 10));
            drawLessonBar();
        }

        function drawRoomPlayback() {
            drawLessonBar();
            const button = ui.roomPlayback;
            if (!button) return;
            const video = state.room.video;
            button.hidden = !canControlFailedVideo(video);
            if (button.hidden) return;
            const action = video.playing ? 'Pause for everyone' : 'Resume for everyone';
            if (button.textContent !== action) button.textContent = action;
            button.setAttribute('aria-disabled', awaitingVideoUpdate(video) ? 'true' : 'false');
        }

        function toggleRoomPlayback() {
            const video = state.room.video;
            if (!canControlFailedVideo(video) || awaitingVideoUpdate(video)) return;
            // The local iframe is gone. Control only the shared timeline and wait
            // for the relay echo. Re-selecting the source would also retry it here.
            sendRoomPlayback(video, Math.min(86400, sharedPosition(video)));
        }

        function sendRoomPlayback(video, pos) {
            clearTimeout(videoPublishTimer);
            if (actSend({ kind: 'video', source: video.source, playing: !video.playing, pos }, null, { expectedVideo: video })) {
                pendingPlayback = { video, at: performance.now() };
                drawRoomPlayback();
            }
        }

        function showWatchLink(video, buffering = false) {
            const url = new URL('/watch', 'https://www.youtube.com');
            url.searchParams.set('v', video.source.id);
            const seconds = Math.floor(sharedPosition(video));
            if (Number.isSafeInteger(seconds) && seconds > 0) url.searchParams.set('t', String(seconds));
            if (ui.watchLink.href !== url.href) ui.watchLink.href = url.href;
            drawRoomPlayback();
            const label = 'Open on YouTube (separate playback) ↗';
            if (ui.watchLink.textContent !== label) ui.watchLink.textContent = label;
            ui.watchLink.toggleAttribute('data-buffering', buffering);
            if (ui.watchLink.hidden) ui.watchLink.hidden = false;
        }

        function refreshWatchDestination(event) {
            const video = state.room.video;
            if (ui.watchLink.hidden || !state.ch || state.ch !== app.active || video?.source.kind !== 'yt' ||
                player.key !== 'yt:' + video.source.id || (!player.bufferingRetry && player.failedKey !== player.key)) {
                event.preventDefault();
                return;
            }
            showWatchLink(video, player.bufferingRetry);
        }

        function clearWatchLink() {
            if (ui.roomPlayback) ui.roomPlayback.hidden = true;
            ui.watchLink.hidden = true;
            ui.watchLink.removeAttribute('href');
            ui.watchLink.removeAttribute('data-buffering');
        }

        function setVideoStatus(message) {
            ui.videoStatus.textContent = message;
            ui.videoStatus.classList.toggle('sr-only', !message);
        }

        function showVideoPrompt(label, restoreFocus = false) {
            const focused = document.activeElement;
            ui.tap.textContent = label;
            ui.tap.hidden = false;
            drawVideoSound();
            if (restoreFocus || focused === ui.videoStatus || focused === ui.watchLink || focused === ui.sound && ui.sound.hidden) {
                ui.tap.focus({ preventScroll: true });
            }
        }

        function hideVideoPrompt() {
            drawVideoSound();
            if (document.activeElement === ui.tap && !ui.sound.hidden) ui.sound.focus({ preventScroll: true });
            ui.tap.hidden = true;
        }

        function videoFailure(key, error, hadFocus = false) {
            if (!state.ch || player.key !== key) return;
            const restoreFocus = hadFocus || ui.jump.contains(document.activeElement) || ui.lessonBar.contains(document.activeElement);
            ui.jump.hidden = true;
            clearBufferingRetry();
            player.yt = null; player.readyKey = ''; player.failedKey = key; player.autoplayBlocked = false;
            player.seenPlaying = false; player.playPending = null; player.lastPlaying = null; player.bufferedAt = null;
            setVideoStatus(window.HangoutYouTube?.failureMessage(error, { canChooseVideo: Boolean(isOp()) })
                ?? 'The video player couldn’t load. Check your connection, then retry.');
            const video = state.room.video;
            if (video?.source.kind === 'yt' && key === `yt:${video.source.id}`) showWatchLink(video);
            showVideoPrompt('Retry video', restoreFocus);
        }

        async function ensureSource(video, retry = false) {
            const { source } = video;
            if (!state.ch || source.kind !== 'yt' || !/^[A-Za-z0-9_-]{11}$/.test(source.id || '')) return false;
            const key = `${source.kind}:${source.id}`;
            if (player.key === key) {
                if (player.failedKey === key && !retry) {
                    showWatchLink(video);
                    return false;
                }
                if (player.loading) return player.loading;
                if (player.readyKey === key) return true;
            }
            player.key = key;
            clearBufferingRetry();
            ui.waiting.hidden = true;
            ui.playerWrap.hidden = false;
            if (state.kind === 'watch') {
                ui.submit.textContent = 'Switch video';
                ui.watchGuide.hidden = true;
            }
            const focused = document.activeElement;
            setVideoStatus('Loading YouTube…');
            if ([ui.yt, ui.tap, ui.sound, ui.roomPlayback, ui.watchLink].includes(focused) || ui.jump.contains(focused) || ui.lessonBar.contains(focused)) {
                ui.videoStatus.focus({ preventScroll: true });
            }
            ui.jump.hidden = true;
            clearWatchLink();
            ui.bobPicks.dataset.current = source.id;
            for (const lesson of ui.bobPicks.querySelectorAll('[data-lesson]')) {
                lesson.setAttribute('aria-pressed', String(lesson.dataset.lesson === source.id));
            }
            player.readyKey = ''; player.failedKey = '';
            player.autoplayBlocked = false;
            player.seenPlaying = false; player.playPending = null; player.lastPlaying = null; player.bufferedAt = null; player.seekAt = -Infinity; player.seekPending = false;
            player.cuedPosition = null;
            ui.tap.hidden = true;
            player.kind = 'yt';
            player.yt = null;
            drawVideoSound();
            const generation = roomGeneration;
            const loading = (async () => {
                try {
                    if (!window.HangoutYouTube?.create) {
                        await loadVideoHelper();
                        if (generation !== roomGeneration || !state.ch || player.key !== key) return false;
                    }
                    youtube ??= createYouTube();
                    const instance = await youtube.select(source.id);
                    if (!instance || generation !== roomGeneration || !state.ch || player.key !== key) return false;
                    // A host's new source replaces the iframe. Restore this visitor's
                    // mute choice before the replacement receives any playback command.
                    if (explicitlyMutedVideo()) instance.mute?.();
                    player.yt = instance; player.readyKey = key;
                    ui.jump.hidden = false;
                    drawLessonBar();
                    const loadingFocused = document.activeElement === ui.videoStatus;
                    setVideoStatus('');
                    drawVideoSound();
                    if (loadingFocused) {
                        const control = ui.sound.hidden ? ui.yt : ui.sound;
                        control.focus({ preventScroll: true });
                    }
                    return true;
                } catch (error) {
                    if (generation === roomGeneration) videoFailure(key, error);
                    return false;
                }
            })();
            player.loading = loading;
            try { return await loading; }
            finally { if (player.loading === loading) player.loading = null; }
        }

        function localTime() { return player.yt && player.yt.getCurrentTime ? player.yt.getCurrentTime() || 0 : 0; }
        function localState() { return player.yt?.getPlayerState?.(); }
        function rememberPlayingPosition(pos) {
            player.lastPlaying = { pos, at: performance.now() };
        }
        function hold(fn) { player.applying = performance.now() + 900; fn(); }
        function seekTo(s) { hold(() => player.yt.seekTo(s, true)); }
        function playLocal() {
            player.playPending = performance.now();
            hold(() => player.yt.playVideo());
        }
        function pauseLocal() {
            player.playPending = null;
            hold(() => player.yt.pauseVideo());
        }

        async function syncToState(force, retry = false, previous = null) {
            const requested = state.room.video;
            if (!requested) return;
            const generation = roomGeneration;
            const sourceKey = `${requested.source.kind}:${requested.source.id}`;
            // Keep playVideo in the original click when the player is ready.
            if (player.readyKey !== sourceKey && !await ensureSource(requested, retry)) return;
            const v = state.room.video;
            if (generation !== roomGeneration || v !== requested || player.readyKey !== sourceKey) return;
            const phase = localState();
            const want = H.expectedPosition(v, state.clock.relayNow());
            const needsSeek = force || H.needsCorrection(localTime(), want);
            if (!v.playing) {
                dismissBufferingRetry();
                player.autoplayBlocked = false;
                player.seekPending = false;
                hideVideoPrompt();
                const active = phase === YT.PLAYING || phase === YT.BUFFERING || player.playPending !== null;
                if (active) pauseLocal();
                if (phase === YT.UNSTARTED || phase === YT.CUED) {
                    // Seeking a cued player starts playback. Update its cue
                    // while the room is paused, including after a host scrub.
                    if (player.cuedPosition !== want) {
                        player.cuedPosition = want;
                        hold(() => player.yt.cueVideoById(v.source.id, want));
                    }
                    return;
                }
                if (needsSeek) {
                    seekTo(want);
                    if (!active && phase !== YT.PAUSED) pauseLocal();
                }
                return;
            }
            if (phase === YT.ENDED) {
                // An advancing room clock does not restart a finished video.
                // A host update back inside the video can still resume playback.
                const duration = player.yt.getDuration?.();
                if (Number.isFinite(duration) && duration > 0 && want >= duration) return;
            }
            const buffering = !retry && updateBufferingRetry(v, phase);
            if (!retry && player.autoplayBlocked) return;
            if (buffering) {
                // A second confirmed jump can escape a stalled seek. Never
                // restart buffering for a clock tick, duplicate or first load.
                if (!force || !player.seekPending || !previous?.playing || previous.source.id !== v.source.id ||
                    !H.needsCorrection(H.expectedPosition(previous, v.t), v.pos)) return;
            } else if (phase !== YT.PLAYING) {
                // The first playing event can align to the current timeline.
                // Seeking before then may restart buffering or be ignored.
                if (player.playPending === null || retry) playLocal();
                return;
            }
            const now = performance.now();
            const settled = now - player.seekAt >= VIDEO_SYNC_MS;
            if (settled) player.seekPending = false;
            if (needsSeek && (force || settled)) {
                player.seekAt = now;
                player.seekPending = true;
                player.seekTarget = want;
                seekTo(want);
            }
        }

        function clearVideoSelections() {
            clearTimeout(videoSelectionTimer);
            pendingVideoSelections.length = 0;
        }

        function confirmVideoSelection(id, pos) {
            // Relay echoes are ordered. Match the earliest copy so a rapid
            // A → B → A does not confirm the final A from the first echo.
            const index = pendingVideoSelections.findIndex(choice => choice.id === id && choice.start === pos);
            if (index < 0) return;
            const choice = pendingVideoSelections[index];
            pendingVideoSelections.splice(0, index + 1);
            if (pendingVideoSelections.length) return;
            clearTimeout(videoSelectionTimer);
            if (choice.link !== undefined) {
                if (ui.url.value === choice.link) {
                    ui.watchStart.hidden = true;
                    ui.url.value = '';
                    if (ui.load.contains(document.activeElement)) {
                        ui.video.focus({ preventScroll: true });
                        ui.video.scrollIntoView({ block: 'start', behavior: 'instant' });
                    }
                }
            } else if (ui.lessonPicker.open && document.activeElement === choice.focusAtSelection) {
                // A delayed confirmation must not interrupt newer keyboard navigation.
                const summary = ui.lessonPicker.querySelector('summary');
                const focusInPicker = ui.bobPicks.contains(document.activeElement);
                ui.lessonPicker.open = false;
                if (focusInPicker) summary.focus({ preventScroll: true });
                if (summary.getClientRects().length) summary.scrollIntoView({ block: 'nearest', behavior: 'instant' });
            }
        }

        function watchStartTime() {
            const link = ui.url.value.trim();
            if (state.kind !== 'watch' || !H.parseYouTubeId(link) || !link.includes(':')) return 0;
            const url = new URL(link);
            const raw = url.searchParams.get('t') || url.searchParams.get('start') ||
                new URLSearchParams(url.hash.slice(1)).get('t');
            if (!raw) return 0;
            const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(raw);
            if (!match) return 0;
            const seconds = Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0);
            return seconds <= 86400 ? seconds : 0;
        }

        function chooseVideo(id, link, start = 0) {
            const focusAtSelection = document.activeElement;
            if (!hostVideo({ kind: 'yt', id }, true, start)) return;
            pendingVideoJump = null;
            pendingVideoSelections.push({ id, link, start, focusAtSelection });
            clearTimeout(videoSelectionTimer);
            // Recover normal controls when a choice was dropped without an echo.
            videoSelectionTimer = setTimeout(clearVideoSelections, VIDEO_SELECTION_MS);
        }

        function hostVideo(source, playing, pos, expectedVideo, jump) {
            if (!isOp()) return false;
            // The relay echoes every accepted video update. Room playback
            // timestamps must come from that echo: even a small positive
            // clock estimate can make the real source change look stale.
            clearTimeout(videoPublishTimer);
            return actSend({ kind: 'video', source, playing, pos }, () => {
                if (jump) jump.sent = true;
                const shared = state.room.video?.source;
                if (shared?.id === source.id && player.failedKey === `${source.kind}:${source.id}`) {
                    syncToState(true, true);
                }
            }, { expectedVideo });
        }

        function requestVideoJump(source, playing, pos) {
            const previousJump = pendingVideoJump;
            pendingVideoJump = { sourceId: source.id, playing, pos, requestedAt: performance.now(), video: null, sent: false };
            if (!hostVideo(source, playing, pos, state.room.video, pendingVideoJump)) pendingVideoJump = previousJump;
        }

        function clearBufferingRetry() {
            const offered = player.bufferingRetry;
            player.bufferingSince = null;
            player.bufferingRetry = false;
            return offered;
        }

        function dismissBufferingRetry() {
            if (!clearBufferingRetry()) return false;
            setVideoStatus('');
            if (document.activeElement === ui.watchLink) {
                const control = ui.sound.hidden ? ui.yt : ui.sound;
                control.focus({ preventScroll: true });
            }
            clearWatchLink();
            return true;
        }

        function updateBufferingRetry(video, phase) {
            if (!video?.playing || phase !== YT.BUFFERING) {
                if (dismissBufferingRetry()) hideVideoPrompt();
                return false;
            }
            const now = performance.now();
            player.bufferingSince ??= now;
            if (!player.bufferingRetry && now - player.bufferingSince >= PLAY_START_MS) {
                player.bufferingRetry = true;
                player.playPending = null;
                const hadFocus = document.activeElement === ui.yt;
                setVideoStatus('Video is still buffering. You can retry here or open YouTube in a new tab.');
                showVideoPrompt('Retry video', hadFocus);
            }
            if (player.bufferingRetry) showWatchLink(video, true);
            return true;
        }

        function onYtAutoplayBlocked() {
            const v = state.room.video;
            if (!state.ch || player.playPending === null || localState() === YT.PLAYING || !v?.playing || v.source.kind !== 'yt'
                || player.readyKey !== `${v.source.kind}:${v.source.id}`) return;
            // Policy denial is local, not a request to pause everyone else.
            player.playPending = null;
            player.autoplayBlocked = true;
            showVideoPrompt(explicitlyMutedVideo() ? 'Play muted' : 'Play with sound');
            drawLessonBar();
        }
        function publishVideoPosition(v, fromEvent = false) {
            if (document.visibilityState === 'hidden') return;
            // Until the relay echoes the choice, the old player can still
            // report positions. Sending them would restore the previous video.
            if (pendingVideoSelections.length || (pendingPlayback?.video === v && awaitingVideoUpdate(v))) return;
            const phase = localState();
            if (phase !== YT.PLAYING && phase !== YT.PAUSED && phase !== YT.ENDED) return;
            const playing = phase === YT.PLAYING, pos = localTime();
            if (!playing && v.playing && player.playPending !== null) return;
            if (playing && v.playing && player.seekPending && performance.now() - player.seekAt < VIDEO_SYNC_MS) return;
            const want = H.expectedPosition(v, state.clock.relayNow());
            const jump = pendingVideoJump;
            if (jump?.video === v && H.needsCorrection(pos, want)) {
                // YouTube can retain its pre-seek position while the new frame
                // loads. Preserve the shared jump and allow the host to play
                // or pause at that position without echoing the old time.
                if (phase !== YT.ENDED && playing !== v.playing) requestVideoJump(v.source, playing, want);
                // A long seek can resume at the original target while guests
                // kept playing. Catch up locally after the usual settle window.
                else if (playing && v.playing) void syncToState(false);
                return;
            }
            if (jump && !jump.video && performance.now() - jump.requestedAt < VIDEO_SELECTION_MS) return;
            pendingVideoJump = null;
            if (playing && v.playing) rememberPlayingPosition(pos);
            if (playing === v.playing) {
                const echoed = performance.now() < player.applying && Math.abs(pos - want) < 2;
                // Opposite host controls still count during our own sync window.
                if (fromEvent ? echoed : !H.needsCorrection(pos, want)) return;
            }
            actSend({ kind: 'video', source: v.source, playing, pos }, null, { fromPlayer: true });
        }
        function onYtState(ev) {
            if (!state.ch || ev.target !== player.yt || ev.data !== localState()) return;
            const video = state.room.video;
            const host = isOp();
            // A programmatic resume can report the position from before a co-host's seek.
            const followOnPlay = ev.data === YT.PLAYING && (!player.seenPlaying || player.playPending !== null);
            if (ev.data === YT.BUFFERING && player.bufferedAt === null && host && video?.playing
                && player.lastPlaying && !player.seekPending) {
                const pos = localTime();
                const last = player.lastPlaying;
                const projected = last.pos + (performance.now() - last.at) / 1000;
                // A scrub can start buffering near the room position. Also
                // check that the local player was advancing without a jump.
                if (!H.needsCorrection(pos, projected, HOST_BUFFER_POSITION_TOLERANCE) &&
                    !H.needsCorrection(pos, H.expectedPosition(video, state.clock.relayNow()))) player.bufferedAt = pos;
            }
            const bufferedAt = player.bufferedAt;
            if (ev.data !== YT.BUFFERING) player.bufferedAt = null;
            if (ev.data === YT.PLAYING) {
                if (host && video?.playing) rememberPlayingPosition(localTime());
                // A seek can buffer again. Let playback settle after it
                // resumes before another automatic correction.
                if (player.seekPending) {
                    // A local catch-up seek can itself buffer. If playback resumes
                    // on its old target, keep following the room instead of
                    // publishing a rewind. A deliberate scrub lands elsewhere.
                    if (host && video?.playing && !pendingVideoJump &&
                        !H.needsCorrection(localTime(), player.seekTarget) &&
                        H.needsCorrection(localTime(), H.expectedPosition(video, state.clock.relayNow()))) {
                        pendingVideoJump = { video };
                    }
                    player.seekPending = false;
                    player.seekAt = performance.now();
                }
                player.seenPlaying = true; player.playPending = null; player.autoplayBlocked = false; player.cuedPosition = null;
                hideVideoPrompt();
            } else drawVideoSound();
            updateBufferingRetry(video, ev.data);
            drawLessonBar();
            // A newly mounted host player can also be joining an in-progress
            // lesson. Follow the room before publishing any provider position.
            if (followOnPlay && video?.playing) {
                void syncToState(false);
                return;
            }
            if (host && ev.data === YT.PLAYING && video?.playing && bufferedAt !== null
                && !H.needsCorrection(localTime(), bufferedAt)
                && H.needsCorrection(localTime(), H.expectedPosition(video, state.clock.relayNow()))) {
                // Recover a stalled host locally. A genuine scrub changes the
                // provider position and still controls the shared timeline.
                clearTimeout(videoPublishTimer);
                void syncToState(true);
                return;
            }
            if (!host) {
                if (ev.data === YT.PLAYING) void syncToState(false);
                return;
            }
            if (player.autoplayBlocked || !state.room.video || (!player.seenPlaying && state.room.video.playing)
                || player.readyKey !== `${state.room.video.source.kind}:${state.room.video.source.id}`) return;
            if (ev.data !== YT.PLAYING && ev.data !== YT.PAUSED) return;
            clearTimeout(videoPublishTimer);
            const channel = state.ch, generation = roomGeneration, instance = player.yt, key = player.readyKey;
            videoPublishTimer = setTimeout(() => {
                if (generation === roomGeneration && state.ch === channel && isOp() && !player.autoplayBlocked && state.room.video
                    && player.yt === instance && player.readyKey === key && key === `${state.room.video.source.kind}:${state.room.video.source.id}`) {
                    publishVideoPosition(state.room.video, true);
                }
            }, 100);
        }
        setInterval(() => {
            drawLessonBar();
            drawVideoSound(); // YouTube does not publish a local volume-change event.
            const v = state.room.video;
            if (v && player.failedKey === 'yt:' + v.source.id) showWatchLink(v);
            if (!updateBufferingRetry(v, localState()) && player.playPending !== null
                && performance.now() - player.playPending >= PLAY_START_MS) onYtAutoplayBlocked();
            if (!isOp()) return syncToState(false);
            if (!v || !player.yt || (!player.seenPlaying && v.playing) || player.autoplayBlocked
                || player.readyKey !== `${v.source.kind}:${v.source.id}` || performance.now() < player.applying) return;
            // YouTube does not reliably emit a state change when a paused
            // player is scrubbed. Publish the host's changed position instead
            // of correcting the host back to the previous shared position.
            publishVideoPosition(v);
        }, VIDEO_SYNC_MS);

        /* ---- P2P video (cameras only) ---- */
        function releaseIdleCameraRelay() {
            // A receive-only peer can retire between local consent and the
            // server's camera acknowledgement. Reuse its grant during that
            // handoff so the first renewal still fits the device rate limit.
            if (state.camOn || state.stream || state.pcs.size || !turnInit ||
                (jamRelay() && pendingCamera?.waiting && !pendingCamera.discarded)) return;
            const client = turnClient;
            turnInit = turnClient = state.ice = null;
            client?.stop();
            if (ui.relayStatus.textContent.startsWith('Camera relay ')) ui.relayStatus.textContent = '';
        }

        const jamRelay = () => state.kind === 'jam' && deps.jamCameraTurn === true;

        async function iceServers() {
            if ((!turnUrl && !jamRelay()) || !state.ch) return state.ice = STUN;
            const generation = roomGeneration;
            if (!turnInit) turnInit = (async () => {
                const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`hangout-channel:${state.ch.toLowerCase()}`));
                if (generation !== roomGeneration || turnInit !== request) return null;
                const room = [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
                const owner = turnClient = window.HangoutTurn.createTurnClient({
                    url: jamRelay() ? '/jam-camera-turn' : turnUrl, preview: previewKey,
                    room: jamRelay() ? state.ch : room,
                    getDevice: () => { try { return localStorage.getItem('hangout-dev'); } catch (_) { return ''; } },
                    onChange: (ice) => {
                        if (generation !== roomGeneration || turnClient !== owner) return;
                        state.ice = ice;
                        for (const { pc } of state.pcs.values()) {
                            try { pc.setConfiguration({ ...pc.getConfiguration(), iceServers: ice }); if (pc.localDescription) pc.restartIce(); } catch (_) { /* closed peer */ }
                        }
                    },
                    onStatus: (status) => {
                        if (generation !== roomGeneration || turnClient !== owner) return;
                        ui.relayStatus.textContent = status === 'ready' ? 'Camera relay available for connections that need it.'
                            : 'Camera relay unavailable for now. Direct connections, chat and drawing remain available.';
                    }
                });
                return turnClient;
            })();
            const request = turnInit;
            const client = await request;
            const ice = client ? await client.get() : STUN;
            if (generation === roomGeneration && request === turnInit) state.ice = ice;
            return ice;
        }

        async function captureCamera() {
            return navigator.mediaDevices.getUserMedia({ video: CAM, audio: false });
        }

        function discardCapture(capture) {
            if (!capture || capture.discarded) return;
            capture.discarded = true;
            clearTimeout(capture.timer);
            capture.stream?.getTracks().forEach(track => track.stop());
            capture.stream = null;
        }

        function cancelPendingCam() {
            if (pendingCamera?.waiting) {
                discardCapture(pendingCamera);
                releaseIdleCameraRelay();
            }
        }

        function cameraInUse(ch) {
            return ch === state.ch && (state.camOn || !!state.stream || !!pendingCamera && !pendingCamera.discarded);
        }

        function prepareCam(ch, waiting = true, streamRequest = null) {
            // A caller receiving null still owns its stream. Never return an
            // earlier request as if it accepted a newly requested stream.
            if (ch !== state.ch || ch !== app.active || cameraInUse(ch)) return null;
            const capture = { waiting, discarded: false, stream: null, timer: null };
            pendingCamera = capture;
            // Open the device inside the confirm click. Keep tracks local
            // until the relay accepts the room's camera request.
            capture.ready = (streamRequest || captureCamera()).then(stream => {
                if (capture.discarded) {
                    stream?.getTracks().forEach(track => track.stop());
                    return null;
                }
                return capture.stream = stream;
            }, () => null);
            if (waiting) capture.timer = setTimeout(() => {
                discardCapture(capture);
                releaseIdleCameraRelay();
                cameraFailureNotice = 'Camera request was not confirmed. Try again.';
                activityNotice(cameraFailureNotice);
            }, 8000);
            return capture;
        }

        function cameraFailed(notice) {
            state.camOn = false;
            const channel = state.ch, c = app.chans.get(channel);
            if (c) c.myCam = false;
            stopCam();
            try {
                if (typeof deps.onCameraFailure === 'function') deps.onCameraFailure(channel);
                else send({ t: 'cam', ch: channel, on: false });
            } catch { /* Capture is already off; no automatic retry. */ }
            cameraFailureNotice = notice;
            activityNotice(notice);
        }

        async function startCam(capture = null) {
            const generation = roomGeneration, version = ++captureVersion;
            const current = () => state.camOn && generation === roomGeneration && version === captureVersion && state.ch === app.active;
            try {
                // A server-initiated update can still arrive without a local
                // request. Explicit starts and switches already opened capture.
                if (!capture) await iceServers();
                if (state.stream || !current()) return;
                if (cameraFailureNotice && ui.relayStatus.textContent === cameraFailureNotice) activityNotice('');
                cameraFailureNotice = '';
                const got = capture ? await capture.ready : await captureCamera();
                if (!current()) {
                    if (!capture) got.getTracks().forEach(track => track.stop());
                    return;
                }
                if (!got) throw new Error('Camera capture failed');
                if (capture) {
                    await iceServers();
                    if (!current()) return;
                }
                state.stream = got;
                const tracks = got.getVideoTracks();
                if (!tracks.some(track => track.readyState === 'live')) throw new Error('Camera capture failed');
                pendingCamera = null;
                for (const track of tracks) track.addEventListener('ended', () => {
                    if (current() && state.stream === got && tracks.every(video => video.readyState === 'ended')) {
                        cameraFailed('Camera stopped. Check your camera connection or permissions, then turn it on again.');
                    }
                }, { once: true });
                // Signaling can create a receive-only pair while the browser
                // permission/capture promise is pending. Add our opted-in
                // tracks to those current pairs too, without another capture.
                for (const entry of state.pcs.values()) entry.attachLocalTracks();
                refreshAv();
            } catch {
                // An old permission result must not turn off a newer camera or
                // change another room. Current failure always retires capture
                // locally, even when its off notification cannot be delivered.
                if (!current()) return;
                cameraFailed('Camera could not start. It is off in this tab. Check camera permissions or device availability, then choose the camera button to try again.');
            }
        }

        function stopCam() {
            captureVersion += 1;
            discardCapture(pendingCamera);
            pendingCamera = null;
            const hadCamera = !!state.stream;
            if (state.stream) state.stream.getTracks().forEach((t) => t.stop());
            state.stream = null;
            for (const [id, entry] of state.pcs) {
                // A failed local permission request can overlap an incoming
                // camera offer. Keep that receive-only negotiation intact.
                if (!entry.current() || !state.peers.has(id) || (hadCamera && entry.pc.connectionState !== 'connected')) closePc(id);
                else if (hadCamera) for (const sender of entry.pc.getSenders()) if (sender.track) entry.pc.removeTrack(sender);
            }
            releaseIdleCameraRelay();
            layoutTiles();
        }

        function refreshAv() {
            const c = app.chans.get(state.ch);
            const ids = new Set((c && c.names || []).filter((n) => n.cam && n.id && mediaPeerAllowed(n.id)).map((n) => n.id));
            if (state.camOn && state.myId) ids.add(state.myId);
            state.peers = ids;
            // A camera sender calls everyone in the active room. Viewers can
            // receive video without opening their own camera.
            if (state.camOn && state.stream) {
                for (const id of state.names.keys()) openPc(id);
            }
            // An existing receiver need not publish their own camera. Preserve
            // that current allowed pair while our opted-in capture is active.
            for (const [id, entry] of [...state.pcs]) if (!entry.current() || !ids.has(id) && !(state.camOn && state.stream)) closePc(id);
            layoutTiles();
        }

        function mediaPeerAllowed(id) {
            const c = app.chans.get(state.ch);
            return state.names.has(id) && !(Array.isArray(c?.mediaBlocked) && c.mediaBlocked.includes(id));
        }

        // Headless WebKit can crash receiving a VP8 camera alongside talk.
        // Prefer H.264 in offers without excluding any negotiated fallback.
        function preferCameraCodec(pc, sender) {
            if (sender?.track?.kind !== 'video') return;
            try {
                const tx = pc.getTransceivers?.().find(t => t.sender === sender);
                if (!tx?.setCodecPreferences) return;
                const codecs = window.RTCRtpSender?.getCapabilities?.('video')?.codecs;
                const h264 = codec => codec.mimeType.toLowerCase() === 'video/h264';
                if (!codecs?.some(h264) || h264(codecs[0])) return;
                tx.setCodecPreferences([...codecs.filter(h264), ...codecs.filter(codec => !h264(codec))]);
            } catch {
                // Older engines may expose capabilities but reject the list.
                // Keep the attached track and browser defaults in that case.
            }
        }

        function openPc(id, { passive = false } = {}) {
            if (!state.ch || state.ch !== app.active || state.pcs.has(id) || id === state.myId || !mediaPeerAllowed(id)) return;
            const channel = state.ch, generation = roomGeneration;
            const pc = new RTCPeerConnection({ iceServers: state.ice || STUN });
            const polite = (state.myId || '') > id;
            const entry = { pc, polite, remoteReady: !passive, makingOffer: false, offerNeeded: false, remoteOfferJobs: 0, localOperation: null, settingRemoteAnswer: false, ignoreOffer: false, descriptionEpoch: 0, pendingIce: [], stream: new MediaStream() };
            entry.current = () => generation === roomGeneration && state.ch === channel && app.active === channel && state.pcs.get(id) === entry && mediaPeerAllowed(id);
            entry.attachLocalTracks = () => {
                if (!entry.current() || !entry.remoteReady || !state.stream) return;
                for (const track of state.stream.getTracks()) {
                    if (pc.getSenders().some(sender => sender.track === track)) continue;
                    preferCameraCodec(pc, pc.addTrack(track, state.stream));
                }
            };
            entry.writeLocalDescription = async description => {
                // Publish ownership before native invocation: native wrappers can
                // synchronously deliver a peer offer before returning a promise.
                while (entry.localOperation) {
                    await entry.localOperation.done;
                    if (!entry.current()) return;
                }
                if (!entry.current()) return;
                if (description?.type === 'rollback' && (pc.signalingState !== 'have-local-offer' || entry.settingRemoteAnswer)) return;
                let finish;
                const operation = { done: new Promise(resolve => { finish = resolve; }), finish: () => finish() };
                entry.localOperation = operation;
                try {
                    await (description === undefined ? pc.setLocalDescription() : pc.setLocalDescription(description));
                } finally {
                    if (entry.localOperation === operation) entry.localOperation = null;
                    operation.finish();
                }
            };
            entry.signal = message => {
                if (entry.current()) send({ t: 'act', ch: channel, kind: 'rtc', to: id, ...message }, entry,
                    message.sdp?.type === 'answer' ? () => entry.pumpOffer() : null);
            };
            state.pcs.set(id, entry);
            pc.onicecandidate = (e) => { if (entry.current() && e.candidate) entry.signal({ ice: e.candidate.toJSON() }); };
            // The camera link is independent of room talk and Jam music.
            // Retry a failed direct path once. A later manual retry is paced.
            entry.reconnect = () => {
                if (!entry.current() || !entry.remoteReady || pc.signalingState !== 'stable'
                    || typeof pc.restartIce !== 'function' || Date.now() - (entry.lastRetry || 0) < 8000) return false;
                try {
                    entry.lastRetry = Date.now();
                    pc.restartIce();
                    return true;
                } catch { return false; }
            };
            pc.onconnectionstatechange = pc.oniceconnectionstatechange = () => {
                if (!entry.current()) return;
                if ((pc.iceConnectionState === 'failed' || pc.connectionState === 'failed')
                    && !entry.autoRetried && !polite && entry.reconnect()) entry.autoRetried = true;
                layoutTiles.view?.rows.get(id)?.refresh?.();
                updateSendStatus();
            };
            pc.ontrack = (e) => {
                if (!entry.current()) { e.track.stop(); return; }
                entry.stream = e.streams?.[0] || entry.stream;
                if (!entry.stream.getTracks().includes(e.track)) entry.stream.addTrack(e.track);
                layoutTiles();
            };
            entry.pumpOffer = async () => {
                // Accepted remote offers own SRD through answer publication.
                // A paced answer must get its raw send attempt before another
                // local description invalidates its queued SDP identity/epoch.
                if (!entry.current() || !entry.remoteReady || !entry.offerNeeded || entry.makingOffer || entry.remoteOfferJobs || pc.signalingState !== 'stable'
                    || activity.queue.some(item => item.entry === entry && item.sdp?.type === 'answer')) return;
                entry.offerNeeded = false;
                entry.makingOffer = true;
                let failed = false;
                try {
                    const epoch = ++entry.descriptionEpoch;
                    // Let the native operation choose its current offer/answer
                    // atomically; a separately awaited offer can already be stale.
                    await entry.writeLocalDescription();
                    if (entry.current() && entry.descriptionEpoch === epoch) entry.signal({ sdp: pc.localDescription.toJSON() });
                } catch (e) { failed = true; entry.offerNeeded = entry.current(); }
                finally {
                    entry.makingOffer = false;
                    // Keep failure debt for a later genuine event, never a
                    // same-failure retry loop. New work during await is latched.
                    if (!failed) entry.pumpOffer();
                }
            };
            pc.onnegotiationneeded = () => {
                if (!entry.current()) return;
                entry.offerNeeded = true;
                return entry.pumpOffer();
            };
            entry.attachLocalTracks();
            // An incoming offer creates its receiver through native SRD. An
            // empty PC created by early ICE must not invent a competing offer
            // while the visitor's opted-in camera capture is still pending.
            return entry;
        }

        async function onRtc(from, msg) {
            if (!mediaPeerAllowed(from)) return;
            const operationChannel = state.ch, operationGeneration = roomGeneration;
            if (!state.pcs.has(from)) openPc(from, { passive: true });
            let entry = state.pcs.get(from);
            if (!entry?.current()) return;
            let pc = entry.pc;
            try {
                if (msg.sdp) {
                    if (msg.sdp.type === 'answer' && !entry.remoteReady) { closePc(from, entry); return; }
                    const readyForOffer = !entry.makingOffer && (pc.signalingState === 'stable' || entry.settingRemoteAnswer);
                    const collision = msg.sdp.type === 'offer' && !readyForOffer;
                    entry.ignoreOffer = collision && !entry.polite;
                    if (entry.ignoreOffer) return;
                    const offer = msg.sdp.type === 'offer';
                    if (offer) { entry.descriptionEpoch += 1; entry.remoteOfferJobs += 1; }
                    let offerOwner = offer ? entry : null;
                    const answer = msg.sdp.type === 'answer';
                    let completed = false;
                    try {
                        if (offer) {
                            const localOperation = entry.localOperation;
                            if (localOperation) await localOperation.done;
                            if (!entry.current()) return;
                            if (pc.signalingState === 'have-local-offer' && !entry.settingRemoteAnswer) {
                                if (collision && entry.polite && !pc.currentRemoteDescription && !pc.remoteDescription) {
                                    // Initial polite glare has no negotiated remote
                                    // transport to preserve. Retire only this pair;
                                    // its fresh answerer waits for SRD before tracks.
                                    const retired = entry, earlyIce = retired.pendingIce.slice(0, 64);
                                    if (!closePc(from, retired)) return;
                                    if (operationGeneration !== roomGeneration || operationChannel !== state.ch || app.active !== operationChannel || !mediaPeerAllowed(from)) return;
                                    const fresh = openPc(from, { passive: true });
                                    if (!fresh?.current()) { if (fresh) closePc(from, fresh); return; }
                                    // Transfer this handler's counter only after
                                    // allocation succeeds; old callbacks own theirs.
                                    offerOwner.remoteOfferJobs -= 1;
                                    entry = fresh; pc = fresh.pc; offerOwner = fresh;
                                    entry.remoteOfferJobs += 1; entry.descriptionEpoch += 1;
                                    entry.pendingIce.push(...earlyIce);
                                } else {
                                    await entry.writeLocalDescription({ type: 'rollback' });
                                    if (!entry.current()) return;
                                }
                            }
                        }
                        if (answer) entry.settingRemoteAnswer = true;
                        try { await pc.setRemoteDescription(msg.sdp); }
                        finally { if (answer) entry.settingRemoteAnswer = false; }
                        if (!entry.current()) return;
                        // A viewer may never enable capture. Give its first accepted
                        // camera offer the same room-scoped relay as a sender.
                        // Never request credentials for early ICE alone.
                        if (offer && (turnUrl || jamRelay()) && !state.ice && !state.camOn) {
                            try { await iceServers(); } catch { /* direct ICE remains available */ }
                            if (!entry.current()) return;
                        }
                        entry.remoteReady = true; entry.attachLocalTracks();
                        for (const ice of entry.pendingIce.splice(0)) {
                            try { await pc.addIceCandidate(ice); } catch (_) { /* stale negotiation */ }
                            if (!entry.current()) return;
                        }
                        if (offer) {
                            // Track changes already pending are covered by this
                            // native answer. Later events retain separate debt.
                            entry.offerNeeded = false;
                            const epoch = ++entry.descriptionEpoch;
                            await entry.writeLocalDescription();
                            if (entry.current() && entry.descriptionEpoch === epoch) entry.signal({ sdp: pc.localDescription.toJSON() });
                        }
                        completed = true;
                    } finally {
                        if (offerOwner) offerOwner.remoteOfferJobs -= 1;
                        if (completed) entry.pumpOffer();
                    }
                } else if (msg.ice) {
                    if (!pc.remoteDescription) { if (entry.pendingIce.length < 64) entry.pendingIce.push(msg.ice); }
                    else await pc.addIceCandidate(msg.ice);
                }
            } catch (e) { /* */ }
        }

        function closePc(id, expected = null) {
            const e = state.pcs.get(id);
            if (expected && e !== expected) return false;
            state.pcs.delete(id);
            if (e) {
                e.offerNeeded = false;
                const localOperation = e.localOperation; e.localOperation = null;
                localOperation?.finish();
                purgeActivity(e);
                e.pc.onconnectionstatechange = e.pc.oniceconnectionstatechange = null; e.pc.onicecandidate = null; e.pc.ontrack = null; e.pc.onnegotiationneeded = null;
                e.pendingIce.length = 0;
                e.stream.getTracks().forEach(track => track.stop());
                e.pc.close();
            }
            releaseIdleCameraRelay();
            layoutTiles();
            return true;
        }

        function retireCameraFocus(activity) {
            const candidates = [$('[data-palette-open]'), $('[data-text]'), document.querySelector('.phonetabs [aria-current="true"]'), activity?.querySelector('summary')];
            const fallback = candidates.find(element => element && !element.disabled && !element.closest('[hidden], [inert]')
                && element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden');
            fallback?.focus({ preventScroll: true });
        }

        function resetCameraPresentation() {
            const activity = ui.tiles.closest('[data-activity]');
            const strip = ui.tiles.closest('[data-act-camera-strip]');
            const wasFocused = ui.tiles.contains(document.activeElement);
            const view = layoutTiles.view;
            if (view) {
                for (const row of view.rows.values()) removeCameraRow(row);
                view.rows.clear(); view.scrollLeft = 0;
            }
            ui.tiles.replaceChildren(); ui.tiles.scrollLeft = 0; ui.tiles.tabIndex = -1;
            ui.tiles.setAttribute('aria-describedby', 'lobby-camera-count');
            if (strip) {
                strip.hidden = true;
                const count = strip.querySelector('[data-act-camera-count]'); if (count) count.textContent = 'Cameras (0)';
                const hint = strip.querySelector('[data-act-camera-hint]'); if (hint) hint.hidden = true;
                const help = strip.querySelector('#lobby-camera-scroll-help'); if (help) help.hidden = true;
            }
            const summary = $('[data-act-camera-summary]'); if (summary) { summary.hidden = true; summary.textContent = ''; }
            if (activity) activity.scrollTop = 0;
            if (wasFocused) retireCameraFocus(activity);
        }

        function updateSendStatus() {
            const self = layoutTiles.view?.rows.get('self');
            if (!self) return;
            const failed = [...state.pcs.values()].some(({ pc }) =>
                pc.connectionState === 'failed' || pc.iceConnectionState === 'failed');
            self.feedback.textContent = failed ? 'Some people may not see your camera. Audio is separate.' : '';
        }

        // A peer can remain connected with a stale last frame. Observe only
        // decoder progress, never pixels. Repair a missing player once.
        function watchDelivery(row) {
            if (!row.peer?.pc.getStats) return () => {};
            let previous, missed = 0, active = true, pending = false;
            const setStalled = value => {
                if (row.stalled === value) return;
                row.stalled = value;
                row.refresh();
            };
            const reset = () => {
                previous = undefined;
                missed = 0;
                setStalled(false);
            };
            // WebKit can keep decoding while the tile stays at HAVE_NOTHING.
            // Only repair a visible, playing tile with a live receiver. A fresh
            // stream wrapper leaves the call, camera capture and music alone.
            // A tile clipped by a scroll container still has client rects.
            // Save the one repair for when WebKit can actually present it.
            let repaired = false, onScreen = !window.IntersectionObserver;
            const observer = window.IntersectionObserver && new IntersectionObserver(entries => {
                if (!active) return;
                onScreen = entries[entries.length - 1].intersectionRatio > 0;
                if (!onScreen) reset();
            }, { threshold: [0, 0.001] });
            observer?.observe(row.video);
            const visible = () => onScreen && !document.hidden && !row.video.paused &&
                row.video.getClientRects().length && !row.track?.muted;
            const needsBinding = () => !row.video.videoWidth || row.video.readyState < 2;
            const check = async () => {
                if (pending || !active) return;
                if (!visible()) return reset();
                const peer = row.peer;
                pending = true;
                try {
                    const stats = await peer.pc.getStats();
                    if (!active || peer !== row.peer) return;
                    if (!visible()) return reset();
                    let frames = 0;
                    for (const r of stats.values()) {
                        if (r.type === 'inbound-rtp' && r.kind === 'video' && Number.isFinite(r.framesDecoded)) {
                            frames += r.framesDecoded;
                        }
                    }
                    if (needsBinding() && previous > 0 && frames > previous && !repaired &&
                        peer.current() && row.track?.readyState === 'live' && row.track.enabled &&
                        peer.pc.getReceivers().some(receiver => receiver.track === row.track)) {
                        repaired = true;
                        row.video.srcObject = new MediaStream([row.track]);
                        playCamera(row);
                        reset();
                        return;
                    }
                    missed = frames > 0 && frames === previous ? missed + 1 : 0;
                    previous = frames;
                    setStalled(missed >= 3);
                } catch {
                    if (active) reset();
                } finally { pending = false; }
            };
            const timer = setInterval(check, 2000);
            document.addEventListener('visibilitychange', reset);
            return () => {
                active = false;
                observer?.disconnect();
                clearInterval(timer);
                document.removeEventListener('visibilitychange', reset);
                row.stalled = false;
            };
        }

        function removeCameraRow(row) {
            clearTimeout(row.timer);
            row.unwatch?.();
            row.presentation?.reset();
            row.video.srcObject = null;
            row.figure.remove();
        }

        function playCamera(row, reattach = false) {
            const stream = row.video.srcObject;
            if (!stream || !row.figure.isConnected) return;
            if (reattach && row.peer && row.waiting()) {
                const restarted = row.peer.reconnect();
                row.feedback.textContent = restarted ? 'Reconnecting video…' : 'Still waiting for video. Try another network.';
                clearTimeout(row.timer);
                row.timer = setTimeout(row.refresh, 8000);
            }
            if (reattach && !row.video.videoWidth) {
                row.video.srcObject = null;
                row.video.srcObject = row.peer?.current() && row.track?.readyState === 'live'
                    ? new MediaStream([row.track]) : stream;
            }
            // A retry before metadata replaces srcObject. Only that exact
            // binding can handle the result of the play attempt below.
            const attemptedStream = row.video.srcObject;
            const track = row.track;
            row.video.play()?.catch(error => {
                if (!row.figure.isConnected || row.video.srcObject !== attemptedStream || row.track !== track || !row.video.paused) return;
                // WebKit may reject the old player source after renegotiation
                // even while the same live remote track is decoding frames.
                // Rebind once per explicit tap without starting another capture.
                if (reattach && error?.name === 'NotSupportedError' && row.peer?.current() &&
                    track?.readyState === 'live' && !track.muted && !document.hidden) {
                    // Bring the picture above the clipped edge of a scrolling Jam panel
                    // before WebKit starts its replacement player.
                    row.video.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: 'instant' });
                    row.video.muted = true;
                    row.video.srcObject = new MediaStream([track]);
                    playCamera(row);
                    return;
                }
                row.refresh();
            });
        }

        function playCameras() {
            for (const row of layoutTiles.view?.rows.values() || []) playCamera(row);
        }

        function layoutTiles() {
            const strip = ui.tiles.closest('[data-act-camera-strip]');
            const activity = ui.tiles.closest('[data-activity]');
            const countLabel = strip?.querySelector('[data-act-camera-count]');
            const hint = strip?.querySelector('[data-act-camera-hint]');
            const help = strip?.querySelector('#lobby-camera-scroll-help');
            const summaryCount = $('[data-act-camera-summary]');
            const view = layoutTiles.view ||= { rows: new Map(), nextLabel: 0, scrollLeft: 0 };
            const wasFocused = ui.tiles.contains(document.activeElement);
            if (ui.tiles.clientWidth) view.scrollLeft = ui.tiles.scrollLeft;
            const activityTop = activity?.scrollTop || 0;
            const metrics = () => {
                const measurable = ui.tiles.clientWidth > 0;
                const max = Math.max(0, ui.tiles.scrollWidth - ui.tiles.clientWidth);
                const overflowing = measurable && max > 1;
                ui.tiles.tabIndex = overflowing ? 0 : -1;
                if (hint) hint.hidden = !overflowing;
                if (help) help.hidden = !overflowing;
                ui.tiles.setAttribute('aria-describedby', overflowing ? 'lobby-camera-count lobby-camera-scroll-help' : 'lobby-camera-count');
                if (measurable) {
                    ui.tiles.scrollLeft = Math.min(view.scrollLeft, max);
                    view.scrollLeft = ui.tiles.scrollLeft;
                }
            };
            if (!view.ready) {
                view.ready = true;
                ui.tiles.addEventListener('scroll', () => { if (ui.tiles.clientWidth) view.scrollLeft = ui.tiles.scrollLeft; }, { passive: true });
                ui.tiles.addEventListener('keydown', event => {
                    if (event.target !== ui.tiles || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                    const max = Math.max(0, ui.tiles.scrollWidth - ui.tiles.clientWidth);
                    if (max <= 1 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                    const step = Math.max(1, ui.tiles.clientWidth - 32);
                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? max : ui.tiles.scrollLeft + (event.key === 'ArrowRight' ? step : -step);
                    event.preventDefault(); ui.tiles.scrollLeft = Math.max(0, Math.min(next, max)); view.scrollLeft = ui.tiles.scrollLeft;
                });
                activity?.addEventListener('toggle', metrics);
                window.addEventListener('resize', metrics);
                if (window.ResizeObserver) { view.observer = new window.ResizeObserver(metrics); view.observer.observe(ui.tiles); }
            }
            const cameras = [];
            if (state.stream && state.camOn) cameras.push({ key: 'self', stream: state.stream, self: true, name: 'You · preview' });
            for (const [id, entry] of state.pcs) {
                if (state.peers.has(id) && entry.stream.getVideoTracks().some(track => track.readyState !== 'ended')) {
                    cameras.push({ key: id, stream: entry.stream, self: false, name: nickOf(id) });
                }
            }
            const wanted = new Set(cameras.map(camera => camera.key));
            for (const [key, row] of view.rows) if (!wanted.has(key)) {
                removeCameraRow(row); view.rows.delete(key);
            }
            cameras.forEach((camera, index) => {
                let row = view.rows.get(camera.key);
                if (!row) {
                    const figure = document.createElement('figure'), video = document.createElement('video'), caption = document.createElement('figcaption');
                    figure.className = 'camera-tile'; figure.dataset.cameraKey = camera.key;
                    caption.id = `lobby-camera-caption-${++view.nextLabel}`; figure.setAttribute('aria-labelledby', caption.id);
                    // The camera strip is silent. Setting both muted flags before
                    // assigning the stream allows inline playback in Safari.
                    video.defaultMuted = true; video.muted = true; video.autoplay = true; video.playsInline = true;
                    const play = document.createElement('button');
                    play.type = 'button'; play.className = 'btn btn--small btn--ghost'; play.hidden = true;
                    play.textContent = 'Play camera';
                    const feedback = document.createElement('span');
                    feedback.className = 'camera-feedback';
                    feedback.setAttribute('role', 'status');
                    figure.append(video, caption, feedback, play);
                    row = { figure, video, caption, play, presentation: window.LobbyCamera?.attach(video) };
                    view.rows.set(camera.key, row);
                    const currentRow = row;
                    row.feedback = feedback;
                    row.waiting = () => (row.stalled && !video.paused) || !video.videoWidth || row.track?.muted || row.peer?.pc.connectionState === 'failed' ||
                        ['failed', 'disconnected'].includes(row.peer?.pc.iceConnectionState);
                    row.refresh = () => {
                        if (!figure.isConnected || !video.srcObject) return;
                        const waiting = row.peer && row.waiting();
                        const failed = row.peer?.pc.iceConnectionState === 'failed' || row.peer?.pc.connectionState === 'failed';
                        const show = waiting || video.paused || !video.videoWidth;
                        const action = waiting ? 'Reconnect camera' : 'Play camera';
                        play.textContent = action;
                        play.setAttribute('aria-label', action + ' · ' + caption.textContent);
                        play.hidden = !show;
                        if (!row.peer) return updateSendStatus();
                        feedback.textContent = waiting ? (failed
                            ? 'Video could not connect. Try another network.'
                            : row.stalled ? 'Video has stopped. Ask the sender to check their camera or try reconnecting.' : 'Waiting for video…') : '';
                    };
                    play.addEventListener('click', () => playCamera(currentRow, true));
                    video.addEventListener('loadedmetadata', () => playCamera(currentRow));
                    video.addEventListener('pause', currentRow.refresh);
                    video.addEventListener('playing', () => {
                        if (!video.videoWidth) return;
                        clearTimeout(currentRow.timer);
                        currentRow.refresh();
                    });
                }
                row.peer = camera.self ? null : state.pcs.get(camera.key);
                const track = camera.stream.getVideoTracks()[0];
                const changed = row.source !== camera.stream || !row.video.srcObject || row.track !== track;
                if (changed) {
                    clearTimeout(row.timer);
                    row.presentation?.reset();
                    row.unwatch?.();
                    row.track = track;
                    const resume = () => { if (row.track === track) { playCamera(row); row.refresh(); } };
                    track?.addEventListener?.('unmute', resume);
                    track?.addEventListener?.('mute', row.refresh);
                    const stopDelivery = watchDelivery(row);
                    row.unwatch = () => {
                        stopDelivery();
                        track?.removeEventListener?.('unmute', resume);
                        track?.removeEventListener?.('mute', row.refresh);
                    };
                    row.source = camera.stream;
                    row.video.srcObject = camera.stream;
                    row.play.hidden = true;
                    if (camera.stream) row.timer = setTimeout(row.refresh, 5000);
                }
                row.video.title = camera.name;
                row.video.setAttribute('aria-label', camera.self ? 'Your muted camera preview' : `Camera from ${camera.name}`);
                if (row.caption.textContent !== camera.name) row.caption.textContent = camera.name;
                if (ui.tiles.children[index] !== row.figure) ui.tiles.insertBefore(row.figure, ui.tiles.children[index] || null);
                if (changed) playCamera(row);
            });
            updateSendStatus();
            if (!cameras.length) { view.scrollLeft = 0; ui.tiles.scrollLeft = 0; }
            if (strip) strip.hidden = cameras.length === 0;
            if (countLabel) countLabel.textContent = `Cameras (${cameras.length})`;
            if (summaryCount) { summaryCount.hidden = cameras.length === 0; summaryCount.textContent = cameras.length ? `${cameras.length} camera${cameras.length === 1 ? '' : 's'}` : ''; }
            metrics();
            if (activity?.clientHeight) activity.scrollTop = Math.min(activityTop, Math.max(0, activity.scrollHeight - activity.clientHeight));
            if (wasFocused && !cameras.length) retireCameraFocus(activity);
        }

        const hasCameraIntent = ch => ch === state.ch && (state.camOn || !!pendingCamera);
        return { onJoin, onChan, onCam, prepareCam, cancelPendingCam, cameraInUse, hasCameraIntent, playCameras, onAct, observeTimestamp, onLeave: teardown };
    }

    window.LobbyRoom = { attach };
})();
