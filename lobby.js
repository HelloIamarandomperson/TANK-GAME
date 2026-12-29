// The saved lobby of a room that has not started yet: who has a seat, with their name and tank, and who hosts.
// It is kept as the last message on the stored "tank:ROOM" channel, so people can join, leave and come back
// over a day. No DOM or network, so it can be tested with `node lobby.test.js`.
//
// A lobby record is { v: 1, seats: [seat, ...] }. A seat is
//   { id, name, color, colorAt, joinedAt, ts }   or, once someone has left or was removed,   { id, gone: true, ts }
// ts is when that seat last changed. Records are merged seat by seat, the newest ts winning, so two people
// changing the lobby at the same moment both keep their change once the copies meet.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Lobby = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SEATS = 8;
  const FORMAT = 2;          // sent in presence, so a page can tell who is on an older page without the saved lobby

  // Merge record b into the map of seats a (id -> seat). Returns true if anything in a changed.
  function merge(a, b) {
    let changed = false;
    for (const s of (b && b.seats) || []) {
      if (!s || typeof s.id !== 'string' || typeof s.ts !== 'number') continue;
      const mine = a.get(s.id);
      if (!mine || s.ts > mine.ts) { a.set(s.id, Object.assign({}, s)); changed = true; }
    }
    return changed;
  }

  // Does map a hold anything that record b lacks or has older? Then a's owner should publish it.
  function ahead(a, b) {
    const theirs = new Map(((b && b.seats) || []).map(s => [s.id, s]));
    for (const s of a.values()) {
      const t = theirs.get(s.id);
      if (!t || t.ts < s.ts) return true;
    }
    return false;
  }

  const record = a => ({ v: 1, seats: [...a.values()] });

  // Everyone still in the lobby, in join order. The first SEATS are the players; anyone after them watches
  // until a seat frees up. When two seats picked the same tank, the earlier pick keeps it.
  function view(a) {
    const list = [...a.values()].filter(s => !s.gone)
      .sort((x, y) => x.joinedAt - y.joinedAt || (x.id < y.id ? -1 : 1))
      .map(s => Object.assign({}, s));
    const owner = new Map();
    list.filter(s => s.color).sort((x, y) => (x.colorAt || 0) - (y.colorAt || 0) || (x.id < y.id ? -1 : 1))
      .forEach(s => { if (!owner.has(s.color)) owner.set(s.color, s.id); });
    for (const s of list) if (s.color && owner.get(s.color) !== s.id) s.color = null;
    return list;
  }

  const players = a => view(a).slice(0, SEATS);
  // The host is the first seat, online or not. When the host is away, anyone seated who is online may start.
  const host = a => players(a)[0] || null;
  function canStart(a, me, online) {
    const seats = players(a), h = seats[0];
    if (!h || !seats.some(s => s.id === me)) return false;
    return h.id === me || !online.has(h.id);
  }
  const ready = a => { const seats = players(a); return seats.length >= 2 && seats.every(s => s.color); };

  // Someone coming back without their old id (a new tab, another day) can take a seat with their name that
  // nobody online holds. Each comes with its place in the join order (0 = host), so they can be told apart.
  function freeSeats(a, name, online) {
    const n = String(name || '').trim().toLowerCase();
    return view(a).map((s, place) => Object.assign(s, { place }))
      .filter(s => s.name.toLowerCase() === n && !online.has(s.id));
  }
  // Exactly one such seat is taken back without asking; with several the player chooses (see game.js).
  function seatFor(a, name, online) {
    const same = freeSeats(a, name, online);
    return same.length === 1 ? same[0].id : null;
  }

  // The host's choice of board size is kept beside the seats, as an entry that is nobody's seat.
  const MAP = '_map';
  const map = (size, now) => ({ id: MAP, gone: true, size, ts: now });
  const mapSize = a => (a.get(MAP) && a.get(MAP).size) || null;       // null = the recommended size

  // Changes. Each returns the new seat, to set into the map; now is the server time in ms.
  const sit = (id, name, now) => ({ id, name, color: null, colorAt: 0, joinedAt: now, ts: now });
  const rename = (seat, name, now) => Object.assign({}, seat, { name, ts: now });
  const pick = (seat, color, now) => Object.assign({}, seat, { color, colorAt: now, ts: now });
  const leave = (id, now) => ({ id, gone: true, ts: now });

  return { SEATS, FORMAT, merge, ahead, record, view, players, host, map, mapSize, canStart, ready, freeSeats, seatFor, sit, rename, pick, leave };
});
