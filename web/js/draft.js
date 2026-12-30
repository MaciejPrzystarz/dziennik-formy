/* Dziennik formy: gym sessions that aren't on GitHub yet, kept in this browser.
   - drafts: a session being written, one per day. Saved on every tap, so leaving the app for
     Messenger, a killed tab or a closed form never loses it.
   - queue: finished sessions that couldn't be sent (no signal at the gym). Sent on the next chance.
   The demo keeps both in memory only. */
(function (DF) {
  'use strict';

  const KEY_DRAFTS = 'dziennik-formy.workout-drafts';
  const KEY_QUEUE = 'dziennik-formy.workout-queue';
  const FRESH = 18 * 3600e3; // "Zapisz trening" goes back to a draft this young; an older one waits on the bar
  const REOPEN = 6 * 3600e3; // the form comes back by itself after a killed app

  const demo = new Map();
  const isDemo = () => DF.store.state.mode === 'demo';

  function read(key, empty) {
    const text = isDemo() ? demo.get(key) : DF.store.readLocal(key);
    try {
      const v = JSON.parse(text || 'null');
      return v && typeof v === 'object' ? v : empty;
    } catch (_) {
      return empty;
    }
  }

  // Returns false when the browser refused to keep it (storage blocked or full).
  function write(key, value) {
    const text = value == null ? null : JSON.stringify(value);
    if (isDemo()) {
      demo.set(key, text);
      return true;
    }
    DF.store.writeLocal(key, text);
    return DF.store.readLocal(key) === text;
  }

  const all = () => read(KEY_DRAFTS, {});
  const get = (date) => all()[date] || null;

  function put(draft) {
    const map = all();
    map[draft.date] = Object.assign({}, draft, { updatedAt: Date.now() });
    return write(KEY_DRAFTS, map);
  }

  function remove(date) {
    const map = all();
    if (!(date in map)) return;
    delete map[date];
    write(KEY_DRAFTS, Object.keys(map).length ? map : null);
  }

  // The draft touched last, or null.
  function latest() {
    return Object.values(all()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0] || null;
  }

  const age = (d) => Date.now() - (d.updatedAt || 0);
  const isFresh = (d) => age(d) < FRESH;
  const wantsReopen = (d) => !!d.open && age(d) < REOPEN;

  // [{ date, training, gym, lines }], one per day: a newer version of a day replaces the older one.
  const queue = () => { const q = read(KEY_QUEUE, []); return Array.isArray(q) ? q : []; };

  function enqueue(days) {
    const map = new Map(queue().map((d) => [d.date, d]));
    days.forEach((d) => map.set(d.date, d));
    return write(KEY_QUEUE, [...map.values()]);
  }

  // Takes out what was sent, unless the day changed in the meantime.
  function dequeue(days) {
    const sent = new Map(days.map((d) => [d.date, JSON.stringify(d)]));
    const left = queue().filter((d) => sent.get(d.date) !== JSON.stringify(d));
    write(KEY_QUEUE, left.length ? left : null);
  }

  DF.draft = { get, put, remove, latest, isFresh, wantsReopen, queue, enqueue, dequeue };
})(window.DF = window.DF || {});
