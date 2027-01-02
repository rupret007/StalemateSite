# Chess in Stalemate Arcade

The solo Arcade offers nine games. Royal Flush Chess is linked from the band homepage and hub. The solo Chess page supports play against the computer or two players sharing one device.

The checked-in Arcade builds on the Turdanoid revision `cd109710cddea873a61b3932018b9be61f85a94d`. The original integration was built on the accepted Rad Dad chess release `10a0e6e201946247ddf4a7ca06f3786a93e69805`. It retains Chessground 10.5.0, Maurizio Monge's Spatial pieces, chess.js rules, the local Stockfish worker, difficulty choices, hints, undo, review, PGN export and saved-game continuation. Stalemate's existing branding, optional five-song playlist, preferences and records remain enabled. Rad Dad's music-disabling transformations are not applied.

`scripts/lib/sync-turdanoid.cjs` defaults to that exact source revision and imports `chess.html` with its assets and modules. Use the local-source command and isolated worktree described in the README. The site packages its checked-in `play/` tree with the later fixes from StalemateSite. Edit upstream gameplay or importer/overlay sources rather than generated `play/`. The pinned source also contains the shared startup, touch and accessibility fixes already qualified with chess. The Arcade regression checks include all nine games.

The page CSP explicitly allows same-origin workers without adding a script evaluation exception or external engine. The local server serves WebAssembly with its correct MIME type. Public chess credits include separate GPL/BSD/MIT notices and the matching engine/board source archives; `.gitignore` permits only those two named archives. Existing hosting configuration and deployment workflows are unchanged.

The separate Apache host was observed returning the correct engine bytes without a Content-Type header, which caused Stockfish's streaming compilation to fail. A small same-origin worker loader supplies `application/wasm` metadata to that one successful response stream before importing the unchanged engine. Correctly typed responses and HTTP failures pass through unchanged. Stockfish's supported URL fragment keeps the original binary path. This keeps the engine isolated, preserves cancellation/warm reuse and needs no server configuration or policy relaxation. Missing/generic MIME regressions exercise real engine replies in the receiving browser suite. Reference: [WebAssembly streaming response types](https://developer.mozilla.org/en-US/docs/WebAssembly/Reference/JavaScript_interface/instantiateStreaming_static).

`tests/e2e/chess-play.spec.js` exercises native dragging/tapping, the self-hosted computer, result review/PGN, save recovery, asset and engine failures, keyboard input, both modes and landscape rotation. Its name matches all existing desktop and emulated-phone projects. `tests/live/deployed.spec.js` checks all nine game links and exercises Chess computer/local play, Flip/Continue, music playback/Next and mute at both public hosts. Importer, vendor hashes, metadata and nine-game links have unit checks. Existing gates also cover gameplay, root/project URL paths, audio recovery and private-file exclusions.

Required CI and publication receipts belong in the pull request and workspace `release-evidence/stalemate-chess/`; the persistent progress record is `STALEMATE-CHESS-HANDOFF.md`. Physical phones and real-player enjoyment remain unverified. This release does not establish a retention increase, calibrated computer Elo or a bug-free site.

## Checking computer and two-player finishes

Open **Royal Flush Chess** from the Arcade in a fresh browser profile. Use board taps and check the move list. For a computer game, let the bundled engine play all its own moves.

| Game | Moves to try | Expected result |
| --- | --- | --- |
| 1 player, Sharp, White | Play `f3`. If Black replies `e5`, play `g4` to allow `Qh4#`. | After `Qh4#`, the screen shows **Black wins!** and **Checkmate**. The record under **Game options & help** shows one computer loss. |
| 2 players, WebKit | Play both sides of `1. f3 e5 2. g4 Qh4#` on one device. | The same winner and reason appear. Only the local game count increases. |

Stockfish can choose another opening. In that case play on to a finish and compare the result with the final position. In either mode, return to the Arcade, reopen Chess and choose **Review last game**. The result should still appear exactly once in the records. **Play again** should clear the result and start a fresh board. After the computer game above, the computer takes White and opens.

On 2026-12-25 both lines finished as shown on local revision `a1562c25eb42`. The computer game used Chromium with Pixel 5 emulation and the shared board used WebKit with iPhone 15 emulation. Both passed review and replay without page or console errors.

### Checking sides and levels

In a fresh game at each level, pick White and play `e4`. Then start as Black, wait for the computer's opening and play `e5`. Check that your pieces face you, that the reply is legal for the position and that the turn comes back to you. Leave through **Arcade**, reopen Chess and choose **Continue game**. Check the side, turn and move list again.

These were the observed Chromium phone games. Each computer move was checked against the legal moves from a separate chess.js board replaying the displayed history. Other legal openings also pass.

| Level | You play White | You play Black |
| --- | --- | --- |
| Friendly | `1. e4 c5` | `1. Nf3 e5 2. e3` |
| Casual | `1. e4 Nc6` | `1. Nf3 e5 2. e4` |
| Club | `1. e4 e5` | `1. d4 e5 2. dxe5` |
| Sharp | `1. e4 e5` | `1. e4 e5 2. Nc3` |

**Surprise me** passed the same checks with both assignments. For those two runs, the random value was fixed only during form submission (0.25 for White and 0.75 for Black). A third run used normal randomness and assigned White. All eleven games reopened with the original side, turn and moves.

### Checking castling out of check

A king in check cannot castle. Play `1. e4 d5 2. exd5 Qxd5 3. Nf3 Nf6 4. Bd3 Qe6+` to give White a check with the black queen on e6 while White still holds kingside castling rights. Tap the king on e1. `g1` is not marked as a legal destination, `f1` is, and the status line says the king is in check. Tap or drag the king onto `g1`: nothing happens, the king stays on e1, the rook stays on h1 and the move list does not grow.

The automated check is `tests/e2e/chess-play.spec.js`, "a king in check cannot castle on the phone board", at 390x844. It passed on 2026-12-30 in desktop Chromium and in every phone project on local revision `dc14d646`.
