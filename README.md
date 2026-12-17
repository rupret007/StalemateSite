# Stalemate site

Official site for **Stalemate**, a punk rock band with original songs. The homepage features the **Manic** lyric video.

## Public surfaces

- `/` has the Manic lyric video, band information, separate entrances for the shared Hang Out lobby and multiplayer game picker, and booking contact.
- `/play/` has nine solo Arcade games, local records, and a direct link to the shared multiplayer game picker.
- `/qr/` and `/tap/` are entry points for printed links and NFC tags.
- `/404.html` helps visitors get back to the band site or Arcade.

The band links to Instagram, YouTube, and Facebook. [Stalemate Linktree](https://linktr.ee/stalemateband)

The public pages carry only confirmed facts. No empty shelves, dummy embeds or fill-in copy. The homepage contact form prepares an email draft for `stalemate.punk@gmail.com`. Visitors can open or copy the draft and send it in their own email app. The direct email link works without JavaScript.

## Facts still needed

Do not publish guesses for any of these:

- Stream / store URLs for Better Than Now and Manic
- A public YouTube watch URL for the Manic lyric video (the band channel lists Andrea and It’s Only Been 18)
- A genuine approved band photo
- TikTok handle
- Press kit / EPK

The homepage defaults to evergreen metadata and a “Follow the band” action. The October 24, 2026 show is in Past shows. The countdown script only enables the dated show card and ticket actions before its configured promotion cutoff. Add upcoming show details only after the band confirms them. If an upcoming ticket card is deliberately visible in the initial HTML, schedule its removal at the promotion cutoff. This dated fallback cannot expire without JavaScript.

Booking/contact: **stalemate.punk@gmail.com**, supplied by the owner and corroborated October 21, 2026. Mail delivery has not been tested.

Member names and roles, confirmed by the owner October 25, 2026 and published in the existing About section: **Sean — Bass and Vocals; Jeff — Guitars and Vocals; Che’ — Drums and Vocals**.

## Visual identity

Rad Dad’s palette (`#171410` ink, `#f4f0e6` cream, `#009ee8` listen, `#ed2765` hot accent, `#b5dc08` focus). **Punk first, ska as the accent** — and the checkerboard stays a full-contrast core signature (24px header band, torn 32px belts, large hero field, card top-rails, button feet). Xerox grain and sticker labels sit around the check, never washed over it. Display type stays Barlow Condensed — chunky outline and print-offset shadow, not another band’s lettering. Accent stickers use cream / lime / blue with ink type so they stay AA. Grain and check never sit at full contrast behind body copy. Layout is a signed-band grid, not Rad Dad’s festival collage. Copy matches Rad Dad’s confidence and specificity, in Stalemate’s own punk rock voice — no reused lines or jokes.

## Analytics

Use [Stalemate’s GoatCounter dashboard](https://stalemate.goatcounter.com/) for this site. The website sends data to the existing `stalemate` code. The separate `stalemateband` dashboard has its own history. Keep one counter per page.

The Instagram bio route through Linktree uses `sm_bio_linktree` for tagged arrivals and `manic-15s-bio-linktree` for qualifying listens. See the [analytics guide](docs/analytics.md) for the exact destination, account checks and offline tests.

Page reports use the public path, a public referring origin when available and up to four filtered campaign fields. Missing pages use one `/404.html` label. Event names come from fixed categories. Keep personal data out of campaign labels. [GoatCounter’s privacy policy](https://www.goatcounter.com/help/privacy) describes how it handles IP addresses.

Look for `engagement-home-30s`, `engagement-home-120s`, and `engagement-home-300s` to see how many homepage visits reach each amount of foreground time. The `engagement-arcade-*` series measures the Arcade landing page. Each milestone can fire once per page load and the timer pauses in hidden tabs. A five-minute view reaches all three milestones.

**Main site**

- `music-apple`, `music-spotify`, `music-youtube`, `music-bandcamp` — streaming links in Listen (not social icons)
- `manic-video-play` — Manic lyric video play
- `manic-15s-*` — one unmuted 15-second Manic play on the lyric video or the on-site audio player, for an allowlisted landing `utm_campaign` (the bio link and the existing paid and organic codes). GoatCounter keeps campaigns on pageviews, so each approved code has its own fixed event. Any other `utm_campaign` adds no qualifying event. The code is remembered for that page load only.
- `hangout-open` — opening Hang Out from the homepage
- `show-details` — Rockin’ October info links
- `show-ticket-rockin-october` — the official Rockin’ October TicketSpice link
- `show-cta-header`, `show-cta-hero`, `show-cta-under-video` — existing show-action placements, recorded alongside the ticket category; `show-cta-next-fallback` remains the evergreen follow action
- `nav-home`, `nav-listen`, `nav-about`, `nav-games`, `nav-contact`, … — header/footer in-page nav
- `social-instagram`, `social-youtube`, `social-facebook`, … — `.social-link` clicks
- `scroll-home-25`, `scroll-home-50`, `scroll-home-75`, `scroll-home-100` (and `scroll-404-*` on `404.html`)

**Play hub**

- `hub-open` — hub load
- `hub-card-<game>` — game card clicks (`turdanoid`, `turdtris`, …)

**Per game** (`<g>` = slug: `turdanoid`, `turdtris`, `turdjack`, `crapeights`, `turdrummy`, `turdspades`, `turdomania`, `neon-arkanoid`)

- `play-<g>-start`, `play-<g>-over`, `play-<g>-dur-<bucket>`, `play-<g>-level-<n>` — buckets: `lt30s`, `30s-2m`, `2-5m`, `5-15m`, `15m+`; levels `1`–`9`, `10plus`
- `gameover-turdanoid-share`, `gameover-turdanoid-listen-manic` — Turdanoid end screen
- `music-ingame-play`, `music-ingame-mute` — shared arcade playlist playback and mute actions; playback is counted once per game page, without inferring which song played

These events measure actual visits and actions. Retention improvements require usage data; the release itself establishes no retention uplift.

## Arcade source and synchronization

The Arcade offers nine games, including Royal Flush Chess against the computer or two players sharing one device, Turd Rush, and Turdomania with difficulty choices, new boards, and undo. Site-specific branding and analytics live in `scripts/stalemate-overlay/`, `scripts/stalemate-strip.css`, and `scripts/play-track.js`. Edit the source files for changes to the generated `play/` directory. Reusable gameplay, shared art, and the playlist player live in the [Turdanoid repository](https://github.com/rupret007/Turdanoid).

Production packages the checked-in `play/` tree. To reproduce a release, check out its StalemateSite commit and run `npm run package:pages`. The default Turdanoid import uses the base revision in `play/VENDORED.txt`. The site's Git history includes additional arcade fixes on top of that base.

To evaluate a new import, use a separate worktree. Compare the generated tree with the current release and carry over any applicable Stalemate fixes before committing.

```bash
bash scripts/sync-turdanoid.sh --source ../Turdanoid cd109710cddea873a61b3932018b9be61f85a94d
# Or fetch a reviewed remote branch, tag, or SHA:
scripts/sync-turdanoid.sh <branch-tag-or-SHA>
cat play/VENDORED.txt
npm run test:unit -- --maxWorkers=2
npm run test:e2e
npm run package:pages
```

The importer records the full resolved upstream revision in `play/VENDORED.txt`, copies the shared playlist audio, applies site security/branding/analytics, and removes upstream test files. Chessground, chess.js, Stockfish and the Spatial artwork retain their separate notices and corresponding source under `play/assets/chess/`; see its `credits.html`. Validate with the Node 24 runtime used by this site’s CI.

## Play and Hang Out entrances

The public band sites offer three choices. **Play solo** opens the band’s
Arcade. **Multiplayer** opens the shared game picker directly. **Hang Out**
opens the shared lobby. Both online entrances let visitors return to the band
site they came from.

| Band | Play solo | Multiplayer | Hang Out |
| --- | --- | --- | --- |
| Rad Dad | [Solo Arcade](https://raddadband.com/play/#hub-games) | [Game picker](https://stalemate-hangout-demo.jeffstory007.workers.dev/multiplayer/?via=rad-dad) | [Lobby](https://stalemate-hangout-demo.jeffstory007.workers.dev/?via=rad-dad) |
| Stalemate | [Solo Arcade](https://stalemate.band/play/#hub-games) | [Game picker](https://stalemate-hangout-demo.jeffstory007.workers.dev/multiplayer/?via=stalemate) | [Lobby](https://stalemate-hangout-demo.jeffstory007.workers.dev/?via=stalemate) |

In **Watch Together**, share a YouTube link to start the player. In **Paint
Along**, choose a lesson and paint with your own supplies. Use **Room call** to
choose whether to join with a microphone or camera. On a short phone, you can
start the video first and open the call choices when you need them.
A Paint Along host can pause, resume or repeat the last ten seconds for everyone.
Guests in either mode can use **Sync to room** to catch up on their own device.
See the [shared playback guide](docs/paint-along.md).

In a Jam room, use the room call to talk and Jamulus to play music. The host
shares a Jamulus server address and pauses room talk when everyone is ready.
A guest who only has a Jamulus address available sees it directly in the room,
with **Copy server address** ahead of the optional call controls on a phone.
If WebJam is also available, guests can choose either music option.
On a compatible device, install the Jamulus app once, then paste the copied
address into **Connect → Server Address**. The host can
resume room talk when everyone has muted or disconnected in Jamulus. If the
last music connection is removed, the room call controls come back and each
person can choose whether to rejoin. If the host who shared the server address
disconnects, a host can share it again when the group is ready.
[Jamulus setup guide](https://jamulus.app/wiki/Getting-Started)

Before publishing this entry, test the shared app build at the final destination. Open it from both band sites, check that each can return to its own site, and send a room link from one entry to a guest who arrived from the other. Confirm homepage copy matches the activities enabled there. Use the browser checks at both the domain root and the GitHub Pages project path.

## Local checks

```bash
npm ci
npm run test:install-browsers
npm test
```

Run `npm run test:live:local` to validate the deployment checker at both local URL prefixes. See [audio diagnostics and live verification](docs/audio-live-verification.md) for manual live commands and the explicitly unverified physical-iPhone checklist.

Unit tests use Vitest. Browser tests use Playwright against a local server on **4320** (override with `STALEMATE_TEST_PORT`). The server also mounts the site at `/StalemateSite/` so the GitHub Pages project path can be exercised. Navigation and song names work with JavaScript disabled. The missing-page links lead to the canonical site at [stalemate.band](https://stalemate.band/) when JavaScript is off, including from the GitHub Pages project path.

## GitHub Pages and the band domain

The published-site workflow checks the [band domain](https://stalemate.band/) and the [GitHub Pages project site](https://rupret007.github.io/StalemateSite/).

The workflow in `.github/workflows/ci.yml` runs Vitest + Playwright on every push and pull request. After those checks pass, a **deploy-pages** job runs on **push to `main` only**. The separate `Verify published site` workflow then checks both public hosts against that exact revision, with Chromium/WebKit gameplay and real audio checks. Readiness waits for the independently refreshed band domain; browser failures are not retried. Reports and first-failure diagnostics are retained as Actions artifacts.

When you are ready to publish:

1. Repo **Settings → Pages → Source: GitHub Actions**.
2. Merge to `main`. The deploy job uploads the `dist/` package produced by `npm run package:pages`.

Asset links on the homepage are **relative**, so they work at `/StalemateSite/` and at the band domain root. `404.html` detects the mount and sets `<base>` so a nested missing path still finds `styles.css`. The project prefix lives in `site-base.js` as `PROJECT_BASE`. The 404 social icons are inline so they also work when scripts are disabled.

The homepage starts with an archived show and evergreen links. `countdown.js` reveals a timed ticket promotion only before its configured start, then returns the page to the archive. When posting a new show, update the timed promotion and preserve the previous show’s archive entry. Test before and after the cutoff and with the countdown script blocked.

## What this repo does not include

Rad Dad server deploy scripts, `worker/`, `private/` areas and historical zips. Fresh static files plus the shared test patterns only.
