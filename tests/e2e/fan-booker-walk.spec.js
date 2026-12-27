const { test, expect } = require('./fixtures');

// Simulated, read-only walk of the public pages as two people: a fan on a
// 390x844 phone and a booker on a 1366x800 desktop. Nothing is clicked,
// typed or submitted: every step is a GET of a public page plus a read of
// the rendered result. The walk prints the places each person got stuck; it
// does not fail on them, so it stays runnable after a stop is fixed.
test.use({ showTime: null });

const SITE = { name: 'Stalemate', venueSection: '#about', venueLabel: 'band info' };

const PAGES = [
    '/',
    '/qr/',
    '/tap/',
    '/play/',
    '/play/hub.html',
    '/play/assets/chess/credits.html',
    '/404.html'
];

const PERSONS = [
    { id: 'fan', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    { id: 'booker', viewport: { width: 1366, height: 800 } }
];

function scanPage() {
    const vw = document.documentElement.clientWidth;
    const out = {
        overflow: document.documentElement.scrollWidth - vw,
        targets: [],
        offscreen: [],
        unnamed: [],
        images: [],
        unlabeled: [],
        smallText: [],
        page: [],
        deadAnchors: [],
        emptyHref: [],
        brokenImages: [],
        clipped: [],
        badRefs: [],
        duplicateIds: []
    };
    const visible = (el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        if (r.width <= 0 || r.height <= 0) return false;
        if (typeof el.checkVisibility === 'function') {
            return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
        }
        return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0;
    };
    // Text that exists only for screen readers is clipped to a 1px box. It is
    // not read on the screen, so it is neither small text nor cut-off text.
    const srOnly = (el) => {
        for (let node = el; node && node !== document.body; node = node.parentElement) {
            const cs = getComputedStyle(node);
            if (cs.position !== 'absolute') continue;
            const r = node.getBoundingClientRect();
            if ((cs.clip && cs.clip !== 'auto') || /inset/.test(cs.clipPath) || (r.width <= 1 && r.height <= 1)) return true;
        }
        return false;
    };
    const labelText = (el) => (el.labels && el.labels.length ? [...el.labels].map((label) => label.innerText).join(' ') : '');
    const name = (el) => (el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || el.textContent || labelText(el) || el.getAttribute('alt') || '')
        .trim().replace(/\s+/g, ' ').slice(0, 60);
    const tag = (el) => el.tagName.toLowerCase();

    for (const el of document.querySelectorAll('a[href], button, input, select, textarea, [role="button"], [role="link"]')) {
        if (!visible(el)) continue;
        const r = el.getBoundingClientRect();
        const label = name(el) || '(no name)';
        if (!el.disabled && (r.width < 24 || r.height < 24)) {
            out.targets.push(`${tag(el)} "${label}" ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
        if (r.right > vw + 1 || r.left < -1) {
            out.offscreen.push(`${tag(el)} "${label}" spans ${Math.round(r.left)}..${Math.round(r.right)} of ${vw}`);
        }
        if (!name(el) && el.getAttribute('aria-labelledby') === null) {
            out.unnamed.push(el.outerHTML.slice(0, 90));
        }
    }

    for (const img of document.querySelectorAll('img')) {
        if (!visible(img)) continue;
        const src = (img.getAttribute('src') || '').slice(0, 60);
        if (img.getAttribute('alt') === null) out.images.push(`no alt: ${src}`);
        if (img.getAttribute('width') === null || img.getAttribute('height') === null) out.images.push(`no width/height: ${src}`);
    }

    for (const el of document.querySelectorAll('input, select, textarea')) {
        if (!visible(el)) continue;
        const labelled = (el.labels && el.labels.length > 0)
            || el.getAttribute('aria-label') !== null
            || el.getAttribute('aria-labelledby') !== null
            || el.getAttribute('title') !== null;
        if (!labelled) out.unlabeled.push(`${tag(el)}[${el.getAttribute('type') || ''}] ${el.getAttribute('name') || el.getAttribute('id') || ''}`);
    }

    // Page level: the things a reader cannot see but gets stuck on.
    const viewport = document.querySelector('meta[name="viewport"]');
    const viewportContent = viewport ? viewport.getAttribute('content') || '' : '';
    if (/user-scalable\s*=\s*no/i.test(viewportContent) || /maximum-scale\s*=\s*1(\.0)?\b/i.test(viewportContent)) {
        out.page.push('zoom is blocked by the viewport meta tag');
    }
    if (!document.documentElement.getAttribute('lang')) out.page.push('html has no lang');
    if (!document.title.trim()) out.page.push('page has no title');
    if (!document.querySelector('h1')) out.page.push('page has no h1 heading');

    // In-page links: a link that points at a section that is not on the page
    // looks fine and does nothing when it is used.
    for (const el of document.querySelectorAll('a[href]')) {
        const href = el.getAttribute('href');
        if (href === '' || href === '#' || /^javascript:/i.test(href)) {
            if (visible(el)) out.emptyHref.push(`"${name(el) || '(no name)'}" href="${href}"`);
            continue;
        }
        if (!href.startsWith('#')) continue;
        const id = decodeURIComponent(href.slice(1));
        if (id && !document.getElementById(id)) out.deadAnchors.push(`${href} "${name(el)}"`);
    }

    // Two elements with the same id: only the first one can be jumped to.
    const anchorTargets = new Set([...document.querySelectorAll('a[href^="#"]')]
        .map((el) => decodeURIComponent(el.getAttribute('href').slice(1)))
        .filter(Boolean));
    const idCounts = new Map();
    for (const el of document.querySelectorAll('[id]')) {
        idCounts.set(el.id, (idCounts.get(el.id) || 0) + 1);
    }
    for (const id of anchorTargets) {
        if (idCounts.get(id) > 1) out.duplicateIds.push(`#${id} is used ${idCounts.get(id)} times`);
    }

    // Labels and references that point at an element that is not there.
    for (const el of document.querySelectorAll('[aria-labelledby], [aria-describedby], label[for]')) {
        const attr = el.hasAttribute('for') ? 'for' : (el.hasAttribute('aria-labelledby') ? 'aria-labelledby' : 'aria-describedby');
        for (const id of (el.getAttribute(attr) || '').split(/\s+/).filter(Boolean)) {
            if (!document.getElementById(id)) out.badRefs.push(`${tag(el)} ${attr}="${id}"`);
        }
    }

    // Images from this site that finished loading with no pixels. Images from
    // other sites are stubbed by the walk, so they are left out.
    for (const img of document.querySelectorAll('img')) {
        if (!visible(img) || !img.src.startsWith(location.origin)) continue;
        if (img.complete && img.naturalWidth === 0) out.brokenImages.push(img.getAttribute('src') || img.src);
    }

    // Text that is cut off by its own box, with no way to read the rest.
    for (const el of document.querySelectorAll('body *')) {
        if (!visible(el) || srOnly(el)) continue;
        const cs = getComputedStyle(el);
        if (cs.overflowX !== 'hidden' && cs.overflowX !== 'clip') continue;
        if (cs.textOverflow === 'ellipsis' || el.getAttribute('title') !== null) continue;
        const ownText = [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
        if (ownText && el.scrollWidth > el.clientWidth + 1) {
            out.clipped.push(`${tag(el)} "${(el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40)}" ${el.scrollWidth}px of text in ${el.clientWidth}px`);
        }
    }

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent.trim()) continue;
        const el = node.parentElement;
        if (!el || seen.has(el) || !visible(el) || srOnly(el)) continue;
        seen.add(el);
        const size = parseFloat(getComputedStyle(el).fontSize);
        if (size < 12) out.smallText.push(`${tag(el)} ${size}px "${node.textContent.trim().slice(0, 40)}"`);
    }
    return out;
}

function journey() {
    const today = new Date().toISOString().slice(0, 10);
    const dates = [...document.querySelectorAll('.show-card time[datetime], .hero-show-card time[datetime]')]
        .map((el) => el.getAttribute('datetime').slice(0, 10));
    const contact = document.querySelector('#contact');
    const mail = contact ? contact.querySelector('a[href^="mailto:"]') : null;
    const tel = contact ? contact.querySelector('a[href^="tel:"]') : null;
    const venue = document.querySelector('#about');
    return {
        today,
        showDates: dates,
        upcoming: dates.filter((d) => d >= today),
        bookingMailto: mail ? mail.getAttribute('href') : null,
        bookingTel: tel ? tel.getAttribute('href') : null,
        venueSection: venue ? (venue.querySelector('h2') || {}).innerText || 'present' : null
    };
}

for (const person of PERSONS) {
    test.describe(person.id, () => {
        test.use({ viewport: person.viewport, isMobile: Boolean(person.isMobile), hasTouch: Boolean(person.hasTouch) });

        test(`${person.id} read-only walk of the public pages`, async ({ page, context, baseURL, request }) => {
            const origin = new URL(baseURL).origin;
            // One place per kind of trouble, with the pages it was found on.
            const places = new Map();
            const passed = [];
            const add = (kind, detail) => {
                const where = detail.split(' ')[0];
                const text = detail.slice(where.length + 1);
                if (!places.has(kind)) places.set(kind, { pages: new Set(), items: [] });
                const place = places.get(kind);
                place.pages.add(where);
                if (place.items.length < 6) place.items.push(text);
            };

            // The walk stays offline and read-only: anything that is not the
            // local test server is answered with an empty stub, never sent.
            await context.route('**/*', async (route) => {
                const url = route.request().url();
                if (url.startsWith(origin)) {
                    await route.continue();
                    return;
                }
                await route.fulfill({ status: 200, contentType: 'text/plain', body: '' });
            });

            const checkedLinks = new Map();
            for (const path of PAGES) {
                const errors = [];
                const badResponses = [];
                const onConsole = (message) => { if (message.type() === 'error') errors.push(message.text().slice(0, 120)); };
                const onPageError = (error) => errors.push(String(error).slice(0, 120));
                const onResponse = (response) => {
                    if (response.url().startsWith(origin) && response.status() >= 400) {
                        badResponses.push(`${response.status()} ${response.url().replace(origin, '')}`);
                    }
                };
                page.on('console', onConsole);
                page.on('pageerror', onPageError);
                page.on('response', onResponse);

                const response = await page.goto(path, { waitUntil: 'load' });
                expect(response.status(), `${path} loads`).toBeLessThan(400);
                await page.waitForTimeout(300);

                // Some pages hand the reader to another site. The walk stubs
                // every other site, so there is nothing real to read there.
                if (!page.url().startsWith(origin)) {
                    passed.push(`${person.id} ${path} hands off to ${page.url()} (not walked)`);
                    page.off('console', onConsole);
                    page.off('pageerror', onPageError);
                    page.off('response', onResponse);
                    continue;
                }

                const scan = await page.evaluate(scanPage);
                const where = (detail) => `${path} ${detail}`;
                if (scan.overflow > 1) add('sideways scroll', where(`${scan.overflow}px wider than the viewport`));
                for (const item of scan.targets) add('tap target under 24 px', where(item));
                for (const item of scan.offscreen) add('control off screen', where(item));
                for (const item of scan.unnamed) add('control with no name', where(item));
                for (const item of scan.images) add('image', where(item));
                for (const item of scan.unlabeled) add('input with no label', where(item));
                for (const item of scan.smallText.slice(0, 4)) add('text under 12 px', where(item));
                for (const item of scan.page) add('page', where(item));
                for (const item of scan.deadAnchors) add('link to a section that is not on the page', where(item));
                for (const item of scan.emptyHref) add('link that goes nowhere', where(item));
                for (const item of scan.duplicateIds) add('section id used twice', where(item));
                for (const item of scan.badRefs) add('label pointing at nothing', where(item));
                for (const item of scan.brokenImages) add('image that did not load', where(item));
                for (const item of scan.clipped.slice(0, 4)) add('text cut off', where(item));
                for (const item of errors) add('console error', where(item));
                for (const item of badResponses) add('failed request', where(item));

                const links = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.href));
                for (const href of new Set(links)) {
                    if (!href.startsWith(origin) || href.includes('#')) continue;
                    if (!checkedLinks.has(href)) {
                        const linkResponse = await request.get(href);
                        checkedLinks.set(href, linkResponse.status());
                    }
                    if (checkedLinks.get(href) >= 400) add('dead link', where(href.replace(origin, '')));
                }

                page.off('console', onConsole);
                page.off('pageerror', onPageError);
                page.off('response', onResponse);

                if (path === '/') {
                    const info = await page.evaluate(journey);
                    if (info.upcoming.length === 0) {
                        add('no upcoming show', `/ every show date (${info.showDates.join(', ')}) is before ${info.today}`);
                    } else {
                        passed.push(`${person.id} upcoming show ${info.upcoming.join(', ')}`);
                    }
                    if (person.id === 'booker') {
                        if (!info.bookingMailto) add('no booking email', '/ #contact has no mailto link');
                        else if (!/[?&]subject=/.test(info.bookingMailto)) add('booking email has no subject', `/ ${info.bookingMailto}`);
                        if (!info.bookingTel) add('no booking phone', '/ #contact has no tel link');
                        if (!info.venueSection) add(`no ${SITE.venueLabel}`, `/ ${SITE.venueSection} is missing`);
                        else passed.push(`booker ${SITE.venueLabel}: ${info.venueSection.trim()}`);
                    }
                }
            }

            console.log(`\nWALK ${SITE.name} ${person.id} (${person.viewport.width}x${person.viewport.height}), ${places.size} places`);
            for (const [kind, place] of places) {
                console.log(`STOP ${person.id} ${kind} on ${[...place.pages].join(', ')} (${place.items.length} shown): ${place.items.join(' | ')}`);
            }
            for (const item of passed) console.log(`PASS ${item}`);
            console.log(`WALK ${SITE.name} ${person.id} checked ${PAGES.length} pages and ${checkedLinks.size} local links`);
            expect(places.size, 'at most ten places are listed per person').toBeLessThanOrEqual(10);
        });
    });
}
