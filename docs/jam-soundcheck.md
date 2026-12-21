# Jam soundcheck

Choose **Join music** on the computer connected to the instrument. Select the interface as browser input and wear wired headphones. **Test microphone** is a local check. **Join with microphone** starts sending once the host authorizes the session.

- **My input** measures local activity. **Incoming mix** measures the stream arriving from the mixer. Signal can include noise or a return of your own instrument. Ask another player to confirm they hear you. Quiet means little activity in the last sample. Unavailable means the browser has no usable reading.
- **Mute music input** silences the outgoing music track. It keeps the incoming mix, room conversation and camera separate. **Leave session** releases music capture. A mute cannot prevent a nearby open talk mic from picking up an instrument.
- If a connection recovers after an interruption, check the input state and tap **Unmute music input** when ready. For a disconnected interface, reconnect it and join again. Use **Resume host audio** if playback is blocked.
- To talk without sending a second instrument feed, open the same invite on a phone. Expand **Using two devices**, choose **Join as mic only**, then unmute to speak. On the computer use **Hear room talk** and **Mute for me** on the nearby phone to avoid hearing yourself twice. A companion takes a room seat.
- If the call drops or you return with Back to a cached room, rejoin deliberately. On the phone, look for **Rejoin mic only** and unmute when ready. On the computer, **Unmute for me** means that phone is still quiet here. If the phone joined as a new guest or you started a new room, mute it locally again. A matching nickname alone cannot restore this choice.
- For several musicians in one space, use a single monitored mix and one talk mic. Keep speaker sound out of the input. Without headphones, use Room talk on its own.
- The separate Jamulus app needs a matching server. It does not automatically hear a browser Jam.

## Verification

Exercise Chromium and WebKit with the Web Join spec, webjam-input unit tests and private-rehearsal runtime. In a private mixer lab, use distinct synthetic markers for talk and music. Verify both paths live, each muted independently, both muted, then recovery. Confirm the receiver decodes only expected markers, the camera advances and all seats and tracks close. No recording of participants is needed.
