/* Dziennik formy: gym sessions written the way they are in the notes app.
     19.11 (upper B)
     Pull up 20 - 2x6, 1x5
     DB side delts 14 (!) - 1x9, 1x8
   A line is: name, weight in kg (optional), "(!)" (optional), " - ", then sets as "2x6" (two sets of
   six) or a bare "8" (one set of eight), separated by commas. A set can carry its reps in reserve:
     M bench press 90 - 1x8 (RIR 1), 1x7 (RIR 0)
   and a lighter second weight goes after a semicolon:
     Incline bench press 70 - 1x5; 65 - 1x6, 1x7
   In the data file a day keeps the lines as text in `workout`, so they read the same in the file,
   in chat and in the app. */
(function (DF) {
  'use strict';

  const U = DF.utils;

  const MAX_LINES = 40;
  const MAX_LINE = 160;
  const LIMITS = { kg: [0, 600], sets: [1, 20], reps: [1, 200], rir: [0, 9] };

  // "19.11", "19.11.2026", "19/11 (upper B)", "19.11 - Upper B"
  const HEADER = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{4}|\d{2}))?\.?\s*(?:\(\s*([^)]*?)\s*\)|[-–—:]\s*(.+?))?\s*$/;
  const MARK = /\s*(\(\s*!+\s*\)|!+)\s*$/;

  const num = (s) => Number(String(s).replace(',', '.'));
  const inRange = (n, [lo, hi]) => Number.isFinite(n) && n >= lo && n <= hi;
  const fmtKg = (kg) => String(Math.round(kg * 100) / 100).replace('.', ',');

  const REMARK = /\s*\(([^()]+)\)\s*$/;
  const RIR = /\s*\(?\s*RIR\s*(\d)\s*\)?\s*$/i;

  // "2x6 (RIR 1), 1x5" → { reps: [6, 6, 5], rir: [1, 1, null] }; null when anything in it isn't a set.
  function parseSetList(text) {
    const reps = [];
    const rir = [];
    const parts = text.split(/[,+]/).map((p) => p.trim()).filter(Boolean);
    if (!parts.length) return null;
    for (const part of parts) {
      let p = part;
      let left = null;
      const q = RIR.exec(p);
      if (q) {
        left = Number(q[1]);
        p = p.slice(0, q.index).trim();
      }
      const m = /^(?:(\d{1,2})\s*[x×*]\s*)?(\d{1,3})$/i.exec(p);
      if (!m) return null;
      const n = m[1] ? Number(m[1]) : 1;
      const r = Number(m[2]);
      if (!inRange(n, LIMITS.sets) || !inRange(r, LIMITS.reps)) return null;
      for (let i = 0; i < n; i++) { reps.push(r); rir.push(left); }
    }
    return reps.length <= 40 ? { reps, rir } : null;
  }

  function parseSets(text) {
    const p = parseSetList(String(text).replace(/;/g, ','));
    return p ? p.reps : null;
  }

  // [6, 6, 5] → "2x6, 1x5"; with reps in reserve "2x6 (RIR 1), 1x5 (RIR 0)".
  function formatSets(reps, rir) {
    const groups = [];
    reps.forEach((r, i) => {
      const q = rir && rir[i] != null ? rir[i] : null;
      const last = groups[groups.length - 1];
      if (last && last.r === r && last.q === q) last.n++;
      else groups.push({ n: 1, r, q });
    });
    return groups.map((g) => `${g.n}x${g.r}${g.q != null ? ` (RIR ${g.q})` : ''}`).join(', ');
  }

  // Sets of a result one by one: [{ kg, reps, rir }], whatever shape the line had.
  function setsOf(it) {
    return it.reps.map((r, i) => ({ kg: it.kgs ? it.kgs[i] : it.kg, reps: r, rir: it.rir ? it.rir[i] : null }));
  }

  // Sets → the shape parseLine gives: `kg` is the heaviest weight, `kgs` only when there are more of
  // them, `rir` only when at least one set has it.
  function fromSets(name, sets, mark) {
    const kgs = sets.map((x) => (x.kg == null ? null : x.kg));
    const known = kgs.filter((k) => k != null);
    const out = { name, kg: known.length ? Math.max(...known) : null, mark: !!mark, reps: sets.map((x) => x.reps) };
    if (new Set(kgs).size > 1) out.kgs = kgs;
    if (sets.some((x) => x.rir != null)) out.rir = sets.map((x) => (x.rir == null ? null : x.rir));
    return out;
  }

  // The part after the name: "70 kg · 1x5; 65 kg · 1x6" for the screen, "70 - 1x5; 65 - 1x6" for the file.
  function groupByKg(it) {
    const groups = [];
    setsOf(it).forEach((x) => {
      const last = groups[groups.length - 1];
      if (last && last.kg === x.kg) { last.reps.push(x.reps); last.rir.push(x.rir); }
      else groups.push({ kg: x.kg, reps: [x.reps], rir: [x.rir] });
    });
    return groups;
  }

  function describe(it) {
    return groupByKg(it).map((g) => `${g.kg != null ? `${fmtKg(g.kg)} kg · ` : ''}${formatSets(g.reps, g.rir)}`).join('; ');
  }

  // One exercise line → { name, kg, mark, reps, rir?, kgs?, remark? } or null when it isn't one.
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
    // A remark at the end, "1x8, 2x5 (wolno)", is kept as written.
    let remark = '';
    const mr = REMARK.exec(right);
    if (mr && !RIR.test(right)) { remark = mr[1].trim(); right = right.slice(0, mr.index); }

    const w = /^(.*?\S)\s+(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:kg)?$/i.exec(left.trim());
    let name = left.trim();
    let kg = null;
    if (w && inRange(num(w[2]), LIMITS.kg)) {
      name = w[1].trim();
      kg = num(w[2]);
    }
    name = name.replace(/\s+/g, ' ');
    if (!name || name.length > 60 || /^\d/.test(name) && !/[a-ząćęłńóśźż]/i.test(name)) return null;

    // "1x5; 65 - 1x6, 1x7": a chunk after a semicolon may start with its own weight.
    const sets = [];
    let at = kg;
    for (const chunk of right.split(';').map((c) => c.trim()).filter(Boolean)) {
      const own = /^(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:kg)?\s*[-–—:]\s*(.+)$/i.exec(chunk);
      if (own) {
        at = num(own[1]);
        if (!inRange(at, LIMITS.kg)) return null;
      }
      const p = parseSetList(own ? own[2] : chunk);
      if (!p) return null;
      p.reps.forEach((r, i) => sets.push({ kg: at, reps: r, rir: p.rir[i] }));
    }
    if (!sets.length || sets.length > 40) return null;
    return Object.assign(fromSets(name, sets, mark), remark ? { remark } : {});
  }

  // Back to the notes format, tidied: "Pull up 20 - 2x6, 1x5".
  function formatLine(p) {
    const [first, ...rest] = groupByKg(p);
    const tail = rest.map((g) => `; ${g.kg != null ? `${fmtKg(g.kg)} - ` : ''}${formatSets(g.reps, g.rir)}`).join('');
    return `${p.name}${first.kg != null ? ` ${fmtKg(first.kg)}` : ''}${p.mark ? ' (!)' : ''} - ${formatSets(first.reps, first.rir)}${tail}${p.remark ? ` (${p.remark})` : ''}`;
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

  // Other spellings from the notes → the name the history is kept under.
  const ALIASES = {
    'chest supported row': 'csr',
    'machine bench press': 'm bench press',
    'm rozpietki': 'rozpietki',
    'preacher curl': 'preacher curls',
    'c triceps push down': 'c triceps pushdown',
    'c push down': 'c triceps pushdown',
    'overhead triceps': 'c overhead triceps',
    'c lats pollover': 'c lats pullover',
    's incline bench press': 's incline bench'
  };

  // "Rozpiętki" and "rozpietki" are the same exercise.
  function keyOf(name) {
    const k = name.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
    return ALIASES[k] || k;
  }

  const total = (reps) => reps.reduce((a, b) => a + b, 0);

  // ---------- estimated one-rep max ----------

  // Own body moves together with the added weight here.
  const BODYWEIGHT = /^(pull ?up|podciaganie|chin ?up|dips?)\b/;
  const E1RM_MAX_REPS = 25; // past that the formula says nothing

  // Epley: kg × (1 + reps / 30), with the reps left in reserve counted as done. For pull-ups the body
  // weight is lifted too, so it goes in and comes back out: the result is the added weight.
  function setE1rm(x, bw) {
    const reps = x.reps + (x.rir || 0);
    if (x.kg == null && !bw) return null;
    if (reps > E1RM_MAX_REPS) return null;
    const load = (x.kg || 0) + (bw || 0);
    return load * (reps === 1 ? 1 : 1 + reps / 30) - (bw || 0);
  }

  // The best set's e1RM in kg, or null. `it.bw` is the body weight of that day (see sessions).
  function e1rm(it) {
    const bw = BODYWEIGHT.test(keyOf(it.name || it.key || '')) ? it.bw || 0 : 0;
    if (BODYWEIGHT.test(keyOf(it.name || it.key || '')) && !bw && it.kg == null) return null;
    const all = setsOf(it).map((x) => setE1rm(x, bw)).filter((v) => v != null);
    return all.length ? Math.max(...all) : null;
  }

  // What the e1RM is measured against in percent: the whole load, body weight included.
  const loadOf = (it, value) => value + (BODYWEIGHT.test(keyOf(it.name || it.key || '')) ? it.bw || 0 : 0);

  const TREND_DAYS = 120;
  const TREND_SAME = 0.25; // a jump bigger than this is another machine, not progress
  const TREND_STEP = 0.03; // one session differs from the next by about 3% anyway

  // The arrow next to an exercise: the mean e1RM of the last three sessions against the (up to)
  // three before them. { dir: 'up' | 'down' | 'same' | 'few', value, pct }
  function trend(history) {
    const pts = history.filter((h) => h.e1rm != null);
    if (!pts.length) return null;
    const last = pts[pts.length - 1];
    const ref = loadOf(last, last.e1rm);
    const from = U.addDays(last.date, -TREND_DAYS);
    const pool = pts.filter((h) => h.date >= from && Math.abs(loadOf(h, h.e1rm) / ref - 1) <= TREND_SAME);
    const mean = (xs) => xs.reduce((a, h) => a + h.e1rm, 0) / xs.length;
    const now = pool.slice(-3);
    const before = pool.slice(-6, -3);
    const value = mean(now);
    if (now.length < 3 || !before.length) return { dir: 'few', value, pct: null, n: pool.length };
    const pct = (value - mean(before)) / loadOf(last, mean(before));
    return { dir: pct >= TREND_STEP ? 'up' : pct <= -TREND_STEP ? 'down' : 'same', value, pct, n: pool.length };
  }

  // ---------- sessions ----------

  // Older notes name the gym in brackets: "(Palumbo - pull)".
  const GYM_NOTE = /^\(\s*(domar|pasaż|pasaz|swobodna|palumbo|oborniki|hasta la vista)\b/i;
  function gymOf(e) {
    if (typeof e.gym === 'string' && e.gym) return e.gym;
    const hit = (e.workout || []).map((l) => GYM_NOTE.exec(l)).find(Boolean);
    return hit ? hit[1].charAt(0).toUpperCase() + hit[1].slice(1).toLowerCase().replace('pasaz', 'pasaż') : null;
  }

  // Days with a workout, oldest first: { date, training, gym, items: [{ key, name, kg, mark, reps, e1rm, text } | { text }] }
  function sessions(entries) {
    const days = entries.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    let bw = (days.find((e) => typeof e.weight === 'number') || {}).weight || null;
    const out = [];
    days.forEach((e) => {
      if (typeof e.weight === 'number') bw = e.weight;
      if (!Array.isArray(e.workout) || !e.workout.length) return;
      out.push({
        date: e.date,
        training: e.training || null,
        gym: gymOf(e),
        items: e.workout.map((text) => {
          const p = parseLine(text);
          if (!p) return { text };
          const it = Object.assign({ key: keyOf(p.name), text, bw }, p);
          it.e1rm = e1rm(it);
          return it;
        })
      });
    });
    return out;
  }

  // How a result compares with the previous time. The same weight: reps, set by set. Another weight:
  // the e1RM of the best set, so 130 kg × 10 after 140 kg × 7 isn't a step back.
  function compare(prev, cur) {
    if (!prev) return { dir: 'new', text: 'pierwszy raz' };
    const sameKg = !prev.kgs && !cur.kgs && (prev.kg == null ? 0 : prev.kg) === (cur.kg == null ? 0 : cur.kg);
    if (!sameKg) {
      const a = e1rm(prev);
      const b = e1rm(cur);
      if (a == null || b == null) {
        const up = (cur.kg || 0) > (prev.kg || 0);
        return { dir: up ? 'up' : 'down', text: `${up ? '+' : '−'}${fmtKg(Math.abs((cur.kg || 0) - (prev.kg || 0)))} kg` };
      }
      const diff = b - a;
      if (Math.abs(diff) < 0.01 * loadOf(cur, a)) return { dir: 'same', text: 'e1RM bez zmian' };
      return { dir: diff > 0 ? 'up' : 'down', text: `e1RM ${diff > 0 ? '+' : '−'}${fmtKg(Math.round(Math.abs(diff) * 10) / 10)} kg` };
    }
    // Sets both times had; reps in reserve count only when both noted them.
    const n = Math.min(prev.reps.length, cur.reps.length);
    const withRir = !!prev.rir && !!cur.rir && prev.rir.slice(0, n).every((q) => q != null) && cur.rir.slice(0, n).every((q) => q != null);
    const sum = (it) => total(it.reps.slice(0, n)) + (withRir ? total(it.rir.slice(0, n)) : 0);
    const d = sum(cur) - sum(prev);
    const word = (k) => `${k} ${U.plural(k, 'powtórzenie', 'powtórzenia', 'powtórzeń')}${withRir ? ' z zapasem' : ''}`;
    if (d > 0) return { dir: 'up', text: `+${word(d)}` };
    if (d < 0) return { dir: 'down', text: `−${word(-d)}` };
    const extra = cur.reps.length - prev.reps.length;
    if (extra > 0) return { dir: 'up', text: `+${extra} ${U.plural(extra, 'seria', 'serie', 'serii')}` };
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
      const h = Object.assign({}, it, { date: s.date, training: s.training, gym: s.gym });
      ex.history.push(h);
      map.set(it.key, ex);
    }));
    return [...map.values()].map((ex) => {
      const h = ex.history;
      const last = h[h.length - 1];
      const prev = h.length > 1 ? h[h.length - 2] : null;
      const best = h.reduce((b, x) => ((x.kg || 0) > (b.kg || 0) || ((x.kg || 0) === (b.kg || 0) && total(x.reps) > total(b.reps)) ? x : b), h[0]);
      return Object.assign(ex, { last, best, cmp: compare(prev, last), trend: trend(h), count: h.length });
    }).sort((a, b) => (a.last.date < b.last.date ? 1 : a.last.date > b.last.date ? -1 : a.name.localeCompare(b.name, 'pl')));
  }

  const CARDIO = /rower|bieg|cardio|pływ|basen|spacer|rolki|orbitrek/i;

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

  // The last result of one exercise before `date`: in this session and gym if there is one, then in
  // this session anywhere, then anywhere at all. `since` skips results from before the plan.
  function lastResult(all, key, { date, training, gym, since } = {}) {
    const hits = [];
    all.forEach((s) => {
      if ((date && s.date >= date) || (since && s.date < since)) return;
      s.items.forEach((it) => { if (it.key === key) hits.push(Object.assign({ date: s.date, training: s.training, gym: s.gym }, it)); });
    });
    const pick = (f) => hits.filter(f).pop();
    return (training && gym && pick((h) => h.training === training && h.gym === gym)) ||
      (training && pick((h) => h.training === training)) || (gym && pick((h) => h.gym === gym)) || hits.pop() || null;
  }

  // "Upper B, 9 ćwiczeń" for commit messages and captions.
  function summary(day) {
    const n = day.lines.length;
    return `${day.training ? `${day.training}, ` : ''}${n} ${U.plural(n, 'ćwiczenie', 'ćwiczenia', 'ćwiczeń')}`;
  }

  DF.workouts = {
    MAX_LINES, MAX_LINE, CARDIO, parseSets, formatSets, parseLine, formatLine, parseHeader, matchTraining, parseText,
    setsOf, fromSets, describe, keyOf, total, setE1rm, e1rm, trend, gymOf, sessions, compare, lastBefore, withProgress,
    exercises, byRecent, lastOf, lastResult, summary, fmtKg
  };
})(window.DF = window.DF || {});
