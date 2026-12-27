# Fan and booker walk, 2026-12-27, 10:59 session (simulated)

Simulated, read-only walk of the public pages on the local test server. Nothing was clicked, typed or submitted: no form, no message, no room. The fan used a 390x844 phone viewport with touch; the booker used a 1366x800 desktop viewport. Each person got a fresh browser context. This is a scripted browser, not a real person. External links were not opened; the walk stayed on the local server.

The walk is `tests/e2e/fan-booker-walk.spec.js`. It loads each page, reads the rendered result and prints the places each person got stuck, grouped by kind. This session added checks the walk did not have: links to a section that is not on the page, links that go nowhere, an id used twice, labels pointing at nothing, images from this site that did not load, text cut off by its own box, a viewport tag that blocks zoom, and a missing `lang`, title or `h1`. The 12 px text limit is the walk's own threshold. It prints the first six small texts per person, not all of them.

## Stalemate

Fan (phone, simulated), path `/` -> `/qr/` -> `/tap/` -> `/play/` -> `/play/hub.html` -> `/play/assets/chess/credits.html` -> `/404.html`:

1. `/`: text under 12 px on `/`, `/qr/`, `/tap/`, `/play/`, `/play/hub.html`, `/404.html`. Reproduced. The worst one the fan reads was the header navigation ("Home", "Listen", "Hang out", "About", "Contact", "Arcade") at 11.52 px. **Fixed**: the phone rule for `.site-nav a` is now 0.75rem (12 px). Test: `tests/e2e/fan-booker-targets.spec.js`, "the header nav links are at least 12 px on a phone". Not fixed: "Music on" and the "Punk rock" tag at 11.2 px, which are short labels that still read.
2. `/`: no upcoming show. The only show date (2026-10-24) is before 2026-12-27. Reproduced. Not fixed: a content gap that needs real dates from the owner.

Booker (desktop, simulated), same pages:

1. Text under 12 px, as above. Reproduced. Not fixed.
2. `/`: no upcoming show, as above. Reproduced. Not fixed.
3. `/`: the booking email link is a bare `mailto:stalemate.punk@gmail.com` with no subject. Reproduced. Not fixed: three existing tests pin the bare address (`tests/e2e/links.spec.js`, `tests/e2e/contact.spec.js`), and what the subject should say is the owner's call.
4. `/`: `#contact` has no `tel:` link. Reproduced. Not fixed: needs a real number from the owner.

Passed: `#about` exists and is titled "We wrote these. Sorry in advance."; no control under 24 px, no control off screen, no control without a name, no unlabeled input, no link to a missing section, no link that goes nowhere, no id used twice, no label pointing at nothing, no image without `alt`, no image that failed to load, no text cut off, no zoom block, no console error, no failed request and no dead local link on any page walked (28 local links checked).

## Result

One stop was fixed on Stalemate: the header navigation text on a phone. Its test failed before the fix ("HOME is 11.52px", expected at least 12) and passes after it. In a 390x844 screenshot the six links still fit in two rows and the page is 390 px wide in a 390 px viewport (no sideways scroll). The change adds no decoration; none was removed.
