# Tank Tactics (v1)

A 2 to 4 player online strategy game based on
[Tank Tactics on Ludii](https://ludii.games/details.php?keyword=Tank%20Tactics). It runs in the
browser as static files; players only exchange small game-state messages through
[Ably](https://ably.com) (free tier).

## Play

1. Copy `config.example.js` to `config.js` and paste in your Ably API key.
2. Open `index.html` (double-click, or serve the folder with any static server).
3. Enter a name. Send the page's link (it contains `?room=XXXXX`) to the other players.
4. The first player in the room is the host. Press **Start game** once everyone is in (2 to 4 players).

Extra things:
- `index.html?local` plays all four tanks hot-seat on one screen, with no network.
- Open each extra player in a **new tab**, not "Duplicate tab" (a duplicate shares the same player id).
- Refreshing a tab keeps your seat. Anyone who joins after the game has started watches as a spectator.
- If the player whose turn it is disconnects, everyone else gets a **Skip** button.

## Rules as implemented

Board is 13 x 13. Each tank starts with 3 HP, a shooting range of 2 and 0 AP.

- Turn order is the list order in the "Available Turns" panel. The arrow marks whose turn it is.
- At the start of your turn you gain **1 AP**, or **2 AP** if your tank is standing in the grey centre 3 x 3.
- Each action costs **1 AP**, and you may do as many as you can afford before you press **End turn**. Unused AP is kept.
  - **Move**: up to two steps to adjacent (up/down/left/right) squares. You cannot enter or pass through another tank.
  - **Shoot**: a tank within range loses 1 HP. You can shoot each tank only once per turn.
  - **Trade**: a tank within range gains 1 AP.
  - **Increase range**: +1 shooting range.
- Range is counted in steps (so it is a diamond, see the "Range" diagram), not as a square.
- A tank at 0 HP is out. The last tank standing wins. No take-backs.
- Leaderboard order (1st, 2nd, ...): living tanks by HP, then range, then AP; destroyed tanks by who lasted longest.

## Files

| File | What it is |
| --- | --- |
| `index.html` | Page shell, lobby and styles |
| `rules.js` | Rules engine (pure functions, no DOM or network) |
| `rules.test.js` | Rules unit tests: `node rules.test.js` |
| `ui.js` | Draws the game as one SVG laid out like the original test board |
| `art.js` | Tank, explosion, star and arrow path data copied from `Copy of Tank Map.svg` |
| `game.js` | Lobby, Ably sync and input handling |
| `ably.min.js` | Ably browser SDK (`@ably/pubsub-device`), vendored |
| `config.js` | Your Ably key (git-ignored, see `config.example.js`) |

## How the networking works

After each action, the player whose turn it is applies it locally with `rules.js` and publishes the
full new game state on the room's Ably channel. Everyone else adopts the newest snapshot. A client that
joins or refreshes asks for the state and whoever has it replies.

Players are not authenticated: the clients are trusted, which is fine for a test but not for a
competitive game.

## Deploying

Any static host works (GitHub Pages, Netlify, Cloudflare Pages). `config.js` is not committed, so add it
on the host. The key is visible to anyone who opens the page, so restrict it in the Ably dashboard to
publish, subscribe and presence on `tank-room-*` channels.
