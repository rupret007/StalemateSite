# Fan and booker walk, 2026-12-27, 01:5x session (simulated)

Simulated, read-only walk of the public pages on the local test server. Nothing was clicked, typed or submitted: no form, no message, no room. The fan used a 390x844 phone viewport with touch; the booker used a 1366x800 desktop viewport. Each person got a fresh browser context. This is a scripted browser, not a real person. External links were not opened; the walk stayed on the local server.

The walk is `tests/e2e/fan-booker-walk.spec.js`. It loads each page, reads the rendered result and prints the places each person got stuck, grouped by kind. The limits below (12 px text, 24 px targets) are the walk's own thresholds.

## Stalemate

Fan (phone, simulated), path `/` -> `/qr/` -> `/tap/` -> `/play/` -> `/play/hub.html` -> `/play/assets/chess/credits.html` -> `/404.html`:

1. `/play/assets/chess/credits.html`: the page was 425 px wide in a 390 px viewport, so the reader scrolled sideways to finish the sentence with the 40-character commit hash. Reproduced. **Fixed**: `overflow-wrap:anywhere` on the page body. Test: `tests/e2e/fan-booker-targets.spec.js`, "the chess credits page does not scroll sideways on a phone".
2. `/`: no upcoming show. The only show date (2026-10-24) is before 2026-12-27. Reproduced. Not fixed: a content gap that needs a real date from the owner.
3. `/`: `assets/hero-stage.svg` has no `width` or `height` attributes. Reproduced. Not fixed: the image is absolutely positioned inside a container that is already sized, so the walk found no layout shift to correct.
4. Text under 12 px on `/`, `/qr/`, `/tap/`, `/play/`, `/play/hub.html`, `/404.html`: the smallest is 11.2 px ("Punk rock", "Music on"). Reproduced. Not fixed: short labels that still read; below the fixed stop in severity.

Booker (desktop, simulated), same pages:

1. `/play/assets/chess/credits.html`: the page fits at 1366x800, so the booker was not stuck. Not counted.
2. `/`: no upcoming show, as above. Reproduced. Not fixed.
3. `#contact` "Email directly": the mailto is `mailto:stalemate.punk@gmail.com` with no subject and no body. Reproduced. Not fixed: the bare address is pinned by existing tests, and the form above it builds the subject and body. Owner's call.
4. `#contact` has no `tel:` link, so a booker who wants to call has no number. Reproduced. Not fixed: needs a real number from the owner.
5. `/`: hero image without `width`/`height`, and text under 12 px, as above. Reproduced. Not fixed.

Passed: `#about` exists and is titled "We wrote these. Sorry in advance."; the contact form inputs have visible labels; no control under 24 px, no control without a name, no image without `alt`, no console error, no failed request and no dead local link on any page walked (28 local links checked).

## Result

One stop was fixed: the chess credits sideways scroll. Its test failed before the fix (page 425px wide in a 390px viewport, expected at most 390) and passes after it.
