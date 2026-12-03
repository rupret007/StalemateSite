/* Presentation shared by room cameras and call previews. */
(() => {
    'use strict';
    const dialog = document.querySelector('[data-camera-viewer]');
    if (!dialog?.showModal) return;
    const expanded = dialog.querySelector('video');
    const fill = dialog.querySelector('[data-camera-fill]');
    let active = null;

    function release() {
        if (!active) return;
        const { button, track } = active;
        active = null;
        track.removeEventListener('ended', close);
        expanded.srcObject = null;
        const room = button.closest('#chat-pane');
        const fallback = [
            button,
            room?.querySelector('[data-call-toggle]'),
            room?.querySelector('[data-room-chat-toggle]'),
            document.querySelector('.phonetabs [aria-current="true"]'),
            room?.querySelector('[data-tabs] [aria-selected="true"]')
        ].find(control => control?.getClientRects().length && !control.disabled);
        fallback?.focus({ preventScroll: true });
    }

    function close() {
        if (dialog.open) dialog.close();
        release();
    }

    dialog.querySelector('[data-camera-close]').addEventListener('click', close);
    dialog.addEventListener('close', () => { if (!dialog.open) release(); });
    fill.addEventListener('click', () => {
        const fillsScreen = dialog.toggleAttribute('data-fill');
        fill.textContent = fillsScreen ? 'Fit frame' : 'Fill screen';
    });

    function attach(video) {
        const picture = document.createElement('div');
        picture.className = 'camera-picture';
        const button = document.createElement('button');
        button.className = 'camera-expand';
        button.type = 'button';
        button.textContent = '⛶';
        button.hidden = true;
        button.setAttribute('aria-label', 'Expand camera');
        button.setAttribute('aria-haspopup', 'dialog');
        button.title = 'Expand camera';
        video.before(picture);
        picture.append(video, button);

        function reset() {
            button.hidden = true;
            picture.style.removeProperty('--camera-ratio');
            picture.removeAttribute('data-portrait');
            if (active?.button === button) close();
        }

        function update() {
            if (!video.srcObject || video.hidden || !video.videoWidth || !video.videoHeight) {
                reset();
                return;
            }
            picture.style.setProperty('--camera-ratio', video.videoWidth / video.videoHeight);
            picture.toggleAttribute('data-portrait', video.videoWidth < video.videoHeight);
            button.hidden = false;
        }

        for (const event of ['loadedmetadata', 'resize', 'playing', 'emptied']) video.addEventListener(event, update);
        button.addEventListener('click', () => {
            const track = video.srcObject?.getVideoTracks().find(track => track.readyState === 'live');
            if (!track || video.hidden) return;
            // Share the existing video track without carrying the room's audio or starting a device.
            expanded.controls = false;
            expanded.srcObject = new MediaStream([track]);
            active = { button, track };
            track.addEventListener('ended', close, { once: true });
            dialog.removeAttribute('data-fill');
            fill.textContent = 'Fill screen';
            dialog.showModal();
            expanded.play()?.catch(() => { if (active?.track === track) expanded.controls = true; });
        });
        return { reset, update };
    }

    window.LobbyCamera = { attach };
})();
