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

  const key = (x, y) => x + ',' + y;
  const inBounds = (x, y) => x >= 0 && y >= 0 && x < BOARD && y < BOARD;
  const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);   // range is a diamond
  const inGrey = (x, y) => x >= GREY_MIN && x <= GREY_MAX && y >= GREY_MIN && y <= GREY_MAX;
  const clone = s => JSON.parse(JSON.stringify(s));
  const byId = (s, id) => s.players.find(p => p.id === id);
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
      startedAt: startedAt || Date.now(), seq: 0, phase: 'playing',
      round: 1, turn: 0, players, shot: [], deaths: 0, winner: null, ev: []
    };
    startTurn(s);
    return s;
  }

  // Start of a turn: gain 1 AP, or 2 AP when standing in the grey zone.
  function startTurn(s) {
    const p = s.players[s.turn];
    p.ap += inGrey(p.x, p.y) ? 2 : 1;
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

  // action: { by, type: 'move'|'shoot'|'trade'|'range'|'end', to?, target? }
  function apply(s, action) {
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
      const r = apply(s, { by: base.players[base.turn].id, type: 'end' });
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

  // A shuffled copy (Fisher-Yates), used to draw the turn order when a game starts.
  function shuffle(list, random = Math.random) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // Is snapshot a newer than snapshot b? (a newer game beats an older one; within a game, seq decides)
  function newer(a, b) {
    if (!b) return true;
    if (a.startedAt !== b.startedAt) return a.startedAt > b.startedAt;
    return a.seq > b.seq;
  }

  return {
    BOARD, MAX_HP, START_RANGE, MOVE_STEPS, COLORS, SPAWNS,
    dist, inGrey, inBounds, createGame, apply, preview, applyTurn, moveTargets, inRange, placement, ordinal, newer, byId, shuffle
  };
});
