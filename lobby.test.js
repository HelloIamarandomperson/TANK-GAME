// Run with: node lobby.test.js
const assert = require('node:assert/strict');
const L = require('./lobby.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok   ' + name); }
  catch (e) { console.error('FAIL ' + name + '\n' + e.stack); process.exitCode = 1; }
}

const lobby = (...seats) => { const m = new Map(); for (const s of seats) m.set(s.id, s); return m; };
const none = new Set();

test('seats keep their join order and the first one hosts, online or not', () => {
  const a = lobby(L.sit('b', 'Bo', 20), L.sit('a', 'Ann', 10), L.sit('c', 'Cy', 30));
  assert.deepEqual(L.view(a).map(s => s.name), ['Ann', 'Bo', 'Cy']);
  assert.equal(L.host(a).id, 'a');
  assert.equal(L.host(a).id, 'a', 'still host with nobody online');
});

test('only the first eight are players; the ninth moves up when one leaves', () => {
  const a = lobby(...'abcdefghi'.split('').map((id, i) => L.sit(id, id, i + 1)));
  assert.equal(L.players(a).map(s => s.id).join(''), 'abcdefgh');
  a.set('b', L.leave('b', 10));
  assert.equal(L.players(a).map(s => s.id).join(''), 'acdefghi');
});

test("the board size the host picks is kept with the seats, and is nobody's seat", () => {
  const a = lobby(L.sit('a', 'Ann', 1));
  assert.equal(L.mapSize(a), null);
  L.merge(a, { seats: [L.map(15, 5)] });
  assert.equal(L.mapSize(a), 15);
  assert.equal(L.view(a).length, 1);
  L.merge(a, { seats: [L.map(9, 4)] });                  // older: ignored
  assert.equal(L.mapSize(a), 15);
});

test('the host leaving hands host to the next seat', () => {
  const a = lobby(L.sit('a', 'Ann', 1), L.sit('b', 'Bo', 2));
  a.set('a', L.leave('a', 5));
  assert.equal(L.host(a).id, 'b');
});

test('who can start: the host, or anyone seated and online while the host is away', () => {
  const a = lobby(L.sit('a', 'Ann', 1), L.sit('b', 'Bo', 2), L.sit('w', 'Wat', 3));
  assert.equal(L.canStart(a, 'a', new Set(['a', 'b'])), true);
  assert.equal(L.canStart(a, 'b', new Set(['a', 'b'])), false, 'host is here');
  assert.equal(L.canStart(a, 'b', new Set(['b'])), true, 'host is away');
  assert.equal(L.canStart(a, 'x', new Set(['x'])), false, 'not in the lobby');
});

test('ready needs two players, each with a tank', () => {
  const a = lobby(L.sit('a', 'Ann', 1));
  assert.equal(L.ready(a), false);
  a.set('b', L.sit('b', 'Bo', 2));
  a.set('a', L.pick(a.get('a'), 'blue', 3));
  assert.equal(L.ready(a), false);
  a.set('b', L.pick(a.get('b'), 'green', 4));
  assert.equal(L.ready(a), true);
});

test('two picks of the same tank: the earlier pick keeps it', () => {
  const a = lobby(L.sit('a', 'Ann', 1), L.sit('b', 'Bo', 2));
  a.set('b', L.pick(a.get('b'), 'blue', 5));
  a.set('a', L.pick(a.get('a'), 'blue', 6));
  const v = L.view(a);
  assert.equal(v.find(s => s.id === 'b').color, 'blue');
  assert.equal(v.find(s => s.id === 'a').color, null);
});

test('merging keeps the newest version of each seat, from either side', () => {
  const a = lobby(L.sit('a', 'Ann', 1), L.sit('b', 'Bo', 2));
  const b = lobby(L.sit('a', 'Ann', 1), L.sit('b', 'Bo', 2));
  a.set('a', L.pick(a.get('a'), 'blue', 10));           // Ann picks on one page
  b.set('b', L.pick(b.get('b'), 'green', 11));          // Bo picks on another at the same time
  b.set('c', L.sit('c', 'Cy', 12));
  assert.equal(L.merge(a, L.record(b)), true);
  assert.equal(L.ahead(a, L.record(b)), true, 'a still has Ann\'s pick for b');
  assert.equal(L.merge(b, L.record(a)), true);
  assert.equal(L.ahead(a, L.record(b)), false);
  for (const m of [a, b]) {
    assert.deepEqual(L.view(m).map(s => [s.id, s.color]), [['a', 'blue'], ['b', 'green'], ['c', null]]);
  }
  assert.equal(L.merge(a, L.record(b)), false, 'nothing new');
});

test('a removed seat stays removed until its owner sits again', () => {
  const a = lobby(L.sit('a', 'Ann', 1), L.sit('b', 'Bo', 2));
  const old = L.record(a);
  a.set('b', L.leave('b', 5));
  L.merge(a, old);                                       // an older copy does not bring Bo back
  assert.deepEqual(L.view(a).map(s => s.id), ['a']);
  a.set('b', L.sit('b', 'Bo', 9));
  assert.deepEqual(L.view(a).map(s => s.id), ['a', 'b']);
});

test('coming back takes the free seat with your name', () => {
  const a = lobby(L.sit('a', 'Ann', 1), L.sit('b', 'Bo', 2));
  assert.equal(L.seatFor(a, ' bo ', none), 'b');
  assert.equal(L.seatFor(a, 'Bo', new Set(['b'])), null, 'someone online has it');
  assert.equal(L.seatFor(a, 'Cy', none), null);
  a.set('c', L.sit('c', 'Bo', 3));
  assert.equal(L.seatFor(a, 'Bo', none), null, 'two seats with that name: ask instead');
});

test('with several free seats of that name, each is offered with its place', () => {
  const a = lobby(L.sit('a', 'Bo', 1), L.sit('b', 'Ann', 2), L.sit('c', 'bo', 3));
  a.set('c', L.pick(a.get('c'), 'green', 4));
  const free = L.freeSeats(a, 'Bo', none);
  assert.deepEqual(free.map(s => [s.id, s.place, s.color]), [['a', 0, null], ['c', 2, 'green']]);
  assert.deepEqual(L.freeSeats(a, 'Bo', new Set(['a'])).map(s => s.id), ['c'], 'one is online, so only the other is free');
  assert.equal(L.seatFor(a, 'Bo', new Set(['a'])), 'c');
  a.set('c', L.leave('c', 9));
  assert.deepEqual(L.freeSeats(a, 'Bo', none).map(s => s.id), ['a'], 'a seat that left is not offered');
});

test('bad records are ignored', () => {
  const a = lobby(L.sit('a', 'Ann', 1));
  assert.equal(L.merge(a, null), false);
  assert.equal(L.merge(a, { seats: [null, { id: 5 }, { id: 'x' }] }), false);
  assert.deepEqual(L.view(a).map(s => s.id), ['a']);
});

console.log(`\n${passed} passed`);
