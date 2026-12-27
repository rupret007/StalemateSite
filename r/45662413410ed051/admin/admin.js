/* Band admin panel. Every button sends the same {t:'cmd'} frames as chat; the server re-checks the band role
 * (from the Cloudflare Access JWT) on every one and logs it. textContent only. */
(() => {
    'use strict';
    const $ = (s, el = document) => el.querySelector(s);
    const $$ = (s, el = document) => [...el.querySelectorAll(s)];
    const channelLabel = name => name === '#stalemate' ? '#lobby' : name === '#lobby' ? '#lobby (room)' : name;
    const params = new URLSearchParams(location.search);
    const resumeSignin = params.get('signed-in') === '1';
    const isLocal = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
    const readStorage = (area, key) => { try { return window[area].getItem(key); } catch { return null; } };
    const writeStorage = (area, key, value) => { try { window[area].setItem(key, value); } catch { /* Optional browser storage. */ } };
    const bootPreview = typeof window.HangoutBootstrap?.preview === 'string' ? window.HangoutBootstrap.preview : '';
    const previewKey = bootPreview || params.get('preview') || readStorage('sessionStorage', 'hangout-preview') || '';
    if (params.get('preview')) writeStorage('sessionStorage', 'hangout-preview', params.get('preview'));
    const relayBase = ((isLocal && (params.get('relay') || readStorage('sessionStorage', 'hangout-relay'))) || $('meta[name="hangout-relay"]').content || '').replace(/\/$/, '');
    if (isLocal && params.get('relay')) writeStorage('sessionStorage', 'hangout-relay', params.get('relay'));
    const devAdmin = isLocal ? (params.get('devadmin') || readStorage('sessionStorage', 'hangout-devadmin') || '') : ''; // local tests only
    if (devAdmin) writeStorage('sessionStorage', 'hangout-devadmin', devAdmin);
    if (location.search) history.replaceState(null, '', location.pathname);
    const status = (t) => { $('[data-status]').textContent = t; };
    const nick = $('[data-nick]');
    const digits = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100_000_000).padStart(8, '0');
    // Break up the digits so the chat's personal information filter accepts the nickname.
    const suggestedNick = `Helper-${digits.slice(0, 4)}q${digits.slice(4)}`;
    if (!nick.value.trim() || nick.value === 'Helper') nick.value = suggestedNick;
    // Sign-in hops to the Worker's Access-protected login path, which sends the band member back here.
    $('[data-signin]').href = relayBase ? `${relayBase.replace(/^ws/, 'http')}/lobby-admin/login` : '#';
    const signInPrompt = 'Sign in with your staff email to open Reports.';
    if (!previewKey && relayBase) status(signInPrompt);

    const app = { ws: null, state: null };
    if (isLocal) window.__admin = app;
    let personTargetsSupported = false;
    let reviewedReportRoom = null;
    let banReviewSupported = false, selectedBanRoom = null, roomBanRules = [];
    const send = (o) => { if (!app.ws || app.ws.readyState !== 1) return false; try { app.ws.send(JSON.stringify(o)); return true; } catch { return false; } };
    function cmd(name, args = []) {
        if (app.state && send({ t: 'cmd', name, args, ch: '#stalemate' })) return true;
        toast('The action was not sent. Reconnect and try again.');
        return false;
    }

    function clearPanel() {
        app.state = null; personTargetsSupported = false;
        reviewedReportRoom = null; banReviewSupported = false;
        selectedBanRoom = null; roomBanRules = [];
        // Hide and erase received evidence when its authenticated connection
        // ends. A hidden panel must not retain private report text or actions.
        for (const selector of ['[data-reports]', '[data-held]', '[data-ai-reviews]', '[data-private-reports]',
            '[data-users]', '[data-bans]', '[data-room-bans]', '[data-rooms]', '[data-modlog]', '[data-kpis]',
            '[data-days]', '[data-hours]', '[data-kinds]', '[data-busiest]', '[data-modsum]']) $(selector).replaceChildren();
        for (const selector of ['[data-state]', '[data-qcount]', '[data-ai-counts]', '[data-private-report-storage]', '[data-room-ban-status]']) $(selector).textContent = '';
        $('[data-private-report-review]').hidden = true;
        for (const selector of ['[data-report-capacity]', '[data-moderation-storage]', '[data-staff-alerts]', '[data-held-capacity]', '[data-report-refusal]']) {
            $(selector).hidden = true;
        }
        const alerts = $('[data-staff-alerts]');
        alerts.textContent = '';
        delete alerts.dataset.attention;
        $('[data-report-refusal]').replaceChildren();
        $('[data-room-ban-review]').hidden = true;
        $('[data-ban-room]').replaceChildren(new Option('Choose a room', ''));
        $('[data-refresh-room-bans]').disabled = true;
        const notice = $('[data-toast]');
        notice.textContent = '';
        notice.hidden = true;
        $('[data-panel]').hidden = true;
        $('[data-gate]').hidden = false;
    }

    function releasePanel(message) {
        const socket = app.ws;
        if (!socket) return;
        app.ws = null;
        clearPanel();
        status(message);
        if (socket.readyState < 2) socket.close(1000, 'staff panel released');
    }

    window.addEventListener('offline', () => {
        const hadPanelFocus = $('[data-panel]').contains(document.activeElement);
        releasePanel('You’re offline. Open the panel after reconnecting to load the current review queue.');
        if (hadPanelFocus) $('[data-enter]').focus({ preventScroll: true });
    });
    window.addEventListener('pagehide', () => releasePanel('Open the panel to load the current review queue.'));

    function connectPanel() {
        if (!relayBase) return status('The chat server isn’t switched on yet.');
        if (!previewKey) {
            $('[data-signin]').focus({ preventScroll: true });
            return status(signInPrompt);
        }
        const q = new URLSearchParams({ preview: previewKey });
        if (devAdmin) q.set('devadmin', devAdmin);
        const dev = readStorage('localStorage', 'hangout-dev');
        if (dev) q.set('dev', dev);
        const previous = app.ws;
        const ws = new WebSocket(`${relayBase}/lobby-admin?${q}`);
        app.ws = ws;
        clearPanel();
        status('Connecting to the moderation panel…');
        if (previous && previous.readyState < 2) previous.close(1000, 'staff connection replaced');
        let opened = false;
        let welcomed = false;
        let timedOut = false;
        let ackTimer = null, handledSequence = 0;
        const acknowledge = (sequence) => {
            if (!Number.isSafeInteger(sequence) || sequence <= handledSequence) return;
            handledSequence = sequence;
            if (ackTimer !== null) return;
            // Coalesce frames within the Worker's 20-controls-per-second allowance.
            ackTimer = setTimeout(() => {
                ackTimer = null;
                if (app.ws === ws) send({ t: 'transport-ack', seq: handledSequence });
            }, 50);
        };
        const deadline = setTimeout(() => {
            if (app.ws !== ws) return;
            timedOut = true;
            ws.close(1000, 'staff connection timed out');
        }, 12000);
        ws.onopen = () => { if (app.ws === ws) opened = true; };
        ws.onclose = (event) => {
            clearTimeout(deadline);
            clearTimeout(ackTimer);
            if (app.ws !== ws) return;
            app.ws = null;
            clearPanel();
            let message = 'Disconnected. Reconnect to load the current review queue.';
            let signInRequired = false;
            if (timedOut) message = 'The panel didn’t respond. Try “Open the panel” again. If it keeps happening, check your connection.';
            else if (event.code === 4401) {
                message = 'Staff session ended. Tap “Sign in with email code”, then reconnect.';
                signInRequired = true;
            } else if (!opened) {
                message = bootPreview
                    ? 'The panel couldn’t connect. Try opening it again, or sign in again if your session expired.'
                    : 'Not signed in as a site moderator. Tap “Sign in with email code” first.';
                signInRequired = !bootPreview;
            }
            status(message); toast(message);
            $(signInRequired ? '[data-signin]' : '[data-enter]').focus({ preventScroll: true });
        };
        ws.onmessage = (e) => {
            if (app.ws !== ws || ws.readyState !== 1) return;
            let m; try { m = JSON.parse(e.data); } catch (err) { return; }
            if (!m || typeof m !== 'object') return;
            if (m.t === 'device') writeStorage('localStorage', 'hangout-dev', m.token);
            if (m.t === 'hello') {
                personTargetsSupported = m.features?.personTargets === 1;
                banReviewSupported = m.features?.banReview === 1;
                send({ t: 'hello', nick: nick.value.trim() || suggestedNick, age13: true, dashboardOnly: true, transport: 1 });
            }
            if (m.t === 'nick-error') status(m.text);
            if (m.t === 'welcome') {
                welcomed = true;
                status('Loading the review queue…');
            }
            // Other staff activity can broadcast a snapshot before this socket's nickname is accepted.
            if (m.t === 'admin' && welcomed) {
                const firstSnapshot = app.state === null;
                app.state = m.state;
                draw();
                clearTimeout(deadline);
                status('Connected.');
                $('[data-gate]').hidden = true;
                $('[data-panel]').hidden = false;
                if (firstSnapshot) {
                    showView('queue');
                    $('[data-reports-heading]').focus();
                }
            }
            if (m.t === 'admin-room-bans') showRoomBans(m);
            if (m.t === 'notice' && (m.kind === 'error' || m.kind === 'staff-action')) toast(m.text);
            if (m.t === 'rate-limit') toast(m.text);
            if (m.t === 'denied') toast(m.text);
            acknowledge(m.transportSeq);
        };
        return undefined;
    }
    $('[data-enter]').addEventListener('click', connectPanel);

    const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
    const btn = (label, fn, cls = 'btn btn--small') => { const b = el('button', label, cls); b.type = 'button'; b.addEventListener('click', fn); return b; };
    const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };
    const askReason = (what) => { const r = prompt(`${what}: reason? (required, goes in the mod log)`); return r && r.trim() ? r.trim().split(' ') : null; };

    const personId = value => typeof value === 'string' && value.length > 0 && value.length <= 160 && !/\s|[\u0000-\u001f\u007f]/.test(value);
    const roomNonce = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
    function personCommand(name, selected, args, origin) {
        const current = app.state?.users?.find(user => user.id === selected.id);
        const room = app.state?.rooms?.find(room => room.name === origin?.name);
        if (!personTargetsSupported || !personId(selected.id) || !current || !roomNonce(origin?.keepRef) || room?.keepRef !== origin.keepRef) {
            toast('That person or room is no longer confirmed. Refresh the panel and choose again.'); return false;
        }
        const values = [...args]; if (values.length) values[0] = current.nick;
        const sent = send({ t: 'cmd', name, args: values, ch: origin.name, roomInstance: origin.keepRef, personContext: 1, personPeer: selected.id });
        if (!sent) toast('The action was not sent. Reconnect to load current people.');
        return sent;
    }

    function drawAiReview(s) {
        const ai = s.aiModeration || {};
        const state = typeof ai.state === 'string'
            ? ai.state === 'ready' && ai.enabled !== true ? 'unknown' : ai.state
            : ai.enabled === true ? 'unknown' : 'disabled';
        const labels = {
            disabled: 'AI review is off',
            'not-qualified': 'AI review is paused · privacy and provider readiness need qualification',
            ready: 'AI review is ready · review only',
            degraded: 'AI review is interrupted · some messages may be unchecked',
            capped: 'AI review reached its usage limit · further checks are paused',
            misconfigured: 'AI review needs server configuration · checks are unavailable'
        };
        const statusLine = $('[data-ai-state]');
        const knownState = typeof state === 'string' && Object.prototype.hasOwnProperty.call(labels, state);
        statusLine.textContent = knownState ? labels[state] : 'AI review status is unavailable';
        statusLine.dataset.aiHealth = knownState ? state : 'unknown';
        const count = (key) => Number.isSafeInteger(ai[key]) && ai[key] >= 0 ? String(ai[key]) : '—';
        $('[data-ai-counts]').textContent = ai.enabled === true
            ? `Checked ${count('checked')} · Flagged ${count('flagged')} · Failed ${count('failed')} · Skipped ${count('skipped')} · Pending ${count('pending')} · Usage ${count('used')}/${count('limit')}`
            : 'Ordinary filters and visitor reports remain available.';
        const reviews = Array.isArray(s.aiReviews) ? s.aiReviews.filter((r) => r && typeof r.id === 'string' && typeof r.text === 'string') : [];
        const list = $('[data-ai-reviews]');
        const focused = list.contains(document.activeElement) ? document.activeElement : null;
        const focusId = focused?.closest('[data-ai-review-id]')?.dataset.aiReviewId;
        const focusAction = focused?.dataset.aiAction;
        list.replaceChildren();
        for (const review of reviews) {
            const li = el('li');
            li.dataset.aiReviewId = review.id;
            li.append(el('b', `${review.from || 'Unknown nickname'} in ${channelLabel(review.ch || 'Unknown channel')}`));
            const timestamp = Number.isFinite(review.at) ? new Date(review.at).toLocaleString() : 'Time unavailable';
            li.append(el('span', `${timestamp} · Model: ${typeof review.model === 'string' && review.model ? review.model : 'Unspecified'}`, 'small'));
            li.append(el('p', review.text, 'ai-evidence'));
            const categories = Array.isArray(review.categories) ? review.categories.filter((c) => typeof c === 'string' && c) : [];
            li.append(el('span', `Signals: ${categories.length ? categories.join(', ') : 'No category supplied'}`, 'small ai-signals'));
            const acts = el('div', undefined, 'acts');
            for (const [label, action] of [['Delete message', 'delete'], ['Dismiss signal', 'aidismiss']]) {
                const button = btn(label, () => cmd(action, [review.id]), action === 'delete' ? 'btn btn--small' : 'btn btn--small btn--ghost');
                button.dataset.aiAction = action;
                acts.append(button);
            }
            li.append(acts); list.append(li);
        }
        // Incoming status snapshots must not strand a keyboard reviewer halfway through an action.
        if (focusId && focusAction) {
            const replacement = $$('[data-ai-review-id]', list).find((li) => li.dataset.aiReviewId === focusId);
            const button = replacement && $$('[data-ai-action]', replacement).find((b) => b.dataset.aiAction === focusAction);
            (button || statusLine).focus({ preventScroll: true });
        }
        $('[data-ai-empty]').hidden = reviews.length > 0;
        return reviews.length;
    }

    function drawPrivateReports(s) {
        const review = $('[data-private-report-review]');
        const queue = s.privateReports;
        const line = $('[data-private-report-storage]');
        const list = $('[data-private-reports]');
        const focused = list.contains(document.activeElement) ? document.activeElement : null;
        review.hidden = !queue;
        if (!queue) {
            list.replaceChildren();
            line.textContent = '';
            if (focused) $('[data-reports-heading]').focus({ preventScroll: true });
            return 0;
        }
        const ready = queue.storage === 'ready';
        line.textContent = ready ? 'Private report storage is ready. Review each claim before taking any separate action.'
            : 'Private report storage is unavailable. Evidence and review actions are not confirmed; check storage before relying on this queue.';
        const focusId = focused?.closest('[data-private-report-id]')?.dataset.privateReportId;
        const focusAction = focused?.dataset.privateReportAction;
        list.replaceChildren();
        const reports = Array.isArray(queue.reports) ? queue.reports.filter(r => r && typeof r.id === 'string') : [];
        for (const report of reports) {
            const li = el('li'); li.dataset.privateReportId = report.id;
            li.append(el('b', `Reported nickname: ${report.claimedName || 'Not supplied'} · ${report.kind === 'message' ? 'Shared quote' : 'Member concern'}`));
            const at = Number.isFinite(report.at) ? new Date(report.at).toLocaleString() : 'Time unavailable';
            li.append(el('span', `${at} · Room reference ${String(report.roomRef || '').slice(0, 10)}`, 'small'));
            li.append(el('p', 'Reporter-supplied evidence · quote not independently verified', 'small'));
            li.append(el('p', report.targetMembership === 'live'
                ? 'The server confirmed the reported relay connection was in this room at submission. This does not verify the quote or nickname.'
                : 'The reported connection was absent or unverified at submission. Do not identify or punish someone by the retained nickname.', 'small'));
            if (typeof report.excerpt === 'string' && report.excerpt) li.append(el('pre', report.excerpt, 'ctx'));
            if (typeof report.reason === 'string' && report.reason) li.append(el('p', report.reason));
            const acts = el('div', undefined, 'acts');
            for (const [label, action] of [['Resolve report', 'resolve'], ['Dismiss report', 'dismiss']]) {
                const button = btn(label, () => cmd('privatereport', [action, report.id]), action === 'dismiss' ? 'btn btn--small btn--ghost' : 'btn btn--small');
                button.dataset.privateReportAction = action; button.disabled = !ready;
                acts.append(button);
            }
            li.append(acts); list.append(li);
        }
        if (focusId && focusAction) {
            const row = $$('[data-private-report-id]', list).find(li => li.dataset.privateReportId === focusId);
            const replacement = row && $$('[data-private-report-action]', row).find(button => button.dataset.privateReportAction === focusAction);
            (replacement && !replacement.disabled ? replacement : line).focus({ preventScroll: true });
        }
        return reports.length;
    }

    const ruleNames = { dev: 'Device rule', iph: 'Network rule', nick: 'Named rule', account: 'Account rule' };
    const banStatus = text => { $('[data-room-ban-status]').textContent = text; };
    function drawBanRules(list, rules, origin) {
        const selectedRef = document.activeElement.closest('[data-ban-review-ref]')?.dataset.banReviewRef;
        list.replaceChildren();
        for (const rule of rules) {
            const type = typeof rule.mask === 'string' ? rule.mask.split(':', 1)[0] : '';
            const valid = Object.hasOwn(ruleNames, type) && rule.mask.length > type.length + 1;
            const reviewRef = roomNonce(rule.reviewRef) ? rule.reviewRef : '';
            const li = el('li');
            if (reviewRef) li.dataset.banReviewRef = reviewRef;
            const nick = rule.displayNick || rule.nick;
            li.append(el('b', `${nick ? `Historical nickname: ${nick}` : 'Stored restriction'} · ${ruleNames[type] || 'Unknown rule'}`),
                el('span', `By ${rule.by} · ${ago(rule.at)}`, 'small'), el('span', rule.reason));
            const canLift = personTargetsSupported && valid && roomNonce(origin?.keepRef) && (!banReviewSupported || reviewRef);
            const remove = btn('Unban this rule', () => {
                const currentRoom = app.state?.rooms?.find(room => room.name === origin?.name);
                const currentRules = origin?.kind === 'lobby' ? app.state?.bans : selectedBanRoom?.keepRef === origin?.keepRef ? roomBanRules : null;
                const currentRule = currentRules?.some(row => row.mask === rule.mask && (!banReviewSupported || row.reviewRef === reviewRef));
                if (!canLift || currentRoom?.keepRef !== origin.keepRef || !currentRule) return toast('That stored rule is no longer confirmed. Refresh the panel.');
                if (!send({ t: 'cmd', name: 'unban', args: [rule.mask], ch: origin.name, roomInstance: origin.keepRef,
                    ...(banReviewSupported ? { banReviewRef: reviewRef } : {}) })) toast('The action was not sent. Reconnect to load current bans.');
            }, 'btn btn--small btn--ghost');
            remove.disabled = !canLift;
            li.append(remove); list.append(li);
            if (reviewRef && selectedRef === reviewRef && !remove.disabled) remove.focus({ preventScroll: true });
        }
    }

    function requestRoomBans() {
        if (!banReviewSupported || !selectedBanRoom) return;
        const { name, keepRef } = selectedBanRoom;
        banStatus(send({ t: 'admin-refresh', ch: name, roomInstance: keepRef }) ? 'Loading room bans…' : 'Reconnect to load the room bans.');
    }

    function showRoomBans(frame) {
        const room = selectedBanRoom;
        if (!banReviewSupported || !room || room.name !== frame.ch || room.keepRef !== frame.roomInstance || !Array.isArray(frame.bans)) return;
        roomBanRules = frame.bans;
        drawBanRules($('[data-room-bans]'), roomBanRules, room);
        banStatus(roomBanRules.length ? `${roomBanRules.length} active rule${roomBanRules.length === 1 ? '' : 's'} in ${room.name}.` : 'No active bans in this room.');
    }

    function drawBanRooms(rooms) {
        $('[data-room-ban-review]').hidden = !banReviewSupported;
        if (!banReviewSupported) return;
        const previous = selectedBanRoom;
        const choices = rooms.filter(room => room.kind !== 'lobby' && roomNonce(room.keepRef));
        const select = $('[data-ban-room]');
        select.replaceChildren(new Option('Choose a room', ''), ...choices.map(room => new Option(
            room.banCount ? `${room.name} (${room.banCount})` : room.name, room.keepRef)));
        selectedBanRoom = choices.find(room => room.keepRef === previous?.keepRef) || null;
        select.value = selectedBanRoom?.keepRef || '';
        $('[data-refresh-room-bans]').disabled = !selectedBanRoom;
        if (!selectedBanRoom) {
            roomBanRules = []; $('[data-room-bans]').replaceChildren();
            banStatus(previous ? 'That room closed or changed. Choose a room to continue.' : 'Choose a room to review its restrictions.');
        } else if (selectedBanRoom.banCount !== previous.banCount) requestRoomBans();
    }

    $('[data-ban-room]').addEventListener('change', event => {
        selectedBanRoom = app.state?.rooms?.find(room => room.kind !== 'lobby' && room.keepRef === event.currentTarget.value) || null;
        roomBanRules = []; $('[data-room-bans]').replaceChildren();
        $('[data-refresh-room-bans]').disabled = !selectedBanRoom;
        if (selectedBanRoom) requestRoomBans();
        else banStatus('Choose a room to review its restrictions.');
    });
    $('[data-refresh-room-bans]').addEventListener('click', requestRoomBans);

    function reportTiming(report) {
        const queued = new Date(report.queuedAt), expires = new Date(report.expiresAt);
        if (!Number.isFinite(report.queuedAt) || !Number.isFinite(report.expiresAt)
            || !Number.isFinite(queued.getTime()) || !Number.isFinite(expires.getTime()) || expires <= queued) return null;
        const received = el('time', queued.toLocaleString());
        received.dateTime = queued.toISOString();
        const deadline = el('time', expires.toLocaleString());
        deadline.dateTime = expires.toISOString();
        const row = el('span', undefined, 'small');
        row.append('Queued ', received, ' · Active queue expires ', deadline);
        return row;
    }

    function drawStaffAlerts(delivery) {
        const status = $('[data-staff-alerts]');
        let message = 'Discord alert status is unavailable. Review reports here.';
        let attention = true;
        if (delivery?.state === 'disabled') {
            message = 'Discord alerts are off. Review reports here.';
            attention = false;
        } else if (delivery?.state === 'misconfigured') {
            message = 'Discord alerts are misconfigured. Review reports here and ask a site owner to check the setup.';
        } else if (delivery?.state === 'ready') {
            if (delivery.overflow || delivery.rejected || delivery.unconfirmed) {
                message = 'Some Discord alerts could not be delivered or confirmed. Review reports and bans here.';
            } else {
                const pending = delivery.pending;
                message = pending === 1 ? '1 Discord alert is waiting to send. Review reports here.'
                    : pending > 1 ? `${pending} Discord alerts are waiting to send. Review reports here.`
                    : 'Discord alerts are enabled for safety reports and bans. Review all reports here.';
                attention = false;
            }
        }
        status.toggleAttribute('data-attention', attention);
        status.hidden = false;
        if (status.textContent !== message) status.textContent = message;
    }

    function drawReportIntake(state) {
        const capacity = state.reportQueueCapacity;
        const count = state.reports.length;
        const full = $('[data-report-capacity]');
        full.hidden = !Number.isSafeInteger(capacity) || capacity < 1 || count < Math.ceil(capacity * 0.9);
        if (!full.hidden) {
            const message = count >= capacity
                ? 'The active report queue is full. Review saved reports and direct visitors to the moderation contact as needed.'
                : `${count} of ${capacity} report slots are filled. Review pending reports before intake reaches capacity.`;
            if (full.textContent !== message) full.textContent = message;
        }
        $('[data-moderation-storage]').hidden = state.aiModeration?.evidenceStorage !== 'degraded';
        drawStaffAlerts(state.staffAlerts);
        $('[data-held-capacity]').hidden = !Number.isSafeInteger(state.heldQueueCapacity)
            || state.heldQueueCapacity < 1 || state.held.length < state.heldQueueCapacity;
        const refusal = $('[data-report-refusal]');
        const time = new Date(state.lastReportCapacityRefusalAt);
        refusal.hidden = !Number.isFinite(state.lastReportCapacityRefusalAt) || !Number.isFinite(time.getTime());
        if (refusal.hidden) refusal.replaceChildren();
        else if (refusal.querySelector('time')?.dateTime !== time.toISOString()) {
            const date = el('time', time.toLocaleString());
            date.dateTime = time.toISOString();
            refusal.replaceChildren('A report was refused because the queue was full at ', date, '.');
        }
    }

    function returnToReports() {
        const reportId = reviewedReportRoom?.reportId;
        showView('queue');
        const report = Array.from($('[data-reports]').children).find(row => row.dataset.queueId === reportId);
        const action = report?.querySelector('[data-queue-action=review-room]') || report?.querySelector('[data-queue-action]');
        (action || $('[data-reports-heading]')).focus();
    }

    function addReportReturn(controls, roomRef) {
        if (!reviewedReportRoom || reviewedReportRoom.roomRef !== roomRef || controls.querySelector('[data-room-action=reports]')) return;
        const back = btn('Back to reports', returnToReports, 'btn btn--small btn--ghost');
        back.dataset.roomAction = 'reports';
        controls.prepend(back);
    }

    function draw() {
        const configure = app.state?.capabilities?.configure === true;
        $$('[data-config-only], [data-panic], [data-shieldoff], [data-lobby], [data-slow], [data-tab=filter], [data-filter-form]').forEach((e) => { e.hidden = !configure; });
        const s = app.state;
        $('[data-state]').textContent = `Lobby ${s.lock === 'off' ? 'OPEN' : s.lock === 'readonly' ? (s.lockAuto ? 'READ-ONLY (automatic safety lock)' : 'READ-ONLY') : 'LOCKED'} · Shield ${s.shield ? (s.shieldAuto ? 'UP (legacy automatic shield)' : 'UP') : 'down'} · Slow ${s.slow}s · ${s.stats.online} online · Budget ${Math.round(100 * s.budget.requests / s.budget.cap)}% (${s.budget.level})`;
        const aiReviewCount = drawAiReview(s);
        const privateReportCount = drawPrivateReports(s);
        const reports = $('[data-reports]');
        const held = $('[data-held]');
        const focusedAction = document.activeElement.closest('[data-queue-action]');
        const focusedRow = focusedAction?.closest('[data-queue-id]');
        const focusedQueue = focusedRow?.parentElement;
        reports.replaceChildren();
        drawReportIntake(s);
        const orderedReports = [...s.reports].sort((a, b) => Number(b.safetyConcern === true) - Number(a.safetyConcern === true));
        for (const r of orderedReports) {
            const li = el('li');
            li.dataset.queueId = r.id;
            const heading = r.roomReport ? `Room report · ${channelLabel(r.ch)}` : r.personReport ? `Participant report about ${r.from} in ${channelLabel(r.ch)}`
                : `${r.from} in ${channelLabel(r.ch)} · ${r.count} report${r.count > 1 ? 's' : ''}${r.hidden ? ' · auto-hidden' : ''}`;
            li.append(el('b', heading));
            if (r.safetyConcern === true) li.append(el('span', 'Safety concern flagged by a reporter', 'state'));
            const timing = reportTiming(r);
            if (timing) li.append(timing);
            li.append(el('span', r.text));
            li.append(el('pre', (r.context || []).join('\n'), 'ctx'));
            const acts = el('div', undefined, 'acts');
            // Retained nicknames can belong to a different person later. Evidence actions target the message only.
            if (r.roomReport || (r.personReport && roomNonce(r.roomInstance))) {
                const currentRoom = app.state.rooms.some(room => room.name === r.ch && room.keepRef === r.roomInstance);
                if (roomNonce(r.roomInstance) && currentRoom) {
                    const review = btn('Review room', () => {
                        const active = app.state.rooms.some(room => room.name === r.ch && room.keepRef === r.roomInstance);
                        const target = active && $$('[data-room-ref]').find(row => row.dataset.roomRef === r.roomInstance);
                        if (!target) return toast('That room closed or changed.');
                        reviewedReportRoom = { roomRef: r.roomInstance, reportId: r.id };
                        showView('rooms');
                        addReportReturn(target.querySelector('.acts'), r.roomInstance);
                        target.focus();
                    });
                    review.dataset.queueAction = 'review-room';
                    acts.append(review);
                } else li.append(el('span', 'Room closed or changed.', 'small'));
            }
            const actions = r.personReport || r.roomReport ? [['Dismiss', 'dismiss']] : [['Delete', 'reportdelete'], ['Dismiss', 'dismiss']];
            const args = roomNonce(r.reviewRef) ? [r.id, r.reviewRef] : [r.id];
            for (const [label, action] of actions) {
                const button = btn(label, () => cmd(action, args), action === 'reportdelete' ? 'btn btn--small' : 'btn btn--small btn--ghost');
                button.dataset.queueAction = action;
                acts.append(button);
            }
            li.append(acts); reports.append(li);
        }
        held.replaceChildren();
        for (const h of s.held) {
            const li = el('li'); li.append(el('b', `${h.from} in ${channelLabel(h.ch)} · ${h.reason}`), el('span', h.text));
            li.dataset.queueId = h.id;
            const acts = el('div', undefined, 'acts');
            const releaseBlocked = h.releaseBlock === 'room-unavailable' || h.releaseBlock === 'public-link-policy';
            if (releaseBlocked) li.append(el('span', h.releaseBlock === 'public-link-policy'
                ? 'This link is blocked in public rooms. Reject to clear the message.'
                : 'The original room is unavailable. Reject to clear the message.', 'small'));
            const actions = releaseBlocked ? [['Reject', 'dismiss']] : [['OK it', 'approve'], ['Reject', 'dismiss']];
            for (const [label, action] of actions) {
                const button = btn(label, () => cmd(action, [h.id]), action === 'dismiss' ? 'btn btn--small btn--ghost' : undefined);
                button.dataset.queueAction = action;
                acts.append(button);
            }
            li.append(acts); held.append(li);
        }
        if (focusedQueue) {
            const row = [...focusedQueue.children].find(item => item.dataset.queueId === focusedRow.dataset.queueId);
            const action = row && $$('[data-queue-action]', row).find(button => button.dataset.queueAction === focusedAction.dataset.queueAction);
            const heading = $(focusedQueue === held ? '[data-held-heading]' : '[data-reports-heading]');
            (action || row?.querySelector('[data-queue-action]') || heading)?.focus({ preventScroll: true });
        }
        const queueCount = s.reports.length + s.held.length + aiReviewCount + privateReportCount;
        $('[data-qcount]').textContent = queueCount ? `(${queueCount})` : '';
        const storageUnavailable = s.privateReports && s.privateReports.storage !== 'ready'
            || s.aiModeration?.evidenceStorage === 'degraded';
        $('[data-queue-empty]').hidden = !!queueCount || storageUnavailable;

        const users = $('[data-users]'); users.replaceChildren();
        for (const u of s.users) {
            const li = el('li'); li.append(el('b', `${u.role === 'moderator' ? 'MOD ' : u.role !== 'fan' ? '⭐ ' : ''}${u.nick}${u.muted ? ' (muted)' : ''}${u.away ? ' 💤' : ''}`), el('span', u.channels.map(channelLabel).join(' '), 'small'));
            if (u.role === 'fan') {
                const acts = el('div', undefined, 'acts');
                const lobby = s.rooms.find(room => room.name === '#stalemate');
                const origin = lobby && { name: lobby.name, keepRef: lobby.keepRef };
                acts.append(btn('Mute 10m', () => personCommand('mute', u, [u.nick, '10m'], origin)), btn('Mute 24h', () => personCommand('mute', u, [u.nick, '24h'], origin)), btn('Kick', () => personCommand('kick', u, [u.nick, 'take a breather'], origin)),
                    btn('Ban', () => { const why = askReason(`Ban ${u.nick}`); if (why) personCommand('gban', u, [u.nick, ...why], origin); }, 'btn btn--small btn--danger'), btn('Purge lines', () => personCommand('purge', u, [u.nick], origin), 'btn btn--small btn--ghost'));
                if (!personTargetsSupported || !personId(u.id) || !roomNonce(origin?.keepRef)) for (const button of acts.querySelectorAll('button')) {
                    button.disabled = true; button.title = 'Person actions require a current server-confirmed connection.';
                }
                li.append(acts);
            }
            users.append(li);
        }
        drawBanRules($('[data-bans]'), s.bans, s.rooms.find(room => room.name === '#stalemate'));
        $('[data-site-bans-empty]').hidden = s.bans.length > 0;
        drawBanRooms(s.rooms);
        const rooms = $('[data-rooms]');
        const active = document.activeElement;
        const focusRoom = rooms.contains(active) ? active.closest('[data-room-ref]')?.dataset.roomRef : null;
        const focusRoomAction = active.dataset.roomAction;
        rooms.replaceChildren();
        for (const r of s.rooms.filter((x) => x.kind !== 'lobby')) {
            const locked = !r.openAdmission && r.modes.locked;
            const restrictions = r.openAdmission ? [] : [r.modes.i && 'invite only', r.modes.k && 'room key required'].filter(Boolean);
            const admission = locked ? 'locked' : restrictions.join(', ') || 'open';
            const li = el('li');
            if (roomNonce(r.keepRef)) { li.dataset.roomRef = r.keepRef; li.tabIndex = -1; }
            li.append(el('b', `${r.title} · ${r.name}`), el('span', `${r.count}/${r.modes.l} · ${admission} · cams ${r.modes.C ? 'allowed' : 'off'}`, 'small'));
            const acts = el('div', undefined, 'acts');
            const roomCommand = (name, args) => {
                const current = app.state?.rooms?.find(room => room.name === r.name);
                if (!roomNonce(r.keepRef) || current?.keepRef !== r.keepRef) return toast('That room changed. Refresh the panel and choose again.');
                const sent = send({ t: 'cmd', name, args, ch: r.name, roomInstance: r.keepRef });
                if (!sent) toast('The action was not sent. Reconnect to load current rooms.');
                return sent;
            };
            const addRoomAction = (action, label, command, style) => {
                const control = btn(label, command, style);
                control.dataset.roomAction = action;
                control.disabled = !personTargetsSupported || !roomNonce(r.keepRef);
                acts.append(control);
            };
            if (!r.openAdmission) addRoomAction('lock', locked ? 'Unlock' : 'Lock', () => roomCommand('lock', [r.name, locked ? 'off' : 'on']));
            addRoomAction('camera', 'Cams off', () => roomCommand('mode', [r.name, '-C']));
            addRoomAction('close', 'Close', () => roomCommand('close', [r.name]), 'btn btn--small btn--danger');
            addReportReturn(acts, r.keepRef);
            li.append(acts); rooms.append(li);
        }
        if (focusRoom) {
            const room = Array.from(rooms.children).find(row => row.dataset.roomRef === focusRoom);
            const control = room && $$('[data-room-action]', room).find(button => button.dataset.roomAction === focusRoomAction && !button.disabled);
            if (room) (control || room).focus();
            else if (reviewedReportRoom?.roomRef === focusRoom) returnToReports();
            else $('[data-rooms-heading]').focus();
        }
        drawStats(s.stats);
        const lists = $('[data-lists]'); lists.replaceChildren();
        for (const k of ['block', 'hold', 'allow']) {
            const div = el('div'); div.append(el('h2', `${k} (${s.lists[k].length})`));
            for (const w of s.lists[k]) { const c = el('span', w, 'chip'); c.append(btn('✕', () => cmd('filter', ['del', w]), '')); div.append(c); }
            lists.append(div);
        }
        const log = $('[data-modlog]'); log.replaceChildren();
        for (const e of s.modlog.slice().reverse()) log.append(el('li', `${new Date(e.at).toLocaleString()} · ${e.by} · ${e.action} ${e.target}${e.reason ? ` · ${e.reason}` : ''}${e.ch ? ` · ${channelLabel(e.ch)}` : ''}`));
    }

    function bars(box, rows) {
        box.replaceChildren();
        const max = Math.max(1, ...rows.map((r) => r[1]));
        for (const [label, n] of rows) { const row = el('div', undefined, 'bar'); const i = el('i'); i.style.width = `${(100 * n) / max}%`; row.append(el('span', label), i, el('span', String(n))); box.append(row); }
        if (!rows.length) box.append(el('p', 'Nothing yet.', 'small'));
    }
    function drawStats(st) {
        const days = st.recentDays || [];
        const sumJoins = rows => rows.reduce((total, [, joins]) => total + joins, 0);
        const kpis = $('[data-kpis]'); kpis.replaceChildren();
        const stats = [
            ['online now', st.online],
            ['joins today', st.days[st.todayUTC]?.joins || 0],
            ['joins in last 7 full days', sumJoins(days.slice(7))],
            ['joins in prior 7 days', sumJoins(days.slice(0, 7))],
            ['peak online in last 14 full days', Math.max(0, ...days.map(([day]) => st.days[day]?.peak || 0))],
            ['messages in last 14 full days', days.reduce((total, [day]) => total + (st.days[day]?.lines || 0), 0)]
        ];
        for (const [label, value] of stats) {
            const kpi = el('div', undefined, 'kpi');
            kpi.append(el('b', String(value)), label);
            kpis.append(kpi);
        }
        bars($('[data-days]'), days.map(([day, joins]) => [day.slice(5), joins]));
        const hours = $('[data-hours]'); hours.replaceChildren();
        const hmax = Math.max(1, ...st.byHourOfDayUTC);
        st.byHourOfDayUTC.forEach((n, h) => { const c = el('div', undefined, 'col'); c.style.height = `${(100 * n) / hmax}%`; c.title = `${h}:00 UTC · ${n} joins`; if (h % 6 === 0) c.append(el('span', `${h}h`)); hours.append(c); });
        const names = { chat: 'Hang Out', bobross: 'Paint Along', watch: 'Watch Together', art: 'Art', jam: 'Jam', game: 'Game Night' };
        const activityLabels = rows => rows.map(([kind, count]) => [names[kind] || kind, count]);
        bars($('[data-kinds]'), activityLabels(Object.entries(st.kinds).sort((a, b) => b[1] - a[1])));
        bars($('[data-busiest]'), activityLabels(st.modeJoins || []));
        const mod = $('[data-modsum]'); mod.replaceChildren();
        const filterHits = Object.entries(st.mod).filter(([k]) => k.startsWith('filter:')).reduce((a, [, n]) => a + n, 0);
        const filterBreakdown = [
            ['threat patterns blocked', st.mod['filter:threat']],
            ['link rule blocks', st.mod['filter:link']],
            ['personal-info patterns blocked', st.mod['filter:personal-info']],
            ['spam patterns blocked', st.mod['filter:spam']]
        ].filter(([, count]) => Number.isSafeInteger(count) && count > 0);
        for (const [label, v] of [['filter blocks', filterHits], ...filterBreakdown, ['held for review', st.mod['filter-hold'] || 0], ['kicks', st.mod.kick || 0], ['bans', st.mod.ban || 0], ['mutes', st.mod.mute || 0], ['reports made', st.reports.made], ['auto-hidden', st.reports.autoHidden], ['acted on', st.reports.actioned], ['dismissed', st.reports.dismissed], ['blocked op attempts', st.mod.denied || 0]]) {
            const k = el('div', undefined, 'kpi'); k.append(el('b', String(v)), label); mod.append(k);
        }
    }

    $('[data-panic]').addEventListener('click', () => { if (confirm('Raise the shield? Slow mode 30s, cameras off, and new rooms, PM requests and external invitations paused.')) cmd('shield'); });
    $('[data-shieldoff]').addEventListener('click', () => cmd('shieldoff'));
    $$('[data-lobby]').forEach((b) => b.addEventListener('click', () => { if (b.dataset.lobby !== 'lock' || confirm('Lock the lobby? Fans get “back soon” and are disconnected.')) cmd('lobby', [b.dataset.lobby]); }));
    $$('[data-slow]').forEach((b) => b.addEventListener('click', () => cmd('slow', [b.dataset.slow])));
    $('[data-camoff]').addEventListener('click', () => cmd('camoff', ['all']));
    let filterList = 'block';
    $$('[data-filter-form] button').forEach((b) => b.addEventListener('click', () => { filterList = b.value; }));
    $('[data-filter-form]').addEventListener('submit', (e) => { e.preventDefault(); const w = $('[data-filter-word]').value.trim(); if (w) cmd('filter', [filterList, w]); $('[data-filter-word]').value = ''; });
    const refreshStats = () => {
        if (!send({ t: 'admin-refresh' })) toast('Reconnect to load current stats.');
    };
    $('[data-refresh-stats]').addEventListener('click', refreshStats);
    function showView(name) {
        $$('[data-tab]').forEach(tab => tab.setAttribute('aria-pressed', String(tab.dataset.tab === name)));
        $$('[data-view]').forEach(view => { view.hidden = view.dataset.view !== name; });
        if (name !== 'rooms') {
            reviewedReportRoom = null;
            $('[data-room-action=reports]')?.remove();
        }
        if (name === 'stats') refreshStats();
    }
    $$('[data-tab]').forEach(tab => tab.addEventListener('click', () => showView(tab.dataset.tab)));
    let tt;
    function toast(text) { const t = $('[data-toast]'); t.textContent = text; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; }, 4000); }
    // This is a navigation hint, never an identity assertion. The server still
    // verifies the invitation session and staff Access JWT on the new socket.
    if (resumeSignin) connectPanel();
})();
