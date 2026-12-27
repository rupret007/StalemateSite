# Fan and booker walk, 2026-12-27, 06:5x session (simulated)

Simulated, read-only walk of the public pages on the local test server. Nothing was clicked, typed or submitted: no form, no message, no room. The fan used a 390x844 phone viewport with touch; the booker used a 1366x800 desktop viewport. Each person got a fresh browser context. This is a scripted browser, not a real person. External links were not opened; the walk stayed on the local server.

The walk is `tests/e2e/fan-booker-walk.spec.js`. It loads each page, reads the rendered result and prints the places each person got stuck, grouped by kind. The 12 px text limit is the walk's own threshold.

## Stalemate

Fan (phone, simulated), path `/` -> `/qr/` -> `/tap/` -> `/play/` -> `/play/hub.html` -> `/play/assets/chess/credits.html` -> `/404.html`:

1. `/`: the hero image `assets/hero-stage.svg` had no `width` or `height` attributes, so the browser could not reserve its space before it loaded. Reproduced. **Fixed**: the image now declares its intrinsic size (1600x900). Test: `tests/e2e/fan-booker-targets.spec.js`, "the hero image declares its width and height".
2. Text under 12 px on `/`, `/qr/`, `/tap/`, `/play/`, `/play/hub.html`, `/404.html` (11.2 to 11.52 px: footer line, "Music on" button, nav links). Reproduced. Not fixed: short labels that still read.
3. `/`: no upcoming show. The only show date (2026-10-24) is before 2026-12-27. Reproduced. Not fixed: a content gap that needs real dates from the owner.

Booker (desktop, simulated), same pages:

1. `/`: the same hero image without width and height. Reproduced. **Fixed**, same change and test.
2. Text under 12 px, as above. Reproduced. Not fixed.
3. `/`: no upcoming show, as above. Reproduced. Not fixed.
4. `/`: the booking email link is a bare `mailto:stalemate.punk@gmail.com` with no subject. Reproduced. Not fixed: existing tests pin the bare address, and what the subject should say is the owner's call.
5. `/`: `#contact` has no `tel:` link. Reproduced. Not fixed: needs a real number from the owner.

Passed: `#about` exists and is titled "We wrote these. Sorry in advance."; no control under 24 px, no control without a name, no unlabeled input, no image without `alt`, no console error, no failed request and no dead local link on any page walked (28 local links checked).

## Result

One stop was fixed on Stalemate: the hero image without width and height. Its test failed before the fix (the image had no `width` attribute) and passes after it.
