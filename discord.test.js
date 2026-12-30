// Discord ping tests: node discord.test.js
const assert = require('node:assert/strict');
const D = require('./discord.js');
const R = require('./rules.js');
const Replay = require('./replay.js');

const HOOK = 'https://discord.com/api/webhooks/123456/abc-DEF_9';
const game = () => R.createGame([{ id: 'a', name: 'Ann' }, { id: 'b', name: '@everyone' }], 1, 2);
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('only Discord webhook links are used', () => {
  assert.ok(D.valid(HOOK));
  assert.ok(D.valid(HOOK.replace('discord.com', 'ptb.discord.com')));
  for (const bad of ['', null, 'http://discord.com/api/webhooks/1/a', 'https://evil.com/api/webhooks/1/a',
    'https://discord.com.evil.com/api/webhooks/1/a', HOOK + '?x=1']) assert.ok(!D.valid(bad), String(bad));
});

test('the message names whose turn it is', () => {
  assert.equal(D.text(game(), 'ABCDE'), '**Ann**, it is your turn (tank 1). Round 1, room ABCDE');
  assert.match(D.text(game(), 'ABCDE', 'https://x.test/?room=ABCDE'), /<https:\/\/x\.test\/\?room=ABCDE>$/);
});

test('while tanks are being placed, the message names who places next', () => {
  const s = R.createGame([{ id: 'a', name: 'Ann' }, { id: 'b', name: 'Bob' }], 1, 3, { placeOrder: ['b', 'a'] });
  assert.equal(D.text(s, 'R'), '**Bob**, it is your turn to place your tanks, room R');
  const h = R.createGame([{ id: 'a', name: 'Ann' }, { id: 'b', name: 'Bob' }], 1, 4, { placeOrder: ['b', 'a'] });
  assert.equal(D.text(h, 'R'), '**Bob**, it is your turn to place a tank, room R');
});

test('a finished game names the winner or says draw, and names cannot format or mention', () => {
  const s = Object.assign(game(), { phase: 'over', winner: 'b' });
  assert.match(D.text(s, 'R'), /^\*\*\\@everyone\*\* wins!/);
  s.winner = null;
  assert.match(D.text(s, 'R'), /^The game is a draw/);
});

test('sending mentions nobody, and fails quietly', async () => {
  let sent;
  assert.equal(await D.send(HOOK, 'hi', async (url, o) => { sent = [url, JSON.parse(o.body)]; return { ok: true }; }), true);
  assert.deepEqual(sent, [HOOK, { content: 'hi', allowed_mentions: { parse: [] } }]);
  assert.equal(await D.send(HOOK, 'hi', async () => { throw new Error('offline'); }), false);
  assert.equal(await D.send('https://evil.com/', 'hi', () => assert.fail('must not post')), false);
});

test('the link stays through a turn and is left out of replay codes', async () => {
  const s = R.applyTurn(Object.assign(game(), { hook: HOOK }), []).state;
  assert.equal(s.hook, HOOK);
  assert.equal((await Replay.unpack(await Replay.pack(s))).hook, undefined);
});

(async () => {
  let passed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); passed++; console.log('ok   ' + name); }
    catch (e) { process.exitCode = 1; console.log('FAIL ' + name); console.error(e); }
  }
  console.log(`\n${passed} passed`);
})();
