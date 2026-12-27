const { test, expect, tapHeight } = require('./fixtures');

const TRACKS = [
    ['Andrea', 'andrea', 'https://music.apple.com/us/album/andrea/1718463871?i=1718463872', '6GBydFSUtZ7wZ7pSAvbytw'],
    ['It’s Only Been 18', 'only-been-18', 'https://music.apple.com/us/album/its-been-only-18/1718464113?i=1718464114', '00i8GYyog0bCGJnhtqNJKo']
];
const SPOTIFY_ARTIST = 'https://open.spotify.com/artist/5cZqYe3bDw3xcKIk4aPHNH';
const ALLOWED_SPOTIFY = new Set([SPOTIFY_ARTIST, ...TRACKS.map(([, , , id]) => `https://open.spotify.com/track/${id}`)]);


for (const [name, javaScriptEnabled] of [['without JavaScript', false], ['when audio scripts fail to load', true]]) {
    test.describe(name, () => {
        test.use({ javaScriptEnabled });

        test('home keeps native media and streaming links available without inert audio controls', async ({ page }) => {
            if (javaScriptEnabled) {
                await page.route(url => /\/js\/(music-preference|site-player)\.js$/.test(url.pathname), route => route.abort());
            }
            await page.goto('/');
            const player = page.locator('#manic-video video');
            await expect(player).toBeVisible();
            await expect(player).toHaveAttribute('controls', '');
            await expect(player.locator('source')).toHaveAttribute('src', 'assets/manic.mp4');
            for (const button of await page.locator('[data-site-play], [data-music-toggle]').all()) {
                await expect(button).toBeHidden();
            }
            const listen = page.locator('#listen');
            for (const [title, , apple, spotify] of TRACKS) {
                const artistLink = listen.getByRole('link', { name: `${title} on Spotify` });
                await expect(artistLink).toHaveAttribute('href', `https://open.spotify.com/track/${spotify}`);
                await expect(listen.getByRole('link', { name: `${title} on Apple Music` })).toHaveAttribute('href', apple);
                await artistLink.focus();
                await expect(artistLink).toBeFocused();
            }
            await expect(page.locator('#stalemate-site-player')).toHaveCount(0);
        });
    });
}
test('hero Play audio starts same-origin Manic audio on first tap', async ({ page }) => {
    await page.goto('/');
    const play = page.locator('#home [data-site-play="manic"]').first();
    await expect(play).toHaveText('▶ PLAY MANIC');
    await play.click();
    await expect.poll(() => page.evaluate(() => {
        const el = document.getElementById('stalemate-site-player');
        return el && !el.paused && el.src.includes('/play/stalemate/manic.m4a');
    })).toBe(true);
    await expect(play).toHaveAccessibleName('Play Manic audio');
    await expect(play).toHaveAttribute('aria-pressed', 'true');
});

test('listen section plays on-site audio only on tap', async ({ page }) => {
    await page.goto('/');
    const section = page.locator('#listen');
    await expect(section).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Primary navigation', exact: true }).getByRole('link', { name: 'Listen' })).toHaveAttribute('href', '#listen');
    await expect(section.locator('iframe')).toHaveCount(0);
    await expect(page.locator('[href*="4rwTyXLXW0blHBUjQdJmA7"], [src*="4rwTyXLXW0blHBUjQdJmA7"]')).toHaveCount(0);
    expect(await page.content()).not.toContain('4rwTyXLXW0blHBUjQdJmA7');
    const spotifyHrefs = await page.locator('a[href*="spotify.com"]').evaluateAll((links) => links.map((a) => a.getAttribute('href')));
    for (const href of spotifyHrefs) expect(ALLOWED_SPOTIFY.has(href), href).toBe(true);
    await expect(section.locator(`a[href="${SPOTIFY_ARTIST}"]`)).toBeVisible();

    const gamesLink = section.locator('.listen-games-link a');
    await expect(gamesLink).toHaveAttribute('href', '#games');
    expect(tapHeight(await gamesLink.boundingBox())).toBeGreaterThanOrEqual(44);

    const rows = section.locator('[data-listen-track]');
    await expect(rows).toHaveCount(TRACKS.length);
    for (const [index, [title, playId, href, spotifyId]] of TRACKS.entries()) {
        const row = rows.nth(index);
        await expect(row.locator('h3')).toHaveText(title);
        const link = row.locator('a', { hasText: 'Apple Music' });
        await expect(link).toHaveAttribute('href', href);
        expect(tapHeight(await link.boundingBox())).toBeGreaterThanOrEqual(46);
        const spotify = row.locator('a', { hasText: 'Spotify' });
        await expect(spotify).toHaveAttribute('href', `https://open.spotify.com/track/${spotifyId}`);
        expect(tapHeight(await spotify.boundingBox())).toBeGreaterThanOrEqual(46);
        const playBtn = row.locator('[data-site-play]');
        await expect(playBtn).toHaveAttribute('data-site-play', playId);
        expect(tapHeight(await playBtn.boundingBox())).toBeGreaterThanOrEqual(46);
    }
    await expect(section.locator('a[href="https://music.apple.com/us/album/my-mom-says-were-cool/1718884118"]')).toBeVisible();
    const html = await page.content();
    for (const gone of ['Over 18', 'over-18-1997', '1718884699', '5d7NzhgfZgFBvKiYa63xea']) expect(html).not.toContain(gone);

    await rows.first().locator('[data-site-play]').click();
    await expect.poll(() => page.evaluate(() => {
        const el = document.getElementById('stalemate-site-player');
        return el && el.src.includes('/play/stalemate/andrea.m4a') && !el.paused;
    })).toBe(true);
    await expect(rows.first().locator('[data-site-play]')).toHaveAttribute('aria-pressed', 'true');
    await rows.first().locator('[data-site-play]').click();
    await expect.poll(() => page.evaluate(() => {
        const el = document.getElementById('stalemate-site-player');
        return el && el.paused;
    })).toBe(true);
    await expect(rows.first().locator('[data-site-play]')).toHaveAttribute('aria-pressed', 'false');
    await rows.first().locator('[data-site-play]').click();
    await expect.poll(() => page.evaluate(() => {
        const el = document.getElementById('stalemate-site-player');
        return el && !el.paused;
    })).toBe(true);

    const fits = await page.evaluate(() => Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) <= innerWidth + 1);
    expect(fits).toBe(true);
});

test('blocked on-site audio keeps focused manual reload and the existing streaming destinations', async ({ page }) => {
    await page.clock.install();
    let attempts = 0;
    await page.route('**/play/stalemate/andrea.m4a', async route => {
        attempts += 1;
        if (attempts === 1) await route.abort('internetdisconnected');
        else await route.continue();
    }, { times: 2 });
    await page.goto('/');
    const row = page.locator('[data-listen-track]').first();
    const button = row.locator('[data-site-play]');
    const destinations = await row.locator('a').evaluateAll(links => links.map(link => link.href));
    await button.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => attempts).toBe(1);
    await page.clock.fastForward(10_001);
    await expect(button).toHaveText('Reload player');
    await expect(button).toBeFocused();
    const status = row.getByRole('status');
    await expect(status).toHaveText(/taking longer|could not be opened/);
    await expect(button).toHaveAccessibleName('Reload Andrea here');
    await expect(status).not.toHaveText(/^(Playing|Successfully loaded|Playback started)/i);
    await expect(button).toHaveAttribute('aria-describedby', await status.getAttribute('id'));
    await page.keyboard.press('Enter');
    await expect.poll(() => attempts).toBe(2);
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(button).toHaveAccessibleName('▶ PLAY HERE. Play Andrea here');
    expect(await row.locator('a').evaluateAll(links => links.map(link => link.href))).toEqual(destinations);
});

test('turning off music during a stalled load keeps the play control ready', async ({ page }) => {
    let pending;
    let attempts = 0;
    await page.route('**/play/stalemate/andrea.m4a', async route => {
        attempts += 1;
        if (attempts === 1) pending = route;
        else await route.continue();
    }, { times: 2 });
    try {
        await page.goto('/');
        const row = page.locator('[data-listen-track]').first();
        const play = row.locator('[data-site-play]');
        const music = page.getByRole('button', { name: 'Site music on or off' }).first();
        await play.click();
        await expect.poll(() => attempts).toBe(1);
        await expect(play).toHaveAccessibleName('Opening Andrea');
        await music.click();
        await expect(music).toHaveAttribute('aria-pressed', 'false');
        await expect(play).toHaveAccessibleName('▶ PLAY HERE. Play Andrea here');
        await expect(play).not.toHaveAttribute('data-site-play-reload', 'true');
        await expect(row.getByRole('status', { includeHidden: true })).toBeHidden();
        await music.click();
        await play.click();
        await expect.poll(() => attempts).toBe(2);
        await expect(play).toHaveAttribute('aria-pressed', 'true');
    } finally {
        if (pending) await pending.abort().catch(() => {});
    }
});

test('stalled on-site audio cancels late load and offers only deliberate retries', async ({ page }) => {
    await page.clock.install();
    const attempts = [];
    // Intercept the two user starts. The real local server handles native
    // byte-range fetches during playback after the retry.
    await page.route('**/play/stalemate/andrea.m4a', route => { attempts.push(route); }, { times: 2 });
    try {
        await page.goto('/');
        const row = page.locator('[data-listen-track]').first();
        const button = row.locator('[data-site-play]');
        const status = row.getByRole('status');
        await button.focus();
        await page.keyboard.press('Enter');
        await expect.poll(() => attempts.length).toBe(1);
        await expect(button).toHaveAttribute('aria-disabled', 'true');
        await expect(button).toBeFocused();
        await page.keyboard.press('Enter');
        expect(attempts).toHaveLength(1);
        await page.clock.fastForward(10_001);
        await expect(status).toContainText('taking longer');
        await expect(button).toHaveText('Reload player');
        await page.clock.fastForward(30_000);
        expect(attempts).toHaveLength(1);
        await page.keyboard.press('Enter');
        await expect.poll(() => attempts.length).toBe(2);
        await expect(button).toHaveAttribute('aria-disabled', 'true');
        await expect(status).toContainText('Opening');
        await attempts[1].continue();
        await expect.poll(() => page.evaluate(() => {
            const el = document.getElementById('stalemate-site-player');
            return el && !el.paused;
        })).toBe(true);
        await expect(button).toHaveAttribute('aria-pressed', 'true');
    } finally {
        for (const route of attempts) await route.abort().catch(() => {});
    }
});

test('leaving an opening on-site preview retires it before history return', async ({ page }) => {
    const attempts = [];
    await page.route('**/play/stalemate/andrea.m4a', route => { attempts.push(route); });
    try {
        await page.goto('/');
        const button = page.locator('[data-listen-track]').first().locator('[data-site-play]');
        await button.click();
        await expect.poll(() => attempts.length).toBe(1);
        await page.evaluate(() => window.addEventListener('pagehide', () => sessionStorage.setItem('test-site-audio-exit', JSON.stringify({
            paused: document.getElementById('stalemate-site-player')?.paused ?? true,
            label: document.querySelector('[data-listen-track] [data-site-play]').textContent,
            busy: document.querySelector('[data-listen-track] [data-site-play]').getAttribute('aria-disabled'),
            status: document.querySelector('[data-listen-track] [data-site-play-status]')?.textContent || ''
        })), { once: true }));
        await page.goto('/qr/');
        expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('test-site-audio-exit')))).toEqual({
            paused: true,
            label: '▶ PLAY HERE',
            busy: null,
            status: ''
        });
        await page.goBack();
        await expect(button).toHaveText('▶ PLAY HERE');
        expect(await page.evaluate(() => document.getElementById('stalemate-site-player')?.paused ?? true)).toBe(true);
        expect(attempts).toHaveLength(1);
    } finally {
        for (const route of attempts) await route.abort().catch(() => {});
    }
});

test('QR Listen clears the actual sticky header through phone rotation while keeping compact portrait spacing', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/qr/');
    // A tall header scrolls away. Reserve space only when it stays pinned.
    for (const viewport of [{ width: 320, height: 568 }, { width: 568, height: 320 }, { width: 568, height: 240 }, { width: 1280, height: 900 }]) {
        await page.setViewportSize(viewport);
        await expect.poll(() => page.evaluate(() => {
            const header = document.querySelector('.site-header');
            const height = header.getBoundingClientRect().height;
            const tall = height > innerHeight * 0.4;
            const padding = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
            return getComputedStyle(header).position === (tall ? 'static' : 'sticky')
                && Math.abs(padding - (tall ? 0 : height)) < 1;
        })).toBe(true);
        await page.locator('.site-nav a[href="#manic"]').click();
        await expect.poll(() => page.evaluate(() => document.querySelector('#manic').getBoundingClientRect().top - document.querySelector('.site-header').getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(-1);
        const introPadding = viewport.width < viewport.height ? '16px' : '112px';
        expect(await page.locator('.qr-intro').evaluate(el => getComputedStyle(el).paddingTop)).toBe(introPadding);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
        await page.locator('a[href="#top"]').click();
    }
});

test('scanning the keychain on a compact portrait phone keeps Play Manic on the first screen', async ({ page }) => {
    await page.route('**/manic.m4a', route => route.abort());
    for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(viewport);
        await page.goto('/tap/?src=keychain');
        await expect(page).toHaveURL(/\/qr\/\?src=keychain$/);
        const play = page.locator('[data-qr-play]');
        await expect(play).toBeInViewport({ ratio: 1 });
        expect(await play.evaluate(button => {
            const top = document.querySelector('.site-header').getBoundingClientRect().bottom;
            return button.getBoundingClientRect().top >= top;
        })).toBe(true);
    }
});

test('the printed QR page links directly to its games and Hang Out choices', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/tap/?src=keychain');
    await expect(page.locator('#qr-title')).toHaveCSS('-webkit-text-fill-color', 'rgb(244, 240, 230)');
    await expect(page.locator('#manic-title')).toHaveCSS('-webkit-text-fill-color', 'rgb(244, 240, 230)');
    const shortcut = page.getByRole('link', { name: 'Games & Hang Out', exact: true });
    await expect(shortcut).toBeInViewport({ ratio: 1 });
    await shortcut.focus();
    await page.keyboard.press('Enter');
    const choices = page.getByRole('region', { name: 'Games & Hang Out' });
    await expect(choices).toBeFocused();
    await expect(page).toHaveURL(/\/qr\/\?src=keychain#qr-games$/);
    const solo = choices.getByRole('link', { name: 'Play solo', exact: true });
    const hangOut = choices.getByRole('link', { name: 'Join Hang Out', exact: true });
    await expect(solo).toBeInViewport({ ratio: 1 });
    await expect(solo).toHaveAttribute('href', '../play/#hub-games');
    await expect(hangOut).toBeInViewport({ ratio: 1 });
    await expect(hangOut).toHaveAttribute('href', 'https://stalemate-hangout-demo.jeffstory007.workers.dev/?via=stalemate');
});

test('the QR audio player distinguishes blocked autoplay from a blocked Play tap', async ({ page }) => {
    await page.addInitScript(() => {
        window.qrPlayAttempts = 0;
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function () {
            if (!this.matches('[data-qr-audio]')) return play.call(this);
            window.qrPlayAttempts += 1;
            return Promise.reject(new DOMException('Blocked in the browser', 'NotAllowedError'));
        };
    });
    await page.goto('/qr/');
    await expect.poll(() => page.evaluate(() => window.qrPlayAttempts)).toBe(1);
    const status = page.locator('[data-qr-status]');
    await expect(status).toHaveText('Press Play Manic to listen.');
    await expect(page.locator('[data-qr-audio]')).toHaveAttribute('preload', 'metadata');
    const play = page.getByRole('button', { name: 'Play Manic' });
    await expect(play).toHaveAttribute('aria-pressed', 'false');
    await play.click();
    await expect(status).toHaveText('Playback was blocked. Try Play Manic again.');
    await expect(play).toBeFocused();
});

test('QR Data Saver leaves preloading off and keeps playback available', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'connection', { value: { saveData: true } });
        HTMLMediaElement.prototype.play = () => Promise.reject(new DOMException('Blocked', 'NotAllowedError'));
    });
    await page.goto('/qr/');
    await expect(page.locator('[data-qr-status]')).toHaveText('Press Play Manic to listen.');
    await expect(page.locator('[data-qr-audio]')).toHaveAttribute('preload', 'none');
    await expect(page.getByRole('button', { name: 'Play Manic' })).toBeEnabled();
});

test.describe('QR browser navigation', () => {
    // The fixed clock removes Navigation Timing entries in Playwright.
    test.use({ showTime: null });

    test('reloading the QR page leaves Manic unloaded until Play', async ({ page }) => {
        const audioRequests = [];
        page.on('request', request => {
            if (new URL(request.url()).pathname === '/play/stalemate/manic.m4a') audioRequests.push(request.url());
        });
        await page.goto('/qr/');
        await page.reload();
        const audio = page.locator('[data-qr-audio]');
        const play = page.locator('[data-qr-play]');
        await expect(play).toBeVisible();
        expect(await audio.evaluate(element => [element.preload, element.getAttribute('src'), element.paused]))
            .toEqual(['none', null, true]);
        const alreadyRequested = audioRequests.length;
        await Promise.all([
            page.waitForRequest(request => new URL(request.url()).pathname === '/play/stalemate/manic.m4a'),
            play.click()
        ]);
        await expect(play).toHaveAttribute('aria-pressed', 'true');
        expect(audioRequests.length).toBeGreaterThan(alreadyRequested);
    });
});

test('Manic teaser and stalemate.band share metadata', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.hero-video__teaser[data-show-copy]')).toContainText('Manic is just the first');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://stalemate.band/');
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', 'https://stalemate.band/');
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', 'https://stalemate.band/assets/og.png');
    await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute('content', 'https://stalemate.band/assets/og.png');
    expect(await page.content()).not.toContain('rupret007.github.io');
    expect((await page.request.get('assets/og.png')).status()).toBe(200);
});

test('the keychain lyric video link focuses the visible player on a compact phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/qr/');
    await page.getByRole('link', { name: 'Watch the lyric video', exact: true }).click();
    await expect(page).toHaveURL(/\/#manic-video$/);
    const target = page.locator('#manic-video');
    const player = target.locator('video');
    await expect(target).toBeFocused();
    await expect(player).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await expect.poll(async () => (await player.boundingBox()).y -
        await page.locator('.site-header').evaluate(header => header.getBoundingClientRect().bottom)
    ).toBeGreaterThanOrEqual(0);
});

test('the QR Past shows link opens the show archive and keeps it collapsible', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-01T12:00:00-06:00'));
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/qr/');
    await page.getByRole('link', { name: 'Past shows', exact: true }).click();
    await expect(page).toHaveURL(/\/#shows$/);
    const archive = page.locator('#shows');
    await expect(archive).toBeFocused();
    const summary = archive.locator('summary');
    await expect(summary).toBeInViewport({ ratio: 1 });
    const showTime = archive.getByText('Saturday, Oct 24, 2026 · 4:45 PM Central');
    await expect(showTime).toBeVisible();
    await summary.click();
    await expect(showTime).toBeHidden();
    await summary.click();
    await expect(showTime).toBeVisible();
});

test('denied clipboard access focuses and selects the Stalemate address for manual copying', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
            writeText: async () => { throw new Error('Clipboard denied by fixture'); }
        } });
    });
    await page.goto('/');
    await page.locator('[data-share-band]').click();
    const copy = page.locator('[data-copy-band]');
    await copy.focus();
    await page.keyboard.press('Enter');
    const url = page.getByLabel('Band website');
    await expect(url).toHaveValue('https://stalemate.band/');
    await expect(url).toBeFocused();
    expect(await url.evaluate(input => [input.selectionStart, input.selectionEnd]))
        .toEqual([0, 'https://stalemate.band/'.length]);
    await expect(page.locator('[data-share-status]')).toHaveText('Copy the selected website address manually.');
});

test('the Music toggle still mutes the page when browser storage cannot be written', async ({ page }) => {
    await page.addInitScript(() => {
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
            if (key === 'stalemate.music') throw new DOMException('Storage is full', 'QuotaExceededError');
            return setItem.call(this, key, value);
        };
    });
    await page.goto('/qr/');
    const toggle = page.locator('[data-music-toggle]');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await toggle.click();
    await expect(toggle).toHaveText('Music off');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('html')).toHaveAttribute('data-stalemate-music-pref', 'off');
    await expect.poll(() => page.locator('[data-qr-audio]').evaluate(audio => audio.paused)).toBe(true);
    await toggle.click();
    await expect(toggle).toHaveText('Music on');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
});

test('a saved music preference from another tab replaces the temporary fallback', async ({ page, context }) => {
    await page.addInitScript(() => {
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
            if (key === 'stalemate.music') throw new DOMException('Storage is full', 'QuotaExceededError');
            return setItem.call(this, key, value);
        };
    });
    await page.goto('/qr/');
    const toggle = page.locator('[data-music-toggle]');
    await toggle.click();
    await expect(toggle).toHaveText('Music off');
    const otherTab = await context.newPage();
    try {
        await otherTab.goto('/');
        await otherTab.evaluate(() => localStorage.setItem('stalemate.music', 'on'));
        await expect(toggle).toHaveText('Music on');
    } finally {
        await otherTab.close();
    }
});

test('the QR native audio fallback follows both music toggle states if enhancement fails', async ({ page }) => {
    await page.route(url => url.pathname === '/qr/script.js', route => route.abort());
    await page.goto('/qr/');
    const audio = page.locator('[data-qr-audio]');
    const toggle = page.locator('[data-music-toggle]');
    await expect(audio).toBeVisible();
    await toggle.click();
    await expect(audio).toBeHidden();
    await toggle.click();
    await expect(audio).toBeVisible();
});

test('muted playback explains how to turn music on beside the control that was tapped', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 740 });
    await page.addInitScript(() => localStorage.setItem('stalemate.music', 'off'));
    await page.goto('/');
    const hero = page.locator('#manic-video');
    const playManic = hero.getByRole('button', { name: 'Play Manic audio' });
    await playManic.click();
    const mutedMessage = /Site music is off.*Music toggle/;
    const heroStatus = hero.locator('[data-site-play-status]');
    await expect(heroStatus).toHaveText(mutedMessage);
    await expect(heroStatus).toBeInViewport();
    await expect(playManic).toHaveAttribute('aria-describedby', await heroStatus.getAttribute('id'));

    const track = page.locator('[data-listen-track]').first();
    await track.getByRole('button', { name: 'Play Andrea here' }).click();
    const trackStatus = track.getByRole('status');
    await expect(trackStatus).toHaveText(mutedMessage);
    await expect(trackStatus).toBeInViewport();
    await expect(heroStatus).toBeHidden();

    await page.locator('[data-music-toggle]').click();
    await expect(trackStatus).toBeHidden();
});

test('a rejected resume offers player reload and keeps the track playable', async ({ page }) => {
    await page.goto('/#listen');
    const track = page.locator('[data-listen-track]').first();
    const play = track.locator('[data-site-play]');
    await play.click();
    await expect(play).toHaveAttribute('aria-pressed', 'true');
    await play.click();
    await expect(play).toHaveAttribute('aria-pressed', 'false');
    await page.locator('#stalemate-site-player').evaluate(audio => {
        audio.play = function () {
            delete this.play;
            return Promise.reject(new DOMException('Playback could not resume', 'NotAllowedError'));
        };
    });
    await play.click();
    await expect(play).toHaveAccessibleName('Reload Andrea here');
    await expect(track.getByRole('status')).toHaveText(/could not be opened/);
    await play.click();
    await expect(play).toHaveAttribute('aria-pressed', 'true');
    await expect(track.getByRole('status')).toBeHidden();
});

test('the Arcade music button shows Pause Manic while the track is playing', async ({ page }) => {
    await page.goto('/play/');
    const control = page.locator('.stalemate-strip [data-site-play="manic"]');
    await expect(control).toHaveText('Listen to Manic');
    await control.click();
    await expect(control).toHaveAccessibleName('Pause Manic');
    await expect(control).not.toHaveAttribute('aria-pressed');
    await expect(control).toHaveText('Pause Manic');
    await control.click();
    await expect(control).toHaveAccessibleName('Listen to Manic');
    await expect(control).not.toHaveAttribute('aria-pressed');
    await expect(control).toHaveText('Listen to Manic');
});

test('QR playback and lyric video controls fit a 320px phone with enlarged text', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/qr/');
    await page.addStyleTag({ content: 'html { font-size: 175% !important; }' });
    await page.evaluate(() => document.fonts.ready);

    const controls = [
        page.getByRole('button', { name: 'Play Manic' }),
        page.getByRole('link', { name: 'Watch the lyric video' })
    ];
    for (const control of controls) {
        await expect(control).toBeVisible();
        const bounds = await control.boundingBox();
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
        expect(bounds.height).toBeGreaterThanOrEqual(44);
    }
});

test('song links carry only a known track, with neither autoplay nor an implicit copy on cancel', async ({ page }) => {
    await page.addInitScript(() => {
        window.sent = [];
        window.copies = [];
        Object.defineProperty(navigator, 'share', { value: async data => {
            window.sent.push(data);
            throw new DOMException('Cancelled', 'AbortError');
        } });
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => window.copies.push(value) } });
    });
    await page.goto('/?ignore=private#contact');
    for (const [title, id] of [['Manic', 'manic-video'], ['Andrea', 'andrea'], ['It’s Only Been 18', 'only-been-18']]) {
        const button = page.getByRole('button', { name: 'Share ' + title, exact: true });
        expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
        await button.press('Enter');
        await expect(button).toBeFocused();
        await expect(button).not.toHaveAttribute('aria-disabled', 'true');
        expect(await page.evaluate(() => window.sent.at(-1))).toEqual({
            title: title + ' · Stalemate', url: 'https://stalemate.band/#' + id
        });
        await page.goto('/?ignore=private#' + id);
        await expect(page.locator('#' + id + ':target')).toBeInViewport();
        expect(await page.evaluate(() => Array.from(document.querySelectorAll('audio,video')).every(el => el.paused))).toBe(true);
    }
    expect(await page.evaluate(() => window.copies)).toEqual([]);
});

test('song links keep manual copy available on a narrow phone when clipboard access changes', async ({ page }) => {
    await page.addInitScript(() => {
        window.copies = [];
        Object.defineProperty(navigator, 'share', { value: undefined });
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => {
            if (window.copies.length) throw Error('denied');
            window.copies.push(value);
        } } });
    });
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/?discard=private#andrea');
    const actions = page.locator('#andrea .listen-track__actions');
    const button = page.getByRole('button', { name: 'Copy link to Andrea' });
    const play = actions.locator('[data-site-play]');
    await expect(play).toBeVisible();
    await expect(page.locator('#andrea')).toBeInViewport();
    await expect(actions.getByRole('link')).toHaveCount(2);
    // Snapshot one layout. Separate boundingBox calls can straddle two
    // animation frames while WebKit scrolls to the song fragment.
    const [playBox, apple, spotify] = await actions.evaluate(row =>
        [row.querySelector('[data-site-play]'), ...row.querySelectorAll('a[href]')].map(node => {
            const { y, width, height } = node.getBoundingClientRect();
            return { y, width, height };
        }));
    expect(apple.y).toBeCloseTo(spotify.y, 0);
    expect(playBox.width).toBeGreaterThanOrEqual(apple.width + spotify.width);
    expect(playBox.y + playBox.height).toBeLessThanOrEqual(apple.y);
    for (const box of [playBox, apple, spotify]) expect(box.height).toBeGreaterThanOrEqual(44);
    await button.press('Enter');
    await expect(page.locator('#andrea [aria-live="polite"]', { hasText: 'Link copied.' })).toBeVisible();
    expect(await page.evaluate(() => window.copies)).toEqual(['https://stalemate.band/#andrea']);
    await button.press('Enter');
    const field = page.getByRole('textbox', { name: 'Link to Andrea' });
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('https://stalemate.band/#andrea');
    expect(await field.evaluate(el => el.selectionStart === 0 && el.selectionEnd === el.value.length)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});
