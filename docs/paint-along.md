# Paint Along and Watch Together

Both bands open the same Hang Out application. From Activities, choose Paint along and use the room invitation to bring a friend in. The host can use Choose a lesson to change the video. Guests see the confirmed title for a known lesson. Other links use the mode name.

## Watch Together

Choose **Watch together** in Activities. Invite friends from the room. The host pastes a YouTube link or video ID and chooses **Play video**. Guests can join before a video is chosen or partway through playback.

- A link with a time such as `?t=1m15s` shows **Start everyone at 1:15**. Clear that checkbox to start from the beginning. Seconds, hour/minute/second offsets, `start` and `#t=` work up to 24 hours. Choose a position within the video. The player determines how closely it can seek.
- Use **Switch video** for a new selection. Only the video ID, playback state and position go to the room. Tracking parameters stay out of the shared state.
- Hosts can use **Back 10s**, **Pause all**, **Resume all** or **Jump to time**. Guests can use **Sync to room** without changing another person's playback. Mute and unmute affect only your device.
- If you switch apps, the browser may stop playback locally. In both activities, hidden host tabs suppress player updates and check the room again on return. Pause everyone before leaving if you want them to wait. If the browser asks you to tap Play or Retry, do that first.

## During a lesson

- **Pause all** gives everyone time to paint. **Resume all** starts the room again.
- **Back 10s** repeats the last step for everyone. It stops at the start and keeps a paused lesson paused. Use Jump to time for a larger move.
- **Sync to room** realigns only the guest who taps it. This also works in Watch Together. If playback is blocked, use the local Play or Retry button first. Unmuting is a separate choice.
- **Room playing** and **Room paused** describe the shared timeline. A device can still be buffering. A separate YouTube tab does not follow the room.

## Maintenance and verification

The shared Hang Out lobby owns the controls. No new service, storage or credential is required. Build and deploy its Worker asset bundle together. Refresh previously open tabs. An update to either band's static homepage alone does not update these controls.

Wait for relay acknowledgement before changing the shared display. A queued jump or pause must not restore another host's previous selection. After a corrective seek stalls a second time, the host should catch up locally. Distinguish an intentional scrub from a player resuming close to its earlier seek target.

1. Run the unit suite, including `tests/unit/hangout-watch-controls.test.js`. Run Playwright on `tests/e2e/lobby-paint-presets.play.spec.js`, the collaboration phone tests, video expansion and watch policy tests. Use the locked browsers. These tests substitute a deterministic YouTube player and do not certify third-party network conditions.
2. For Watch Together, start a timed link on a phone, pause, invite a desktop guest, rewind while paused, sync the guest, then switch videos with the time checkbox cleared. In two separate browsers check each preset, a late guest, pause, a scrub to 0:45, Back 10s to 0:35, local catch-up, and resume. Check mute, browser autoplay denial, lesson switching and room exit. Confirm the controls fit in portrait and leave room for the video.
3. On a physical phone and a second device, try backgrounding and returning, then repeat a step on a real video. Verify sound stays muted if chosen. Provider keyframes, buffering and autoplay policies can affect exact timing.
4. Verify both brand entry points and the new lobby assets. If necessary restore the prior Worker version after checking the active version and bindings. Revert the source change via a tested PR.

## Design references

- [YouTube player controls and events](https://developers.google.com/youtube/iframe_api_reference) guide how the player handles paused seeks, buffering and blocked playback.
- [Page visibility](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API) lets a returning viewer check the room time without relying only on the background timer.
- [Accessible status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) inform the choice to announce lesson and playback state changes without moving focus or announcing every tick.
