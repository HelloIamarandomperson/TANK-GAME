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

// A random but legal game.
function randomGame(seed, players) {
  let n = seed;
  const rnd = () => (n = (n * 48271) % 2147483647) / 2147483647;
  const pick = a => a[Math.floor(rnd() * a.length)];
  let s = R.createGame(['Ann', 'Bo', 'Cy', 'Di'].slice(0, players).map(x => ({ id: 'secret-' + x, name: x })), 1700000000000 + seed);
  for (let turns = 0; s.phase === 'playing' && turns < 150; turns++) {
    const acts = [];
    let d = s;
    while (d.phase === 'playing' && d.players[d.turn].ap > 0 && rnd() < 0.75) {
      const me = d.players[d.turn], targets = R.inRange(d, me.id), open = targets.filter(t => !d.shot.includes(t.id));
      const roll = rnd(), moves = R.moveTargets(d, me.id);
      let a;
      if (open.length && roll < 0.4) a = { type: 'shoot', target: pick(open).id };
      else if (targets.length && roll < 0.5) a = { type: 'trade', target: pick(targets).id };
      else if (roll < 0.6 || !moves.length) a = { type: 'range' };
      else { const c = pick(moves); a = { type: 'move', to: { x: c.x, y: c.y } }; }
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
const board = s => ({ round: s.round, turn: s.turn, phase: s.phase, players: s.players.map(p => [p.name, p.color, p.x, p.y, p.hp, p.range, p.ap, p.alive, p.facing || 0]) });

(async () => {
  const lengths = [];
  await test('a copied game comes back the same at every step', async () => {
    for (let seed = 1; seed <= 100; seed++) {
      const game = randomGame(seed, 2 + seed % 3);
      if (!game.history.length) continue;
      const text = await Replay.pack(game);
      lengths.push(text.length);
      const back = await Replay.unpack(text);
      assert.deepEqual(back.history, game.history, 'seed ' + seed);
      assert.equal(back.players.findIndex(p => p.id === back.winner), game.players.findIndex(p => p.id === game.winner));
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
    const base = () => Replay.compact(randomGame(5, 4));
    const bad = ['', 'hello', good.slice(0, good.length / 2), code(null), code({}),
      code(Object.assign(base(), { u: 7 })),
      code(Object.assign(base(), { h: [] })),
      code(Object.assign(base(), { h: [[1, 's', 9, 0, 0, 0]] })),
      code(Object.assign(base(), { h: [[1, 'z', 0]] })),
      code(Object.assign(base(), { h: [[1, 'm', 0, [1, 2, 3]]] })),
      code(Object.assign(base(), { p: base().p.map(p => [p[0], 'red"><img src=x>', ...p.slice(2)]) })),
      code({ pad: 'x'.repeat(2e6) })];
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
    const game = randomGame(5, 4), data = Replay.compact(game);
    assert.equal(data.v, R.VERSION);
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

  lengths.sort((x, y) => x - y);
  console.log(`\ncode length in characters: median ${lengths[lengths.length >> 1]}, longest ${lengths[lengths.length - 1]}`);
  console.log(`${passed} passed`);
})();
