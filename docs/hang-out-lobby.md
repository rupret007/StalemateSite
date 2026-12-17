# Hang Out lobby

Visitors from Rad Dad and Stalemate meet in the same public #lobby. Pick a nickname and enter. You can chat without turning on a camera or microphone. Use **Invite link** in the lobby to bring someone to the lobby. To meet in a particular room, open that room and use its own invitation instead.

## Find people

- When the directory has active listings, tap the room count beside **Invite link**. It opens the active directory and clears the previous filter. You can also use **Activities → Browse open rooms**.
- Search by room name or activity. For example, “night owls” finds #night-owls and “YouTube” finds Watch Together. Search only uses rooms the server has disclosed to you. The count describes listings, including full rooms, and does not promise an available seat.
- Read the status before joining. If your group needs a key, ask the host. In protected sessions the key field masks what you type. Cancel or Escape closes it without joining. If a listing disappears or fills up, the prompt closes. The server still checks access.
- Switch back to **#lobby** to finish a draft. Drafts stay with the conversation while switching tabs. A room invitation does not send your draft. If you lose the connection, wait for Connected before retrying. A fresh link may be needed for an expired invitation.

## Catch up on chat

Scroll up in a conversation to read earlier messages. **Jump to latest** appears when you are away from the bottom. If someone posts while you read, the button shows the number of new messages instead. Tap it or press Enter with the button focused to return to the latest line. Focus returns to the conversation without opening the phone keyboard. An unfinished reply stays in the composer.

Sending a reply brings your own message into view. Scrolling back only shows messages received during your session. The room does not load a history from before you joined.

## Game Night

Use **Multiplayer** in Hang Out to start Game Night. Choose a game, open a table and follow its seat controls. A **Room address** opens the room and can point to the selected game. It does not reserve a seat. To invite someone to a match, open the table first and use **Invite players** while a seat is available. A spectator link is for watching only.

If the public game list is slow, available games appear after three seconds while the others finish loading. Hang Out retries an interrupted module download once while online. It does not repeat a seat request or move. An unavailable game is named when possible. You can play a different one without refreshing. A missing cover uses a letter tile.

After packaging with `npm run package:beta`, run `node tests/runtime/game-night-catalog.mjs` to check slow, interrupted and missing assets. Run `node tests/runtime/direct-multiplayer-entry.mjs` with and without `--webkit` to check direct links, invitation boundaries, game controls and return paths.

## Release check

Use the local lobby engine with separate visitors. Cover an empty directory, search by words and activity, a cancelled key, switching conversations with a draft, dropped connections and an invitation received while another room is active. Check the directory and composer on a phone and desktop. Use the existing lobby discovery, workspace, accessibility, invitation lifecycle and reconnect suites.

Both sites serve these controls through the shared Hang Out Worker. Build the Pages and beta asset packages from the reviewed source. Verify the active Worker, unchanged relay and settings before switching versions. Check the live lobby from both brand entrances, compare active asset URLs with the build and retain the previous Worker for rollback.
