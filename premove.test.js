// Run with: node premove.test.js
const assert = require('node:assert/strict');
const R = require('./rules.js');
const M = require('./premove.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok   ' + name); }
  catch (e) { console.error('FAIL ' + name + '\n' + e.stack); process.exitCode = 1; }
}

const P = (x, y) => ({ x, y });
// Three players, 13 x 13. at = where some tanks stand; the others are out of everyone's way.
const FAR = { 'A/1': P(0, 0), 'B/1': P(4, 0), 'C/1': P(8, 0), 'A/2': P(0, 4), 'B/2': P(4, 4), 'C/2': P(8, 3), 'A/3': P(0, 8), 'B/3': P(4, 9), 'C/3': P(9, 9) };
function game(at = {}) {
  const s = R.createGame(['A', 'B', 'C'].map(id => ({ id, name: id })), 1000, R.VERSION, { size: 13, placeOrder: ['A', 'B', 'C'] });
  for (const p of s.players) Object.assign(p, FAR[p.id], at[p.id]);
  return Object.assign(s, { phase: 'playing', placing: s.placeOrder.length, players: s.players.map((p, i) => (i ? p : Object.assign(p, { ap: 1 }))) });
}
const act = (s, ...a) => { const r = R.applyTurn(s, a.map(x => ({ by: s.players[s.turn].id, ...x }))); assert(r.ok, r.error); return r.state; };
const set = (s, id, ...a) => { const r = M.make(s, id, a.map(x => ({ by: id, ...x })), 5); assert(r.ok, r.error); return r.plan; };
const refused = (s, id, ...a) => !M.make(s, id, a.map(x => ({ by: id, ...x })), 5).ok;
const move = (x, y) => ({ type: 'move', to: P(x, y) }), shoot = target => ({ type: 'shoot', target }), range = { type: 'range' }, blast = { type: 'detonate' };

test('a premove plays when its turn comes, and the turn passes on', () => {
  const s = game(), t = M.play(act(s), set(s, 'B/1', move(5, 1)));
  assert.deepEqual([R.byId(t, 'B/1').x, R.byId(t, 'B/1').y, t.players[t.turn].id], [5, 1, 'C/1']);
});
test('a premove to pass is logged as a pass and keeps the star', () => {
  const s = game(), t = M.play(act(s), set(s, 'B/1'));
  assert.deepEqual(t.history.at(-1), [1, 'p', 1]);
  assert.equal(R.byId(t, 'B/1').ap, 1);
});
test('it is played whole or not at all', () => {
  const s = game({ 'B/1': P(3, 0) }); R.byId(s, 'B/1').ap = 1;
  const plan = set(s, 'B/1', range, move(1, 0)), t = act(s, move(1, 0)), before = JSON.stringify(t);
  assert.equal(M.play(t, plan), null);
  assert.equal(M.problem(t, plan), 'its square is taken or blocked');
  assert.equal(JSON.stringify(t), before);
});
test('a shot only plays if its target is still on the same square, even if it is still in range', () => {
  const s = game({ 'B/1': P(2, 0) }), plan = set(s, 'B/1', shoot('A/1'));
  assert.equal(R.byId(M.play(act(s), plan), 'A/1').hp, 2);
  const t = act(s, move(1, 0));
  assert(R.applyTurn(t, plan.actions).ok, 'the rules alone would allow it');
  assert.equal(M.play(t, plan), null);
  assert.equal(M.problem(t, plan), 'A #1 moved');
});
test('a target that left and came back is on the same square again', () => {
  const s = game({ 'C/1': P(2, 0), 'A/1': P(0, 0) }); R.byId(s, 'A/1').ap = 3;
  assert(M.play(act(act(s, move(1, 0), move(0, 0))), set(s, 'C/1', shoot('A/1'))));
});
test('any premove is called off once any of that player\u2019s tanks was hit', () => {
  const s = game({ 'B/2': P(0, 1) }), plan = set(s, 'B/1', range), t = act(s, shoot('B/2'));
  assert.equal(M.play(t, plan), null);
  assert.equal(M.problem(t, plan), 'tank 2 was hit');
  assert(M.play(act(t), set(s, 'C/1')), 'somebody else\u2019s hit does not matter');
});
test('an opponent coming into range does not call it off', () => {
  const s = game(), t = act(s, move(2, 0));
  assert(R.inRange(t, 'B/1').some(p => p.id === 'A/1'));
  assert(M.play(t, set(s, 'B/1', range)));
});
test('Detonate: plays only if the blast hits exactly the same tanks on the same squares', () => {
  const s = game({ 'C/1': P(5, 0), 'A/1': P(2, 0) }), plan = set(s, 'B/1', blast);
  assert.deepEqual(plan.marks, [[0, 'C/1', 5, 0]]);
  const t = M.play(act(s), plan);
  assert.equal(R.byId(t, 'B/1').alive, false);
  assert.equal(R.byId(t, 'C/1').hp, 2);
  assert.equal(M.problem(act(s, move(3, 0)), plan), 'the blast would hit another tank');
  const gone = act(s); Object.assign(R.byId(gone, 'C/1'), P(6, 0));
  assert.equal(M.problem(gone, plan), 'C #1 moved');
});
test('a move and then a shot or blast is checked from where it ends up', () => {
  const s = game({ 'C/1': P(7, 0) }); R.byId(s, 'B/1').ap = 1;
  const plan = set(s, 'B/1', move(6, 0), shoot('C/1'), blast);
  assert.deepEqual(plan.marks, [[1, 'C/1', 7, 0], [2, 'C/1', 7, 0]]);
  assert.equal(R.byId(M.play(act(s), plan), 'C/1').hp, 1);
});
test('a target destroyed meanwhile calls it off', () => {
  const s = game({ 'C/1': P(5, 0), 'A/1': P(6, 0) }); R.byId(s, 'C/1').hp = 1;
  const plan = set(s, 'B/1', shoot('C/1'));
  assert.equal(M.problem(act(s, shoot('C/1')), plan), 'C #1 is already gone');
});
test('it can use the star that turn will bring, and no more', () => {
  const s = game();
  set(s, 'B/1', range);
  assert(refused(s, 'B/1', range, range));
  Object.assign(R.byId(s, 'B/1'), P(6, 6));
  set(s, 'B/1', range, range);
  Object.assign(s, { round: 8, turn: 4 });                       // its next turn is in round 9: no grey centre any more
  assert(refused(s, 'B/1', range, range));
});
test('the round it is for: later this round, or the next one', () => {
  const s = act(act(game()));
  assert.deepEqual(['A/1', 'C/1', 'A/2'].map(id => set(s, id).round), [2, 2, 1]);
});
test('it works once: not a round later, and not in another game', () => {
  const s = game(), plan = set(s, 'B/1');
  let t = act(s); assert(M.pending(t, plan));
  for (let i = 0; i < 9; i++) t = act(t);
  assert.equal(t.players[t.turn].id, 'B/1');
  assert.equal(M.play(t, plan), null);
  assert.equal(M.play(Object.assign(act(s), { startedAt: 2000 }), plan), null);
});
test('its words, and what to draw', () => {
  const s = game({ 'C/1': P(6, 2) }); R.byId(s, 'B/1').ap = 5;
  const plan = set(s, 'B/1', move(4, 1), move(4, 2), range, range, shoot('C/1'), blast);
  assert.equal(M.words(s, plan), 'M e13-e12-e11, R +2, S C #1, D e11');
  assert.equal(M.words(s, set(s, 'B/1')), 'pass');
  const drawn = M.steps(M.base(s, 'B/1'), plan);
  assert.deepEqual(drawn.map(([t, i]) => t.history[i][1]), ['m', 'r', 'r', 's', 'd', 'k']);
  assert.equal(drawn[0][0].history[drawn[0][1]][3].length, 6);
  assert.deepEqual(M.steps(M.base(s, 'B/1'), set(s, 'B/1')).map(([t, i]) => t.history[i][1]), ['p']);
});
test('shared passes merge tank by tank, the newest winning', () => {
  const e = (at, more) => Object.assign({ at, round: 1, hp: { 'B/1': 3 } }, more), rec = passes => ({ v: 1, game: 1000, passes });
  const a = M.merge(null, rec({ 'B/1': e(1), 'C/1': e(5) })), b = rec({ 'B/1': { at: 2, off: true }, 'C/1': e(4), 'A/1': e(3) }), m = M.merge(a, b);
  assert.deepEqual([m.passes['B/1'].off, m.passes['C/1'].at, m.passes['A/1'].at], [true, 5, 3]);
  assert(M.ahead(m, b) && !M.ahead(m, m) && !M.ahead(null, b));
  assert.equal(M.passOf(m, 'B/1'), null);
  assert.equal(M.passOf(m, 'toString'), null);
  assert.deepEqual(M.passOf(m, 'C/1').actions, []);
  assert.equal(M.merge(m, { v: 1, game: 999, passes: { 'A/1': e(9) } }), m, 'an older game');
  assert.deepEqual(Object.keys(M.merge(m, { v: 1, game: 1001, passes: { 'A/1': e(1) } }).passes), ['A/1']);
});
test('a shared pass can hold nothing but a pass, and nonsense is ignored', () => {
  const sent = { at: 1, round: 1, hp: { 'B/1': 3 }, actions: [{ by: 'B/1', type: 'detonate' }] };
  assert.deepEqual(M.passOf(M.merge(null, { v: 1, game: 1000, passes: { 'B/1': sent } }), 'B/1').actions, []);
  for (const bad of [null, 5, {}, { at: 'x' }, { at: 1 }, { at: 1, round: 1, hp: { a: 'x' } }]) assert.deepEqual(M.merge(null, { v: 1, game: 1, passes: { 'B/1': bad } }).passes, {});
  for (const bad of [null, {}, { v: 2 }, { v: 1, game: 'x', passes: {} }]) assert.equal(M.merge(null, bad), null);
});
console.log(passed + ' passed');
