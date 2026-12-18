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

test('setup: 3 hp, range 2, first player has 1 AP, 4 distinct corners', () => {
  const s = R.createGame(roster(4), 1);
  assert.equal(s.players.length, 4);
  for (const p of s.players) { assert.equal(p.hp, 3); assert.equal(p.range, 2); assert.ok(p.alive); }
  assert.equal(s.players[0].ap, 1);
  assert.equal(s.players[1].ap, 0);
  assert.equal(s.round, 1);
  assert.equal(new Set(s.players.map(p => p.x + ',' + p.y)).size, 4);
});

test('needs at least 2 players', () => {
  assert.throws(() => R.createGame(roster(1)));
});

test('grey zone is the centre 3x3', () => {
  assert.ok(R.inGrey(5, 5) && R.inGrey(6, 6) && R.inGrey(7, 7));
  assert.ok(!R.inGrey(4, 6) && !R.inGrey(8, 6) && !R.inGrey(6, 4) && !R.inGrey(6, 8));
});

test('move: 1 or 2 orthogonal steps, costs one AP, stays on board', () => {
  const s = R.createGame(roster(2), 1);          // A at (1,1)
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
  const s = R.createGame(roster(2), 1);
  place(s, 'idB', 2, 1);
  const cells = R.moveTargets(s, 'idA').map(c => c.x + ',' + c.y);
  assert.ok(!cells.includes('2,1'));
  assert.ok(!cells.includes('3,1'));             // blocked behind B in a straight line
  assert.ok(cells.includes('2,2'));              // can go round it
});

test('only the current player can act', () => {
  const s = R.createGame(roster(2), 1);
  assert.equal(R.apply(s, { by: 'idB', type: 'range' }).ok, false);
});

test('range: +1 range for 1 AP', () => {
  const s = act(R.createGame(roster(2), 1), 'idA', 'range');
  assert.equal(R.byId(s, 'idA').range, 3);
  assert.equal(R.byId(s, 'idA').ap, 0);
});

test('shoot: needs range (manhattan), deducts 1 hp, costs 1 AP', () => {
  const s = R.createGame(roster(2), 1);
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
  const s = R.createGame(roster(2), 1);
  place(s, 'idA', 3, 3); place(s, 'idB', 4, 4);
  assert.equal(R.inRange(s, 'idA').length, 1);
  place(s, 'idB', 5, 4);                           // dx 2 dy 1 => 3
  assert.equal(R.inRange(s, 'idA').length, 0);
});

test('shoot: the same tank only once per turn, another tank is fine', () => {
  let s = R.createGame(roster(3), 1);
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
  let s = R.createGame(roster(2), 1);
  place(s, 'idA', 5, 5); place(s, 'idB', 5, 6);
  s = act(s, 'idA', 'shoot', { target: 'idB' });
  s = act(s, 'idA', 'end'); s = act(s, 'idB', 'end');
  s = act(s, 'idA', 'shoot', { target: 'idB' });
  assert.equal(R.byId(s, 'idB').hp, 1);
});

test('trade: gives the other tank one AP, costs the trader one AP', () => {
  let s = R.createGame(roster(2), 1);
  place(s, 'idA', 5, 5); place(s, 'idB', 5, 6);
  s = act(s, 'idA', 'trade', { target: 'idB' });
  assert.equal(R.byId(s, 'idA').ap, 0);
  assert.equal(R.byId(s, 'idB').ap, 1);
  assert.equal(R.byId(s, 'idB').hp, 3);
});

test('turn order, AP at turn start, grey zone gives 2, pass keeps AP', () => {
  let s = R.createGame(roster(3), 1);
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
  let s = R.createGame(roster(3), 1);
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
  let s = R.createGame(roster(3), 1);
  place(s, 'idA', 5, 5); place(s, 'idB', 5, 6);
  R.byId(s, 'idB').hp = 1; R.byId(s, 'idA').ap = 3;
  s = act(s, 'idA', 'shoot', { target: 'idB' });
  assert.equal(R.apply(s, { by: 'idA', type: 'shoot', target: 'idB' }).ok, false);
});

test('ranking: alive by hp/range, dead by who lasted longest', () => {
  const s = R.createGame(roster(4), 1);
  R.byId(s, 'idA').hp = 2; R.byId(s, 'idA').range = 6;
  R.byId(s, 'idB').hp = 1; R.byId(s, 'idB').range = 6;
  Object.assign(R.byId(s, 'idC'), { alive: false, hp: 0, diedAt: 2 });
  Object.assign(R.byId(s, 'idD'), { alive: false, hp: 0, diedAt: 1 });
  assert.deepEqual(R.ranking(s), ['idA', 'idB', 'idC', 'idD']);
});

test('newer(): later game wins, then higher seq', () => {
  assert.ok(R.newer({ startedAt: 2, seq: 0 }, { startedAt: 1, seq: 9 }));
  assert.ok(R.newer({ startedAt: 1, seq: 3 }, { startedAt: 1, seq: 2 }));
  assert.ok(!R.newer({ startedAt: 1, seq: 2 }, { startedAt: 1, seq: 2 }));
  assert.ok(R.newer({ startedAt: 1, seq: 0 }, null));
});

test('apply never mutates the input state', () => {
  const s = R.createGame(roster(2), 1);
  const before = JSON.stringify(s);
  R.apply(s, { by: 'idA', type: 'range' });
  R.apply(s, { by: 'idA', type: 'end' });
  assert.equal(JSON.stringify(s), before);
});

console.log(`\n${passed} passed`);
