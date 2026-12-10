// Stand-in for https://www.youtube.com/iframe_api so sync tests are deterministic and offline.
window.__ytLog = [];
window.__ytEmbeds = [];
window.YT = {
    PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
    Player: function FakePlayer(el, opts) {
        const node = typeof el === 'string' ? document.getElementById(el) : el;
        window.__ytEmbeds.push({ tagName: node.tagName, id: node.id,
            src: node.getAttribute('src'), referrerPolicy: node.referrerPolicy || '',
            allow: node.getAttribute('allow'), allowFullscreen: node.hasAttribute('allowfullscreen'),
            attributes: Object.fromEntries([...node.attributes].map(({ name, value }) => [name, value])) });
        let videoId = opts.videoId;
        if (node.tagName === 'IFRAME') {
            const embed = new URL(node.src, location.href);
            videoId = /^\/embed\/([A-Za-z0-9_-]{11})$/.exec(embed.pathname)?.[1] || '';
        }
        const keepIframe = window.__ytKeepIframe && node.tagName === 'IFRAME';
        const box = keepIframe ? node : document.createElement('div');
        if (!keepIframe) {
            for (const attr of node.attributes) box.setAttribute(attr.name, attr.value);
            node.replaceWith(box);
            box.style.background = '#333';
        }
        box.dataset.fakeYt = '';
        let base = 0;
        let started = null;
        let hasPlayed = false;
        let playerState = 2;
        // Opt-in policy fixture only. Real playVideo() returns void, including
        // when browser policy blocks playback; the API reports that separately.
        // Existing suites keep their original immediate-play behavior.
        const policy = window.__ytAutoplayControl || null;
        let muted = Boolean(policy?.muted);
        let volume = policy?.volume ?? 100;
        let policyPlayer;
        const now = () => performance.now() / 1000;
        const time = () => (started === null ? base : base + (now() - started));
        const syncState = () => { playerState = started === null ? 2 : 1; };
        const emit = (state) => {
            playerState = state;
            opts.events && opts.events.onStateChange && opts.events.onStateChange({ target: this, data: state });
        };
        const render = () => {
            syncState();
            box.dataset.videoId = videoId;
            box.dataset.state = playerState === 1 ? 'playing' : 'paused';
            if (!keepIframe) box.textContent = `YT ${videoId}`;
        };
        this.getCurrentTime = () => time();
        this.getPlayerState = () => {
            if (policy) policy.playerStateReads = (policy.playerStateReads || 0) + 1;
            return playerState;
        };
        this.getDuration = () => policy?.duration || 0;
        this.mute = () => { muted = true; };
        this.unMute = () => { muted = false; };
        this.isMuted = () => muted;
        this.getVolume = () => volume;
        this.setVolume = nextVolume => { volume = nextVolume; };
        const startPlaying = () => {
            if (playerState === 0) base = 0;
            if (policy?.startCued) (policy.playStarts ??= []).push(base);
            hasPlayed = true;
            if (started === null) started = now();
            emit(1);
            render();
        };
        const startBuffering = () => {
            if (started !== null) { base = time(); started = null; }
            emit(3);
            box.dataset.state = 'buffering';
        };
        const autoplayBlocked = () => {
            policy.blockedEvents = (policy.blockedEvents || 0) + 1;
            opts.events && opts.events.onAutoplayBlocked && opts.events.onAutoplayBlocked({ target: this });
        };
        if (policy) {
            policy.players = policy.players || [];
            // Stored callbacks let focused tests deliver a provider event after
            // a source change or room teardown without changing application state.
            const finishAtEnd = () => {
                base = this.getDuration();
                started = null;
                emit(0);
                box.dataset.state = 'ended';
            };
            policyPlayer = { emitAutoplayBlocked: autoplayBlocked, startBuffering, finishPlayback: startPlaying, finishAtEnd };
            policy.players.push(policyPlayer);
        }
        this.playVideo = () => {
            if (policy) {
                policy.playCalls = (policy.playCalls || 0) + 1;
                if (window.__autoplayInTap) policy.playCallsInTap = (policy.playCallsInTap || 0) + 1;
                if (policy.blocked || (policy.requiresTap && !window.__autoplayInTap)) {
                    if (policy.emitPausedOnBlocked) emit(2);
                    setTimeout(autoplayBlocked, policy.blockedDelayMs || 0);
                    return;
                }
                if (policy.deferPlaying) {
                    if (policy.bufferDeferredPlay) startBuffering();
                    return;
                }
            }
            startPlaying();
        };
        this.pauseVideo = () => {
            if (started !== null) {
                base = time();
                started = null;
            }
            emit(2);
            render();
        };
        this.seekTo = (s) => {
            if (policy) {
                policy.seekCalls = (policy.seekCalls || 0) + 1;
                if (policy.ignoreSeekBeforePlaying && !hasPlayed) return;
                if (policy.bufferNextSeek && playerState === 1) {
                    policy.bufferNextSeek = false;
                    base = s; started = null;
                    startBuffering();
                    return;
                }
            }
            base = s;
            // YouTube plays if seekTo is called while the video is only cued.
            if (policy?.startCued && playerState === 5) {
                startPlaying();
                return;
            }
            if (started !== null) started = now();
            render();
        };
        const swapVideo = (id, startSeconds, autoplay) => {
            const wasPlaying = playerState === 1;
            videoId = id;
            base = startSeconds || 0;
            started = null;
            emit(5);
            render();
            setTimeout(() => {
                if (autoplay || wasPlaying) {
                    if (policy) this.playVideo();
                    else { started = now(); emit(1); }
                } else {
                    emit(2);
                }
                render();
            }, 0);
        };
        this.cueVideoById = (id, startSeconds) => {
            videoId = id;
            base = startSeconds || 0;
            started = null;
            emit(5);
            box.dataset.state = 'cued';
        };
        this.loadVideoById = (arg) => {
            const id = typeof arg === 'string' ? arg : arg.videoId;
            const start = typeof arg === 'object' && arg ? arg.startSeconds : 0;
            swapVideo(id, start, true);
        };
        this.stopVideo = () => { base = 0; started = null; emit(2); render(); };
        render();
        if (policy?.startCued) {
            playerState = 5;
            box.dataset.state = 'cued';
        }
        window.__ytLog.push(this);
        let ready = false;
        const finishReady = () => {
            if (ready) return;
            ready = true;
            if (policy) policy.readyEvents = (policy.readyEvents || 0) + 1;
            opts.events && opts.events.onReady && opts.events.onReady({ target: this });
        };
        if (policy?.deferReady) policyPlayer.finishReady = finishReady;
        else setTimeout(finishReady, 10);
    }
};
setTimeout(() => window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(), 0);
