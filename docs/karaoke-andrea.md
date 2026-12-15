# Andrea sing-along

The player uses 240 word onsets in seconds from the full mix, across 40 lines. The original sheet is preserved in text. Where the singer repeats or changes words, sungText and words describe what the player displays. Overlapping voices follow one prominent part. These are listening estimates, especially where backing vocals overlap. Review edits against the recording.

## Instrumental needed

Supply a stereo or mono AAC/M4A, named `assets/karaoke/andrea-instrumental.m4a`, ideally no more than 3 MB. An MP3 fallback is optional. Use the same tempo and start point as the released mix so timings carry over. Trim it so t=0 aligns with the full mix's t=0. It should have no vocals: bounce the instrumental from Logic or use stems minus lead vocal; the backing “Andrea don't go away” echoes are optional. No instrumental is currently included. The Pages packaging script includes the M4A when present.

## Tap sync: one listen, 3 minutes

Run `npm run serve:test` locally and open `/tools/karaoke-sync.html` on a computer or phone. Choose the full mix or supplied instrumental, press play, and tap SPACE or the big TAP button at the start of each line in one listen. Backspace or Undo removes the last tap; Restart clears the taps. Switch to word mode to capture every word instead. Once all taps are captured, show, copy, or download the JSON and replace `assets/karaoke/andrea.json`. Check the result against the recording before shipping. The helper is excluded from the public Pages package and has noindex metadata.

The released mix skips ten document lines (twelve entries after separating backing echoes). These remain in the JSON with `inRecording: false`, pending Jeff’s confirmation. The public player ignores them. In the sync helper, open Include or skip lines to include or skip any line; changing a selection resets taps. Export preserves the flags. Use word mode for corrections. A line-only export will lose individual word timing. Refresh the JSON query digest in js/karaoke.js and the script digest in index.html after editing.
