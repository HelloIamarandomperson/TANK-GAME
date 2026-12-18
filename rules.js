// Tank Tactics v1 rules engine. Pure functions, no DOM and no network, so it can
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
  // Spawn cells by turn order: the four corner squares, clockwise from the top-left.
  // (A tank's colour is the player's own choice and has no effect on where it starts.)
  const SPAWNS = [[0, 0], [12, 0], [12, 12], [0, 12]];
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];   // adjacent = orthogonal

  const NO_AP = 'You have no action points left.';

  // ---- versions ----
  // Every game, and so every replay code, records the version it was made with and keeps it for its whole life,
  // so a log is always read with the rules that wrote it. When a change would alter how a log is written or
  // replayed (AP, costs, damage, a new kind of action, the board, the shape of a replay code...):
  //   1. add 1 to VERSION and give RULESETS a new entry, leaving the older entries exactly as they are;
  //   2. wherever behaviour differs, choose by the game's version (rulesOf), in apply, rewind, replay.js and ui.js;
  //   3. keep the old version 1 replay in replay.test.js passing, and add one for the new version.
  const VERSION = 1;
  const RULESETS = {
    1: { turnAp: 1, greyAp: 2 }               // AP gained at the start of a turn: normally, and in the grey zone
  };
  const NEWER = 'This needs a newer version of the game. Refresh the page.';

  const key = (x, y) => x + ',' + y;
  const inBounds = (x, y) => x >= 0 && y >= 0 && x < BOARD && y < BOARD;
  const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);   // range is a diamond
  const inGrey = (x, y) => x >= GREY_MIN && x <= GREY_MAX && y >= GREY_MIN && y <= GREY_MAX;
  const clone = s => JSON.parse(JSON.stringify(s));
  const byId = (s, id) => s.players.find(p => p.id === id);
  const versionOf = s => s.v || 1;            // games from before versions were recorded are version 1
  const rulesOf = s => RULESETS[versionOf(s)];
  const turnAp = (s, p) => (inGrey(p.x, p.y) ? rulesOf(s).greyAp : rulesOf(s).turnAp);
  const fail = error => ({ ok: false, error });

  // Turret angle in degrees for the tank art (0 = barrel pointing down the screen).
  // A gun starts aimed at the centre of the board, and only shooting turns it.
  function facingTo(dx, dy) {
    return Math.round(Math.atan2(-dx, dy) * 180 / Math.PI);
  }

  function createGame(roster, startedAt) {
    if (!roster || roster.length < 2) throw new Error('Need at least 2 players');
    const players = roster.slice(0, 4).map((r, i) => {
      const [x, y] = SPAWNS[i];
      return {
        id: r.id, name: r.name, color: r.color || COLORS[i],
        x, y, hp: MAX_HP, range: START_RANGE, ap: 0,
        alive: true, diedAt: 0, facing: facingTo(6 - x, 6 - y)
      };
    });
    const s = {
      v: VERSION, startedAt: startedAt || Date.now(), seq: 0, phase: 'playing',
      round: 1, turn: 0, players, shot: [], deaths: 0, winner: null, ev: [], history: []
    };
    startTurn(s);
    return s;
  }

  // Start of a turn: gain AP, more when standing in the grey zone.
  function startTurn(s) {
    const p = s.players[s.turn];
    p.ap += turnAp(s, p);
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
    const occ = occupied(s, id);
    const seen = new Set([key(me.x, me.y)]);
    let frontier = [[me.x, me.y]];
    const out = [];
    for (let step = 1; step <= MOVE_STEPS; step++) {
      const next = [];
      for (const [x, y] of frontier) {
        for (const [dx, dy] of DIRS) {
          const nx = x + dx, ny = y + dy, k = key(nx, ny);
          if (!inBounds(nx, ny) || seen.has(k) || occ.has(k)) continue;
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
    return s.players.filter(p => p.alive && p.id !== id && dist(me, p) <= me.range);
  }

  // The log of the whole game, kept in the state so everyone (also someone returning weeks later) has it.
  // Each entry is small, [round, kind, seat, ...], because the state is sent as one message:
  //   'm' moved ([x, y, x, y, ...] the squares visited, then only if it applies: seats whose range it
  //       moved into, 1 if it moved into the grey area). Back-to-back moves in a turn are one entry.
  //   's' shot (target seat, x, y)   't' gave 1 AP (target seat, x, y)   'r' range (new range)
  //   'k' destroyed (x, y)   'w' won   'p' passed (committed without acting)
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
        s.players.forEach((p, i) => {
          if (p.alive && p.id !== e.id && dist(p, start) > p.range && dist(p, e.to) <= p.range) into.push(i);
        });
        const grey = !inGrey(start.x, start.y) && inGrey(e.to.x, e.to.y) ? 1 : 0;
        const entry = [round, 'm', seat(e.id), path];
        if (into.length || grey) entry.push(into, grey);
        if (chain) log[log.length - 1] = entry;
        else log.push(entry);
      }
      else if (e.t === 'shoot') log.push([round, 's', seat(e.from), seat(e.to), e.x, e.y]);
      else if (e.t === 'trade') log.push([round, 't', seat(e.from), seat(e.to), e.x, e.y]);
      else if (e.t === 'range') log.push([round, 'r', seat(e.id), e.range]);
      else if (e.t === 'kill') log.push([round, 'k', seat(e.id), e.x, e.y]);
      else if (e.t === 'win') log.push([round, 'w', seat(e.id)]);
    }
    if (action.type === 'end' && action.pass) log.push([round, 'p', turn]);
    if (action.type === 'end' && log.length > LOG_LIMIT) {
      log.splice(0, log.length - LOG_LIMIT);
      while (log[0] && log[0][1] === 'k') log.shift();    // never start on a 'k' whose shot has been dropped
    }
  }

  // action: { by, type: 'move'|'shoot'|'trade'|'range'|'end', to?, target?, pass? }
  function apply(s, action) {
    if (!rulesOf(s)) return fail(NEWER);
    if (s.phase !== 'playing') return fail('The game is over.');
    if (action.by !== s.players[s.turn].id) return fail('It is not your turn.');
    const n = clone(s);
    const me = n.players[n.turn];
    const ev = [];

    if (action.type === 'end') {
      endTurn(n, ev);
    } else if (action.type === 'move') {
      if (me.ap < 1) return fail(NO_AP);
      const to = action.to || {};
      const t = moveTargets(n, me.id).find(c => c.x === to.x && c.y === to.y);
      if (!t) return fail('You cannot move there.');
      me.ap--;                                // moving never turns the gun
      ev.push({ t: 'move', id: me.id, from: { x: me.x, y: me.y }, to: { x: t.x, y: t.y } });
      me.x = t.x; me.y = t.y;
    } else if (action.type === 'shoot' || action.type === 'trade') {
      if (me.ap < 1) return fail(NO_AP);
      const t = byId(n, action.target);
      if (!t || t.id === me.id || !t.alive) return fail('Pick another living tank.');
      if (dist(me, t) > me.range) return fail('That tank is out of range.');
      me.ap--;
      if (action.type === 'trade') {
        t.ap++;
        ev.push({ t: 'trade', from: me.id, to: t.id, x: t.x, y: t.y });
      } else {
        if (n.shot.includes(t.id)) return fail('You already shot that tank this turn.');
        n.shot.push(t.id);
        me.facing = facingTo(t.x - me.x, t.y - me.y);   // the gun points at what it last shot
        t.hp--;
        const killed = t.hp <= 0;
        ev.push({ t: 'shoot', from: me.id, to: t.id, x: t.x, y: t.y, hp: t.hp, killed });
        if (killed) {
          t.alive = false;
          t.hp = 0;
          t.diedAt = ++n.deaths;
          ev.push({ t: 'kill', id: t.id, x: t.x, y: t.y });
          const left = n.players.filter(p => p.alive);
          if (left.length === 1) {
            n.phase = 'over';
            n.winner = left[0].id;
            ev.push({ t: 'win', id: n.winner });
          }
        }
      }
    } else if (action.type === 'range') {
      if (me.ap < 1) return fail(NO_AP);
      me.ap--;
      me.range++;
      ev.push({ t: 'range', id: me.id, range: me.range });
    } else {
      return fail('Unknown action.');
    }

    record(n, ev, action, s.round, s.turn);
    n.seq++;
    n.ev = ev;
    return { ok: true, state: n, events: ev };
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
    if (s.phase === 'playing') {
      const r = apply(s, { by: base.players[base.turn].id, type: 'end', pass: actions.length === 0 });
      s = r.state;
      events.push(...r.events);
    }
    const out = clone(s);
    out.seq = base.seq + 1;
    out.ev = events;
    return { ok: true, state: out, events };
  }

  // Final placement, or null while a tank has no placement yet. Living tanks are not ranked.
  // Destroyed tanks place by how long they lasted (first out is last); the winner is 1st once the game ends.
  function placement(s, id) {
    const p = byId(s, id);
    if (!p) return null;
    if (!p.alive) return s.players.length - p.diedAt + 1;
    if (s.phase === 'over' && s.winner === id) return 1;
    return null;
  }

  function ordinal(n) {
    return ['1st', '2nd', '3rd', '4th'][n - 1] || n + 'th';
  }

  // Board notation as in chess: files a to m left to right, ranks 1 to 13 from the bottom up.
  const FILES = 'abcdefghijklm';
  const square = (x, y) => FILES[x] + (BOARD - y);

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

  // A shot, the destruction it causes and the win that follows are one moment.
  function momentEnd(log, i) {
    while (log[i + 1] && (log[i + 1][1] === 'k' || log[i + 1][1] === 'w')) i++;
    return i;
  }

  // The game as it was just after log entry `index`, rebuilt by undoing the later entries one at a time
  // from where the game is now. So nothing extra has to be saved, and it also works when the log
  // only starts part way through a game.
  function rewind(state, index) {
    const log = state.history || [];
    if (!log[index]) return state;
    index = momentEnd(log, index);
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
    VERSION, RULESETS, NEWER, versionOf,
    BOARD, MAX_HP, START_RANGE, MOVE_STEPS, COLORS, SPAWNS,
    dist, inGrey, inBounds, createGame, apply, preview, applyTurn, moveTargets, inRange, placement, ordinal, newer, byId, shuffle, FILES, square, rewind
  };
});
