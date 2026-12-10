/* Dziennik formy: gym sessions written the way they are in the notes app.
     19.11 (upper B)
     Pull up 20 - 2x6, 1x5
     DB side delts 14 (!) - 1x9, 1x8
   A line is: name, weight in kg (optional), "(!)" (optional), " - ", then sets as "2x6" (two sets of
   six) or a bare "8" (one set of eight), separated by commas. In the data file a day keeps the lines
   as text in `workout`, so they read the same in the file, in chat and in the app. */
(function (DF) {
  'use strict';

  const U = DF.utils;

  const MAX_LINES = 40;
  const MAX_LINE = 120;
  const LIMITS = { kg: [0, 600], sets: [1, 20], reps: [1, 200] };

  // "19.11", "19.11.2026", "19/11 (upper B)", "19.11 - Upper B"
  const HEADER = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{4}|\d{2}))?\.?\s*(?:\(\s*([^)]*?)\s*\)|[-–—:]\s*(.+?))?\s*$/;
  const MARK = /\s*(\(\s*!+\s*\)|!+)\s*$/;

  const num = (s) => Number(String(s).replace(',', '.'));
  const inRange = (n, [lo, hi]) => Number.isFinite(n) && n >= lo && n <= hi;
  const fmtKg = (kg) => String(Math.round(kg * 100) / 100).replace('.', ',');

  // "2x6, 1x5" → [6, 6, 5]; null when anything in it isn't a set.
  function parseSets(text) {
    const reps = [];
    const parts = text.split(/[,;+]/).map((p) => p.trim()).filter(Boolean);
    if (!parts.length) return null;
    for (const p of parts) {
      let m = /^(\d{1,2})\s*[x×*]\s*(\d{1,3})$/i.exec(p);
      if (m) {
        const n = Number(m[1]);
        const r = Number(m[2]);
        if (!inRange(n, LIMITS.sets) || !inRange(r, LIMITS.reps)) return null;
        for (let i = 0; i < n; i++) reps.push(r);
        continue;
      }
      m = /^(\d{1,3})$/.exec(p);
      if (m && inRange(Number(m[1]), LIMITS.reps)) {
        reps.push(Number(m[1]));
        continue;
      }
      return null;
    }
    return reps.length <= 40 ? reps : null;
  }

  // [6, 6, 5] → "2x6, 1x5"
  function formatSets(reps) {
    const groups = [];
    reps.forEach((r) => {
      const last = groups[groups.length - 1];
      if (last && last.r === r) last.n++;
      else groups.push({ n: 1, r });
    });
    return groups.map((g) => `${g.n}x${g.r}`).join(', ');
  }

  // One exercise line → { name, kg, mark, reps } or null when it isn't one.
  function parseLine(line) {
    const text = String(line || '').trim();
    if (!text) return null;
    let left;
    let right;
    const dash = /\s[-–—:]\s/.exec(text);
    if (dash) {
      left = text.slice(0, dash.index);
      right = text.slice(dash.index + dash[0].length);
    } else {
      const m = /^(.*?\S)\s+(\d{1,2}\s*[x×]\s*\d{1,3}(?:\s*[,;+]\s*\d{1,2}\s*[x×]\s*\d{1,3})*)$/i.exec(text);
      if (!m) return null;
      [, left, right] = m;
    }
    let mark = false;
    const mm = MARK.exec(right);
    if (mm) { mark = true; right = right.slice(0, mm.index); }
    const ml = MARK.exec(left);
    if (ml) { mark = true; left = left.slice(0, ml.index); }

    const reps = parseSets(right);
    if (!reps) return null;
    const w = /^(.*?\S)\s+(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:kg)?$/i.exec(left.trim());
    let name = left.trim();
    let kg = null;
    if (w && inRange(num(w[2]), LIMITS.kg)) {
      name = w[1].trim();
      kg = num(w[2]);
    }
    name = name.replace(/\s+/g, ' ');
    if (!name || name.length > 60 || /^\d/.test(name) && !/[a-ząćęłńóśźż]/i.test(name)) return null;
    return { name, kg, mark, reps };
  }

  // Back to the notes format, tidied: "Pull up 20 - 2x6, 1x5".
  function formatLine(p) {
    return `${p.name}${p.kg != null ? ` ${fmtKg(p.kg)}` : ''}${p.mark ? ' (!)' : ''} - ${formatSets(p.reps)}`;
  }

  // "19.11 (upper B)" → { date, training } or null. The year is the latest one that isn't in the future.
  function parseHeader(line, today, trainings) {
    const m = HEADER.exec(String(line || '').trim());
    if (!m) return null;
    const day = Number(m[1]);
    const month = Number(m[2]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const pad = (n) => String(n).padStart(2, '0');
    let date;
    if (m[3]) {
      const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      date = `${year}-${pad(month)}-${pad(day)}`;
    } else {
      const year = Number(today.slice(0, 4));
      date = `${year}-${pad(month)}-${pad(day)}`;
      if (date > today) date = `${year - 1}-${pad(month)}-${pad(day)}`;
    }
    if (!U.isValidKey(date)) return null;
    return { date, training: matchTraining(m[4] || m[5] || '', trainings) };
  }

  // "upper B" → "Upper B" from the settings; unknown names are kept, first letter capitalised.
  function matchTraining(text, trainings) {
    const t = String(text || '').trim().replace(/\s+/g, ' ');
    if (!t) return null;
    const key = t.toLowerCase();
    const hit = (trainings || []).find((x) => x.toLowerCase() === key || x.toLowerCase().replace(/\s/g, '') === key.replace(/\s/g, ''));
    return hit || t.charAt(0).toUpperCase() + t.slice(1);
  }

  // A pasted note → days. Lines before the first date header belong to `fallback` ({ date, training }).
  // Every line is kept: lines that aren't exercises are kept as written and flagged.
  function parseText(text, opts) {
    const { today, trainings, fallback } = opts;
    const days = [];
    let current = null;
    String(text || '').split(/\r?\n/).forEach((raw) => {
      const line = raw.trim().slice(0, MAX_LINE);
      if (!line) return;
      const header = parseHeader(line, today, trainings);
      if (header) {
        current = { date: header.date, training: header.training, header: true, lines: [] };
        days.push(current);
        return;
      }
      if (!current) {
        current = { date: fallback.date, training: fallback.training, header: false, lines: [] };
        days.push(current);
      }
      const p = parseLine(line);
      current.lines.push(p ? { ok: true, text: formatLine(p), ex: p } : { ok: false, text: line });
    });
    // Two blocks for the same day: one session.
    const byDate = new Map();
    days.forEach((d) => {
      const seen = byDate.get(d.date);
      if (seen) {
        seen.lines.push(...d.lines);
        seen.training = d.training || seen.training;
      } else {
        byDate.set(d.date, d);
      }
    });
    return [...byDate.values()]
      .map((d) => Object.assign(d, { lines: d.lines.slice(0, MAX_LINES) }))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  // ---------- history ----------

  const keyOf = (name) => name.toLowerCase().replace(/\s+/g, ' ').trim();
  const total = (reps) => reps.reduce((a, b) => a + b, 0);

  // Days with a workout, oldest first: { date, training, items: [{ key, name, kg, mark, reps, text } | { text }] }
  function sessions(entries) {
    return entries
      .filter((e) => Array.isArray(e.workout) && e.workout.length)
      .slice()
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      .map((e) => ({
        date: e.date,
        training: e.training || null,
        items: e.workout.map((text) => {
          const p = parseLine(text);
          return p ? Object.assign({ key: keyOf(p.name), text }, p) : { text };
        })
      }));
  }

  // How a result compares with the previous time: more weight wins, then more reps in total.
  function compare(prev, cur) {
    if (!prev) return { dir: 'new', text: 'pierwszy raz' };
    const pk = prev.kg == null ? 0 : prev.kg;
    const ck = cur.kg == null ? 0 : cur.kg;
    if (ck > pk) return { dir: 'up', text: `+${fmtKg(ck - pk)} kg` };
    if (ck < pk) return { dir: 'down', text: `−${fmtKg(pk - ck)} kg` };
    const d = total(cur.reps) - total(prev.reps);
    if (d > 0) return { dir: 'up', text: `+${d} ${U.plural(d, 'powtórzenie', 'powtórzenia', 'powtórzeń')}` };
    if (d < 0) return { dir: 'down', text: `−${-d} ${U.plural(-d, 'powtórzenie', 'powtórzenia', 'powtórzeń')}` };
    return { dir: 'same', text: 'bez zmian' };
  }

  // The last result of every exercise before `date` (exclusive), by key.
  function lastBefore(all, date) {
    const map = new Map();
    all.filter((s) => s.date < date).forEach((s) => s.items.forEach((it) => { if (it.key) map.set(it.key, Object.assign({ date: s.date }, it)); }));
    return map;
  }

  // Every session with each exercise compared to its previous time.
  function withProgress(all) {
    const last = new Map();
    return all.map((s) => {
      const items = s.items.map((it) => {
        if (!it.key) return it;
        const prev = last.get(it.key) || null;
        const cmp = compare(prev, it);
        last.set(it.key, Object.assign({ date: s.date }, it));
        return Object.assign({}, it, { prev, cmp });
      });
      const count = (dir) => items.filter((it) => it.cmp && it.cmp.dir === dir).length;
      return Object.assign({}, s, { items, up: count('up'), down: count('down'), same: count('same'), fresh: count('new') });
    });
  }

  // One row per exercise: last result, best weight, how many times, the full history.
  function exercises(all) {
    const map = new Map();
    all.forEach((s) => s.items.forEach((it) => {
      if (!it.key) return;
      const ex = map.get(it.key) || { key: it.key, name: it.name, history: [] };
      ex.name = it.name;
      ex.history.push({ date: s.date, training: s.training, kg: it.kg, reps: it.reps, mark: it.mark, text: it.text });
      map.set(it.key, ex);
    }));
    return [...map.values()].map((ex) => {
      const h = ex.history;
      const last = h[h.length - 1];
      const prev = h.length > 1 ? h[h.length - 2] : null;
      const best = h.reduce((b, x) => ((x.kg || 0) > (b.kg || 0) || ((x.kg || 0) === (b.kg || 0) && total(x.reps) > total(b.reps)) ? x : b), h[0]);
      return Object.assign(ex, { last, best, cmp: compare(prev, last), count: h.length });
    }).sort((a, b) => (a.last.date < b.last.date ? 1 : a.last.date > b.last.date ? -1 : a.name.localeCompare(b.name, 'pl')));
  }

  const CARDIO = /rower|bieg|cardio|pływ|basen|spacer|rolki|orbitrek/i;

  // The next session in the rotation: the gym training after the last one with notes, in the order of
  // the settings (Upper A → Lower → Upper B → Upper A). Cardio ("Rower") is skipped.
  function nextTraining(all, trainings) {
    const gym = (trainings || []).filter((t) => !CARDIO.test(t));
    if (!gym.length) return null;
    const last = all.length ? all[all.length - 1].training : null;
    const i = gym.indexOf(last);
    return i < 0 ? gym[0] : gym[(i + 1) % gym.length];
  }

  // Exercises newest first: ordered by the last session they were in, in that session's order.
  function byRecent(all, list) {
    const left = new Map(list.map((ex) => [ex.key, ex]));
    const out = [];
    for (let i = all.length - 1; i >= 0 && left.size; i--) {
      all[i].items.forEach((it) => {
        if (it.key && left.has(it.key)) { out.push(left.get(it.key)); left.delete(it.key); }
      });
    }
    return out;
  }

  // The last session of a training, for pre-filling the form.
  function lastOf(all, training, beforeDate) {
    const list = all.filter((s) => s.training === training && (!beforeDate || s.date < beforeDate));
    return list.length ? list[list.length - 1] : null;
  }

  // "Upper B, 9 ćwiczeń" for commit messages and captions.
  function summary(day) {
    const n = day.lines.length;
    return `${day.training ? `${day.training}, ` : ''}${n} ${U.plural(n, 'ćwiczenie', 'ćwiczenia', 'ćwiczeń')}`;
  }

  DF.workouts = {
    MAX_LINES, MAX_LINE, parseSets, formatSets, parseLine, formatLine, parseHeader, matchTraining, parseText,
    keyOf, total, sessions, compare, lastBefore, withProgress, exercises, byRecent, nextTraining, lastOf, summary, fmtKg
  };
})(window.DF = window.DF || {});
