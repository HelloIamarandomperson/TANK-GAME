# Tank Tactics (v2.5)

A 2 to 8 player online strategy game based on
[Tank Tactics on Ludii](https://ludii.games/details.php?keyword=Tank%20Tactics). It runs in the
browser as static files; players only exchange small game-state messages through
[Ably](https://ably.com) (free tier).

## Play

1. Copy `config.example.js` to `config.js` and paste in your Ably API key.
2. Open `index.html` (double-click, or serve the folder with any static server).
3. Enter a name. Send the page's link (it contains `?room=XXXXX`) to the other players.
4. The first player in the room is the host. Press **Start game** once everyone is in (2 to 8 players).
   The lobby is saved, so it can fill up over a day: closing the page keeps your seat, tank and host role, and
   typing the same name when you come back takes them again (if more than one away seat has that name, you
   pick which is yours, or ask for a new seat). Only the host can start the game, or press **Play again** after
   it, and nobody else becomes host: while the host is away everyone waits, and if they never come back you need a
   new room. **Leave lobby** gives up your seat (a host who takes a seat again is still the host), and the host can
   **Remove** a seat. The first 8 seats play; anyone after them watches until a seat frees up. (This needs the Ably channel rule in "Playing over
   days or weeks", or the saved lobby only lasts a couple of minutes once everyone has gone.)

Extra things:
- `index.html?local` plays four players hot-seat on one screen, with no network (`?local&players=8&size=15`
  tries other set-ups).
- Open each extra player in a **new tab**, not "Duplicate tab" (a duplicate shares the same player id).
- Refreshing a tab keeps your seat. Anyone who joins after the game has started watches as a spectator.
- **Show or hide ranges**: click a player's name in the table for all their tanks, or one tank, in the table or on
  the board, for just that one. **Ranges** (left of the table) hides or shows them all. The diamond beside a tank's
  range is filled while it shows and crossed out while it is hidden. On the board, a tank you click while Move, Shoot
  or Give is picked, or while you are placing your tanks, still counts for that instead. This is only on your own
  screen, and a reload keeps it for that game; a new game starts with every range showing.
- **Dark mode**: the switch is at the top left of the game, and in the lobby and the replay list. It only changes your
  own screen, and this browser remembers it. Tanks keep their colours; range lines get a lighter shade so dark
  colours still show, and black stars get a light outline.
- **Copying text**: drag over the words on the game screen (names, HP, coordinates, the rules) to highlight and copy
  them, or press and hold on a phone. The moves menu is left out, so it never gets in the way of a turn. The log can
  be copied as before, and one highlight never covers both.
- **Click a log line** to look back: the board shows how things stood just after that action, with arrows and marks
  for it (for a range increase, a checkerboard on the newly gained squares). Click the line again, press **Back to now**
  or Esc to return. This is only on your own screen.
- **Copy replay** (top right of the log) puts the game so far on your clipboard as a short piece of text (it starts `TTR1:`). Send it to
  anyone; they open the site, choose **Past games and replays** and paste it. No key or room is needed. A replay
  steps through the log with **Next** (or the arrow keys), or by clicking any line. It holds player names, colours
  and moves, never the Ably key.
  A replay records the game's version: after a rule change old replays still play by their old rules, and a
  replay or room from a newer version asks you to refresh the page. Version 1 games (one tank each) still open,
  play on and replay as before; new games, including Play again, are version 2.5 (stored as
  version 4; a version 3 game, where each player places all 3 tanks at once, also plays on as it was).
- **Past games** (also under `index.html?replay`) lists the newest 30 games this browser has played or watched,
  to replay or copy later. The list is kept in the browser only, so clearing site data removes it.
- **Premoves** (like in online chess): while you wait, set the next turn of any of your tanks in the panel under the
  log, see "Premoves" below.
- Nobody can skip another player: the game waits until the player whose turn it is commits.
- The **Log** on the right lists every action of the game in order (scroll to look back), in notation: squares are
  named like chess (letters across, numbers from the bottom), and Bob #1 is Bob's first tank.
  `M d4-d6` move (several in a row join up: `M d4-d6-f6`), `S Bob #1` shoot, `G Bob #2` give 1 star (a blue ★
  follows if it arrived as a blue star), `R +1` range raised by 1, `D e5` detonated (and which tanks it hit),
  `X e5` destroyed, `P a1` tank placed, `pass` committed without acting, `Win` won the game, `Draw` nobody left. A move also says
  when it takes the tank into another player's range or into the grey area.
- **Turn alerts** (left of the table) asks the browser for permission and then shows a notification when it
  becomes your turn while the game's tab is in the background. It only works while the tab is open: alerts
  with the page closed would need a push server. Phones may pause a background tab, which stops alerts too.
- **Discord pings**: in Discord, open a channel's settings, **Integrations**, **Webhooks**, make one and copy its
  link. Paste it into the lobby before pressing Start, or later with **Discord pings** (left of the table). The
  browser that commits a turn then posts whose turn is next, by name (no @mention), and the result at the end.
  The link is saved in the game, so the people in the room can get at it; delete the webhook if it leaks. It is
  never part of a replay code. Your browser remembers the last link you entered and fills it in for the games
  you start; empty the lobby box for a game without pings.
- Games can run for days or weeks, see "Playing over days or weeks" below.

## Rules as implemented

Version 2.5: 2 to 8 players. **Be the last player with a tank.**

### The board

- The edges wrap round: going off one side brings you in on the other, for movement, range and detonations.
- The host picks the size in the lobby, 7 x 7 to 20 x 20. Recommended: 7 x 7 for two players, 2 more for
  each extra player (19 x 19 for eight).
- The grey centre is 3 x 3 on an odd size and 2 x 2 on an even one. It is gone after round 8.
- **View** (above the board) switches between the normal board and one with your tanks in the middle.

### Setup

- Each player has **3 tanks**, #1, #2 and #3. Each starts with 3 HP, a shooting range of 2 and its own stars.
- Players place their tanks first, one tank per turn, on any empty square outside the grey centre, even right
  beside an opponent. The first round's order is drawn at random, and the rest follows a **hydra draft**, so that
  going first or last evens out: with four players, A B C D, then D C B A, then D C B A.
  (The full hydra cycle is a snake, a reverse snake, inside out, outside in. Three tanks use the first three rounds;
  the order works for any number of tanks and players.
  It comes from Matt Parker's Stand-up Maths, [written up here](https://gametek.substack.com/p/hail-hydra).)
- The turn order is drawn at random too, and shown only once every tank is down.

### Turns

- One tank at a time: everyone's #1 in player order, then everyone's #2, then #3, then repeat.
- At the start of its turn a tank gets **1 star**, or **2** if it stands in the grey centre.
- Your actions are a draft that only you see. **Undo** and **Redo** freely (Ctrl+Z / Ctrl+Y).
- Press **Commit** to end the turn. A committed turn cannot be taken back.
- Commit with no actions to pass. Unused stars carry over.
- The turn never ends on its own. Closing the page before you commit discards the draft.

### Premoves

While someone else is playing, you can set each of your tanks' next turn. It plays by itself when that turn comes.

- Plan it with the normal buttons, or leave it empty to pass, then press **Set premove**. You can change or cancel it
  until it plays. It is drawn faintly on your own board, and nobody else sees it.
- It plays as a whole or not at all. It is called off, and the game waits for you, if:
  - any of your tanks was hit since you set it;
  - a tank it would shoot or blast is not on the same square any more, or a blast would now hit another tank;
  - any part of it is no longer allowed, such as a square that has been taken.
- A premove to **pass** also plays while your page is closed. Any other stays in your browser, so nobody can find it and
  dodge, and plays only while your page is open. If you come back after the turn has come, it is there as a draft.
- Not in a one-screen (`?local`) game, or in version 1 games.

### Actions

Each costs 1 star unless marked free.

- **Move**: 1 or 2 steps up, down, left or right (you can turn between steps). You cannot enter or pass
  through a tank.
- **Shoot**: an opponent's tank in range loses 1 HP. A tank can shoot each target once per turn; your other
  tanks can shoot it too. You cannot shoot your own tanks.
- **Give**: hand 1 star to any opponent's tank, at any distance, or to another of your own tanks if it is in range.
- **Increase range**: +1 range for this tank.
- **Detonate** (free): this tank is destroyed, and every tank directly up, down, left or right of it loses
  1 HP, yours included. All tanks destroyed by the blast die at once.
  Committing a turn with a Detonate in it asks you to confirm first.

### Stars

- **Black stars**: a tank holds at most 6. They are always spent first.
- **Blue stars**: only come from Give. No limit, and they don't count towards the 6.
- What a given star becomes:

  | Star given | To an opponent | To your own tank |
  | --- | --- | --- |
  | Black | blue | black (not allowed if it already has 6) |
  | Blue | blue | blue |

### Range

Range counts steps, so it covers a diamond (the tinted area on the board), not a square.

### Losing and winning

- A tank at 0 HP is out and its turns are skipped. You are out when all your tanks are.
- Placings follow the order players went out: first out is last. Players knocked out by the same blast tie.
- If one blast destroys every remaining tank, the game is a draw.

### Reading the board

The table at the top left has a row per player and a column per tank, showing its stars, HP and range. The
cell of the tank whose turn it is takes its player's colour. #2 tanks have their own shape (hexagon hull, big
round turret), and so do #3 tanks (square hull, pentagon turret, pointed gun). The table and the #2 shape
follow `Tanks.svg`, and the #3 shape follows `Untitled_drawing.svg`. `Spare_tank.svg`
is an unused shape kept for a possible 4th tank.

### Tank designs

Pick one of the four original colours, or **Any colour**: a colour wheel, with the other players' colours marked
on it inside circles you can't pick in, a darker / lighter slider, and a box to type a hex colour. A ready-made
colour is greyed out while another player has it or one too close to it. The darker and lighter parts of the tank are worked out from your colour. The design is remembered by your browser.

### Older versions

Version 2 games keep their 13 x 13 board with solid edges, up to 4 players, tanks starting beside the
corners and giving only in range. Version 1 games keep version 1: one tank per player starting on the corner itself, no star limit, no blue stars
and no Detonate.

## Files

| File | What it is |
| --- | --- |
| `index.html` | Page shell, lobby and styles |
| `rules.js` | Rules engine (pure functions, no DOM or network) |
| `rules.test.js` | Rules unit tests: `node rules.test.js` |
| `premove.js` | Premoves: planning, checking and playing them, and the shared passes (no DOM or network) |
| `premove.test.js` | Premove tests: `node premove.test.js` |
| `designs.js` | Tank colours and custom designs (no DOM) |
| `designs.test.js` | Design tests: `node designs.test.js` |
| `ui.js` | Draws the game as one SVG laid out like the original test board |
| `art.js` | Tank, star and arrow path data copied from `Copy of Tank Map.svg` |
| `game.js` | Lobby, Ably sync and input handling |
| `replay.js` | Replay codes and the list of past games (no DOM) |
| `replay.test.js` | Replay tests: `node replay.test.js` |
| `lobby.js` | The saved lobby: seats, tanks and host before a game starts (no DOM) |
| `lobby.test.js` | Lobby tests: `node lobby.test.js` |
| `viewer.js` | The replay screen (`index.html?replay`) |
| `discord.js` | Posts turn pings to a Discord channel webhook (no DOM) |
| `discord.test.js` | Discord ping tests: `node discord.test.js` |
| `sw.js` | A service worker that only lets phones show turn alerts (it caches nothing) |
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

(The game's channels are named `tank:ROOM`, `tank:ROOM-plans` and `tank-live:ROOM`.)
3. Under the plan's persistence settings, set **Persist last** to the longest duration (up to 365 days, available
   on every plan including free). Leave **Persist all** off: the game does not need it.

The game only ever relies on the *last* message. Every committed turn publishes the complete game state (board,
tanks, HP, range, AP, whose turn, who has already been shot this turn, seats, colours, game number), so a
player returning after any gap, even long after "Persist all" history has expired, gets everything needed to
carry on, including the log.

## How the networking works

After each action, the player whose turn it is applies it locally with `rules.js` and publishes the
full new game state. Everyone else adopts the newest snapshot. There are three Ably channels per room:

- `tank:ROOM` carries game states, and before a game starts the saved lobby (`lobby.js`). With the rule above,
  Ably stores the newest message, and every page attaches with `rewind=1` to receive it. Each page merges the
  lobby seat by seat (newest change wins) and sends back anything the stored copy is missing.
- `tank:ROOM-plans` carries premoves to pass, stored the same way. Whoever commits the turn before one plays it
  along with their own, so the room gets one new state. It is not shown to other players, but it is in the page's data.
- `tank-live:ROOM` carries who is online (presence) and "sync" requests. Nothing on it is stored. While
  someone is online they also answer a joining page with their copy of the game.

Players are not authenticated: the clients are trusted, which is fine for a test but not for a
competitive game.

## Deploying (GitHub Pages)

The repo has no key in it (`config.js` is git-ignored), so the hosted site asks for one.

1. In **Settings, Pages**, set the source to **GitHub Actions**. Free GitHub accounts need a public repository
   for Pages. Each change to `main` then runs the tests and, if they pass, publishes the site at
   `https://<your-user>.github.io/<repo>/` (see `.github/workflows/main.yml`). To publish by hand, open the
   **Actions** tab, pick **Test and publish the game** and press **Run workflow**.
2. The first time anyone opens the site, the lobby asks for the Ably key. They paste it once and the browser
   remembers it (a wrong key is dropped and they are asked again).
3. Optionally, to save people pasting it, you can build a link yourself by adding `#key=YOUR_KEY` to the end
   of the site address. Opening it saves the key in that browser and then removes it from the address bar.
   The part after `#` is never sent to a server. Only send such a link to people you trust. The game's
   **Copy invite link** button never contains the key.

Locally, keep your key in `config.js` (copy `config.example.js`); it is only used on your machine.

GitHub Pages lets browsers keep files for up to 10 minutes. The script tags in `index.html` end in `?v=` and a
number: change that number with each release, so a browser fetches all the new files together instead of mixing
new ones with cached old ones (an old and a new page in the same lobby can't see each other's tank picks; the
lobby warns about it).

The key is readable by anyone who has it, so restrict it in the Ably dashboard to publish, subscribe and
presence on the `tank:*` and `tank-live:*` channels, and rotate it if it leaks. Netlify or Cloudflare Pages
work the same way.

## Android app (beta)

The app in `android/` is a join screen in front of the live website, so it always matches the web version.
Type a room code, paste or share an invite link, or tap a recent room. Your name, key, webhook and past
games are saved on the phone, separately from your browser.

**Turn alerts** (on the app's first screen) also work with the app closed: about every 15 minutes the phone
reads the saved game of each recent room and notifies you if it has become your turn. Alerts can be later
than that when Android is saving battery, and force-stopping the app ends them until you open it again.

Build it with `sh android/build.sh`, which writes `android/out/tank-tactics.apk`. Keep
`android/signing.keystore` (not in git): updates must be signed with the same key.
