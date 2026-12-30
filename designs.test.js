// Tank design tests: node designs.test.js
const assert = require('node:assert/strict');
const D = require('./designs.js');

const d = { hull: '#2ab7a9', treads: '#1c4587', turret: '#1c4587', gun: '#ffd966', pattern: 'plain', ink: '#ffffff' };
assert.equal(D.decode(D.encode(d)).pattern, 'plain');
assert.deepEqual(D.decode(D.encode(d)), d);
assert.ok(D.valid('yellow') && D.valid('teal') && D.valid(D.encode(d)) && D.valid(D.encode(D.solid('#222222'))));
for (const bad of ['', null, 'mauve', 'toString', 'c:123', D.encode(d) + '"', D.encode(d).replace('plain', 'diagonal')]) assert.ok(!D.valid(bad), String(bad));
assert.equal(D.look('yellow').hull, '#ffd966');
assert.equal(D.look(D.encode(d)).text, '#fff');
assert.equal(D.look(D.encode(D.solid('#222222'))).text, '#fff');
// the colour wheel: there and back again
for (const c of ['#2ab7a9', '#ffd966', '#222222', '#ffffff', '#ff0000', '#808080']) assert.equal(D.fromHsv(...D.toHsv(c)), c);
assert.equal(D.fromHsv(120, 1, 1), '#00ff00');
assert.deepEqual(D.OFFERED, ['yellow', 'purple', 'blue', 'green']);
assert.ok(D.valid('red'));       // no longer offered, but old games still use it
// typed colours
for (const t of ['#2ab7a9', '2AB7A9', ' #2Ab7a9 ']) assert.equal(D.parseHex(t), '#2ab7a9');
for (const t of ['', '#2ab', '2ab7a', '#2ab7a9f', 'red', '#gggggg', null]) assert.equal(D.parseHex(t), null, String(t));
// none of the offered colours is too close to another
for (const c of D.OFFERED) {
  const rest = D.OFFERED.filter(o => o !== c).map(o => D.PRESETS[o].body);
  assert.equal(D.tooClose(...D.toHsv(D.PRESETS[c].body).slice(0, 2), rest), -1, c);
}
// no picking inside the circle round a taken colour
const [h, sat] = D.toHsv('#e06666');
assert.equal(D.tooClose(h, sat, ['#38761d', '#e06666']), 1);
assert.equal(D.tooClose(h, sat + D.CLOSE + 0.01, ['#e06666']), -1);
assert.equal(D.tooClose(h, sat, []), -1);
const taken = ['#e06666', '#ff0000', '#ffffff'];
for (const c of taken) assert.equal(D.tooClose(...D.nearestFree(...D.toHsv(c).slice(0, 2), taken), taken), -1);
// dark mode: every player's line shows on the dark board, and light mode is untouched by asking for it
for (const c of [...D.NAMES, ...['#000000', '#0a0a0a', '#1b2a8a', '#0000ff', '#ffffff', '#808080', '#660000'].map(h => D.encode(D.solid(h)))]) {
  const light = JSON.stringify(D.look(c));
  assert.ok(D.contrast(D.look(c, true).edge, D.DARK_BOARD) >= 4.5, c);
  assert.ok(D.contrast('#e9ebee', D.look(c, true).pick) >= 4.5, c);      // the words in the current tank's cell
  assert.equal(JSON.stringify(D.look(c)), light);
}

console.log('designs: all passed');
