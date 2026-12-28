# Game Night round check · December 28, 2026

NightHost opened Multiplayer and invited NightGuest into the room. In separate Chromium sessions, NightGuest accepted a fresh table invitation for each of the first four unchecked games in catalog order. The check played through the visible controls and compared the round status and scores on both screens, accounting for each player's seat label.

| Table | Result on both screens |
| --- | --- |
| TurdSpades | NightHost and North CPU scored 30 with zero bags. NightGuest and East CPU scored 64 with four bags. |
| Turdanoid Brick Race | NightGuest won when NightHost ran out of balls. NightGuest broke 16 of 21 bricks for 302 points with one ball left. NightHost broke 8 for 148 points. |
| Crappy Eights | NightGuest went out and won round one for 49 points. NightHost had six cards left and scored zero. |
| TurdRummy | NightGuest knocked for 11 points. The final deadwood counts were 6 and 17, with two cards laid off. |

The run used freshly packaged beta assets at commit `b19b515af73514b4bd9d79262e5935fc93578b56`. The fixture served HTTPS on `127.0.0.1:4400` and its internal callback on port 4401. The check reported zero off-machine requests and zero page errors.

To repeat with the fixture's default loopback ports, run `npm run package:beta` followed by `npm run test:game-night-first-four`. Deals and scores can vary.
