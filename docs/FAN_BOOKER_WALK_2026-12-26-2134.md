# Fan and booker walk, 2026-12-26, 21:34 session (simulated)

Simulated, read-only walk of the public pages on the local test server (`http://127.0.0.1:4320`). Nothing was sent or submitted: no form, no message, no room. The fan used a 390x844 phone viewport with touch; the booker used a 1366x800 desktop viewport. Each person got a fresh browser context. This is a scripted browser, not a real person.

This note continues `FAN_BOOKER_WALK_2026-12-26.md`. Only the steps named below were run in this session; anything from an earlier note that is not named here was not checked again.

## Stalemate

Fan (phone, simulated), path `/` -> `/play/chess.html` -> `/play/assets/chess/credits.html`:

1. `/` find the next show: the only show on the page is dated 2026-10-24, before 2026-12-26, so there is no upcoming show to find. Reproduced. Not fixed: this is a content gap and needs a real date from the owner. The show is labeled "Past show · Rockin' October" and the page offers "Follow Stalemate for new dates", so the fan is not left guessing.

Passed: the song finder opens and its 4 links resolve; the first listen control changes from "PLAY MANIC" to "PAUSE MANIC" with `aria-pressed="true"` and back again; the chess credits links are at least 24 px high; no control or link on `/`, `/play/`, `/play/chess.html`, `/qr/`, `/tap/` or the credits page is under 24 px in either direction; no sideways scrolling; no console errors; no failed requests; every in-page link resolves.

Booker (desktop, simulated), path `/` -> `#about` -> `#contact` -> `/play/assets/chess/credits.html`:

1. `/` find the next show: no upcoming date, same as the fan. Reproduced. Not fixed.
2. `#contact` "Email directly": the mailto is `mailto:stalemate.punk@gmail.com` with no subject and no body. Reproduced. Not fixed, for the reason recorded in the earlier note (the bare address is pinned by `tests/unit/contact.test.js` and four e2e checks, and the draft form above it builds the subject and body). That reason was not re-checked in this session. Owner's call.

Passed: `#about` exists and shows the band bio with "Copy bio", "Copy band info link" and "Print band info"; the credits links are at least 24 px high.

## Result

No stop was fixed on this site in this session. The chess credits tap target, fixed earlier today, held. The two stops are recorded as found: the missing upcoming show is a content gap that only the owner can close, and the bare mailto is the owner's call.
