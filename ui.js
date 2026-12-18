// Renders the whole game as one SVG laid out exactly like "Copy of Tank Map.svg"
// (same 4904 x 2060 coordinate system). Artwork paths come from art.js.
const UI = (function () {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const BX = 1584, BY = 47.4, CELL = 147.1, N = Rules.BOARD;   // board origin + cell pitch
  const FONT = 38.5;

  // Colours sampled from the original svg.
  const TANK = {
    yellow: { body: '#ffd966', dark: '#f1c232', tag: '#ffd966', edge: '#f1c232' },
    purple: { body: '#b08afe', dark: '#8e61eb', tag: '#8e61eb', edge: '#8e61eb' },
    blue:   { body: '#cfe2f3', dark: '#a4c2f4', tag: '#cfe2f3', edge: '#6d9eeb' },
    green:  { body: '#38761d', dark: '#6aa84f', tag: '#b6d7a8', edge: '#38761d' }
  };
  const OUTLINE = 'stroke="#000" stroke-width="1" vector-effect="non-scaling-stroke" stroke-linejoin="round"';

  let svg = null, handlers = {};
  const layers = {};
  const tankEls = new Map();
  let gameKey = null;

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cellCx = x => BX + (x + 0.5) * CELL;
  const cellCy = y => BY + (y + 0.5) * CELL;

  // ---------- artwork ----------
  function tankInner(color) {
    const c = TANK[color] || TANK.yellow, T = ART.tank, P = T.parts;
    return `<g transform="translate(${-T.center[0]} ${-T.center[1]})">` +
      `<path d="${P.body}" fill="${c.body}" ${OUTLINE}/>` +
      `<path d="${P.treadL}" fill="${c.dark}" ${OUTLINE}/>` +
      `<path d="${P.treadR}" fill="${c.dark}" ${OUTLINE}/>` +
      `<path d="${P.turret}" fill="${c.dark}" ${OUTLINE}/>` +
      `<g class="barrel" style="transform-origin:${T.pivot[0]}px ${T.pivot[1]}px"><path d="${P.barrel}" fill="${c.body}" ${OUTLINE}/></g>` +
      `</g>`;
  }

  // Small standalone tank picture (used by the lobby).
  function tankChip(color, size) {
    const T = ART.tank, w = T.size[0] + 16, h = T.size[1] + 16;
    return `<svg xmlns="${NS}" viewBox="${-w / 2} ${-h / 2} ${w} ${h}" width="${size || 48}">${tankInner(color)}</svg>`;
  }

  function starAt(cx, cy, scale, extra) {
    const b = ART.star.bbox, mx = (b[0] + b[2]) / 2, my = (b[1] + b[3]) / 2;
    return `<g transform="translate(${cx} ${cy}) scale(${scale}) translate(${-mx} ${-my})"${extra || ''}>` +
      `<path d="${ART.star.d}" fill="#000"/></g>`;
  }

  // Action points are shown as that many stars (more stars = more AP), packed in
  // slightly overlapping rows. Past the limit it falls back to one star plus a count.
  function apStars(n, left, top, o) {
    const k = Object.assign({ scale: 0.85, dx: 42, dy: 44, perRow: 5, maxRows: 3 }, o);
    const w = 67.7 * k.scale, h = 64 * k.scale;
    if (n <= 0) return '';
    if (n > k.perRow * k.maxRows) {
      return starAt(left + w / 2, top + h / 2, k.scale) + text(left + w + 12, top + h / 2 + 14, FONT, `× ${n}`);
    }
    let s = '';
    for (let i = 0; i < n; i++) {
      s += starAt(left + w / 2 + (i % k.perRow) * k.dx, top + h / 2 + Math.floor(i / k.perRow) * k.dy, k.scale);
    }
    return s;
  }

  // ---------- static layout ----------
  function text(x, y, size, str, extra) {
    return `<text x="${x}" y="${y}" font-size="${size}"${extra || ''}>${str}</text>`;
  }

  function rulesMarkup() {
    // Left column: house rules for v1.
    let s = `<rect class="panel" x="113" y="881" width="1375" height="1092"/>`;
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
    s += `<rect x="913" y="1194" width="69" height="47" fill="#ffff00"/>`;
    s += text(729, 1232, FONT, 'to perform <tspan font-weight="bold">one</tspan> of four actions:');
    const bullets = [
      [1282, 'Move their tank to an adjacent space'], [1336, 'twice.', true],
      [1389, 'Shoot at another tank within shooting'], [1442, 'range, deducting one point of health.', true],
      [1496, 'Trade with another tank within'], [1549, 'shooting range, increasing the owning', true],
      [1602, 'players action points by one.', true],
      [1655, 'Increase the shooting range of their'], [1709, 'tank by one space.', true]
    ];
    for (const [y, t, cont] of bullets) {
      if (!cont) s += `<circle cx="738.5" cy="${y - 13}" r="8" fill="#000"/>`;
      s += L(y, t, 775);
    }
    s += L(1767, 'Players can pass to conserve action');
    s += L(1812, 'points between turns. A player loses if');
    s += L(1859, 'their tank reaches zero health. Author');
    s += L(1905, 'Luke Muscat and Joe Gatling');
    return s;
  }

  function boardMarkup() {
    let s = '';
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const fill = Rules.inGrey(x, y) ? '#f3f3f3' : '#fff';
        s += `<rect class="cell" x="${BX + x * CELL}" y="${BY + y * CELL}" width="${CELL}" height="${CELL}" fill="${fill}"/>`;
      }
    }
    return s;
  }

  function hitMarkup() {
    let s = '';
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        s += `<rect class="hit" data-x="${x}" data-y="${y}" x="${BX + x * CELL}" y="${BY + y * CELL}" width="${CELL}" height="${CELL}"/>`;
      }
    }
    return s;
  }

  function init(svgEl, h) {
    svg = svgEl;
    handlers = h;
    svg.innerHTML =
      `<rect x="0" y="0" width="4904" height="2060" fill="#fff"/>` +
      `<g id="rounds"></g>` +
      `<g id="info"></g>` +
      `<rect class="panel" x="614" y="73" width="730" height="749"/>` +
      text(705, 160, FONT + 0.5, 'Available Turns') +
      text(1070, 194, 30.5, 'Action Point') +
      `<g id="turns"></g>` +
      rulesMarkup() +
      boardMarkup() +
      `<g id="hl"></g><g id="ranges"></g><g id="tanks"></g>` +
      `<g id="diagram"></g>` +
      `<g id="actions"></g>` +
      `<g id="hits">${hitMarkup()}</g>`;
    for (const id of ['rounds', 'info', 'turns', 'hl', 'ranges', 'tanks', 'diagram', 'actions', 'hits']) {
      layers[id] = svg.querySelector('#' + id);
    }
    layers.hits.addEventListener('click', e => {
      const t = e.target;
      if (t.dataset && t.dataset.x !== undefined) handlers.onCell(+t.dataset.x, +t.dataset.y);
    });
    layers.actions.addEventListener('click', e => {
      const b = e.target.closest && e.target.closest('[data-btn]');
      if (b && !b.classList.contains('off')) handlers.onButton(b.dataset.btn);
    });
    layers.info.addEventListener('click', e => {
      const b = e.target.closest && e.target.closest('[data-btn]');
      if (b) handlers.onButton(b.dataset.btn);
    });
  }

  // ---------- dynamic parts ----------
  // Name tags: size the coloured highlight to the measured name, then put the rank after it.
  function fitTags(root) {
    for (const t of root.querySelectorAll('.tagtxt')) {
      let w = 0;
      try { w = t.getComputedTextLength(); } catch (e) { /* not rendered yet */ }
      if (!w) w = t.textContent.length * 22;
      const bg = t.previousElementSibling, rank = t.nextElementSibling;
      bg.setAttribute('width', Math.round(w + 12));
      if (rank && rank.classList.contains('rank')) {
        rank.setAttribute('x', Math.round(+bg.getAttribute('x') + w + 12 + 14));
      }
    }
  }

  function turnsMarkup(state) {
    let s = '';
    state.players.forEach((p, i) => {
      const y = 218 + i * 144, col = TANK[p.color];
      s += `<g${p.alive ? '' : ' opacity=".4"'}>` +
        `<rect x="705" y="${y}" width="150" height="48" fill="${col.tag}"/>` +
        `<text class="tagtxt" x="711" y="${y + 38}" font-size="${FONT}">${esc(p.name)}</text>` +
        `<text class="rank" x="880" y="${y + 38}" font-size="${FONT}">${Rules.placement(state, p.id) ? Rules.ordinal(Rules.placement(state, p.id)) : ''}</text>` +
        text(708, y + 84, FONT, `HP = ${p.hp}  Range = ${p.range}`) +
        apStars(p.ap, 1105, y + 3) +
        `</g>`;
    });
    if (state.phase === 'playing') {
      const y = 218 + state.turn * 144;
      s += `<path d="${ART.arrow.d}" transform="translate(0 ${y - 218})" fill="#000" ${OUTLINE}/>` +
        text(1472, y + 56, 18.4, 'Current turn', ' fill="#fff" font-weight="bold" text-anchor="middle"');
    }
    return s;
  }

  function highlights(state, ctx, cur) {
    const cells = new Map();     // 'x,y' -> { fill, go }
    const set = (x, y, fill, go) => cells.set(x + ',' + y, { x, y, fill, go });
    if (ctx.canAct && cur) {
      if (ctx.mode === 'move') {
        for (const c of Rules.moveTargets(state, cur.id)) set(c.x, c.y, '#b6d7a8', true);
      } else if (ctx.mode === 'shoot' || ctx.mode === 'trade') {
        const shoot = ctx.mode === 'shoot';
        const area = shoot ? '#f4cccc' : '#fff2cc', strong = shoot ? '#e06666' : '#ffd966';
        for (let y = 0; y < N; y++) {
          for (let x = 0; x < N; x++) {
            if (Rules.dist(cur, { x, y }) <= cur.range && !(x === cur.x && y === cur.y)) set(x, y, area, false);
          }
        }
        for (const t of Rules.inRange(state, cur.id)) {
          if (shoot && state.shot.includes(t.id)) set(t.x, t.y, '#d9d9d9', false);
          else set(t.x, t.y, strong, true);
        }
      }
    }
    let s = '';
    for (const c of cells.values()) {
      s += `<rect x="${BX + c.x * CELL}" y="${BY + c.y * CELL}" width="${CELL}" height="${CELL}" fill="${c.fill}" fill-opacity=".85"/>`;
    }
    if (cur && cur.alive && state.phase === 'playing') {
      s += `<rect x="${BX + cur.x * CELL + 7}" y="${BY + cur.y * CELL + 7}" width="${CELL - 14}" height="${CELL - 14}" ` +
        `fill="none" stroke="#000" stroke-width="5" stroke-dasharray="18 12" rx="6"/>`;
    }
    layers.hl.innerHTML = s;
    for (const r of layers.hits.children) {
      r.classList.toggle('go', !!(cells.get(r.dataset.x + ',' + r.dataset.y) || {}).go);
    }
  }

  // The edge of every living tank's range, drawn in that tank's colour. Lines sit on the grid lines
  // (each player nudged a little further inside so equal ranges do not hide each other). Board borders
  // are left alone.
  function rangesMarkup(state) {
    let s = '';
    state.players.forEach((p, k) => {
      if (!p.alive) return;
      const inside = (x, y) => Rules.inBounds(x, y) && Rules.dist(p, { x, y }) <= p.range;
      const off = k * 5;
      let d = '';
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          if (!inside(x, y)) continue;
          const l = BX + x * CELL, t = BY + y * CELL, r = l + CELL, b = t + CELL;
          if (y > 0 && !inside(x, y - 1)) d += `M${l} ${t + off}H${r}`;
          if (y < N - 1 && !inside(x, y + 1)) d += `M${l} ${b - off}H${r}`;
          if (x > 0 && !inside(x - 1, y)) d += `M${l + off} ${t}V${b}`;
          if (x < N - 1 && !inside(x + 1, y)) d += `M${r - off} ${t}V${b}`;
        }
      }
      if (d) s += `<path d="${d}" fill="none" stroke="${TANK[p.color].edge}" stroke-width="5" stroke-linecap="square" stroke-opacity=".9"/>`;
    });
    return s;
  }

  function syncTanks(state) {
    const live = new Set();
    for (const p of state.players) {
      if (!p.alive) continue;
      live.add(p.id);
      let rec = tankEls.get(p.id);
      const pos = `translate(${cellCx(p.x)}px, ${cellCy(p.y)}px)`;
      if (!rec) {
        const g = document.createElementNS(NS, 'g');
        g.setAttribute('class', 'tank');
        g.innerHTML = tankInner(p.color);
        g.style.transition = 'none';
        g.style.transform = pos;
        layers.tanks.appendChild(g);
        rec = { g, barrel: g.querySelector('.barrel'), facing: p.facing };
        rec.barrel.style.transition = 'none';
        rec.barrel.style.transform = `rotate(${p.facing}deg)`;
        g.getBoundingClientRect();           // flush so the first placement does not animate
        g.style.transition = '';
        rec.barrel.style.transition = '';
        tankEls.set(p.id, rec);
      } else {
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

  function diagramMarkup(state, viewer) {
    if (!viewer) return '';
    const r = viewer.range, cx = 4130, cy = 720;
    const c = Math.max(18, Math.min(CELL, 1040 / (2 * r + 1)));
    let s = text(cx, 184, 45, `Range ${r}`, ' text-anchor="middle"');
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > r) continue;
        s += `<rect class="cell" x="${cx + dx * c - c / 2}" y="${cy + dy * c - c / 2}" width="${c}" height="${c}" fill="#fff"/>`;
      }
    }
    const sc = c / CELL;
    s += `<g transform="translate(${cx} ${cy}) scale(${sc})">${tankInner(viewer.color).replace('class="barrel" style="', 'class="barrel" style="transform:rotate(' + viewer.facing + 'deg);')}</g>`;
    return s;
  }

  // ctx.draft = actions drafted this turn and not yet committed, ctx.redo = actions that can be redone.
  function buttons(state, ctx, cur) {
    const ap = cur ? cur.ap : 0;
    const act = ctx.canAct && cur && state.phase === 'playing';
    const canShoot = act && ap > 0 && Rules.inRange(state, cur.id).some(t => !state.shot.includes(t.id));
    const canTrade = act && ap > 0 && Rules.inRange(state, cur.id).length > 0;
    return [
      { id: 'move', label: 'Move', note: 'up to 2 spaces', cost: '1 AP', on: act && ap > 0 },
      { id: 'shoot', label: 'Shoot', note: 'a tank in range, -1 HP', cost: '1 AP', on: canShoot },
      { id: 'trade', label: 'Trade', note: 'give a tank in range +1 AP', cost: '1 AP', on: canTrade },
      { id: 'range', label: 'Increase range', note: '+1 space', cost: '1 AP', on: act && ap > 0 }
    ].map(b => Object.assign(b, { sel: ctx.mode === b.id }));
  }

  function actionsMarkup(state, ctx, cur) {
    const over = state.phase === 'over';
    let head, hint;
    if (over && !ctx.canAct) {
      head = `${esc(Rules.byId(state, state.winner).name)} wins!`;
      hint = 'Game over.';
    } else if (ctx.canAct) {
      head = ctx.isLocal ? `${esc(cur.name)}’s turn` : 'Your turn';
      hint = over ? 'That wins the game. Commit to lock it in.'
        : ctx.mode === 'move' ? 'Click a green square (up to 2 spaces).'
        : ctx.mode === 'shoot' ? 'Click a red tank in range to shoot it.'
        : ctx.mode === 'trade' ? 'Click a yellow tank in range to give it 1 AP.'
        : cur.ap < 1 ? 'No action points left. Undo, or Commit to end your turn.'
        : '';                                   // the header already says it is your turn
    } else {
      head = `${esc(cur.name)}’s turn`;
      hint = ctx.spectator ? 'You are watching this game.' : 'Waiting…';
    }
    if (ctx.offline) hint = 'Connection lost. Reconnecting…';
    else if (ctx.message) hint = ctx.message;

    let s = `<rect class="panel" x="3590" y="1290" width="1240" height="720"/>` +
      text(3630, 1350, 48, head, ' font-weight="bold"') +
      text(3630, 1396, 36, esc(hint));
    if (ctx.canAct && ctx.draft > 0) {
      s += text(4800, 1350, 34, `Draft: ${ctx.draft} not committed yet`, ' text-anchor="end" font-weight="bold"');
    }
    const row = i => 1410 + i * 100;
    buttons(state, ctx, cur).forEach((b, i) => {
      const y = row(i);
      s += `<g class="btn${b.on ? '' : ' off'}" data-btn="${b.id}">` +
        `<rect x="3620" y="${y}" width="1180" height="90" fill="${b.sel ? '#ffff00' : '#fff'}"/>` +
        text(3650, y + 59, 44, `${b.label} <tspan font-size="32" fill="#666">${b.note}</tspan>`) +
        text(4770, y + 59, 40, b.cost, ' text-anchor="end"') +
        `</g>`;
    });
    // Undo / Redo side by side, then Commit (which also ends the turn).
    const half = (id, x, label, on) =>
      `<g class="btn${on ? '' : ' off'}" data-btn="${id}"><rect x="${x}" y="${row(4)}" width="585" height="90" fill="#fff"/>` +
      text(x + 30, row(4) + 59, 44, label) + `</g>`;
    s += half('undo', 3620, ctx.draft > 0 ? `Undo <tspan font-size="32" fill="#666">(${ctx.draft})</tspan>` : 'Undo', ctx.canAct && ctx.draft > 0);
    s += half('redo', 4215, ctx.redo > 0 ? `Redo <tspan font-size="32" fill="#666">(${ctx.redo})</tspan>` : 'Redo', ctx.canAct && ctx.redo > 0);
    if (ctx.skippable) {
      s += `<g class="btn" data-btn="skip"><rect x="3620" y="${row(5)}" width="1180" height="90" fill="#fff"/>` +
        text(3650, row(5) + 59, 40, `Skip ${esc(cur.name)}’s turn (offline)`) + `</g>`;
    } else {
      s += `<g class="btn${ctx.canAct ? '' : ' off'}" data-btn="commit"><rect x="3620" y="${row(5)}" width="1180" height="90" fill="#fff"/>` +
        text(3650, row(5) + 59, 44, `<tspan font-weight="bold">Commit</tspan> <tspan font-size="32" fill="#666">locks in your actions and ends your turn</tspan>`) +
        `</g>`;
    }
    return s;
  }

  function infoMarkup(state, ctx) {
    const me = state.players.find(p => p.id === ctx.myId);
    let s = text(113, 262, 34, `Room: <tspan font-weight="bold">${esc(ctx.room)}</tspan>`);
    if (me) {
      s += text(113, 322, 34, 'You:') +
        `<rect x="205" y="282" width="150" height="48" fill="${TANK[me.color].tag}"/>` +
        `<text class="tagtxt" x="211" y="320" font-size="${FONT}">${esc(me.name)}</text>`;
    } else {
      s += text(113, 322, 34, 'Spectating');
    }
    if (!ctx.isLocal) {
      s += `<g class="btn" data-btn="copy"><rect x="113" y="360" width="420" height="64" fill="#fff"/>` +
        text(323, 403, 30, 'Copy invite link', ' text-anchor="middle"') + `</g>`;
    }
    (ctx.log || []).slice(-8).forEach((line, i) => {
      s += text(113, 500 + i * 44, 32, esc(line.length > 30 ? line.slice(0, 29) + '…' : line));
    });
    return s;
  }

  function render(state, ctx) {
    if (!svg || !state) return;
    const key = state.startedAt;
    if (key !== gameKey) {           // a new game: forget the old tank sprites
      gameKey = key;
      for (const rec of tankEls.values()) rec.g.remove();
      tankEls.clear();
    }
    const cur = state.players[state.turn];
    const viewer = state.players.find(p => p.id === ctx.myId) || cur;

    layers.rounds.innerHTML = text(319, 145, 31, `Rounds ${state.round}`);
    layers.turns.innerHTML = turnsMarkup(state);
    layers.info.innerHTML = infoMarkup(state, ctx);
    highlights(state, ctx, cur);
    layers.ranges.innerHTML = rangesMarkup(state);
    syncTanks(state);
    layers.diagram.innerHTML = diagramMarkup(state, viewer);
    layers.actions.innerHTML = actionsMarkup(state, ctx, cur);
    fitTags(layers.turns);
    fitTags(layers.info);
  }

  return { init, render, tankChip, TANK };
})();
