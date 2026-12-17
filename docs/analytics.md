# Stalemate campaign checks

## Choose the right counter

| Site code | Purpose |
| --- | --- |
| [`stalemate`](https://stalemate.goatcounter.com/) | Destination in this repository for the homepage, 404 page and Arcade. Check campaign and event reports here. |
| [`stalemateband`](https://stalemateband.goatcounter.com/) | Separate Stalemate account. A verified login here does not grant access to the historical counter. |
| [`raddad`](https://raddad.goatcounter.com/) | Rad Dad’s website only. |

Keep the existing destination to preserve continuity. If the first dashboard is inaccessible, check access with its owner before considering any migration. Adding a second tag would count the same visit twice across dashboards. A change to the site code would split historical and future results.

## Follow the Linktree route

The Instagram profile `@stalemate.punk` points to `https://linktr.ee/stalemateband`. The first button in the prepared draft is **Listen to Manic — stalemate.band**. Its destination is

```text
https://stalemate.band/?utm_source=instagram&utm_medium=bio&utm_campaign=sm_bio_linktree
```

Treat the three measurements separately.

1. **Linktree clicks** count taps on the button, which retains its earlier history. Record its total immediately before launch and report the increase from that baseline.
2. **Tagged arrivals** use path `/` and campaign `sm_bio_linktree`. The source is a label on the link. Anyone who shares the same URL will also send that label. The referrer may be Linktree or missing.
3. **Qualifying listens** use the event `manic-15s-bio-linktree`. Fifteen seconds of audible playback across the video and audio player qualify once per page load. Muted playback, pauses and seeks do not add time. The separate `manic-video-play` event can fire on each start.

For a consistent date range, divide qualifying events by tagged pageviews to measure listens per landing. Leave the rate blank if there are no tagged pageviews. Blocking, opt-outs and repeat visits can make these totals differ.

## Verify locally before release

From the repository root with Node 24, run

```sh
npm ci
npm run test:unit -- tests/unit/analytics-html.test.js tests/unit/analytics-storage.test.js tests/unit/analytics-utm.test.js tests/unit/manic-qualify.test.js tests/unit/track.test.js
```

The integration tests run the homepage scripts in JSDOM with a mock beacon. They check both the bare and `www` hosts, one pageview and one qualifying event for a 30-second play. No live analytics requests are required. The markup checks also enforce a single counter tag per tracked page.

The client accepts the first valid nonempty value for each of `utm_source`, `utm_medium`, `utm_campaign` and `utm_content`. It drops malformed encodings and decoded values over 128 characters or containing control characters, `@`, `://` or a leading `//`. Use short labels without personal data or secrets. The filters cannot identify every sensitive value. Keep the campaign parser in `js/site-track.js` in step with `js/count.js` because the latter loads asynchronously. Refresh the SHA-256 and change notes in `js/count.PROVENANCE.json` whenever changing that client.

## After an approved release

Publishing the Linktree draft and deploying site changes are separate actions. Once both are authorized and complete, confirm the public button’s exact URL and check the first organic traffic in the `stalemate` dashboard. Check the date range and account code before diagnosing empty results. The tracker respects Global Privacy Control, Do Not Track and the local opt-out. It skips counting when storage is unavailable.
