// Premoves: a tank's whole next turn, set while someone else is playing (like a premove in online chess).
// No DOM or network, so it can be tested with `node premove.test.js`. game.js keeps, sends and plays them.
//
// A premove is { game, id, round, at, hp, marks, actions }:
//   game, id, round   the game (startedAt), the tank, and the round of the one turn it is for
//   at                when it was set (server time); a newer one for the same tank replaces it
//   hp                the HP of every tank of that player at the time
//   marks             every tank its shots and blasts would damage, with the square it stood on
//   actions           as for a normal turn (rules.js); none = pass
// It plays as a whole or not at all. It is called off if any of that player's tanks was hit since it was set, if
// a tank it would damage is not on the same square any more (or a blast would now hit other tanks), or if any of
// it is no longer allowed.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rules.js'));
  else root.Premove = factory(root.Rules);
})(typeof self !== 'undefined' ? self : this, function (Rules) {
  'use strict';

  const seat = (s, id) => s.players.findIndex(p => p.id === id);
  const tankName = p => (p.num ? `${p.name} #${p.num}` : p.name);
  // The round in which this tank's next turn falls. (For the tank whose turn it is now: its turn after this one.)
  const roundOf = (s, id) => s.round + (seat(s, id) > s.turn ? 0 : 1);

  // The board as it would be if that turn began right now: what a premove is planned on.
  function base(s, id) {
    const n = JSON.parse(JSON.stringify(s)), rules = Rules.rulesOf(s);
    n.round = roundOf(s, id); n.turn = seat(s, id); n.shot = [];
    const p = n.players[n.turn];
    p.ap = Math.min(rules.maxBlack || Infinity, p.ap + (Rules.isGrey(n, p.x, p.y) ? rules.greyAp : rules.turnAp));
    return n;
  }

  // Play the actions on a board where it is that tank's turn. marks = what they damage, and where it stands.
  function run(s, actions) {
    const marks = [];
    let now = s;
    for (let i = 0; i < actions.length; i++) {
      const r = Rules.apply(now, actions[i]);
      if (!r.ok) return r;
      const hit = r.events.flatMap(e => (e.t === 'shoot' ? [e.to] : e.t === 'detonate' ? e.hit : []));
      for (const id of hit) { const p = Rules.byId(now, id); marks.push([i, id, p.x, p.y]); }
      now = r.state;
    }
    return { ok: true, state: now, marks };
  }

  const ownHp = (s, id) => {
    const owner = Rules.ownerOf(Rules.byId(s, id));
    return Object.fromEntries(s.players.filter(p => Rules.ownerOf(p) === owner).map(p => [p.id, p.hp]));
  };

  // Plan a turn on the board as it is now. Returns { ok, plan } or { ok: false, error }.
  function make(s, id, actions, at) {
    const p = Rules.byId(s, id);
    if (!p || !p.alive || s.phase !== 'playing') return { ok: false, error: 'That tank has no next turn.' };
    const r = run(base(s, id), actions);
    return r.ok ? { ok: true, plan: { game: s.startedAt, id, round: roundOf(s, id), at, hp: ownHp(s, id), marks: r.marks, actions } } : r;
  }

  // Which of that player's tanks was hit since the premove was set, or null.
  const hitSince = (s, plan) => s.players.find(p => p.hp < plan.hp[p.id]) || null;

  // Is the turn it was made for still ahead, or going on now?
  const pending = (s, plan) => s.phase === 'playing' && plan.game === s.startedAt && seat(s, plan.id) >= 0 &&
    plan.round === (s.turn === seat(s, plan.id) ? s.round : roundOf(s, plan.id));

  // Why it would not play on this board, or ''. s: a board where it is that tank's turn (see base).
  function problem(s, plan) {
    const hurt = hitSince(s, plan);
    if (hurt) return `${hurt.num ? 'tank ' + hurt.num : 'your tank'} was hit`;
    for (const [, id, x, y] of plan.marks) {
      const p = Rules.byId(s, id);
      if (!p || !p.alive) return `${p ? tankName(p) : 'its target'} is already gone`;
      if (p.x !== x || p.y !== y) return `${tankName(p)} moved`;
    }
    const r = run(s, plan.actions);
    if (!r.ok) return r.error === 'You cannot move there.' ? 'its square is taken or blocked' : 'part of it is not possible any more';
    return JSON.stringify(r.marks) === JSON.stringify(plan.marks) ? '' : 'the blast would hit another tank';
  }

  // The state after playing it as that tank's turn, or null if it is called off or not its turn.
  function play(s, plan) {
    if (!pending(s, plan) || s.players[s.turn].id !== plan.id || problem(s, plan)) return null;
    const r = Rules.applyTurn(s, plan.actions);
    return r.ok ? r.state : null;
  }

  // The premove in the log's notation, like "M d4-d6, S Bob #1". where: a board it is allowed on.
  function words(s, plan) {
    if (!plan.actions.length) return 'pass';
    const n = Rules.sizeOf(s), out = [];
    let at = Rules.byId(s, plan.id), path = null, up = 0, range = -1;
    for (const a of plan.actions) {
      if (a.type === 'move') {
        if (path === null) { out.push(`M ${Rules.square(at.x, at.y, n)}`); path = out.length - 1; }
        out[path] += '-' + Rules.square(a.to.x, a.to.y, n);
        at = a.to; range = -1;
        continue;
      }
      path = null;
      if (a.type === 'range') {
        if (range < 0) { up = 0; range = out.push('') - 1; }
        out[range] = `R +${++up}`;
        continue;
      }
      range = -1;
      if (a.type === 'detonate') out.push(`D ${Rules.square(at.x, at.y, n)}`);
      else out.push(`${a.type === 'shoot' ? 'S' : 'G'} ${tankName(Rules.byId(s, a.target))}`);
    }
    return out.join(', ');
  }

  // For drawing it on the board: [state, log index] for each log entry it would make.
  function steps(s, plan) {
    const from = (s.history || []).length, after = [];
    let now = s;
    if (!plan.actions.length) {
      const n = JSON.parse(JSON.stringify(s));
      (n.history = n.history || []).push([s.round, 'p', s.turn]);
      return [[n, from]];
    }
    for (const a of plan.actions) {
      const r = Rules.apply(now, a);
      if (!r.ok) return [];
      after.push(now = r.state);
    }
    const out = [];
    for (let i = from; i < now.history.length; i++) {        // several moves can share one entry: the last one has it all
      out.push([after.filter(x => x.history.length === i + 1).pop() || after.find(x => x.history.length > i), i]);
    }
    return out;
  }

  // ---- premoves to pass, shared with the room ----
  // Only these are sent, so they also play while their player is away: whoever commits the turn before plays them.
  // Any other premove stays in its player's browser, because opponents could read it here and dodge.
  // The record is { v: 1, game, passes: { tank id: { at, round, hp } or { at, off: true } } }, kept as the last message
  // of its own channel and merged tank by tank, the newest winning, like the lobby (lobby.js).
  const num = v => typeof v === 'number' && Number.isFinite(v);
  const good = e => !!e && num(e.at) && (e.off === true || (num(e.round) && !!e.hp && typeof e.hp === 'object' && Object.values(e.hp).every(num)));
  const usable = rec => !!rec && rec.v === 1 && num(rec.game) && !!rec.passes && typeof rec.passes === 'object';
  const share = game => ({ v: 1, game, passes: {} });

  // Merge record b into a. Returns the record to keep (a newer game's replaces an older one's).
  function merge(a, b) {
    if (!usable(b) || (a && b.game < a.game)) return a;
    const out = a && a.game === b.game ? { v: 1, game: a.game, passes: Object.assign({}, a.passes) } : share(b.game);
    for (const [id, e] of Object.entries(b.passes)) if (good(e) && !(out.passes[id] && out.passes[id].at >= e.at)) out.passes[id] = e;
    return out;
  }
  // Does a hold anything that b lacks or has older?
  const ahead = (a, b) => !!a && (!usable(b) || b.game < a.game ||
    (b.game === a.game && Object.entries(a.passes).some(([id, e]) => !(good(b.passes[id]) && b.passes[id].at >= e.at))));

  const entry = plan => ({ at: plan.at, round: plan.round, hp: plan.hp });
  // The shared pass for a tank as a premove, or null.
  function passOf(rec, id) {
    const e = rec && Object.prototype.hasOwnProperty.call(rec.passes, id) && rec.passes[id];
    return e && !e.off ? { game: rec.game, id, round: e.round, at: e.at, hp: e.hp, marks: [], actions: [] } : null;
  }

  return { roundOf, base, make, hitSince, pending, problem, play, words, steps, share, merge, ahead, entry, passOf };
});
