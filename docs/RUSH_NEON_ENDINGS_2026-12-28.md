# Stalemate arcade endings · December 28, 2026

Both games replayed from their end screens in Chromium and WebKit at 390 × 844 with touch enabled. Game revision `cb54c6fae9785d695407c0ba523539d73a7086e7`.

| Game and finish | Score in both browsers | Replay |
| --- | ---: | --- |
| Turd Rush · first obstacle, entered from the arcade | 1,144 | Run again reset picks and distance. The next run moved, and returning from the hub retained the best score. |
| Neon Arkanoid · three lost balls, entered by direct link | 39 | Play Again restored three lives, level 1 and zero points. Launch served a new ball. |
| Neon Arkanoid · last brick of level 69 | 8,520 | Play Again cleared the win state. The new ball launched, and reloading retained the high score. |

Turd Rush ends on an unshielded crash. The HUD and result counted 994 distance points and 150 points for three picks. Neon’s loss counted three 13-point bricks. The final-brick check set up one surviving brick, then launched through the normal collision path. Its 60 points, 8,280 level bonus and 180 perfect-wave bonus matched the result.

Reproduce with the local test server and `node_modules/.bin/playwright test arcade-endings-play --project=chromium-android --workers=1`. Use `--project=webkit-iphone-15` for the WebKit run.
