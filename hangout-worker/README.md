# Hang Out relay and demo environments

For the open guest demo, use [the standalone demo guide](../hangout-internal/HANGOUT_OPEN_DEMO.md).
Its config is `wrangler.demo.toml` and its Worker name is `stalemate-hangout-demo`.
It has separate storage and credentials from the invitation-only beta described below.

For the temporary internet preview, see the
[private playtest guide](../hangout-internal/HANGOUT_PRIVATE_PLAYTEST.md). Its
room email action opens a draft in the visitor’s email app using the existing
invite URL. The relay does not receive the recipient address or deliver mail.

The real visitor beta uses **`stalemate-hangout-beta`** and
`wrangler.beta.toml`. Start with [the beta handoff](../hangout-internal/HANGOUT_BETA_HANDOFF.md)
and [current assessment](../hangout-internal/HANGOUT_BETA_READINESS.md). It has real guest
sessions and no synthetic role selector; real email/staff acceptance remains a
separate requirement. The older pilot below is a demonstration environment.

The beta's optional `GET /beta/health` requires a separate
`HANGOUT_BETA_OPS_KEY` bearer credential. It returns read-only storage status,
configuration flags and aggregate application allowances without admitting a
guest or granting staff access. It performs no provider or billing checks and
does not verify storage writes. Normal Object wake housekeeping can still run.
See the [hosted boundary checks](../pr-assets/beta-collaboration/hosted-ops.json).

The new **`stalemate-hangout-pilot`** Worker is deployed at
[the protected pilot entrance](https://stalemate-hangout-pilot.jeffstory007.workers.dev/pilot/).
The existing **`stalemate-hangout`** Worker and public Stalemate site are untouched.
See [private access and test flows](../hangout-internal/HANGOUT_PRIVATE_PILOT.md) and
[deployment reconciliation and production setup](../hangout-internal/HANGOUT_DEPLOY.md).

## Private pilot

`wrangler.pilot.toml` selects a separate Worker, assets gateway, secrets and Durable Object
namespaces. Invitation access creates a signed eight-hour HttpOnly/Secure/SameSite=Strict
cookie. The gateway checks it before returning collaboration assets or upgrading relay sockets.
The entrance itself is reachable without an invitation; collaboration content is protected.
Public navigation remains unchanged and pilot responses disable indexing and caching.

Operator access can choose labeled synthetic guest, room-owner, moderator and site-administrator
identities. Guest invitations allow guest participation only. Changing identity or logging out
closes that session's lobby sockets. These roles make ownership and moderation testable without
claiming production email or Access setup is verified. **AI and TURN are off**; media uses
direct connections with STUN and requires explicit capture consent.

Build assets for the existing private pilot with `npm run package:pilot` from the repository
root. Its deployment configuration is `hangout-worker/wrangler.pilot.toml`; the default
`wrangler.toml` targets the existing main Worker and must not be substituted. The deployed
pilot already has its required configuration; testing it does not require another login,
secret upload or deployment.

The loopback alternative is `npm run dev:hangout`. Its printed URL works only on the machine
running it. It also uses explicitly labeled test identities.

## Relay behavior and caps

Private invite rooms forward encrypted data frames for drawing, chat, playback and WebRTC
signaling. The lobby engine handles moderated public text and creative activity state.
Camera/audio media stays between browsers; it is not sent to the AI text classifier.

- Default relay admission: exact allowed origin, preview credential, required bindings, and
  the pilot's additional signed session when using the private deployment.
- Default private room capacity: eight people. Client camera meshes also support up to eight.
- Default connection allowance: 200 per UTC day per deployed quota object, shared by its room
  and lobby admission. Unavailable accounting fails closed.
- Per encrypted socket: 8,000 messages, burst 30, refill eight per second, frames up to 1 MB.
- Public commands, reports and PMs have additional shared limits; see the
  [community configuration and retention design](../hangout-internal/HANGOUT_COMMUNITY_IMPROVEMENTS.md).

TURN issuance is disabled in the pilot. The prepared endpoint checks signed devices,
serializes durable room/device/global reservations and consults account-wide usage before
minting short-lived credentials. Its estimate is an admission guard, not a provider spending
cap; existing credentials and WebJam issuance are separate. Clients refresh in memory, update
active peer connections, and keep direct connections available when issuance fails. Production
TURN credentials, analytics permissions and cross-network connectivity remain unverified here.

## Multiplayer browser assets

`npm run package:beta` packages the match browser assets from
`hangout-worker/arcade-browser`. Update those assets and the server modules in
`hangout-worker/arcade` together from one Turdanoid revision. The packager
checks both vendor receipts. The public solo Arcade has its own import and
release cycle.

## Lobby and production authentication

`src/lobby-core.mjs` provides the chat/community engine; `src/lobby-do.mjs` persists moderation,
room ownership and safety state using Durable Object storage and hibernating sockets.
`/lobby`, `/lobby-owner` and `/lobby-admin` provide guest, email-owner and staff admission in the
production entrypoint. Staff JWT signatures and email allowlists are checked server-side,
including login redirects. Public owner login uses a distinct Access audience; moderators
have separate capabilities from band/owner administrators.

For a future public release, verify the existing restricted Access application and exact staff
allowlists, the separate owner email application, approved Turnstile hosts and secrets, and
all reachable Worker hostnames. The account's Access application API returned 403 under the
available OAuth credential: those settings are **unverified, not absent**. The pilot's synthetic
role gateway does not establish production email delivery or authentication readiness.
The [production checklist](../hangout-internal/HANGOUT_DEPLOY.md) preserves the existing Cloudflare/WebJam
setup and identifies only additions that need verification.

## Community operation and AI

Guest rooms remain open when band members are away. Manual locks/shield, stored-state
validation and infrastructure caps still apply. Legacy automatic locks need explicit human
review because the stored flag can also indicate lost or corrupt moderation state.

`HANGOUT_AI_MODERATION="off"` is the default; the release owner verifies deployed settings.
Review mode additionally requires an `OPENAI_API_KEY` Worker secret and the explicit
server assertions `HANGOUT_AI_PROVIDER_READINESS="qualified"` and
`HANGOUT_AI_CHILD_DATA_READINESS="qualified"`. These record completed external qualification,
not parental consent or legal certification. Without them, status is `not-qualified` and
no text is submitted. Qualified review adds bounded classification of new eligible public
text. It never grants automatic punishment powers. AI flags, human
reports and held-message evidence use separate bounded 24-hour queues and never become
visitor chat history. See [AI data scope and activation](../hangout-internal/HANGOUT_SAFEGUARDS_AI.md).

Room-owner registration and co-host controls are implemented; production public email login
still needs live verification. WebJam owns its musical audio/signaling infrastructure; jam
rooms share host invitations, and `WEBJAM_WEB_ORIGINS` controls the optional browser-join hook.
Public launch still requires the real moderation contact and response process, production
email/Access/Turnstile checks, and any desired TURN activation. The invitation pilot is already
available for private testing.

## Moderation email alerts

The standalone open-guest demo can deliver a short email for a committed report
or ban. The feature is off by default. Incident details stay in the signed-in
moderation panel.

Enable only after confirming that the account has an active Email Service sender
domain and that both staff inboxes are verified destinations. On Workers Free,
limit the binding to those two verified destinations. Configure the native
`send_email` binding as `MODERATION_ALERT_EMAIL` and set
`HANGOUT_MODERATION_ALERTS=1`. Configure `HANGOUT_MODERATION_ALERT_FROM` and
`HANGOUT_MODERATION_ALERT_BAND_EMAIL` as private Worker secrets. The feature uses
the existing `HANGOUT_OWNER_EMAIL` secret for the second destination and accepts
one owner address. Keep legacy email alerts off when more than one owner is
configured. The band destination must already be listed for band or moderator
access.
`HANGOUT_MODERATION_ALERT_ORIGIN` is the canonical HTTPS origin of the demo.

When alerts are enabled, the authenticated operations health endpoint reports
whether the Worker wiring is configured. Delivery verification still uses the
two approved inboxes.

The existing lobby alarm sends separately to each inbox. A transient failure
retries on the next scheduled attempt. Pending alerts expire after 24 hours.
An interrupted delivery can be repeated if the provider accepted it before the
Worker recorded the receipt. With separately authorized test delivery, verify
one synthetic report and ban in both inboxes and review them in the signed-in
panel. [Cloudflare verified destinations](https://developers.cloudflare.com/email-service/configuration/destination-addresses/)

## Discord moderation alerts

### Check the queue

1. Open the shared Worker's HTTPS `/lobby-admin/login` page in a private browser
   window. Verify a signed-out visitor is prompted to sign in.
2. Have each owner open that same link using their own approved Cloudflare Access
   account. Confirm **Reports** and **Private-room reports** open, and confirm
   private-report storage reads Ready.
3. Read the Discord status below **Reports**. While alerts are off, reviewers
   check the queue directly. Both brands use the same protected queue and
   their guests join the same public `#lobby`.

For an expired staff bookmark, sign in again on the shared Worker's
`/lobby-admin/login` page. If an active session loses its connection, use
**Open the panel** to reconnect. The staff panel confirms each saved action.
If a report changes or another reviewer has already handled it, review the
current queue before taking further action. Following a Worker restart, the
public message report actions require the current Reports panel snapshot.

If **Private-room reports** shows that storage is unavailable, leave those
reports for review after scheduled maintenance recovers the queue. The panel
shows Ready again only after the Worker confirms it can read and write private
reports. Check the Worker logs if the queue remains unavailable after
maintenance runs.

### Prepare Discord delivery

1. Use a private Discord text channel and verify only the assigned staff can
   view it. In Server Settings, open **Integrations**, create an incoming webhook,
   and select that channel. Store the URL as the
   `HANGOUT_DISCORD_WEBHOOK_URL` Worker secret. [Discord webhook setup](https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks)
2. Set `HANGOUT_STAFF_QUEUE_URL` to the protected HTTPS `/lobby-admin/login` URL.
   Use a separate staging Worker and Durable Object namespace for the rehearsal.
   Use `wrangler versions secret put` when staging a secret without deploying it.
   [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
3. With approval to send to the private test channel, enable
   `HANGOUT_DISCORD_MODERATION_ALERTS="1"` on the isolated instance and use one
   synthetic safety report and one synthetic ban. Verify the site label, event
   type, and staff link in Discord. Test **Open staff queue** while signed out.
4. Enable production delivery only after that rehearsal and approval for
   production alerts. Keep the previous version with the current owner settings
   available for rollback. Verify both public entry links and the protected
   queue on the selected version.

Selecting Discord pauses the legacy email alert transport. Cloudflare Access
email codes still work independently of either alert transport.

Alerts cover newly saved user-selected safety concerns and room or site bans.
The Discord message contains the entry label, event type, and staff link. A
guest with no brand selected appears as Hang Out. Reports, ban reasons, room
names, private messages, and personal details stay out of Discord.

The shared lobby commits the alert alongside the moderation change and attempts
at most one delivery per minute. It retries confirmed rate limits, with a
four-attempt ceiling. Network failures, unclear provider responses, and stale
send leases are marked unconfirmed because Discord does not offer a safe replay
key. Signed-in staff see when Discord is off, alerts are pending, or delivery
needs attention. An enabled or empty alert queue does not confirm that Discord
delivered a particular alert or that a moderator reviewed a report. Reports
and ban controls continue working during a Discord outage.

Disabling the Discord flag stops new alerts and delivery. Existing moderation
records stay in Reports. Pending Discord alerts can resume if the flag is
re-enabled within their 24-hour lifetime.
