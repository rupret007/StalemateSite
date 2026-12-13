# Open Hang Out release

Rad Dad and Stalemate both link to the public guest Worker, `stalemate-hangout-demo`. Merging either site’s `main` branch publishes site files through its own pipeline. Publish the shared Worker separately using [the demo Wrangler configuration](../hangout-worker/wrangler.demo.toml). The invitation-only beta, private pilot, and legacy relay have separate configurations.

## Prepare the reviewed build

1. Record the clean, reviewed Stalemate commit and its test results. Check guest entry from both brands, the multiplayer chooser, and the room flows affected by the change.
2. Inspect the active standalone Worker deployment in the intended Cloudflare account. Record the version IDs and their traffic percentages. Inspect the binding metadata on each version taking traffic and identify a retained, compatible rollback version.

```sh
wrangler deployments status --config hangout-worker/wrangler.demo.toml
wrangler versions view ACTIVE_VERSION_ID --config hangout-worker/wrangler.demo.toml
```

3. Confirm the approved live staff and game availability values before the dry run. Use the same Wrangler version for review and publishing. On December 11, 2026, active version `4d648291-bbc2-4adc-9923-620015fe6917` had `HANGOUT_OPEN_DEMO_STAFF`, `HANGOUT_OPEN_GAME_NIGHT`, and all nine individual arcade flags enabled. The demo config keeps dashboard variables and leaves these flags to the deployment. A fresh demo without the staff flag has staff sign-in disabled. Keep the existing staff Access settings and Worker secrets. Record flag values and binding presence in release evidence. Keep identity details and credentials out of Git and shared command output.

```sh
npm run package:beta
wrangler deploy --config hangout-worker/wrangler.demo.toml --dry-run
```

4. Check that the dry run targets `stalemate-hangout-demo` and uses `.beta-assets` through `ASSETS`. Compare the effective variables, routes, and Durable Object bindings and migrations with the approved hosted settings. Preserve `ROOMS`, `QUOTA`, `LOBBY`, `TURN_BUDGET`, and `BETA_SESSIONS`, including the standalone report queue. Investigate unexpected changes before approval.

[Wrangler deploy and version metadata reference](https://developers.cloudflare.com/workers/wrangler/commands/workers/)

## Publish and verify

Once the Worker release is approved, publish from the same checkout and package used in the dry run. Keep permissions, provider settings, and credentials out of a code-only release. If an approved setting has changed since the preflight, record the new baseline before publishing.

```sh
wrangler deploy --config hangout-worker/wrangler.demo.toml
wrangler deployments status --config hangout-worker/wrangler.demo.toml
wrangler versions view PUBLISHED_VERSION_ID --config hangout-worker/wrangler.demo.toml
```

Record the published version ID and confirm it is serving traffic. Verify its binding metadata against the preflight, including the staff, public Game Night, and individual game flags, as well as the expected Access and alert binding presence. Then verify with fresh browser sessions. The public demo and invitation-only beta keep separate report queues. Use the moderator sign-in for the Worker that received the report.

- Follow **Hang Out** from [Rad Dad](https://raddadband.com/) and [Stalemate](https://stalemate.band/). Enter as a guest and check that both entrances reach the shared lobby. Confirm a message from one test guest reaches the other.
- Follow **Play multiplayer** from both brands. Check that the chooser opens directly and Arcade returns to the originating brand. Open a table for each enabled game and verify that a test guest can accept an invite into the selected room.
- Recheck the release’s affected room features. For media changes, record what was actually exercised across devices and networks, including whether native Jamulus or shared video needed a separate attended test.
- In a signed-out session, confirm the staff queue still requires staff sign-in. Verify access with an authorized staff identity only when that check is in scope.

Log the source SHA, Wrangler version, prior and current Worker version IDs, check results, and any unverified provider or device behavior. Leave credentials, private invitations, and report contents out of the release record.

## Rollback

If the hosted release regresses, roll back to the recorded compatible version within the approved release scope. Cloudflare moves all traffic to the selected version and does not revert stored data. Durable Object class changes or missing resources can prevent rollback.

```sh
wrangler rollback PREVIOUS_COMPATIBLE_VERSION_ID --config hangout-worker/wrangler.demo.toml
wrangler deployments status --config hangout-worker/wrangler.demo.toml
```

Recheck both brand entrances, game availability, staff access, and the affected room flow. Record the rollback status and any remaining issue. A local rollback rehearsal provides evidence of application behavior with the fixture’s stored data. Check hosted compatibility separately. [Cloudflare rollback conditions](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)
