// The replay screen (index.html?replay): pick a past game or paste a code, then step through it.
// It never connects to anything, so it needs no key. game.js stays out of the way on this screen.
(() => {
  'use strict';
  if (!new URLSearchParams(location.search).has('replay')) return;

  const $ = id => document.getElementById(id);
  let game = null;             // the whole game being watched
  let at = 0;                  // the log entry being looked at
  let message = '', messageTimer = null;

  function flash(text) {
    message = text;
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => { message = ''; if (game) render(); }, 1500);
    render();
  }

  function render() {
    const steps = Replay.steps(game.history);
    const state = Rules.rewind(game, at);
    UI.render(state, {
      replay: { step: steps.indexOf(at) + 1, steps: steps.length }, copied: !!message, canShare: true,
      review: at, live: game, history: game.history, message,
      canAct: false, mode: null, draft: 0, redo: 0, draftLog: 0, offline: false, isLocal: true, myId: null, room: ''
    });
    UI.showLine(at);
  }

  function watch(state) {
    game = state;
    at = Replay.steps(game.history)[0];
    message = '';
    $('replays').hidden = true;
    document.body.classList.add('playing');
    render();
  }

  function next() {
    const later = Replay.steps(game.history).find(i => i > at);
    if (later !== undefined) { at = later; render(); }
  }

  function previous() {
    const earlier = Replay.steps(game.history).filter(i => i < at).pop();
    if (earlier !== undefined) { at = earlier; render(); }
  }

  async function copy(state) {
    return UI.copyText(await Replay.pack(state));
  }

  function showList() {
    game = null;
    document.body.classList.remove('playing');
    $('gamelog').hidden = true;
    $('replays').hidden = false;
    $('replayMsg').textContent = '';

    const list = $('pastList');
    list.innerHTML = '';
    for (const entry of Replay.saved(localStorage)) {
      let state;
      try { state = Replay.expand(entry.game); }
      catch (e) {
        if (e.message === Rules.NEWER) list.appendChild(document.createElement('li')).textContent = e.message;
        continue;
      }
      const li = document.createElement('li');
      const winner = state.players.find(p => Rules.ownerOf(p) === state.winner);
      const when = new Date(state.startedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
      li.innerHTML = '<div><span class="who"></span><em></em></div><button>Watch</button><button>Copy</button>';
      for (const p of Rules.rosterOf(state)) {
        const tag = document.createElement('span');
        tag.innerHTML = UI.tankChip(p.color, 26);
        tag.append(' ' + p.name);
        li.querySelector('.who').appendChild(tag);
      }
      li.querySelector('em').textContent =
        `${when} · ${entry.local ? 'one screen' : 'room ' + entry.room} · ${winner ? winner.name + ' won' : state.phase === 'over' ? 'draw' : 'not finished'}`;
      const [watchBtn, copyBtn] = li.querySelectorAll('button');
      watchBtn.onclick = () => watch(state);
      copyBtn.onclick = async () => {
        if (!await copy(state)) return;
        copyBtn.textContent = 'Copied';
        setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1500);
      };
      list.appendChild(li);
    }
    $('noGames').hidden = list.children.length > 0;
  }

  async function watchCode() {
    try {
      const state = await Replay.unpack($('codeInput').value);
      Rules.rewind(state, Replay.steps(state.history)[0]);      // fail here, not half way through drawing
      watch(state);
      $('codeInput').value = '';
    } catch (e) {
      $('replayMsg').textContent = e.message;
    }
  }

  UI.init($('stage'), {
    onCell() {},
    onLog(i) { at = i; render(); },
    async onButton(id) {
      if (id === 'next') next();
      else if (id === 'list') showList();
      else if (id === 'replay' && await copy(game)) flash('Replay copied. Paste it to whoever you want to see it.');
    }
  });
  window.addEventListener('keydown', e => {
    if (!game) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); previous(); }
  });

  document.title = 'Replays - Tank Tactics';
  $('lobby').hidden = true;
  $('codeBtn').onclick = watchCode;
  showList();
})();
