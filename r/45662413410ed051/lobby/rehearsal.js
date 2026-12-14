// Cloudflare Access may interrupt the trip from Jam. Only continue an
// intentional, recent tap in this browser. Store no invitation or account data.
(() => {
    'use strict';
    const start = document.getElementById('start');
    const status = document.getElementById('status');
    const path = '/lobby-admin/rehearsal';
    if (!start || !status || location.pathname !== path || window.top !== window) return;
    let pending;
    async function connect() {
        if (pending) return;
        const request = pending = new AbortController();
        const deadline = setTimeout(() => request.abort(), 35000);
        start.disabled = true;
        status.textContent = 'Preparing your private audio link…';
        try {
            const response = await fetch(path, { method: 'POST', credentials: 'same-origin', redirect: 'error',
                headers: { 'X-Join-Rehearsal': '1' }, cache: 'no-store', signal: request.signal });
            if (!response.ok) {
                status.textContent = response.status === 429 ? 'All rehearsal seats are busy. Try again in a minute.'
                    : [401, 403].includes(response.status) ? 'Sign in again from your Jam room.'
                    : 'The rehearsal server isn’t ready. Try again shortly or use room talk.';
                return;
            }
            const { invite } = await response.json();
            if (typeof invite !== 'string' || !/^#k=[A-Za-z0-9_-]{43}&s=[a-f0-9]{64}&g=1&e=\d{10}$/.test(invite)) throw Error();
            if (pending !== request || request.signal.aborted) return;
            status.textContent = 'Opening WebJam…';
            // This is the host's pinned music client and authorized issuer origin.
            // The invitation fragment stays out of requests, referrers and storage.
            location.replace('https://stalemate.band/join/' + invite);
        } catch {
            if (pending === request) status.textContent = 'Couldn’t open rehearsal. Check your connection or sign in again from Jam.';
        } finally {
            clearTimeout(deadline);
            if (pending === request) { pending = null; start.disabled = false; }
        }
    }
    start.addEventListener('click', connect);
    window.addEventListener('pagehide', () => { pending?.abort(); pending = null; start.disabled = false; });
    try {
        const key = 'hangout-rehearsal-start';
        const [nonce, time] = (localStorage.getItem(key) || '').split(':');
        if (nonce && location.hash === '#' + nonce) {
            localStorage.removeItem(key);
            history.replaceState(null, '', path);
            const age = Date.now() - Number(time);
            if (age >= 0 && age < 180000) void connect();
        }
    } catch { /* A fresh tap also works when the browser blocks storage. */ }
})();
