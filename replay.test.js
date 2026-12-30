// Run with: node replay.test.js
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const R = require('./rules.js');
const Replay = require('./replay.js');

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('ok   ' + name); }
  catch (e) { console.error('FAIL ' + name + '\n' + e.stack); process.exitCode = 1; }
}

// A random but legal game. Tanks drift towards the middle, so that they meet.
function randomGame(seed, players, version = R.VERSION) {
  let n = seed;
  const rnd = () => (n = (n * 48271) % 2147483647) / 2147483647;
  const pick = a => a[Math.floor(rnd() * a.length)];
  const roster = ['Ann', 'Bo', 'Cy', 'Di', 'Ed', 'Flo', 'Gus', 'Hal'].slice(0, players).map(x => ({ id: 'secret-' + x, name: x }));
  let s = R.createGame(roster, 1700000000000 + seed, version);
  while (s.phase === 'placing') {
    const by = R.placerOf(s), cells = [];
    while (cells.length < R.placeCount(s)) cells.push(pick(R.placeTargets(s, cells)));
    s = R.applyTurn(s, [{ by, type: 'place', cells }]).state;
  }
  for (let turns = 0; s.phase === 'playing' && turns < 250; turns++) {
    const acts = [];
    let d = s;
    while (d.phase === 'playing' && d.players[d.turn].alive && rnd() < 0.8) {
      const me = d.players[d.turn], stars = R.starsOf(me), targets = R.giveTargets(d, me.id);
      const open = R.shootTargets(d, me.id).filter(t => !d.shot.includes(t.id)), tradable = targets.filter(t => !R.tradeProblem(d, me, t));
      const moves = R.moveTargets(d, me.id), toMiddle = c => Math.abs(c.x - 6) + Math.abs(c.y - 6);
      const roll = rnd();
      let a;
      if (version > 1 && roll < 0.03 && turns > 20) a = { type: 'detonate' };
      else if (!stars) break;
      else if (open.length && roll < 0.4) a = { type: 'shoot', target: pick(open).id };
      else if (tradable.length && roll < 0.55) a = { type: 'trade', target: pick(tradable).id };
      else if (roll < 0.6 || !moves.length) a = { type: 'range' };
      else {
        const c = rnd() < 0.6 ? moves.slice().sort((x, y) => toMiddle(x) - toMiddle(y))[Math.floor(rnd() * 3)] || moves[0] : pick(moves);
        a = { type: 'move', to: { x: c.x, y: c.y } };
      }
      a.by = me.id;
      d = R.apply(d, a).state;
      acts.push(a);
    }
    s = R.applyTurn(s, acts).state;
  }
  return s;
}

const fakeStorage = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };
const code = obj => 'TTR1:' + zlib.deflateRawSync(JSON.stringify(obj)).toString('base64');
// what a replay shows at one step, ignoring seat ids
const board = s => ({ round: s.round, turn: s.turn, phase: s.phase, players: s.players.map(p => [p.name, p.color, p.x, p.y, p.hp, p.range, p.ap, p.blue || 0, p.alive, p.facing || 0]) });
const fingerprint = game => crypto.createHash('sha256').update(JSON.stringify(Replay.steps(game.history).map(i => {
  const s = R.rewind(game, i);
  return [s.round, s.turn, s.phase, s.players.map(p => [p.x, p.y, p.hp, p.range, p.ap, p.blue, p.alive, p.facing || 0])];
}))).digest('hex');
const winnerSeat = s => s.players.findIndex(p => R.ownerOf(p) === s.winner);

(async () => {
  const lengths = [];
  await test('a copied game comes back the same at every step', async () => {
    for (let seed = 1; seed <= 100; seed++) {
      const version = 1 + seed % 3, game = randomGame(seed, 2 + seed % (version > 2 ? 7 : 3), version);
      if (!game.history.length) continue;
      const text = await Replay.pack(game);
      lengths.push(text.length);
      const back = await Replay.unpack(text);
      assert.deepEqual(back.history, game.history, 'seed ' + seed);
      assert.equal(winnerSeat(back), winnerSeat(game));
      assert.equal(back.v, game.v);
      for (const i of Replay.steps(game.history)) assert.deepEqual(board(R.rewind(back, i)), board(R.rewind(game, i)), `seed ${seed}, step ${i}`);
    }
  });

  await test('the code leaves out the players\' seat ids', async () => {
    const text = await Replay.pack(randomGame(5, 4));
    assert.ok(!zlib.inflateRawSync(Buffer.from(text.slice(5), 'base64')).toString().includes('secret'));
  });

  await test('a code survives being wrapped onto lines or put in backticks', async () => {
    const text = await Replay.pack(randomGame(5, 4));
    const wrapped = '`' + text.match(/.{1,40}/g).join('\n') + '`\n';
    assert.equal((await Replay.unpack(wrapped)).history.length, (await Replay.unpack(text)).history.length);
  });

  await test('broken, cut off or made-up codes are refused', async () => {
    const good = await Replay.pack(randomGame(5, 4));
    const base = () => Replay.compact(randomGame(5, 4, 1));
    const base2 = () => Replay.compact(randomGame(5, 4, 2));
    const bad = ['', 'hello', good.slice(0, good.length / 2), code(null), code({}),
      code(Object.assign(base(), { u: 7 })),
      code(Object.assign(base(), { h: [] })),
      code(Object.assign(base(), { h: [[1, 's', 9, 0, 0, 0]] })),
      code(Object.assign(base(), { h: [[1, 'z', 0]] })),
      code(Object.assign(base(), { h: [[1, 'm', 0, [1, 2, 3]]] })),
      code(Object.assign(base(), { p: base().p.map(p => [p[0], 'red"><img src=x>', ...p.slice(2)]) })),
      code({ pad: 'x'.repeat(2e6) }),
      code(Object.assign(base2(), { p: base2().p.slice(1) })),                        // a tank short
      code(Object.assign(base2(), { h: [[1, 's', 0, 7, 0, 0]] })),                    // an impossible shot
      code(Object.assign(base2(), { h: [[9, 'r', 3, 3], [1, 'r', 0, 3]] })),          // turns out of order
      code(Object.assign(base2(), { b: { round: 1 } }))];
    for (const text of bad) await assert.rejects(Replay.unpack(text), /replay code/, text.slice(0, 40));
  });

  await test('steps skip the earlier range-ups that share a log line', async () => {
    assert.deepEqual(Replay.steps([[1, 'r', 0, 3], [1, 'r', 0, 4], [1, 'p', 1], [1, 'r', 2, 3], [2, 'r', 2, 4]]), [1, 2, 3, 4]);
  });

  await test('past games: one entry per game, newest first, older copies ignored, capped', async () => {
    const store = fakeStorage();
    const a = randomGame(5, 4), b = randomGame(6, 3);
    Replay.save(store, R.createGame([{ id: 'x', name: 'X' }, { id: 'y', name: 'Y' }], 5), 'NEW', false);   // nothing happened yet
    assert.equal(Replay.saved(store).length, 0);
    Replay.save(store, a, 'AAAAA', false);
    Replay.save(store, b, 'BBBBB', true);
    Replay.save(store, Object.assign({}, a, { seq: a.seq - 1, round: 1 }), 'AAAAA', false);
    assert.deepEqual(Replay.saved(store).map(g => g.room), ['BBBBB', 'AAAAA']);
    Replay.save(store, Object.assign({}, a, { seq: a.seq + 1 }), 'AAAAA', false);
    assert.deepEqual(Replay.saved(store).map(g => g.room), ['AAAAA', 'BBBBB']);
    assert.equal(Replay.expand(Replay.saved(store)[0].game).history.length, a.history.length);
    for (let i = 0; i < 40; i++) Replay.save(store, a, 'R' + i, false);
    assert.equal(Replay.saved(store).length, Replay.KEEP);
    assert.deepEqual(Replay.saved({ getItem: () => 'not json' }), []);
  });

  // A real version 1 replay (36 steps, every kind of log line, turns in and out of the grey centre) and a fingerprint of every board it shows.
  // NEVER update these two to make the test pass: old replays must keep playing back exactly like this.
  // If it fails, a change has altered version 1: give the change a new version instead (see rules.js).
  const V1_CODE = 'TTR1:VVLLbsMwDPsXnVlAcvxIc9t+w/BtBQasL3TrgmHYvw+SlaTNwaApkpId/9I3TQL6okkK+5c5g240SQLdrXyxdbb1zdYrTbXSy/lMoJ/D8XiZCQkBjAIGQ7Dbc0Ol1wuBrvfb9XhQRURAgUDA2MnIrYHeNUu0JRhDg2MxHEAn5WtPVYNyVo8NdXCf45PyVXQQ4a6OrkgrFsNpSdZZQtcmr+eGmt3n2JO5JwdVF1eUFYvhUe8H3NHqCxi7bb80DtY46ImbyfegT7Jzjkb3vWwy1l/1IFCiNxgtP2q+yNYgYHhs4CXTR2TXr3c8IOhffCBFz65KvbEG8YpPlXr2sPj1BWRI20jzJxTvNNj8as09Ky7WrLfureNiLYj6ZoxMm3IbMq33kewFKPE8WwJ90NN2Jp3w7x8=';
  const V1_BOARDS = '5617acf283ec86c947c491be5aa9410b378a26eded88993ad69addcc21ddc429';
  await test('the saved version 1 replay still plays back exactly as it did', async () => {
    const game = await Replay.unpack(V1_CODE);
    assert.equal(game.v, 1);
    const boards = Replay.steps(game.history).map(i => {
      const s = R.rewind(game, i);
      return [s.round, s.turn, s.phase, s.players.map(p => [p.x, p.y, p.hp, p.range, p.ap, p.alive, p.facing || 0])];
    });
    assert.equal(crypto.createHash('sha256').update(JSON.stringify(boards)).digest('hex'), V1_BOARDS);
  });

  await test('the version is stored, and a replay from before version numbers counts as version 1', async () => {
    assert.equal(Replay.compact(randomGame(5, 4)).v, R.VERSION);
    const data = Replay.compact(randomGame(5, 4, 1));
    delete data.v;
    assert.equal((await Replay.unpack(code(data))).v, 1);
  });

  await test('a replay from a newer version asks for a newer version', async () => {
    const data = Replay.compact(randomGame(5, 4));
    const newer = [code(Object.assign({}, data, { v: R.VERSION + 1 })),
      code({ v: R.VERSION + 1, something: 'laid out differently' }),
      'TTR2:' + Buffer.from('packed some other way').toString('base64')];
    for (const text of newer) await assert.rejects(Replay.unpack(text), { message: R.NEWER }, text.slice(0, 40));
  });

  // The same for version 2: two tanks each, black and blue stars, detonating. Never update these two either.
  const V2_CODE = 'TTR1:ZVPLbsMwDPsXnVnA8iNOctt+w/CtBQa0a4OuXTEM+/dBkuN0WA+FTFM0RTvf9EmzB91o5uzsF5Jj0JVmdqA7zQ50oZlBD/3fa8NCcyn0cj4T6OtwOl0ehIQEhwQPB48dxwGuotDrhUDL/bqcDoQJjIAIB4ZDTEb5K5QRZE+FGLvowP90hOOVJzoOrlbQm7hi0DvBocgWw9eKhjEKC5tF0NCF4K26EYI0qGBF0VR0Ej2gI2Kf/UZqutI2qYsGelE1C6Kb7EjbCygqYW68tQUJHQ6h1/xU+7VeSKu4Tskag04Znw2aZ4NkJXE15CoONhFzo7E4uR+RSqu8pRw3jFGmRm6guoudEITAyCY0bEIREalhOmm0eiG936HfxtCnzI2ZrO5Zm08UX3Wm3OKKnebFDWOAl5dSDf8gTSGv0mY2q1kNcFzNRn3McmrVc0Zt5t48dq9jezm6o9xJuRJ4VsbUH5K+687Y1CbQkZ5Xq7FuXj7FvQaBhLIix4a05UNyrD+/';
  const V2_BOARDS = 'a1cc07c2f990b5519358f072ee363a9e2b4c8247b0c8571d7a0c7f3b211605ba';
  await test('the saved version 2 replay still plays back exactly as it did', async () => {
    const game = await Replay.unpack(V2_CODE);
    assert.equal(game.v, 2);
    assert.equal(fingerprint(game), V2_BOARDS);
  });

  lengths.sort((x, y) => x - y);
  console.log(`\ncode length in characters: median ${lengths[lengths.length >> 1]}, longest ${lengths[lengths.length - 1]}`);
  console.log(`${passed} passed`);
})();

// ---- version 3: chosen board size, placed tanks, custom designs ----
(async () => {
  const V = require('./rules.js'), P = require('./replay.js'), Ds = require('./designs.js'), same = require('node:assert/strict');
  const design = Ds.encode(Ds.solid('#1c4587'));
  let s = V.createGame([{ id: 'a', name: 'Ann', color: design }, { id: 'b', name: 'Bob', color: 'teal' }], 5, 3, { size: 9, placeOrder: ['b', 'a'] });
  const step = () => {
    const by = V.placerOf(s), cells = [];
    while (cells.length < 3) cells.push(V.placeTargets(s, cells)[0]);
    s = V.applyTurn(s, [{ by, type: 'place', cells }]).state;
  };
  step();
  let back = await P.unpack(await P.pack(s));
  same.deepEqual([back.phase, back.size, back.placing], ['placing', 9, 1]);
  step();
  s = V.applyTurn(s, [{ by: s.players[s.turn].id, type: 'range' }]).state;
  back = await P.unpack(await P.pack(s));
  same.deepEqual(back.players.map(p => [p.x, p.y, p.range, p.color]), s.players.map(p => [p.x, p.y, p.range, p.color]));
  same.deepEqual(V.rewind(back, 0).players.filter(p => p.x !== null).length, 3);
  console.log('ok   version 3 replay: placing, board size and custom designs');

  // version 4: one tank at a time, in a hydra draft
  s = V.createGame(['a', 'b', 'c'].map(id => ({ id, name: id })), 5, 4, { placeOrder: ['c', 'a', 'b'] });
  const put = () => { s = V.applyTurn(s, [{ by: V.placerOf(s), type: 'place', cells: [V.placeTargets(s)[0]] }]).state; };
  for (let i = 0; i < 4; i++) put();
  back = await P.unpack(await P.pack(s));
  same.deepEqual([back.phase, back.placing, back.placeOrder.join()], ['placing', 4, 'p3,p1,p2,p2,p1,p3,p2,p1,p3']);
  same.equal(V.placerOf(back), 'p1');
  const bad = P.compact(s);
  bad.q = [2, 0, 1, 2, 0, 1, 2, 0, 1];                  // not a hydra draft
  same.throws(() => P.expand(bad));
  while (s.phase === 'placing') put();
  s = V.applyTurn(s, [{ by: s.players[s.turn].id, type: 'range' }]).state;
  back = await P.unpack(await P.pack(s));
  same.deepEqual(back.players.map(p => [p.x, p.y, p.range]), s.players.map(p => [p.x, p.y, p.range]));
  same.equal(V.rewind(back, 4).players.filter(p => p.x !== null).length, 5);
  console.log('ok   version 4 replay: tanks placed one at a time in a hydra draft');

  // replay codes with other numbers of tanks, half way through the set-up and after it
  for (const [people, tanks] of [[2, 1], [5, 6], [8, 8]]) {
    V.RULESETS[4].tanks = tanks;
    try {
      s = V.createGame(Array.from({ length: people }, (_, i) => ({ id: 'x' + i, name: 'x' + i })), 5, 4);
      const half = Math.floor(people * tanks / 2);
      for (let i = 0; i < half; i++) put();
      back = P.expand(JSON.parse(JSON.stringify(P.compact(s))));
      same.deepEqual([back.phase, back.placing, V.placerOf(back).slice(1) - 1], ['placing', half, +V.placerOf(s).slice(1)]);
      while (s.phase === 'placing') put();
      back = P.expand(JSON.parse(JSON.stringify(P.compact(s))));
      same.deepEqual(back.players.map(p => [p.x, p.y, p.num]), s.players.map(p => [p.x, p.y, p.num]));
      same.equal(V.rewind(back, half).players.filter(p => p.x !== null).length, half + 1);
    } finally { V.RULESETS[4].tanks = 3; }
  }
  console.log('ok   version 4 replay: also with 1, 6 or 8 tanks each');
})().catch(e => { console.error(e); process.exit(1); });
