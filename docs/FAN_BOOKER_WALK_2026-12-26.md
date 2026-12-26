# Fan and booker walk, 2026-12-26 (simulated)

Simulated, read-only walk of the public pages on the local test server. Nothing was sent or submitted: no form, no message, no room. The fan used a 390x844 phone viewport with touch; the booker used a 1366x800 desktop viewport. This is a scripted browser, not a real person.

This note continues `FAN_BOOKER_WALK_2026-12-25.md`. Only the steps named below were run on 2026-12-26; anything marked "not re-run" comes from the 2026-12-25 walk and was not checked again.

## Stalemate

Fan (phone, simulated), path `/play/assets/chess/credits.html`:

1. `/play/assets/chess/credits.html`: the credit links were 22 px high. Reproduced. **Fixed** in that page's stylesheet: links are now at least 24 px tall. Test: `tests/e2e/fan-booker-targets.spec.js`.
2. Not re-run: `/play/chess.html` mode picker radio inputs (18x18 px on 2026-12-25). Not fixed; the label around each radio is large, so a tap still lands.
3. Not re-run: the song-finder jump and the first listen control.

Booker (desktop, simulated), path `/` -> `#about` -> `#contact`:

1. `/` find the next show: the only show on the page is dated 2026-10-24, before 2026-12-26, so there is no upcoming show. Reproduced. This is a content gap and was not changed. The show list was read with the test server's fixed clock, so the page's own "past show" label was not read against today's date.
2. `#contact` "Band info for venues" points at `#about`. The About section exists and shows the band bio with "Copy bio", "Copy band info link" and "Print band info" visible. The 2026-12-25 stop ("there is no venue or press-kit section") did not reproduce as written. Nothing changed.
3. `#contact` "Email directly": the mailto has no subject or body. Reproduced. Not fixed: the bare address is pinned by `tests/unit/contact.test.js` and four e2e checks, and the address is deliberately kept out of the HTML in scrape-friendly form. The draft form above it builds the subject and body. Changing this is the owner's call.

## Result

One stop was fixed: the credits link tap target. It has a test that failed before the fix (height 22, expected at least 24) and passes after it. The other stops are recorded as found.
