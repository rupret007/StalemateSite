# Andrea sing-along

The player follows `play/stalemate/andrea.m4a`. Each sung word has a start and end. Longer words also have syllables, and a held note keeps the ball on the last syllable until the note ends. A gap before the next lead line shows three count-in dots, and the next lead line is previewed above the lyric.

The original sheet stays in `text`. Where the recording drops or changes a word, `sungText` is what the ball follows. Lines with `voice: "harmony"` are the second part: indented, labeled “Second voice,” and given their own ball. They can overlap the lead. The sheet’s parenthetical answers in the outro, about three quarters of the way through, are that second voice. `lyricNotes` lists the lines that were not clear enough to treat as certain.

Timings were made offline and are not a runtime dependency. Demucs 4.1.0 (MIT) isolated the vocal. stable-ts 2.19.1 (MIT) aligned the lyric lines to that stem with OpenAI Whisper small (MIT). Repeated sections were aligned in short windows so each repeat stayed in order. torchaudio (BSD-3-Clause) and the MIT wav2vec 2.0 ASR weights were only a cross-check. The MMS forced-alignment checkpoint was not used; its weights are CC-BY-NC.

## Instrumental needed

Supply a stereo or mono AAC/M4A, named `assets/karaoke/andrea-instrumental.m4a`, ideally no more than 3 MB. An MP3 fallback is optional. Use the same tempo and start point as the released mix so timings carry over. Trim it so t=0 aligns with the full mix's t=0. It should have no vocals: bounce the instrumental from Logic or use stems minus lead vocal; the backing “Andrea don't go away” echoes are optional. No instrumental is currently included. The Pages packaging script includes the M4A when present.

## Tap sync: one listen, 3 minutes

Run `npm run serve:test` locally and open `/tools/karaoke-sync.html` on a computer or phone. Choose the full mix or supplied instrumental, press play, and tap SPACE or the big TAP button at the start of each line in one listen. The queue is in time order, so a second voice that overlaps the lead is tapped when it starts. Backspace or Undo removes the last tap; Restart clears the taps. Switch to word mode to capture every word instead. Word mode keeps each word’s length and syllables by shifting them with the new onset. Once all taps are captured, show, copy, or download the JSON and replace `assets/karaoke/andrea.json`. Check the result against the recording before shipping. The helper is excluded from the public Pages package and has noindex metadata.

The released mix skips ten document lines (twelve entries after separating backing echoes). These remain in the JSON with `inRecording: false`, pending Jeff’s confirmation. The public player ignores them. In the sync helper, open Include or skip lines to include or skip any line; changing a selection resets taps. Export preserves the flags. Use word mode for corrections. A line-only export will lose individual word timing. Refresh the JSON query digest in js/karaoke.js and the script digest in index.html after editing.
