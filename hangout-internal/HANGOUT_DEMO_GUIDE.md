# Hang Out: a short shared-community demonstration

This guide demonstrates the shared IRC lobby and collaboration flow. The
application source is not a claim that the current hosted beta contains it.
The receiving website/release session must identify the matching approved
Worker, assets and canonical address before inviting Che to that version.

The five-minute visitor journey covers the browser community. In Jam, the
optional room call is for conversation and the shared Jamulus address is for
playing music. For a WebJam demonstration, follow the
[music acceptance plan](HANGOUT_MUSIC_DEMO_ACCEPTANCE.md) to verify native
installation and two-way audio on the intended Mac, Windows and Linux
devices. Participants choose whether to enable their mic or camera.

## Choose the environment

For a local dry run, use the repository's existing dependencies and run:

```sh
npm run dev:hangout
```

Open the launcher address printed by the command. It binds to loopback and is
available on that computer only. The launcher offers explicit Guest, Room owner,
Community moderator and Site owner fixtures. Those identities are local
stand-ins; they do not demonstrate Cloudflare sign-in or production staff
permissions. AI stays off. Stop the preview with Ctrl+C. Preview session links
expire after seven days. The separately scoped local state file is printed by
the launcher; room, report and moderation-log retention follows their own engine
rules, with no blanket seven-day state-file purge. Ordinary chat is not restored
after reconnect/restart. Do not enter real incident evidence.

For a hosted demonstration, use the reviewed band entrances for open guest
admission or the release owner’s invitation for the protected beta. Use a
hosted link when participants are on separate computers. Keep invitation
codes and credentials out of public band navigation. Confirm both band links
reach the same service and community.

## Five-minute visitor journey

Use two independent browser profiles, or two people in the qualified beta.
For the source-entry check, one follows Stalemate’s **Hang Out** link and the
other Rad Dad’s. The optional entry label shows which site the visitor came
from. Staff access uses a separate sign-in.

1. Choose guest nicknames and read the current participation notices. No band
   account is required for the permitted guest flow. Existing private-beta and
   age/media safeguards still apply; this demonstration does not enroll children
   or establish public all-ages readiness.
2. Exchange a short hello in the shared lobby. Check the two entry labels beside
   names and in People. Hide one label, wait for its confirmed hidden state and
   send another line. Direct entry should have no invented site affiliation.
3. Start **Paint along**. On a phone, open **Activities** first. Use **Invite
   people** to invite a visitor already online, or **Share link or email**
   to send the room link. Select a Bob Ross lesson and check both visitors
   can follow it. Try **Watch together** to check synchronized YouTube playback.
   On a short phone, start the video before setting up devices if you prefer.
   Open **Room call** to choose the microphone and camera settings. Check host
   controls and leave and rejoin normally.
4. Open a fresh third browser profile. Confirm it can find available rooms
   and receives chat messages from the time it joins.
5. Check the phone layout at 375/390px with a long line and an error notice:
   text/controls wrap, the page stays within its width, and input plus Send remain
   usable. A physical iPhone keyboard/background test is separate from emulation.

## Moderator and ownership check

Use benign synthetic text only. In the local launcher, open a separate moderator
fixture; in the hosted beta, use only the existing authorized staff sign-in.
From the other entry, flag the synthetic line and observe it in Reports. Dismiss
removes the review item; Delete also removes the delivered line. Verify a guest
cannot perform either staff action. Personal Ignore/Block and community staff
restrictions have different scopes; neither an entry change nor a nickname
should manufacture new authority or bypass a device restriction.

## Staged camera Block acceptance

These are acceptance instructions for the pending media-blocking candidate,
not a claim about a live beta or the earlier `282163e9cbc` package. Identify the
new reviewed source, matching Worker/browser assets and its actual test evidence
before running the check in the receiving owner's permitted environment. An
engine/client regression result alone does not prove this browser journey.

For the camera Block check, use three consenting adult browser profiles in one
Paint Along or Watch Together room. Turn cameras on through the visible
controls and confirm video in both directions. Choose **People → the other
nickname → Block**.
The updated clients close that pair's camera connections and received tracks;
both visitors keep their local capture and connections with the third person.
The server refuses further signaling between the pair. A new nickname, entry
label or parallel tab with the blocked visitor's same signed device token does
not bypass the blocker’s current connection preference. A new blocker session
does not inherit an earlier connection's preferences. `/unblock CurrentNick`
removes only your block: the other person's block still applies. Existing active
camera opt-in may negotiate again after both blocks are gone; a stopped camera
is not restarted and prior PM consent is not restored.

This requires the matching updated Worker and browser assets. The receiving
release owner must drain older clients; server signaling refusal alone cannot
close an already connected pair running older clients. Blocking cannot recall
media already received or control copies held by another person. Encrypted
invitation rooms use separate relay identities: their **Hide for me** currently
hides a tile, not this device-scoped lobby Block. Do not present those controls
as equivalent or claim native WebJam/TURN/WAN coverage from this browser check.

## Ownership and existing review evidence

Preserve Jeff's previously completed real synthetic-report dismissal as evidence
for that tested release. Do not create repeated live reports merely to repeat an
unchanged check. Requalify a changed staff path with the release owner.

For room ownership, distinguish the guest's current temporary host session from
registered ownership recovered through verified community sign-in. A new device
or another band's entry link does not itself prove ownership. Staff and owner
authentication remain separate. The automated loopback identity fixture proves
application role behavior, not real email verification or hosted revocation.

## Jam room setup

Start **Jam** and use **Invite people** or **Share link or email**. Visitors
can also enter an open room from the directory. An invite-only room needs an
invitation. Guests join as participants and hosts manage the room.

Use **Room call** to talk. You can join muted. To play music, the host enters
their server under **Share a server address** and selects **Share Jamulus
address**. Guests choose **Copy server address** and paste it into
**Connect → Server Address** in Jamulus on a compatible device. When ready
to play, the host selects **Pause room talk for music**. Guests in Room chat
can see why the call is paused. Any cameras already on can stay on. Select
**Resume room talk** afterward and let guests choose
whether to rejoin the call.

Where WebJam is enabled, paste the full desktop invitation into the host’s
WebJam box. Guests use **Copy full invitation** and paste it into WebJam’s
**Join** screen. An enabled **Join in browser** option requires a separate
Web Join invitation. See [WebJam invitation sharing](HANGOUT_BROWSER_INVITATION_HANDOFF.md)
for that flow and its availability checks.

If a guest or verified owner’s session expires or is revoked, **Session ended**
replaces automatic retries. In the open demo, choose **Open Hang Out**. In the
protected beta, choose **Return to invitation**. Room owners then verify
their email again. A refused
reconnect shows the same reachable recovery with an honest unavailable/possibly
expired message. The local preview keeps **Try again**, returning a former owner
as an unverified guest until a new sign-in. Cameras, stale invitation/PM actions
and displayed owner powers are cleared. The current unsent message remains
available to copy in its original channel or PM; it is never moved into public
chat or sent automatically. Drafts belong to the current page instance and are
not saved in browser storage; a new page instance starts without them.

Show the invitation/opening flow separately from playing music. Qualify the
actual native package, installation/trust, join/leave and bidirectional audio on
each advertised platform. Mac Intel/Apple Silicon, Windows and Linux have
separate evidence requirements. A moving meter, local relay, Tailscale path or
browser test does not establish a cross-house audio session or TURN readiness.
Keep paused TURN/vault work paused and preserve unsigned-build trust boundaries.

Record the exact source/deployed revisions, environment, date, observed steps,
redacted errors and remaining failures. Obtain hosted or physical-device checks
through their existing owner. End the demo with a clear distinction between
what was observed and what remains to qualify; do not imply public launch,
continuous moderation coverage or legal clearance.
