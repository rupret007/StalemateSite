// The new tab requests its own short-lived seat. Never send the capability to chat.
(() => {
    'use strict';
    const start = document.getElementById('start');
    const status = document.getElementById('status');
    const path = '/jam-music';
    if (!start || !status || location.pathname !== path || window.top !== window) return;
    const returnToJam = 'Close this tab and return to Hang Out. Tap Return to room if shown, then Join music.';
    let pending, room;
    async function connect() {
        if (pending || !room) return;
        const request = pending = new AbortController();
        const deadline = setTimeout(() => request.abort(), 35000);
        start.disabled = true;
        status.textContent = 'Connecting to this Jam room…';
        try {
            const response = await fetch(path, { method: 'POST', credentials: 'same-origin', redirect: 'error',
                headers: { 'X-Join-Rehearsal': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ room }), cache: 'no-store', signal: request.signal });
            if (!response.ok) {
                if (pending !== request || request.signal.aborted) return;
                if ([401, 403, 409].includes(response.status)) {
                    // This tab lost admission or a newer request superseded it.
                    // Retrying an old request could evict the musician's new seat.
                    room = undefined;
                    status.textContent = response.status === 409
                        ? 'Use your newer music tab. If it is gone, close this tab and return to Hang Out. Tap Return to room if shown, then Join music.'
                        : returnToJam;
                } else {
                    status.textContent = response.status === 429 ? 'Music is busy. Wait a few seconds, then tap Join music here.'
                        : 'Music isn’t ready yet. Try again shortly or use room talk.';
                }
                return;
            }
            const { invite } = await response.json();
            if (typeof invite !== 'string' || !/^#k=[A-Za-z0-9_-]{43}&s=[a-f0-9]{64}&g=1&e=\d{10}$/.test(invite)) throw Error();
            if (pending !== request || request.signal.aborted) return;
            status.textContent = 'Opening WebJam…';
            // This is the host's pinned music client and authorized issuer origin.
            // The invitation fragment stays out of requests, referrers and storage.
            location.replace('https://stalemate-hangout-demo.jeffstory007.workers.dev/join/' + invite);
            room = undefined; // Do not issue another seat while navigation is pending.
        } catch {
            if (pending === request) status.textContent = 'Couldn’t start music. Check your connection and try again.';
        } finally {
            clearTimeout(deadline);
            if (pending === request) { pending = null; start.disabled = !room; }
        }
    }
    start.addEventListener('click', connect);
    window.addEventListener('pagehide', () => { pending?.abort(); pending = null; start.disabled = !room; });
    const key = 'hangout-music-start';
    const nonce = location.hash.slice(1);
    history.replaceState(null, '', path);
    start.disabled = true;
    status.textContent = returnToJam;
    function openRoom(value) {
        if (typeof value !== 'string' || !/^#[a-z0-9-]{2,30}$/.test(value) || room) return;
        room = value;
        void connect();
    }
    if (!/^[a-f0-9-]{36}$/.test(nonce)) return;
    try {
        const item = JSON.parse(localStorage.getItem(key));
        if (item?.nonce === nonce) {
            localStorage.removeItem(key);
            const age = Date.now() - item.at;
            if (age >= 0 && age < 60000) openRoom(item.room);
        }
    } catch { /* Storage may be disabled. */ }
    if (!room && typeof BroadcastChannel === 'function') {
        const channel = new BroadcastChannel(key + nonce);
        channel.onmessage = e => { channel.close(); openRoom(e.data); };
        channel.postMessage('ready');
        setTimeout(() => channel.close(), 5000);
    }
})();
