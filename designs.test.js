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
// no picking inside the circle round a taken colour
const [h, sat] = D.toHsv('#e06666');
assert.equal(D.tooClose(h, sat, ['#38761d', '#e06666']), 1);
assert.equal(D.tooClose(h, sat + D.CLOSE + 0.01, ['#e06666']), -1);
assert.equal(D.tooClose(h, sat, []), -1);
const taken = ['#e06666', '#ff0000', '#ffffff'];
for (const c of taken) assert.equal(D.tooClose(...D.nearestFree(...D.toHsv(c).slice(0, 2), taken), taken), -1);
console.log('designs: all passed');
