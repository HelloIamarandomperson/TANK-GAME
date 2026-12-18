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
//   tank-live:ROOM  presence + "sync" requests, never stored. While someone is online, they answer a
//                   joining client with their state, so it also works without the stored copy.
(() => {
  'use strict';

  const params = new URLSearchParams(location.search);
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
  const connId = rand(10);     // Ably connection id for this page load (seat ids live in presence data)
  let myName = localStorage.getItem('tank_name') || '';

  // ---- state ----
  let st = null;               // the committed game snapshot (see rules.js): what everyone agrees on
  // Your turn is a draft until you press Commit: pending holds the actions tried so far, redone the ones
  // you undid, and view is the board as it would look with the draft applied (null when there is no draft).
  // Nobody else sees any of it, and nothing is published until Commit.
  let pending = [], redone = [], view = null;
  let mode = null;             // 'move' | 'shoot' | 'trade' | null
  let message = '';
  let log = [];
  let offline = false;
  let overDismissed = false;
  let present = new Set();     // seat ids currently online in the room
  let members = [];            // lobby members [{ id, name, ts }]
  let stateCh = null, liveCh = null, replyTimer = null;
  let presenceReady = false, claimAsked = false;
  let joinedAt = Date.now();   // when this page joined the room (server time); join order = turn order

  const shown = () => view || st;      // what is drawn: the draft if there is one
  const cur = () => st && st.players[st.turn];
  const iAmPlayer = () => !!(st && st.players.some(p => p.id === myId));
  const canAct = () => !!(st && st.phase === 'playing' && (LOCAL || cur().id === myId));

  function ctx() {
    const c = cur();
    return {
      room, mode, message, log, offline, isLocal: LOCAL,
      myId: LOCAL ? (c && c.id) : myId,
      canAct: canAct(), draft: pending.length, redo: redone.length,
      spectator: !LOCAL && !iAmPlayer(),
      skippable: !!(!LOCAL && st && st.phase === 'playing' && iAmPlayer() && !canAct() && !present.has(c.id))
    };
  }

  function render() {
    if (!st) return;
    UI.render(shown(), ctx());
    document.title = canAct() ? 'Your turn - Tank Tactics' : 'Tank Tactics';
  }

  // ---- applying snapshots ----
  function addLog(events) {
    const nm = id => (Rules.byId(st, id) || {}).name || '?';
    for (const e of events) {
      if (e.t === 'move') log.push(`${nm(e.id)} moved`);
      else if (e.t === 'shoot') log.push(`${nm(e.from)} shot ${nm(e.to)} (HP ${e.hp})`);
      else if (e.t === 'kill') log.push(`${nm(e.id)} was destroyed`);
      else if (e.t === 'trade') log.push(`${nm(e.from)} gave ${nm(e.to)} 1 AP`);
      else if (e.t === 'range') log.push(`${nm(e.id)} range is now ${e.range}`);
      else if (e.t === 'turn') log.push(`${nm(e.id)}’s turn`);
      else if (e.t === 'win') log.push(`${nm(e.id)} wins!`);
    }
    log = log.slice(-8);
  }

  // Can the current player still use this targeting mode right now?
  function modeUsable(m) {
    const v = shown();
    if (!v || v.phase !== 'playing') return false;
    const c = v.players[v.turn];
    if (c.ap < 1) return false;
    if (m === 'move') return true;
    const targets = Rules.inRange(v, c.id);
    return m === 'trade' ? targets.length > 0 : targets.some(t => !v.shot.includes(t.id));
  }

  function adopt(s, mine) {
    const prev = st;
    pending = []; redone = []; view = null;            // a new committed state replaces any draft
    const sequential = !!prev && prev.startedAt === s.startedAt && s.seq === prev.seq + 1;
    const turnChanged = !prev || prev.startedAt !== s.startedAt || prev.turn !== s.turn;
    st = s;

    if (!prev || prev.startedAt !== s.startedAt) overDismissed = false;   // a new game: show its result box again
    if (!sequential) log = [];
    document.body.classList.add('playing');
    if (turnChanged) { mode = null; message = ''; }
    else if (mode && !modeUsable(mode)) mode = null;

    if (mine && !LOCAL && stateCh) stateCh.publish('state', s);
    if (sequential) addLog(s.ev);
    render();
    showOver();
    maybeClaim();
  }

  function showOver() {
    const box = $('over');
    if (st && st.phase === 'over' && !overDismissed) {
      $('overTitle').textContent = `${Rules.byId(st, st.winner).name} wins!`;
      $('againBtn').hidden = !(LOCAL || iAmPlayer());
      box.hidden = false;
    } else {
      box.hidden = true;
    }
  }

  function startGame(roster) {
    const startedAt = Math.max(Date.now(), st ? st.startedAt + 1 : 0);   // always newer than the old game
    overDismissed = false;
    adopt(Rules.createGame(roster, startedAt), true);
  }

  // ---- player input ----
  // Try an action as part of the draft. It is checked against the draft so far, but not published.
  function perform(action) {
    if (!canAct()) return;
    const a = Object.assign({ by: cur().id }, action);
    const r = Rules.apply(shown(), a);
    if (!r.ok) { message = r.error; render(); return; }
    pending.push(a); redone = []; view = r.state; message = '';
    if (mode && !modeUsable(mode)) mode = null;
    render();
  }

  function undo() {
    if (!canAct() || !pending.length) return;
    redone.push(pending.pop());
    view = pending.length ? Rules.preview(st, pending).state : null;
    message = '';
    if (mode && !modeUsable(mode)) mode = null;
    render();
  }

  function redo() {
    if (!canAct() || !redone.length) return;
    const a = redone[redone.length - 1];
    const r = Rules.apply(shown(), a);
    if (!r.ok) { redone = []; render(); return; }
    redone.pop(); pending.push(a); view = r.state; message = '';
    if (mode && !modeUsable(mode)) mode = null;
    render();
  }

  // Commit: lock the whole draft in and pass the turn. This is the only thing that gets published.
  function commit() {
    if (!canAct()) return;
    const r = Rules.applyTurn(st, pending);
    if (!r.ok) { message = r.error; render(); return; }
    adopt(r.state, true);
  }

  function onCell(x, y) {
    if (!canAct()) return;
    if (!mode) { message = 'Choose an action first.'; render(); return; }
    if (mode === 'move') { perform({ type: 'move', to: { x, y } }); return; }
    const t = shown().players.find(p => p.alive && p.x === x && p.y === y);
    if (!t || t.id === cur().id) { message = 'Click a tank in range.'; render(); return; }
    perform({ type: mode, target: t.id });
  }

  function copyInvite() {
    const url = location.href;
    const done = () => { message = 'Invite link copied.'; if (st) render(); $('copyBtn').textContent = 'Copied'; setTimeout(() => { $('copyBtn').textContent = 'Copy'; }, 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, () => {});
    else { $('inviteUrl').select(); document.execCommand('copy'); done(); }
  }

  function onButton(id) {
    if (id === 'copy') { copyInvite(); return; }
    if (id === 'skip') {                         // current player is away: pass their turn for them
      if (!confirm(`Skip ${cur().name}\u2019s turn? They are not online.`)) return;
      const r = Rules.apply(st, { by: cur().id, type: 'end' });
      if (r.ok) adopt(r.state, true);
      return;
    }
    if (!canAct()) return;
    if (id === 'undo') { undo(); return; }
    if (id === 'redo') { redo(); return; }
    if (id === 'commit') { commit(); return; }
    if (id === 'range') { perform({ type: 'range' }); return; }
    mode = mode === id ? null : id;              // move / shoot / trade toggle a targeting mode
    message = '';
    render();
  }

  UI.init($('stage'), { onCell, onButton });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && mode) { mode = null; render(); }
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z' && !(e.target && e.target.tagName === 'INPUT')) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
    else if ((e.ctrlKey || e.metaKey) && k === 'y' && !(e.target && e.target.tagName === 'INPUT')) { e.preventDefault(); redo(); }
  });
  // An uncommitted draft only exists in this page, so warn before it is thrown away.
  window.addEventListener('beforeunload', e => { if (pending.length) { e.preventDefault(); e.returnValue = ''; } });
  $('againBtn').onclick = () => startGame(st.players.map(p => ({ id: p.id, name: p.name, color: p.color })));
  $('closeBtn').onclick = () => { overDismissed = true; showOver(); };
  $('watchBtn').onclick = () => { $('claim').hidden = true; };

  window.tankDebug = { get state() { return st; }, get shown() { return shown(); }, get me() { return myId; }, get draft() { return pending.length; } };   // read-only peek, handy for tests

  // ---- local (hot-seat) mode ----
  if (LOCAL) {
    startGame([1, 2, 3, 4].map(i => ({ id: 'p' + i, name: 'Player ' + i })));
    window.tankDebug.load = s => adopt(s, false);   // hot-seat only: set up a position from the console
    return;
  }

  // ---- online lobby ----
  $('lobbyRoom').textContent = room;
  $('inviteUrl').value = location.href;
  $('nameInput').value = myName;
  $('nameInput').focus();
  $('copyBtn').onclick = copyInvite;
  $('keyStep').hidden = !!ablyKey();
  $('copyKeyBtn').onclick = () => {
    const url = location.href.split('#')[0] + '#key=' + encodeURIComponent(ablyKey());
    const done = () => { $('copyKeyBtn').textContent = 'Copied. Only send this to people you trust.'; setTimeout(() => { $('copyKeyBtn').textContent = 'Copy link that includes the key'; }, 2500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, () => {});
  };
  $('joinBtn').onclick = join;
  $('nameInput').addEventListener('keydown', e => { if (e.key === 'Enter') join(); });
  $('startBtn').onclick = () => { if (lobbyReady()) startGame(roster()); };

  // The first four people in the room (in join order) are the players, in that turn order.
  const seated = () => members.slice(0, 4);
  const roster = () => seated().map(m => ({ id: m.id, name: m.name, color: m.color }));
  const lobbyReady = () => seated().length >= 2 && seated().every(m => m.color);
  const colorName = c => c.charAt(0).toUpperCase() + c.slice(1);

  function pickColor(c) {
    return liveCh.presence.update({ name: myName, pid: myId, joinedAt, color: c });
  }

  function renderLobby() {
    const players = seated();
    const iAmSeated = players.some(m => m.id === myId);
    const mine = members.find(m => m.id === myId);

    // Tank picker: any colour nobody else has taken.
    $('pickLabel').hidden = $('pickList').hidden = !iAmSeated;
    const picks = $('pickList');
    picks.innerHTML = '';
    for (const c of Rules.COLORS) {
      const owner = members.find(m => m.color === c);
      const b = document.createElement('button');
      const taken = !!owner && owner.id !== myId;
      b.innerHTML = `${UI.tankChip(c, 56)}<span></span>`;
      b.querySelector('span').textContent = taken ? owner.name : colorName(c);
      b.disabled = taken;
      b.classList.toggle('sel', !!owner && owner.id === myId);
      b.onclick = () => pickColor(mine && mine.color === c ? null : c).catch(() => {});
      picks.appendChild(b);
    }

    // Everyone in the room, in join order (which is also turn order).
    const list = $('roster');
    list.innerHTML = '';
    members.forEach((m, i) => {
      const li = document.createElement('li');
      const seat = i < 4;
      const chip = m.color ? UI.tankChip(m.color, 44) : '<svg width="44" height="40"></svg>';
      const bg = m.color ? UI.TANK[m.color].tag : '#eee';
      const note = [i === 0 ? 'host' : '', m.id === myId ? 'you' : '', !seat ? 'watching (room is full)' : (m.color ? '' : 'choosing a tank\u2026')]
        .filter(Boolean).join(', ');
      li.innerHTML = `<span>${chip}</span><span class="tag" style="background:${bg}"></span><em></em>`;
      li.querySelector('.tag').textContent = m.name;
      li.querySelector('em').textContent = note;
      list.appendChild(li);
    });

    const host = players[0];
    const isHost = !!host && host.id === myId;
    const waiting = players.filter(m => !m.color).map(m => m.name);
    $('startBtn').hidden = !isHost;
    $('startBtn').disabled = !lobbyReady();
    $('lobbyHint').textContent = isHost
      ? (players.length < 2 ? 'Waiting for at least one more player\u2026'
        : waiting.length ? `Waiting for ${waiting.join(', ')} to choose a tank\u2026`
        : `Start when everyone is here (${players.length}/4).`)
      : (host ? `Waiting for ${host.name} to start the game\u2026` : '');
  }

  async function refreshPresence() {
    const list = await liveCh.presence.get();
    const byPid = new Map();
    for (const m of list) {
      const d = m.data || {};
      const pid = d.pid || m.clientId;
      const rec = { id: pid, name: d.name || 'Player', joinedAt: d.joinedAt || m.timestamp, want: d.color || null, ts: m.timestamp };
      const prev = byPid.get(pid);
      if (!prev || rec.ts > prev.ts) byPid.set(pid, rec);        // newest message for that player wins
    }
    // Two people can click the same tank at once: whoever's pick reached Ably first keeps it.
    const owner = new Map();
    [...byPid.values()].filter(m => m.want).sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1))
      .forEach(m => { if (!owner.has(m.want)) owner.set(m.want, m.id); });
    for (const m of byPid.values()) m.color = m.want && owner.get(m.want) === m.id ? m.want : null;

    members = [...byPid.values()].sort((a, b) => a.joinedAt - b.joinedAt || (a.id < b.id ? -1 : 1));
    present = new Set(byPid.keys());
    presenceReady = true;
    const me = byPid.get(myId);
    if (me && me.want && !me.color && !st) pickColor(null).catch(() => {});   // lost the race: clear it
    renderLobby();
    if (st) render();
    renderClaim();
    maybeClaim();
  }

  // ---- coming back later: take your seat in a game that is already running ----
  function claimSeat(pid) {
    myId = pid;
    sessionStorage.setItem('tank_id', pid);
    $('claim').hidden = true;
    if (liveCh) liveCh.presence.update({ name: myName, pid, joinedAt, color: null }).catch(() => {});
    message = '';
    render();
    showOver();
  }

  function renderClaim() {
    const box = $('claim');
    if (box.hidden || !st) return;
    const list = $('claimList');
    list.innerHTML = '';
    for (const p of st.players) {
      const b = document.createElement('button');
      const online = present.has(p.id) && p.id !== myId;
      b.innerHTML = `<span>${UI.tankChip(p.color, 36)}</span><span class="tag" style="background:${UI.TANK[p.color].tag}"></span><em></em>`;
      b.querySelector('.tag').textContent = p.name;
      b.querySelector('em').textContent = !p.alive ? 'eliminated' : online ? 'online now' : '';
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
    const same = st.players.filter(p => p.name.toLowerCase() === me && !present.has(p.id));
    if (same.length === 1) { claimSeat(same[0].id); return; }
    $('claim').hidden = false;
    renderClaim();
  }

  function onStateMsg(msg) {
    const s = msg.data;
    if (!s || !s.players) return;
    clearTimeout(replyTimer);                    // someone already answered a sync request
    if (Rules.newer(s, st)) adopt(s, false);     // also ignores the echo of our own publish
  }

  function onSyncMsg(msg) {
    if (msg.clientId === connId || !st) return;
    clearTimeout(replyTimer);
    replyTimer = setTimeout(() => liveCh.publish('state', st), 40 + Math.random() * 300);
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
      const client = AblyPubSub.createClient({ key: ablyKey(), clientId: connId });
      try { joinedAt = await client.time(); } catch (e) { joinedAt = Date.now(); }   // server clock, so everyone's order agrees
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
      await stateCh.subscribe('state', onStateMsg);
      await liveCh.subscribe('state', onStateMsg);
      await liveCh.subscribe('sync', onSyncMsg);
      await liveCh.presence.subscribe(() => { refreshPresence().catch(() => {}); });
      await liveCh.presence.enter({ name, pid: myId, joinedAt, color: null });
      await refreshPresence();
      liveCh.publish('sync', {});                // also ask anyone online who has a newer state
      $('stepName').hidden = true;
      $('stepRoom').hidden = false;
      $('copyKeyBtn').hidden = false;
      $('lobbyMsg').textContent = '';
    } catch (err) {
      console.error(err);
      $('lobbyMsg').textContent = 'Could not join: ' + (err.message || err);
      $('joinBtn').disabled = false;
    }
  }
})();
