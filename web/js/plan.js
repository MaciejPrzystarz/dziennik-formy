/* Dziennik formy: the training plan and the calendar of the 2027 cut. No data here, only the plan:
   what to do in each session, which exercise can stand in for which, free days, the legs rules.
   Exercise names are the ones from the gym notes, so the history carries on under the same name. */
(function (DF) {
  'use strict';

  const U = DF.utils;
  const W = DF.workouts;

  const START = '2027-01-03'; // first day of the cut
  const END = '2027-05-31'; // the target weight is for this day
  const SINCE = '2026-12-31'; // results from before the plan don't set its weights
  const FIRST_FREE = '2027-01-23'; // first free day, and the calorie check
  const FREE_EVERY = 21; // days between free days
  const PAUSE = { from: '2027-03-27', to: '2027-04-04', kcal: 2600, name: 'tydzień na zerze' }; // Easter
  const SICK_KCAL = 2600;
  const SICK_DAYS = 2; // 48 h without the gym
  const STEPS_GOAL = 10000;
  const LOWER = 'Lower';
  const LEG_DAYS = [4, 5]; // Friday, Saturday (0 = Monday)
  const LEG_GAP = 14; // after this many days without legs the first sessions are light
  const LIGHT_SESSIONS = 2;

  const GYMS = ['Domar', 'Pasaż', 'Swobodna'];
  // What a gym doesn't have: the first substitute steps in on its own.
  const MISSING = { Domar: ['Rozpiętki'] };

  // name, sets, reps from–to, start weight (null = own body), RIR, weight step, substitutes in order
  const ex = (name, sets, lo, hi, kg, rir, step, subs, note) => ({ name, sets, lo, hi, kg, rir, step, subs, note: note || '' });

  const SESSIONS = {
    'Upper A': [
      ex('Pull up', 3, 5, 8, 20, '1', 2.5, ['Lat pulldown wąsko', 'Lat pulldown']),
      ex('Incline bench press', 2, 6, 10, 65, '1', 2.5, ['DB incline press', 'S incline bench']),
      ex('CSR', 2, 8, 12, 120, '1', 5, ['C row']),
      ex('M bench press', 2, 8, 12, 80, '1', 2.5, ['DB bench press']),
      ex('DB side delts', 2, 12, 20, 10, '0', 1, ['C side delts', 'M side delts']),
      ex('Preacher curls', 2, 8, 12, 15, '0', 2.5, ['C biceps curls', 'DB biceps stojąc']),
      ex('C overhead triceps', 2, 10, 15, 45, '0', 5, ['C triceps pushdown']),
      ex('Allahy', 2, 8, 12, 60, '1', 5, ['M brzuch', 'Kółeczko'])
    ],
    'Upper B': [
      ex('Lat pulldown', 3, 8, 12, 65, '1', 5, ['Pull up', 'M lat pulldown']),
      ex('M bench press', 2, 6, 10, 90, '1', 2.5, ['DB bench press']),
      ex('CSR', 2, 8, 12, 120, '1', 5, ['C row']),
      ex('Rozpiętki', 2, 10, 15, 80, '0', 5, ['C pec fly']),
      ex('C side delts', 2, 12, 20, 20, '0', 2.5, ['C lats pullover', 'DB side delts'], 'jednorącz'),
      ex('DB side delts', 2, 12, 20, 8, '0', 1, ['M side delts', 'C side delts']),
      ex('DB biceps stojąc', 2, 8, 12, 16, '0', 2, ['DB incline biceps', 'Preacher curls']),
      ex('C triceps pushdown', 2, 8, 12, 55, '0', 5, ['C overhead triceps'])
    ],
    Lower: [
      ex('Dwójeczki', 2, 10, 15, 50, '1', 5, ['Dwójeczki leżąc'], 'siedząc'),
      ex('RDL', 2, 8, 10, 70, '2–3', 5, ['DB RDL']),
      ex('Czwóreczki', 2, 10, 15, 70, '1', 5, ['Czwóreczki jednonóż']),
      ex('Suwnica', 2, 10, 12, 120, '2–3', 10, ['Leg press siedząc']),
      ex('Łydeczki', 2, 10, 15, 80, '1', 5, ['Łydeczki na suwnicy'], 'stojąc'),
      ex('Kółeczko', 2, 8, 12, null, '1', 0, ['Allahy'])
    ]
  };
  // A weak leg day: three exercises, about 25 minutes.
  const SHORT_LOWER = ['Dwójeczki', 'Suwnica', 'Łydeczki'];

  // One-off notes on the calendar.
  const EVENTS = {
    '2027-01-03': 'start redukcji',
    '2027-01-23': 'sprawdzenie kalorii (średnie wagi z 2. i 3. tygodnia)',
    '2027-05-31': 'termin celu',
    '2027-06-01': 'od czerwca nogi 2 razy w tygodniu'
  };

  const LISTED = [...new Map(Object.values(SESSIONS).flat().map((e) => [W.keyOf(e.name), e])).values()];
  const isLower = (name) => name === LOWER;
  const inCut = (key) => key >= START && key <= END;

  // Every name the picker offers from the plan: exercises and their substitutes.
  function names() {
    const out = new Map();
    LISTED.forEach((e) => [e.name, ...e.subs].forEach((n) => { if (!out.has(W.keyOf(n))) out.set(W.keyOf(n), n); }));
    return [...out.values()];
  }

  // The plan's line for an exercise in a session; a substitute takes over the line it stands in for.
  function find(training, name) {
    const key = W.keyOf(name);
    const list = SESSIONS[training] || [];
    return list.find((e) => W.keyOf(e.name) === key) || null;
  }

  // Leg sessions since the last long break. Fewer than LIGHT_SESSIONS means the next one is light.
  function lowerSinceBreak(gymAll, today) {
    const days = gymAll.filter((s) => isLower(s.training) && s.date < today).map((s) => s.date);
    let n = 0;
    let next = today;
    for (let i = days.length - 1; i >= 0; i--) {
      if (U.diffDays(days[i], next) > LEG_GAP) break;
      n++;
      next = days[i];
    }
    return n;
  }
  const lowerIsLight = (gymAll, today) => lowerSinceBreak(gymAll, today) < LIGHT_SESSIONS;

  // The session's exercises. Options: gym (what it lacks is swapped), light and short (legs only).
  function session(training, { gym, light, short } = {}) {
    let list = SESSIONS[training];
    if (!list) return [];
    if (isLower(training) && short) list = list.filter((e) => SHORT_LOWER.includes(e.name));
    return list.map((e) => {
      const out = Object.assign({}, e, { planned: e.name });
      if (isLower(training) && light) Object.assign(out, { sets: 1, rir: '3' });
      if (gym && (MISSING[gym] || []).includes(e.name)) Object.assign(out, { name: e.subs[0], kg: null, swapped: true });
      return out;
    });
  }

  // Sick days ("Coś mnie bierze"): the last one that still blocks the gym on `today`, or null.
  function sickBlock(entries, today) {
    const from = U.addDays(today, -(SICK_DAYS - 1));
    const hit = entries.filter((e) => e.dayType === 'sick' && e.date >= from && e.date <= today).map((e) => e.date).sort().pop();
    return hit ? { since: hit, back: U.addDays(hit, SICK_DAYS) } : null;
  }

  // What to train next. The queue is "whichever was done longest ago", so a session that got pushed
  // back is still waiting. Legs wait for Friday or Saturday, unless they've waited over LEG_GAP days.
  function next(gymAll, trainings, today) {
    const gym = (trainings || []).filter((t) => !W.CARDIO.test(t));
    if (!gym.length) return null;
    const last = (t) => gymAll.filter((s) => s.training === t).map((s) => s.date).pop() || '';
    const queue = gym.map((t, i) => ({ t, i, last: last(t) })).sort((a, b) => (a.last < b.last ? -1 : a.last > b.last ? 1 : a.i - b.i));
    const first = queue[0];
    if (!isLower(first.t)) return { training: first.t, why: '' };
    const waited = first.last ? U.diffDays(first.last, today) : Infinity;
    if (waited > LEG_GAP) return { training: first.t, why: 'nogi po przerwie: lekko, po 1 serii' };
    if (LEG_DAYS.includes(U.weekdayIndex(today)) || queue.length < 2) return { training: first.t, why: '' };
    return { training: queue[1].t, why: 'nogi czekają na piątek albo sobotę' };
  }

  // Free days: one every three weeks. The next one counts from the last one used.
  function freeDays(entries, today) {
    const used = entries.filter((e) => e.dayType === 'free' && e.date >= START && e.date <= today).map((e) => e.date).sort();
    const last = used[used.length - 1] || null;
    const nextDay = last ? U.addDays(last, FREE_EVERY) : FIRST_FREE;
    const planned = [];
    for (let k = nextDay; k <= END; k = U.addDays(k, FREE_EVERY)) planned.push(k);
    return { used, last, next: nextDay, open: inCut(today) && today >= nextDay, planned };
  }

  // The calorie target of a day: the setting, except the Easter week and the days after "Coś mnie bierze".
  function kcalTarget(settings, entries, key) {
    if (sickBlock(entries, key)) return Math.max(SICK_KCAL, settings.kcalTarget);
    if (key >= PAUSE.from && key <= PAUSE.to) return Math.max(PAUSE.kcal, settings.kcalTarget);
    return settings.kcalTarget;
  }

  // What the calendar says about a day, besides the entry itself.
  function dayNotes(key, free) {
    const out = [];
    const holiday = U.holidayName(key);
    if (holiday) out.push({ kind: 'holiday', text: holiday });
    if (free && free.planned.includes(key)) out.push({ kind: 'free', text: 'wolny dzień według planu' });
    if (key >= PAUSE.from && key <= PAUSE.to) out.push({ kind: 'pause', text: `${PAUSE.name}: ${U.fmtInt(PAUSE.kcal)} kcal` });
    if (EVENTS[key]) out.push({ kind: 'event', text: EVENTS[key] });
    return out;
  }

  // When a second leg day makes sense: four full weeks in a row, the weight still going down, and
  // no fog on the day after legs (mood 3/5 or better on the last four of them).
  function lowerB(entries, weeklyTrainings, slopeDay, today) {
    const goal = weeklyTrainings || 3;
    const gymDays = entries.filter((e) => e.training && !W.CARDIO.test(e.training) && e.date >= START && e.date <= today);
    const perWeek = new Map();
    gymDays.forEach((e) => { const w = U.weekStart(e.date); perWeek.set(w, (perWeek.get(w) || 0) + 1); });
    let weeks = 0;
    for (let w = U.addDays(U.weekStart(today), -7); (perWeek.get(w) || 0) >= goal; w = U.addDays(w, -7)) weeks++;
    const byDay = new Map(entries.map((e) => [e.date, e]));
    const after = gymDays.filter((e) => isLower(e.training))
      .map((e) => byDay.get(U.addDays(e.date, 1)))
      .filter((e) => e && typeof e.mood === 'number')
      .slice(-4);
    const good = after.filter((e) => e.mood >= 3).length;
    const pace = slopeDay == null ? null : slopeDay * 7;
    const rules = [
      { ok: weeks >= 4, text: `4 tygodnie z rzędu po ${goal} treningi`, now: `${Math.min(weeks, 4)} z 4` },
      { ok: pace != null && pace <= -0.3, text: 'waga spada o co najmniej 0,3 kg tygodniowo', now: pace == null ? 'za mało pomiarów' : `${U.signed(pace)} kg` },
      { ok: after.length >= 4 && good === after.length, text: 'dzień po nogach bez mgły (samopoczucie 3/5 lub lepsze)', now: after.length ? `${good} z ${after.length}` : 'brak ocen' }
    ];
    return { ready: rules.every((r) => r.ok), rules };
  }

  DF.plan = {
    START, END, SINCE, PAUSE, GYMS, MISSING, SESSIONS, STEPS_GOAL, SICK_DAYS, SICK_KCAL, FREE_EVERY, LOWER,
    names, find, session, isLower, inCut, lowerSinceBreak, lowerIsLight, sickBlock, next, freeDays, kcalTarget, dayNotes, lowerB
  };
})(window.DF = window.DF || {});
