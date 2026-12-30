// Tank Tactics rules engine (versions 1 to 4; 3 and 4 are "v2.5" on screen). Pure functions, no DOM and no network, so it can
// be unit tested with `node rules.test.js` and shared by every client.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Rules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const BOARD = 13;            // 13 x 13 grid
  const MAX_HP = 3;
  const START_RANGE = 2;
  const MOVE_STEPS = 2;        // one move action = one or two adjacent steps
  const GREY_MIN = 5;          // grey zone = centre 3x3 (columns/rows 5..7)
  const GREY_MAX = 7;
  const COLORS = ['yellow', 'purple', 'blue', 'green'];
  const MORE_COLORS = ['red', 'orange', 'pink', 'teal'];     // players 5 to 8 (version 3)
  // Spawn cells by turn order: the four corner squares, clockwise from the top-left.
  // (A tank's colour is the player's own choice and has no effect on where it starts.)
  const SPAWNS = [[0, 0], [12, 0], [12, 12], [0, 12]];
  // Version 2: each player's two tanks start on the two squares beside their corner (first, second clockwise).
  const SPAWNS2 = [[[0, 1], [1, 0]], [[11, 0], [12, 1]], [[12, 11], [11, 12]], [[1, 12], [0, 11]]];
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];   // adjacent = orthogonal

  const NO_AP = 'You have no action points left.';

  // ---- versions ----
  // Every game, and so every replay code, records the version it was made with and keeps it for its whole life,
  // so a log is always read with the rules that wrote it. When a change would alter how a log is written or
  // replayed (AP, costs, damage, a new kind of action, the board, the shape of a replay code...):
  //   1. add 1 to VERSION and give RULESETS a new entry, leaving the older entries exactly as they are;
  //   2. wherever behaviour differs, choose by the game's version (rulesOf), in apply, rewind, replay.js and ui.js;
  //   3. keep the old version 1 replay in replay.test.js passing, and add one for the new version.
  const VERSION = 4;                          // what new games are started with
  const RULESETS = {
    // turnAp / greyAp: stars gained at the start of a turn, normally and in the grey zone. tanks: per player.
    // maxBlack: the most black stars one tank can hold. detonate: whether tanks can blow themselves up.
    1: { turnAp: 1, greyAp: 2, tanks: 1 },
    2: { turnAp: 1, greyAp: 2, tanks: 2, maxBlack: 6, detonate: true },
    // torus: the board wraps round both ways, and its size is chosen per game. place: players put their own
    // tanks down first. greyRounds: the grey zone is gone after this round. farGive: stars can be given to
    // an opponent at any distance.
    3: { turnAp: 1, greyAp: 2, tanks: 3, maxBlack: 6, detonate: true, seats: 8, torus: true, place: true, greyRounds: 8, farGive: true },
    // hydra: tanks are put down one at a time, in the order of a hydra draft (hydraOrder), not all at once.
    // The order, the replays and the screen follow `tanks`, whatever it is. To change it, add a new version.
    4: { turnAp: 1, greyAp: 2, tanks: 3, maxBlack: 6, detonate: true, seats: 8, torus: true, place: true, hydra: true, greyRounds: 8, farGive: true }
  };
  const MIN_SIZE = 7, MAX_SIZE = 20;
  const NEWER = 'This needs a newer version of the game. Refresh the page.';

  const key = (x, y) => x + ',' + y;
  const inBounds = (x, y, n = BOARD) => x >= 0 && y >= 0 && x < n && y < n;
  const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);   // range is a diamond
  const inGrey = (x, y) => x >= GREY_MIN && x <= GREY_MAX && y >= GREY_MIN && y <= GREY_MAX;
  const clone = s => JSON.parse(JSON.stringify(s));
  const byId = (s, id) => s.players.find(p => p.id === id);
  const versionOf = s => s.v || 1;            // games from before versions were recorded are version 1
  const rulesOf = s => RULESETS[versionOf(s)];
  const ownerOf = p => p.owner || p.id;       // whose tank it is (in version 1 a player is one tank)
  const starsOf = p => p.ap + (p.blue || 0);  // everything a tank can spend
  const fail = error => ({ ok: false, error });

  // ---- the board ----
  const sizeOf = s => s.size || BOARD;
  // the shortest way from a to b along one side of a board that wraps: -n/2 to n/2
  const across = (d, n) => ((d + Math.floor(n / 2)) % n + n) % n - Math.floor(n / 2);
  // how far apart two squares are, going round the edges if that is shorter and the board wraps
  function gap(s, a, b) {
    if (!rulesOf(s).torus) return dist(a, b);
    const n = sizeOf(s);
    return Math.abs(across(b.x - a.x, n)) + Math.abs(across(b.y - a.y, n));
  }
  // The grey zone as { min, max } columns and rows, or null once it has gone. Always exactly centred:
  // 3x3 on a board with an odd size, 2x2 on an even one.
  function greyZone(s) {
    if (s.round > (rulesOf(s).greyRounds || Infinity)) return null;
    const n = sizeOf(s), w = n % 2 ? 3 : 2, min = (n - w) / 2;
    return { min, max: min + w - 1 };
  }
  function isGrey(s, x, y) {
    const z = greyZone(s);
    return !!z && x >= z.min && x <= z.max && y >= z.min && y <= z.max;
  }
  const turnAp = (s, p) => (isGrey(s, p.x, p.y) ? rulesOf(s).greyAp : rulesOf(s).turnAp);
  const defaultSize = players => Math.min(MAX_SIZE, Math.max(MIN_SIZE, 2 * players + 3));   // 2 players: 7, then 2 more each

  // Turret angle in degrees for the tank art (0 = barrel pointing down the screen).
  // A gun starts aimed at the centre of the board, and only shooting turns it.
  function facingTo(dx, dy) {
    return Math.round(Math.atan2(-dx, dy) * 180 / Math.PI);
  }

  // In version 1 a player is one tank. In version 2 `players` holds every tank, all first tanks then all second
  // tanks, so that going round the list is the turn order; `owner` says whose it is.
  // From version 3 the roster is still in turn order, and options = { size, placeOrder }: the board size and the
  // order (player ids) in which tanks are put down. The turn order is not shown until they all are.
  // From version 4 the state's placeOrder names whoever places each single tank, so every player is in it once per tank.
  function createGame(roster, startedAt, version = VERSION, options = {}) {
    if (!roster || roster.length < 2) throw new Error('Need at least 2 players');
    const rules = RULESETS[version], seats = roster.slice(0, rules.seats || 4), players = [];
    for (let t = 0; t < rules.tanks; t++) {
      seats.forEach((r, i) => {
        const [x, y] = rules.place ? [null, null] : rules.tanks === 1 ? SPAWNS[i] : SPAWNS2[i][t];
        const tank = {
          id: r.id, name: r.name, color: r.color || COLORS[i] || MORE_COLORS[i - 4],
          x, y, hp: MAX_HP, range: START_RANGE, ap: 0,
          alive: true, diedAt: 0, facing: rules.place ? 0 : facingTo(6 - x, 6 - y)
        };
        if (version > 1) Object.assign(tank, { id: r.id + '/' + (t + 1), owner: r.id, num: t + 1, blue: 0 });
        players.push(tank);
      });
    }
    const s = {
      v: version, startedAt: startedAt || Date.now(), seq: 0, phase: 'playing',
      round: 1, turn: 0, players, shot: [], deaths: 0, winner: null, ev: [], history: []
    };
    if (!rules.place) { startTurn(s); return s; }
    const size = options.size || defaultSize(seats.length);
    if (!(size >= MIN_SIZE && size <= MAX_SIZE && size === Math.floor(size))) throw new Error('The board must be 7 to 20 squares across');
    const drawn = [...new Set(options.placeOrder || seats.map(r => r.id))];     // each player once, as drawn
    return Object.assign(s, { size, placeOrder: rules.hydra ? hydraOrder(drawn, rules.tanks) : drawn, placing: 0, phase: 'placing' });
  }

  // ---- putting tanks down (from version 3) ----
  // The hydra draft, from Matt Parker's Stand-up Maths: a simpler Thue-Morse order. For ABCD the rounds are
  //   snake ABCD DCBA, reverse snake DCBA ABCD, inside out CBDA, outside in ADBC, then the same again.
  // Written up at https://gametek.substack.com/p/hail-hydra. ids = the drawn order; returns who picks each time.
  function hydraOrder(ids, rounds) {
    const back = ids.slice().reverse();
    const outsideIn = ids.map((_, i) => (i % 2 ? back : ids)[Math.floor(i / 2)]), insideOut = outsideIn.slice().reverse();
    const cycle = [ids, back, back, ids, insideOut, outsideIn], order = [];
    for (let r = 0; r < rounds; r++) order.push(...cycle[r % cycle.length]);
    return order;
  }
  const placeCount = s => (rulesOf(s).hydra ? 1 : rulesOf(s).tanks);       // how many tanks go down in one turn
  const placerOf = s => (s.phase === 'placing' ? s.placeOrder[s.placing] : null);

  // The squares a tank may be put on: empty and not grey, right beside an opponent's is fine.
  // taken = squares already picked this turn.
  function placeTargets(s, taken = []) {
    const n = sizeOf(s), used = new Set(taken.map(c => key(c.x, c.y)));
    for (const p of s.players) if (p.x !== null) used.add(key(p.x, p.y));
    const free = [];
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (!used.has(key(x, y)) && !isGrey(s, x, y)) free.push({ x, y });
      }
    }
    return free;
  }

  // One player's placement turn: their next tank, or in version 3 all their tanks at once. action: { by: player id, type: 'place', cells: [{x, y}] }
  function place(s, action) {
    if (action.type !== 'place') return fail('Tanks are still being placed.');
    if (action.by !== placerOf(s)) return fail('It is not your turn.');
    const n = clone(s), cells = action.cells || [];
    const mine = n.players.filter(p => ownerOf(p) === action.by && p.x === null).slice(0, placeCount(s));
    if (cells.length !== mine.length) return fail(mine.length > 1 ? 'Place all your tanks.' : 'Place one tank.');
    const taken = [];
    for (const c of cells) {
      if (!placeTargets(s, taken).some(t => t.x === c.x && t.y === c.y)) return fail('You cannot put a tank there.');
      taken.push(c);
    }
    const centre = (n.size - 1) / 2;
    mine.forEach((p, i) => Object.assign(p, { x: cells[i].x, y: cells[i].y, facing: facingTo(centre - cells[i].x, centre - cells[i].y) }));
    const entry = [0, 'o', n.players.indexOf(mine[0])];
    for (const c of cells) entry.push(c.x, c.y);
    n.history.push(entry);
    const ev = [{ t: 'place', id: action.by }];
    if (++n.placing === n.placeOrder.length) {
      n.phase = 'playing';
      startTurn(n);
      ev.push({ t: 'turn', id: n.players[n.turn].id, round: n.round });
    }
    n.seq++;
    n.ev = ev;
    return { ok: true, state: n, events: ev };
  }

  // Start of a turn: gain stars, more when standing in the grey zone, up to the black star limit.
  function startTurn(s) {
    const p = s.players[s.turn];
    p.ap = Math.min(rulesOf(s).maxBlack || Infinity, p.ap + turnAp(s, p));
    s.shot = [];
  }

  function endTurn(s, ev) {
    const n = s.players.length;
    let i = s.turn;
    for (let k = 0; k < n; k++) {
      i = (i + 1) % n;
      if (s.players[i].alive) break;
    }
    if (i <= s.turn) s.round++;          // wrapped round the list: new round
    s.turn = i;
    startTurn(s);
    ev.push({ t: 'turn', id: s.players[i].id, round: s.round });
  }

  function occupied(s, exceptId) {
    const m = new Map();
    for (const p of s.players) if (p.alive && p.id !== exceptId) m.set(key(p.x, p.y), p);
    return m;
  }

  // Cells the tank can reach with one move action: 1 or 2 steps, never through a tank.
  function moveTargets(s, id) {
    const me = byId(s, id);
    if (!me || !me.alive) return [];
    const occ = occupied(s, id), size = sizeOf(s), torus = rulesOf(s).torus;
    const seen = new Set([key(me.x, me.y)]);
    let frontier = [[me.x, me.y]];
    const out = [];
    for (let step = 1; step <= MOVE_STEPS; step++) {
      const next = [];
      for (const [x, y] of frontier) {
        for (const [dx, dy] of DIRS) {
          const nx = torus ? (x + dx + size) % size : x + dx, ny = torus ? (y + dy + size) % size : y + dy, k = key(nx, ny);
          if (!inBounds(nx, ny, size) || seen.has(k) || occ.has(k)) continue;
          seen.add(k);
          next.push([nx, ny]);
          out.push({ x: nx, y: ny, steps: step, px: x, py: y });
        }
      }
      frontier = next;
    }
    return out;
  }

  // Living tanks other than `id` within that tank's range.
  function inRange(s, id) {
    const me = byId(s, id);
    if (!me || !me.alive) return [];
    return s.players.filter(p => p.alive && p.id !== id && gap(s, me, p) <= me.range);
  }

  // Tanks in range that `id` may shoot: never the same player's other tank.
  function shootTargets(s, id) {
    const me = byId(s, id);
    return inRange(s, id).filter(t => ownerOf(t) !== ownerOf(me));
  }

  // Tanks that `id` may give a star to (before the limit on black stars).
  function giveTargets(s, id) {
    const me = byId(s, id);
    if (!me || !me.alive) return [];
    if (!rulesOf(s).farGive) return inRange(s, id);
    return s.players.filter(p => p.alive && p.id !== id && (ownerOf(p) !== ownerOf(me) || gap(s, me, p) <= me.range));
  }

  // The log of the whole game, kept in the state so everyone (also someone returning weeks later) has it.
  // Each entry is small, [round, kind, seat, ...], because the state is sent as one message:
  //   'm' moved ([x, y, x, y, ...] the squares visited, then only if it applies: seats whose range it
  //       moved into, 1 if it moved into the grey area). Back-to-back moves in a turn are one entry.
  //   's' shot (target seat, x, y)   't' gave 1 AP (target seat, x, y)   'r' range (new range)
  //   'k' destroyed (x, y)   'w' won   'p' passed (committed without acting)
  // Version 2 adds: 't' ends with 1 if a blue star arrived; 'd' detonated (x, y, seats damaged); 'z' a draw.
  // Version 3 adds, in round 0: 'o' put tanks down (seat of the first tank, then x, y for each tank).
  // Version 4: each 'o' is one tank (its seat, x, y).
  const LOG_LIMIT = 1000;               // oldest entries are dropped beyond this

  function record(s, ev, action, round, turn) {
    const log = s.history || (s.history = []);
    const seat = id => s.players.findIndex(p => p.id === id);
    for (const e of ev) {
      if (e.t === 'move') {
        // a move straight after another by the same tank extends that line: a1-c1-c3
        const prev = log[log.length - 1];
        const chain = prev && prev[0] === round && prev[1] === 'm' && prev[2] === seat(e.id);
        const path = (chain ? prev[3] : [e.from.x, e.from.y]).concat(e.to.x, e.to.y);
        const start = { x: path[0], y: path[1] };
        // ranges it started outside and ends inside (nobody else moved meanwhile, so s is still right)
        const into = [];
        const mover = byId(s, e.id);
        s.players.forEach((p, i) => {
          if (p.alive && ownerOf(p) !== ownerOf(mover) && gap(s, p, start) > p.range && gap(s, p, e.to) <= p.range) into.push(i);
        });
        const grey = !isGrey(s, start.x, start.y) && isGrey(s, e.to.x, e.to.y) ? 1 : 0;
        const entry = [round, 'm', seat(e.id), path];
        if (into.length || grey) entry.push(into, grey);
        if (chain) log[log.length - 1] = entry;
        else log.push(entry);
      }
      else if (e.t === 'shoot') log.push([round, 's', seat(e.from), seat(e.to), e.x, e.y]);
      else if (e.t === 'trade') log.push([round, 't', seat(e.from), seat(e.to), e.x, e.y].concat(e.blue === undefined ? [] : e.blue));
      else if (e.t === 'detonate') log.push([round, 'd', seat(e.id), e.x, e.y, e.hit.map(seat)]);
      else if (e.t === 'range') log.push([round, 'r', seat(e.id), e.range]);
      else if (e.t === 'kill') log.push([round, 'k', seat(e.id), e.x, e.y]);
      else if (e.t === 'win') log.push([round, 'w', s.players.findIndex(p => p.alive && ownerOf(p) === e.id)]);
      else if (e.t === 'draw') log.push([round, 'z', turn]);
    }
    if (action.type === 'end' && action.pass) log.push([round, 'p', turn]);
    if (action.type === 'end' && log.length > LOG_LIMIT) {
      if (versionOf(s) === 1) {
        log.splice(0, log.length - LOG_LIMIT);
        while (log[0] && log[0][1] === 'k') log.shift();    // never start on a 'k' whose shot has been dropped
      } else {
        // version 2 replays forwards, so keep the board as it was where the log now starts
        let cut = momentEnd(log, log.length - LOG_LIMIT - 1) + 1;
        while (log[cut] && log[cut][1] === 'o') cut++;       // never split the placing of the tanks
        s.base = snapshot(replayOn(startOf(s), log.slice(0, cut)));
        log.splice(0, cut);
      }
    }
  }

  // Black stars are always spent first. Returns true if it took a blue one.
  function spend(p) {
    if (p.ap > 0) { p.ap--; return false; }
    p.blue--;
    return true;
  }

  // Destroy these tanks at the same moment (so they share a ranking), then see whether the game is over.
  function destroy(s, tanks, ev) {
    if (!tanks.length) return;
    const moment = ++s.deaths;
    for (const t of tanks) {
      t.alive = false;
      t.hp = 0;
      t.diedAt = moment;
      ev.push({ t: 'kill', id: t.id, x: t.x, y: t.y });
    }
    const left = [...new Set(s.players.filter(p => p.alive).map(ownerOf))];
    if (left.length > 1) return;
    s.phase = 'over';
    s.winner = left[0] || null;              // nobody left: a draw
    ev.push(left.length ? { t: 'win', id: s.winner } : { t: 'draw' });
  }

  // action: { by, type: 'move'|'shoot'|'trade'|'range'|'detonate'|'end', to?, target?, pass? }
  function apply(s, action) {
    const rules = rulesOf(s);
    if (!rules) return fail(NEWER);
    if (s.phase === 'placing') return place(s, action);
    if (s.phase !== 'playing') return fail('The game is over.');
    if (action.by !== s.players[s.turn].id) return fail('It is not your turn.');
    const n = clone(s);
    const me = n.players[n.turn];
    const ev = [];
    const stars = me.ap + (me.blue || 0);

    if (action.type === 'end') {
      endTurn(n, ev);
    } else if (!me.alive) {
      return fail('That tank has been destroyed.');
    } else if (action.type === 'move') {
      if (stars < 1) return fail(NO_AP);
      const to = action.to || {};
      const t = moveTargets(n, me.id).find(c => c.x === to.x && c.y === to.y);
      if (!t) return fail('You cannot move there.');
      spend(me);                              // moving never turns the gun
      ev.push({ t: 'move', id: me.id, from: { x: me.x, y: me.y }, to: { x: t.x, y: t.y } });
      me.x = t.x; me.y = t.y;
    } else if (action.type === 'shoot' || action.type === 'trade') {
      if (stars < 1) return fail(NO_AP);
      const t = byId(n, action.target);
      if (!t || t.id === me.id || !t.alive) return fail('Pick another living tank.');
      const anywhere = action.type === 'trade' && rules.farGive && ownerOf(t) !== ownerOf(me);
      if (!anywhere && gap(n, me, t) > me.range) return fail('That tank is out of range.');
      if (action.type === 'shoot' && ownerOf(t) === ownerOf(me)) return fail('You cannot shoot your own tank.');
      if (action.type === 'trade') {
        const problem = tradeProblem(n, me, t);
        if (problem) return fail(problem);
        const gaveBlue = spend(me);
        const event = { t: 'trade', from: me.id, to: t.id, x: t.x, y: t.y };
        if (!rules.maxBlack) t.ap++;
        // blue stays blue; black stays black between your own tanks and turns blue going to an opponent
        else if (!gaveBlue && ownerOf(t) === ownerOf(me)) { t.ap++; event.blue = 0; }
        else { t.blue++; event.blue = 1; }
        ev.push(event);
      } else {
        if (n.shot.includes(t.id)) return fail('You already shot that tank this turn.');
        spend(me);
        n.shot.push(t.id);
        const dx = t.x - me.x, dy = t.y - me.y;         // the gun points at what it last shot, the short way
        me.facing = rules.torus ? facingTo(across(dx, sizeOf(n)), across(dy, sizeOf(n))) : facingTo(dx, dy);
        t.hp--;
        const killed = t.hp <= 0;
        ev.push({ t: 'shoot', from: me.id, to: t.id, x: t.x, y: t.y, hp: t.hp, killed });
        if (killed) destroy(n, [t], ev);
      }
    } else if (action.type === 'range') {
      if (stars < 1) return fail(NO_AP);
      spend(me);
      me.range++;
      ev.push({ t: 'range', id: me.id, range: me.range });
    } else if (action.type === 'detonate' && rules.detonate) {
      // free: the tank is lost, and every tank one square up, down, left or right takes 1 damage
      const hit = n.players.filter(p => p.alive && gap(n, me, p) === 1);
      for (const t of hit) t.hp--;
      ev.push({ t: 'detonate', id: me.id, x: me.x, y: me.y, hit: hit.map(t => t.id) });
      destroy(n, [me].concat(hit.filter(t => t.hp <= 0)), ev);
    } else {
      return fail('Unknown action.');
    }

    record(n, ev, action, s.round, s.turn);
    n.seq++;
    n.ev = ev;
    return { ok: true, state: n, events: ev };
  }

  // Why `me` cannot give `t` a star, or '' if it can.
  function tradeProblem(s, me, t) {
    const max = rulesOf(s).maxBlack;
    return max && me.ap > 0 && ownerOf(t) === ownerOf(me) && t.ap >= max ? `That tank already has ${max} black stars.` : '';
  }

  // A turn is drafted, not played action by action. preview() shows the turn so far with the same
  // checks as apply() but never passes the turn, so a player can undo and redo freely.
  function preview(base, actions) {
    let s = base;
    for (const a of actions) {
      const r = apply(s, a);
      if (!r.ok) return r;
      s = r.state;
    }
    return { ok: true, state: s };
  }

  // Commit: replay the drafted actions, then pass the turn (unless the game just ended).
  // The result is a single snapshot, seq + 1 from where the turn began, carrying every event of the turn.
  function applyTurn(base, actions) {
    const events = [];
    let s = base;
    for (const a of actions) {
      const r = apply(s, a);
      if (!r.ok) return r;
      s = r.state;
      events.push(...r.events);
    }
    if (s.phase === 'playing' && base.phase === 'playing') {
      const r = apply(s, { by: base.players[base.turn].id, type: 'end', pass: actions.length === 0 });
      s = r.state;
      events.push(...r.events);
    }
    const out = clone(s);
    out.seq = base.seq + 1;
    out.ev = events;
    return { ok: true, state: out, events };
  }

  // A player's final placement, or null while they have none yet. Players still in the game are not ranked.
  // Eliminated players place by when their last tank died (first out is last; the same blast is a tie);
  // the winner is 1st once the game ends.
  function placement(s, id) {
    const out = new Map();                   // player -> when they went out, Infinity while still in
    for (const p of s.players) {
      const k = ownerOf(p);
      out.set(k, Math.max(out.get(k) || 0, p.alive ? Infinity : p.diedAt));
    }
    if (!out.has(id)) return null;
    if (out.get(id) === Infinity) return s.phase === 'over' && s.winner === id ? 1 : null;
    return 1 + [...out.values()].filter(when => when > out.get(id)).length;
  }

  function ordinal(n) {
    return ['1st', '2nd', '3rd', '4th'][n - 1] || n + 'th';
  }

  // Board notation as in chess: files a to m left to right, ranks 1 to 13 from the bottom up.
  const FILES = 'abcdefghijklmnopqrst';
  const square = (x, y, size = BOARD) => FILES[x] + (size - y);

  // A shuffled copy (Fisher-Yates), used to draw the turn order when a game starts.
  function shuffle(list, random = Math.random) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // ---- looking back ----
  // Who was acting when entry i was logged ('k' names the victim; the actor is whoever fired before it).
  const actorOf = (log, i) => log[i][1] === 'k' ? actorOf(log, i - 1) : log[i][2];

  // A shot or blast, the destruction it causes and the result that follows are one moment.
  const OUTCOMES = ['k', 'w', 'z'];
  function momentEnd(log, i) {
    while (log[i + 1] && OUTCOMES.includes(log[i + 1][1])) i++;
    return i;
  }

  // ---- version 2 looks back by playing the log forwards again ----
  // The players, as a roster, from the tank list.
  const rosterOf = s => [...new Map(s.players.map(p => [ownerOf(p), { id: ownerOf(p), name: p.name, color: p.color }])).values()];

  // Everything that changes during a game, for keeping as the point the log starts from.
  const snapshot = s => ({
    round: s.round, turn: s.turn, deaths: s.deaths, shot: s.shot.map(id => s.players.findIndex(p => p.id === id)),
    tanks: s.players.map(p => [p.x, p.y, p.hp, p.range, p.ap, p.blue, p.alive ? 1 : 0, p.diedAt, p.facing])
  });

  // The board where the log begins: a new game, unless the oldest entries have been dropped.
  function startOf(state) {
    const s = createGame(rosterOf(state), state.startedAt, versionOf(state), { size: state.size, placeOrder: state.placeOrder });
    const b = state.base;
    if (!b) return s;
    b.tanks.forEach((row, i) => {
      const [x, y, hp, range, ap, blue, alive, diedAt, facing] = row;
      Object.assign(s.players[i], { x, y, hp, range, ap, blue, alive: !!alive, diedAt, facing });
    });
    if (s.phase === 'placing') Object.assign(s, { phase: 'playing', placing: s.placeOrder.length });
    return Object.assign(s, { round: b.round, turn: b.turn, deaths: b.deaths, shot: b.shot.map(i => s.players[i].id) });
  }

  // Play log entries on a board with the same rules that wrote them. Throws if they do not fit it.
  function replayOn(start, entries) {
    let s = start;
    const run = action => {
      const r = apply(s, Object.assign({ by: placerOf(s) || s.players[s.turn].id }, action));
      if (!r.ok) throw new Error('The log does not fit the board: ' + r.error);
      s = r.state;
      s.history = [];                        // not needed here, and copying it each time is slow
    };
    for (const [round, kind, seat, a, b] of entries) {
      if (OUTCOMES.includes(kind)) continue;             // these follow by themselves
      if (kind === 'o') {
        const [, , , ...at] = entries.find(e => e[1] === 'o' && e[2] === seat);
        run({ type: 'place', cells: at.reduce((c, v, i) => (i % 2 ? c : c.concat({ x: v, y: at[i + 1] })), []) });
        continue;
      }
      for (let guard = 0; s.round !== round || s.turn !== seat; guard++) {
        if (guard > s.players.length) throw new Error('The log does not fit the board: wrong turn order.');
        run({ type: 'end' });
      }
      const other = () => s.players[a].id;
      if (kind === 'm') for (let i = 2; i < a.length; i += 2) run({ type: 'move', to: { x: a[i], y: a[i + 1] } });
      else if (kind === 's') run({ type: 'shoot', target: other() });
      else if (kind === 't') run({ type: 'trade', target: other() });
      else if (kind === 'r') run({ type: 'range' });
      else if (kind === 'd') run({ type: 'detonate' });
    }
    return s;
  }

  // The game as it was just after log entry `index`. Version 1 is rebuilt by undoing the later entries one at a time
  // from where the game is now. So nothing extra has to be saved, and it also works when the log
  // only starts part way through a game.
  function rewind(state, index) {
    const log = state.history || [];
    if (!log[index]) return state;
    index = momentEnd(log, index);
    if (versionOf(state) > 1) {
      const then = replayOn(startOf(state), log.slice(0, index + 1));
      return Object.assign(then, { seq: state.seq, history: log.slice(0, index + 1), shot: [], ev: [] });
    }
    const s = clone(state);
    const turnGain = p => turnAp(state, p);

    // if the next player's turn has already begun, take back the AP they were given for it
    const last = actorOf(log, log.length - 1);
    if (s.phase === 'playing' && s.turn !== last) {
      s.players[s.turn].ap -= turnGain(s.players[s.turn]);
      s.turn = last;
    }

    let then = null;                                    // the snapshot asked for
    const shooters = new Set(log.filter(e => e[1] === 's').map(e => e[2]));
    for (let i = log.length - 1; i >= 0; i--) {
      if (i === index) then = clone(s);
      const [round, kind, seat, a] = log[i];
      const actor = actorOf(log, i), p = s.players[actor];
      if (kind === 'm') { p.x = a[0]; p.y = a[1]; p.ap += a.length / 2 - 1; }
      else if (kind === 's') { p.ap++; s.players[a].hp++; }
      else if (kind === 't') { p.ap++; s.players[a].ap--; }
      else if (kind === 'r') { p.ap++; p.range--; }
      else if (kind === 'k') { Object.assign(s.players[seat], { alive: true, diedAt: 0 }); s.deaths--; }
      else if (kind === 'w') { s.phase = 'playing'; s.winner = null; }
      // crossing into an earlier turn: undo the AP this turn started with
      if (i > 0 && (actorOf(log, i - 1) !== actor || log[i - 1][0] !== round)) {
        p.ap -= turnGain(p);
        s.turn = actorOf(log, i - 1);
      }
    }

    // Guns point at the last thing shot, so replay the shots up to that moment. (s is now the start.)
    const at = s.players.map(p => ({ x: p.x, y: p.y }));
    then.players.forEach((p, k) => {
      if (shooters.has(k)) p.facing = facingTo(6 - SPAWNS[k][0], 6 - SPAWNS[k][1]);   // else: never changed
    });
    for (let i = 0; i <= index; i++) {
      const [, kind, seat, a, x, y] = log[i];
      if (kind === 'm') at[seat] = { x: a[a.length - 2], y: a[a.length - 1] };
      else if (kind === 's') then.players[seat].facing = facingTo(x - at[seat].x, y - at[seat].y);
    }

    then.round = log[index][0];
    then.turn = actorOf(log, index);
    then.history = log.slice(0, index + 1);
    then.shot = [];
    then.ev = [];
    return then;
  }

  // Is snapshot a newer than snapshot b? (a newer game beats an older one; within a game, seq decides)
  function newer(a, b) {
    if (!b) return true;
    if (a.startedAt !== b.startedAt) return a.startedAt > b.startedAt;
    return a.seq > b.seq;
  }

  return {
    VERSION, RULESETS, NEWER, versionOf, rulesOf, ownerOf, starsOf, rosterOf, snapshot, tradeProblem, shootTargets,
    BOARD, MAX_HP, START_RANGE, MOVE_STEPS, COLORS, SPAWNS, SPAWNS2,
    dist, inGrey, inBounds, sizeOf, gap, greyZone, isGrey, defaultSize, MIN_SIZE, MAX_SIZE, placerOf, placeCount, hydraOrder, placeTargets, giveTargets, createGame, apply, preview, applyTurn, moveTargets, inRange, placement, ordinal, newer, byId, shuffle, FILES, square, rewind
  };
});
