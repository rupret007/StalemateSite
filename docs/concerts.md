## Publishing confirmed concerts

Edit the public array in `scripts/concerts.json` on a branch. Leave it empty until the band confirms a show. Include public information only. The old show pages, venue links and archive fragments are independent and should remain intact.

1. Add an object with a permanent lowercase hyphenated `id`, `title`, `venue`, full street `address`, `start` (set time), `updated` (time of this revision), `revision` (integer starting at 0) and `status` (`confirmed`). All times must use Chicago local time in `YYYY-MM-DDTHH:mm-05:00` during daylight time or `YYYY-MM-DDTHH:mm-06:00` during standard time. The validation rejects skipped hours and incorrect offsets.
2. Add confirmed `doors`, `end` (including the correct day if after midnight), `admission` text and public HTTPS `tickets` URL when available. Omit unknown fields. Verify venue, directions, timezone and official seller independently. Never include private ticket tokens or personal contacts. Add the exact reviewed ticket destination to the external link list in `tests/e2e/links.spec.js`.
3. Run `npm run shows` then `npm run shows:check`. Review and commit the catalog and both generated pages together. Check the homepage, QR page and `/#concert-<id>` on a phone and desktop. Try the countdown, map, copy link, and calendar import. Test fixtures belong only in tests. Run normal release checks and verify both hosting paths after merge.
4. Keep the same ID and increment the revision and updated time for edits. To move a date use `rescheduled`, the new times and `previousStart`. For `cancelled`, retain the affected set time, remove previousStart and sales details. Regenerate both pages. A downloaded calendar is a snapshot. Its notes show the Chicago set time and confirmed end with their local dates and time zones, even if the calendar app displays them in a different zone. An unknown end stays unconfirmed. Announce changes independently.
5. Set start removes countdown and calendar. End moves the card into history and retires tickets and directions. Without an end the card stays through Chicago midnight. Keep entries for old links. This depends on the visitor clock. With scripts disabled the static schedule includes dates and changes without active purchase controls.
6. For a rendering regression revert the release via a reviewed revert and verify the previous pages. For incorrect facts correct the source and regenerate immediately. Never undo a cancellation or restore stale sales links as part of rollback.

## Overlapping sets

Show details links to the latest set that has started and has not yet moved to history. If two sets start at the same instant, the first listed set wins. During the repeated fall hour, the UTC offset determines which set started later. Earlier cards keep their original archive times. Once all started sets have moved to history, the next upcoming date takes priority over cancellation notices.

## Getting to a show

When a set starts, the countdown and calendar download disappear. Directions, tickets and address copying stay available, including a selected address or a copy request still in progress. Confirm the street address and map destination again after a venue change.

## Saved schedule links

When no dates or notices remain, a saved `#gig-heading` link leads to Show updates on the homepage or the Show updates link on a QR page. A direct link to a show retained in history still opens that show. When the final notice expires, move focus from the departing heading only if it was focused.
