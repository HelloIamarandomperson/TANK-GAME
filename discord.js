// Turn pings for a Discord channel, through a channel webhook. The browser that commits a turn posts the
// message itself, so no server or bot is needed. No DOM, so it can be tested with `node discord.test.js`.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Discord = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // The link travels in the shared game state, so it is checked before anything is sent to it.
  const HOOK = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;
  const valid = url => typeof url === 'string' && HOOK.test(url);

  // Names are typed by players, so Discord formatting in them is switched off.
  const plain = s => String(s).replace(/[\\*_~`|<>@#[\]()]/g, '\\$&');

  // What to say about a game that has just started or had a turn committed. link = the room's page, if any.
  function text(state, room, link) {
    const where = `room ${room}` + (link ? ` <${link}>` : '');
    if (state.phase === 'over') {
      const winner = state.players.find(p => (p.owner || p.id) === state.winner);
      return `${winner ? `**${plain(winner.name)}** wins!` : 'The game is a draw.'} (${where})`;
    }
    if (state.phase === 'placing') {
      const next = state.players.find(p => (p.owner || p.id) === state.placeOrder[state.placing]);
      const all = state.placeOrder.filter(id => id === (next.owner || next.id)).length === 1;     // version 3: all at once
      return `**${plain(next.name)}**, it is your turn to place ${all ? 'your tanks' : 'a tank'}, ${where}`;
    }
    const p = state.players[state.turn];
    return `**${plain(p.name)}**, it is your turn${p.num ? ` (tank ${p.num})` : ''}. Round ${state.round}, ${where}`;
  }

  // Resolves to true if Discord took it. Nobody is ever @mentioned.
  function send(url, content, post = fetch) {
    if (!valid(url)) return Promise.resolve(false);
    return post(url, {
      method: 'POST',
      keepalive: true,                         // still sent if the tab is closed or left right after Commit
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } })
    }).then(r => r.ok, () => false);
  }

  return { valid, text, send };
});
