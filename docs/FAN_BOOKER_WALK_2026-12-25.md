# Fan and booker walk, 2026-12-25 (simulated)

Simulated, read-only walk of the public pages on a local test server. Nothing was sent or submitted: no form, no message, no room. The fan used a 390x844 phone viewport with touch; the booker used a 1366x800 desktop viewport. This is a scripted browser, not a real person.

## Rad Dad

Fan (phone, simulated), path `/` -> `/songbook/` -> `/qr/` -> `/play/` and the game pages:

1. `/` find the next show: every date on the page is in the past, so there is no upcoming show to find. Reproduced.
2. `/` September 19 show card: the "The Fault Lines" link is 95x21 px. Reproduced. It sits inside a sentence, so it is small rather than blocked.
3. `/play/chess.html` mode picker: the radio inputs are 18x18 px. Reproduced. The label around each one is at least 105 px tall, so a tap still lands.
4. Not covered: the song-finder jump and the first listen/watch control. The journey script stopped early here.

Booker (desktop, simulated), path `/` -> `#contact` -> `#press-kit`:

1. `/` find the next show: no upcoming date. Reproduced.
2. Everything else passed: the press kit is present, "Copy bio" confirms, the booking email link carries a subject and body, the phone number is shown as text, and the `#shows` and `#contact` jumps land below the sticky header.

## Stalemate

Fan (phone, simulated), path `/` -> `/play/` and the game pages:

1. `/play/chess.html` mode picker: the radio inputs are 18x18 px. Reproduced. The label around each one is large, so a tap still lands.
2. `/play/assets/chess/credits.html`: the seven credit links are 22 px high. Reproduced. This is a licence page, not part of the fan journey.
3. Not covered: the song-finder jump and the first listen control. The journey script stopped early here.

Booker (desktop, simulated), path `/` -> `#about` -> `#contact`:

1. `/` find the next show: the only show listed is the past Rockin' October date. Reproduced.
2. `#contact` "Band info for venues": the link points at `#about` and there is no venue or press-kit section on the page. Reproduced.
3. `#contact` "Email directly": the mailto has no subject or body. Reproduced. `tests/unit/contact.test.js` pins the exact link, so changing it would mean changing a test.

## Result

Nothing was fixed in this walk. The stops above are recorded as found; none has a test yet.
