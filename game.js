// Game controller: lobby, Ably sync, and turning clicks into rule actions.
//
// Networking model: after every action the player whose turn it is applies the action
// locally (rules.js) and publishes the full new game state. Everyone else just adopts the
// newest snapshot. A joining or refreshing client sends "sync" and anyone with a state replies.
(() => {
  'use strict';

  const params = new URLSearchParams(location.search);
  const LOCAL = params.has('local');          // ?local = hot-seat on one screen, no network
  const $ = id => document.getElementById(id);
  const rand = n => Math.random().toString(36).slice(2, 2 + n);

  // ---- room + identity ----
  let room = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!room) {
    room = rand(5).toUpperCase();
    if (!LOCAL) { params.set('room', room); history.replaceState(null, '', '?' + params.toString()); }
  }
  // sessionStorage: survives a refresh (keeps your seat) but each tab is its own player.
  let myId = sessionStorage.getItem('tank_id');
  if (!myId) { myId = rand(10); sessionStorage.setItem('tank_id', myId); }
  let myName = localStorage.getItem('tank_name') || '';

  // ---- state ----
  let st = null;               // current game snapshot (see rules.js)
  let mode = null;             // 'move' | 'shoot' | 'trade' | null
  let message = '';
  let log = [];
  let offline = false;
  let overDismissed = false;
  let present = new Set();     // clientIds currently connected to the room
  let members = [];            // lobby members [{ id, name, ts }]
  let channel = null, replyTimer = null;

  const cur = () => st && st.players[st.turn];
  const iAmPlayer = () => !!(st && st.players.some(p => p.id === myId));
  const canAct = () => !!(st && st.phase === 'playing' && (LOCAL || cur().id === myId));

  function ctx() {
    const c = cur();
    return {
      room, mode, message, log, offline, isLocal: LOCAL,
      myId: LOCAL ? (c && c.id) : myId,
      canAct: canAct(),
      spectator: !LOCAL && !iAmPlayer(),
      skippable: !!(!LOCAL && st && st.phase === 'playing' && iAmPlayer() && !canAct() && !present.has(c.id))
    };
  }

  function render() {
    if (!st) return;
    UI.render(st, ctx());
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

  function adopt(s, mine) {
    const prev = st;
    const sequential = !!prev && prev.startedAt === s.startedAt && s.seq === prev.seq + 1;
    const turnChanged = !prev || prev.startedAt !== s.startedAt || prev.turn !== s.turn;
    st = s;

    if (!prev || prev.startedAt !== s.startedAt) overDismissed = false;   // a new game: show its result box again
    if (!sequential) log = [];
    document.body.classList.add('playing');
    if (turnChanged) { mode = null; message = ''; }
    else if (cur().ap < 1 || s.phase === 'over') mode = null;
    if (turnChanged && canAct() && !LOCAL) message = 'Your turn! Choose an action.';

    if (mine && !LOCAL && channel) channel.publish('state', s);
    render();                                   // render first so tanks exist before effects
    if (sequential) { UI.fx(s.ev); addLog(s.ev); render(); }
    showOver();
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
  function perform(action) {
    if (!canAct()) return;
    const r = Rules.apply(st, Object.assign({ by: cur().id }, action));
    if (!r.ok) { message = r.error; render(); return; }
    message = '';
    adopt(r.state, true);
  }

  function onCell(x, y) {
    if (!canAct()) return;
    if (!mode) { message = 'Choose an action first.'; render(); return; }
    if (mode === 'move') { perform({ type: 'move', to: { x, y } }); return; }
    const t = st.players.find(p => p.alive && p.x === x && p.y === y);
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
    if (id === 'skip') {                         // current player dropped out: pass their turn for them
      const r = Rules.apply(st, { by: cur().id, type: 'end' });
      if (r.ok) adopt(r.state, true);
      return;
    }
    if (!canAct()) return;
    if (id === 'range' || id === 'end') { perform({ type: id }); return; }
    mode = mode === id ? null : id;              // move / shoot / trade toggle a targeting mode
    message = '';
    render();
  }

  UI.init($('stage'), { onCell, onButton });
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && mode) { mode = null; render(); } });
  $('againBtn').onclick = () => startGame(st.players.map(p => ({ id: p.id, name: p.name })));
  $('closeBtn').onclick = () => { overDismissed = true; showOver(); };

  window.tankDebug = { get state() { return st; } };   // read-only peek, handy for tests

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
  $('joinBtn').onclick = join;
  $('nameInput').addEventListener('keydown', e => { if (e.key === 'Enter') join(); });
  $('startBtn').onclick = () => { const r = roster(); if (r.length >= 2) startGame(r); };

  const roster = () => members.slice()
    .sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1))
    .slice(0, 4)
    .map(m => ({ id: m.id, name: m.name }));

  function renderLobby() {
    const r = roster();
    const list = $('roster');
    list.innerHTML = '';
    members.slice().sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1)).forEach((m, i) => {
      const li = document.createElement('li');
      const seat = i < 4;
      const color = Rules.COLORS[i];
      const chip = seat ? UI.tankChip(color, 44) : '';
      const bg = seat ? UI.TANK[color].tag : '#eee';
      li.innerHTML = `<span>${chip}</span><span class="tag" style="background:${bg}"></span>` +
        `<em>${i === 0 ? 'host' : ''}${m.id === myId ? (i === 0 ? ', you' : 'you') : ''}${seat ? '' : 'watching (room is full)'}</em>`;
      li.querySelector('.tag').textContent = m.name;
      list.appendChild(li);
    });
    const host = r[0];
    const isHost = !!host && host.id === myId;
    $('startBtn').hidden = !isHost;
    $('startBtn').disabled = r.length < 2;
    $('lobbyHint').textContent = isHost
      ? (r.length < 2 ? 'Waiting for at least one more player…' : `Start when everyone is here (${r.length}/4).`)
      : (host ? `Waiting for ${host.name} to start the game…` : '');
  }

  async function refreshPresence() {
    const list = await channel.presence.get();
    const map = new Map();
    for (const m of list) {
      const prev = map.get(m.clientId);
      if (!prev || m.timestamp < prev.ts) {
        map.set(m.clientId, { id: m.clientId, name: (m.data && m.data.name) || 'Player', ts: m.timestamp });
      }
    }
    members = [...map.values()];
    present = new Set(map.keys());
    renderLobby();
    if (st) render();
  }

  function onStateMsg(msg) {
    if (msg.clientId === myId) return;
    const s = msg.data;
    if (!s || !s.players) return;
    clearTimeout(replyTimer);                    // someone already answered a sync request
    if (Rules.newer(s, st)) adopt(s, false);
  }

  function onSyncMsg(msg) {
    if (msg.clientId === myId || !st) return;
    clearTimeout(replyTimer);
    replyTimer = setTimeout(() => channel.publish('state', st), 40 + Math.random() * 300);
  }

  async function join() {
    const name = $('nameInput').value.trim() || 'Player';
    myName = name;
    localStorage.setItem('tank_name', name);

    if (typeof AblyPubSub === 'undefined') { $('lobbyMsg').textContent = 'Could not load the Ably library.'; return; }
    if (!window.ABLY_KEY) { $('lobbyMsg').textContent = 'Missing Ably key: set window.ABLY_KEY in config.js.'; return; }

    $('joinBtn').disabled = true;
    $('lobbyMsg').textContent = 'Connecting…';
    try {
      const client = AblyPubSub.createClient({ key: window.ABLY_KEY, clientId: myId });
      client.connection.on(change => {
        if (change.current === 'disconnected' || change.current === 'suspended') { offline = true; render(); }
        else if (change.current === 'connected' && offline) { offline = false; channel.publish('sync', {}); refreshPresence(); }
        else if (change.current === 'failed') { $('lobbyMsg').textContent = 'Connection failed: ' + ((change.reason && change.reason.message) || 'unknown error'); }
      });
      channel = client.channels.get('tank-room-' + room);
      await channel.attach();
      await channel.subscribe('state', onStateMsg);
      await channel.subscribe('sync', onSyncMsg);
      await channel.presence.subscribe(() => { refreshPresence().catch(() => {}); });
      await channel.presence.enter({ name });
      await refreshPresence();
      channel.publish('sync', {});               // ask for the game state if one is already running
      $('stepName').hidden = true;
      $('stepRoom').hidden = false;
      $('lobbyMsg').textContent = '';
    } catch (err) {
      console.error(err);
      $('lobbyMsg').textContent = 'Could not join: ' + (err.message || err);
      $('joinBtn').disabled = false;
    }
  }
})();
