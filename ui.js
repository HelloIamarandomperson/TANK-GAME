// Renders the whole game as one SVG laid out exactly like "Copy of Tank Map.svg"
// (same 4904 x 2060 coordinate system). Artwork paths come from art.js.
const UI = (function () {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const TINT = 0.09;                                       // how see-through the range fill and name tags are
  const BX = 1584, BY = 47.4, ART_CELL = 147.1;            // board origin, and the square the tank art is drawn for
  const SPAN = Rules.BOARD * ART_CELL;                     // the board's width and height, whatever its size
  const BOTTOM = BY + SPAN;          // panels beside the board start and end level with it
  const GAP = 40;                    // space between the tank table and the rules panel
  // The right column (log above, actions below) is drawn for a bottom edge of 1850; move it down to end level with the board.
  const RIGHT_SHIFT = BOTTOM - 1850;
  const FONT = 38.5;
  // Colours are the names set in index.html, so they follow dark mode by themselves.
  const BLUE_STAR = 'var(--bluestar)', BLACK_STAR = 'var(--blackstar)', INK = 'var(--ink)', PAPER = 'var(--paper)', RED = 'var(--red)';

  const OUTLINE = 'stroke="var(--ink)" stroke-width="1" vector-effect="non-scaling-stroke" stroke-linejoin="round"';
  const TANK_LINE = OUTLINE.replace('--ink', '--tankline');  // round tanks: softer than the panels' lines in the dark

  const STAR_LINE = ' stroke="var(--starline)" stroke-width="2"';    // black stars get a light edge in the dark

  let svg = null, handlers = {};
  const layers = {};
  const tankEls = new Map();
  let gameKey = null;
  let logBox = null, logHtml = '';
  let rulesShown = '';         // version and top edge of the rules panel on screen
  let rulesTop = 881;          // where the version 2 rules panel starts: just under the tank table
  let layout = 'wide';         // 'wide' (the original drawing), or on a small screen 'tall' (upright) or 'side' (sideways)
  let LW = 1;                  // line weight factor: thicker board lines on a small screen, so they stay visible
  let last = null;             // the last render's arguments, to redraw when the layout changes
  let rulesTab = 'turn';       // which topic of the version 2 rules is open

  // ---- dark mode ----
  // Only on this device, and remembered on it. index.html holds the colours, and sets the saved choice before
  // the page is drawn. Player colours used as lines or cell backgrounds have their own dark shades (designs.js).
  const dark = () => document.documentElement.dataset.theme === 'dark';
  const look = color => Designs.look(color, dark());
  const themeLabel = () => `Dark mode: ${dark() ? 'on' : 'off'}`;
  const labelThemeButtons = () => { for (const b of document.querySelectorAll('.themeBtn')) b.textContent = themeLabel(); };

  function toggleTheme() {
    if (dark()) delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = 'dark';
    try { localStorage.setItem('tank_theme', dark() ? 'dark' : 'light'); } catch (e) { /* not remembered */ }
    labelThemeButtons();
    if (last) render(last[0], last[1]);
  }

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // ---- the board as it is on screen ----
  // N squares across, each CELL wide. In the centred view the board is turned so that (OX, OY) is at the top left.
  let N = Rules.BOARD, CELL = ART_CELL, OX = 0, OY = 0, torus = false;
  let centred = (() => { try { return localStorage.getItem('tank_view') === 'centred'; } catch (e) { return false; } })();
  let boardShown = '';
  let viewShown = false;       // whether the View button is above the board

  // ---- hidden ranges ----
  // The ids of the tanks whose range is not drawn. Only changes this screen, and is remembered for the
  // game on it, so a new game starts with every range showing.
  const RANGE_STORE = 'tank_ranges';
  let hidden = new Set(), hiddenGame = null;

  function loadHidden(state) {
    if (hiddenGame === state.startedAt) return;
    hiddenGame = state.startedAt;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(RANGE_STORE)); } catch (e) { /* nothing usable saved */ }
    hidden = new Set(saved && saved.game === hiddenGame && Array.isArray(saved.hidden) ? saved.hidden : []);
  }

  const onBoard = p => p.alive && p.x !== null;
  const drawsRange = p => onBoard(p) && !hidden.has(p.id);

  // Hide these tanks' ranges if they all show, otherwise show them all.
  function toggleRanges(tanks) {
    if (!tanks.length) return;
    const hide = !tanks.some(p => hidden.has(p.id));
    for (const p of tanks) { if (hide) hidden.add(p.id); else hidden.delete(p.id); }
    if (!last[1].replay) {                                 // a replay must not overwrite the choice for a game in play
      try { localStorage.setItem(RANGE_STORE, JSON.stringify({ game: hiddenGame, hidden: [...hidden] })); } catch (e) { /* not remembered */ }
    }
    render(last[0], last[1]);
  }

  // Clicking a tank on the board only changes its range when the click has no other job: while you place
  // your tanks, or have picked Move, Shoot or Give, it goes to the game instead.
  const boardClickFree = (state, ctx) => !ctx.canAct || (state.phase !== 'placing' && !ctx.mode);
  const wrap = v => ((v % N) + N) % N;
  const sx = x => wrap(x - OX), sy = y => wrap(y - OY);    // screen column and row of a board square
  const left = x => BX + sx(x) * CELL, top = y => BY + sy(y) * CELL;
  const cellCx = x => left(x) + CELL / 2;
  const cellCy = y => top(y) + CELL / 2;
  const across = d => ((d + Math.floor(N / 2)) % N + N) % N - Math.floor(N / 2);   // shortest way round

  function setView(state, ctx) {
    N = Rules.sizeOf(state);
    CELL = SPAN / N;
    torus = !!Rules.rulesOf(state).torus;
    OX = OY = 0;
    const mine = state.players.filter(p => p.alive && p.x !== null && Rules.ownerOf(p) === ctx.myId);
    if (torus && centred && mine.length) {           // the middle of your tanks goes in the middle of the board
      // their average, each measured from the first tank the shortest way round
      const a = mine[0], middle = Math.floor((N - 1) / 2);
      const mean = axis => Math.round(mine.reduce((sum, p) => sum + across(p[axis] - a[axis]), 0) / mine.length);
      OX = wrap(a.x + mean('x') - middle);
      OY = wrap(a.y + mean('y') - middle);
    }
    const zone = Rules.greyZone(state), key = [N, OX, OY, zone ? zone.min : '-'].join();
    if (key === boardShown) return;
    boardShown = key;
    layers.cells.innerHTML = boardMarkup(state);
    layers.coords.innerHTML = coordsMarkup();
    layers.hits.innerHTML = hitMarkup();
    for (const rec of tankEls.values()) rec.g.remove();     // redrawn in place, not slid across the board
    tankEls.clear();
  }
  const tankName = p => (p.num ? `${p.name} #${p.num}` : p.name);

  // Put text on the clipboard. If the browser refuses, show it in a box to copy by hand. Resolves to true if copied.
  function copyText(value) {
    const manual = () => {
      const box = document.getElementById('copyFail'), area = document.getElementById('copyText');
      area.value = value;
      box.hidden = false;
      area.select();
      document.getElementById('copyClose').onclick = () => { box.hidden = true; };
      return false;
    };
    if (!(navigator.clipboard && navigator.clipboard.writeText)) return Promise.resolve(manual());
    return navigator.clipboard.writeText(value).then(() => true, manual);
  }

  // ---------- artwork ----------
  // A player's #3 tank, from Untitled_drawing.svg turned to face down like the others: a smaller square hull,
  // a pointed gun, and a pentagon turret that turns with the gun. The treads are the same as the other tanks'.
  function thirdShape() {
    const [cx, cy] = ART.tank.center;
    const shape = points => 'M' + points.map(([x, y]) => `${cx + x} ${cy + y}`).join('L') + 'Z';
    return {
      body: shape([[-42, -44.2], [42, -44.2], [42, 37.9], [-42, 37.9]]),
      turret: shape([[19.2, 4.3], [0, 18.3], [-19.2, 4.3], [-11.9, -18.3], [11.9, -18.3]]),
      barrel: shape([[11.6, 30.3], [0, 53.7], [-11.6, 30.3], [-5.8, 30.3], [-5.8, 4.6], [5.8, 4.6], [5.8, 30.3]])
    };
  }

  // A player's #2 tank has its own shape (hexagon hull, big round turret, long gun), drawn in the same
  // coordinates as the original art so both turn and sit on a square the same way.
  function secondShape() {
    const [cx, cy] = ART.tank.center, at = (x, y) => `${cx + x} ${cy + y}`;
    return {
      body: `M${at(-51.4, 0)}L${at(-25.7, -44.5)}H${cx + 25.7}L${at(51.4, 0)}L${at(25.7, 44.5)}H${cx - 25.7}Z`,
      turret: `M${at(-27.7, 0)}a27.7 27.7 0 1 0 55.4 0a27.7 27.7 0 1 0 -55.4 0Z`,
      barrel: `M${at(-7, 5.9)}h14v45.9h-14Z`
    };
  }

  // Hull patterns, drawn over the hull and cut to its shape.
  let clips = 0;
  function patternMarkup(pattern, ink, body) {
    if (pattern === 'plain') return '';
    const [cx, cy] = ART.tank.center, id = 'hull' + (++clips);
    const bar = (x, y, w, h) => `<rect x="${cx + x}" y="${cy + y}" width="${w}" height="${h}" fill="${ink}"/>`;
    let q = '';
    if (pattern === 'stripes') for (let x = -30; x <= 30; x += 30) q += bar(x - 7, -55, 14, 110);
    if (pattern === 'bands') for (let y = -30; y <= 30; y += 30) q += bar(-55, y - 7, 110, 14);
    if (pattern === 'checks') for (let i = -3; i < 3; i++) for (let j = -3; j < 3; j++) if ((i + j) & 1) q += bar(i * 18, j * 18, 18, 18);
    if (pattern === 'dots') for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) q += `<circle cx="${cx + i * 22}" cy="${cy + j * 22}" r="6.5" fill="${ink}"/>`;
    if (pattern === 'diagonal') for (let x = -120; x <= 120; x += 32) q += `<path d="M${cx + x} ${cy - 55}h15l-110 110h-15z" fill="${ink}"/>`;
    if (pattern === 'half') q = bar(-55, -55, 55, 110);
    return `<clipPath id="${id}"><path d="${body}"/></clipPath><g clip-path="url(#${id})">${q}</g><path d="${body}" fill="none" ${TANK_LINE}/>`;
  }

  // num = which of a player's tanks (none in version 1); facing = a fixed gun angle, for pictures.
  function tankInner(color, num, facing) {
    const c = look(color), T = ART.tank, second = num === 2, third = num === 3;
    const P = second ? Object.assign({}, T.parts, secondShape()) : third ? Object.assign({}, T.parts, thirdShape()) : T.parts;
    const turn = facing === undefined ? '' : `;transform:rotate(${facing}deg)`;
    return `<g transform="translate(${-T.center[0]} ${-T.center[1]})">` +
      `<path d="${P.body}" fill="${second ? c.hull2 : c.hull}" ${TANK_LINE}/>` +
      patternMarkup(c.pattern, c.ink, P.body) +
      `<path d="${P.treadL}" fill="${c.treads}" ${TANK_LINE}/>` +
      `<path d="${P.treadR}" fill="${c.treads}" ${TANK_LINE}/>` +
      (third ? '' : `<path d="${P.turret}" fill="${c.turret}" ${TANK_LINE}/>`) +
      `<g class="barrel" style="transform-origin:${T.pivot[0]}px ${T.pivot[1]}px${turn}"><path d="${P.barrel}" fill="${third ? c.treads : c.gun}" ${TANK_LINE}/>` +
      (third ? `<path d="${P.turret}" fill="${c.hull}" ${TANK_LINE}/>` : '') + `</g>` +
      `</g>`;
  }

  // Small standalone tank picture (used by the lobby).
  function tankChip(color, size, num, facing) {
    const T = ART.tank, w = T.size[0] + 16, h = T.size[1] + 16;
    return `<svg xmlns="${NS}" viewBox="${-w / 2} ${-h / 2} ${w} ${h}" width="${size || 48}">${tankInner(color, num, facing)}</svg>`;
  }

  function starAt(cx, cy, scale, fill, extra) {
    const b = ART.star.bbox, mx = (b[0] + b[2]) / 2, my = (b[1] + b[3]) / 2;
    return `<g transform="translate(${cx} ${cy}) scale(${scale}) translate(${-mx} ${-my})">` +
      `<path d="${ART.star.d}" fill="${fill || BLACK_STAR}"${extra || (fill === BLUE_STAR ? '' : STAR_LINE)}/></g>`;
  }

  // Action points are shown as that many stars (more stars = more AP), packed in
  // slightly overlapping rows. Past the limit it falls back to one star plus a count.
  function apStars(n, left, top, o) {
    const k = Object.assign({ scale: 0.85, dx: 42, dy: 44, perRow: 5, maxRows: 3 }, o);
    const w = 67.7 * k.scale, h = 64 * k.scale;
    if (n <= 0) return '';
    if (n > k.perRow * k.maxRows) {
      return starAt(left + w / 2, top + h / 2, k.scale, k.fill) + text(left + w + 12, top + h / 2 + 14 * k.scale / 0.85, FONT * k.scale / 0.85, `× ${n}`);
    }
    let s = '';
    for (let i = 0; i < n; i++) {
      s += starAt(left + w / 2 + (i % k.perRow) * k.dx, top + h / 2 + Math.floor(i / k.perRow) * k.dy, k.scale, k.fill);
    }
    return s;
  }

  // ---------- static layout ----------
  function text(x, y, size, str, extra) {
    return `<text x="${x}" y="${y}" font-size="${size}"${extra || ''}>${str}</text>`;
  }

  function rulesMarkup(version) {
    if (version > 1) return rulesMarkup2(version);
    // Left column: house rules for v1.
    let s = `<rect class="panel" x="113" y="881" width="1375" height="${BOTTOM - 881}"/>`;
    s += text(155, 949, 34.4, 'ALL RULES', ' font-weight="bold"');
    const house = [
      [216, 1043, "Turn order is just the"], [217, 1084, 'list order, move the'],
      [216, 1126, "arrow when you’re"], [216, 1168, 'done'], [218, 1209, 'No take backs'],
      [288, 1381, 'You can only shoot'], [289, 1422, 'one tank once per turn'],
      [151, 1585, 'Standing in the grey area gives'], [150, 1627, 'you 2 AP per turn start']
    ];
    for (const [x, y, t] of house) s += text(x, y, 34.2, t);

    // Right column: the official rules box (text copied from the original svg).
    s += `<rect class="panel" x="708" y="897" width="730" height="1035"/>`;
    const L = (y, t, x) => text(x || 729, y, FONT, t);
    s += L(954, 'Official rules');
    s += L(1000, 'Each player controls a tank with three');
    s += L(1046, 'health and an initial shooting range of');
    s += L(1092, 'two spaces. Each player gains one action');
    s += L(1139, 'point at the start of their turn. Players');
    s += text(729, 1186, FONT, 'may use <tspan font-weight="bold" font-style="italic">an</tspan> action point during their turn');
    s += `<rect x="913" y="1194" width="69" height="47" fill="var(--hi)"/>`;
    s += text(729, 1232, FONT, 'to perform <tspan font-weight="bold">one</tspan> of four actions:');
    const bullets = [
      [1282, 'Move their tank to an adjacent space'], [1336, 'twice.', true],
      [1389, 'Shoot at another tank within shooting'], [1442, 'range, deducting one point of health.', true],
      [1496, 'Give to another tank within'], [1549, 'shooting range, increasing the owning', true],
      [1602, 'players action points by one.', true],
      [1655, 'Increase the shooting range of their'], [1709, 'tank by one space.', true]
    ];
    for (const [y, t, cont] of bullets) {
      if (!cont) s += `<circle cx="738.5" cy="${y - 13}" r="8" fill="var(--ink)"/>`;
      s += L(y, t, 775);
    }
    s += L(1767, 'Players can pass to conserve action');
    s += L(1812, 'points between turns. A player loses if');
    s += L(1859, 'their tank reaches zero health. Author');
    s += L(1905, 'Luke Muscat and Joe Gatling');
    return s;
  }

  // Version 2 rules: one topic at a time, so each has room to breathe.
  const RULE_TABS = [['turn', 'Turn'], ['actions', 'Actions'], ['stars', 'Stars'], ['trade', 'Give'], ['win', 'Win']];

  function ruleStars(n, x, y, fill) {                       // n stars in a row, centred on the line of text at y
    let s = '';
    for (let i = 0; i < n; i++) s += starAt(x + 24 + i * 46, y - 15, 0.68, fill);
    return s;
  }

  const ruleLines = (x, y, lines, size) => lines.map((line, i) => text(x, y + i * 60, size || 44, line)).join('');
  const ruleHead = (y, str) => text(165, y, 54, str, ' font-weight="bold"');

  let hydra = false;              // whether tanks are placed one at a time
  let each = 2;                   // tanks per player
  let v3 = false;                 // which version's wording the pages use
  const RULE_PAGES = {
    turn: () =>
      ruleHead(1100, 'One tank at a time') +
      ruleLines(165, 1175, [each === 1 ? 'Each player’s tank goes in turn.' : each === 2 ? 'All #1 tanks go, then all #2 tanks.'
        : each === 3 ? 'All #1 tanks go, then #2, then #3.' : `All #1 tanks go, then #2, up to #${each}.`]) +
      ruleHead(1325, 'Gain stars when your turn starts') +
      ruleStars(1, 165, 1410) + text(280, 1410, 44, 'outside the grey centre') +
      ruleStars(2, 165, 1485) + text(280, 1485, 44, v3 ? 'in the grey centre, until round 8' : 'in the grey centre') +
      (v3 ? text(165, 1560, 40, 'The board’s edges wrap round to the other side.') : '') +
      ruleHead(1635, 'Commit') +
      ruleLines(165, 1710, ['Undo and Redo freely.', 'Press Commit to lock in and end the turn.']),
    actions: () => {
      const rows = [
        ['Move', 1, ['1 or 2 squares up, down, left or right.', v3 ? 'Edges wrap round. Tanks block the way.' : 'Tanks block the way.']],
        ['Shoot', 1, ['Take 1 HP from an opponent’s tank in range.', 'Each target once per turn.']],
        ['Give', 1, v3 ? ['Give 1 star to any opponent’s tank,', 'or to your own tank in range.'] : ['Give 1 star to a tank in range.']],
        ['Increase range', 1, ['Add 1 to this tank’s range.']],
        ['Detonate', 0, ['Destroy this tank. Each tank beside it', '(not diagonally) loses 1 HP, yours too.']]
      ];
      let s = '', y = v3 ? 1055 : 1075;
      for (const [name, cost, lines] of rows) {
        s += text(165, y, 48, name, ' font-weight="bold"') +
          (cost ? ruleStars(1, 1370, y) : text(1430, y, 44, 'free', ' text-anchor="end"')) +
          ruleLines(165, y + 55, lines, 40);
        y += (v3 ? 92 : 102) + lines.length * 52;
      }
      return s;
    },
    stars: () =>
      ruleHead(1100, 'Each tank has its own stars') +
      ruleLines(165, 1175, ['Each action costs 1 star.']) +
      ruleStars(6, 165, 1330) + text(470, 1330, 48, 'Black', ' font-weight="bold"') +
      ruleLines(165, 1405, ['At most 6 per tank.', 'Always spent first.']) +
      ruleStars(3, 165, 1620, BLUE_STAR) + text(470, 1620, 48, 'Blue', ` font-weight="bold" fill="${BLUE_STAR}"`) +
      ruleLines(165, 1695, ['Only come from Give.', 'No limit. They don’t count to the 6.']),
    trade: () => {
      const cell = (x, y, blue) => ruleStars(1, x, y, blue ? BLUE_STAR : BLACK_STAR) + text(x + 70, y, 44, blue ? 'blue' : 'black');
      const rule = y => `<path d="M165 ${y}H1435" stroke="var(--greyc)" stroke-width="3"/>`;
      return ruleHead(1100, 'What a given star becomes') +
        text(600, 1210, 40, 'Opponent', ' font-weight="bold"') + text(1040, 1210, 40, 'Your own tank', ' font-weight="bold"') +
        rule(1245) +
        text(165, 1330, 44, 'You give') + ruleStars(1, 360, 1330) + cell(600, 1330, true) + cell(1040, 1330, false) +
        rule(1375) +
        text(165, 1460, 44, 'You give') + ruleStars(1, 360, 1460, BLUE_STAR) + cell(600, 1460, true) + cell(1040, 1460, true) +
        rule(1505) +
        ruleLines(165, 1610, [v3 ? 'Your own tank must be in your range.' : 'The tank must be in your range.', 'Black is given first, then blue.', 'Your own tank can’t hold a 7th black star.']);
    },
    win: () =>
      ruleHead(1100, 'Be the last player with a tank') +
      ruleLines(165, 1190, hydra ? [each > 1 ? `First, place ${each} tanks, one per turn.` : 'First, place your tank.', each > 1 ? 'Each has 3 HP and a range of 2.' : 'It has 3 HP and a range of 2.'] : v3 ? ['You place your 3 tanks first. Each', 'has 3 HP and a range of 2.'] : ['You have 2 tanks, each starting', 'with 3 HP and a range of 2.']) +
      ruleLines(165, 1365, ['A tank at 0 HP is out.', each > 2 ? `Lose all ${each} and you are out.` : each > 1 ? 'Lose both and you are out.' : 'Lose yours and you are out.']) +
      ruleLines(165, 1540, ['If one blast destroys every tank left,', 'the game is a draw.']) +
      text(165, 1910, 34, 'Based on the game by Luke Muscat and Joe Gatling.', ' fill="var(--grey6)"')
  };

  // The pages are drawn for a panel starting at 881; when it starts elsewhere the page moves half as far,
  // so the room it gains or loses is shared between the space above and below it.
  function rulesMarkup2(version) {
    v3 = version > 2;
    hydra = !!Rules.RULESETS[version].hydra;
    each = Rules.RULESETS[version].tanks;
    const top = rulesTop;
    let s = `<rect class="panel" x="113" y="${top}" width="1375" height="${BOTTOM - top}"/>`;
    RULE_TABS.forEach(([id, label], i) => {
      const x = 113 + i * 275, on = id === rulesTab;
      s += `<g class="btn" data-tab="${id}"><rect x="${x}" y="${top}" width="275" height="96" fill="${on ? INK : PAPER}"/>` +
        text(x + 137.5, top + 64, 44, label, ` text-anchor="middle"${on ? ' fill="var(--paper)" font-weight="bold"' : ''}`) + `</g>`;
    });
    return s + `<g transform="translate(0 ${(top - 881) / 2})">${RULE_PAGES[rulesTab]()}</g>`;
  }

  function boardMarkup(state) {
    let s = '';
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const fill = Rules.isGrey(state, wrap(i + OX), wrap(j + OY)) ? 'var(--centre)' : PAPER;
        s += `<rect class="cell" x="${BX + i * CELL}" y="${BY + j * CELL}" width="${CELL}" height="${CELL}" fill="${fill}"/>`;
      }
    }
    return s;
  }

  function hitMarkup() {
    let s = '';
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        s += `<rect class="hit" data-x="${wrap(i + OX)}" data-y="${wrap(j + OY)}" x="${BX + i * CELL}" y="${BY + j * CELL}" width="${CELL}" height="${CELL}"/>`;
      }
    }
    return s;
  }

  // A highlight covers the game's words or the log, never both: a drag that starts in one stays out of the
  // other, and Select all still means the log. The styles for picklog and pickgame are in index.html.
  function oneHighlight() {
    const page = document.body.classList, sel = document.getSelection();
    let from = null, begun = false;                        // where the mouse or finger went down; whether a highlight started since
    const start = e => {
      const inGame = svg.contains(e.target);
      page.toggle('picklog', !inGame);
      if (!inGame) page.remove('pickgame');
    };
    document.addEventListener('selectstart', e => { start(e); begun = true; }, true);
    document.addEventListener('pointerdown', e => {
      if (e.button) return;                                // a right click is for Copy: leave the highlight as it is
      start(e);
      from = [e.clientX, e.clientY];
      begun = false;
      if (!svg.contains(e.target)) return;
      page.add('pickgame');                                // only while it is held
      // a press beside the words lets go of them, and any press in the game lets go of a Select all
      const held = sel.rangeCount ? sel.getRangeAt(0) : null;
      if (held && held.intersectsNode(svg) && !(e.target.closest('text') && svg.contains(held.commonAncestorContainer))) sel.removeAllRanges();
    }, true);
    for (const end of ['pointerup', 'pointercancel']) window.addEventListener(end, () => page.remove('pickgame'), true);
    // whether this click only ended a drag over some words, so it should not also press what is under it
    return e => begun && !sel.isCollapsed && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 4;
  }

  function init(svgEl, h) {
    svg = svgEl;
    handlers = h;
    const highlighted = oneHighlight();
    logBox = document.getElementById('gamelog');
    logBox.addEventListener('click', e => {
      const line = e.target.closest('p[data-i]');
      if (line) handlers.onLog(+line.dataset.i);
    });
    for (const b of document.querySelectorAll('.themeBtn')) b.onclick = toggleTheme;
    labelThemeButtons();
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', placeLog);
    svg.innerHTML =
      `<rect x="0" y="0" width="4904" height="2060" fill="var(--paper)"/>` +
      // Each part of the screen is its own group, so a small screen can move and enlarge it (see applyLayout).
      `<g id="r-top"><g id="rounds"></g><g id="info"></g><g id="turns"></g></g>` +
      `<g id="r-rules"><g id="rulesbox"></g></g>` +
      `<g id="r-board"><clipPath id="boardclip"><rect x="${BX}" y="${BY}" width="${SPAN}" height="${SPAN}"/></clipPath><g id="cells"></g><g id="coords"></g>` +
      `<g id="fills"></g><g id="gain"></g><g id="hl"></g><g id="ranges"></g><g id="tanks"></g><g id="marks"></g>` +
      `<g id="hits"></g><g id="view"></g></g>` +
      `<g id="r-log"><rect class="panel" x="3590" y="${BY}" width="1240" height="${1253 + RIGHT_SHIFT - BY}"/>` +
      text(3630, 160, FONT + 0.5, 'Log') +
      `<g id="logbtn"></g></g>` +
      `<g id="r-actions"><g id="actions" transform="translate(0 ${RIGHT_SHIFT})"></g></g>`;
    rulesShown = boardShown = '';
    for (const id of ['rulesbox', 'rounds', 'info', 'turns', 'fills', 'gain', 'hl', 'ranges', 'tanks', 'marks', 'logbtn', 'actions', 'hits', 'cells', 'coords', 'view',
      'r-top', 'r-rules', 'r-board', 'r-log', 'r-actions']) {
      layers[id] = svg.querySelector('#' + id);
    }
    layers.rulesbox.addEventListener('click', e => {
      const tab = e.target.closest && e.target.closest('[data-tab]');
      if (tab) { rulesTab = tab.dataset.tab; layers.rulesbox.innerHTML = rulesMarkup(parseInt(rulesShown, 10)); }
    });
    layers.hits.addEventListener('click', e => {
      const t = e.target;
      if (!t.dataset || t.dataset.x === undefined) return;
      const x = +t.dataset.x, y = +t.dataset.y, tank = last && last[0].players.find(p => onBoard(p) && p.x === x && p.y === y);
      if (tank && boardClickFree(last[0], last[1])) toggleRanges([tank]);
      else handlers.onCell(x, y);
    });
    layers.turns.addEventListener('click', e => {          // a name in the table: all that player's tanks. A tank's box: that tank.
      const at = e.target.closest && e.target.closest('.ranged');
      if (at && !highlighted(e)) toggleRanges(last[0].players.filter(p => onBoard(p) && (at.dataset.owner ? Rules.ownerOf(p) === at.dataset.owner : p.id === at.dataset.tank)));
    });
    layers.actions.addEventListener('click', e => {
      const b = e.target.closest && e.target.closest('[data-btn]');
      if (b && !b.classList.contains('off')) handlers.onButton(b.dataset.btn);
    });
    layers.logbtn.addEventListener('click', e => {
      const b = e.target.closest && e.target.closest('[data-btn]');
      if (b && !b.classList.contains('off')) handlers.onButton(b.dataset.btn);
    });
    layers.info.addEventListener('click', e => {
      const b = e.target.closest && e.target.closest('[data-btn]');
      if (!b || b.classList.contains('off')) return;
      if (b.dataset.btn === 'theme') { toggleTheme(); return; }
      if (b.dataset.btn === 'ranges') { toggleRanges(last[0].players.filter(p => p.alive)); return; }
      handlers.onButton(b.dataset.btn);
    });
    layers.view.addEventListener('click', () => {
      centred = !centred;                                  // only changes this screen
      try { localStorage.setItem('tank_view', centred ? 'centred' : 'standard'); } catch (e) { /* not remembered */ }
      render(last[0], last[1]);
    });
  }

  // ---------- dynamic parts ----------
  // Name tags: size the coloured highlight to the measured name, then put the rank after it.
  function fitTags(root) {
    for (const t of root.querySelectorAll('.tagtxt')) {
      let w = 0;
      try { w = t.getComputedTextLength(); } catch (e) { /* not rendered yet */ }
      if (!w) w = t.textContent.length * 22;
      const max = +t.getAttribute('data-max');
      if (max && w > max) {
        t.setAttribute('textLength', max);
        t.setAttribute('lengthAdjust', 'spacingAndGlyphs');
        w = max;
      }
      const bg = t.previousElementSibling, rank = t.nextElementSibling;
      bg.setAttribute('width', Math.round(w + 12));
      const centre = +t.getAttribute('data-center');
      if (centre) {
        bg.setAttribute('x', Math.round(centre - w / 2 - 6));
        t.setAttribute('x', Math.round(centre - w / 2));
      }
      if (rank && rank.classList.contains('rank')) {
        rank.setAttribute('x', Math.round(+bg.getAttribute('x') + w + 12 + 14));
      }
    }
  }

  // Version 2: a table with a row for each player and a column for each of their tanks, as drawn in Tanks.svg.
  // That drawing's proportions fit 2 players; rows get tighter for 3 and 4 so the table stays clear of the rules.
  const TABLE = { x: 608, y: BY };
  // the widths of the name column and of each tank's column: narrower with 3 tanks, to stay left of the board
  const columnsFor = tanks => { const nameWide = tanks < 3 ? 260 : 220; return { nameWide, cellWide: (880 - nameWide) / tanks }; };
  // head / row: heights. star: its width. top / second: the two star lines. base: the HP and range line. font: its size.
  // The black stars start as far below the cell's top as the HP line ends above its bottom.
  // Past 4 players: shorter rows, and from 7 all of a tank's stars share one line (compact).
  const SIZES = {
    2: { head: 165, row: 271, star: 65, top: 22, second: 105, base: 249, font: 40, name: 50 },
    3: { head: 135, row: 224, star: 54, top: 18, second: 86, base: 206, font: 36, name: 50 },
    4: { head: 120, row: 168, star: 46, top: 14, second: 70, base: 154, font: 34, name: 50 },
    5: { head: 100, row: 150, star: 42, top: 10, second: 60, base: 138, font: 32, name: 46 },
    6: { head: 100, row: 126, star: 36, top: 8, second: 48, base: 116, font: 30, name: 42 },
    7: { head: 92, row: 112, star: 40, top: 16, base: 96, font: 30, name: 40, compact: true },
    8: { head: 90, row: 99, star: 36, top: 12, base: 86, font: 28, name: 38, compact: true }
  };
  // who is in the table, top to bottom: the turn order, which stays hidden while tanks are being placed
  const tableOrder = state => {
    const players = Rules.rosterOf(state);
    return state.phase === 'placing' ? [...new Set(state.placeOrder)].map(id => players.find(p => p.id === id)) : players;
  };
  const sizesOf = state => Object.assign({}, SIZES[Rules.rosterOf(state).length] || SIZES[4], columnsFor(Rules.rulesOf(state).tanks));
  const tableBottom = state => TABLE.y + sizesOf(state).head + Rules.rosterOf(state).length * sizesOf(state).row;

  // Black stars on one line, blue stars on the line below; too many blue become one star and a count.
  // They are drawn at full size until a line would not fit the cell, and each line is centred in the cell.
  function cellStars(tank, left, top, z) {
    const room = z.cellWide - 28;
    if (z.compact) {                        // one line: black stars, then one blue star and how many
      const label = tank.blue ? `× ${tank.blue}` : '', blueWide = label ? z.star + 6 + label.length * z.font * 0.55 : 0;
      const wide = Math.min(z.star, (room - blueWide) / (Math.max(tank.ap, 1) * 1.08));
      let x = left + (z.cellWide - tank.ap * 1.08 * wide - blueWide) / 2, s = '';
      for (let i = 0; i < tank.ap; i++) s += starAt(x + wide / 2 + i * wide * 1.08, top + z.top + z.star * 0.475, wide / 67.7, BLACK_STAR, ` ${OUTLINE}`);
      x += tank.ap * 1.08 * wide + 6;
      if (label) s += starAt(x + z.star / 2, top + z.top + z.star * 0.475, z.star / 67.7, BLUE_STAR, ` ${OUTLINE}`) +
        text(x + z.star + 6, top + z.top + z.star * 0.475 + z.font * 0.36, z.font, label, ` fill="${BLUE_STAR}"`);
      return s;
    }
    const counted = tank.blue > 6, blue = counted ? 1 : tank.blue;
    const wide = Math.min(z.star, room / (Math.max(tank.ap, counted ? 4 : blue, 1) * 1.08));
    const start = n => left + (z.cellWide - (n * 1.08 - 0.08) * wide) / 2;
    const at = (i, n, line, fill) => starAt(start(n) + wide / 2 + i * wide * 1.08, top + line + z.star * 0.475, wide / 67.7, fill, ` ${OUTLINE}`);
    let s = '';
    for (let i = 0; i < tank.ap; i++) s += at(i, tank.ap, z.top, BLACK_STAR);
    if (counted) {                                         // one star and its count, centred together
      const label = `× ${tank.blue}`, gap = 10, left0 = left + (z.cellWide - wide - gap - label.length * z.font * 0.55) / 2;
      s += starAt(left0 + wide / 2, top + z.second + z.star * 0.475, wide / 67.7, BLUE_STAR, ` ${OUTLINE}`) +
        text(left0 + wide + gap, top + z.second + z.star * 0.475 + z.font * 0.36, z.font, label, ` fill="${BLUE_STAR}"`);
    } else {
      for (let i = 0; i < blue; i++) s += at(i, blue, z.second, BLUE_STAR);
    }
    return s;
  }

  // A small diamond: filled in the tank's colour while its range is drawn, crossed out while it is hidden.
  function rangeMark(tank, cx, cy, r) {
    const off = hidden.has(tank.id), ink = off ? 'var(--grey7)' : look(tank.color).edge;
    return `<path d="M${cx} ${cy - r}L${cx + r} ${cy}L${cx} ${cy + r}L${cx - r} ${cy}Z" fill="${off ? PAPER : ink}" stroke="${ink}" stroke-width="4"/>` +
      (off ? `<path d="M${cx - r} ${cy + r}L${cx + r} ${cy - r}" stroke="${ink}" stroke-width="4"/>` : '');
  }
  const rangeTip = tanks => `Click to ${tanks.some(p => hidden.has(p.id)) ? 'show' : 'hide'} ${tanks.length > 2 ? 'their ranges' : tanks.length > 1 ? 'both ranges' : 'its range'}`;

  // HP and range with the diamond after them, centred in the cell together and made smaller if they would not fit.
  function cellStats(tank, x, y, z) {
    const narrow = z.cellWide < 300;                                          // no room for the equals signs
    const words = (narrow ? 4.3 : 6.35) + (tank.range > 9 ? 0.7 : 0), mark = 0.42;   // widths, in font sizes
    const wide = words + 0.25 + 2 * mark, font = Math.min(z.font, (z.cellWide - 30) / wide);
    const start = x + (z.cellWide - wide * font) / 2, label = narrow ? `HP ${tank.hp}  R ${tank.range}` : `HP = ${tank.hp}   R = ${tank.range}`;
    return text(start + words * font / 2, y + z.base, font, label, ' xml:space="preserve" text-anchor="middle"') +
      rangeMark(tank, start + (words + 0.25 + mark) * font, y + z.base - font * 0.36, font * mark);
  }

  function tankCell(tank, x, y, current, z) {
    const T = TABLE, col = look(tank.color), waiting = tank.x === null;
    const word = str => text(x + z.cellWide / 2, y + z.row / 2 + z.font * 0.4, Math.min(z.font * 1.2, (z.cellWide - 12) / 4.9), str, ' text-anchor="middle" fill="var(--grey8)"');
    return `<g data-tank="${esc(tank.id)}" class="${current ? 'current' : ''}${onBoard(tank) ? ' ranged' : ''}">` +
      `<title>${esc(tankName(tank))}: ${waiting ? 'not placed yet' : tank.alive ? `HP ${tank.hp} of ${Rules.MAX_HP}, range ${tank.range}. ${rangeTip([tank])}` : 'destroyed'}</title>` +
      `<rect x="${x}" y="${y}" width="${z.cellWide}" height="${z.row}" ` +
      (current ? `fill="${col.pick}" stroke="${col.line}" stroke-width="7"/>` : `fill="var(--paper)" ${OUTLINE}/>`) +
      (waiting ? word('not placed') : tank.alive ? cellStars(tank, x, y, z) +
        cellStats(tank, x, y, z)
        : word('destroyed')) +
      `</g>`;
  }

  function tankTable(state, ctx) {
    const T = TABLE, players = tableOrder(state), z = sizesOf(state);
    const cur = state.phase === 'playing' ? state.players[state.turn] : null, placer = Rules.placerOf(state);
    const column = n => T.x + z.nameWide + (n - 1) * z.cellWide;
    const box = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="var(--paper)" ${OUTLINE}/>`;
    const mine = players.find(p => p.id === ctx.myId) || players[0];           // whose colour the header pictures take
    let s = '';
    for (let n = 1; n <= Rules.rulesOf(state).tanks; n++) {
      s += box(column(n), T.y, z.cellWide, z.head) +
        `<g transform="translate(${column(n) + z.cellWide / 2} ${T.y + z.head / 2}) scale(${Math.min(1, (z.head - 12) / 110, (z.cellWide - 12) / 112)})">` +
        `<title>Tank #${n}</title>${tankInner(mine.color, n, 180)}</g>`;
    }
    let chosen = '';                                  // drawn last, so its border stays on top
    players.forEach((player, i) => {
      const y = T.y + z.head + i * z.row, middle = y + z.row / 2, centre = T.x + z.nameWide / 2;
      const tanks = state.players.filter(p => Rules.ownerOf(p) === player.id);
      const place = tanks.every(p => !p.alive) || state.phase === 'over' ? Rules.placement(state, player.id) : null;
      const col = look(player.color), tall = Math.min(62, z.row - 40);
      const note = place ? Rules.ordinal(place) : '';
      const ranged = tanks.filter(onBoard);
      s += `<g${ranged.length ? ` class="ranged" data-owner="${esc(player.id)}"` : ''}>` +
        (ranged.length ? `<title>${esc(player.name)}. ${rangeTip(ranged)}</title>` : '') +
        box(T.x, y, z.nameWide, z.row) +
        (player.id === placer ? `<rect x="${T.x + 4}" y="${y + 4}" width="${z.nameWide - 8}" height="${z.row - 8}" fill="none" stroke="${col.line}" stroke-width="8"/>` : '') +
        `<g${tanks.some(p => p.alive) ? '' : ' opacity=".4"'}>` +
        `<rect x="${T.x + 12}" y="${middle - tall / 2}" width="150" height="${tall}" fill="${col.name}"/>` +
        `<text class="tagtxt" data-max="${z.nameWide - 36}" data-center="${centre}" x="${T.x + 18}" y="${middle + z.name * 0.35}" font-size="${z.name}" fill="${col.text}">${esc(player.name)}</text>` +
        text(centre, Math.min(middle + 70, y + z.row - 6), Math.min(34, z.row * 0.2), note, ' text-anchor="middle"') +
        `</g></g>`;
      for (const t of tanks) {
        const cell = tankCell(t, column(t.num), y, t === cur, z);
        if (t === cur) chosen = cell;
        else s += cell;
      }
    });
    return s + chosen;
  }

  function turnsMarkup(state, ctx) {
    if (Rules.versionOf(state) > 1) return tankTable(state, ctx);
    let s = `<rect class="panel" x="614" y="${BY}" width="730" height="${822 - BY}"/>` +
      text(705, 160, FONT + 0.5, 'Available Turns') +
      text(1070, 194, 30.5, 'Action Point');
    state.players.forEach((p, i) => {
      const y = 218 + i * 144, col = look(p.color);
      s += `<g${p.alive ? ` class="ranged" data-tank="${esc(p.id)}"` : ' opacity=".4"'}>` +
        (p.alive ? `<title>${esc(p.name)}. ${rangeTip([p])}</title>` : '') +
        `<rect x="700" y="${y - 6}" width="630" height="104" fill="var(--paper)"/>` +                 // so the whole row takes the click
        `<rect x="705" y="${y}" width="150" height="48" fill="${col.edge}" fill-opacity="${TINT}"/>` +
        `<text class="tagtxt" x="711" y="${y + 38}" font-size="${FONT}">${esc(p.name)}</text>` +
        `<text class="rank" x="880" y="${y + 38}" font-size="${FONT}">${Rules.placement(state, p.id) ? Rules.ordinal(Rules.placement(state, p.id)) : ''}</text>` +
        (p.alive ? rangeMark(p, 1078, y + 70, 14) : '') +
        text(708, y + 84, FONT, `HP = ${p.hp}  Range = ${p.range}`) +
        apStars(p.ap, 1105, y + 3) +
        `</g>`;
    });
    if (state.phase === 'playing') {
      const y = 218 + state.turn * 144;
      s += `<path d="${ART.arrow.d}" transform="translate(0 ${y - 218})" fill="var(--ink)" ${OUTLINE}/>` +
        text(1472, y + 56, 18.4, 'Current turn', ' fill="var(--paper)" font-weight="bold" text-anchor="middle"');
    }
    return s;
  }

  // What can be clicked in the chosen mode. None of them uses a player colour, so they can't be
  // mistaken for a player's range: small squares for Move, red rings for Shoot, black rings for Give.
  function highlights(state, ctx, cur) {
    const go = new Set();        // 'x,y' of the clickable cells
    let s = '';
    const k = CELL / ART_CELL;
    const ring = (x, y, color, dash) =>
      `<rect x="${left(x) + 7 * k}" y="${top(y) + 7 * k}" width="${CELL - 14 * k}" height="${CELL - 14 * k}" rx="${14 * k}" ` +
      `fill="none" stroke="${color}" stroke-width="${10 * LW * k}"${dash ? ' stroke-dasharray="14 12"' : ''}/>`;
    const dot = c => `<rect x="${cellCx(c.x) - 22 * k}" y="${cellCy(c.y) - 22 * k}" width="${44 * k}" height="${44 * k}" fill="var(--dot)" fill-opacity=".55"/>`;
    if (state.phase === 'placing') {
      for (const c of (ctx.canAct && ctx.targets) || []) {      // every square the next tank may go on
        go.add(c.x + ',' + c.y);
        s += `<circle cx="${cellCx(c.x)}" cy="${cellCy(c.y)}" r="${9 * k * LW}" fill="var(--dot)" fill-opacity=".4"/>`;
      }
    } else if (ctx.canAct && cur) {
      if (ctx.mode === 'move') {
        for (const c of Rules.moveTargets(state, cur.id)) {
          go.add(c.x + ',' + c.y);
          s += dot(c);
        }
      } else if (ctx.mode === 'shoot' || ctx.mode === 'trade') {
        const shoot = ctx.mode === 'shoot';
        for (const t of shoot ? Rules.shootTargets(state, cur.id) : Rules.giveTargets(state, cur.id)) {
          // grey: already shot this turn, or no room for another black star
          if (shoot ? state.shot.includes(t.id) : Rules.tradeProblem(state, cur, t)) { s += ring(t.x, t.y, 'var(--grey8)', true); continue; }
          go.add(t.x + ',' + t.y);
          s += ring(t.x, t.y, shoot ? RED : INK);
        }
      }
    }
    if (cur && cur.alive && state.phase === 'playing') {
      s += `<rect x="${left(cur.x) + 7 * k}" y="${top(cur.y) + 7 * k}" width="${CELL - 14 * k}" height="${CELL - 14 * k}" ` +
        `fill="none" stroke="var(--ink)" stroke-width="${5 * LW * k}" stroke-dasharray="18 12" rx="6"/>`;
    }
    layers.hl.innerHTML = s;
    const free = new Set(boardClickFree(state, ctx) ? state.players.filter(onBoard).map(p => p.x + ',' + p.y) : []);
    for (const r of layers.hits.children) {
      const at = r.dataset.x + ',' + r.dataset.y;
      r.classList.toggle('go', go.has(at));
      r.classList.toggle('ranged', free.has(at));          // clicking this tank shows or hides its range
    }
  }

  // The edge of every range that shows, as a line in their bright colour, wide enough to cover the black grid line, drawn exactly on the grid
  // lines. An edge that several players share is split into alternating dashes of their colours, so none
  // hides another. Board borders are left alone.
  function rangesMarkup(state) {
    const edges = new Map();              // "x1 y1 x2 y2" in grid-line numbers -> colours on that edge
    const add = (x1, y1, x2, y2, color) => {
      const key = `${x1} ${y1} ${x2} ${y2}`;
      if (!edges.has(key)) edges.set(key, []);
      edges.get(key).push(color);
    };
    for (const p of state.players) {
      if (!drawsRange(p)) continue;
      // i, j are screen squares; on a board that wraps, the one past an edge is on the far side
      const inside = (i, j) => (torus || Rules.inBounds(i, j, N)) && Rules.gap(state, p, { x: wrap(i + OX), y: wrap(j + OY) }) <= p.range;
      const color = look(p.color).edge;
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          if (!inside(x, y)) continue;
          if ((torus || y > 0) && !inside(x, y - 1)) add(x, y, x + 1, y, color);
          if ((torus || y < N - 1) && !inside(x, y + 1)) add(x, y + 1, x + 1, y + 1, color);
          if ((torus || x > 0) && !inside(x - 1, y)) add(x, y, x, y + 1, color);
          if ((torus || x < N - 1) && !inside(x + 1, y)) add(x + 1, y, x + 1, y + 1, color);
        }
      }
    }

    const solid = new Map(), dashed = new Map();   // colour -> path data
    const put = (map, color, d) => map.set(color, (map.get(color) || '') + d);
    for (const [key, colors] of edges) {
      const [x1, y1, x2, y2] = key.split(' ').map(Number);
      const ax = BX + x1 * CELL, ay = BY + y1 * CELL, dx = (x2 - x1) * CELL, dy = (y2 - y1) * CELL;
      if (colors.length === 1) { put(solid, colors[0], `M${ax} ${ay}l${dx} ${dy}`); continue; }
      const parts = colors.length * 3;
      for (let k = 0; k < parts; k++) {
        put(dashed, colors[k % colors.length], `M${ax + dx * k / parts} ${ay + dy * k / parts}l${dx / parts} ${dy / parts}`);
      }
    }
    const paths = (map, cap) => [...map].map(([color, d]) =>
      `<path d="${d}" fill="none" stroke="${color}" stroke-width="${6.5 * LW}" stroke-linecap="${cap}"/>`).join('');
    return paths(solid, 'square') + paths(dashed, 'butt');
  }

  // Each range that shows, tinted lightly in its player's colour. See-through, so grid lines and the grey
  // centre still show and overlapping ranges blend.
  function rangeFillMarkup(state) {
    let s = '';
    for (const p of state.players) {
      if (!drawsRange(p)) continue;
      let d = '';
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          if (Rules.gap(state, p, { x, y }) <= p.range) d += `M${left(x)} ${top(y)}h${CELL}v${CELL}h${-CELL}z`;
        }
      }
      s += `<path d="${d}" fill="${look(p.color).edge}" fill-opacity="${TINT}"/>`;
    }
    return s;
  }

  function syncTanks(state) {
    const live = new Set();
    for (const p of state.players) {
      if (!p.alive || p.x === null) continue;
      live.add(p.id);
      let rec = tankEls.get(p.id);
      const pos = `translate(${cellCx(p.x)}px, ${cellCy(p.y)}px) scale(${CELL / ART_CELL})`;
      const at = [sx(p.x), sy(p.y)];
      if (!rec) {
        const g = document.createElementNS(NS, 'g');
        g.setAttribute('class', 'tank');
        g.innerHTML = tankInner(p.color, p.num);
        g.style.transition = 'none';
        g.style.transform = pos;
        layers.tanks.appendChild(g);
        rec = { g, barrel: g.querySelector('.barrel'), facing: p.facing, at };
        rec.barrel.style.transition = 'none';
        rec.barrel.style.transform = `rotate(${p.facing}deg)`;
        g.getBoundingClientRect();           // flush so the first placement does not animate
        g.style.transition = '';
        rec.barrel.style.transition = '';
        tankEls.set(p.id, rec);
      } else {
        // over an edge: appear on the far side rather than slide back across the whole board
        const jumped = torus && (Math.abs(at[0] - rec.at[0]) > N / 2 || Math.abs(at[1] - rec.at[1]) > N / 2);
        rec.g.style.transition = jumped ? 'none' : '';
        rec.at = at;
        rec.g.style.transform = pos;
        const delta = ((p.facing - rec.facing + 540) % 360) - 180;   // shortest way round
        rec.facing += delta;
        rec.barrel.style.transform = `rotate(${rec.facing}deg)`;
      }
    }
    for (const [id, rec] of tankEls) {
      if (!live.has(id)) { rec.g.remove(); tankEls.delete(id); }
    }
  }

  // ---- the log panel ----
  // An HTML box laid over the panel on the right, so it can be scrolled with a wheel or a finger.
  const LOG = { x: 3600, y: 232, w: 1220, h: 1006 + RIGHT_SHIFT };      // where it sits, in board drawing units

  function placeLog() {
    const m = svg && logBox && layers['r-log'] && layers['r-log'].getScreenCTM();
    if (!m) return;
    logBox.style.width = LOG.w + 'px';
    logBox.style.height = LOG.h + 'px';
    // placed on the page, not the window, so it scrolls with a small screen's tall layout
    logBox.style.transform = `translate(${m.e + LOG.x * m.a + window.scrollX}px, ${m.f + LOG.y * m.d + window.scrollY}px) scale(${m.a})`;
  }

  // One action per line, in chess-like notation (see the key above the log).
  function logMarkup(state, ctx) {
    const history = state.history || [];
    const who = (i, after, whole) => {     // whole = the player, not one of their tanks          // marker before the name; after it for the tank being shot or given to
      const p = state.players[i];
      if (!p) return '?';
      const mark = `<i${after ? ' class="after"' : ''} style="background:${look(p.color).edge}"></i>`, name = `<b${after ? ' class="target"' : ''}>${esc(whole ? p.name : tankName(p))}</b>`;
      return after ? name + mark : mark + name;
    };
    const list = names => names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
    const moved = (seat, path, into, grey) => {
      const squares = [];
      for (let i = 0; i < path.length; i += 2) squares.push(Rules.square(path[i], path[i + 1], N));
      let s = `${who(seat)} <code>M ${squares.join('-')}</code>`;
      if (into && into.length) {
        s += `, into range of ${list(into.map(i => who(i)))}`;
        if (grey) s += `${into.length > 1 ? ',' : ''} and the grey area`;
      } else if (grey) s += ', into the grey area';
      return s;
    };
    const firstDraft = history.length - (ctx.draftLog || 0);
    let round = -1, s = '';
    // Several range-ups in a row by one player (always the same turn) are one line: R +2.
    const moreRange = n => !!history[n + 1] && history[n][1] === 'r' && history[n + 1][1] === 'r' && history[n + 1][2] === history[n][2] && history[n + 1][0] === history[n][0];
    let raised = 0;
    history.forEach(([r, kind, ...v], n) => {
      if (kind === 'r') { raised++; if (moreRange(n)) return; }
      if (r !== round) { round = r; s += `<h4>${r ? `Round ${r}` : 'Set-up'}</h4>`; }
      const squares = at => at.reduce((list, x, i) => (i % 2 ? list : list.concat(Rules.square(x, at[i + 1], N))), []).join(', ');
      const line = kind === 'm' ? moved(...v)
        : kind === 'o' ? `${who(v[0], false, Rules.placeCount(state) > 1)} <code>P ${squares(v.slice(1))}</code>`
        : kind === 's' || kind === 't' ? `${who(v[0])} <code>${kind === 't' ? 'G' : kind.toUpperCase()}</code> ${who(v[1], true)}${kind === 't' && v[4] ? ' <span class="bluestar">\u2605</span>' : ''}`
        : kind === 'd' ? `${who(v[0])} <code>D ${Rules.square(v[1], v[2], N)}</code>${v[3].length ? `, hits ${list(v[3].map(i => who(i)))}` : ''}`
        : kind === 'z' ? 'Draw'
        : kind === 'r' ? `${who(v[0])} <code>R +${raised}</code>`
        : kind === 'k' ? `${who(v[0])} <code>X ${Rules.square(v[1], v[2], N)}</code>`
        : kind === 'w' ? `${who(v[0])} Win`
        : `${who(v[0])} pass`;
      const cls = (n < firstDraft ? '' : 'draft') + (ctx.review === n ? ' sel' : '');
      s += `<p data-i="${n}"${cls.trim() ? ` class="${cls.trim()}"` : ''}>${line}${n < firstDraft ? '' : ctx.planning ? ' (premove)' : ' (not committed)'}</p>`;
      raised = 0;
    });
    return s || '<p class="empty">No moves yet.</p>';
  }

  // Letters under the board and numbers to its right (the left side is where the turn arrow sits).
  function coordsMarkup() {
    let s = '';
    for (let k = 0; k < N; k++) {
      const x = wrap(k + OX), y = wrap(k + OY), size = Math.min(40, CELL * 0.42);
      s += text(BX + (k + 0.5) * CELL, BY + SPAN + 58, size, Rules.FILES[x], ' text-anchor="middle"');
      s += text(BX + SPAN + 46, BY + (k + 0.5) * CELL + size * 0.35, size, String(N - y), ' text-anchor="middle"');
    }
    return s;
  }

  // Redraw the log, following the newest entry unless the reader has scrolled back up.
  function renderLog(state, ctx) {
    if (!logBox) return;
    logBox.hidden = false;
    placeLog();
    const html = logMarkup(state, ctx);
    if (html === logHtml) return;
    const top = logBox.scrollTop;
    const follow = ctx.review === null && top + logBox.clientHeight >= logBox.scrollHeight - 40;
    logBox.innerHTML = logHtml = html;
    logBox.scrollTop = follow ? logBox.scrollHeight : top;     // picking a line must not move the list
  }

  // Scroll the log so the line for entry i is in view (stepping through a replay).
  function showLine(i) {
    const line = logBox && logBox.querySelector(`p[data-i="${i}"]`);
    if (!line) return;
    const top = line.offsetTop, bottom = top + line.offsetHeight;
    if (top - 60 < logBox.scrollTop) logBox.scrollTop = top - 60;          // 60: room for the round heading
    else if (bottom > logBox.scrollTop + logBox.clientHeight) logBox.scrollTop = bottom - logBox.clientHeight;
  }

  // Copy replay sits in the top right corner of the log, above the key to the notation.
  function copyButtonMarkup(state, ctx) {
    const on = ctx.canShare;                  // only committed actions can be shared
    const blast = (Rules.rulesOf(state).place ? 'P placed · ' : '') + (Rules.rulesOf(state).detonate ? 'D detonate · ' : '');
    return text(3630, 208, Rules.rulesOf(state).place ? 26 : 29, `M move · S shoot · G give · R range up · ${blast}X destroyed`, ' fill="var(--grey6)"') +
      `<g class="btn${on ? '' : ' off'}" data-btn="replay"><title>Copy this game as a replay code to send to someone</title>` +
      `<rect x="4450" y="110" width="350" height="58" fill="var(--paper)"/>` +
      text(4625, 151, 34, ctx.copied ? 'Copied!' : 'Copy replay', ' text-anchor="middle"') + `</g>`;
  }

  // ctx.draft = actions drafted this turn and not yet committed, ctx.redo = actions that can be redone.
  function buttons(state, ctx, cur) {
    const ap = cur ? Rules.starsOf(cur) : 0;
    const act = ctx.canAct && cur && cur.alive && state.phase === 'playing';
    const canShoot = act && ap > 0 && Rules.shootTargets(state, cur.id).some(t => !state.shot.includes(t.id));
    const canTrade = act && ap > 0 && Rules.giveTargets(state, cur.id).some(t => !Rules.tradeProblem(state, cur, t));
    const two = Rules.versionOf(state) > 1;
    return [
      { id: 'move', label: 'Move', note: 'up to 2 spaces', cost: '1 AP', on: act && ap > 0 },
      { id: 'shoot', label: 'Shoot', note: 'an opponent in range, -1 HP', cost: '1 AP', on: canShoot },
      { id: 'trade', label: 'Give', note: Rules.rulesOf(state).farGive ? '1 star: any opponent, or your tank in range' : two ? '1 star to a tank in range' : '+1 AP to a tank in range', cost: '1 AP', on: canTrade },
      { id: 'range', label: 'Increase range', note: '+1 space', cost: '1 AP', on: act && ap > 0 }
    ].concat(two ? [{ id: 'detonate', label: 'Detonate', note: 'blow this tank up, -1 HP to tanks beside it', cost: '', on: act }] : [])
      .map(b => Object.assign(b, { cost: two && b.cost === '1 AP' ? '1 star' : b.cost, sel: ctx.mode === b.id }));
  }

  // The panel under the log while watching a replay.
  function replayMarkup(state, ctx) {
    const { step, steps } = ctx.replay;
    let s = `<rect class="panel" x="3590" y="1290" width="1240" height="560"/>` +
      text(3630, 1350, 48, 'Replay', ' font-weight="bold"') +
      text(3630, 1396, 36, esc(ctx.message || `Round ${state.round} · step ${step} of ${steps}. Press Next, or click a log line.`));
    [['next', '<tspan font-weight="bold">Next</tspan>', step < steps], ['list', 'All replays', true]]
      .forEach(([id, label, on], i) => {
        const y = 1420 + i * 100;
        s += `<g class="btn${on ? '' : ' off'}" data-btn="${id}"><rect x="3620" y="${y}" width="1180" height="90" fill="var(--paper)"/>` +
          text(4210, y + 59, 44, label, ' text-anchor="middle"') + `</g>`;
      });
    return s;
  }

  function actionsMarkup(state, ctx, cur) {
    if (ctx.replay) return replayMarkup(state, ctx);
    const over = state.phase === 'over';
    const champion = over && state.players.find(p => Rules.ownerOf(p) === state.winner);
    const placing = state.phase === 'placing';
    let head, hint;
    if (ctx.review !== null) {
      head = 'Looking back';
      hint = `${placing ? 'Set-up' : `Round ${state.round}`}. Click the line again, or Back to now.`;
    } else if (placing) {
      const who = esc(state.players.find(p => Rules.ownerOf(p) === Rules.placerOf(state)).name);
      head = !ctx.canAct ? `${who} is placing` : ctx.isLocal ? `${who} places` : Rules.placeCount(state) > 1 ? 'Place your tanks' : 'Place a tank';
      hint = !ctx.canAct ? 'The turn order is shown once every tank is down.'
        : ctx.draft < Rules.placeCount(state) ? `Click a dotted square for tank ${state.players.filter(p => Rules.ownerOf(p) === Rules.placerOf(state) && p.x !== null).length + 1}.`
        : `Commit to lock ${ctx.draft > 1 ? 'them' : 'it'} in, or Undo.`;
    } else if (over && !ctx.canAct) {
      head = champion ? `${esc(champion.name)} wins!` : 'Draw!';
      hint = 'Game over.';
    } else if (ctx.planning) {
      head = `Premove \u00b7 tank ${cur.num}`;
      hint = over ? 'That ends the game.'
        : !cur.alive ? 'That tank blew up. Set the premove, or Undo.'
        : ctx.mode === 'move' ? 'Click a marked square (up to 2 spaces).'
        : ctx.mode === 'shoot' ? 'Click a tank with a red ring to shoot it.'
        : ctx.mode === 'trade' ? `Click a tank with a ${dark() ? 'white' : 'black'} ring to give it 1 star.`
        : ctx.draft ? 'Only you see it. It plays when this tank\u2019s turn comes.'
        : `Plan its next turn (round ${state.round}), or set it empty to pass.`;
    } else if (ctx.canAct) {
      head = ctx.isLocal ? `${esc(tankName(cur))}’s turn` : `Your turn${cur.num ? ` · tank ${cur.num}` : ''}`;
      hint = over ? 'That ends the game. Commit to lock it in.'
        : !cur.alive ? 'That tank blew up. Commit to lock it in, or Undo.'
        : ctx.mode === 'move' ? 'Click a marked square (up to 2 spaces).'
        : ctx.mode === 'shoot' ? 'Click a tank with a red ring to shoot it.'
        : ctx.mode === 'trade' ? `Click a tank with a ${dark() ? 'white' : 'black'} ring to give it 1 ${cur.num ? 'star' : 'AP'}.`
        : Rules.starsOf(cur) < 1 ? `No ${cur.num ? 'stars' : 'action points'} left. Undo, or Commit to end your turn.`
        : ctx.draft > 0 ? `Draft: ${ctx.draft} not committed yet. Nobody sees it until you commit.` : '';   // the header already says it is your turn
    } else {
      head = `${esc(tankName(cur))}’s turn`;
      hint = ctx.spectator ? 'You are watching this game.' : ctx.premoves && ctx.premoves.length ? 'Waiting\u2026 You can set your next turns now.' : 'Waiting…';
    }
    if (ctx.outdated) hint = Rules.NEWER;
    else if (ctx.offline) hint = 'Connection lost. Reconnecting…';
    else if (ctx.message && ctx.review === null) hint = ctx.message;

    let s = `<rect class="panel" x="3590" y="1290" width="1240" height="560"/>` +
      text(3630, 1350, 48, head, ' font-weight="bold"') +
      text(3630, 1396, 36, esc(hint));
    // Undo / Redo / Commit sit beside the heading. Commit also ends the turn.
    const small = (id, x, w, label, on, tip) =>
      `<g class="btn${on ? '' : ' off'}" data-btn="${id}"><title>${tip}</title><rect x="${x}" y="1306" width="${w}" height="58" fill="var(--paper)"/>` +
      text(x + w / 2, 1347, 34, label, ' text-anchor="middle"') + `</g>`;
    const n = k => k > 0 ? ` <tspan font-size="26" fill="var(--grey6)">(${k})</tspan>` : '';
    if (ctx.review !== null) {
      s += small('now', 4450, 350, '<tspan font-weight="bold">Back to now</tspan>', true, 'Return to the current board (Esc)');
    } else {
      s += small('undo', 4050, 190, 'Undo' + n(ctx.draft), ctx.canAct && ctx.draft > 0, 'Undo (Ctrl+Z)');
      s += small('redo', 4250, 190, 'Redo' + n(ctx.redo), ctx.canAct && ctx.redo > 0, 'Redo (Ctrl+Y)');
      if (ctx.planning) s += small('commit', 4450, 350, `<tspan font-weight="bold">${ctx.draft ? 'Set premove' : 'Premove a pass'}</tspan>`, ctx.canAct, 'Play this by itself when the turn comes');
      else s += small('commit', 4450, 350, '<tspan font-weight="bold">Commit turn</tspan>', ctx.canAct && (!placing || ctx.draft === Rules.placeCount(state)), 'Lock in your actions and end your turn');
    }
    if (placing && ctx.review === null) return s + text(3630, 1500, 36, 'Any empty square outside the grey centre.');
    if (ctx.premoves && !ctx.planning && ctx.premoves.length) return s + premoveRows(ctx.premoves);
    const all = placing ? [] : buttons(state, ctx, cur);
    if (ctx.planning) all.push({ id: 'back', label: 'Back', note: 'without changing the premove', cost: '', on: ctx.canAct });
    const step = all.length > 5 ? 71 : all.length > 4 ? 84 : 100;   // five or six buttons sit closer together
    all.forEach((b, i) => {
      const y = 1420 - (all.length > 4 ? 6 : 0) + i * step, h = step - 10, mid = y + h / 2 + 14;
      s += `<g class="btn${b.on ? '' : ' off'}" data-btn="${b.id}">` +
        `<rect x="3620" y="${y}" width="1180" height="${h}" fill="${b.sel ? 'var(--hi)' : PAPER}"/>` +
        text(3650, mid, 44, `${b.label} <tspan font-size="32" fill="var(--grey6)">${b.note}</tspan>`) +
        text(4770, mid, 40, b.cost, ' text-anchor="end"') +
        `</g>`;
    });
    return s;
  }

  // While you wait: a box for each of your living tanks, to set, change or cancel its premove.
  function premoveRows(rows) {
    const step = Math.min(140, 426 / rows.length), h = step - 12, two = h > 80;      // many tanks: one line each
    return rows.map((p, i) => {
      const y = 1414 + i * step, set = p.words !== undefined, w = set ? 940 : 1180, words = set && p.words.length > 26 ? p.words.slice(0, 25) + '\u2026' : p.words;
      const note = !set ? 'Set its next turn now' : p.why ? `Won\u2019t play now: ${p.why}` : p.away ? 'Plays even if you close the game' : 'Plays if this page is open';
      const colour = set && p.why ? 'var(--red)' : 'var(--grey6)';
      return `<g class="btn" data-btn="plan:${esc(p.id)}"><title>${set ? 'Change this premove' : 'Plan this tank\u2019s next turn'}</title><rect x="3620" y="${y}" width="${w}" height="${h}" fill="var(--paper)"/>` +
        text(3650, y + (two ? h / 2 - 8 : h / 2 + 14), 42, `<tspan font-weight="bold">Tank ${p.num}</tspan> ${set ? esc(words) : `on ${p.at}`}`) +
        (two ? text(3650, y + h / 2 + 38, 32, esc(note), ` fill="${colour}"`) : '') + `</g>` +
        (set ? `<g class="btn" data-btn="unplan:${esc(p.id)}"><title>Take this premove back</title><rect x="4572" y="${y}" width="228" height="${h}" fill="var(--paper)"/>` +
          text(4686, y + h / 2 + 14, 40, 'Cancel', ' text-anchor="middle"') + `</g>` : '');
    }).join('');
  }

  // The premoves you have set, drawn faintly on the board the way a log line is when you look back at it.
  function premoveMarks(ctx) {
    if (!ctx.premoves || ctx.review !== null) return '';
    return ctx.premoves.map(p => (p.steps || []).map(([state, i]) => {
      const kind = state.history[i][1], tank = state.players[state.history[i][2]];
      if (kind === 'k' || kind === 'w' || kind === 'z') return '';
      const next = state.history[i + 1];
      if (kind === 'r' && next && next[1] === 'r') return '';
      let extra = '';
      if (kind === 'r') {
        const by = tank.range - last[0].players[state.history[i][2]].range;
        extra = `<text class="mark-label" x="${cellCx(tank.x)}" y="${sy(tank.y) > 0 ? top(tank.y) - 4 : top(tank.y) + CELL + 40}" font-size="50" font-weight="bold" text-anchor="middle" fill="var(--ink)" stroke="var(--paper)" stroke-width="12" paint-order="stroke">R +${by}</text>`;
      }
      return `<g class="premove" opacity=".5">${marksMarkup(state, { review: i, history: state.history })}${extra}</g>`;
    }).join('')).join('');
  }

  function infoMarkup(state, ctx) {
    const living = state.players.filter(p => p.alive), off = living.filter(p => hidden.has(p.id)).length;
    const ranges = ['ranges', `Ranges: ${!off ? 'all shown' : off < living.length ? 'some hidden' : 'all hidden'}`, living.length > 0];
    const theme = infoButton('theme', BY, themeLabel(), true);      // above Round, level with the top of the table
    if (ctx.replay) return theme + text(113, 262, 34, '<tspan font-weight="bold">Replay</tspan>') + infoButtons([ranges]);
    const me = state.players.find(p => Rules.ownerOf(p) === ctx.myId);
    let s = theme + text(113, 262, 34, `Room: <tspan font-weight="bold">${esc(ctx.room)}</tspan>`);
    if (me) {
      s += text(113, 322, 34, 'You:') +
        `<rect x="205" y="282" width="150" height="48" fill="${look(me.color).edge}" fill-opacity="${TINT}"/>` +
        `<text class="tagtxt" x="211" y="320" font-size="${FONT}">${esc(me.name)}</text>`;
    } else {
      s += text(113, 322, 34, 'Spectating');
    }
    const buttons = [
      !ctx.isLocal && ['copy', 'Copy invite link', true],
      ['past', 'Past games', true],
      ranges,
      ctx.alerts !== null && ctx.alerts !== undefined && ['alerts', ctx.alerts ? 'Turn alerts: on' : 'Turn alerts: off', true],
      ctx.discord !== null && ctx.discord !== undefined && ['discord', ctx.discord ? 'Discord pings: on' : 'Discord pings: off', true]
    ].filter(Boolean);
    return s + infoButtons(buttons);
  }

  // The View button, above the middle of the board. Only a player on a board that wraps has it. On a small screen
  // it is as big as the buttons beside the table are there. The space it needs is added above everything else.
  const hasView = (state, ctx) => torus && !ctx.replay && state.players.some(p => Rules.ownerOf(p) === ctx.myId);
  const viewSize = () => (layout === 'wide' ? 1 : 1.44);
  const viewSpace = () => (viewShown ? 58 * viewSize() + 6 : 0);
  function viewMarkup() {
    const k = viewSize(), w = 420 * k, h = 58 * k, x = BX + (SPAN - w) / 2, y = BY - 16 - h;
    return `<g class="btn" data-btn="view"><rect class="panel" x="${x}" y="${y}" width="${w}" height="${h}"/>` +
      text(BX + SPAN / 2, y + 40 * k, 30 * k, centred ? 'View: your tanks centred' : 'View: standard', ' text-anchor="middle"') + `</g>`;
  }

  // The buttons left of the table. Six of them end above the rules panel, even with 2 players.
  function infoButtons(list) {
    return list.map(([id, label, on], i) => infoButton(id, 360 + i * 71, label, on)).join('');
  }
  function infoButton(id, y, label, on) {
    return `<g class="btn${on ? '' : ' off'}" data-btn="${id}"><rect x="113" y="${y}" width="420" height="58" fill="var(--paper)"/>` +
        text(323, y + 40, 30, label, ' text-anchor="middle"') + `</g>`;
  }

  // How many range-ups the reviewed log line stands for (back-to-back ones share a line).
  function rangeRun(ctx) {
    const log = ctx.history, [round, , seat] = log[ctx.review];
    let by = 1;
    while (log[ctx.review - by] && log[ctx.review - by][1] === 'r' && log[ctx.review - by][2] === seat && log[ctx.review - by][0] === round) by++;
    return by;
  }

  // Looking back at a range increase: a chessboard of white and the player's colour on the squares it added.
  function gainMarkup(state, ctx) {
    if (ctx.review === null || ctx.history[ctx.review][1] !== 'r') return '';
    const p = state.players[ctx.history[ctx.review][2]], before = p.range - rangeRun(ctx);
    // Drawn square by square: a repeating <pattern> gets resampled and leaves a half-shade blur beside each edge.
    const q = CELL / 4, inset = 3;            // 4x4 per board square, kept just clear of the grid lines
    let white = '', grey = '', fills = '', edges = '';
    const rect = (x, y, w, h) => `M${x} ${y}h${w}v${h}h${-w}z`;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const away = Rules.gap(state, p, { x, y });
        if (away <= before || away > p.range) continue;
        const x0 = left(x), y0 = top(y);
        const back = rect(x0 + inset, y0 + inset, CELL - 2 * inset, CELL - 2 * inset);
        if (Rules.isGrey(state, x, y)) grey += back; else white += back;   // the grey centre stays grey
        for (let j = 0; j < 4; j++) {
          for (let i = j % 2; i < 4; i += 2) {
            const x1 = x0 + Math.max(i * q, inset), x2 = x0 + Math.min((i + 1) * q, CELL - inset);
            const y1 = y0 + Math.max(j * q, inset), y2 = y0 + Math.min((j + 1) * q, CELL - inset);
            fills += rect(x1, y1, x2 - x1, y2 - y1);
            edges += rect(x1 + 1.3, y1 + 1.3, x2 - x1 - 2.6, y2 - y1 - 2.6);
          }
        }
      }
    }
    const colour = look(p.color).edge;
    return `<path class="mark-gain" d="${white}" fill="var(--paper)"/><path class="mark-gain" d="${grey}" fill="var(--centre)"/><g shape-rendering="crispEdges">` +
      `<path d="${fills}" fill="${colour}" fill-opacity="${TINT}"/>` +
      `<path d="${edges}" fill="none" stroke="${colour}" stroke-width="1" vector-effect="non-scaling-stroke" stroke-opacity="0.4"/></g>`;   // 1px at any size, so all match
  }

  // What one log line did, drawn over the board as it was just after it.
  function marksMarkup(state, ctx) {
    if (ctx.review === null) return '';
    const log = ctx.history, entry = log[ctx.review], [, kind, seat] = entry;
    const player = i => state.players[i];
    const centre = p => [cellCx(p.x), cellCy(p.y)];
    const colour = look(player(seat).color).edge;
    // a straight piece from a to b, pulled in at the ends so the tanks stay visible
    const towards = (a, b, by) => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [a[0] + (b[0] - a[0]) * by / d, a[1] + (b[1] - a[1]) * by / d]; };
    const line = (points, stroke, dash, width = 10) => {
      const d = 'M' + points.map(p => p.join(' ')).join('L');
      return `<path d="${d}" fill="none" stroke="var(--paper)" stroke-width="${width + 10}" stroke-linejoin="round" stroke-linecap="round"/>` +
        `<path class="mark-line" d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round"${dash ? ' stroke-dasharray="22 14"' : ''}/>`;
    };
    const arrowHead = (from, to, fill) => {
      const deg = Math.atan2(to[1] - from[1], to[0] - from[0]) * 180 / Math.PI;
      return `<path d="M0 0L-36 -22L-36 22Z" transform="translate(${to[0]} ${to[1]}) rotate(${deg})" fill="${fill}" stroke="var(--paper)" stroke-width="5"/>`;
    };
    const arrow = (from, to, stroke, dash) => {
      const gap = Math.min(62, Math.hypot(to[0] - from[0], to[1] - from[1]) * 0.24);   // smaller between neighbours
      const a = towards(from, to, gap), b = towards(to, from, gap);
      return line([a, towards(b, a, 28)], stroke, dash) + arrowHead(a, b, stroke);
    };
    const label = (x, y, words, fill) =>
      `<text class="mark-label" x="${x}" y="${y}" font-size="50" font-weight="bold" text-anchor="middle" fill="${fill}" ` +
      `stroke="var(--paper)" stroke-width="12" paint-order="stroke">${words}</text>`;
    const box = (x, y, stroke, extra) =>
      `<rect x="${left(x) + 8}" y="${top(y) + 8}" width="${CELL - 16}" height="${CELL - 16}" rx="14" fill="none" stroke="${stroke}" stroke-width="12"${extra || ''}/>`;
    const above = p => [cellCx(p.x), sy(p.y) > 0 ? top(p.y) - 4 : top(p.y) + CELL + 40];
    // On a board that wraps, a line is drawn going the short way, off the board if need be, and then
    // repeated a board's width to each side, cut to the board.
    const wrapped = inner => {
      if (!torus) return inner;
      let s = '';
      for (const dx of [-SPAN, 0, SPAN]) for (const dy of [-SPAN, 0, SPAN]) s += `<g transform="translate(${dx} ${dy})">${inner}</g>`;
      return `<g clip-path="url(#boardclip)"><g>${s}</g></g>`;
    };
    // the point to draw b at, going from a the short way
    const near = (a, b) => torus ? [BX + (sx(a.x) + across(b.x - a.x) + 0.5) * CELL, BY + (sy(a.y) + across(b.y - a.y) + 0.5) * CELL] : centre(b);

    if (kind === 'o') {
      let s = '';
      for (let i = 3; i < entry.length; i += 2) s += box(entry[i], entry[i + 1], colour);
      return s;
    }
    if (kind === 'm') {
      const path = entry[3], squares = [{ x: path[0], y: path[1] }];
      const taken = (x, y) => state.players.some((p, i) => i !== seat && p.alive && p.x === x && p.y === y);
      for (let i = 2; i < path.length; i += 2) {
        const a = squares[squares.length - 1], b = { x: path[i], y: path[i + 1] };
        // a two-step corner move: go round the side that is not occupied
        if (a.x !== b.x && a.y !== b.y) squares.push(taken(b.x, a.y) ? { x: a.x, y: b.y } : { x: b.x, y: a.y });
        squares.push(b);
      }
      const pts = [centre(squares[0])];
      for (let i = 1; i < squares.length; i++) {        // each step leads on from the last, even over an edge
        const a = squares[i - 1], b = squares[i], from = pts[i - 1];
        const dx = torus ? across(b.x - a.x) : b.x - a.x, dy = torus ? across(b.y - a.y) : b.y - a.y;
        pts.push([from[0] + dx * CELL, from[1] + dy * CELL]);
      }
      const n = pts.length, k = CELL / ART_CELL;
      pts[n - 1] = towards(pts[n - 1], pts[n - 2], 62 * k);                       // stop short of the tank
      const shaft = pts.slice(0, n - 1).concat([towards(pts[n - 1], pts[n - 2], 28)]);
      let s = box(path[0], path[1], colour, ' stroke-dasharray="20 14"') + wrapped(line(shaft, colour) + arrowHead(pts[n - 2], pts[n - 1], colour));
      for (let i = 2; i < path.length - 2; i += 2) s += `<circle cx="${cellCx(path[i])}" cy="${cellCy(path[i + 1])}" r="13" fill="var(--paper)" stroke="${colour}" stroke-width="7"/>`;
      return s;
    }
    if (kind === 's' || kind === 't') {
      const to = { x: entry[4], y: entry[5] }, shot = kind === 's', ink = shot ? RED : INK;
      // the label goes on the far side of the target from where the arrow comes in
      let [lx, ly] = above(to);
      if (sy(player(seat).y) < sy(to.y) && sy(to.y) < N - 1) ly = top(to.y) + CELL + 44;
      // version 2 says which colour of star arrived
      const star = !shot && entry.length > 6 ? (entry[6] ? BLUE_STAR : INK) : null;
      return wrapped(arrow(centre(player(seat)), near(player(seat), to), ink, !shot)) + box(to.x, to.y, ink) +
        label(lx, ly, shot ? '\u22121 HP' : star ? '+1 \u2605' : '+1 AP', star || ink);
    }
    if (kind === 'd') {
      const x = entry[3], y = entry[4];
      let s = '';
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (!torus && !Rules.inBounds(x + dx, y + dy, N)) continue;
        s += `<rect x="${left(x + dx) + 4}" y="${top(y + dy) + 4}" width="${CELL - 8}" height="${CELL - 8}" fill="var(--red)" fill-opacity="${dx || dy ? 0.18 : 0.4}" stroke="var(--red)" stroke-width="6"/>`;
      }
      for (const i of entry[5]) s += label(cellCx(player(i).x), above(player(i))[1], '\u22121 HP', RED);
      return s + label(cellCx(x), cellCy(y) + 18, 'boom', RED);
    }
    if (kind === 'r') return box(player(seat).x, player(seat).y, colour);   // the new squares are drawn by gainMarkup
    if (kind === 'k') {
      const x = cellCx(entry[3]), y = cellCy(entry[4]), r = 56;
      return line([[x - r, y - r], [x + r, y + r]], RED, false, 16) + line([[x - r, y + r], [x + r, y - r]], RED, false, 16);
    }
    const who = player(seat), [lx, ly] = above(who);
    return box(who.x, who.y, colour) + label(lx, ly, kind === 'w' ? 'Win' : kind === 'z' ? 'Draw' : 'pass', INK);
  }

  // state = the board to draw (possibly a past one); ctx.history / ctx.round describe the game as it is now.
  // ---------- small screens ----------
  // The wide drawing is shrunk to fit the window. Once that would make board squares smaller than about 29 pixels
  // and text smaller than about 8 (a window under 980 wide or 412 high, so a phone), the parts are rearranged and
  // enlarged instead, and the page scrolls. Bigger screens keep the wide drawing exactly as it was.
  const SMALL = 0.2;
  function layoutFor(w, h) {
    if (Math.min(w / 4904, h / 2060) >= SMALL) return 'wide';
    return w >= h ? 'side' : 'tall';
  }

  // Each part: the box it covers in the wide drawing, then where it goes and how much bigger it gets.
  // tall: everything in one column, the board first. side: the board with the actions and table beside it
  // (sized so that row fits the screen's height), and the rules and log below.
  function placements() {
    const board = { x: 1560, y: 30 - viewSpace(), w: 2020, h: 2010 + viewSpace() };
    const actions = { x: 3580, y: 1390, w: 1260, h: 580 };
    const log = { x: 3580, y: 40, w: 1260, h: 1340 };
    const top = { x: 100, y: 30, w: 1400, h: rulesTop - 50 };
    const rules = { x: 100, y: rulesTop - 10, w: 1400, h: BOTTOM - rulesTop + 30 };
    const out = {}, put = (id, box, x, y, width) => { const k = width / box.w; out[id] = { box, x, y, k }; return y + box.h * k; };
    if (layout === 'tall') {
      let y = put('r-board', board, 0, 0, 2020) + 40;
      y = put('r-actions', actions, 0, y, 2020) + 40;
      const k = 2020 / 1400;                     // the table and rules keep their gap from the wide drawing
      put('r-top', top, 0, y, 2020);
      y = put('r-rules', rules, 0, y + (rules.y - top.y) * k, 2020) + 40;
      y = put('r-log', log, 0, y, 2020) + 20;
      return { out, w: 2020, h: y };
    }
    const right = 1720, rx = 2060;
    let y = put('r-actions', actions, rx, 0, right) + 30;
    put('r-top', top, rx, y, right);
    const row = 2040 + viewSpace(), below = row + 10;
    const h1 = put('r-rules', rules, 0, below, 1820);
    const h2 = put('r-log', log, 1860, below, rx + right - 1860);
    put('r-board', board, 0, 0, 2020);
    return { out, w: rx + right, h: Math.max(h1, h2) + 20, row };
  }

  // The window's size as if nobody had pinched to zoom. On an iPhone or iPad, innerWidth and innerHeight shrink while
  // you are pinched in, so the next move or reload would draw the whole game too small, with lines too thick for it.
  // clientWidth doesn't shrink, so it gives the pinch away. Everywhere else this is just innerWidth and innerHeight.
  function windowSize() {
    const pinch = Math.max(1, document.documentElement.clientWidth / window.innerWidth);
    return [window.innerWidth * pinch, window.innerHeight * pinch];
  }

  function applyLayout() {
    const ids = ['r-top', 'r-rules', 'r-board', 'r-log', 'r-actions'];
    document.body.classList.toggle('small', layout !== 'wide');
    if (layout === 'wide') {
      for (const id of ids) layers[id].removeAttribute('transform');
      svg.setAttribute('viewBox', `0 ${-viewSpace()} 4904 ${2060 + viewSpace()}`);
      svg.style.width = svg.style.height = '';
      return;
    }
    const p = placements();
    for (const id of ids) {
      const { box, x, y, k } = p.out[id];
      layers[id].setAttribute('transform', `translate(${x} ${y}) scale(${k}) translate(${-box.x} ${-box.y})`);
    }
    svg.setAttribute('viewBox', `0 0 ${p.w} ${p.h}`);
    // tall: as wide as the screen. side: small enough that the board row fits the screen's height.
    const [w, h] = windowSize(), width = layout === 'tall' ? w : Math.min(w, h * p.w / p.row);
    svg.style.width = width + 'px';
    svg.style.height = width * p.h / p.w + 'px';
  }

  function onResize() {
    if (last && layoutFor(...windowSize()) !== layout) render(last[0], last[1]);
    else { if (last) applyLayout(); placeLog(); }
  }

  function render(state, ctx) {
    if (!svg || !state) return;
    last = [state, ctx];
    const mode = layoutFor(...windowSize());
    if (mode !== layout) { layout = mode; LW = mode === 'wide' ? 1 : 2; }
    const key = state.startedAt;
    if (key !== gameKey) {           // a new game: forget the old tank sprites
      gameKey = key;
      for (const rec of tankEls.values()) rec.g.remove();
      tankEls.clear();
    }
    loadHidden(state);
    const cur = state.phase === 'placing' ? null : state.players[state.turn];
    setView(state, ctx);

    const version = Rules.versionOf(state);
    if (version > 1) rulesTop = tableBottom(state) + GAP;
    if (rulesShown !== `${version}:${rulesTop}`) {
      rulesShown = `${version}:${rulesTop}`;
      layers.rulesbox.innerHTML = rulesMarkup(version);
    }
    layers.rounds.innerHTML = text(113, 202, 34, state.phase === 'placing' ? 'Set-up' : `Round ${state.round}`);   // on the same left edge as Room and You, 60 above Room
    layers.turns.innerHTML = turnsMarkup(state, ctx);
    layers.info.innerHTML = infoMarkup(state, ctx);
    viewShown = hasView(state, ctx);
    layers.view.innerHTML = viewShown ? viewMarkup() : '';
    highlights(state, ctx, cur);
    layers.fills.innerHTML = rangeFillMarkup(state);
    layers.gain.innerHTML = gainMarkup(state, ctx);
    layers.ranges.innerHTML = rangesMarkup(state);
    syncTanks(state);
    layers.marks.innerHTML = marksMarkup(state, ctx) + premoveMarks(ctx);
    renderLog(ctx.live || state, ctx);
    layers.logbtn.innerHTML = copyButtonMarkup(state, ctx);
    layers.actions.innerHTML = actionsMarkup(state, ctx, cur);
    fitTags(layers.turns);
    fitTags(layers.info);
    applyLayout();
    placeLog();
  }

  return { init, render, tankChip, copyText, showLine };
})();
