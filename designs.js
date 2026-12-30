// Tank designs. A player's "color" is either a preset's name or a custom design written as text:
//   c:HULL,TREADS,TURRET,GUN,PATTERN,PATTERNCOLOUR      (colours as 6 hex digits, PATTERN as its name)
// No DOM, so it can be tested with `node designs.test.js`.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Designs = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // The first four were sampled from the original svg. Games before version 3 only have these.
  const PRESETS = {
    yellow: { body: '#ffd966', dark: '#f1c232', light: '#ffe599', tag: '#ffd966', edge: '#ffb300', name: '#ffd966', pick: '#fff2cc', line: '#bf9000' },
    purple: { body: '#b08afe', dark: '#8e61eb', light: '#d0bcff', tag: '#8e61eb', edge: '#a23cff', name: '#b08afe', pick: '#d9d2e9', line: '#674ea7' },
    blue:   { body: '#cfe2f3', dark: '#a4c2f4', light: '#e8f2fb', tag: '#cfe2f3', edge: '#0091ff', name: '#9fc5e8', pick: '#cfe2f3', line: '#1155cc' },
    green:  { body: '#38761d', dark: '#6aa84f', light: '#93c47d', tag: '#b6d7a8', edge: '#1fd11f', name: '#93c47d', pick: '#d9ead3', line: '#38761d' },
    red:    { body: '#e06666', dark: '#cc0000', light: '#ea9999', tag: '#ea9999', edge: '#e00000', name: '#ea9999', pick: '#f4cccc', line: '#990000' },
    orange: { body: '#f6a04d', dark: '#e07a1a', light: '#f9cb9c', tag: '#f9cb9c', edge: '#ff6d01', name: '#f9cb9c', pick: '#fce5cd', line: '#b45f06' },
    pink:   { body: '#ff8fc7', dark: '#e0549f', light: '#ffc2e0', tag: '#ffc2e0', edge: '#ff1493', name: '#ffc2e0', pick: '#ffe0ef', line: '#a61c6b' },
    teal:   { body: '#2ab7a9', dark: '#1a7a70', light: '#7fd8cf', tag: '#a2e0da', edge: '#00a896', name: '#a2e0da', pick: '#d5f3f0', line: '#0b6e63' }
  };
  const NAMES = Object.keys(PRESETS);
  // The lobby only offers the original four. The rest stay for hot-seat games with more than four players, and for
  // lobbies, games and replays that already use them.
  const OFFERED = NAMES.slice(0, 4);
  // Hull patterns are switched off for now. ui.js can still draw 'stripes', 'bands', 'checks', 'dots', 'diagonal'
  // and 'half': to bring them back, list them here and give the designer their buttons again.
  const PATTERNS = ['plain'];

  const CODE = new RegExp(`^c:([0-9a-f]{6}),([0-9a-f]{6}),([0-9a-f]{6}),([0-9a-f]{6}),(${PATTERNS.join('|')}),([0-9a-f]{6})$`);
  const valid = color => typeof color === 'string' && (Object.prototype.hasOwnProperty.call(PRESETS, color) || CODE.test(color));

  // d = { hull, treads, turret, gun, pattern, ink } with colours as '#rrggbb'
  function encode(d) {
    const hex = v => String(v).replace('#', '').toLowerCase();
    return `c:${hex(d.hull)},${hex(d.treads)},${hex(d.turret)},${hex(d.gun)},${d.pattern},${hex(d.ink)}`;
  }
  function decode(color) {
    const m = CODE.exec(color);
    if (m) return { hull: '#' + m[1], treads: '#' + m[2], turret: '#' + m[3], gun: '#' + m[4], pattern: m[5], ink: '#' + m[6] };
    const p = PRESETS[color] || PRESETS.yellow;
    return { hull: p.body, treads: p.dark, turret: p.dark, gun: p.body, pattern: 'plain', ink: '#ffffff' };
  }

  // ---- shades ----
  function hsl(hex) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    if (!d) return [0, 0, l * 100];
    const h = (max === r ? (g - b) / d % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
    return [Math.round((h + 360) % 360), d / (1 - Math.abs(2 * l - 1)) * 100, l * 100];
  }
  const css = (h, s, l) => `hsl(${Math.round(h)},${Math.round(s)}%,${Math.round(Math.max(4, Math.min(96, l)))}%)`;
  const shade = (hex, by) => { const [h, s, l] = hsl(hex); return css(h, s, l + by); };

  // one colour for every part, the way the designer's "one colour" button does it
  function solid(hex) {
    const dark = toHex(...adjust(hex, -16));
    return { hull: hex, treads: dark, turret: dark, gun: hex, pattern: 'plain', ink: '#ffffff' };
  }
  const adjust = (hex, by) => { const [h, s, l] = hsl(hex); return [h, s, Math.max(4, Math.min(96, l + by))]; };
  function toHex(h, s, l) {
    const a = s / 100 * Math.min(l / 100, 1 - l / 100);
    return '#' + [0, 8, 4].map(n => {
      const k = (n + h / 30) % 12;
      return Math.round(255 * (l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0');
    }).join('');
  }

  // ---- the colour wheel: hue round the edge, strength out from the white middle, and how dark it all is ----
  // h in degrees, s and v from 0 to 1
  function toHsv(hex) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    const h = !d ? 0 : (max === r ? (g - b) / d % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
    return [(h + 360) % 360, max ? d / max : 0, max];
  }
  function fromHsv(h, s, v) {
    return '#' + [5, 3, 1].map(n => {
      const k = (n + h / 60) % 6;
      return Math.round(255 * v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1)))).toString(16).padStart(2, '0');
    }).join('');
  }

  // what someone typed as a hex colour, with or without the #, as '#rrggbb', or null
  function parseHex(text) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(text).trim());
    return m ? '#' + m[1].toLowerCase() : null;
  }

  // Around each colour already taken is a circle on the wheel that nobody else can pick in. CLOSE is its radius,
  // as a part of the wheel's. Darkness does not come into it.
  const CLOSE = 0.18;
  const onWheel = (h, s) => [s * Math.cos(h * Math.PI / 180), s * Math.sin(h * Math.PI / 180)];
  // which of the taken colours (design hull colours) the wheel position (h, s) is too close to, or -1
  function tooClose(h, s, taken) {
    const [x, y] = onWheel(h, s);
    return taken.findIndex(hex => {
      const [th, ts] = toHsv(hex), [tx, ty] = onWheel(th, ts);
      return Math.hypot(x - tx, y - ty) < CLOSE;
    });
  }
  // the allowed wheel position nearest to (h, s), as [h, s]
  function nearestFree(h, s, taken) {
    const [x, y] = onWheel(h, s);
    for (let out = 0; out <= 2; out += 0.02) {
      for (let a = 0; a < 360; a += 5) {
        const px = x + out * Math.cos(a * Math.PI / 180), py = y + out * Math.sin(a * Math.PI / 180);
        const hue = (Math.atan2(py, px) * 180 / Math.PI + 360) % 360, strength = Math.hypot(px, py);
        if (strength <= 1 && tooClose(hue, strength, taken) < 0) return [hue, strength];
      }
    }
    return [h, s];
  }

  // ---- dark mode: a player's lines and cell backgrounds on the dark board ----
  const DARK_BOARD = '#1b1d21';                            // --paper in index.html
  function luminance(hex) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  function contrast(a, b) {
    const [x, y] = [luminance(a), luminance(b)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }
  // the same colour, made just light enough to see as a line on the dark board
  function lineOnDark(hex) {
    let [h, s, l] = hsl(hex);
    while (l < 92 && contrast(toHex(h, s, l), DARK_BOARD) < 5) l++;
    return toHex(h, s, l);
  }
  function onDark(v, hex) {
    const [h, s] = hsl(hex), line = lineOnDark(hex);
    return Object.assign(v, { edge: line, line, pick: toHex(h, Math.min(s, 55), 22) });
  }

  // Everything the screen needs to draw a player in this colour or design. dark = for the dark board.
  function look(color, dark) {
    const v = lookLight(color);
    return dark ? onDark(v, Object.prototype.hasOwnProperty.call(PRESETS, color) ? PRESETS[color].edge : v.hull) : v;
  }
  function lookLight(color) {
    if (Object.prototype.hasOwnProperty.call(PRESETS, color)) {
      const p = PRESETS[color];
      return Object.assign({ hull: p.body, hull2: p.light, treads: p.dark, turret: p.dark, gun: p.body, pattern: 'plain', ink: '#ffffff', text: '#000' }, p);
    }
    const d = decode(color), [h, s, l] = hsl(d.hull);
    const edge = css(h, s, Math.max(30, Math.min(48, l)));     // strong enough to see as a line on white
    return Object.assign(d, {
      body: d.hull, hull2: shade(d.hull, 13), dark: d.treads, light: shade(d.hull, 13),
      tag: d.hull, name: d.hull, edge, line: edge, pick: css(h, s, 90), text: l < 50 ? '#fff' : '#000'
    });
  }

  return { PRESETS, NAMES, OFFERED, PATTERNS, valid, encode, decode, solid, look, toHsv, fromHsv, parseHex, CLOSE, tooClose, nearestFree, contrast, DARK_BOARD };
});
