// Replays: a whole game as a piece of text that can be copied to someone else, and the list of games
// kept on this device. No DOM, so it can be tested with `node replay.test.js`.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rules.js'), require('./designs.js'));
  else root.Replay = factory(root.Rules, root.Designs);
})(typeof self !== 'undefined' ? self : this, function (Rules, Designs) {
  'use strict';

  const PACKED = 'TTR1:', PLAIN = 'TTR0:';      // compressed, or not (browsers too old to compress)
  const STORE = 'tank_games', KEEP = 30;        // the newest games kept on a device
  const MAX_CODE = 200000, MAX_JSON = 500000, MAX_LOG = 2000;
  const BAD = 'That is not a replay code, or part of it is missing.';

  // ---- a game as a small object ----
  // Player ids are left out: they identify someone's seat in the live room, which a replay has no use for.
  const compact = s => {
    const two = Rules.rulesOf(s).tanks > 1;
    const c = {
      v: Rules.versionOf(s), t: s.startedAt, r: s.round, u: s.turn, o: s.phase === 'over' ? 1 : 0,
      w: s.players.findIndex(p => Rules.ownerOf(p) === s.winner), d: s.deaths,
      p: s.players.map(p => {
        const row = [p.name, p.color, p.x, p.y, p.hp, p.range, p.ap, p.alive ? 1 : 0, p.diedAt, p.facing];
        return two ? row.concat(p.blue) : row;       // version 1 rows stay as they were
      }),
      h: s.history || []
    };
    if (s.base) c.b = s.base;
    // from version 3: the board's size, who places when, and how many of those turns are done
    if (s.size) Object.assign(c, { z: s.size, q: s.placeOrder.map(id => Rules.rosterOf(s).findIndex(p => p.id === id)), n: s.placing });
    return c;
  };

  // Back to a game state. A code comes from someone else, so every value is checked and only known fields are kept.
  function expand(c) {
    const fail = () => { throw new Error(BAD); };
    const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : fail());
    const list = (v, lo, hi) => (Array.isArray(v) && v.length >= lo && v.length <= hi ? v : fail());
    if (!c || typeof c !== 'object') fail();
    // checked first: a newer version may lay everything else out differently. No number means version 1.
    const version = c.v === undefined ? 1 : int(c.v, 1, 1000000);
    if (version > Rules.VERSION) throw new Error(Rules.NEWER);

    const rules = Rules.RULESETS[version] || fail();
    const most = rules.seats || 4, many = most * rules.tanks;
    const rows = list(c.p, 2 * rules.tanks, many), two = rules.tanks > 1;
    const size = rules.torus ? int(c.z, Rules.MIN_SIZE, Rules.MAX_SIZE) : Rules.BOARD;
    const cell = v => int(v, 0, size - 1);
    if (rows.length % rules.tanks) fail();
    const owners = rows.length / rules.tanks;            // all first tanks, then all second tanks
    const players = rows.map((row, i) => {
      const [name, color, x, y, hp, range, ap, alive, diedAt, facing, blue] = list(row, two ? 11 : 10, two ? 11 : 10);
      if (typeof name !== 'string' || !(rules.place ? Designs.valid(color) : Rules.COLORS.includes(color))) fail();
      const unplaced = rules.place && x === null && y === null;
      const tank = {
        id: 'p' + (i + 1), name: name.slice(0, 20), color, x: unplaced ? null : cell(x), y: unplaced ? null : cell(y),
        hp: int(hp, 0, Rules.MAX_HP), range: int(range, 0, 1000), ap: int(ap, 0, 100000),
        alive: int(alive, 0, 1) === 1, diedAt: int(diedAt, 0, many), facing: int(facing, -360, 360)
      };
      if (two) {
        const owner = 'p' + (i % owners + 1), num = Math.floor(i / owners) + 1;
        Object.assign(tank, { id: owner + '/' + num, owner, num, blue: int(blue, 0, 100000) });
      }
      return tank;
    });
    const seat = v => int(v, 0, players.length - 1);

    const history = list(c.h, 1, MAX_LOG).map(e => {
      list(e, 3, 9);
      if (e[1] === 'o' && rules.place) {
        const put = rules.hydra ? 1 : rules.tanks;
        list(e, 3 + 2 * put, 3 + 2 * put);
        return [int(e[0], 0, 0), 'o', seat(e[2])].concat(e.slice(3).map(cell));
      }
      const head = [int(e[0], 1, 1000000), e[1], seat(e[2])];
      if (e[1] === 'm') {
        const path = list(e[3], 4, 2000).map(cell);
        if (path.length % 2) fail();
        return e.length > 4 ? head.concat([path, list(e[4], 0, many).map(seat), int(e[5], 0, 1)]) : head.concat([path]);
      }
      if (e[1] === 's' || e[1] === 't') {
        const shot = head.concat(seat(e[3]), cell(e[4]), cell(e[5]));
        return e.length > 6 ? shot.concat(int(e[6], 0, 1)) : shot;
      }
      if (e[1] === 'd' && two) return head.concat(cell(e[3]), cell(e[4]), [list(e[5], 0, 8).map(seat)]);
      if (e[1] === 'z' && two) return head;
      if (e[1] === 'r') return head.concat(int(e[3], 0, 1000));
      if (e[1] === 'k') return head.concat(cell(e[3]), cell(e[4]));
      if (e[1] === 'w' || e[1] === 'p') return head;
      return fail();
    });

    const winner = int(c.w, -1, players.length - 1);
    const state = {
      v: version, startedAt: int(c.t, 0, Number.MAX_SAFE_INTEGER), seq: 0, phase: int(c.o, 0, 1) ? 'over' : 'playing',
      round: int(c.r, 1, 1000000), turn: seat(c.u), players, shot: [], deaths: int(c.d, 0, many),
      winner: winner < 0 ? null : Rules.ownerOf(players[winner]), ev: [], history
    };
    if (rules.place) {
      const turns = rules.hydra ? rules.tanks * owners : owners;     // version 4 places one tank a turn
      const order = list(c.q, turns, turns).map(v => 'p' + (int(v, 0, owners - 1) + 1)), drawn = [...new Set(order)];
      if (drawn.length !== owners) fail();
      if (rules.hydra && Rules.hydraOrder(drawn, rules.tanks).join() !== order.join()) fail();
      const placing = int(c.n, 0, turns);
      Object.assign(state, { size, placeOrder: order, placing });
      if (placing < turns) state.phase = 'placing';
      else if (players.some(p => p.x === null)) fail();
    }
    if (c.b !== undefined) {                              // where a trimmed log starts
      const b = c.b || fail();
      state.base = {
        round: int(b.round, 1, 1000000), turn: seat(b.turn), deaths: int(b.deaths, 0, many), shot: list(b.shot, 0, many).map(seat),
        tanks: list(b.tanks, players.length, players.length).map(row => {
          const [x, y, hp, range, ap, blue, alive, diedAt, facing] = list(row, 9, 9);
          return [cell(x), cell(y), int(hp, 0, Rules.MAX_HP), int(range, 0, 1000), int(ap, 0, 100000), int(blue, 0, 100000),
            int(alive, 0, 1), int(diedAt, 0, many), int(facing, -360, 360)];
        })
      };
    }
    return state;
  }

  // ---- text codes ----
  const toBase64 = bytes => {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const fromBase64 = s => Uint8Array.from(atob(s), ch => ch.charCodeAt(0));

  // Run bytes through a (de)compression stream, giving up if the result grows past `limit`.
  async function through(bytes, stream, limit) {
    const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) { reader.cancel(); throw new Error(BAD); }
      chunks.push(value);
    }
    return new Uint8Array(await new Blob(chunks).arrayBuffer());
  }

  async function pack(state) {
    const bytes = new TextEncoder().encode(JSON.stringify(compact(state)));
    if (typeof CompressionStream === 'undefined') return PLAIN + toBase64(bytes);
    return PACKED + toBase64(await through(bytes, new CompressionStream('deflate-raw'), MAX_CODE));
  }

  async function unpack(text) {
    // chat apps may wrap a long code over several lines, or people may put it in quotes or backticks
    const code = String(text).replace(/[\s`'"]+/g, '');
    const m = /^TTR(\d):([A-Za-z0-9+/]+=*)$/.exec(code);
    if (!m || code.length > MAX_CODE) throw new Error(BAD);
    if (m[1] !== '0' && m[1] !== '1') throw new Error(Rules.NEWER);     // a way of packing this page does not know
    if (m[1] === '1' && typeof DecompressionStream === 'undefined') throw new Error('This browser is too old to open that replay. Try updating it.');
    try {
      let bytes = fromBase64(m[2]);
      if (m[1] === '1') bytes = await through(bytes, new DecompressionStream('deflate-raw'), MAX_JSON);
      const state = expand(JSON.parse(new TextDecoder().decode(bytes)));
      Rules.rewind(state, state.history.length - 1);      // later versions play forwards: does the log fit?
      return state;
    } catch (e) {
      throw e.message === Rules.NEWER ? e : new Error(BAD);
    }
  }

  // ---- games kept on this device (`storage` is localStorage) ----
  function saved(storage) {
    try {
      const all = JSON.parse(storage.getItem(STORE) || '[]');
      return Array.isArray(all) ? all.filter(g => g && g.game) : [];
    } catch (e) { return []; }
  }

  // Called for every committed state; the same game replaces its earlier copy.
  function save(storage, state, room, local) {
    if (!state.history || !state.history.length) return;          // nothing has happened yet
    const id = state.startedAt + ':' + room, all = saved(storage);
    const old = all.find(g => g.id === id);
    if (old && old.seq >= state.seq) return;                      // already have it (or newer, from another tab)
    const entry = { id, room, local: !!local, seq: state.seq, saved: Date.now(), game: compact(state) };
    const next = [entry].concat(all.filter(g => g.id !== id)).slice(0, KEEP);
    try { storage.setItem(STORE, JSON.stringify(next)); } catch (e) { /* storage full or blocked: skip */ }
  }

  // The log entries that have a line of their own (range-ups in a row share the last one), for stepping through.
  const steps = log => log.map((e, i) => i).filter(i => {
    const e = log[i], next = log[i + 1];
    return !(e[1] === 'r' && next && next[1] === 'r' && next[2] === e[2] && next[0] === e[0]);
  });

  return { pack, unpack, expand, compact, saved, save, steps, KEEP };
});
