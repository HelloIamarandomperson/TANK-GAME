// Game controller: lobby, Ably sync, and turning clicks into rule actions.
//
// Networking model: after every action the player whose turn it is applies the action
// locally (rules.js) and publishes the full new game state. Everyone else just adopts the
// newest snapshot.
//
// Two Ably channels per room:
//   tank:ROOM       only game states. A dashboard channel rule ("persist last message" on
//                   the "tank:*" match expression) makes Ably keep the newest one, and every client attaches
//                   with rewind=1 to receive it. That is what lets a game be picked up days later.
//                   Before a game starts it holds the lobby instead (see lobby.js), so seats, tanks and
//                   the host are kept while people come and go.
//   tank:ROOM-plans premoves to pass (see premove.js), stored the same way. They have a channel of their own so that
//                   someone who is waiting never sends the game itself, and can't overwrite a newer turn.
//   tank-live:ROOM  presence + "sync" requests, never stored. While someone is online, they answer a
//                   joining client with their state (or lobby), so it also works without the stored copy.
(() => {
  'use strict';

  const params = new URLSearchParams(location.search);
  if (params.has('replay')) return;           // the replay screen is run by viewer.js instead
  const LOCAL = params.has('local');          // ?local = hot-seat on one screen, no network
  const $ = id => document.getElementById(id);

  // ---- Ably key ----
  // The key comes from config.js (git-ignored, for local use) or, on a hosted copy, from this browser's
  // storage. It gets there when the player pastes it, or by opening a link ending in #key=... which is saved
  // and then removed from the address bar. (The part after # is never sent to the web server.)
  const KEY_STORE = 'tank_ably_key';
  const validKey = k => /^[^\s:.]+\.[^\s:]+:\S+$/.test(k || '');
  (() => {
    const m = /[#&]key=([^&]+)/.exec(location.hash);
    if (!m) return;
    try { const k = decodeURIComponent(m[1]); if (validKey(k)) localStorage.setItem(KEY_STORE, k); } catch (e) { /* ignore a bad link */ }
    history.replaceState(null, '', location.pathname + location.search);
  })();
  const ablyKey = () => (validKey(window.ABLY_KEY) ? window.ABLY_KEY : '') || localStorage.getItem(KEY_STORE) || '';
  const rand = n => Math.random().toString(36).slice(2, 2 + n);

  // ---- room + identity ----
  let room = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!room) {
    room = rand(5).toUpperCase();
    if (!LOCAL) { params.set('room', room); history.replaceState(null, '', '?' + params.toString()); }
  }
  // myId is your seat identity in the game. sessionStorage keeps it over a refresh while every tab
  // stays its own player. A returning player in a new tab claims their seat again (see maybeClaim).
  let myId = sessionStorage.getItem('tank_id');
  if (!myId) { myId = rand(10); sessionStorage.setItem('tank_id', myId); }
  // Ably bills by monthly active users and counts every new clientId as one, so a browser keeps the same one
  // across reloads, tabs and games. It says nothing about seats: those ids live in presence data.
  const CLIENT_STORE = 'tank_client';
  let clientId = localStorage.getItem(CLIENT_STORE);
  if (!clientId) { clientId = rand(10); localStorage.setItem(CLIENT_STORE, clientId); }
  let connection = null;       // this page load's Ably connection, to tell our own messages from another tab's
  let myName = localStorage.getItem('tank_name') || '';

  // ---- state ----
  let review = null;           // index of the log entry being looked back at, or null for the live board
  let st = null;               // the committed game snapshot (see rules.js): what everyone agrees on
  // Your turn is a draft until you press Commit: pending holds the actions tried so far, redone the ones
  // you undid, and view is the board as it would look with the draft applied (null when there is no draft).
  // Nobody else sees any of it, and nothing is published until Commit.
  let pending = [], redone = [], view = null;
  // Premoves (see premove.js): while you wait, planning is the tank whose next turn you are drafting, or null, and
  // planBase the board as it would be then. The same draft (pending, redone, view) is used. premoves holds the
  // ones you have set, by tank id, and passes is the room's shared record of premoves to pass.
  let planning = null, planBase = null, premoves = new Map(), premovesOf = '', passes = null, passTimer = null, plansCh = null;
  let mode = null;             // 'move' | 'shoot' | 'trade' | null
  let message = '';
  let copied = false;          // the Copy replay button says so for a moment
  let offline = false;
  let outdated = false;        // the room has moved to a newer version than this page: stop touching it
  let overDismissed = false;
  let present = new Set();     // seat ids currently online in the room
  let visitors = new Map();    // online now: seat id -> name (also people without a lobby seat)
  let seats = new Map();       // the saved lobby before a game starts: seat id -> seat (see lobby.js)
  let clockSkew = 0;           // server time minus this computer's clock
  let lobbyTimer = null, gotStored = null;
  let stateCh = null, liveCh = null, replyTimer = null;
  let presenceReady = false, claimAsked = false;
  let joinedAt = Date.now();   // when this page joined the room (server time)
  const now = () => Date.now() + clockSkew;

  const base = () => (planning ? planBase : st);
  const shown = () => view || base();  // what is drawn: the draft if there is one
  // whose go it is: in the set-up, the first tank of the player placing
  const cur = () => st && (st.phase === 'placing' ? st.players.find(p => Rules.ownerOf(p) === Rules.placerOf(st)) : st.players[st.turn]);
  const placing = () => !!st && st.phase === 'placing';
  // myId is a player; in version 2 each player owns two of the tanks in st.players.
  const iAmPlayer = () => !!(st && st.players.some(p => Rules.ownerOf(p) === myId));
  const canAct = () => !!(!outdated && st && st.phase !== 'over' && (LOCAL || Rules.ownerOf(cur()) === myId));
  const canPlan = () => !!(!LOCAL && !outdated && st && st.phase === 'playing' && Rules.versionOf(st) > 1 && !canAct() && iAmPlayer());
  const canDraft = () => canAct() || !!planning;
  const actor = () => (planning ? Rules.byId(st, planning) : cur());      // the tank being drafted for

  function ctx() {
    const c = cur();
    return {
      room, mode, message, offline, outdated, copied, isLocal: LOCAL,
      canShare: !!(st && st.history && st.history.length),
      myId: LOCAL ? (c && Rules.ownerOf(c)) : myId,
      canAct: canDraft() && review === null, review, live: shown(), history: (shown() && shown().history) || [],
      draft: pending.length, redo: redone.length,
      draftLog: view ? view.history.length - (st.history || []).length : 0,
      spectator: !LOCAL && !iAmPlayer(),
      alerts: canNotify() ? alertsOn : null,
      discord: !LOCAL && iAmPlayer() ? !!hookNow() : null,
      planning, premoves: canPlan() && review === null ? planRows() : null,
      targets: placing() && canAct() && pending.length < Rules.placeCount(st) ? Rules.placeTargets(st, pending) : []
    };
  }

  function render() {
    if (!st) return;
    UI.render(review === null ? shown() : Rules.rewind(shown(), review), ctx());
    document.title = canAct() ? 'Your turn - Tank Tactics' : 'Tank Tactics';
    turnAlert();
  }

  // ---- turn alerts ----
  // Opt in with the Turn alerts button. When it becomes your turn while this page is open in the background,
  // the browser shows a notification. Nothing reaches you once the page is closed: that needs a push server.
  function canNotify() { return !LOCAL && typeof Notification !== 'undefined'; }
  let alertsOn = canNotify() && Notification.permission === 'granted' && localStorage.getItem('tank_alerts') === 'on';
  let wasMyTurn = null;          // null until the first drawing, so opening the page never alerts
  // Phones (Android Chrome) only show notifications through a service worker, so one is used where there is one.
  const worker = () => ('serviceWorker' in navigator ? navigator.serviceWorker.register('sw.js?v=26') : Promise.reject(new Error('none')));
  if (alertsOn) worker().catch(() => {});

  function turnAlert() {
    const mine = canAct();
    if (mine && wasMyTurn === false && alertsOn && document.hidden) {
      const c = cur(), title = 'Your turn - Tank Tactics';
      const opts = { body: placing() ? `${c.name}: place your ${Rules.placeCount(st) > 1 ? 'tanks' : 'next tank'} in room ${room}.` : `${c.name}${c.num ? ' #' + c.num : ''} is up in room ${room}.`, tag: 'tank-' + room };
      const plain = () => { try { const n = new Notification(title, opts); n.onclick = () => { window.focus(); n.close(); }; } catch (e) { /* not allowed here */ } };
      worker().then(() => navigator.serviceWorker.ready).then(reg => reg.showNotification(title, opts)).catch(plain);
    }
    wasMyTurn = mine;
  }

  async function toggleAlerts() {
    if (!canNotify()) return;
    if (alertsOn) {
      alertsOn = false;
      localStorage.setItem('tank_alerts', 'off');
      message = 'Turn alerts are off.';
      render();
      return;
    }
    let allowed = Notification.permission;
    if (allowed === 'default') { try { allowed = await Notification.requestPermission(); } catch (e) { /* old browsers */ } }
    if (allowed === 'granted') {
      alertsOn = true;
      localStorage.setItem('tank_alerts', 'on');
      worker().catch(() => {});
      message = 'Turn alerts are on. You get one when it is your turn and this page is in the background.';
    } else {
      message = 'This browser is blocking notifications for this site. Allow them in its site settings, then try again.';
    }
    render();
  }

  // ---- applying snapshots ----
  // Can the current player still use this targeting mode right now?
  function modeUsable(m) {
    const v = shown();
    if (!v || v.phase !== 'playing') return false;
    const c = v.players[v.turn];
    if (!c.alive || Rules.starsOf(c) < 1) return false;
    if (m === 'move') return true;
    return (m === 'trade' ? Rules.giveTargets(v, c.id) : Rules.shootTargets(v, c.id)).some(t => (m === 'trade' ? !Rules.tradeProblem(v, c, t) : !v.shot.includes(t.id)));
  }

  // The set-up draft is just the squares picked, so it is shown by putting the tanks on them.
  function placedView() {
    if (!pending.length) return null;
    const v = JSON.parse(JSON.stringify(st)), mine = v.players.filter(p => Rules.ownerOf(p) === Rules.placerOf(st) && p.x === null);
    pending.forEach((c, i) => Object.assign(mine[i], { x: c.x, y: c.y }));
    return v;
  }

  function adopt(s, ours, note) {
    const prev = st, half = planning ? { id: planning, actions: pending, mode } : null;
    $('blast').hidden = true;                          // it asked about a draft that is not the same any more
    pending = []; redone = []; view = null; planning = planBase = null;     // a new committed state replaces any draft
    // keep looking back only if the line being looked at is still the same one
    if (review !== null && !(prev && prev.startedAt === s.startedAt && JSON.stringify((s.history || [])[review]) === JSON.stringify((prev.history || [])[review]))) review = null;
    const turnChanged = !prev || prev.startedAt !== s.startedAt || prev.turn !== s.turn || prev.placing !== s.placing;
    st = s;
    Replay.save(localStorage, s, room, LOCAL);      // kept for "Past games"

    if (!prev || prev.startedAt !== s.startedAt) overDismissed = false;   // a new game: show its result box again
    document.body.classList.add('playing');
    if (turnChanged) { mode = null; message = ''; }
    else if (mode && !modeUsable(mode)) mode = null;

    if (ours && !LOCAL && stateCh) stateCh.publish('state', s);
    const news = [note, settle(), half && keepHalf(half), !prev && offerDraft()].filter(Boolean).join(' ');
    if (news) message = news;
    render();
    showOver();
    maybeClaim();
  }

  // ---- premoves ----
  const PLAN_STORE = () => `tank_premove_${room}_${myId}`;
  const isPass = plan => !plan.actions.length;
  const savePremoves = () => {
    try {
      if (premoves.size) localStorage.setItem(PLAN_STORE(), JSON.stringify([...premoves.values()]));
      else localStorage.removeItem(PLAN_STORE());
    } catch (e) { /* not remembered over a reload */ }
  };

  // Your premoves for this game: the ones this browser kept, and your shared passes (also set on another device).
  function loadPremoves() {
    if (LOCAL || !st || !iAmPlayer()) { premoves = new Map(); premovesOf = ''; return; }
    if (premovesOf !== st.startedAt + myId) {
      premovesOf = st.startedAt + myId;
      let kept = [];
      try { kept = JSON.parse(localStorage.getItem(PLAN_STORE())) || []; } catch (e) { /* nothing usable */ }
      premoves = new Map(kept.filter(p => p && p.game === st.startedAt && Rules.byId(st, p.id)).map(p => [p.id, p]));
    }
    if (!passes || passes.game !== st.startedAt) return;
    for (const p of st.players) {
      if (Rules.ownerOf(p) !== myId || !passes.passes[p.id]) continue;
      const have = premoves.get(p.id), plan = Premove.passOf(passes, p.id), at = passes.passes[p.id].at;
      if (plan && !(have && have.at >= at) && Premove.pending(st, plan) && !Premove.hitSince(st, plan)) premoves.set(p.id, plan);
      else if (!plan && have && isPass(have) && have.at < at) premoves.delete(p.id);
    }
  }

  // After every new state: drop premoves whose turn is over, and call off all that were set before a tank of yours was
  // hit. Returns what to tell the player.
  function settle() {
    if (LOCAL) return '';
    loadPremoves();
    let hurt = null, passed = '';
    for (const [id, plan] of premoves) {
      const hit = Premove.pending(st, plan) && Premove.hitSince(st, plan);
      if (hit) hurt = hit;
      else if (Premove.pending(st, plan)) continue;
      else if (isPass(plan) && Rules.byId(st, id).alive && !canAct()) passed = `Your premove for tank ${Rules.byId(st, id).num} was played.`;
      premoves.delete(id);
    }
    savePremoves();
    return hurt ? `Premoves called off: tank ${hurt.num} was hit.` : passed;
  }

  // Play the premoves that come next. Yours play here. Other players' shared passes are played by whoever committed
  // the turn before (committed), so the room gets one new state and one ping, for someone who really has to act.
  function advance(s, committed) {
    let played = [], off = '';
    while (!LOCAL && s.phase === 'playing') {
      const t = s.players[s.turn], own = Rules.ownerOf(t) === myId;
      const plan = own ? premoves.get(t.id) : committed && passes && passes.game === s.startedAt && Premove.passOf(passes, t.id);
      if (!plan || !Premove.pending(s, plan) || (own && planning === t.id)) break;     // still being changed: it stays a draft
      const next = Premove.play(s, plan);
      if (!next) {
        if (own && !Premove.hitSince(s, plan)) off = `Your premove was called off: ${Premove.problem(s, plan)}.`;
        break;
      }
      if (own) { played.push(t.num); premoves.delete(t.id); }
      s = next; committed = true;
    }
    const note = played.length ? `Your premove for tank ${played.join(' and ')} was played.` : '';
    return { s, note: [note, off].filter(Boolean).join(' ') };
  }

  // The page was opened with the turn already here: nothing plays behind your back, the premove is a draft to look at.
  function offerDraft() {
    const plan = canAct() && !placing() && premoves.get(cur().id);
    if (!plan || pending.length || !Premove.pending(st, plan)) return '';
    const why = Premove.problem(st, plan);
    if (why) { premoves.delete(plan.id); savePremoves(); return `Your premove was called off: ${why}.`; }
    if (isPass(plan)) return 'Your premove was to pass. Commit to do that.';
    pending = plan.actions.slice(); view = Rules.preview(st, pending).state;
    return 'Your premove is here as a draft. Commit to play it.';
  }

  // A premove still being drafted when the board changes: keep as much of it as is still allowed.
  function keepHalf(half) {
    const t = Rules.byId(st, half.id);
    if (!t || !t.alive || st.phase !== 'playing') return '';
    const now = canAct() && cur().id === half.id;                   // its turn has come: carry on as a normal draft
    if (!now && !canPlan()) return half.actions.length ? 'It is your turn. The premove you were making was not set.' : '';
    if (!now) { planning = half.id; planBase = Premove.base(st, half.id); }
    for (const a of half.actions) {
      const r = Rules.apply(shown(), a);
      if (!r.ok) break;
      pending.push(a); view = r.state;
    }
    if (half.mode && modeUsable(half.mode)) mode = half.mode;
    const lost = pending.length < half.actions.length ? ' Part of it is not possible any more.' : '';
    return now ? `Your turn is here. What you were planning is now a draft.${lost}` : lost ? `The board changed.${lost}` : '';
  }

  function openPlan(id) {
    const t = Rules.byId(st, id), plan = premoves.get(id);
    if (!canPlan() || !t || !t.alive || Rules.ownerOf(t) !== myId) return;
    planning = id; planBase = Premove.base(st, id);
    pending = []; redone = []; view = null; mode = null; message = '';
    if (plan) {                                                     // start from the one that is set
      for (const a of plan.actions) {
        const r = Rules.apply(shown(), a);
        if (!r.ok) break;
        pending.push(a); view = r.state;
      }
    }
    render();
  }
  function closePlan() {
    planning = planBase = null; pending = []; redone = []; view = null; mode = null; message = '';
    render();
  }

  function setPlan() {
    const r = Premove.make(st, planning, pending, now());
    if (!r.ok) { message = r.error; render(); return; }
    premoves.set(planning, r.plan);
    savePremoves();
    closePlan();
    sharePlan(r.plan.id, isPass(r.plan) ? Premove.entry(r.plan) : null);
  }
  function cancelPlan(id) {
    if (!premoves.delete(id)) return;
    savePremoves();
    message = 'Premove cancelled.';
    render();
    sharePlan(id, null);
  }

  // Tell the room about a premove to pass, or take back one it may have.
  function sharePlan(id, entry) {
    if (!passes || passes.game !== st.startedAt) passes = Premove.share(st.startedAt);
    const old = passes.passes[id];
    if (!entry && !(old && !old.off)) return;                       // the room never knew of it
    passes.passes[id] = entry || { at: Math.max(now(), old.at + 1), off: true };
    sendPlans().catch(() => {
      message = entry ? 'The premove could not be sent, so it only plays while this page is open.' : 'The room could not be told, so the pass may still be played.';
      render();
    });
  }
  function sendPlans() {
    clearTimeout(passTimer); passTimer = null;
    return plansCh ? Promise.resolve(plansCh.publish('plans', passes)) : Promise.reject(new Error('not connected'));
  }
  // Someone's copy of the shared passes: take what is newer in it, and send back what it is missing.
  function onPlansMsg(msg) {
    if (outdated) return;
    passes = Premove.merge(passes, msg.data);
    if (Premove.ahead(passes, msg.data)) { if (!passTimer) passTimer = setTimeout(() => sendPlans().catch(() => {}), 100 + Math.random() * 400); }
    else { clearTimeout(passTimer); passTimer = null; }
    if (st) { loadPremoves(); render(); }
  }

  // What the panel shows while you wait: each living tank of yours, and its premove.
  function planRows() {
    return st.players.filter(p => p.alive && Rules.ownerOf(p) === myId).map(p => {
      const plan = premoves.get(p.id);
      if (!plan) return { id: p.id, num: p.num, at: Rules.square(p.x, p.y, Rules.sizeOf(st)) };
      const b = Premove.base(st, p.id), why = Premove.problem(b, plan);
      return { id: p.id, num: p.num, words: Premove.words(st, plan), away: isPass(plan), why, steps: why || planning === p.id ? [] : Premove.steps(b, plan) };
    });
  }

  // Only the host can start another game. Games from before the host was kept in them have none, so there any
  // player can, as when they were started, and whoever does is the host from then on.
  const canPlayAgain = () => LOCAL || (iAmPlayer() && (!st.host || st.host === myId));

  // Text that ends with a way out for people whose host is not there.
  function say(el, text, newRoom) {
    el.textContent = text;
    if (!newRoom) return;
    const a = document.createElement('a');
    a.href = location.pathname;                  // no ?room=, so the page makes one up
    a.textContent = 'make a new room';
    el.append(' To play without them, ', a, '.');
  }

  function showOver() {
    const box = $('over');
    if (st && st.phase === 'over' && !overDismissed) {
      const champion = st.players.find(p => Rules.ownerOf(p) === st.winner);
      $('overTitle').textContent = champion ? `${champion.name} wins!` : 'Draw!';
      $('overSub').textContent = champion ? 'Last one standing.' : 'Nobody is left standing.';
      $('againBtn').hidden = !canPlayAgain();
      const host = !LOCAL && st.host && st.host !== myId && Rules.rosterOf(st).find(p => p.id === st.host);
      $('overHost').hidden = !host;
      if (host) {
        const here = present.has(host.id);
        say($('overHost'), here ? `Waiting for the host, ${host.name}, to start another game.`
          : `The host, ${host.name}, is away. Only the host can start another game.`, !here);
      }
      box.hidden = false;
    } else {
      box.hidden = true;
    }
  }

  // The turn order, and the order tanks are placed in, are drawn at random by the player who starts the game.
  // Hot-seat keeps Player 1, 2, ... in order. size = board squares across, or null for the recommended size.
  function startGame(players, size) {
    if (outdated || !(st ? canPlayAgain() : LOCAL || Lobby.canStart(seats, myId))) return;
    const roster = LOCAL ? players : Rules.shuffle(players);
    const startedAt = Math.max(Date.now(), st ? st.startedAt + 1 : 0);   // always newer than the old game
    overDismissed = false;
    const ids = roster.map(r => r.id);
    const s = Rules.createGame(roster, startedAt, Rules.VERSION, { size: size || Rules.defaultSize(roster.length), placeOrder: LOCAL ? ids : Rules.shuffle(ids) });
    if (!LOCAL) s.host = (st && st.host) || myId;      // kept through the game, for Play again
    applyHook(s, st, true);
    adopt(s, true);
    ping(s);
  }

  // ---- Discord pings ----
  // The channel's webhook link is kept in the game state (s.hook), so whoever commits posts the ping (see
  // discord.js). A link typed here waits in this browser until this player next starts a game or commits.
  // The last link typed is also remembered as this browser's default for the games it starts. It is kept out
  // of the code on purpose: the repo is public, and anyone holding the link can post to the channel.
  const HOOK_DEFAULT = 'tank_hook_default';
  const defaultHook = () => localStorage.getItem(HOOK_DEFAULT) || '';
  const HOOK_STORE = 'tank_hook_' + room;
  const waitingHook = () => localStorage.getItem(HOOK_STORE);        // null = no change waiting, '' = turn off
  const hookNow = () => { const w = waitingHook(); return w !== null ? w : (st && st.hook) || ''; };

  function applyHook(s, before, starting) {
    if (LOCAL) return;
    const w = waitingHook(), url = w !== null ? w : (before && before.hook) || (starting ? defaultHook() : '');
    if (url) s.hook = url;
    else delete s.hook;
    localStorage.removeItem(HOOK_STORE);
  }

  function ping(s) {
    if (LOCAL || !Discord.valid(s.hook)) return;
    const link = /^https?:$/.test(location.protocol) ? `${location.origin}${location.pathname}?room=${room}` : '';
    Discord.send(s.hook, Discord.text(s, room, link)).then(ok => {
      if (!ok) { message = 'The Discord ping did not go through. Check the webhook link.'; render(); }
    });
  }

  function openHook() {
    $('hookEdit').value = hookNow();
    $('hookError').textContent = '';
    $('hook').hidden = false;
  }
  function setHook(url) {
    localStorage.setItem(HOOK_STORE, url);
    if (url) localStorage.setItem(HOOK_DEFAULT, url);
    $('hook').hidden = true;
    message = url ? 'Discord pings saved. They start with your next Commit.' : 'Discord pings turn off with your next Commit.';
    render();
  }
  $('hookSave').onclick = () => {
    const url = $('hookEdit').value.trim();
    if (Discord.valid(url)) setHook(url);
    else $('hookError').textContent = 'That is not a Discord webhook link.';
  };
  $('hookOff').onclick = () => setHook('');
  $('hookCancel').onclick = () => { $('hook').hidden = true; };

  // ---- player input ----
  // Try an action as part of the draft. It is checked against the draft so far, but not published.
  function perform(action) {
    if (!canDraft() || review !== null) return;
    const a = Object.assign({ by: actor().id }, action);
    const r = Rules.apply(shown(), a);
    if (!r.ok) { message = r.error; render(); return; }
    pending.push(a); redone = []; view = r.state; message = '';
    if (mode && !modeUsable(mode)) mode = null;
    render();
  }

  function undo() {
    if (!canDraft() || review !== null || !pending.length) return;
    redone.push(pending.pop());
    view = placing() ? placedView() : pending.length ? Rules.preview(base(), pending).state : null;
    message = '';
    if (mode && !modeUsable(mode)) mode = null;
    render();
  }

  function redo() {
    if (!canDraft() || review !== null || !redone.length) return;
    if (placing()) { pending.push(redone.pop()); view = placedView(); message = ''; render(); return; }
    const a = redone[redone.length - 1];
    const r = Rules.apply(shown(), a);
    if (!r.ok) { redone = []; render(); return; }
    redone.pop(); pending.push(a); view = r.state; message = '';
    if (mode && !modeUsable(mode)) mode = null;
    render();
  }

  // Commit: lock the whole draft in and pass the turn. This is the only thing that gets published.
  // A turn that blows up your tank is asked about first, since it can't be taken back once committed.
  function commit() {
    if (!canDraft() || review !== null || (placing() && pending.length < Rules.placeCount(st))) return;
    if (pending.some(a => a.type === 'detonate')) {
      $('blastText').textContent = planning
        ? 'When this turn comes, it plays by itself and detonates your tank: the tank is destroyed, and every tank right beside it loses 1 HP. You can cancel the premove until then.'
        : 'This turn detonates your tank. It is destroyed, and every tank right beside it loses 1 HP. Once you commit, it can\u2019t be undone.';
      $('blastYes').textContent = planning ? 'Set premove' : 'Commit and detonate';
      $('blast').hidden = false;
      return;
    }
    if (planning) setPlan(); else lockIn();
  }
  $('blastYes').onclick = () => { $('blast').hidden = true; if (planning) setPlan(); else lockIn(); };
  $('blastNo').onclick = () => { $('blast').hidden = true; };

  function lockIn() {
    if (!canAct() || review !== null) return;
    const r = Rules.applyTurn(st, placing() ? [{ by: Rules.placerOf(st), type: 'place', cells: pending }] : pending);
    if (!r.ok) { message = r.error; render(); return; }
    const next = advance(r.state, true);               // and the premoves that follow
    applyHook(next.s, st);
    adopt(next.s, true, next.note);
    ping(next.s);
  }

  // Look back at a log line (again to return). It only changes what this screen shows.
  function onLog(i) {
    review = review === i ? null : i;
    mode = null; message = '';
    render();
  }

  function onCell(x, y) {
    if (!canDraft() || review !== null) return;
    if (placing()) {
      if (pending.length >= Rules.placeCount(st)) message = `${pending.length > 1 ? 'All your tanks are' : 'Your tank is'} down. Commit, or Undo.`;
      else if (!Rules.placeTargets(st, pending).some(c => c.x === x && c.y === y)) message = 'You cannot put a tank there.';
      else { pending.push({ x, y }); redone = []; view = placedView(); message = ''; }
      render();
      return;
    }
    if (!mode) { message = 'Choose an action first.'; render(); return; }
    if (mode === 'move') { perform({ type: 'move', to: { x, y } }); return; }
    const t = shown().players.find(p => p.alive && p.x === x && p.y === y);
    if (!t || t.id === actor().id) { message = 'Click a tank in range.'; render(); return; }
    perform({ type: mode, target: t.id });
  }

  function copyInvite() {
    const url = location.href;
    const done = () => { message = 'Invite link copied.'; if (st) render(); $('copyBtn').textContent = 'Copied'; setTimeout(() => { $('copyBtn').textContent = 'Copy'; }, 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, () => {});
    else { $('inviteUrl').select(); document.execCommand('copy'); done(); }
  }

  // A code for the game as committed so far (never the draft), to paste to someone else.
  async function copyReplay() {
    if (!st || !(st.history || []).length) return false;
    if (!await UI.copyText(await Replay.pack(st))) return false;
    copied = true; render();
    $('shareBtn').textContent = 'Copied!';
    setTimeout(() => { copied = false; $('shareBtn').textContent = 'Copy replay'; render(); }, 1500);
    return true;
  }

  function onButton(id) {
    if (id === 'copy') { copyInvite(); return; }
    if (id === 'replay') { copyReplay(); return; }
    if (id === 'past') { window.open('?replay', '_blank'); return; }   // a new tab, so this game carries on
    if (id === 'alerts') { toggleAlerts(); return; }
    if (id === 'discord') { openHook(); return; }
    if (id === 'now') { review = null; render(); return; }
    if (review === null && id.startsWith('plan:')) { openPlan(id.slice(5)); return; }
    if (review === null && id.startsWith('unplan:')) { cancelPlan(id.slice(7)); return; }
    if (!canDraft() || review !== null) return;
    if (id === 'back') { closePlan(); return; }
    if (id === 'undo') { undo(); return; }
    if (id === 'redo') { redo(); return; }
    if (id === 'commit') { commit(); return; }
    if (id === 'range' || id === 'detonate') { perform({ type: id }); return; }
    mode = mode === id ? null : id;              // move / shoot / trade toggle a targeting mode
    message = '';
    render();
  }

  UI.init($('stage'), { onCell, onButton, onLog });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && (mode || review !== null)) { mode = null; review = null; render(); }
    else if (e.key === 'Escape' && planning && $('blast').hidden) closePlan();
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z' && !(e.target && e.target.tagName === 'INPUT')) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
    else if ((e.ctrlKey || e.metaKey) && k === 'y' && !(e.target && e.target.tagName === 'INPUT')) { e.preventDefault(); redo(); }
  });
  // An uncommitted draft only exists in this page, so warn before it is thrown away.
  window.addEventListener('beforeunload', e => { if (pending.length) { e.preventDefault(); e.returnValue = ''; } });
  $('againBtn').onclick = () => startGame(Rules.rosterOf(st), st.size);
  $('shareBtn').onclick = copyReplay;
  $('closeBtn').onclick = () => { overDismissed = true; showOver(); };
  $('watchBtn').onclick = () => { $('claim').hidden = true; };

  window.tankDebug = { get state() { return st; }, get shown() { return shown(); }, get me() { return myId; }, get draft() { return pending.length; } };   // read-only peek, handy for tests

  // ---- local (hot-seat) mode ----
  if (LOCAL) {
    // ?local&players=8&size=15 tries other setups
    const many = Math.min(8, Math.max(2, parseInt(params.get('players'), 10) || 4)), size = parseInt(params.get('size'), 10);
    startGame(Array.from({ length: many }, (_, i) => ({ id: 'p' + (i + 1), name: 'Player ' + (i + 1) })),
      size >= Rules.MIN_SIZE && size <= Rules.MAX_SIZE ? size : null);
    window.tankDebug.load = s => adopt(s, false);   // hot-seat only: set up a position from the console
    return;
  }

  // ---- online lobby ----
  // A cached old index.html with this newer file: it would fail half way, so say so instead.
  if (typeof Lobby === 'undefined') { $('lobbyMsg').textContent = 'This page is out of date. Please reload it.'; return; }
  $('lobbyRoom').textContent = room;
  $('inviteUrl').value = location.href;
  $('nameInput').value = myName;
  $('nameInput').dispatchEvent(new Event('input'));   // a saved name keeps to the width limit too (index.html)
  $('nameInput').focus();
  $('copyBtn').onclick = copyInvite;
  $('keyStep').hidden = !!ablyKey();
  $('joinBtn').onclick = join;
  $('nameInput').addEventListener('keydown', e => { if (e.key === 'Enter') join(); });
  $('hookInput').value = waitingHook() ?? defaultHook();
  $('hookHint').textContent = $('hookInput').value ? 'Turns will be posted to that channel.' : '';
  $('hookInput').oninput = () => {
    const url = $('hookInput').value.trim(), ok = Discord.valid(url);
    if (ok) { localStorage.setItem(HOOK_STORE, url); localStorage.setItem(HOOK_DEFAULT, url); }
    else if (!url) localStorage.setItem(HOOK_STORE, '');     // emptied: no pings for the next game
    else localStorage.removeItem(HOOK_STORE);
    $('hookHint').textContent = !url ? '' : ok ? 'Turns will be posted to that channel.' : 'That is not a Discord webhook link.';
  };
  $('startBtn').onclick = () => { if (lobbyReady()) startGame(roster(), Lobby.mapSize(seats)); };
  $('mapSelect').onchange = () => changeSeat(Lobby.map(+$('mapSelect').value || null, now()));
  $('leaveBtn').onclick = () => { if (seats.has(myId)) changeSeat(Lobby.leave(seats.get(myId), now())); };
  $('sitBtn').onclick = () => changeSeat(Lobby.take(seats, myId, myName, now()));

  // This browser remembers the room's host seat it had. A host can come back without getting it: under another
  // name, or so soon that their old page still counts as online. As nobody else can start, they can take it back.
  const HOST_STORE = 'tank_host_' + room;
  const canHostAgain = () => {
    const h = Lobby.host(seats);
    return !!h && h.id !== myId && !present.has(h.id) && localStorage.getItem(HOST_STORE) === h.id;
  };
  $('hostBtn').onclick = () => {
    if (st || !canHostAgain()) return;
    const mine = seats.get(myId), h = Lobby.host(seats);
    if (mine && !mine.gone) seats.set(myId, Lobby.leave(mine, now()));
    myId = h.id;
    sessionStorage.setItem('tank_id', myId);
    liveCh.presence.update({ name: myName, pid: myId, joinedAt, lobby: Lobby.FORMAT }).catch(() => {});
    changeSeat(h.gone ? Lobby.take(seats, myId, myName, now()) : Lobby.rename(h, myName, now()));
  };

  // The first eight seats (in join order) are the players, online or not. Turn order is drawn at the start.
  const seated = () => Lobby.players(seats);
  const roster = () => seated().map(m => ({ id: m.id, name: m.name, color: m.color }));
  const lobbyReady = () => Lobby.ready(seats);
  const colorName = c => (Designs.PRESETS[c] ? c.charAt(0).toUpperCase() + c.slice(1) : 'Custom');

  // ---- the saved lobby ----
  // Our copy goes to the stored channel, so whoever opens the room later gets it back.
  function saveLobby() {
    clearTimeout(lobbyTimer); lobbyTimer = null;
    if (st || outdated || !stateCh) return;
    stateCh.publish('lobby', Lobby.record(seats)).catch(() => {});
  }

  function changeSeat(seat) {
    if (st) return;
    seats.set(seat.id, seat);
    saveLobby();
    renderLobby();
  }

  // Someone's copy of the lobby: take what is newer in it, and send back what it is missing.
  function onLobbyMsg(msg) {
    const rec = msg.data;
    if (st || outdated || !rec || rec.v !== 1) return;
    if (gotStored) gotStored();
    const changed = Lobby.merge(seats, rec);
    if (!presenceReady) return;                  // still joining: join() publishes once it is in
    if (Lobby.ahead(seats, rec)) { if (!lobbyTimer) lobbyTimer = setTimeout(saveLobby, 100 + Math.random() * 400); }
    else { clearTimeout(lobbyTimer); lobbyTimer = null; }
    // Two people clicked the same tank at once: whoever picked first keeps it, so clear ours.
    const mine = seats.get(myId), shownMine = Lobby.view(seats).find(m => m.id === myId);
    if (mine && !mine.gone && mine.color && shownMine && !shownMine.color) { changeSeat(Lobby.pick(mine, null, now())); return; }
    if (changed) renderLobby();
  }

  function pickColor(c) {
    const mine = seats.get(myId);
    if (mine && !mine.gone) changeSeat(Lobby.pick(mine, c, now()));
    return Promise.resolve();
  }

  // ---- picking any colour ----
  // A colour wheel with the other players' colours marked on it, a slider for how dark it is, and a box to type it.
  const DESIGN_STORE = 'tank_design';
  const savedDesign = () => {
    const c = localStorage.getItem(DESIGN_STORE);
    return c && Designs.valid(c) ? c : Designs.encode(Designs.solid('#2ab7a9'));
  };
  let hue = 0, strength = 0, brightness = 1;
  let typing = false;            // the hex box was changed last, so it leads and the wheel follows
  const picked = () => Designs.fromHsv(hue, strength, brightness);
  // where a colour sits on the wheel, as CSS positions
  const spot = (h, s) => ({ left: `${50 + 50 * s * Math.cos(h * Math.PI / 180)}%`, top: `${50 + 50 * s * Math.sin(h * Math.PI / 180)}%` });

  // the other players who have a colour, and those colours
  const others = () => Lobby.view(seats).filter(m => m.color && m.id !== myId);
  const takenColours = () => others().map(m => Designs.look(m.color).hull);
  // why the wheel position cannot be used, or ''
  const clash = (h, s) => {
    const i = Designs.tooClose(h, s, takenColours());
    return i < 0 ? '' : `Too close to ${others()[i].name}’s colour.`;
  };

  function openDesigner(color) {
    [hue, strength, brightness] = Designs.toHsv(Designs.decode(color).hull);
    [hue, strength] = Designs.nearestFree(hue, strength, takenColours());
    typing = false;
    $('designError').textContent = '';
    $('design').hidden = false;
    drawDesigner();
  }

  function drawDesigner() {
    let problem = '';
    if (typing) {
      const hex = Designs.parseHex($('designHex').value), typed = hex && Designs.toHsv(hex);
      problem = hex ? clash(typed[0], typed[1]) : 'A hex colour is # and six of 0 to 9 and A to F, like #2AB7A9.';
      if (!problem) [hue, strength, brightness] = typed;
      $('designError').textContent = problem;
    } else $('designHex').value = picked().toUpperCase();
    const hex = picked(), code = Designs.encode(Designs.solid(hex)), look = Designs.look(code);
    const tag = document.createElement('span');
    tag.className = 'tag'; tag.textContent = myName;
    tag.style.background = hex; tag.style.color = look.text;
    $('designTank').innerHTML = UI.tankChip(code, 100, 1, -40) + UI.tankChip(code, 100, 2, 30);
    $('designTank').appendChild(tag);
    $('wheelColours').style.filter = `brightness(${brightness})`;       // exactly what the darkness does to a colour
    Object.assign($('wheelKnob').style, spot(hue, strength), { background: hex });
    $('designSave').disabled = !!(problem || clash(hue, strength));       // someone may have taken a colour here meanwhile
    $('wheelOthers').replaceChildren(...others().flatMap(m => {
      const theirs = Designs.look(m.color).hull, [h, s] = Designs.toHsv(theirs);
      const zone = document.createElement('span');
      zone.className = 'zone';
      Object.assign(zone.style, spot(h, s), { width: `${Designs.CLOSE * 100}%` });
      const mark = document.createElement('span');
      mark.className = 'mark'; mark.title = `${m.name}’s colour`;
      Object.assign(mark.style, spot(h, s), { background: theirs });
      mark.appendChild(document.createElement('em')).textContent = m.name;
      return [zone, mark];
    }));
    $('designShade').value = Math.round(brightness * 100);
    $('designShade').style.background = `linear-gradient(to right, #000, ${Designs.fromHsv(hue, strength, 1)})`;
  }

  function pickAt(e) {
    const box = $('wheel').getBoundingClientRect(), r = box.width / 2;
    const dx = e.clientX - box.left - r, dy = e.clientY - box.top - r;
    const h = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360, s = Math.min(1, Math.hypot(dx, dy) / r);
    $('designError').textContent = clash(h, s);
    typing = false;
    if (!$('designError').textContent) { hue = h; strength = s; brightness = Math.max(0.15, brightness); }   // inside a circle the click does nothing
    drawDesigner();
  }
  $('wheel').addEventListener('pointerdown', e => { $('wheel').setPointerCapture(e.pointerId); pickAt(e); });
  $('wheel').addEventListener('pointermove', e => { if (e.buttons) pickAt(e); });
  $('designShade').oninput = () => { typing = false; $('designError').textContent = ''; brightness = $('designShade').value / 100; drawDesigner(); };
  $('designHex').oninput = () => { typing = true; drawDesigner(); };
  $('designHex').onkeydown = e => { if (e.key === 'Enter') $('designSave').click(); };
  $('designCancel').onclick = () => { $('design').hidden = true; };
  $('designSave').onclick = () => {
    const code = Designs.encode(Designs.solid(picked()));
    if (clash(hue, strength)) { $('designError').textContent = clash(hue, strength); return; }
    if (Lobby.view(seats).some(m => m.color === code && m.id !== myId)) { $('designError').textContent = 'Someone already has exactly this colour.'; return; }
    localStorage.setItem(DESIGN_STORE, code);
    $('design').hidden = true;
    pickColor(code).catch(() => {});
  };

  function renderLobby() {
    if (!presenceReady || st) return;
    const members = Lobby.view(seats);
    const players = members.slice(0, Lobby.SEATS);
    const iAmSeated = players.some(m => m.id === myId);
    const mine = members.find(m => m.id === myId);

    // Tank picker: the original four, unless someone else has that colour or one too close to it, and the wheel.
    $('pickLabel').hidden = $('pickList').hidden = !iAmSeated;
    const picks = $('pickList');
    picks.innerHTML = '';
    for (const c of Designs.OFFERED) {
      const near = Designs.tooClose(...Designs.toHsv(Designs.look(c).hull).slice(0, 2), takenColours());
      const b = document.createElement('button');
      const isMine = !!mine && mine.color === c, taken = !isMine && near >= 0;
      b.innerHTML = `${UI.tankChip(c, 56)}<span></span>`;
      b.querySelector('span').textContent = taken ? others()[near].name : colorName(c);
      b.disabled = taken;
      b.classList.toggle('sel', isMine);
      b.onclick = () => pickColor(isMine ? null : c).catch(() => {});
      picks.appendChild(b);
    }
    const own = mine && mine.color && !Designs.OFFERED.includes(mine.color) ? mine.color : null;
    const design = document.createElement('button');
    design.innerHTML = `${UI.tankChip(own || savedDesign(), 56)}<span>${own ? 'My colour' : 'Any colour'}</span>`;
    design.classList.toggle('sel', !!own);
    design.onclick = () => openDesigner(own || savedDesign());
    picks.appendChild(design);

    // Board size: the host chooses, everyone else only sees the size.
    const count = Math.max(2, players.length), chosen = Lobby.mapSize(seats), select = $('mapSelect');
    select.innerHTML = `<option value="">Recommended (${Rules.defaultSize(count)} × ${Rules.defaultSize(count)} for ${count} players)</option>` +
      Array.from({ length: Rules.MAX_SIZE - Rules.MIN_SIZE + 1 }, (_, i) => i + Rules.MIN_SIZE)
        .map(n => `<option value="${n}">${n} × ${n}</option>`).join('');
    select.value = chosen ? String(chosen) : '';
    select.hidden = !Lobby.canStart(seats, myId);
    const size = chosen || Rules.defaultSize(count);
    $('mapSize').hidden = !select.hidden;
    $('mapSize').textContent = `${size} × ${size}`;
    if (!$('design').hidden) drawDesigner();       // someone may have picked or changed a colour

    // Everyone with a seat, in join order, then anyone online without one. Seats stay while their
    // owner is away, so the lobby can fill up over a day.
    const host = Lobby.host(seats), isHost = Lobby.canStart(seats, myId);
    if (isHost) localStorage.setItem(HOST_STORE, myId);
    const list = $('roster');
    list.innerHTML = '';
    const row = (m, note, removable) => {
      const li = document.createElement('li');
      const chip = m.color ? UI.tankChip(m.color, 44) : '<svg width="44" height="40"></svg>';
      const bg = m.color ? Designs.look(m.color).tag : 'var(--greye)';
      li.innerHTML = `<span>${chip}</span><span class="tag" style="background:${bg}"></span><em></em>`;
      li.querySelector('.tag').textContent = m.name;
      if (m.color) li.querySelector('.tag').style.color = Designs.look(m.color).text;
      li.querySelector('em').textContent = note;
      if (removable) {
        const b = document.createElement('button');
        b.className = 'remove';
        b.textContent = 'Remove';
        b.onclick = () => changeSeat(Lobby.leave(m, now()));
        li.appendChild(b);
      }
      list.appendChild(li);
    };
    members.forEach((m, i) => {
      const note = [m.id === host.id ? 'host' : '', m.id === myId ? 'you' : '', present.has(m.id) ? '' : 'away',
        i >= Lobby.SEATS ? 'watching (room is full)' : (m.color ? '' : 'choosing a tank\u2026')].filter(Boolean).join(', ');
      row(m, note, isHost && m.id !== myId);
    });
    for (const [id, name] of visitors) {
      if (!seats.has(id) || seats.get(id).gone) row({ id, name, color: null }, id === myId ? 'you, watching' : 'watching', false);
    }
    $('leaveBtn').hidden = !mine;
    $('sitBtn').hidden = !!mine;
    $('hostBtn').hidden = !canHostAgain();

    $('lobbyWarn').textContent = oldPages.length
      ? `${oldPages.join(', ')} ${oldPages.length > 1 ? 'have' : 'has'} an older copy of this page open, so the lobby may not work right for everyone. Ask them to reload the page.`
      : '';
    const waiting = players.filter(m => !m.color).map(m => m.name);
    $('startBtn').hidden = !isHost;
    $('startBtn').disabled = !lobbyReady();
    const hint = $('lobbyHint'), theHost = host && host.name ? `The host, ${host.name},` : 'The host';
    if (isHost) {
      say(hint, players.length < 2 ? 'Waiting for at least one more player\u2026'
        : waiting.length ? `Waiting for ${waiting.join(', ')} to choose a tank\u2026`
        : `Start when everyone is in (${players.length}/${Lobby.SEATS}). Everyone then places their tanks.`);
    } else if (!host) say(hint, 'Take a seat to play.');
    else if (host.id === myId) say(hint, 'You are the host and you left, so nobody can start the game. Take a seat to host it again.');
    else if (canHostAgain()) say(hint, 'You were the host here, and only the host can start the game.');
    else if (host.gone) say(hint, `${theHost} has left. Only the host can start the game.`, true);
    else if (!present.has(host.id)) say(hint, `${theHost} is away. Only the host can start the game.`, true);
    else say(hint, `Waiting for the host, ${host.name}, to start the game\u2026`);
  }

  // Who is online right now. Presence only says who is here; the seats themselves are in the saved lobby.
  const onlineOf = list => {
    const names = new Map();
    for (const m of list) { const d = m.data || {}; names.set(d.pid || m.clientId, d.name || 'Player'); }
    return names;
  };
  // People whose page is older than the saved lobby (it sent tank picks another way), so their picks and ours
  // can't reach each other until they reload the page.
  let oldPages = [];

  async function refreshPresence() {
    const list = await liveCh.presence.get();
    visitors = onlineOf(list);
    present = new Set(visitors.keys());
    oldPages = list.filter(m => !(m.data && m.data.lobby >= Lobby.FORMAT)).map(m => (m.data && m.data.name) || 'Someone');
    presenceReady = true;
    renderLobby();
    if (st) { render(); showOver(); }            // the result box says whether the host is here
    renderClaim();
    maybeClaim();
  }

  // Several away seats have the name you typed: ask which is yours, or start a new one. Resolves to its id, or null.
  function chooseSeat(free) {
    return new Promise(resolve => {
      const box = $('seatPick'), list = $('seatPickList');
      list.innerHTML = '';
      const done = id => { box.hidden = true; resolve(id); };
      for (const s of free) {
        const b = document.createElement('button');
        const chip = s.color ? UI.tankChip(s.color, 36) : '<svg width="36" height="32"></svg>';
        b.innerHTML = `<span>${chip}</span><span class="tag"></span><em></em>`;
        b.querySelector('.tag').style.background = s.color ? Designs.look(s.color).tag : 'var(--greye)';
        b.querySelector('.tag').textContent = s.name;
        if (s.color) b.querySelector('.tag').style.color = Designs.look(s.color).text;
        b.querySelector('em').textContent = [s.color ? colorName(s.color) + ' tank' : 'no tank yet',
          s.host ? 'host' : s.place < Lobby.SEATS ? `seat ${s.place + 1}` : 'watching'].join(', ');
        b.onclick = () => done(s.id);
        list.appendChild(b);
      }
      $('seatNewBtn').onclick = () => done(null);
      box.hidden = false;
    });
  }

  // ---- coming back later: take your seat in a game that is already running ----
  function claimSeat(pid) {
    myId = pid;
    sessionStorage.setItem('tank_id', pid);
    $('claim').hidden = true;
    if (liveCh) liveCh.presence.update({ name: myName, pid, joinedAt, lobby: Lobby.FORMAT }).catch(() => {});
    message = [settle(), offerDraft()].filter(Boolean).join(' ');
    render();
    showOver();
  }

  function renderClaim() {
    const box = $('claim');
    if (box.hidden || !st) return;
    const list = $('claimList');
    list.innerHTML = '';
    const players = Rules.rosterOf(st);             // in turn order, which stays hidden during the set-up
    for (const p of placing() ? [...new Set(st.placeOrder)].map(id => players.find(q => q.id === id)) : players) {
      const b = document.createElement('button');
      const online = present.has(p.id) && p.id !== myId;
      b.innerHTML = `<span>${UI.tankChip(p.color, 36)}</span><span class="tag" style="background:${Designs.look(p.color).tag};color:${Designs.look(p.color).text}"></span><em></em>`;
      b.querySelector('.tag').textContent = p.name;
      const alive = st.players.some(t => t.alive && Rules.ownerOf(t) === p.id);
      b.querySelector('em').textContent = !alive ? 'eliminated' : online ? 'online now' : '';
      b.disabled = online;
      b.onclick = () => claimSeat(p.id);
      list.appendChild(b);
    }
  }

  function maybeClaim() {
    if (LOCAL || !st || !presenceReady || iAmPlayer() || claimAsked) return;
    claimAsked = true;
    // Same name as exactly one seat that nobody is sitting in: that is you, no questions asked.
    const me = myName.trim().toLowerCase();
    const same = Rules.rosterOf(st).filter(p => p.name.toLowerCase() === me && !present.has(p.id));
    if (same.length === 1) { claimSeat(same[0].id); return; }
    $('claim').hidden = false;
    renderClaim();
  }

  function onStateMsg(msg) {
    const s = msg.data;
    if (!s || !s.players) return;
    if (Rules.versionOf(s) > Rules.VERSION) {    // made by a newer page: do not guess at it
      outdated = true; mode = null; pending = []; redone = []; view = null; planning = planBase = null;
      $('lobbyMsg').textContent = Rules.NEWER;
      render();
      return;
    }
    clearTimeout(replyTimer);                    // someone already answered a sync request
    if (gotStored) gotStored();
    if (!Rules.newer(s, st)) return;             // also ignores the echo of our own publish
    // Your premove plays if this page was open when the turn came. On opening the page it is offered as a draft.
    const next = st && st.startedAt === s.startedAt ? advance(s, false) : { s, note: '' };
    if (next.s === s) { adopt(s, false, next.note); return; }
    applyHook(next.s, s);
    adopt(next.s, true, next.note);
    ping(next.s);
  }

  function onSyncMsg(msg) {
    if (msg.connectionId === connection.id || outdated || !(st || (presenceReady && seats.size))) return;
    clearTimeout(replyTimer);
    replyTimer = setTimeout(() => {
      if (!st) { liveCh.publish('lobby', Lobby.record(seats)); return; }
      liveCh.publish('state', st);
      if (passes) liveCh.publish('plans', passes);
    }, 40 + Math.random() * 300);
  }

  async function join() {
    const name = $('nameInput').value.trim() || 'Player';
    myName = name;
    localStorage.setItem('tank_name', name);

    if (typeof AblyPubSub === 'undefined') { $('lobbyMsg').textContent = 'Could not load the Ably library.'; return; }
    if (!ablyKey()) {                            // hosted copy: the key is pasted once and remembered
      const typed = $('keyInput').value.trim();
      if (!validKey(typed)) { $('lobbyMsg').textContent = 'Paste the Ably key first (it looks like abc123.def456:xxxxxxxx).'; return; }
      localStorage.setItem(KEY_STORE, typed);
      $('keyStep').hidden = true;
    }

    $('joinBtn').disabled = true;
    $('lobbyMsg').textContent = 'Connecting…';
    try {
      const client = AblyPubSub.createClient({ key: ablyKey(), clientId });
      connection = client.connection;
      try { joinedAt = await client.time(); } catch (e) { joinedAt = Date.now(); }   // server clock, so everyone's order agrees
      clockSkew = joinedAt - Date.now();
      client.connection.on(change => {
        if (change.current === 'disconnected' || change.current === 'suspended') { offline = true; render(); }
        else if (change.current === 'connected' && offline) { offline = false; liveCh.publish('sync', {}); refreshPresence(); }
        else if (change.current === 'failed') {
          $('lobbyMsg').textContent = 'Connection failed: ' + ((change.reason && change.reason.message) || 'unknown error');
          if (!validKey(window.ABLY_KEY)) { localStorage.removeItem(KEY_STORE); $('keyStep').hidden = false; $('stepName').hidden = false; $('stepRoom').hidden = true; $('joinBtn').disabled = false; }   // a bad pasted key: ask again
        }
      });
      // rewind=1: on attach, Ably hands us the newest stored game state (if there is one).
      stateCh = client.channels.get('tank:' + room, { params: { rewind: '1' } });
      liveCh = client.channels.get('tank-live:' + room);
      const stored = new Promise(resolve => { gotStored = resolve; setTimeout(resolve, 1500); });
      // One listener per channel, for every message name, added before the channel attaches. With a separate
      // listener per name, the stored message (rewind) could arrive between the first and the second one and be missed.
      const onMsg = msg => (msg.name === 'state' ? onStateMsg(msg) : msg.name === 'lobby' ? onLobbyMsg(msg) : msg.name === 'plans' ? onPlansMsg(msg) : msg.name === 'sync' ? onSyncMsg(msg) : null);
      await stateCh.subscribe(onMsg);
      await liveCh.subscribe(onMsg);
      plansCh = client.channels.get(`tank:${room}-plans`, { params: { rewind: '1' } });
      plansCh.subscribe(onMsg).catch(() => { plansCh = null; });     // the game works without it
      liveCh.publish('sync', {});                // ask anyone online for the game or lobby too
      await stored;                              // the stored game or lobby, if there is one (or give up waiting)
      gotStored = null;
      if (!st) {
        // Your seat in the lobby: the one this tab had, else a free one with your name, else a new one.
        const mine = seats.get(myId);
        if (!mine || mine.gone) {
          const free = Lobby.freeSeats(seats, name, new Set(onlineOf(await liveCh.presence.get()).keys()));
          const back = free.length === 1 ? free[0].id : free.length > 1 ? await chooseSeat(free) : null;
          if (back && seats.get(back) && (!seats.get(back).gone || Lobby.isHost(seats, back))) { myId = back; sessionStorage.setItem('tank_id', back); }
        }
        const seat = seats.get(myId);
        if (!seat || seat.gone) seats.set(myId, Lobby.take(seats, myId, name, now()));
        else if (seat.name !== name) seats.set(myId, Lobby.rename(seat, name, now()));
      }
      await liveCh.presence.subscribe(() => { refreshPresence().catch(() => {}); });
      await liveCh.presence.enter({ name, pid: myId, joinedAt, lobby: Lobby.FORMAT });
      await refreshPresence();
      saveLobby();
      $('stepName').hidden = true;
      $('stepRoom').hidden = false;
      $('lobbyMsg').textContent = '';
    } catch (err) {
      console.error(err);
      $('lobbyMsg').textContent = 'Could not join: ' + (err.message || err);
      $('joinBtn').disabled = false;
      if (!validKey(window.ABLY_KEY)) { localStorage.removeItem(KEY_STORE); $('keyStep').hidden = false; $('stepName').hidden = false; $('stepRoom').hidden = true; }   // maybe a bad pasted key: ask again
    }
  }
})();
