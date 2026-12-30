// Run with: node rules.test.js
const assert = require('node:assert/strict');
const R = require('./rules.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok   ' + name); }
  catch (e) { console.error('FAIL ' + name + '\n' + e.stack); process.exitCode = 1; }
}
const roster = n => ['A', 'B', 'C', 'D'].slice(0, n).map(x => ({ id: 'id' + x, name: x }));
const act = (s, by, type, extra) => {
  const r = R.apply(s, Object.assign({ by, type }, extra));
  assert.ok(r.ok, r.error);
  return r.state;
};
const place = (s, id, x, y) => { const p = R.byId(s, id); p.x = x; p.y = y; };

test('setup: 3 hp, range 2, first player has 1 AP, tanks on the 4 corners clockwise from top-left', () => {
  const s = R.createGame(roster(4), 1, 1);
  assert.equal(s.players.length, 4);
  for (const p of s.players) { assert.equal(p.hp, 3); assert.equal(p.range, 2); assert.ok(p.alive); }
  assert.equal(s.players[0].ap, 1);
  assert.equal(s.players[1].ap, 0);
  assert.equal(s.round, 1);
  assert.deepEqual(s.players.map(p => [p.x, p.y]), [[0, 0], [12, 0], [12, 12], [0, 12]]);
});

test('players keep the colour they chose; corners follow turn order, not colour', () => {
  const s = R.createGame([{ id: 'x', name: 'X', color: 'green' }, { id: 'y', name: 'Y', color: 'yellow' }], 1, 1);
  assert.deepEqual(s.players.map(p => p.color), ['green', 'yellow']);
  assert.deepEqual(s.players.map(p => [p.x, p.y]), [[0, 0], [12, 0]]);
});

test('the gun only turns when shooting: moving and trading leave it alone', () => {
  let s = R.createGame(roster(2), 1, 1);
  const start = R.byId(s, 'idA').facing;                  // aimed at the board centre
  assert.equal(start, -45);
  R.byId(s, 'idA').ap = 5; R.byId(s, 'idA').range = 4;
  place(s, 'idA', 5, 5); place(s, 'idB', 5, 7);           // B is straight down from A
  s = act(s, 'idA', 'move', { to: { x: 6, y: 5 } });
  assert.equal(R.byId(s, 'idA').facing, start);           // moved right, gun unchanged
  s = act(s, 'idA', 'trade', { target: 'idB' });
  assert.equal(R.byId(s, 'idA').facing, start);           // traded, gun unchanged
  s = act(s, 'idA', 'shoot', { target: 'idB' });          // B is at (5,7), A at (6,5): down-left
  assert.equal(R.byId(s, 'idA').facing, Math.round(Math.atan2(1, 2) * 180 / Math.PI));
  const aimed = R.byId(s, 'idA').facing;
  s = act(s, 'idA', 'move', { to: { x: 7, y: 5 } });
  assert.equal(R.byId(s, 'idA').facing, aimed);           // still pointing at what it shot
});

test('needs at least 2 players', () => {
  assert.throws(() => R.createGame(roster(1)));
});

test('grey zone is the centre 3x3', () => {
  assert.ok(R.inGrey(5, 5) && R.inGrey(6, 6) && R.inGrey(7, 7));
  assert.ok(!R.inGrey(4, 6) && !R.inGrey(8, 6) && !R.inGrey(6, 4) && !R.inGrey(6, 8));
});

test('move: 1 or 2 orthogonal steps, costs one AP, stays on board', () => {
  const s = R.createGame(roster(2), 1, 1);
  place(s, 'idA', 1, 1);
  const t = R.moveTargets(s, 'idA');
  assert.equal(t.length, 10);                    // corner-ish: 4 at one step, 6 at two
  assert.ok(!t.some(c => c.x === 2 && c.y === 2 && c.steps !== 2));
  const s2 = act(s, 'idA', 'move', { to: { x: 3, y: 1 } });
  assert.deepEqual([R.byId(s2, 'idA').x, R.byId(s2, 'idA').y], [3, 1]);
  assert.equal(R.byId(s2, 'idA').ap, 0);
  assert.equal(R.apply(s2, { by: 'idA', type: 'move', to: { x: 4, y: 1 } }).ok, false);   // no AP
  assert.equal(R.apply(s, { by: 'idA', type: 'move', to: { x: 4, y: 1 } }).ok, false);    // 3 steps
  assert.equal(R.apply(s, { by: 'idA', type: 'move', to: { x: 2, y: 2 } }).ok, true);     // diagonal = 2 orthogonal steps
});

test('move: cannot end on or path through another tank', () => {
  const s = R.createGame(roster(2), 1, 1);
  place(s, 'idA', 1, 1);
  place(s, 'idB', 2, 1);
  const cells = R.moveTargets(s, 'idA').map(c => c.x + ',' + c.y);
  assert.ok(!cells.includes('2,1'));
  assert.ok(!cells.includes('3,1'));             // blocked behind B in a straight line
  assert.ok(cells.includes('2,2'));              // can go round it
});

test('only the current player can act', () => {
  const s = R.createGame(roster(2), 1, 1);
  assert.equal(R.apply(s, { by: 'idB', type: 'range' }).ok, false);
});

test('range: +1 range for 1 AP', () => {
  const s = act(R.createGame(roster(2), 1, 1), 'idA', 'range');
  assert.equal(R.byId(s, 'idA').range, 3);
  assert.equal(R.byId(s, 'idA').ap, 0);
});

test('shoot: needs range (manhattan), deducts 1 hp, costs 1 AP', () => {
  const s = R.createGame(roster(2), 1, 1);
  place(s, 'idA', 5, 5); place(s, 'idB', 6, 6);   // distance 2
  assert.equal(R.inRange(s, 'idA').length, 1);
  const s2 = act(s, 'idA', 'shoot', { target: 'idB' });
  assert.equal(R.byId(s2, 'idB').hp, 2);
  assert.equal(R.byId(s2, 'idA').ap, 0);
  place(s, 'idB', 7, 6);                           // distance 3 (out of range 2)
  assert.equal(R.inRange(s, 'idA').length, 0);
  assert.equal(R.apply(s, { by: 'idA', type: 'shoot', target: 'idB' }).ok, false);
});

test('shoot: diagonal neighbour counts as 2 spaces (range is a diamond)', () => {
  const s = R.createGame(roster(2), 1, 1);
  place(s, 'idA', 3, 3); place(s, 'idB', 4, 4);
  assert.equal(R.inRange(s, 'idA').length, 1);
  place(s, 'idB', 5, 4);                           // dx 2 dy 1 => 3
  assert.equal(R.inRange(s, 'idA').length, 0);
});

test('shoot: the same tank only once per turn, another tank is fine', () => {
  let s = R.createGame(roster(3), 1, 1);
  R.byId(s, 'idA').ap = 3;
  place(s, 'idA', 5, 5); place(s, 'idB', 5, 6); place(s, 'idC', 6, 5);
  s = act(s, 'idA', 'shoot', { target: 'idB' });
  const again = R.apply(s, { by: 'idA', type: 'shoot', target: 'idB' });
  assert.equal(again.ok, false);
  assert.match(again.error, /already shot/);
  s = act(s, 'idA', 'shoot', { target: 'idC' });
  assert.equal(R.byId(s, 'idC').hp, 2);
});

test('shoot restriction resets on the next turn of the same player', () => {
  let s = R.createGame(roster(2), 1, 1);
  place(s, 'idA', 5, 5); place(s, 'idB', 5, 6);
  s = act(s, 'idA', 'shoot', { target: 'idB' });
  assert.equal(R.apply(s, { by: 'idA', type: 'shoot', target: 'idB' }).ok, false);
  s = act(s, 'idA', 'end'); s = act(s, 'idB', 'end');
  s = act(s, 'idA', 'shoot', { target: 'idB' });
  assert.equal(R.byId(s, 'idB').hp, 1);
});

test('trade: gives the other tank one AP, costs the trader one AP', () => {
  let s = R.createGame(roster(2), 1, 1);
  R.byId(s, 'idA').ap = 2;
  place(s, 'idA', 5, 5); place(s, 'idB', 5, 6);
  s = act(s, 'idA', 'trade', { target: 'idB' });
  assert.equal(R.byId(s, 'idA').ap, 1);
  assert.equal(R.byId(s, 'idB').ap, 1);
  assert.equal(R.byId(s, 'idB').hp, 3);
});

test('turn order, AP at turn start, grey zone gives 2, pass keeps AP', () => {
  let s = R.createGame(roster(3), 1, 1);
  place(s, 'idC', 6, 6);
  s = act(s, 'idA', 'end');                        // A passes with 1 AP
  assert.equal(R.byId(s, 'idA').ap, 1);
  assert.equal(s.turn, 1);
  assert.equal(R.byId(s, 'idB').ap, 1);
  s = act(s, 'idB', 'end');
  assert.equal(s.turn, 2);
  assert.equal(R.byId(s, 'idC').ap, 2);            // standing in grey zone
  s = act(s, 'idC', 'end');
  assert.equal(s.turn, 0);
  assert.equal(R.byId(s, 'idA').ap, 2);            // saved 1 + gained 1
  assert.equal(s.round, 2);
});

test('kill: tank at 0 hp is out, skipped in turn order, last tank standing wins', () => {
  let s = R.createGame(roster(3), 1, 1);
  place(s, 'idA', 5, 5); place(s, 'idB', 5, 6); place(s, 'idC', 6, 5);
  R.byId(s, 'idB').hp = 1; R.byId(s, 'idC').hp = 1;
  R.byId(s, 'idA').ap = 4;
  s = act(s, 'idA', 'shoot', { target: 'idB' });
  assert.equal(R.byId(s, 'idB').alive, false);
  assert.equal(s.phase, 'playing');
  assert.ok(R.moveTargets(s, 'idA').some(c => c.x === 5 && c.y === 6));   // dead tank no longer blocks
  s = act(s, 'idA', 'end');
  assert.equal(s.turn, 2);                         // B skipped
  s = act(s, 'idC', 'end');
  assert.equal(s.turn, 0);
  s = act(s, 'idA', 'shoot', { target: 'idC' });
  assert.equal(s.phase, 'over');
  assert.equal(s.winner, 'idA');
  assert.equal(R.apply(s, { by: 'idA', type: 'end' }).ok, false);
});

test('cannot shoot a dead tank', () => {
  let s = R.createGame(roster(3), 1, 1);
  place(s, 'idA', 5, 5); place(s, 'idB', 5, 6);
  R.byId(s, 'idB').hp = 1; R.byId(s, 'idA').ap = 3;
  s = act(s, 'idA', 'shoot', { target: 'idB' });
  assert.equal(R.apply(s, { by: 'idA', type: 'shoot', target: 'idB' }).ok, false);
});

test('placement: destroyed tanks place by how long they lasted, living tanks are unranked', () => {
  const s = R.createGame(roster(4), 1, 1);
  assert.deepEqual(s.players.map(p => R.placement(s, p.id)), [null, null, null, null]);   // nobody ranked yet
  Object.assign(R.byId(s, 'idD'), { alive: false, hp: 0, diedAt: 1 });
  Object.assign(R.byId(s, 'idC'), { alive: false, hp: 0, diedAt: 2 });
  assert.deepEqual(s.players.map(p => R.placement(s, p.id)), [null, null, 3, 4]);
  Object.assign(R.byId(s, 'idB'), { alive: false, hp: 0, diedAt: 3 });
  assert.equal(R.placement(s, 'idB'), 2);
  assert.equal(R.placement(s, 'idA'), null);       // still playing: not ranked
  s.phase = 'over'; s.winner = 'idA';
  assert.equal(R.placement(s, 'idA'), 1);
});

test('placement works with fewer players', () => {
  const s = R.createGame(roster(2), 1, 1);
  Object.assign(R.byId(s, 'idB'), { alive: false, hp: 0, diedAt: 1 });
  assert.equal(R.placement(s, 'idB'), 2);
});

test('spending the last AP does not end the turn by itself (the turn is ended by committing)', () => {
  let s = R.createGame(roster(2), 1, 1);
  place(s, 'idA', 1, 1);
  s = act(s, 'idA', 'move', { to: { x: 2, y: 1 } });
  assert.equal(R.byId(s, 'idA').ap, 0);
  assert.equal(s.turn, 0);
});

test('preview: stacks actions with the usual checks and never passes the turn', () => {
  const s = R.createGame(roster(2), 1, 1);
  R.byId(s, 'idA').ap = 2; place(s, 'idA', 1, 1);
  const acts = [{ by: 'idA', type: 'move', to: { x: 2, y: 1 } }, { by: 'idA', type: 'range' }];
  const r = R.preview(s, acts);
  assert.ok(r.ok);
  assert.equal(r.state.turn, 0);
  assert.equal(R.byId(r.state, 'idA').ap, 0);          // out of AP, still A's turn so A can undo
  assert.equal(R.byId(r.state, 'idA').range, 3);
  assert.equal(R.byId(s, 'idA').ap, 2);                // the committed state is untouched
  assert.equal(R.preview(s, acts.concat([{ by: 'idA', type: 'range' }])).ok, false);   // no AP for a third
  assert.deepEqual(R.preview(s, []).state, s);         // empty draft = the committed state
});

test('commit (applyTurn): one snapshot, all actions applied, then the turn passes', () => {
  const s = R.createGame(roster(3), 5, 1);
  R.byId(s, 'idA').ap = 2; place(s, 'idA', 1, 1);
  const r = R.applyTurn(s, [{ by: 'idA', type: 'move', to: { x: 2, y: 1 } }, { by: 'idA', type: 'range' }]);
  assert.ok(r.ok);
  const n = r.state;
  assert.equal(n.seq, s.seq + 1);                      // exactly one step ahead, however many actions
  assert.deepEqual([R.byId(n, 'idA').x, R.byId(n, 'idA').y, R.byId(n, 'idA').range, R.byId(n, 'idA').ap], [2, 1, 3, 0]);
  assert.equal(n.turn, 1);
  assert.equal(R.byId(n, 'idB').ap, 1);                // next player's start-of-turn AP
  assert.deepEqual(n.ev.map(e => e.t), ['move', 'range', 'turn']);
});

test('commit with nothing drafted just passes the turn and keeps AP', () => {
  const s = R.createGame(roster(2), 1, 1);
  const n = R.applyTurn(s, []).state;
  assert.equal(n.turn, 1);
  assert.equal(R.byId(n, 'idA').ap, 1);
});

test('commit rejects a bad draft and the winning shot does not pass the turn', () => {
  const s = R.createGame(roster(2), 1, 1);
  assert.equal(R.applyTurn(s, [{ by: 'idA', type: 'move', to: { x: 9, y: 9 } }]).ok, false);
  place(s, 'idA', 5, 5); place(s, 'idB', 5, 6); R.byId(s, 'idB').hp = 1;
  const r = R.applyTurn(s, [{ by: 'idA', type: 'shoot', target: 'idB' }]);
  assert.equal(r.state.phase, 'over');
  assert.equal(r.state.turn, 0);
  assert.equal(r.state.winner, 'idA');
});

test('the shot that wins the game does not pass the turn on', () => {
  let s = R.createGame(roster(2), 1, 1);
  place(s, 'idA', 5, 5); place(s, 'idB', 5, 6);
  R.byId(s, 'idB').hp = 1;
  s = act(s, 'idA', 'shoot', { target: 'idB' });       // A's last AP
  assert.equal(s.phase, 'over');
  assert.equal(s.turn, 0);
});

test('newer(): later game wins, then higher seq', () => {
  assert.ok(R.newer({ startedAt: 2, seq: 0 }, { startedAt: 1, seq: 9 }));
  assert.ok(R.newer({ startedAt: 1, seq: 3 }, { startedAt: 1, seq: 2 }));
  assert.ok(!R.newer({ startedAt: 1, seq: 2 }, { startedAt: 1, seq: 2 }));
  assert.ok(R.newer({ startedAt: 1, seq: 0 }, null));
});

test('apply never mutates the input state', () => {
  const s = R.createGame(roster(2), 1, 1);
  const before = JSON.stringify(s);
  R.apply(s, { by: 'idA', type: 'range' });
  R.apply(s, { by: 'idA', type: 'end' });
  assert.equal(JSON.stringify(s), before);
});

test('shuffle keeps every player once and leaves the input alone', () => {
  const list = ['a', 'b', 'c', 'd'];
  const out = R.shuffle(list);
  assert.deepEqual(out.slice().sort(), list);
  assert.deepEqual(list, ['a', 'b', 'c', 'd']);
});

test('shuffle can put anyone in any seat', () => {
  const seen = new Set();
  for (let n = 0; n < 24; n++) {
    // walk every combination of the three random picks Fisher-Yates makes for four items
    const picks = [(n % 4 + 0.5) / 4, ((n >> 2) % 3 + 0.5) / 3, ((n / 12 | 0) + 0.5) / 2];
    let i = 0;
    seen.add(R.shuffle(['a', 'b', 'c', 'd'], () => picks[i++]).join(''));
  }
  assert.equal(seen.size, 24);
});

test('the log records every committed action in order, with rounds', () => {
  let s = R.createGame(roster(2), 1, 1);
  s.players[0].ap = 2;
  s = R.applyTurn(s, [{ by: 'idA', type: 'move', to: { x: 1, y: 1 } }, { by: 'idA', type: 'range' }]).state;
  s = R.applyTurn(s, []).state;                                  // B passes
  assert.deepEqual(s.history, [[1, 'm', 0, [0, 0, 1, 1]], [1, 'r', 0, 3], [1, 'p', 1]]);
});

test('the log records shots, trades, kills and the win', () => {
  let s = R.createGame(roster(2), 1, 1);
  Object.assign(s.players[0], { x: 5, y: 5, ap: 3 });
  Object.assign(s.players[1], { x: 5, y: 6, hp: 1 });
  s = R.applyTurn(s, [{ by: 'idA', type: 'trade', target: 'idB' }, { by: 'idA', type: 'shoot', target: 'idB' }]).state;
  assert.deepEqual(s.history, [[1, 't', 0, 1, 5, 6], [1, 's', 0, 1, 5, 6], [1, 'k', 1, 5, 6], [1, 'w', 0]]);
});

test('a previewed action is in the preview log but not in the committed one', () => {
  const s = R.createGame(roster(2), 1, 1);
  const view = R.preview(s, [{ by: 'idA', type: 'range' }]).state;
  assert.equal(view.history.length, 1);
  assert.equal(s.history.length, 0);
});

test('the log keeps only the newest 1000 entries', () => {
  let s = R.createGame(roster(2), 1, 1);
  for (let i = 0; i < 1100; i++) s = R.applyTurn(s, []).state;
  assert.equal(s.history.length, 1000);
  assert.ok(JSON.stringify(s).length < 40000);                   // well inside one Ably message (64 KB)
});

test('the log notes a move into another tank\'s range and into the grey area', () => {
  let s = R.createGame(roster(2), 1, 1);
  Object.assign(s.players[0], { x: 4, y: 6, ap: 3 });            // just left of the grey 3x3 (cols 5-7)
  Object.assign(s.players[1], { x: 7, y: 6 });                   // range 2: reaches x = 5
  const move = to => ({ by: 'idA', type: 'move', to });
  const after = (...to) => R.preview(s, to.map(([x, y]) => move({ x, y }))).state.history;
  assert.deepEqual(after([5, 6]), [[1, 'm', 0, [4, 6, 5, 6], [1], 1]]);
  assert.deepEqual(after([3, 6]), [[1, 'm', 0, [4, 6, 3, 6]]]);          // away from both
  // back-to-back moves are one entry, noting only where the turn's movement ends up
  assert.deepEqual(after([5, 6], [6, 6]), [[1, 'm', 0, [4, 6, 5, 6, 6, 6], [1], 1]]);
  assert.deepEqual(after([5, 6], [3, 6]), [[1, 'm', 0, [4, 6, 5, 6, 3, 6]]]);
});

test('another action between two moves keeps them as separate entries', () => {
  const s = R.createGame(roster(2), 1, 1);
  s.players[0].ap = 3;
  const v = R.preview(s, [{ by: 'idA', type: 'move', to: { x: 2, y: 0 } }, { by: 'idA', type: 'range' }, { by: 'idA', type: 'move', to: { x: 2, y: 2 } }]).state;
  assert.deepEqual(v.history.map(e => e[1]), ['m', 'r', 'm']);
});

test('squares are named like chess: a1 bottom-left, m13 top-right', () => {
  assert.equal(R.square(0, 12), 'a1');
  assert.equal(R.square(12, 0), 'm13');
  assert.equal(R.square(0, 0), 'a13');
  assert.equal(R.square(3, 9), 'd4');
});

// Plays random but legal games, remembering the board after every log entry, then checks that rewind()
// rebuilds each of those boards exactly.
function randomGame(seed, players) {
  let n = seed;
  const rnd = () => (n = (n * 48271) % 2147483647) / 2147483647;
  const pick = a => a[Math.floor(rnd() * a.length)];
  let s = R.createGame(roster(players), 1, 1);
  const seen = [];
  const keep = st => { seen[st.history.length - 1] = st; };
  for (let turns = 0; s.phase === 'playing' && turns < 150; turns++) {
    const by = s.players[s.turn].id;
    let acted = false;
    while (s.phase === 'playing' && s.players[s.turn].ap > 0 && rnd() < 0.75) {
      const me = s.players[s.turn], targets = R.inRange(s, me.id), open = targets.filter(t => !s.shot.includes(t.id));
      const roll = rnd();
      let a;
      if (open.length && roll < 0.4) a = { type: 'shoot', target: pick(open).id };
      else if (targets.length && roll < 0.5) a = { type: 'trade', target: pick(targets).id };
      else if (roll < 0.6) a = { type: 'range' };
      else {
        const moves = R.moveTargets(s, me.id);
        if (!moves.length) break;
        const c = pick(moves);
        a = { type: 'move', to: { x: c.x, y: c.y } };
      }
      s = R.apply(s, Object.assign({ by }, a)).state;
      acted = true;
      keep(s);
    }
    if (s.phase !== 'playing') break;
    const before = s;
    s = R.apply(s, { by, type: 'end', pass: !acted }).state;
    if (!acted) seen[s.history.length - 1] = before;       // a pass is logged; the board is as it was before it
  }
  return { final: s, seen };
}

const view = s => ({
  turn: s.turn, round: s.round, phase: s.phase, winner: s.winner,
  players: s.players.map(p => [p.x, p.y, p.hp, p.range, p.ap, p.alive, p.diedAt, p.facing || 0])   // (-0 and 0 are the same angle)
});

test('rewind rebuilds the board after every entry of many random games', () => {
  let checked = 0, finished = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const { final, seen } = randomGame(seed, 2 + seed % 3);
    if (final.phase === 'over') finished++;
    seen.forEach((then, i) => {
      if (!then) return;                                   // a shot that killed: same moment as the entries after it
      assert.deepEqual(view(R.rewind(final, i)), view(then), `seed ${seed}, entry ${i}`);
      checked++;
    });
  }
  assert.ok(checked > 3000 && finished > 50, `checked ${checked}, finished ${finished}`);
});

test('rewind also works when the log only starts part way through', () => {
  const { final, seen } = randomGame(7, 4);
  const cut = 10, late = Object.assign({}, final, { history: final.history.slice(cut) });
  seen.forEach((then, i) => {
    if (!then || i < cut) return;
    const got = view(R.rewind(late, i - cut)), want = view(then);
    got.players.forEach(p => p.pop()); want.players.forEach(p => p.pop());      // gun angle before the log began is unknown
    assert.deepEqual(got, want, `entry ${i}`);
  });
});

test('rewind does not change the game it is given', () => {
  const { final } = randomGame(3, 3);
  const before = JSON.stringify(final);
  R.rewind(final, 2);
  assert.equal(JSON.stringify(final), before);
});

test('trimming a very long log never leaves a destroyed line without its shot', () => {
  const s = R.createGame(roster(2), 1, 1);
  s.history = [[1, 's', 0, 1, 0, 0], [1, 'k', 1, 0, 0]];
  while (s.history.length < 1000) s.history.push([1, 'p', 0]);
  const out = R.applyTurn(s, []).state;                        // one more entry: the oldest is trimmed
  assert.equal(out.history[0][1], 'p');
  assert.ok(R.rewind(out, 0));
});

test('a game keeps the rules of the version it was made with', () => {
  assert.equal(R.createGame(roster(2), 1).v, R.VERSION);
  R.RULESETS[99] = Object.assign({}, R.RULESETS[2], { turnAp: 3, greyAp: 5 });     // a made-up later rule change
  try {
    const later = R.createGame(roster(2), 1, 99);
    const next = R.applyTurn(later, []).state;
    assert.equal(next.players[1].ap, 3);
    assert.equal(R.rewind(next, 0).players[1].ap, 0);          // taken back by the same rules that gave it
    const old = R.createGame(roster(2), 1, 1);
    delete old.v;                                              // saved before versions were recorded
    assert.equal(R.applyTurn(old, []).state.players[1].ap, 1);
  } finally { delete R.RULESETS[99]; }
  const unknown = Object.assign(R.createGame(roster(2), 1, 1), { v: 99 });
  assert.equal(R.apply(unknown, { by: 'idA', type: 'range' }).error, R.NEWER);
});

// ---- version 2 ----
// Tanks are listed all first tanks, then all second tanks: with 2 players that is A1, B1, A2, B2.
const two = n => R.createGame(roster(n), 1, 2);
const tank = (s, id) => s.players.find(p => p.id === id);
const put = (s, id, x, y, extra) => Object.assign(tank(s, id), { x, y }, extra);
const whose = s => s.players[s.turn].id;
const doIt = (s, type, extra) => act(s, whose(s), type, extra);
const pass = s => R.applyTurn(s, []).state;

test('v2: two tanks each, on the squares beside their corner; turns go p1 t1, p2 t1, ... then the second tanks', () => {
  const s = two(4);
  assert.deepEqual(s.players.map(p => p.id), ['idA/1', 'idB/1', 'idC/1', 'idD/1', 'idA/2', 'idB/2', 'idC/2', 'idD/2']);
  assert.deepEqual(s.players.map(p => [p.x, p.y]), [[0, 1], [11, 0], [12, 11], [1, 12], [1, 0], [12, 1], [11, 12], [0, 11]]);
  let t = s;
  const order = [];
  for (let i = 0; i < 9; i++) { order.push(whose(t) + ' r' + t.round); t = pass(t); }
  assert.deepEqual(order, ['idA/1 r1', 'idB/1 r1', 'idC/1 r1', 'idD/1 r1', 'idA/2 r1', 'idB/2 r1', 'idC/2 r1', 'idD/2 r1', 'idA/1 r2']);
});

test('v2: each tank has its own black stars, at most 6', () => {
  let s = two(2);
  assert.deepEqual(s.players.map(p => p.ap), [1, 0, 0, 0]);
  for (let i = 0; i < 40; i++) s = pass(s);
  assert.ok(s.players.every(p => p.ap === 6));
  s = pass(s);
  put(s, 'idA/1', 6, 6, { ap: 5 });
  while (whose(s) !== 'idA/1') s = pass(s);
  assert.equal(tank(s, 'idA/1').ap, 6);                      // the grey zone gives 2, but the limit holds
});

test('v2: you cannot shoot your own other tank, but you can trade with it', () => {
  let s = two(2);
  put(s, 'idA/1', 5, 5, { ap: 3 }); put(s, 'idA/2', 6, 5); put(s, 'idB/1', 5, 6, { hp: 3 });
  assert.deepEqual(R.inRange(s, 'idA/1').map(t => t.id).sort(), ['idA/2', 'idB/1']);
  assert.deepEqual(R.shootTargets(s, 'idA/1').map(t => t.id), ['idB/1']);
  const r = R.apply(s, { by: 'idA/1', type: 'shoot', target: 'idA/2' });
  assert.equal(r.ok, false); assert.match(r.error, /own tank/);
  assert.equal(R.apply(s, { by: 'idA/1', type: 'shoot', target: 'idB/1' }).ok, true);
  assert.equal(R.apply(s, { by: 'idA/1', type: 'trade', target: 'idA/2' }).ok, true);
});

test('v2: black to your own tank stays black, black to an opponent turns blue, blue stays blue', () => {
  let s = two(2);
  put(s, 'idA/1', 5, 5, { ap: 3 }); put(s, 'idA/2', 5, 6); put(s, 'idB/1', 6, 5);
  s = doIt(s, 'trade', { target: 'idA/2' });
  assert.deepEqual([tank(s, 'idA/1').ap, tank(s, 'idA/2').ap, tank(s, 'idA/2').blue], [2, 1, 0]);
  s = doIt(s, 'trade', { target: 'idB/1' });
  assert.deepEqual([tank(s, 'idA/1').ap, tank(s, 'idB/1').ap, tank(s, 'idB/1').blue], [1, 0, 1]);
  put(s, 'idA/1', 5, 5, { ap: 0, blue: 2 });
  s = doIt(s, 'trade', { target: 'idA/2' });
  s = doIt(s, 'trade', { target: 'idB/1' });
  assert.deepEqual([tank(s, 'idA/1').blue, tank(s, 'idA/2').blue, tank(s, 'idB/1').blue], [0, 1, 2]);
});

test('v2: black stars are spent first; blue ones work for any action and are not capped', () => {
  let s = two(2);
  put(s, 'idA/1', 5, 5, { ap: 1, blue: 9 });
  s = doIt(s, 'range');
  assert.deepEqual([tank(s, 'idA/1').ap, tank(s, 'idA/1').blue], [0, 9]);
  s = doIt(s, 'range');
  assert.deepEqual([tank(s, 'idA/1').ap, tank(s, 'idA/1').blue], [0, 8]);
});

test('v2: you cannot give your own tank a black star it has no room for', () => {
  const s = two(2);
  put(s, 'idA/1', 5, 5, { ap: 2, blue: 1 }); put(s, 'idA/2', 5, 6, { ap: 6 }); put(s, 'idB/1', 6, 5, { ap: 6 });
  assert.match(R.apply(s, { by: 'idA/1', type: 'trade', target: 'idA/2' }).error, /already has 6 black/);
  const t = doIt(s, 'trade', { target: 'idB/1' });           // an opponent gets a blue one, so their limit does not matter
  assert.equal(tank(t, 'idB/1').blue, 1);
  put(s, 'idA/1', 5, 5, { ap: 0, blue: 1 });                 // and a blue star is not limited
  assert.equal(tank(doIt(s, 'trade', { target: 'idA/2' }), 'idA/2').blue, 1);
});

test('v2: detonate is free, destroys that tank and damages every tank one square away', () => {
  let s = two(2);
  put(s, 'idA/1', 5, 5, { ap: 0 }); put(s, 'idA/2', 5, 6); put(s, 'idB/1', 6, 5, { hp: 1 }); put(s, 'idB/2', 6, 6);
  s = doIt(s, 'detonate');
  assert.deepEqual(s.players.map(p => [p.id, p.hp, p.alive]), [['idA/1', 0, false], ['idB/1', 0, false], ['idA/2', 2, true], ['idB/2', 3, true]]);
  assert.equal(tank(s, 'idA/1').diedAt, tank(s, 'idB/1').diedAt);
  assert.match(R.apply(s, { by: 'idA/1', type: 'range' }).error, /destroyed/);
  assert.equal(whose(pass(s)), 'idA/2');                     // the dead tanks are skipped
  assert.equal(R.apply(R.createGame(roster(2), 1, 1), { by: 'idA', type: 'detonate' }).ok, false);   // not in version 1
});

test('v2: a player is out when both tanks are; the last player standing wins', () => {
  let s = two(3);
  put(s, 'idA/1', 5, 5); put(s, 'idB/1', 5, 6, { hp: 1 }); put(s, 'idB/2', 6, 5, { hp: 1 });
  put(s, 'idC/1', 9, 9, { hp: 1 }); put(s, 'idC/2', 9, 10, { hp: 1 });
  s = doIt(s, 'shoot', { target: 'idB/1' });
  assert.equal(R.placement(s, 'idB'), null);                 // one tank left
  s = doIt(s, 'detonate');
  assert.equal(R.placement(s, 'idB'), 3);
  assert.equal(R.placement(s, 'idA'), null);                 // A still has a tank
  s = pass(s);                                               // B is out: C's first tank is next
  assert.equal(whose(s), 'idC/1');
  s = doIt(s, 'detonate');                                   // takes C's own second tank with it
  assert.equal(s.phase, 'over');
  assert.equal(s.winner, 'idA');
  assert.deepEqual(['idA', 'idB', 'idC'].map(id => R.placement(s, id)), [1, 3, 2]);
});

test('v2: if one blast takes the last tanks of everyone left, it is a draw', () => {
  let s = two(2);
  put(s, 'idA/1', 5, 5); put(s, 'idB/1', 5, 6, { hp: 1 });
  Object.assign(tank(s, 'idA/2'), { alive: false, hp: 0, diedAt: 1 }); Object.assign(tank(s, 'idB/2'), { alive: false, hp: 0, diedAt: 2 }); s.deaths = 2;
  s = doIt(s, 'detonate');
  assert.equal(s.phase, 'over');
  assert.equal(s.winner, null);
  assert.deepEqual(['idA', 'idB'].map(id => R.placement(s, id)), [1, 1]);
  assert.equal(s.history[s.history.length - 1][1], 'z');
});

// A random but legal version 2 game. Tanks start bunched up, so there is plenty of contact.
function randomGame2(seed, players, bunched = true) {
  let n = seed;
  const rnd = () => (n = (n * 48271) % 2147483647) / 2147483647;
  const pick = a => a[Math.floor(rnd() * a.length)];
  let s = two(players);
  if (bunched) {
    s.players.forEach((p, i) => { p.x = 3 + (i % 4) * 2; p.y = 4 + Math.floor(i / 4) * 2; });
    s.base = R.snapshot(s);                                  // where the log starts
  }
  const seen = [];
  for (let turns = 0; s.phase === 'playing' && turns < 250; turns++) {
    let acted = false;
    while (s.phase === 'playing' && s.players[s.turn].alive && rnd() < 0.8) {
      const me = s.players[s.turn], stars = R.starsOf(me), targets = R.inRange(s, me.id);
      const open = R.shootTargets(s, me.id).filter(t => !s.shot.includes(t.id)), tradable = targets.filter(t => !R.tradeProblem(s, me, t));
      const moves = R.moveTargets(s, me.id), roll = rnd();
      let a = null;
      if (roll < 0.04) a = { type: 'detonate' };
      else if (!stars) break;
      else if (open.length && roll < 0.4) a = { type: 'shoot', target: pick(open).id };
      else if (tradable.length && roll < 0.6) a = { type: 'trade', target: pick(tradable).id };
      else if (roll < 0.65) a = { type: 'range' };
      else if (moves.length) { const c = pick(moves); a = { type: 'move', to: { x: c.x, y: c.y } }; }
      else break;
      s = doIt(s, a.type, a);
      acted = true;
      seen[s.history.length - 1] = s;
    }
    if (s.phase === 'playing') {
      s = R.apply(s, { by: whose(s), type: 'end', pass: !acted }).state;
      if (!acted) seen[s.history.length - 1] = s;
    }
  }
  return { final: s, seen };
}
const view2 = s => ({ round: s.round, turn: s.turn, phase: s.phase, winner: s.winner, players: s.players.map(p => [p.x, p.y, p.hp, p.range, p.ap, p.blue, p.alive, p.facing || 0]) });

test('v2: looking back matches the board after every entry, across random games', () => {
  let checked = 0, finished = 0, kinds = new Set();
  for (let seed = 1; seed <= 150; seed++) {
    const { final, seen } = randomGame2(seed, 2 + seed % 3, seed % 5 !== 0);
    if (final.phase === 'over') finished++;
    final.history.forEach(e => kinds.add(e[1]));
    seen.forEach((then, i) => {
      if (!then) return;
      const next = final.history[i + 1];
      if (next && 'kwz'.includes(next[1])) return;            // same moment as the entries that follow
      const got = view2(R.rewind(final, i)), want = view2(then);
      if (final.history[i][1] === 'p') { delete got.turn; delete want.turn; delete got.round; delete want.round; got.players = want.players = null; }
      assert.deepEqual(got, want, `seed ${seed}, entry ${i} ${JSON.stringify(final.history[i])}`);
      checked++;
    });
  }
  assert.ok(checked > 2000 && finished > 30, `checked ${checked}, finished ${finished}`);
  assert.equal([...kinds].sort().join(''), 'dkmprstwz'.split('').filter(k => kinds.has(k)).sort().join(''));
  for (const k of 'dkmprstw') assert.ok(kinds.has(k), 'no ' + k);
});

test('v2: looking back still works after a very long log has been trimmed', () => {
  let s = two(2);
  for (let i = 0; i < 1100; i++) s = R.applyTurn(s, s.players[s.turn].ap >= 2 && i % 3 === 0 ? [{ by: whose(s), type: 'range' }] : []).state;
  assert.ok(s.history.length <= 1000 && s.base);
  const last = R.rewind(s, s.history.length - 1);
  assert.deepEqual(last.players.map(p => [p.range, p.alive]), s.players.map(p => [p.range, p.alive]));
  assert.ok(R.rewind(s, 0));
});

// ---- version 3 ("v2.5") ----
const people = n => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i }));
const v3 = (n, opts) => R.createGame(people(n), 1, 3, opts);
// put everyone down, each on the first squares allowed
const placeAll = s => {
  while (s.phase === 'placing') {
    const by = R.placerOf(s), cells = [];
    while (cells.length < 3) cells.push(R.placeTargets(s, cells)[0]);
    s = act(s, by, 'place', { cells });
  }
  return s;
};
// a playing game with tanks moved by hand: at = { 'p0/1': [x, y], ... }. The #3 tanks are taken off the board,
// out of the way of what each test sets up.
const setUp = (n, at, opts) => {
  const s = placeAll(v3(n, opts));
  s.players = s.players.filter(p => p.num !== 3);
  for (const id in at) place(s, id, ...at[id]);
  return s;
};
const cells = (...list) => list.map(([x, y]) => ({ x, y }));

test('v3: board size follows the player count, 8 can play, and 7 to 20 can be chosen', () => {
  assert.equal(v3(2).size, 7);
  assert.equal(v3(3).size, 9);
  assert.equal(v3(4).size, 11);
  assert.equal(v3(8).size, 19);
  assert.equal(v3(8).players.length, 24);
  assert.equal(v3(2, { size: 20 }).size, 20);
  assert.throws(() => v3(2, { size: 6 }));
  assert.throws(() => v3(2, { size: 21 }));
});

test('v3: tanks are placed in the drawn order, all three at once, and play starts after the last', () => {
  let s = v3(2, { placeOrder: ['p1', 'p0'] });
  assert.equal(s.phase, 'placing');
  assert.equal(R.placerOf(s), 'p1');
  assert.equal(R.apply(s, { by: 'p0', type: 'place', cells: cells([0, 0], [1, 0], [2, 0]) }).ok, false);
  assert.equal(R.apply(s, { by: 'p1', type: 'move', to: { x: 0, y: 0 } }).ok, false);
  assert.equal(R.apply(s, { by: 'p1', type: 'place', cells: cells([0, 0], [1, 0]) }).ok, false);           // one tank short
  s = R.applyTurn(s, [{ by: 'p1', type: 'place', cells: cells([0, 0], [1, 0], [2, 0]) }]).state;
  assert.deepEqual([s.seq, s.phase, R.placerOf(s)], [1, 'placing', 'p0']);
  s = act(s, 'p0', 'place', { cells: cells([3, 1], [4, 1], [5, 1]) });
  assert.deepEqual([s.phase, s.turn, s.round, s.players[0].ap], ['playing', 0, 1, 1]);
});

test('v3: a tank may go right beside an opponent, but not in the grey zone or on a tank', () => {
  const s = act(v3(2), 'p0', 'place', { cells: cells([0, 0], [0, 1], [0, 2]) });
  const put = (x, y) => R.apply(s, { by: 'p1', type: 'place', cells: cells([x, y], [6, 1], [6, 2]) }).ok;
  assert.equal(put(1, 0), true);
  assert.equal(put(3, 3), false);              // grey
  assert.equal(put(0, 0), false);              // taken
  assert.equal(put(6, 1), false);              // two on one square
});

test('v3: each player has 3 tanks, and all #1 go, then #2, then #3', () => {
  let s = placeAll(v3(2));
  const order = [];
  for (let i = 0; i < 6; i++) { order.push(s.players[s.turn].id); s = R.applyTurn(s, []).state; }
  assert.deepEqual(order, ['p0/1', 'p1/1', 'p0/2', 'p1/2', 'p0/3', 'p1/3']);
});

test('v3: moving and shooting wrap round the edges, and the gun points the short way', () => {
  let s = setUp(2, { 'p0/1': [0, 0], 'p1/1': [6, 0], 'p0/2': [2, 2], 'p1/2': [4, 4] });
  const to = R.moveTargets(s, 'p0/1');
  assert.ok(to.some(c => c.x === 0 && c.y === 6 && c.steps === 1));
  assert.ok(to.some(c => c.x === 5 && c.y === 0) === false);       // through the tank at 6,0
  assert.ok(to.some(c => c.x === 6 && c.y === 6));
  s = act(s, 'p0/1', 'shoot', { target: 'p1/1' });
  assert.equal(R.byId(s, 'p1/1').hp, 2);
  assert.equal(R.byId(s, 'p0/1').facing, 90);                      // left, across the edge
});

test('v3: detonating reaches across the edge', () => {
  let s = setUp(2, { 'p0/1': [0, 3], 'p1/1': [6, 3], 'p0/2': [2, 0], 'p1/2': [4, 5] });
  s = act(s, 'p0/1', 'detonate');
  assert.equal(R.byId(s, 'p1/1').hp, 2);
});

test('v3: stars go to opponents at any distance, to your own tank only in range', () => {
  const s = setUp(2, { 'p0/1': [0, 0], 'p0/2': [3, 3], 'p1/1': [3, 4], 'p1/2': [4, 4] });
  assert.deepEqual(R.giveTargets(s, 'p0/1').map(t => t.id).sort(), ['p1/1', 'p1/2']);
  assert.equal(act(s, 'p0/1', 'trade', { target: 'p1/1' }).players.find(p => p.id === 'p1/1').blue, 1);
  assert.equal(R.apply(s, { by: 'p0/1', type: 'trade', target: 'p0/2' }).ok, false);
  assert.equal(R.apply(s, { by: 'p0/1', type: 'shoot', target: 'p1/1' }).ok, false);
});

test('v3: the grey zone is centred, and gone after round 8', () => {
  assert.deepEqual(R.greyZone(v3(2)), { min: 2, max: 4 });
  assert.deepEqual(R.greyZone(v3(3, { size: 8 })), { min: 3, max: 4 });
  let s = setUp(2, { 'p0/1': [3, 3], 'p0/2': [0, 0], 'p1/1': [0, 3], 'p1/2': [1, 5] });
  s.players[0].ap = 0;
  while (s.round < 8 || s.turn !== 0) s = R.applyTurn(s, []).state;
  const before = s.players[0].ap;
  assert.ok(R.greyZone(s));
  do { s = R.applyTurn(s, []).state; } while (s.turn !== 0);
  assert.equal(s.round, 9);
  assert.equal(R.greyZone(s), null);
  assert.equal(s.players[0].ap, Math.min(6, before + 1));
});

test('v3: looking back replays the placing and every turn, also after the log is trimmed', () => {
  let s = placeAll(v3(3, { placeOrder: ['p2', 'p0', 'p1'] }));
  const placed = s.players.map(p => [p.x, p.y]);
  assert.deepEqual(R.rewind(s, 2).players.map(p => [p.x, p.y]), placed);
  assert.equal(R.rewind(s, 0).phase, 'placing');
  assert.equal(R.rewind(s, 0).players.filter(p => p.x !== null).length, 3);
  for (let i = 0; i < 1100; i++) s = R.applyTurn(s, s.players[s.turn].ap >= 2 && i % 3 === 0 ? [{ by: s.players[s.turn].id, type: 'range' }] : []).state;
  assert.ok(s.history.length <= 1000 && s.base);
  const last = R.rewind(s, s.history.length - 1);
  assert.deepEqual(last.players.map(p => [p.x, p.y, p.range]), s.players.map(p => [p.x, p.y, p.range]));
});

// ---- version 4: tanks placed one at a time, in a hydra draft ----
const v4 = (n, opts) => R.createGame(people(n), 1, 4, opts);
const letters = (n, rounds) => {
  const all = R.hydraOrder('ABCDEFGH'.slice(0, n).split(''), rounds).join('');
  return Array.from({ length: rounds }, (_, i) => all.slice(i * n, i * n + n)).join(' ');
};

test('v4: the hydra draft gives the orders in its write-up, and starts over after six rounds', () => {
  assert.equal(letters(4, 6), 'ABCD DCBA DCBA ABCD CBDA ADBC');
  assert.equal(letters(5, 6), 'ABCDE EDCBA EDCBA ABCDE CDBEA AEBDC');
  assert.equal(letters(4, 8), 'ABCD DCBA DCBA ABCD CBDA ADBC ABCD DCBA');
});

test('v4: the placing order for 2 to 8 players with 3 tanks each', () => {
  const orders = { 2: 'AB BA BA', 3: 'ABC CBA CBA', 4: 'ABCD DCBA DCBA', 5: 'ABCDE EDCBA EDCBA', 6: 'ABCDEF FEDCBA FEDCBA',
    7: 'ABCDEFG GFEDCBA GFEDCBA', 8: 'ABCDEFGH HGFEDCBA HGFEDCBA' };
  for (const n in orders) {
    assert.equal(letters(+n, 3), orders[n]);
    let s = v4(+n), seen = '';
    while (s.phase === 'placing') {
      seen += 'ABCDEFGH'[R.placerOf(s).slice(1)];
      s = act(s, R.placerOf(s), 'place', { cells: [R.placeTargets(s)[0]] });
    }
    assert.equal(seen, orders[n].replace(/ /g, ''));
    assert.ok(s.players.every(p => p.x !== null));
    assert.deepEqual([s.turn, s.round, s.players[0].ap], [0, 1, 1]);      // play still starts with the first player's #1
  }
});

test('v4: one tank a turn, #1 then #2 then #3, by whoever is up', () => {
  let s = v4(2, { placeOrder: ['p1', 'p0'] });
  assert.equal(R.apply(s, { by: 'p0', type: 'place', cells: cells([0, 0]) }).ok, false);
  assert.equal(R.apply(s, { by: 'p1', type: 'place', cells: cells([0, 0], [1, 0], [2, 0]) }).ok, false);
  for (const [by, x] of [['p1', 0], ['p0', 1], ['p0', 2], ['p1', 3], ['p0', 4], ['p1', 5]]) s = act(s, by, 'place', { cells: cells([x, 0]) });
  assert.deepEqual(['p0/1', 'p0/2', 'p0/3', 'p1/1', 'p1/2', 'p1/3'].map(id => R.byId(s, id).x), [1, 2, 4, 0, 3, 5]);
  assert.equal(s.phase, 'playing');
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(i => R.rewind(s, i).players.filter(p => p.x !== null).length), [1, 2, 3, 4, 5, 6]);
  const back = R.rewind(s, 3);
  assert.deepEqual([back.phase, R.placerOf(back), back.placeOrder], ['placing', 'p0', s.placeOrder]);
});

// The number of tanks can change in a later version, so the draft must work for any. Try others by lending
// version 4 a different number.
const withTanks = (tanks, fn) => {
  const was = R.RULESETS[4].tanks;
  R.RULESETS[4].tanks = tanks;
  try { return fn(); } finally { R.RULESETS[4].tanks = was; }
};

test('v4: a whole set-up follows the hydra draft with 1 to 8 tanks and 2 to 8 players', () => {
  // the six rounds of the cycle, written out for each number of players
  const cycle = {
    2: 'AB BA BA AB BA AB', 3: 'ABC CBA CBA ABC BCA ACB', 4: 'ABCD DCBA DCBA ABCD CBDA ADBC',
    5: 'ABCDE EDCBA EDCBA ABCDE CDBEA AEBDC', 6: 'ABCDEF FEDCBA FEDCBA ABCDEF DCEBFA AFBECD',
    7: 'ABCDEFG GFEDCBA GFEDCBA ABCDEFG DECFBGA AGBFCED', 8: 'ABCDEFGH HGFEDCBA HGFEDCBA ABCDEFGH EDFCGBHA AHBGCFDE'
  };
  for (let n = 2; n <= 8; n++) {
    const rounds = cycle[n].split(' ');
    for (let tanks = 1; tanks <= 8; tanks++) {
      withTanks(tanks, () => {
        let s = v4(n), seen = '';
        while (s.phase === 'placing') {
          const by = R.placerOf(s), c = R.placeTargets(s)[0], before = s.players.filter(p => p.x !== null).length;
          seen += 'ABCDEFGH'[by.slice(1)];
          s = act(s, by, 'place', { cells: [c] });
          const put = s.players.find(p => p.x === c.x && p.y === c.y);
          assert.deepEqual([put.owner, put.num], [by, Math.floor(before / n) + 1]);        // #1 in the first round, #2 in the next...
        }
        assert.equal(seen, Array.from({ length: tanks }, (_, i) => rounds[i % 6]).join(''));
        assert.equal(s.players.filter(p => p.x !== null).length, n * tanks);
        assert.deepEqual([s.turn, s.round], [0, 1]);
        const half = R.rewind(s, Math.floor(n * tanks / 2));                              // looking back part way
        assert.equal(half.players.filter(p => p.x !== null).length, Math.floor(n * tanks / 2) + 1);
      });
    }
  }
});

test('v4: with one tank each, blue stars, detonating and going out still work', () => {
  withTanks(1, () => {
    let s = v4(2);
    for (const at of [[0, 0], [1, 0]]) s = act(s, R.placerOf(s), 'place', { cells: cells(at) });
    assert.deepEqual(s.players.map(p => [p.id, p.owner, p.num, p.blue]), [['p0/1', 'p0', 1, 0], ['p1/1', 'p1', 1, 0]]);
    s = act(s, 'p0/1', 'trade', { target: 'p1/1' });
    assert.equal(R.byId(s, 'p1/1').blue, 1);
    s = act(s, 'p0/1', 'detonate');
    assert.deepEqual([s.phase, s.winner, R.byId(s, 'p1/1').hp], ['over', 'p1', 2]);
  });
});

console.log(`\n${passed} passed`);
