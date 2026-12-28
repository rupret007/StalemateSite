# Stalemate phone card rounds · December 28, 2026

All six rounds finished from the arcade at revision `cb54c6fae9785d695407c0ba523539d73a7086e7` in a 390 × 844 touch viewport. Each run selected the difficulty, drew a card, then used New Match (Eights) or Reset Match (Rummy). Round one reopened with the original hand size and the chosen level still selected.

| Game | Level | Browser | Pause | Winner | Score from cards |
| --- | --- | --- | --- | --- | --- |
| Crappy Eights | Easy | Chromium 156 | No Pause button. Guide opened and closed. | Parker | 14 + 13 + 21 = **48** |
| TurdRummy | Easy | Chromium 156 | No Pause button. Rules opened and closed. | You | Knock, 9 − 6 = **3** |
| Crappy Eights | Normal | Chromium 156 | No Pause button. Guide opened and closed. | Sawyer | 27 + 32 + 1 = **60** |
| TurdRummy | Normal | Chromium 156 | No Pause button. Rules opened and closed. | You | Knock, 8 − 7 = **1** |
| TurdRummy | Sharp | WebKit 27 | No Pause button. Rules opened and closed. | Bot | Knock, 11 − 6 = **5** |
| Crappy Eights | Sharp | WebKit 27 | No Pause button. Guide opened and closed. | You | 3 + 6 + 8 = **17** |

Each run used the touch actions and score assertions from `tests/e2e/card-round-scores.spec.js`. The hand, turn and pile displays held steady for 1.25 seconds with the guide open. After closing it, play continued to settlement. The scoreboard credited only the winner.

## Final hands

A separate recount valued eights at 50, face cards at 10 and aces at one. For Rummy it enumerated sets, suited runs and legal layoffs after a knock, then applied the gin or undercut bonus when earned.

| Game | Level | Revealed cards |
| --- | --- | --- |
| Crappy Eights | Easy | You: J♥ 4♥<br>Rowan: 3♠ 5♠ 5♣<br>Sid: 3♣ 6♥ 2♥ Q♣<br>Parker: empty |
| TurdRummy | Easy | You: 5♦ 5♥ 5♠ 10♦ J♦ Q♦ K♦ A♣ 3♣ 2♦<br>Bot: 2♣ 6♣ 7♣ A♦ 4♥ 6♥ 7♥ 2♠ 6♠ 7♠ |
| Crappy Eights | Normal | You: 10♠ 6♥ 7♥ 4♣<br>Skyler: 7♠ 6♠ Q♠ 2♥ 7♦<br>Riley: A♣<br>Sawyer: empty |
| TurdRummy | Normal | You: A♠ 2♠ 3♠ 4♠ 2♦ 3♦ 4♦ A♥ 2♥ 4♥<br>Bot: A♣ 3♣ 4♣ 7♣ A♦ 5♦ 6♦ 7♦ 7♥ 7♠ |
| TurdRummy | Sharp | You: 6♦ 6♥ 6♠ 8♣ 8♦ 8♠ 3♣ 2♦ 2♥ 4♠<br>Bot: A♣ 9♣ A♦ 3♦ 9♦ A♥ 9♥ A♠ 3♠ 9♠ |
| Crappy Eights | Sharp | Morgan: 3♦<br>Drew: A♥ 5♦<br>Skyler: 2♦ 6♣<br>You: empty |
