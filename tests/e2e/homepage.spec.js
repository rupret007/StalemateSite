const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test, expect, tapHeight } = require('./fixtures');

const PLACEHOLDER_COPY = /\bTBA\b|coming soon|\blorem\b|\bplaceholder\b|\byour\b|\benter\b/i;

test('homepage is a finished band page with originals, show and real links', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/Stalemate/);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('#band-title')).toContainText('Stalemate');
    await expect(page.locator('#home a.button--listen[href="#about"]')).toBeVisible();
    await expect(page.locator('#home a.button--hot')).toHaveCount(2);
    for (const cta of await page.locator('#home a.button--hot').all()) await expect(cta).toHaveAttribute('href', 'https://studio801.ticketspice.com/rockin-october');
    const video = page.locator('.hero-video__player');
    await expect(video).toBeVisible();
    await expect(video).not.toHaveAttribute('autoplay');
    await expect(video).toHaveAttribute('playsinline', '');
    await expect(video.locator('source')).toHaveAttribute('src', 'assets/manic.mp4');
    await expect(page.locator('.hero-show__tie')).toContainText('Hear it loud Oct 24 at Los Amigo’s, Plano');
    await expect(page.locator('#about')).toContainText(/punk/i);
    await expect(page.locator('#about')).toContainText('We wrote these. Sorry in advance.');
    await expect(page.locator('body')).not.toContainText(/Better Than Now|named cut|on this page|A lyric video\. A Saturday set\./);
    await expect(page.locator('#about')).toContainText('Manic');
    await expect(page.locator('#about')).not.toContainText(/Lewisville|Flower Mound/);
    await expect(page.locator('#about dt')).toHaveCount(0);
    await expect(page.locator('#music')).toHaveCount(0);
    await expect(page.locator('#video')).toHaveCount(0);
    await expect(page.locator('#follow')).toHaveCount(0);
    await expect(page.locator('#merch')).toHaveCount(0);
    await expect(page.locator('[data-embed]')).toHaveCount(0);
    await expect(page.locator('iframe')).toHaveCount(0);
    await expect(page.locator('[data-contact-form]')).toHaveCount(1);
    await expect(page.locator('#home')).toContainText('Rockin’ October');
    await expect(page.locator('#home')).toContainText('Los Amigo’s');
    await expect(page.locator('.hero__tag')).toContainText('All originals. All too loud.');
    await expect(page.locator('.hero__lede')).toHaveText('Original punk rock, played loud and a little sloppy.');
    await expect(page.locator('body')).not.toContainText('Press play on Manic');
    await expect(page.locator('.site-footer')).toContainText('Dallas-area punk rock. Loud on purpose.');
    await expect(page.locator('body')).not.toContainText(/Lewisville|Flower Mound/);
    const socials = [
        ['Instagram', 'https://www.instagram.com/stalemate.punk/'],
        ['YouTube', 'https://www.youtube.com/@stalemate.punkband'],
        ['Facebook', 'https://www.facebook.com/stalemate.band/']
    ];
    for (const [name, href] of socials) {
        const header = page.locator('.site-header a.social-link[href="' + href + '"]');
        const footer = page.locator('.site-footer a.social-link[href="' + href + '"]');
        await expect(header).toBeVisible();
        await expect(page.locator('#home a.social-link[href="' + href + '"]')).toHaveCount(0);
        await expect(footer).toBeVisible();
        expect(tapHeight(await header.boundingBox())).toBeGreaterThanOrEqual(44);
        expect(tapHeight(await footer.boundingBox())).toBeGreaterThanOrEqual(44);
        await expect(header).toHaveAttribute('rel', /noopener/);
        await expect(header).toContainText(name);
    }
    await expect(page.locator('body')).not.toContainText(/two-tone/i);
    await expect(page.locator('body')).not.toContainText(/SoCal|Southern California|do not link|other act|Head2Wall/i);
    expect(await page.locator('meta[name="description"]').getAttribute('content')).not.toMatch(/SoCal/);
    expect(await page.locator('meta[property="og:description"]').getAttribute('content')).not.toMatch(/SoCal/);
    expect(await page.locator('meta[name="twitter:description"]').getAttribute('content')).not.toMatch(/SoCal/);
    await expect(page.locator('.hero-show__cta .button--hot')).toHaveText('Get Saturday tickets');
    const members = page.getByRole('list', { name: 'Band members' });
    await expect(members.getByRole('listitem')).toHaveText([
        'Sean Bass and Vocals', 'Jeff Guitars and Vocals', 'Che’ Drums and Vocals'
    ]);
    const metadata = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
    expect(metadata['@type']).toBe('MusicGroup');
    expect(metadata.name).toBe('Stalemate');
    expect(metadata.foundingLocation).toBeUndefined();
    expect(metadata.description).toBe('Stalemate. Punk rock.');
    expect(metadata.description).not.toMatch(/Lewisville|Flower Mound|SoCal|Southern California|same name/i);
    expect(metadata.sameAs).toEqual(expect.arrayContaining([
        'https://www.instagram.com/stalemate.punk/',
        'https://www.youtube.com/@stalemate.punkband',
        'https://www.facebook.com/stalemate.band/'
    ]));
    await expect(page.locator('body')).not.toContainText('4rwTyXLXW0blHBUjQdJmA7');
});

test('nav and footer have no press, EPK, or QR links', async ({ page }) => {
    for (const path of ['/', '/missing']) {
        await page.goto(path);
        const chrome = page.locator('.site-nav, .site-footer nav');
        await expect(chrome.getByRole('link', { name: /press|epk|qr/i })).toHaveCount(0);
        const hrefs = await chrome.locator('a').evaluateAll((links) => links.map((link) => link.getAttribute('href') || ''));
        expect(hrefs.join('\n'), path).not.toMatch(/epk|\/qr|press/i);
        await expect(page.locator('a[href*="epk"], a[href*="qr/"]')).toHaveCount(0);
        await expect(page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Home' })).toBeVisible();
        await expect(page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'About' })).toBeVisible();
    }
});

test('keychain QR: /tap/ forwards to /qr/, which cues Manic and links the site and games', async ({ page }) => {
    await page.goto('/tap/?src=keychain');
    await expect(page).toHaveURL(/\/qr\/\?src=keychain$/);
    await expect(page.locator('h1')).toContainText('You found the band.');
    await expect(page.locator('[data-qr-audio]')).toHaveAttribute('src', '../play/stalemate/manic.m4a');
    await expect(page.locator('[data-qr-play]')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Play solo', exact: true })).toHaveAttribute('href', '../play/#hub-games');
    await expect(page.getByRole('link', { name: 'Join Hang Out', exact: true })).toHaveAttribute('href', 'https://stalemate-hangout-demo.jeffstory007.workers.dev/?via=stalemate');
    expect(tapHeight(await page.locator('[data-qr-play]').boundingBox())).toBeGreaterThanOrEqual(44);
    await expect(page.locator('main a[href="../play/#hub-games"]')).toHaveCount(1);
    await expect(page.locator('main a[href="../"]')).toHaveCount(1);
});

test('unpublished press paths render the 404 page', async ({ page }) => {
    for (const path of ['/epk/']) {
        const response = await page.goto(path);
        expect(response.status(), path).toBe(404);
        await expect(page.locator('h1')).toContainText('Wrong song.');
    }
});

test('public pages fail on template placeholder words', async ({ page }) => {
    for (const path of ['/', '/missing']) {
        await page.goto(path);
        const text = await page.locator('body').innerText();
        expect(text, path).not.toMatch(PLACEHOLDER_COPY);
        expect(text, path).not.toMatch(/two-tone/i);
        expect(text, path).not.toMatch(/SoCal|Southern California|do not link|other act|Head2Wall/i);
        expect(text, path).not.toMatch(/Lewisville|Flower Mound/);
    }
});

for (const width of [320, 390, 768, 1440]) {
    test(`homepage remains usable without overlap at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto('/');
        for (const section of ['#home', '#about']) {
            await page.locator(section).scrollIntoViewIfNeeded();
            expect(await page.evaluate(() => Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) <= innerWidth + 1)).toBe(true);
        }
        const nav = page.getByRole('navigation', { name: 'Primary navigation', exact: true });
        const navBox = await nav.boundingBox();
        for (const link of await nav.getByRole('link').all()) {
            const box = await link.boundingBox();
            expect(tapHeight(box)).toBeGreaterThanOrEqual(44);
            if (width <= 480) {
                expect(box.width).toBeGreaterThanOrEqual(44);
                expect(box.x).toBeGreaterThanOrEqual(navBox.x - 1);
                expect(box.x + box.width).toBeLessThanOrEqual(navBox.x + navBox.width + 1);
            }
        }
        if (width <= 480) {
            const socials = page.locator('footer').getByRole('navigation', { name: 'Social', exact: true });
            for (const name of ['Instagram', 'YouTube', 'Facebook']) {
                await expect(socials.getByRole('link', { name, exact: true })).toBeVisible();
            }
        }
        const heroActions = page.locator('#home a.button--listen');
        await expect(heroActions).toHaveCount(2);
        for (const action of await heroActions.all()) {
            expect(tapHeight(await action.boundingBox())).toBeGreaterThanOrEqual(44);
        }
    });
}

test.describe('homepage without JavaScript', () => {
    test.use({ javaScriptEnabled: false });
    for (const path of ['/', '/StalemateSite/']) {
      test(`keeps the show archive and band information usable: ${path}`, async ({ page }) => {
        await page.goto(path);
        await expect(page.locator('#home a[href="#about"]')).toBeVisible();
        await expectStaticShowArchive(page);
        await expect(page.locator('.header-cta')).toHaveText('Follow the band');
        await expect(page.locator('#listen-title')).toHaveText('Learn the words');
        await expect(page.locator('.hero-video__player source')).toHaveAttribute('src', 'assets/manic.mp4');
        await expect(page.locator('#about')).toContainText(/punk rock/i);
        expect(await page.locator('body').innerText()).not.toContain('Homework before');
        await expect(page.locator('a[href="mailto:stalemate.punk@gmail.com"]')).toBeVisible();
        await expect(page.locator('[data-load-preview]')).toHaveCount(0);
        await expect(page.locator('[data-share-band]:not([hidden])')).toHaveCount(0);
        await expect(page.locator('body')).not.toContainText(PLACEHOLDER_COPY);
      });
    }
});

async function textOutsideShowArchive(scope) {
    return scope.evaluate(element => {
        const archive = element.querySelector('[data-archived-show]');
        const wasHidden = archive.hidden;
        archive.hidden = true;
        try {
            return element.innerText;
        } finally {
            archive.hidden = wasHidden;
        }
    });
}

async function expectStaticShowArchive(page) {
    await expect(page.locator('[data-next-show]')).toBeHidden();
    await expect(page.locator('[data-countdown-clock]')).toBeHidden();
    await expect(page.getByRole('link', { name: 'Get Saturday tickets', exact: true })).toHaveCount(0);
    const archive = page.locator('[data-archived-show]');
    const summary = archive.locator('summary');
    await expect(summary).toHaveText('Past show · Rockin’ October');
    await expect(archive).not.toHaveAttribute('open', '');
    await summary.press('Enter');
    await expect(archive).toHaveAttribute('open', '');
    await expect(archive.locator('time')).toHaveText('Saturday, Oct 24, 2026 · 4:45 PM Central');
    await expect(archive.getByText(/Los Amigo’s, Plano, TX/)).toBeVisible();
    await expect(archive.getByRole('link', { name: 'Festival lineup' })).toHaveAttribute('href', 'https://rockinoctober.com');
}

for (const path of ['/', '/StalemateSite/']) {
    test(`archived show details survive a blocked countdown script: ${path}`, async ({ page }) => {
        await page.route('**/countdown.js', (route) => route.abort('blockedbyclient'));
        await page.goto(path);
        await expectStaticShowArchive(page);
        await expect(page.locator('.hero-video__player')).toBeVisible();
        await expect(page.locator('.header-cta')).toHaveText('Follow the band');
    });
}

test.describe('hero countdown before the set', () => {
    test.use({ showTime: '2026-10-15T12:00:00-05:00' });

    test('shows the countdown and next-show facts', async ({ page }) => {
        await page.goto('/');
        const next = page.locator('[data-next-show]');
        await expect(next).toBeVisible();
        await expect(page.locator('[data-archived-show]')).toBeHidden();
        await expect(page.locator('[data-countdown]')).toBeVisible();
        await expect(page.locator('[data-countdown-clock]')).toBeVisible();
        await expect(page.locator('[data-countdown-days]')).toHaveText('09');
        await expect(page.locator('[data-next-show-block]')).toContainText('Rockin’ October');
        await expect(page.locator('[data-next-show-block]')).toContainText('Studio 801');
        await expect(page.locator('[data-next-show-block]')).toContainText('Los Amigo’s, Plano, TX');
        await expect(page.locator('[data-next-show-block]')).toContainText('Doors at noon');
        await expect(page.locator('[data-next-show-block]')).toContainText('All ages');
        await expect(page.locator('.hero-show__tie')).toContainText('Hear it loud Oct 24 at Los Amigo’s, Plano');
        await expect(page.locator('.hero-video__player')).toBeVisible();
        await expect(page.locator('#home a[href="https://rockinoctober.com"]').first()).toBeVisible();
        await expect(page.locator('.hero-show__cta .button--hot')).toHaveText('Get Saturday tickets');
        await expect(page.locator('#home')).not.toContainText(/\bJeff\b/);
        const box = await next.boundingBox();
        expect(box.height).toBeGreaterThan(80);
    });
});

test.describe('hero countdown after the set', () => {
    test.use({ showTime: '2026-10-24T16:45:00-05:00' });

    test('desktop visitors can start the single or play a game without scrolling after the show', async ({ page }) => {
        await page.goto('/');
        await expect(page.locator('.hero-next')).toBeHidden();
        for (const [width, height] of [[1440, 900], [1280, 720], [1024, 768]]) {
            await page.setViewportSize({ width, height });
            await page.evaluate(() => document.fonts.ready);
            const title = await page.locator('#band-title').boundingBox();
            const video = await page.locator('.hero-video__player').boundingBox();
            expect(video.x).toBeGreaterThanOrEqual(title.x + title.width);
            expect(video.y + video.height).toBeLessThanOrEqual(height);
            expect(video.x + video.width).toBeLessThanOrEqual(width);
            for (const control of [page.locator('[data-site-play="manic"]'), page.locator('.hero-activity__online')]) {
                await expect(control).toBeInViewport({ ratio: 1 });
                expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(44);
            }
        }
    });

    test('hides the countdown and next-show block without a leftover placeholder', async ({ page }) => {
        await page.goto('/');
        await expect(page.locator('[data-next-show]')).toBeHidden();
        await expect(page.locator('[data-countdown]')).toBeHidden();
        await expect(page.locator('[data-next-show-block]')).toBeHidden();
        await expect(page.locator('.hero-show__tie')).toBeHidden();
        await expect(page.locator('.hero-video__player')).toBeVisible();
        await expect(page.locator('#home a[href="#about"]')).toBeVisible();
        const repeat = page.locator('#home .button-row [data-show-cta]');
        await expect(repeat).toBeVisible();
        await expect(repeat).toHaveText('Follow the band');
        await expect(repeat).toHaveAttribute('href', 'https://www.instagram.com/stalemate.punk/');
        await expect(repeat).toHaveAttribute('data-track', 'show-cta-next-fallback');
        expect(await page.locator('#home').innerText()).not.toContain('Get Saturday tickets');
        await expect(page.locator('#home .hero-show__cta .button--hot')).toBeHidden();
        await expect(page.locator('#home')).not.toContainText('Shows coming soon');
        expect(await page.locator('[data-next-show]').boundingBox()).toBeNull();
        await expect(page.locator('[data-upcoming-empty]')).toHaveCount(0);
        expect(await textOutsideShowArchive(page.locator('#about'))).not.toContain('Rockin’ October');
        await expect(page.locator('[data-archived-show] summary')).toHaveText('Past show · Rockin’ October');
        expect(await page.locator('body').innerText()).not.toMatch(/ticket/i);
        await expect(page.locator('body')).not.toContainText(PLACEHOLDER_COPY);
    });
});

test('the GitHub Pages project prefix serves the same homepage', async ({ page }) => {
    await page.goto('/StalemateSite/');
    await expect(page.locator('#band-title')).toContainText('Stalemate');
    const stylesheet = page.locator('link[rel="stylesheet"][href^="styles.css"]');
    await expect(stylesheet).toHaveCount(1);
    const css = readFileSync(path.join(__dirname, '../../styles.css'));
    const stamp = createHash('sha256').update(css).digest('hex').slice(0, 16);
    await expect(stylesheet).toHaveAttribute('href', `styles.css?v=${stamp}`);
    const response = await page.request.get(`/StalemateSite/styles.css?v=${stamp}`);
    expect(response.status()).toBe(200);
    expect((await response.body()).equals(css)).toBe(true);
});

test.describe('repeat show button', () => {
    test('before the show it links directly to Saturday checkout', async ({ page }) => {
        await page.goto('/');
        const repeat = page.locator('#home .button-row [data-show-cta]');
        await expect(repeat).toHaveText('Get Saturday tickets');
        await expect(repeat).toHaveAttribute('href', 'https://studio801.ticketspice.com/rockin-october');
        await expect(repeat).toHaveAttribute('data-track', 'show-cta-under-video');
    });

    test('updates when an open page crosses the show time', async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-10-24T16:44:59-05:00'));
        await page.goto('/');
        const repeat = page.locator('#home .button-row [data-show-cta]');
        await expect(repeat).toHaveText('Get Saturday tickets');
        await page.clock.setFixedTime(new Date('2026-10-24T16:45:01-05:00'));
        await expect(page.locator('[data-next-show]')).toBeHidden();
        await expect(repeat).toHaveText('Follow the band');
        await expect(repeat).toHaveAttribute('href', 'https://www.instagram.com/stalemate.punk/');
        await expect(repeat).toHaveAttribute('data-track', 'show-cta-next-fallback');
    });

    test.describe('complete rollover with a controlled clock', () => {
        test.use({ showTime: null });
        for (const path of ['/', '/StalemateSite/']) {
            test(`all promotions and refresh stay accurate at the cutoff: ${path}`, async ({ page }) => {
                // Install before all clock calls and load at a paused pre-cutoff time.
                await page.clock.install({ time: new Date('2026-10-24T16:44:50-05:00') });
                await page.clock.pauseAt(new Date('2026-10-24T16:44:59-05:00'));
                await page.goto(path);
                await expect(page.locator('.header-cta')).toHaveText('Get Saturday tickets');
                await expect(page.locator('#listen-title')).toHaveText('Homework before the show');
                await expect(page.locator('[data-show-before]')).toHaveCount(2);
                for (const promotion of await page.locator('[data-show-before]').all()) await expect(promotion).toBeVisible();
                await page.clock.runFor(1000);
                for (const refresh of [false, true]) {
                    if (refresh) await page.reload();
                    await expect(page.locator('.header-cta')).toHaveText('Follow the band');
                    await expect(page.locator('#listen-title')).toHaveText('Learn the words');
                    await expect(page.locator('[data-next-show]')).toBeHidden();
                    for (const promotion of await page.locator('[data-show-before]').all()) await expect(promotion).toBeHidden();
                    expect(await textOutsideShowArchive(page.locator('body'))).not.toMatch(/Oct 24|Rockin’ October|Homework before|ticket/i);
                    await expect(page.locator('[data-archived-show] summary')).toHaveText('Past show · Rockin’ October');
                    await expect(page.getByRole('link', { name: 'Get Saturday tickets', exact: true })).toHaveCount(0);
                    for (const name of ['meta[name="description"]', 'meta[property="og:description"]', 'meta[name="twitter:description"]']) {
                        expect(await page.locator(name).getAttribute('content')).not.toMatch(/Oct 24|Rockin/);
                    }
                }
            });
        }
    });
});

test.describe('keyboard navigation without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('skip and Hang Out links focus their destinations', async ({ page }) => {
        await page.goto('/');
        await page.keyboard.press('Tab');
        const skip = page.getByRole('link', { name: 'Skip to main content' });
        await expect(skip).toBeFocused();
        await skip.press('Enter');
        await expect(page.getByRole('main')).toBeFocused();
        await page.getByRole('navigation', { name: 'Primary navigation' })
            .getByRole('link', { name: 'Hang Out', exact: true }).press('Enter');
        await expect(page.getByRole('region', { name: 'Hang Out', exact: true })).toBeFocused();
        await expect.poll(async () => {
            const heading = await page.locator('#hangout-title').boundingBox();
            const header = await page.locator('.site-header').boundingBox();
            return heading.y >= header.y + header.height - 1;
        }).toBe(true);
    });
});

test('sharing keeps keyboard focus and prevents duplicate native requests', async ({ page }) => {
    await page.addInitScript(() => {
        window.testShareCalls = 0;
        Object.defineProperty(navigator, 'share', {
            configurable: true,
            value: () => {
                window.testShareCalls += 1;
                return new Promise((resolve, reject) => { window.cancelTestShare = reject; });
            }
        });
    });
    await page.goto('/');
    const share = page.locator('[data-share-band]');
    await share.press('Enter');
    await expect(share).toHaveAttribute('aria-disabled', 'true');
    await expect(share).toBeFocused();
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => window.testShareCalls)).toBe(1);
    await page.evaluate(() => window.cancelTestShare(new DOMException('Canceled', 'AbortError')));
    await expect(page.locator('[data-copy-band]')).toBeVisible();
    await expect(share).not.toHaveAttribute('aria-disabled', 'true');
    await expect(share).toBeFocused();
});

test('light section labels and pink actions stay legible on home and QR', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const [path, names] of [['/', ['Stalemate Arcade', 'The band', 'Contact']], ['/qr/', ['Stalemate • Punk rock', 'Keep going', 'Stay loud']]]) {
        await page.goto(path);
        const hotAction = path === '/'
            ? page.getByRole('link', { name: 'Open Stalemate Arcade' })
            : page.getByRole('link', { name: 'Play solo', exact: true });
        await expect(hotAction).toHaveCSS('background-color', 'rgb(209, 27, 84)');
        for (const name of names) {
            const label = page.locator('.board-square').filter({ hasText: new RegExp('^' + name + '$', 'i') });
            await expect(label).toBeVisible();
            await expect(label).toHaveCSS('background-color', 'rgb(244, 240, 230)');
            await expect(label).toHaveCSS('color', 'rgb(23, 20, 16)');
        }
    }
});


test('the footer Past shows link opens the archive, including when the address already ends in #shows', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-01T12:00:00-06:00'));
    await page.goto('/');
    const pastShows = page.getByRole('navigation', { name: 'Footer navigation' }).getByRole('link', { name: 'Past shows', exact: true });
    const archive = page.locator('details#shows');
    await expect(archive).not.toHaveAttribute('open', '');
    await pastShows.focus();
    await page.keyboard.press('Enter');
    await expect(archive).toBeFocused();
    await expect(archive.locator('time')).toBeVisible();
    await archive.locator('summary').press('Enter');
    await expect(archive.locator('time')).toBeHidden();
    await pastShows.focus();
    await page.keyboard.press('Enter');
    await expect(archive.locator('time')).toBeVisible();
});

test('the compact band header keeps the full wordmark and music control apart', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    for (const path of ['/', '/qr/', '/missing']) {
        await page.goto(path);
        for (const zoom of [100, 125]) {
            if (zoom > 100) await page.addStyleTag({ content: 'html { font-size: 125% !important; }' });
            const fit = await page.locator('.site-header').evaluate(header => {
                const wordmark = document.createRange();
                wordmark.selectNodeContents(header.querySelector('.brand__text strong'));
                const title = wordmark.getBoundingClientRect();
                const music = header.querySelector('.music-toggle').getBoundingClientRect();
                const clearance = [music.left - title.right, music.top - title.bottom, title.top - music.bottom];
                const links = [...header.querySelectorAll('.site-nav a')];
                return {
                    gap: Math.max(...clearance),
                    tapHeight: music.height,
                    titleFits: title.left >= 0 && title.right <= innerWidth,
                    linksFit: links.every(link => {
                        const box = link.getBoundingClientRect();
                        return box.left >= 0 && box.right <= innerWidth && box.height >= 44;
                    })
                };
            });
            expect(fit.gap, path + ' at ' + zoom + '%').toBeGreaterThanOrEqual(5);
            expect(fit.tapHeight, path).toBeGreaterThanOrEqual(44);
            expect(fit.titleFits, path).toBe(true);
            expect(fit.linksFit, path).toBe(true);
        }
    }
});

test('homepage Play options stay visible and focused when setup arrives late', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    let sawSetup;
    let releaseSetup;
    const setupRequested = new Promise(resolve => { sawSetup = resolve; });
    const setupHeld = new Promise(resolve => { releaseSetup = resolve; });
    await page.route(url => url.pathname === '/script.js', async route => {
        sawSetup();
        await setupHeld;
        await route.continue();
    }, { times: 1 });
    const heroCopy = page.locator('.hero__copy');
    const playOnline = page.locator('.hero-activity').getByRole('link', { name: 'Multiplayer', exact: true });
    try {
        await page.goto('/', { waitUntil: 'commit' });
        await setupRequested;
        await expect(playOnline).toBeVisible();
        await page.keyboard.press('Tab');
        await expect(page.getByRole('link', { name: 'Skip to main content', exact: true })).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(page.getByRole('main')).toBeFocused();
        await expect(page).not.toHaveURL(/#main-content$/);
        // A scheduled show can put its links ahead of the Play options.
        for (let tab = 0; tab < 12; tab += 1) {
            await page.keyboard.press('Tab');
            if (await playOnline.evaluate(link => link === document.activeElement)) break;
        }
        await expect(playOnline).toBeFocused();
        await expect(heroCopy).toHaveCSS('opacity', '1');
        await heroCopy.evaluate(element => {
            element.addEventListener('animationstart', event => {
                if (event.target === element) element.dataset.entranceAnimationRan = 'true';
            });
        });
    } finally {
        releaseSetup();
    }

    await page.waitForLoadState('domcontentloaded');
    const animation = await heroCopy.evaluate(async element => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return { started: element.dataset.entranceAnimationRan === 'true', active: element.getAnimations().length };
    });
    expect(animation).toEqual({ started: false, active: 0 });
    await expect(heroCopy).toHaveCSS('opacity', '1');
    await expect(playOnline).toBeFocused();
});

test('homepage activities, music links, band roster and contact fit with enlarged text', async ({ page }) => {
    await page.route(url => url.pathname === '/styles.css', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()) + '\nhtml { font-size: 200% !important; }' });
    });
    for (const width of [320, 375]) {
        await page.setViewportSize({ width, height: 667 });
        await page.goto('/');
        await expect(page.locator('html')).toHaveCSS('font-size', '32px');
        await page.evaluate(() => document.fonts.ready.then(() => {}));
        const controls = page.locator([
            '.hero-activity__actions a', '.hero-video__play .button:visible', '.hangout-card__choice a',
            '.listen-track__title', '.listen-track__actions .button', '.listen-album .button',
            '.band-members li', '#contact-name', '#contact-email', '#contact-message', '.mail-form button', '.contact-alt a:visible',
        ].join(', '));
        expect(await controls.count()).toBeGreaterThan(10);
        const clipped = await controls.evaluateAll(elements => elements.flatMap(element => {
            const bounds = element.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(element);
            const text = range.getBoundingClientRect();
            if (bounds.left >= 0 && bounds.right <= innerWidth + 1
                && (text.width === 0 || text.left >= bounds.left - 1 && text.right <= bounds.right + 1)) return [];
            return [{ element: element.id || element.textContent.trim(), bounds: [bounds.left, bounds.right], text: [text.left, text.right] }];
        }));
        expect(clipped, `clipped content at ${width}px`).toEqual([]);
    }
});

test('desktop header leaves room for the page and keeps all navigation usable', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto('/');
    const header = page.locator('.site-header');
    const headerHeight = await header.evaluate(element => element.getBoundingClientRect().height);
    expect(headerHeight).toBeLessThanOrEqual(155);

    for (const fontSize of ['100%', '125%']) {
        await page.locator('html').evaluate((element, size) => { element.style.fontSize = size; }, fontSize);
        const controls = await header.locator('a, button').evaluateAll(elements => elements.map(element => {
            const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
            const hit = document.elementFromPoint(left + width / 2, top + height / 2);
            return { title: element.innerText, left, right, height, bottom, onControl: element.contains(hit), edge: innerWidth };
        }));
        for (const control of controls) {
            expect(control.height, control.title).toBeGreaterThanOrEqual(44);
            expect(control.left, control.title).toBeGreaterThanOrEqual(0);
            expect(control.right, control.title).toBeLessThanOrEqual(control.edge);
            expect(control.onControl, control.title).toBe(true);
        }
    }
    await header.getByRole('link', { name: 'Listen', exact: true }).click();
    await expect(page.locator('#listen')).toBeFocused();
    await expect.poll(() => page.evaluate(() => {
        const panel = document.getElementById('listen');
        return panel.getBoundingClientRect().top - document.querySelector('.site-header').getBoundingClientRect().bottom;
    })).toBeGreaterThanOrEqual(-1);
});

test('daily music stays on Chicago time through the evening and rolls at midnight', async ({ page }) => {
    await page.setViewportSize({width: 390, height: 844});
    await page.emulateMedia({reducedMotion: 'reduce'});
    const choices = { '#andrea':'Andrea', '#manic-video':'Manic', '#only-been-18':'It’s Only Been 18' };
    const pick = page.locator('[data-daily-pick]');
    const inspect = async instant => {
        await page.clock.setFixedTime(new Date(instant));
        await page.goto('/');
        await expect(pick).toBeVisible();
        const anchor = await pick.getAttribute('href');
        expect(Object.keys(choices)).toContain(anchor);
        await expect(pick.locator('strong')).toHaveText(choices[anchor]);
        const size = await pick.boundingBox();
        expect(Math.min(size.height, size.width)).toBeGreaterThanOrEqual(44);
        expect(size.x).toBeGreaterThanOrEqual(0);
        expect(size.x + size.width).toBeLessThanOrEqual(390);
        expect(await page.evaluate(() => [...document.querySelectorAll('audio,video')].every(item => item.paused))).toBe(true);
        return anchor;
    };
    for (const [day, tomorrow, offset] of [['2026-12-13','2026-12-14','-06:00'], ['2027-06-04','2027-06-05','-05:00']]) {
        const noon = await inspect(day + 'T12:00:00' + offset);
        expect(await inspect(day + 'T19:00:00' + offset)).toBe(noon);
        expect(await inspect(day + 'T23:59:59' + offset)).toBe(noon);
        const next = await inspect(tomorrow + 'T00:00:00' + offset);
        expect(next).not.toBe(noon);
        await pick.click();
        await expect.poll(() => new URL(page.url()).hash).toBe(next);
        await expect(page.locator(next)).toBeInViewport();
    }
});

test('after a show the first phone screen offers Manic audio and more music beside the video', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.setFixedTime(new Date('2026-12-16T01:00:00Z'));
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);
    const frame = await page.locator('.hero-video__player').boundingBox();
    for (const link of [page.locator('[data-site-play="manic"]'), page.locator('.hero-video a[href="#listen"]')]) {
        await expect(link).toBeInViewport({ ratio: 1 });
        const box = await link.boundingBox();
        expect(box.y).toBeGreaterThanOrEqual(frame.y + frame.height - 1);
        expect(box.height).toBeGreaterThanOrEqual(44);
    }
    await expect(page.locator('.hero-video__player')).toHaveJSProperty('paused', true);
});

test('saved music persists locally, syncs across tabs and returns to the song without playing', async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const sibling = await context.newPage();
    await sibling.goto('/');
    const save = page.getByRole('button', { name: 'Save Andrea', exact: true });
    const shelf = page.getByRole('complementary', { name: 'Saved songs' });
    const bookmark = shelf.getByRole('link', { name: 'Find Andrea on this page' });
    await expect(save).toHaveAttribute('aria-pressed', 'false');
    expect((await save.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await save.click();
    await expect(save).toHaveAttribute('aria-pressed', 'true');
    await expect(sibling.locator('[data-fan-picks] a[href="#andrea"]')).toBeVisible();
    await page.reload();
    await expect(bookmark).toBeVisible();
    await bookmark.click();
    await expect(page.locator('#andrea')).toBeInViewport();
    expect(await page.evaluate(() => [...document.querySelectorAll('audio,video')].every(el => el.paused))).toBe(true);
    await shelf.getByRole('button', { name: 'Remove Andrea from saved songs' }).click();
    await expect(shelf).toBeFocused();
    await expect(save).toHaveAttribute('aria-pressed', 'false');
    await expect(sibling.locator('[data-fan-picks] a[href="#andrea"]')).toBeHidden();
    await sibling.close();
});

test('saved music remains usable with storage blocked and discloses temporary saves', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
        get() { throw new DOMException('Denied', 'SecurityError'); }
    }));
    await page.goto('/');
    const save = page.getByRole('button', { name: 'Save Andrea', exact: true });
    await save.click();
    await expect(page.locator('[data-save-hint]')).toContainText('only on this page');
    await expect(page.locator('[data-fan-picks] a[href="#andrea"]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    await page.reload();
    await expect(save).toHaveAttribute('aria-pressed', 'false');
});

test('the featured song leads into games before follow links on small phones', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-16T01:00:00Z'));
    await page.goto('/');
    for (const [width, height] of [[390, 844], [320, 660]]) {
        await page.setViewportSize({ width, height });
        await page.evaluate(() => document.fonts.ready);
        const play = page.getByRole('button', { name: 'Play Manic audio' });
        await expect(play).toBeInViewport({ ratio: 1 });
        const box = await play.boundingBox();
        expect(box.y + box.height / 2).toBeLessThanOrEqual(620);
        const games = page.locator('.hero-activity');
        const gameBox = await games.boundingBox();
        expect(gameBox.y).toBeGreaterThanOrEqual(box.y + box.height);
        expect((await page.locator('#home .button-row').boundingBox()).y).toBeGreaterThanOrEqual(gameBox.y + gameBox.height - 1);
        expect(await games.evaluate(el =>
            el.parentElement.previousElementSibling.matches('.hero-show'))).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
});

test('saved music undo restores focus and does not reverse a newer save in another tab', async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const shelf = page.locator('[data-fan-picks]');
    const save = page.getByRole('button', { name: 'Save Andrea', exact: true });
    await save.click();
    const remove = shelf.getByRole('button', { name: 'Remove Andrea from saved songs' });
    const undo = shelf.getByRole('button', { name: 'Undo removing Andrea' });
    await remove.click();
    await expect(shelf).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(undo).toBeFocused();
    await expect(page.locator('.undo-song:visible')).toHaveCount(1);
    expect((await undo.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await page.keyboard.press('Enter');
    await expect(shelf.locator('a[href="#andrea"]')).toBeFocused();
    await expect(save).toHaveAttribute('aria-pressed', 'true');
    await expect(undo).toBeHidden();
    await page.reload();
    await remove.click();
    await expect(undo).toBeVisible();
    const sibling = await context.newPage();
    await sibling.goto('/');
    await sibling.getByRole('button', { name: 'Save Andrea', exact: true }).click();
    await expect(undo).toBeHidden();
    await expect(save).toHaveAttribute('aria-pressed', 'true');
    await sibling.close();
    expect(await page.evaluate(() => [...document.querySelectorAll('audio,video')].every(el => el.paused))).toBe(true);
});

test('saved music undo works beside Save with storage blocked', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
        get() { throw new DOMException('Blocked', 'SecurityError'); }
    }));
    await page.goto('/');
    const slot = page.locator('[data-song-link="andrea"]');
    const save = slot.locator('.save-song');
    await save.click();
    await save.click();
    await slot.getByRole('button', { name: 'Undo removing Andrea' }).click();
    await expect(save).toBeFocused();
    await expect(save).toHaveAttribute('aria-pressed', 'true');
    await expect(slot.locator('.save-note')).toContainText('this page only');
    await expect(page.locator('[data-fan-picks] a[href="#andrea"]')).toBeVisible();
});
