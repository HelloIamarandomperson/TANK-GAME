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
- **Click a log line** to look back: the board shows how things stood just after that action, with arrows and marks
  for it (for a range increase, a checkerboard on the newly gained squares). Click the line again, press **Back to now**
  or Esc to return. This is only on your own screen.
- **Copy replay** (top right of the log) puts the game so far on your clipboard as a short piece of text (it starts `TTR1:`). Send it to
  anyone; they open the site, choose **Past games and replays** and paste it. No key or room is needed. A replay
  steps through the log with **Next** (or the arrow keys), or by clicking any line. It holds player names, colours
  and moves, never the Ably key.
  A replay records the game's version: after a rule change old replays still play by their old rules, and a
  replay or room from a newer version asks you to refresh the page.
- **Past games** (also under `index.html?replay`) lists the newest 30 games this browser has played or watched,
  to replay or copy later. The list is kept in the browser only, so clearing site data removes it.
- Nobody can skip another player: the game waits until the player whose turn it is commits.
- The **Log** on the right lists every action of the game in order (scroll to look back), in notation: squares are
  named like chess (letters a to m across, numbers 1 to 13 from the bottom). `M d4-d6` move (several in a row join up: `M d4-d6-f6`), `S Bob` shoot Bob,
  `T Bob` give Bob 1 AP, `R +1` range raised by 1, `X e5` destroyed, `pass` committed without acting, `Win` won the game. A move also says when it
  takes the tank into another player's range or into the grey area.
- Games can run for days or weeks, see "Playing over days or weeks" below.

## Rules as implemented

Board is 13 x 13. Each tank starts with 3 HP, a shooting range of 2 and 0 AP. Tanks start on the four
corner squares, clockwise from the top-left (seat 1 top-left, seat 2 top-right, seat 3 bottom-right, seat 4 bottom-left).

- Turn order is drawn at random when each game starts (including Play again), so the starting corners are random too.
  It is the list order in the "Available Turns" panel. The arrow marks whose turn it is.
- At the start of your turn you gain **1 AP**, or **2 AP** if your tank is standing in the grey centre 3 x 3.
  AP is shown as stars: one star per action point.
- Each action costs **1 AP**. Your turn is a **draft** until you press **Commit**: you can try actions,
  **Undo** and **Redo** them (also Ctrl+Z / Ctrl+Y) and change your mind. Nobody else sees the draft.
  **Commit** locks the whole turn in and passes it to the next player. Committing with no actions is a pass,
  and unused AP is kept. The turn never ends by itself, even at 0 AP, so you can still undo. Closing the page
  with an uncommitted draft throws the draft away.
  - **Move**: one step, or two steps, to adjacent (up/down/left/right) squares, so "left then up" works. You cannot enter or pass through another tank.
  - **Shoot**: a tank within range loses 1 HP. You can shoot each tank only once per turn.
  - **Trade**: a tank within range gains 1 AP.
  - **Increase range**: +1 shooting range.
- Range is counted in steps (so it is a diamond, as the tinted areas on the board show), not as a square.
- A tank at 0 HP is out. The last tank standing wins. Once committed, a turn cannot be taken back.
- Placements (1st, 2nd, ...) only appear once tanks are eliminated: the first tank out is last, and so on.
  Living tanks are not ranked; the winner shows 1st when the game ends.

## Files

| File | What it is |
| --- | --- |
| `index.html` | Page shell, lobby and styles |
| `rules.js` | Rules engine (pure functions, no DOM or network) |
| `rules.test.js` | Rules unit tests: `node rules.test.js` |
| `ui.js` | Draws the game as one SVG laid out like the original test board |
| `art.js` | Tank, star and arrow path data copied from `Copy of Tank Map.svg` |
| `game.js` | Lobby, Ably sync and input handling |
| `replay.js` | Replay codes and the list of past games (no DOM) |
| `replay.test.js` | Replay tests: `node replay.test.js` |
| `viewer.js` | The replay screen (`index.html?replay`) |
| `ably.min.js` | Ably browser SDK (`@ably/pubsub-device`), vendored |
| `config.js` | Your Ably key (git-ignored, see `config.example.js`) |

## Playing over days or weeks

Take your turn whenever you like; nobody has to be online together. Ably keeps the newest game state for
you, and anyone opening the room link later gets the game back. A returning player is put back in their
seat automatically if they type the same name they used before, otherwise a "Which player are you?" box
lets them pick their tank (or just watch).

**One-time setup in the Ably dashboard** (without it the game still works, but only while someone is
online or for a couple of minutes afterwards):

1. Open your app in the Ably dashboard, then **Settings** and **Channel rules**.
2. Add a rule with the match expression `tank:*` and tick **Persist last message**. Save.
   (It must be `tank:*`, not just `tank`: a plain `tank` rule only matches a channel named exactly `tank`, not `tank:ROOM`.)

(The game's channels are named `tank:ROOM` and `tank-live:ROOM`.)
3. Under the plan's persistence settings, set **Persist last** to the longest duration (up to 365 days, available
   on every plan including free). Leave **Persist all** off: the game does not need it.

The game only ever relies on the *last* message. Every committed turn publishes the complete game state (board,
tanks, HP, range, AP, whose turn, who has already been shot this turn, seats, colours, game number), so a
player returning after any gap, even long after "Persist all" history has expired, gets everything needed to
carry on, including the log.

## How the networking works

After each action, the player whose turn it is applies it locally with `rules.js` and publishes the
full new game state. Everyone else adopts the newest snapshot. There are two Ably channels per room:

- `tank:ROOM` carries only game states. With the rule above, Ably stores the newest one, and every page
  attaches with `rewind=1` to receive it.
- `tank-live:ROOM` carries who is online (presence) and "sync" requests. Nothing on it is stored. While
  someone is online they also answer a joining page with their copy of the game.

Players are not authenticated: the clients are trusted, which is fine for a test but not for a
competitive game.

## Deploying (GitHub Pages)

The repo has no key in it (`config.js` is git-ignored), so the hosted site asks for one.

1. Push to GitHub, then **Settings, Pages**: source "Deploy from a branch", branch `main`, folder `/ (root)`.
   Free GitHub accounts need a public repository for Pages. The site is at
   `https://<your-user>.github.io/<repo>/`.
2. The first time anyone opens the site, the lobby asks for the Ably key. They paste it once and the browser
   remembers it (a wrong key is dropped and they are asked again).
3. Optionally, to save people pasting it, you can build a link yourself by adding `#key=YOUR_KEY` to the end
   of the site address. Opening it saves the key in that browser and then removes it from the address bar.
   The part after `#` is never sent to a server. Only send such a link to people you trust. The game's
   **Copy invite link** button never contains the key.

Locally, keep your key in `config.js` (copy `config.example.js`); it is only used on your machine.

The key is readable by anyone who has it, so restrict it in the Ably dashboard to publish, subscribe and
presence on the `tank:*` and `tank-live:*` channels, and rotate it if it leaks. Netlify or Cloudflare Pages
work the same way.
