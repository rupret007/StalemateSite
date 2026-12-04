/* Shared progressive enhancement. Navigation, music names and
   mailing-list copy all work without JavaScript. */
(function () {
    'use strict';
    let initialized = false;

    function bindLyricVideoRecovery() {
        const player = document.querySelector('#manic-video');
        const video = player?.querySelector('video');
        const status = player?.querySelector('[data-lyric-video-status]');
        const retry = player?.querySelector('[data-lyric-video-retry]');
        if (!video || !status || !retry) return;

        function showFailure() {
            status.hidden = false;
            status.textContent = 'The lyric video could not load. Try again or play the audio below.';
            retry.hidden = false;
            retry.removeAttribute('aria-disabled');
        }

        // When the native player uses <source>, the failure can land on that element.
        video.addEventListener('error', showFailure, true);
        video.addEventListener('playing', () => {
            if (document.activeElement === retry) video.focus({ preventScroll: true });
            retry.hidden = true;
            retry.removeAttribute('aria-disabled');
            status.textContent = '';
            status.hidden = true;
        });
        retry.addEventListener('click', () => {
            if (retry.getAttribute('aria-disabled') === 'true') return;
            retry.setAttribute('aria-disabled', 'true');
            status.textContent = 'Opening the lyric video.';
            video.load();
            video.play().catch(error => {
                if (error?.name === 'AbortError') {
                    status.textContent = 'The video paused. Retry video to play it again.';
                    retry.removeAttribute('aria-disabled');
                } else showFailure();
            });
        });
        if (video.error) showFailure();
    }

    function start() {
        if (initialized) return;
        initialized = true;
        bindLyricVideoRecovery();

        const archive = document.querySelector('details#shows');
        if (archive) {
            const openLinkedArchive = () => {
                if (window.location.hash === '#shows' && !archive.hidden) archive.open = true;
            };
            openLinkedArchive();
            window.addEventListener('hashchange', openLinkedArchive);
            document.querySelectorAll('a[href="#shows"]').forEach(link => {
                link.addEventListener('click', event => {
                    // A repeated click can keep the same hash after the visitor closes the archive.
                    if (event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) openLinkedArchive();
                });
            });
        }

        document.querySelectorAll('[data-listen-load]').forEach((button) => {
            const row = button.closest('[data-listen-track]');
            const slot = row && row.querySelector('[data-listen-embed]');
            const src = button.getAttribute('data-embed-src') || '';
            if (!slot || !src.startsWith('https://embed.music.apple.com/')) return;
            const initialLabel = button.textContent;
            const initialName = button.getAttribute('aria-label');
            const status = document.createElement('p');
            status.id = `listen-preview-status-${[...document.querySelectorAll('[data-listen-load]')].indexOf(button)}`;
            status.setAttribute('role', 'status');
            status.hidden = true;
            slot.append(status);
            button.setAttribute('aria-describedby', status.id);
            let frame = null;
            let attempt = null;
            function retire() {
                if (!attempt) return;
                clearTimeout(attempt.timer);
                attempt.frame.removeEventListener('load', attempt.onLoad);
                attempt.frame.removeEventListener('error', attempt.onError);
                attempt = null;
            }
            function reset() {
                retire();
                frame?.remove();
                frame = null;
                slot.hidden = true;
                status.hidden = true;
                status.textContent = '';
                button.textContent = initialLabel;
                if (initialName === null) button.removeAttribute('aria-label');
                else button.setAttribute('aria-label', initialName);
                button.removeAttribute('aria-disabled');
                slot.removeAttribute('aria-busy');
            }
            button.addEventListener('click', () => {
                if (attempt) return;
                frame?.remove();
                frame = document.createElement('iframe');
                frame.title = button.getAttribute('data-embed-title') || 'Apple Music player';
                frame.height = '175';
                frame.loading = 'eager';
                frame.allow = 'autoplay *; encrypted-media *; clipboard-write';
                frame.setAttribute('sandbox', 'allow-forms allow-popups allow-same-origin allow-scripts allow-storage-access-by-user-activation allow-top-navigation-by-user-activation');
                const current = { frame, timer: null, onLoad: null, onError: null };
                attempt = current;
                function settle(message, stop = false) {
                    if (attempt !== current) return;
                    retire();
                    if (stop) { frame.remove(); frame = null; }
                    button.textContent = 'Reload player';
                    button.setAttribute('aria-label', `Reload ${button.getAttribute('data-embed-title') || 'Apple Music player'}`);
                    button.removeAttribute('aria-disabled');
                    slot.removeAttribute('aria-busy');
                    status.textContent = message;
                }
                // Cross-origin frame load is not proof that its media can play.
                current.onLoad = () => settle('If the player does not play, reload it or use the streaming links.');
                current.onError = () => settle('The embedded player could not be opened. Reload it or use the streaming links.', true);
                frame.addEventListener('load', current.onLoad);
                frame.addEventListener('error', current.onError);
                current.timer = setTimeout(() => settle('The embedded player is taking longer than expected. Reload it or use the streaming links.', true), 10000);
                slot.hidden = false;
                status.hidden = false;
                status.textContent = 'Opening the player. You can also use the streaming links.';
                slot.setAttribute('aria-busy', 'true');
                // Keep focus on the control while duplicate activations are ignored.
                button.textContent = 'Opening…';
                button.setAttribute('aria-label', `Opening ${frame.title}`);
                button.setAttribute('aria-disabled', 'true');
                frame.src = src;
                slot.appendChild(frame);
            });
            window.addEventListener('pagehide', reset);
        });

        const logo = document.getElementById('logo');
        function showLogoFallback() {
            if (!logo) return;
            logo.hidden = true;
            const brand = logo.closest('.brand');
            if (brand && !brand.querySelector('.logo-fallback')) {
                const fallback = document.createElement('span');
                fallback.className = 'logo-fallback';
                fallback.textContent = 'STALEMATE';
                brand.prepend(fallback);
            }
        }
        if (logo) {
            logo.addEventListener('error', showLogoFallback);
            if (logo.complete && logo.naturalWidth === 0) showLogoFallback();
        }

        const header = document.querySelector('.site-header');
        function measureHeader() {
            const height = header?.getBoundingClientRect().height;
            if (height > 0) {
                const measured = `${Math.ceil(height)}px`;
                if (document.body.classList.contains('qr-page')) {
                    // QR intro spacing also uses the existing token. Measure only
                    // its sticky-header scroll clearance, preserving that spacing.
                    document.documentElement.style.scrollPaddingTop = measured;
                } else document.documentElement.style.setProperty('--header-height', measured);
            }
        }
        if (header && 'ResizeObserver' in window) new ResizeObserver(measureHeader).observe(header);
        window.addEventListener('resize', measureHeader, { passive: true });
        measureHeader();

        if (window.matchMedia) {
            document.documentElement.classList.toggle(
                'motion-ok',
                !window.matchMedia('(prefers-reduced-motion: reduce)').matches
            );
        }

        document.querySelectorAll('[data-load-preview]').forEach((button) => {
            const host = button.closest('[data-embed]') || button.parentElement;
            const template = host?.querySelector('template[data-preview-template]');
            if (!host || !template || !template.content.querySelector('iframe')) return;
            button.hidden = false;
            button.addEventListener('click', () => {
                if (host.querySelector('iframe')) return;
                host.append(template.content.cloneNode(true));
                button.hidden = true;
            });
            window.addEventListener('pagehide', () => {
                host.querySelectorAll('iframe').forEach((frame) => frame.remove());
                button.hidden = false;
            });
        });

        const mailing = document.querySelector('[data-mailing-form]');
        const mailingStatus = document.querySelector('[data-mailing-status]');
        if (mailing && mailingStatus) {
            mailing.addEventListener('submit', (event) => {
                event.preventDefault();
                mailingStatus.textContent = 'Mailing list tool not connected yet [MAILING LIST TOOL NEEDED].';
            });
        }

        const share = document.querySelector('[data-share-band]');
        const status = document.querySelector('[data-share-status]');
        const fallback = document.querySelector('[data-share-fallback]');
        const copy = document.querySelector('[data-copy-band]');
        if (!share || !status || !fallback || !copy) return;

        const bandUrl = (window.StalemateSite && window.StalemateSite.publicUrl())
            || 'https://stalemate.band/';
        let busy = false;
        let generation = 0;
        share.hidden = false;
        const showFallback = () => {
            fallback.hidden = false;
            status.textContent = 'Copy the band website below.';
        };
        const setBusy = (value) => {
            busy = value;
            share.setAttribute('aria-disabled', String(value));
            copy.setAttribute('aria-disabled', String(value));
        };
        share.addEventListener('click', async () => {
            if (busy) return;
            if (typeof navigator.share !== 'function') {
                showFallback();
                return;
            }
            setBusy(true);
            const request = ++generation;
            status.textContent = '';
            try {
                await navigator.share({
                    title: 'Stalemate',
                    text: 'Punk rock originals from Stalemate.',
                    url: bandUrl
                });
                if (request === generation) status.textContent = 'Sharing options closed.';
            } catch (error) {
                if (request !== generation) return;
                if (error?.name === 'AbortError') {
                    fallback.hidden = false;
                    status.textContent = 'Sharing canceled or unavailable.';
                } else showFallback();
            } finally {
                if (request === generation) setBusy(false);
            }
        });
        copy.addEventListener('click', async () => {
            if (busy) return;
            const focusAtClick = document.activeElement;
            setBusy(true);
            const request = ++generation;
            try {
                if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
                await navigator.clipboard.writeText(bandUrl);
                if (request === generation) status.textContent = 'Band website copied.';
            } catch {
                if (request !== generation) return;
                status.textContent = 'Select the website address and copy it manually.';
                const urlField = fallback.querySelector('#band-share-url');
                if (urlField && document.activeElement === focusAtClick) {
                    urlField.focus();
                    urlField.select();
                    status.textContent = 'Copy the selected website address manually.';
                }
            } finally {
                if (request === generation) setBusy(false);
            }
        });
        window.addEventListener('pagehide', () => {
            generation += 1;
            setBusy(false);
            status.textContent = '';
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
        start();
    }
}());

// Games promo click events; no-ops until the analytics helper (window.smTrack) is on the page.
document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-track]') : null;
    if (el && typeof window.smTrack === 'function') window.smTrack(el.getAttribute('data-track'));
});
