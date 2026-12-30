/* Dziennik formy: the UI. Data comes from DF.store, numbers from DF.stats. */
(function (DF) {
  'use strict';

  const U = DF.utils;
  const S = DF.stats;
  const W = DF.workouts;
  const P = DF.plan;
  const G = DF.gymForm;
  const store = DF.store;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = U.escapeHtml;
  const icon = (id) => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;

  const WEEKDAYS_LONG = ['poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota', 'niedziela'];
  const TRAINING_COLORS = ['lime', 'cyan', 'amber', 'pink', 'violet', 'white'];
  const EX_RECENT_DAYS = 42; // the gym tab's exercise list: done in the last 6 weeks
  const SEEN_PREFIX = 'dziennik-formy.seen:';
  const RANGE_KEY = 'dziennik-formy.range';
  const METRIC_KEY = 'dziennik-formy.metric';
  const FX_KEY = 'dziennik-formy.fx'; // 'off' turns the rain and the neon off
  const HEAT_WEEKS = 20;

  const ui = {
    vm: null,
    range: 30,
    logLimit: 21,
    weekLimit: 8,
    busy: false,
    loading: false,
    original: null, // the entry as it was when the form was filled; used to merge on save
    snap: null, // barbell and badges as last shown; new ones get celebrated
    deleteArmed: false,
    deleteTimer: 0,
    sessionLimit: 8,
    exAll: false, // the gym tab lists every exercise, not just the recent ones
    metric: 'kcal', // what the activity pills show
    pick: null, // the day picked on the activity pills
    pickManual: false, // true once a pill was tapped; otherwise the pick follows the data
    sessPage: 0, // page of the trainings card, 0 = newest
    gRange: 30, // days on the Garmin page
    gDay: null, // the day shown on the Garmin page's calendar card
    gMonth: null, // first day of the month that calendar shows
    calMonth: null, // first day of the month on the calendar tab
    calDay: null, // the day picked there
    quickDirty: false // the quick form on the today card has typing that isn't saved yet
  };

  const entrySheet = $('#entry-sheet');
  const settingsSheet = $('#settings-sheet');

  // ---------- model ----------

  function compute() {
    // Sessions waiting on this phone for the internet already count here.
    const { settings, entries } = store.withWorkouts(store.state.data, DF.draft.queue());
    const today = U.todayKey();
    const target = P.kcalTarget(settings, entries, today);
    const prog = S.progress(entries, settings);
    const latest = S.latestWeight(entries);
    const asOf = latest ? latest.date : today;
    const slopeDay = S.slope(entries, today, 21);
    const plan = S.planWeightAt(settings, asOf);
    const planDiff = prog.trend != null ? prog.trend - plan : null;
    const streak = S.streaks(entries, today);
    const week = S.weekSummary(entries, today);
    const kcal = S.kcalSummary(entries, today, settings.kcalTarget);
    const mood = S.moodSummary(entries, today);
    const sleep = S.sleepSummary(entries, today);
    const macros = S.macroSummary(entries, today);
    const gymAll = W.sessions(entries);
    const free = P.freeDays(entries, today);
    const sick = P.sickBlock(entries, today);
    return {
      free, sick, target, next: P.next(gymAll, settings.trainings, today),
      gymAll, gym: W.withProgress(gymAll), exercises: W.exercises(gymAll),
      settings, entries, today, prog, latest, slopeDay, plan, planDiff, streak, week, kcal, mood, sleep, macros,
      pl: S.plates(prog),
      eta: S.eta(prog.trend, settings.targetWeight, slopeDay, asOf),
      badges: S.badges(entries, settings, today, prog),
      insights: S.insights(entries, today),
      byDate: new Map(entries.map((e) => [e.date, e])),
      ma: S.movingAverage(entries),
      coach: planMessage({ entries, today, free, sick, target }) ||
        S.coachMessage({ settings, entries, today, prog, mood, slopeDay, kcal, week, streak, planDiff, sleep, macros })
    };
  }

  // What the plan has to say today, before the usual coach: being sick, a free day, the Easter week.
  function planMessage(c) {
    if (c.sick) {
      return `Siłownia najwcześniej ${U.fmtDay(c.sick.back)}. Do tego czasu ok. ${U.fmtInt(c.target)} kcal i co najmniej 8 h snu. ` +
        'Przy gorączce albo duszności odpoczywaj dłużej i idź do lekarza.';
    }
    const e = c.entries.find((x) => x.date === c.today);
    if (e && e.dayType === 'free') return `Wolny dzień, bez liczenia kalorii. Następny od ${U.fmtDay(U.addDays(c.today, P.FREE_EVERY))}.`;
    if (c.today >= P.PAUSE.from && c.today <= P.PAUSE.to) return `Tydzień na zerze do ${U.fmtDay(P.PAUSE.to)}: ${U.fmtInt(c.target)} kcal dziennie, waga może stanąć.`;
    if (c.today === '2027-01-23') return 'Dziś sprawdzenie kalorii: porównaj średnie wagi z 2. i 3. tygodnia.';
    return '';
  }

  // "B 160 · T 70 · W 290 g", only the macros that are there.
  function macroLine(src, fmt = (x) => x) {
    const parts = S.MACROS.filter(({ key }) => src && src[key] != null).map(({ key, short }) => `${short} ${U.fmtInt(fmt(src[key]))}`);
    return parts.length ? `${parts.join(' · ')} g` : '';
  }

  function trainingColor(name, settings) {
    const i = settings.trainings.indexOf(name);
    return i >= 0 && i < TRAINING_COLORS.length ? TRAINING_COLORS[i] : 'steel';
  }

  const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  function entrySummary(e) {
    const parts = [];
    if (typeof e.weight === 'number') parts.push(`${U.fmtWeight(e.weight)} kg`);
    if (typeof e.kcal === 'number') parts.push(`${U.fmtInt(e.kcal)} kcal`);
    if (S.isTraining(e)) parts.push(e.training);
    if (!parts.length && S.hasMacros(e)) parts.push(macroLine(e));
    if (!parts.length && e.mood) parts.push(`samopoczucie ${S.MOODS[e.mood].label.toLowerCase()}`);
    if (!parts.length && typeof e.sleep === 'number') parts.push(`sen ${U.fmtHours(e.sleep)} h`);
    if (!parts.length && typeof e.sleepScore === 'number') parts.push(`sen ${e.sleepScore}/100`);
    if (!parts.length && garminParts(e).length) parts.push('dane z Garmina');
    if (!parts.length) parts.push('notatka');
    return parts.join(', ');
  }

  const HRV_LABELS = { balanced: 'zrównoważony', unbalanced: 'niezrównoważony', low: 'niski', poor: 'słaby' };

  // Garmin's numbers for a day: "8 432 kroki · tętno 52 · stres 31 · Body Battery 85→20 · HRV 48 ms (zrównoważony) · VO₂max 47".
  function garminParts(e) {
    const parts = [];
    if (typeof e.steps === 'number') parts.push(`${U.fmtInt(e.steps)} ${U.plural(e.steps, 'krok', 'kroki', 'kroków')}`);
    if (typeof e.restingHr === 'number') parts.push(`tętno spocz. ${e.restingHr}`);
    if (typeof e.stress === 'number') parts.push(`stres ${e.stress}`);
    const bbHigh = typeof e.bodyBatteryHigh === 'number';
    const bbLow = typeof e.bodyBatteryLow === 'number';
    if (bbHigh || bbLow) parts.push(`Body Battery ${bbHigh ? e.bodyBatteryHigh : '–'}→${bbLow ? e.bodyBatteryLow : '–'}`);
    if (typeof e.hrv === 'number') parts.push(`HRV ${e.hrv} ms${e.hrvStatus ? ` (${HRV_LABELS[e.hrvStatus]})` : ''}`);
    else if (e.hrvStatus) parts.push(`HRV ${HRV_LABELS[e.hrvStatus]}`);
    if (typeof e.vo2max === 'number') parts.push(`VO₂max ${U.fmt1(e.vo2max)}`);
    if (e.activity) parts.push(e.activity);
    return parts;
  }

  // Everything logged for a day, for the heatmap caption.
  function dayDetails(e) {
    const parts = [S.isTraining(e) ? e.training : 'bez treningu'];
    if (typeof e.weight === 'number') parts.push(`${U.fmtWeight(e.weight)} kg`);
    if (typeof e.kcal === 'number') parts.push(`${U.fmtInt(e.kcal)} kcal`);
    if (S.hasMacros(e)) parts.push(macroLine(e));
    if (e.mood) parts.push(`samopoczucie ${S.MOODS[e.mood].emoji} ${S.MOODS[e.mood].label.toLowerCase()}`);
    if (typeof e.sleep === 'number') parts.push(`sen ${U.fmtHours(e.sleep)} h`);
    if (typeof e.sleepScore === 'number') parts.push(`ocena snu ${e.sleepScore}/100`);
    return parts.concat(garminParts(e)).join(', ');
  }

  // ---------- render ----------

  function render(vm, anim) {
    document.body.classList.remove('is-loading');
    renderChrome(vm);
    renderPlatform(vm, anim);
    const has = vm.entries.length > 0;
    $('#empty').hidden = has;
    $('#tabs').hidden = !has;
    $('#dash').hidden = !has;
    $('#tiles').hidden = !has;
    $('#weeks').hidden = !has;
    $('#calendar').hidden = !has;
    $('#logbook').hidden = !has;
    $('#gym').hidden = !has;
    $('#garmin').hidden = !has;
    if (!has) {
      setTab('przeglad');
      return;
    }
    renderProgress(vm);
    renderToday(vm);
    renderActivity(vm);
    renderSessionsCard(vm);
    renderTiles(vm);
    renderGarminPage(vm);
    drawGarminCharts(vm);
    renderMoodDetail(vm);
    renderMacroNote(vm);
    renderCharts(vm);
    renderCalendar(vm);
    renderWeeks(vm);
    renderHeatmap(vm);
    renderInsights(vm);
    renderBadges(vm);
    renderLog(vm);
    renderGym(vm);
  }

  function renderChrome(vm) {
    const n = vm.streak.current;
    const streak = $('#streak');
    streak.hidden = n < 2;
    streak.textContent = `🔥 seria ${n} ${n === 1 ? 'dzień' : 'dni'}`;
    streak.title = `Dni z wpisem bez przerwy. Rekord: ${vm.streak.best}.`;
    $('#fab').hidden = !store.canWrite(); // also on an empty diary: adding is the point of the page
    $('#btn-refresh').hidden = store.state.mode === 'demo';
    renderBanner(vm.entries.length > 0);
  }

  // Info banners only matter once there is data; the empty state has its own buttons.
  function renderBanner(hasEntries) {
    const st = store.state;
    let kind = 'info';
    let text = '';
    let label = '';
    let action = null;
    if (st.mode === 'demo') {
      kind = 'demo';
      text = 'Przykładowe dane. Nic nie trafia na GitHuba.';
      label = 'Wróć do moich danych';
      action = leaveDemo;
    } else if (st.error) {
      kind = 'error';
      text = st.error.kind === 'network' && st.cachedAt
        ? `Brak internetu. To dane z telefonu z ${U.fmtDay(U.toKey(new Date(st.cachedAt)))}. Trening zapiszesz normalnie, wyśle się później.`
        : st.error.message;
      const inSettings = ['auth', 'forbidden', 'not-found'].includes(st.error.kind);
      label = inSettings ? 'Otwórz ustawienia' : 'Spróbuj ponownie';
      action = inSettings ? openSettings : () => refresh(true);
    } else if (!hasEntries) {
      text = '';
    } else if (st.mode === 'github' && !store.getToken()) {
      text = 'Tylko podgląd. Dodaj token w ustawieniach, żeby zapisywać.';
      label = 'Dodaj token';
      action = openSettings;
    } else if (st.mode === 'local') {
      text = 'Dane z pliku na dysku, tylko podgląd. Dodaj token w ustawieniach, żeby zapisywać.';
      label = 'Dodaj token';
      action = openSettings;
    }
    const banner = $('#banner');
    banner.hidden = !text;
    banner.className = `banner is-${kind}`;
    $('#banner-text').textContent = text;
    const btn = $('#banner-action');
    btn.textContent = label;
    btn.hidden = !action;
    btn.onclick = action;
  }

  // The top bar and the HUD line under it; the barbell in the weight card.
  function renderPlatform(vm, anim) {
    const s = vm.settings;
    const has = vm.entries.length > 0;
    $('#hello').textContent = s.name || 'Ustawienia';
    $('#avatar').textContent = (s.name || '').trim().charAt(0).toUpperCase() || '·';
    $('#btn-settings').setAttribute('aria-label', s.name ? `Ustawienia (${s.name})` : 'Ustawienia');

    const d = U.fromKey(vm.today);
    const parts = [
      `<b>${esc(WEEKDAYS_LONG[U.weekdayIndex(vm.today)])} ${d.getDate()}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}</b>`,
      `tydzień ${esc(U.fmtRange(vm.week.start, vm.week.end))}`
    ];
    const todays = vm.byDate.get(vm.today);
    const logged = todays && S.isLogged(todays); // a day with only the watch's numbers still waits for calories and mood
    if (has) parts.push(logged ? '<span class="ok">● dziś zapisane</span>' : '<span class="wait">● dzisiejszy wpis czeka</span>');
    const line = $('#today-line');
    line.innerHTML = `// ${parts.join(' · ')}`;
    line.title = has && logged ? `Dziś: ${entrySummary(todays)}` : '';

    DF.barbell.render($('#barbell'), vm.pl, anim);
    $('#barbell-caption').textContent = barbellCaption(vm);

    if (!has) $('#btn-first').onclick = () => openEntry();
    $('#coach').textContent = vm.coach;
  }

  function barbellCaption(vm) {
    const { pl, prog } = vm;
    const first = Math.abs(pl.per - 1) < 1e-9
      ? 'Każdy zrzucony kilogram to talerz na sztandze.'
      : `Każde zrzucone ${U.fmt1(pl.per)} kg to talerz na sztandze.`;
    if (prog.trend == null) return first;
    if (pl.full >= pl.count) return `${first} Wszystkie talerze założone.`;
    const toNext = Math.max(0.1, (pl.full + 1) * pl.per - Math.max(0, prog.lost));
    return `${first} Założone ${pl.full} z ${pl.count}, następny za ${U.fmt1(toNext)} kg.`;
  }

  // ---------- overview: the four cards and the tiles ----------

  // Garmin's own numbers. Once any of them shows up in the last two weeks, the app treats weight,
  // sleep and training as "comes by itself" and asks only for what a watch can't know.
  const GARMIN_KEYS = ['steps', 'restingHr', 'stress', 'bodyBatteryHigh', 'bodyBatteryLow', 'hrv', 'vo2max'];
  const hasGarmin = (e) => !!e && GARMIN_KEYS.some((k) => typeof e[k] === 'number');

  function garminActive(vm) {
    const from = U.addDays(vm.today, -13);
    return vm.entries.some((e) => e.date >= from && hasGarmin(e));
  }

  const last7 = (vm) => U.dayRange(U.addDays(vm.today, -6), vm.today);
  const numbersOf = (vm, days, key) => days.map((d) => { const e = vm.byDate.get(d); return e && typeof e[key] === 'number' ? e[key] : null; });
  const mean = (xs) => { const v = xs.filter((x) => x != null); return v.length ? v.reduce((p, c) => p + c, 0) / v.length : null; };
  const pad2 = (n) => String(n).padStart(2, '0');
  const kgText = (n) => U.fmtWeight(n).replace(/,0$/, ''); // "78" rather than "78,0" for goals
  const dayMonth = (key) => { const d = U.fromKey(key); return `${d.getDate()}.${pad2(d.getMonth() + 1)}`; };

  // The week in one sentence: trainings left, or days with an entry when there is no training goal.
  function weekTitle(vm) {
    const goal = vm.settings.weeklyTrainings;
    const done = vm.week.trainings.length;
    const left = goal - done;
    const logged = U.dayRange(vm.week.start, vm.week.end).filter((d) => vm.byDate.has(d)).length;
    if (goal === 0) return `W tym tygodniu ${logged} ${U.plural(logged, 'dzień', 'dni', 'dni')} z wpisem`;
    if (left <= 0) return 'Komplet treningów w tym tygodniu';
    if (done === 0) return `Tydzień czeka na pierwszy z ${goal} ${U.plural(goal, 'treningu', 'treningów', 'treningów')}`;
    return `${left === 1 ? 'Został' : left < 5 ? 'Zostały' : 'Zostało'} ${left} ${U.plural(left, 'trening', 'treningi', 'treningów')} do kompletu`;
  }

  // 01: how far along the goal is. One segment per plate (a kilogram, or a share of the goal),
  // lime, cyan and amber by thirds, and three numbers underneath.
  function renderProgress(vm) {
    const s = vm.settings;
    const { prog, pl } = vm;
    const has = prog.trend != null;
    $('#pg-big').innerHTML = has ? `${Math.round(prog.ratio * 100)}<small>%</small>` : '–';
    $('#pg-label').innerHTML = has ? `drogi<br>do ${esc(kgText(s.targetWeight))} kg` : 'brak<br>pomiarów wagi';

    const d = vm.planDiff;
    const chip = $('#plan-chip');
    chip.className = `pill-chip${d == null ? '' : d <= -0.1 ? ' is-good' : d >= 0.3 ? ' is-bad' : ''}`;
    const planText = d == null ? 'wykres wagi'
      : Math.abs(d) < 0.1 ? 'równo z planem' : d < 0 ? `${U.fmt1(-d)} kg przed planem` : `${U.fmt1(d)} kg za planem`;
    chip.innerHTML = `<svg aria-hidden="true"><use href="#i-target"/></svg>${esc(planText)}`;

    const n = pl.count;
    const segs = [];
    for (let i = 0; i < n; i++) {
      const third = i < n / 3 ? 'c1' : i < (2 * n) / 3 ? 'c2' : 'c3';
      const part = i === pl.full && pl.partial > 0.02;
      const state = i < pl.full ? ' is-full' : part ? ' is-part' : '';
      segs.push(`<i class="seg ${third}${state}"${part ? ` style="--p:${(pl.partial * 100).toFixed(1)}%"` : ''}></i>`);
    }
    const bar = $('#pg-bar');
    bar.innerHTML = segs.join('');
    bar.setAttribute('aria-label', `${pl.full} z ${n} odcinków drogi do celu. Jeden odcinek to ${U.fmt1(pl.per)} kg.`);
    $('#pg-scale').innerHTML =
      `<span>start ${esc(kgText(s.startWeight))}</span>` +
      `<span>teraz <b>${has ? esc(U.fmt1(prog.trend)) : '–'}</b></span>` +
      `<span>cel ${esc(kgText(s.targetWeight))} kg</span>`;

    let etaValue = '–';
    let etaLabel = 'prognoza';
    if (has && prog.trend <= s.targetWeight) {
      etaValue = '✓';
      etaLabel = 'cel osiągnięty';
    } else if (vm.eta) {
      etaValue = dayMonth(vm.eta);
      etaLabel = vm.eta > s.targetDate ? 'po terminie' : 'prognoza celu';
    }
    const stats = [
      { icon: 'i-down', c: 'lime', value: has ? U.fmt1(Math.max(0, prog.lost)) : '–', label: 'kg zrzucone' },
      { icon: 'i-target', c: 'cyan', value: has ? U.fmt1(prog.left) : '–', label: 'kg do celu' },
      { icon: 'i-weeks', c: 'amber', value: etaValue, label: etaLabel }
    ];
    $('#pg-stats').innerHTML = stats.map((x) =>
      `<button type="button" class="stat" data-detail="d-weight" style="--c:var(--${x.c})">` +
        `<span class="stat-icon"><svg aria-hidden="true"><use href="#${x.icon}"/></svg></span>` +
        `<b>${esc(x.value)}</b><span>${esc(x.label)}</span>` +
      '</button>').join('');
  }

  // 02: today. The date and the training as chips, the week in a sentence, the coach, and the two
  // fields that have to be typed: mood and calories.
  function renderToday(vm) {
    const today = vm.today;
    const s = vm.settings;
    const e = vm.byDate.get(today) || null;
    const writable = store.canWrite();

    const dateChip = `${capitalize(WEEKDAYS_LONG[U.weekdayIndex(today)])}, ${dayMonth(today)}`;
    const done = vm.week.trainings.length;
    const next = vm.next;
    const trainChip = e && S.isTraining(e) ? `dziś: ${e.training}`
      : vm.sick ? `przerwa, siłownia od ${U.fmtDay(vm.sick.back)}`
      : s.weeklyTrainings > 0 && done >= s.weeklyTrainings ? `komplet ${done}/${s.weeklyTrainings}`
        : next ? `następny: ${next.training}` : `treningi ${done}/${s.weeklyTrainings}`;
    const holiday = U.holidayName(today);
    const freeOpen = vm.free.open && !(e && e.dayType);
    $('#today-chips').innerHTML = `<span class="chip-o is-lime">${esc(dateChip)}</span><span class="chip-o is-cyan">${esc(trainChip)}</span>` +
      (holiday ? `<span class="chip-o is-red">${esc(holiday)}</span>` : '') +
      (freeOpen ? '<span class="chip-o is-amber">wolny dzień do wzięcia</span>' : '');
    $$('#q-types [data-type]').forEach((b) => b.setAttribute('aria-pressed', String(!!e && e.dayType === b.dataset.type)));
    $('#q-kcal-from').hidden = !(e && e.kcalFrom === 'fitatu');
    $('#today-title').textContent = weekTitle(vm);

    $('#quick-form').hidden = !writable;
    $('#quick-readonly').hidden = writable;
    if (!ui.quickDirty) {
      $('#q-kcal').value = e && typeof e.kcal === 'number' ? String(e.kcal) : '';
      $('#q-kcal').placeholder = `cel ${U.fmtInt(vm.target)}`;
      $('#q-weight').value = e && typeof e.weight === 'number' ? U.weightInput(e.weight) : '';
      $('#q-weight').placeholder = weightPlaceholder(today);
      pressOnly($('#q-moods'), (b) => !!e && Number(b.dataset.mood) === e.mood);
      $('#q-error').hidden = true;
    }
    updateKcalPill();
  }

  // The calorie pill fills up towards the target as you type: lime in the target, pink above it.
  function updateKcalPill() {
    if (!ui.vm) return;
    const target = ui.vm.target;
    const k = U.parseNumber($('#q-kcal').value);
    const valid = k != null && k > 0;
    const p = valid && target > 0 ? Math.min(1, k / target) : 0;
    const state = valid ? S.kcalState(k, target) : null;
    $('#kcal-pill').className = `kcal-pill${state ? ` is-${state}` : ''}${p >= 0.42 ? ' is-lit' : ''}${p >= 0.9 ? ' is-full' : ''}`;
    $('#kcal-fill').style.width = `${(p * 100).toFixed(1)}%`;
  }

  async function onQuickSave(ev) {
    ev.preventDefault();
    if (ui.busy) return;
    const today = U.todayKey();
    const existing = ui.vm.byDate.get(today) || null;
    const raw = $('#q-kcal').value.trim();
    const kcal = raw ? U.parseNumber(raw) : null;
    const pressed = $('#q-moods [aria-pressed="true"]');
    const mood = pressed ? Number(pressed.dataset.mood) : null;
    const weightRaw = $('#q-weight').value.trim();
    const weight = weightRaw ? U.parseNumber(weightRaw) : null;
    const [wLo, wHi] = store.LIMITS.weight;
    const err = $('#q-error');
    const fail = (text) => { err.hidden = false; err.textContent = text; };
    if (raw && (kcal == null || kcal < 0 || kcal > 20000)) return fail('Kalorie: liczba, np. 2450.');
    if (weightRaw && (weight == null || weight < wLo || weight > wHi)) return fail(`Waga: liczba ${wLo}–${wHi} kg, np. 84,2.`);
    if (kcal == null && mood == null && weight == null) return fail('Wpisz kalorie albo wagę, albo zaznacz samopoczucie.');
    err.hidden = true;
    const entry = Object.assign({ date: today }, existing || {});
    if (kcal != null) entry.kcal = Math.round(kcal);
    if (weight != null) entry.weight = Math.round(weight * 100) / 100;
    if (mood != null) entry.mood = mood;
    const btn = $('#q-save');
    setBusy(true, btn, 'Zapisuję…');
    try {
      const res = await store.upsertEntry(entry, existing ? Object.assign({}, existing) : null);
      setBusy(false, btn);
      ui.quickDirty = false;
      update('save', {});
      toast(res.unchanged ? 'Bez zmian' : 'Wpis zapisany');
    } catch (e) {
      setBusy(false, btn);
      fail(e.message);
    }
  }

  // "Wolny dzień" and "Coś mnie bierze": one tap saves, a second one takes it back.
  async function onDayType(b) {
    if (ui.busy) return;
    const today = U.todayKey();
    const e = ui.vm.byDate.get(today) || null;
    const type = e && e.dayType === b.dataset.type ? null : b.dataset.type;
    const { free } = ui.vm;
    setBusy(true, b, 'Zapisuję…');
    try {
      await store.setDayType(today, type);
      setBusy(false, b);
      update('save', {});
      if (type === 'free') {
        toast(today < free.next && P.inCut(today)
          ? `Wolny dzień zapisany. Według planu wypadał od ${U.fmtDay(free.next)}, więc następny za 3 tygodnie od dziś.`
          : 'Wolny dzień zapisany.');
      } else toast(type === 'sick' ? 'Zapisane. Siłownia stop na 48 h, kolejka czeka.' : 'Cofnięte.');
    } catch (err) {
      setBusy(false, b);
      toast(err.message, null, true);
    }
  }

  // 03: the last seven days as pills for one metric, the selected day's numbers underneath.
  const { STEPS_GOAL } = P;
  const METRICS = {
    kcal: {
      key: 'kcal', unit: 'kcal', fmt: (v) => U.fmtInt(v), label: 'kcal<br>średnio',
      target: (s) => s.kcalTarget, hi: (v, s) => S.kcalState(v, s.kcalTarget) === 'over'
    },
    sleep: {
      key: 'sleep', unit: 'h', fmt: (v) => U.fmt1(v), label: 'h snu<br>średnio',
      target: () => S.SLEEP_GOOD, hi: (v) => v < 6
    },
    steps: {
      key: 'steps', unit: 'kroków', fmt: (v) => U.fmtInt(v), label: 'kroków<br>średnio',
      target: () => STEPS_GOAL, hi: () => false
    },
    restingHr: {
      key: 'restingHr', unit: 'ud./min', fmt: (v) => U.fmtInt(v), label: 'ud./min<br>tętno spocz.',
      target: () => null, hi: () => false
    },
    hrv: {
      key: 'hrv', unit: 'ms', fmt: (v) => U.fmtInt(v), label: 'ms HRV<br>średnio',
      target: () => null, hi: () => false
    },
    bodyBatteryHigh: {
      key: 'bodyBatteryHigh', unit: '/100', fmt: (v) => U.fmtInt(v), label: 'Body Battery<br>maks. średnio',
      target: () => null, hi: (v) => v < 50
    },
    stress: {
      key: 'stress', unit: '/100', fmt: (v) => U.fmtInt(v), label: 'stres<br>średnio',
      target: () => null, hi: (v) => v > 50
    }
  };
  const BAR_TOP = 80; // the tallest pill takes 80% of the plot; the rest is room for the value chip
  const BAR_LOW = 14; // an empty day, and the floor of the lowest pill

  // Pill heights for the week. The scale starts at three quarters of the lowest value (or the
  // target), so a normal week isn't seven pills of the same height; the numbers are in the chip.
  function activityModel(vm) {
    const m = METRICS[ui.metric] || METRICS.kcal;
    const days = last7(vm);
    const vals = numbersOf(vm, days, m.key);
    const target = m.target(vm.settings);
    const present = vals.filter((v) => v != null);
    const top = Math.max(target ? target * 1.1 : 0, ...present) || 1;
    const low = present.length ? Math.min(...present, target || Infinity) * 0.75 : 0;
    const span = top - low || 1;
    const height = (v) => (v == null ? BAR_LOW : BAR_LOW + U.clamp((v - low) / span, 0, 1) * (BAR_TOP - BAR_LOW));
    return { m, days, vals, target, height };
  }

  function renderActivity(vm) {
    const a = activityModel(vm);
    const { m, days, vals } = a;
    $('#act-metric').value = ui.metric;
    const avg = mean(vals);
    $('#act-big').textContent = avg != null ? m.fmt(avg) : '–';
    $('#act-label').innerHTML = avg != null ? m.label : 'brak danych<br>z 7 dni';
    // Unless a day was tapped: today, or the last day that has this number.
    if (!ui.pickManual || !days.includes(ui.pick)) {
      const withValue = days.filter((d, i) => vals[i] != null);
      ui.pick = vals[6] != null || !withValue.length ? vm.today : withValue[withValue.length - 1];
    }

    const bars = days.map((key, i) => {
      const v = vals[i];
      const cls = v == null ? 'pb is-none' : m.hi(v, vm.settings) ? 'pb is-hi' : 'pb';
      const label = `${U.fmtDay(key)}: ${v == null ? 'brak' : `${m.fmt(v)} ${m.unit}`}`;
      return `<button type="button" class="${cls}" data-date="${key}" aria-pressed="${key === ui.pick}" aria-label="${esc(label)}" title="${esc(label)}" style="--i:${i}">` +
        `<i style="--h:${a.height(v).toFixed(1)}%"></i></button>`;
    }).join('');
    const tgt = a.target
      ? `<div class="pb-target" style="bottom:${a.height(a.target).toFixed(1)}%"><span>${esc(m.fmt(a.target))}</span></div>`
      : '';
    $('#act-bars').innerHTML =
      `<div class="pb-plot">${tgt}${bars}<span class="pb-tip" id="act-tip"></span></div>` +
      `<div class="pb-labels">${days.map((key) => `<span data-date="${key}">${U.WEEKDAYS[U.weekdayIndex(key)]}</span>`).join('')}</div>`;
    placePick(vm, a);
  }

  // Moves the white pill, the value chip and the day's list to ui.pick without rebuilding the bars.
  function placePick(vm, a = activityModel(vm)) {
    const i = Math.max(0, a.days.indexOf(ui.pick));
    $$('#act-bars .pb').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.date === ui.pick)));
    $$('#act-bars .pb-labels span').forEach((s) => s.classList.toggle('is-on', s.dataset.date === ui.pick));
    const v = a.vals[i];
    const tip = $('#act-tip');
    tip.textContent = v == null ? 'brak' : `${a.m.fmt(v)} ${a.m.unit}`;
    tip.style.left = `${(((i + 0.5) / 7) * 100).toFixed(2)}%`;
    tip.style.bottom = `calc(${a.height(v).toFixed(1)}% + 8px)`;
    tip.style.transform = `translateX(${i === 0 ? '-22%' : i === 6 ? '-78%' : '-50%'})`;
    renderActDay(vm);
  }

  function renderActDay(vm) {
    const key = ui.pick;
    const e = vm.byDate.get(key) || null;
    const s = vm.settings;
    const name = key === vm.today ? 'Dziś' : key === U.addDays(vm.today, -1) ? 'Wczoraj' : capitalize(WEEKDAYS_LONG[U.weekdayIndex(key)]);
    $('#act-day-title').textContent = `${name}, ${dayMonth(key)}`;
    const edit = $('#act-edit');
    edit.hidden = !store.canWrite();
    edit.querySelector('span').textContent = e ? 'Edytuj' : 'Dodaj';

    const num = (k) => (e && typeof e[k] === 'number' ? e[k] : null);
    const rows = [];
    const kcal = num('kcal');
    const target = P.kcalTarget(s, vm.entries, key);
    const free = !!e && e.dayType === 'free';
    const kState = kcal != null && !free ? S.kcalState(kcal, target) : null;
    rows.push({
      detail: 'd-kcal', name: 'Kalorie', sub: free ? 'wolny dzień' : `cel ${U.fmtInt(target)}${e && e.kcalFrom === 'fitatu' ? ' · z Fitatu' : ''}`,
      value: kcal != null ? `${U.fmtInt(kcal)} kcal` : '–',
      state: kcal == null ? 'none' : kState === 'ok' ? 'good' : kState === 'over' ? 'bad' : 'logged'
    });
    const sleep = num('sleep');
    const score = num('sleepScore');
    rows.push({
      detail: 'd-sleep', name: 'Sen',
      sub: [score != null ? `ocena ${score}/100` : `cel ${S.SLEEP_GOOD} h`, num('bodyBatteryHigh') != null ? `Body Battery ${num('bodyBatteryHigh')}` : ''].filter(Boolean).join(' · '),
      value: sleep != null ? `${U.fmtHours(sleep)} h` : score != null ? `${score}/100` : '–',
      state: sleep == null && score == null ? 'none' : sleep != null && sleep >= S.SLEEP_GOOD ? 'good' : 'logged'
    });
    const steps = num('steps');
    rows.push({
      detail: 'tab:garmin', name: 'Kroki', sub: `cel ${U.fmtInt(STEPS_GOAL)}`,
      value: steps != null ? U.fmtInt(steps) : '–', state: steps == null ? 'none' : steps >= STEPS_GOAL ? 'good' : 'logged'
    });
    const weight = num('weight');
    const avg = vm.ma.get(key);
    rows.push({
      detail: 'd-weight', name: 'Waga', sub: avg != null ? `średnia ${U.fmt1(avg)} kg` : 'pomiar rano',
      value: weight != null ? `${U.fmtWeight(weight)} kg` : '–', state: weight == null ? 'none' : 'logged'
    });
    const training = e && S.isTraining(e) ? e.training : null;
    const lines = e && Array.isArray(e.workout) ? e.workout.length : 0;
    rows.push({
      detail: 'd-train', name: 'Trening',
      sub: training ? (lines ? `${lines} ${U.plural(lines, 'ćwiczenie', 'ćwiczenia', 'ćwiczeń')}` : 'bez notatki z siłowni') : 'dzień bez treningu',
      value: training || '–', state: training ? 'good' : 'none'
    });
    const icons = { good: 'i-check2', logged: 'i-check', bad: 'i-check', none: 'i-dash' };
    $('#act-list').innerHTML = rows.map((r) =>
      `<li><button type="button" class="ck is-${r.state}" data-detail="${r.detail}">` +
        `<svg aria-hidden="true"><use href="#${icons[r.state]}"/></svg>` +
        `<span class="ck-text"><small>${esc(r.sub)}</small><b>${esc(r.name)}</b></span>` +
        `<span class="ck-val">${esc(r.value)}</span>` +
      '</button></li>').join('');
  }

  // 04: training days, newest first, three per page. A gym day shows how it went against the
  // previous time; other trainings show their note.
  const SESS_PER_PAGE = 3;

  function trainingDays(vm) {
    const gymBy = new Map(vm.gym.map((g) => [g.date, g]));
    return S.sorted(vm.entries)
      .filter((e) => S.isTraining(e) || gymBy.has(e.date))
      .reverse()
      .map((e) => ({ e, g: gymBy.get(e.date) || null }));
  }

  function sessCard({ e, g }, s) {
    const name = e.training || (g && g.training) || 'Trening';
    const n = g ? g.items.length : 0;
    const time = `${U.WEEKDAYS[U.weekdayIndex(e.date)]} ${dayMonth(e.date)}${n ? ` · ${n} ${U.plural(n, 'ćwiczenie', 'ćwiczenia', 'ćwiczeń')}` : ''}`;
    let title;
    let foot;
    if (g) {
      const compared = g.items.filter((it) => it.cmp && it.cmp.dir !== 'new').length;
      title = g.up || g.down
        ? [g.up ? `${g.up} ${U.plural(g.up, 'progres', 'progresy', 'progresów')}` : '',
          g.down ? `${g.down} ${U.plural(g.down, 'spadek', 'spadki', 'spadków')}` : ''].filter(Boolean).join(', ')
        : compared ? 'Bez zmian wobec poprzedniego razu' : 'Pierwszy zapis tych ćwiczeń';
      const best = g.items.find((it) => it.cmp && it.cmp.dir === 'up') || g.items.find((it) => it.key) || null;
      foot = best
        ? { name: best.name, sub: `${W.describe(best)}${best.cmp && best.cmp.dir === 'up' ? ' ▲' : ''}` }
        : { name: 'Notatka z siłowni', sub: g.items.length ? g.items[0].text : '' };
    } else {
      title = e.note || e.activity || 'Bez zapisanych ćwiczeń';
      foot = e.mood
        ? { name: `${S.MOODS[e.mood].emoji} ${S.MOODS[e.mood].label}`, sub: 'samopoczucie' }
        : { name: 'Szczegóły dnia', sub: 'stuknij, żeby dopisać' };
    }
    return `<button type="button" class="sess t-${trainingColor(name, s)}" data-date="${e.date}"${g ? ' data-gym="1"' : ''}>` +
      `<span class="sess-time">${esc(time)}</span>` +
      `<span class="sess-title">${esc(title)}</span>` +
      `<span class="sess-chip">${esc(name)}</span>` +
      `<span class="sess-foot"><span class="sess-av"><svg aria-hidden="true"><use href="#${g ? 'i-dumbbell' : 'i-flame'}"/></svg></span>` +
        `<span><b>${esc(foot.name)}</b><small>${esc(foot.sub)}</small></span></span>` +
      '</button>';
  }

  function ghostCard(vm) {
    const s = vm.settings;
    const next = (vm.next && vm.next.training) || s.trainings[0] || 'Trening';
    return `<button type="button" class="sess is-ghost t-${trainingColor(next, s)}" data-new="1">` +
      '<span class="sess-time">następny</span>' +
      `<span class="sess-title">${esc(next)}</span>` +
      '<span></span>' +
      '<span class="sess-foot"><span class="sess-av"><svg aria-hidden="true"><use href="#i-plus"/></svg></span>' +
        '<span><b>Zapisz trening</b><small>stuknij i klikaj serie</small></span></span>' +
      '</button>';
  }

  function renderSessionsCard(vm) {
    const list = trainingDays(vm);
    const pages = Math.max(1, Math.ceil(list.length / SESS_PER_PAGE));
    ui.sessPage = U.clamp(ui.sessPage, 0, pages - 1);
    const page = list.slice(ui.sessPage * SESS_PER_PAGE, (ui.sessPage + 1) * SESS_PER_PAGE);
    const cards = page.map((d) => sessCard(d, vm.settings));
    if (cards.length < SESS_PER_PAGE && ui.sessPage === 0) cards.unshift(ghostCard(vm));
    $('#sess-cards').innerHTML = cards.slice(0, SESS_PER_PAGE).join('');
    $('#sess-prev').disabled = ui.sessPage >= pages - 1;
    $('#sess-next').disabled = ui.sessPage === 0;
    $('#sess-label').textContent = ui.sessPage === 0 || !page.length
      ? 'Ostatnie'
      : U.fmtRange(page[page.length - 1].e.date, page[0].e.date);
  }

  // ---------- tiles ----------
  // One small card per topic: the number that matters, a state chip, a small picture of the last days.
  // Tapping a tile opens its detail card.

  function sparkline(values) {
    const pts = values.map((v, i) => [i, v]).filter(([, v]) => v != null);
    if (pts.length < 2) return '';
    const ys = pts.map(([, v]) => v);
    const lo = Math.min(...ys);
    const span = Math.max(...ys) - lo || 1;
    const w = 120;
    const h = 34;
    const n = Math.max(1, values.length - 1);
    const d = pts.map(([i, v], k) => `${k ? 'L' : 'M'}${((i / n) * w).toFixed(1)} ${(h - 4 - ((v - lo) / span) * (h - 8)).toFixed(1)}`).join('');
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}"/></svg>`;
  }

  // Seven little bars (oldest to today) against a target line; 'is-hi' marks the days that need attention.
  function miniBars(values, target, cls) {
    const max = Math.max(target || 0, ...values.filter((v) => v != null)) * 1.08 || 1;
    const bars = values.map((v) => (v == null
      ? '<i class="is-empty"></i>'
      : `<i class="${cls(v)}" style="height:${Math.max(8, (v / max) * 100).toFixed(1)}%"></i>`)).join('');
    const line = target ? `<b style="bottom:${((target / max) * 100).toFixed(1)}%"></b>` : '';
    return `<span class="bars" aria-hidden="true">${bars}${line}</span>`;
  }

  const meter = (ratio) => `<span class="meter" aria-hidden="true"><i style="width:${(U.clamp(ratio, 0, 1) * 100).toFixed(1)}%"></i></span>`;

  // t.state: 'good' | 'bad' | 'flat' | 'none' (no data yet); t.accent: lime | cyan | amber | pink | violet
  function tileInner(t) {
    const chip = t.chip ? `<span class="tile-chip is-${t.chipState || t.state}">${esc(t.chip)}</span>` : '';
    return `<span class="tile-icon"><svg aria-hidden="true"><use href="#${t.icon}"/></svg></span>` +
      `<span class="tile-label">${esc(t.label)}</span>${chip}` +
      `<span class="tile-value">${t.value}</span>` +
      `<span class="tile-sub">${esc(t.sub)}</span>` +
      (t.viz ? `<span class="tile-viz">${t.viz}</span>` : '');
  }

  function tile(t) {
    return `<button type="button" class="tile is-${t.state}${t.wide ? ' is-wide' : ''}" data-detail="${t.detail}" aria-haspopup="${t.detail.startsWith('tab:') ? 'false' : 'dialog'}" style="--c:var(--${t.accent})">` +
      tileInner(t) + '</button>';
  }

  // A tile that only shows a number (the Garmin page).
  const kpi = (t) => `<div class="tile is-static is-${t.state}" style="--c:var(--${t.accent})">${tileInner(t)}</div>`;

  const STRESS_LEVEL = (v) => (v < 26 ? 'spokój' : v < 51 ? 'niski' : v < 76 ? 'średni' : 'wysoki');

  function renderTiles(vm) {
    const s = vm.settings;
    const days = last7(vm);
    const tiles = [];

    // Calories: 7-day average against the target
    const k = vm.kcal;
    const kState = k ? S.kcalState(k.avg, s.kcalTarget) : null;
    tiles.push({
      detail: 'd-kcal', icon: 'i-flame', accent: 'amber', label: 'Kalorie · 7 dni',
      state: !k ? 'none' : kState === 'over' ? 'bad' : kState === 'ok' ? 'good' : 'flat',
      chip: !k ? '' : kState === 'over' ? 'ponad cel' : kState === 'ok' ? 'w celu' : 'poniżej celu',
      value: k ? `${U.fmtInt(k.avg)}<small>kcal</small>` : '–',
      viz: k ? miniBars(numbersOf(vm, days, 'kcal'), s.kcalTarget, (v) => (S.kcalState(v, s.kcalTarget) === 'over' ? 'is-hi' : '')) : '',
      sub: k ? `w celu ${k.ok} z ${k.logged} ${k.logged === 1 ? 'dnia' : 'dni'}, cel ${U.fmtInt(s.kcalTarget)}` : 'brak kalorii z 7 dni'
    });

    // Sleep: hours against 7 h, with the score
    const sl = vm.sleep;
    const hours = sl && sl.hours != null ? sl.hours : null;
    tiles.push({
      detail: 'd-sleep', icon: 'i-moon', accent: 'cyan', label: 'Sen · 7 dni',
      state: hours == null ? 'none' : hours >= S.SLEEP_GOOD ? 'good' : hours < 6.5 ? 'bad' : 'flat',
      chip: hours == null ? '' : hours >= S.SLEEP_GOOD ? '7 h i więcej' : 'poniżej 7 h',
      value: hours != null ? `${U.fmt1(hours)}<small>h</small>` : '–',
      viz: hours != null ? miniBars(numbersOf(vm, days, 'sleep'), S.SLEEP_GOOD, (v) => (v < S.SLEEP_GOOD ? 'is-hi' : '')) : '',
      sub: !sl ? 'brak snu z 7 dni' : sl.score != null ? `ocena snu ${U.fmtInt(sl.score)}/100` : 'bez oceny snu'
    });

    // Steps: 7-day average against the goal
    const steps = numbersOf(vm, days, 'steps');
    const stepsAvg = mean(steps);
    const stepsOk = steps.filter((v) => v != null && v >= STEPS_GOAL).length;
    tiles.push({
      detail: 'tab:garmin', icon: 'i-steps', accent: 'lime', label: 'Kroki · 7 dni',
      state: stepsAvg == null ? 'none' : stepsAvg >= STEPS_GOAL ? 'good' : 'flat',
      chip: stepsAvg == null ? '' : stepsAvg >= STEPS_GOAL ? 'ponad cel' : `cel ${U.fmtInt(STEPS_GOAL)}`,
      value: stepsAvg != null ? U.fmtInt(stepsAvg) : '–',
      viz: stepsAvg != null ? miniBars(steps, STEPS_GOAL, () => '') : '',
      sub: stepsAvg != null ? `cel osiągnięty ${stepsOk} z ${steps.filter((v) => v != null).length} dni` : 'przyjdą z Garmina'
    });

    // Recovery: last night's HRV, resting heart rate
    const lastG = S.sorted(vm.entries).filter((e) => typeof e.hrv === 'number' || typeof e.restingHr === 'number').pop() || null;
    const recParts = [];
    if (lastG && typeof lastG.restingHr === 'number') recParts.push(`tętno spocz. ${lastG.restingHr}`);
    const hrAvg = mean(numbersOf(vm, days, 'restingHr'));
    if (hrAvg != null) recParts.push(`średnio ${U.fmtInt(hrAvg)}`);
    const hrvGood = lastG && lastG.hrvStatus === 'balanced';
    const hrvBad = lastG && (lastG.hrvStatus === 'low' || lastG.hrvStatus === 'poor');
    tiles.push({
      detail: 'tab:garmin', icon: 'i-heart', accent: 'pink', label: 'Regeneracja',
      state: !lastG ? 'none' : hrvBad ? 'bad' : hrvGood ? 'good' : 'flat',
      chip: lastG && lastG.hrvStatus ? `HRV ${HRV_LABELS[lastG.hrvStatus] || lastG.hrvStatus}` : '',
      value: !lastG ? '–' : typeof lastG.hrv === 'number' ? `${lastG.hrv}<small>ms HRV</small>` : `${lastG.restingHr}<small>ud./min</small>`,
      viz: lastG ? sparkline(numbersOf(vm, U.dayRange(U.addDays(vm.today, -13), vm.today), typeof lastG.hrv === 'number' ? 'hrv' : 'restingHr')) : '',
      sub: !lastG ? 'przyjdzie z Garmina' : [U.fmtRelative(lastG.date, vm.today), ...recParts].join(', ')
    });

    // Body Battery and stress: 7-day averages
    const bbHi = mean(numbersOf(vm, days, 'bodyBatteryHigh'));
    const bbLo = mean(numbersOf(vm, days, 'bodyBatteryLow'));
    const stress = mean(numbersOf(vm, days, 'stress'));
    tiles.push({
      detail: 'tab:garmin', icon: 'i-battery', accent: 'cyan', label: 'Body Battery',
      state: bbHi == null ? 'none' : bbHi >= 75 ? 'good' : bbHi < 50 ? 'bad' : 'flat',
      chip: stress != null ? `stres ${STRESS_LEVEL(stress)}` : '',
      chipState: stress == null ? 'flat' : stress > 50 ? 'bad' : stress < 26 ? 'good' : 'flat',
      value: bbHi != null ? `${U.fmtInt(bbHi)}<small>/ ${bbLo != null ? U.fmtInt(bbLo) : '–'}</small>` : '–',
      viz: bbHi != null ? meter(bbHi / 100) : '',
      sub: bbHi != null ? `maks. / min. dnia${stress != null ? `, stres ${U.fmtInt(stress)}` : ''}` : 'przyjdzie z Garmina'
    });

    // Weight: 7-day average, pace and the plan
    const trendLine = U.dayRange(U.addDays(vm.today, -27), vm.today).map((d) => (vm.ma.has(d) ? vm.ma.get(d) : null));
    const perWeek = vm.slopeDay != null ? vm.slopeDay * 7 : null;
    const d = vm.planDiff;
    tiles.push({
      detail: 'd-weight', icon: 'i-scale', accent: 'lime', label: 'Waga · 7 dni',
      state: d == null ? 'none' : d <= -0.1 ? 'good' : d >= 0.3 ? 'bad' : 'flat',
      chip: d == null ? '' : Math.abs(d) < 0.1 ? 'z planem' : d < 0 ? `${U.fmt1(-d)} przed planem` : `${U.fmt1(d)} za planem`,
      value: vm.prog.trend != null ? `${U.fmt1(vm.prog.trend)}<small>kg</small>` : '–',
      viz: sparkline(trendLine),
      sub: perWeek != null ? `${U.signed(perWeek)} kg na tydzień` : 'za mało pomiarów na tempo'
    });

    // Trainings this week
    const done = vm.week.trainings;
    const slotsCount = Math.max(s.weeklyTrainings, done.length);
    const slots = Array.from({ length: slotsCount }, (_, i) => (done[i]
      ? `<i class="slot t-${trainingColor(done[i].training, s)}"></i>`
      : '<i class="slot is-open"></i>')).join('');
    const left = s.weeklyTrainings - done.length;
    tiles.push({
      detail: 'd-train', icon: 'i-dumbbell', accent: 'amber', label: 'Treningi',
      state: s.weeklyTrainings > 0 && left <= 0 ? 'good' : 'flat',
      chip: s.weeklyTrainings === 0 ? '' : left > 0 ? `jeszcze ${left}` : 'komplet',
      value: `${done.length}<small>/${s.weeklyTrainings}</small>`,
      viz: `<span class="slots" aria-hidden="true">${slots}</span>`,
      sub: done.length ? done.map((x) => x.training).join(', ') : 'jeszcze bez treningu'
    });

    // Mood: the week as faces
    const m = vm.mood;
    const faces = days.map((key) => { const e = vm.byDate.get(key); return e && e.mood ? `<span>${S.MOODS[e.mood].emoji}</span>` : '<i class="gap"></i>'; }).join('');
    tiles.push({
      detail: 'd-mood', icon: 'i-smile', accent: 'violet', label: 'Samopoczucie',
      state: !m ? 'none' : m.avg <= 2.5 ? 'bad' : m.avg >= 4 ? 'good' : 'flat',
      chip: '',
      value: m ? `<span class="emoji" aria-hidden="true">${S.MOODS[U.clamp(Math.round(m.avg), 1, 5)].emoji}</span>${U.fmt1(m.avg)}` : '–',
      viz: `<span class="faces emoji" aria-hidden="true">${faces}</span>`,
      sub: m ? `z ${m.count} ${U.plural(m.count, 'oceny', 'ocen', 'ocen')}` : 'brak ocen z 7 dni'
    });

    // What goes with what
    const strong = vm.insights.filter((it) => it.strong);
    const ready = vm.insights.filter((it) => it.ready);
    tiles.push({
      detail: 'd-insights', icon: 'i-insight', accent: 'cyan', label: 'Zależności w danych', wide: true,
      state: strong.length ? 'good' : 'flat', chip: strong.length ? 'jest wniosek' : '',
      value: `${strong.length}<small>/${vm.insights.length}</small>`,
      viz: '',
      sub: strong.length ? strong[0].title : ready.length ? 'bez wyraźnych różnic' : 'zbieram dane'
    });

    // Badges
    const on = vm.badges.filter((x) => x.unlocked).length;
    const next = vm.badges.find((x) => !x.unlocked);
    tiles.push({
      detail: 'd-badges', icon: 'i-medal', accent: 'lime', label: 'Odznaki', wide: true,
      state: 'flat', chip: '',
      value: `${on}<small>/${vm.badges.length}</small>`,
      viz: meter(on / Math.max(1, vm.badges.length)),
      sub: next ? `następna: ${next.title}` : 'wszystkie zdobyte'
    });

    $('#tiles').innerHTML = tiles.map(tile).join('');
  }

  // ---------- the Garmin page ----------

  const G_RANGE_KEY = 'dziennik-formy.grange';

  // Change against the previous period of the same length; `better` says which direction is good.
  function change(now, before, better, fmt, pct) {
    if (now == null || before == null) return null;
    const diff = pct ? (before ? ((now - before) / before) * 100 : null) : now - before;
    if (diff == null) return null;
    if (Math.abs(diff) < (pct ? 2 : 0.5)) return { text: 'bez zmian', state: 'flat' };
    return {
      text: `${diff > 0 ? '▲' : '▼'} ${pct ? `${U.fmtInt(Math.abs(diff))}%` : fmt(Math.abs(diff))}`,
      state: (diff > 0) === (better === 'up') ? 'good' : 'bad'
    };
  }

  function renderGarminPage(vm) {
    const range = ui.gRange;
    const days = U.dayRange(U.addDays(vm.today, -(range - 1)), vm.today);
    const prev = U.dayRange(U.addDays(vm.today, -(2 * range - 1)), U.addDays(vm.today, -range));
    const avg = (list, key) => mean(numbersOf(vm, list, key));
    const vals = (key) => numbersOf(vm, days, key);
    $$('#g-range button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.range) === range)));

    const withData = days.filter((d) => hasGarmin(vm.byDate.get(d))).length;
    const last = S.sorted(vm.entries).filter(hasGarmin).pop() || null;
    $('#g-sync').innerHTML = last
      ? `// ostatnie dane z zegarka: <b>${esc(U.fmtRelative(last.date, vm.today))}</b> · ${withData} z ${range} dni z danymi · ▲▼ zmiana wobec poprzednich ${range} dni`
      : '// zegarek jeszcze nic nie przysłał';

    const kpis = [];
    const stepsNow = avg(days, 'steps');
    const stepsCh = change(stepsNow, avg(prev, 'steps'), 'up', U.fmtInt, true);
    const stepVals = vals('steps');
    kpis.push({
      icon: 'i-steps', accent: 'lime', label: 'Kroki dziennie',
      state: stepsNow == null ? 'none' : stepsNow >= STEPS_GOAL ? 'good' : 'flat',
      chip: stepsCh ? stepsCh.text : '', chipState: stepsCh && stepsCh.state,
      value: stepsNow != null ? U.fmtInt(stepsNow) : '–',
      viz: sparkline(stepVals),
      sub: stepsNow != null ? `cel ${U.fmtInt(STEPS_GOAL)}: ${stepVals.filter((v) => v != null && v >= STEPS_GOAL).length} z ${stepVals.filter((v) => v != null).length} dni` : 'brak kroków'
    });
    const sleepNow = avg(days, 'sleep');
    const sleepCh = change(sleepNow, avg(prev, 'sleep'), 'up', (x) => `${U.fmtHours(x)} h`);
    const scoreNow = avg(days, 'sleepScore');
    kpis.push({
      icon: 'i-moon', accent: 'cyan', label: 'Sen',
      state: sleepNow == null ? 'none' : sleepNow >= S.SLEEP_GOOD ? 'good' : sleepNow < 6.5 ? 'bad' : 'flat',
      chip: sleepCh ? sleepCh.text : '', chipState: sleepCh && sleepCh.state,
      value: sleepNow != null ? `${U.fmt1(sleepNow)}<small>h</small>` : '–',
      viz: sparkline(vals('sleep')),
      sub: scoreNow != null ? `ocena snu średnio ${U.fmtInt(scoreNow)}/100` : 'bez oceny snu'
    });
    const hrNow = avg(days, 'restingHr');
    const hrCh = change(hrNow, avg(prev, 'restingHr'), 'down', (x) => U.fmtInt(x));
    const hrVals = vals('restingHr').filter((v) => v != null);
    kpis.push({
      icon: 'i-heart', accent: 'pink', label: 'Tętno spocz.',
      state: hrNow == null ? 'none' : hrCh ? hrCh.state : 'flat',
      chip: hrCh ? hrCh.text : '', chipState: hrCh && hrCh.state,
      value: hrNow != null ? `${U.fmtInt(hrNow)}<small>ud./min</small>` : '–',
      viz: sparkline(vals('restingHr')),
      sub: hrVals.length ? `najniżej ${Math.min(...hrVals)}, najwyżej ${Math.max(...hrVals)}` : 'brak tętna'
    });
    const hrvNow = avg(days, 'hrv');
    const hrvCh = change(hrvNow, avg(prev, 'hrv'), 'up', (x) => U.fmtInt(x));
    const lastHrv = S.sorted(vm.entries).filter((e) => e.hrvStatus).pop();
    kpis.push({
      icon: 'i-insight', accent: 'violet', label: 'HRV nocą',
      state: hrvNow == null ? 'none' : hrvCh ? hrvCh.state : 'flat',
      chip: hrvCh ? hrvCh.text : '', chipState: hrvCh && hrvCh.state,
      value: hrvNow != null ? `${U.fmtInt(hrvNow)}<small>ms</small>` : '–',
      viz: sparkline(vals('hrv')),
      sub: lastHrv ? `ostatni status: ${HRV_LABELS[lastHrv.hrvStatus]}` : 'bez statusu HRV'
    });
    const bbHi = avg(days, 'bodyBatteryHigh');
    const bbLo = avg(days, 'bodyBatteryLow');
    const bbCh = change(bbHi, avg(prev, 'bodyBatteryHigh'), 'up', (x) => U.fmtInt(x));
    kpis.push({
      icon: 'i-battery', accent: 'cyan', label: 'Body Battery',
      state: bbHi == null ? 'none' : bbHi >= 75 ? 'good' : bbHi < 50 ? 'bad' : 'flat',
      chip: bbCh ? bbCh.text : '', chipState: bbCh && bbCh.state,
      value: bbHi != null ? `${U.fmtInt(bbHi)}<small>/ ${bbLo != null ? U.fmtInt(bbLo) : '–'}</small>` : '–',
      viz: bbHi != null ? meter(bbHi / 100) : '',
      sub: 'średnie maksimum i minimum dnia'
    });
    const stressNow = avg(days, 'stress');
    const stressCh = change(stressNow, avg(prev, 'stress'), 'down', (x) => U.fmtInt(x));
    kpis.push({
      icon: 'i-bolt', accent: 'amber', label: 'Stres',
      state: stressNow == null ? 'none' : stressNow > 50 ? 'bad' : stressNow < 26 ? 'good' : 'flat',
      chip: stressCh ? stressCh.text : '', chipState: stressCh && stressCh.state,
      value: stressNow != null ? `${U.fmtInt(stressNow)}<small>/100</small>` : '–',
      viz: sparkline(vals('stress')),
      sub: stressNow != null ? `poziom: ${STRESS_LEVEL(stressNow)}` : 'brak stresu'
    });
    const acts = days.filter((day) => { const e = vm.byDate.get(day); return e && e.activity; }).reverse();
    kpis.push({
      icon: 'i-flame', accent: 'amber', label: 'Aktywności z zegarka',
      state: acts.length ? 'good' : 'none', chip: '',
      value: `${acts.length}`,
      viz: '',
      sub: acts.length ? `${U.plural(acts.length, 'dzień', 'dni', 'dni')} z treningiem nagranym w zegarku` : 'nic nie nagrane w tym okresie'
    });
    const vo2 = S.sorted(vm.entries).filter((e) => typeof e.vo2max === 'number').pop();
    kpis.push(vo2
      ? { icon: 'i-heart', accent: 'lime', label: 'VO2max', state: 'flat', chip: '', value: U.fmt1(vo2.vo2max), viz: '', sub: `pomiar ${U.fmtRelative(vo2.date, vm.today)}` }
      : { icon: 'i-watch', accent: 'lime', label: 'Dni z danymi', state: withData ? 'flat' : 'none', chip: '', value: `${withData}<small>/${range}</small>`, viz: meter(withData / range), sub: 'dni, w które zegarek coś przysłał' });
    $('#g-kpis').innerHTML = kpis.map(kpi).join('');

    const note = (id, v, text) => { $(id).textContent = v != null ? text : ''; };
    note('#g-steps-note', stepsNow, `średnio ${U.fmtInt(stepsNow || 0)}`);
    note('#g-sleep-note', sleepNow, `średnio ${U.fmtHours(sleepNow || 0)} h`);
    note('#g-heart-note', hrvNow != null ? hrvNow : hrNow, [hrvNow != null ? `HRV ${U.fmtInt(hrvNow)} ms` : '', hrNow != null ? `tętno ${U.fmtInt(hrNow)}` : ''].filter(Boolean).join(' · '));
    note('#g-battery-note', bbHi, `maks. ${U.fmtInt(bbHi || 0)} · stres ${stressNow != null ? U.fmtInt(stressNow) : '–'}`);

    $('#g-acts-note').textContent = `ostatnie ${range} dni`;
    $('#g-acts').innerHTML = acts.length
      ? acts.slice(0, 14).map((day) => {
        const e = vm.byDate.get(day);
        const parts = String(e.activity).split(/;\s*/).filter(Boolean);
        return `<li><span class="g-act-day">${esc(U.fmtDay(day))}</span><span class="g-act-items">${parts.map((x) => `<span class="g-act">${esc(x)}</span>`).join('')}</span></li>`;
      }).join('')
      : '<li class="g-act-empty">Brak aktywności nagranych zegarkiem w tym okresie. Rower, bieg czy siłownia nagrane w zegarku pojawią się tutaj same.</li>';

    renderGarminDay(vm);
    renderGarminDetail(vm);
  }

  function drawGarminCharts(vm) {
    if (!vm || document.body.dataset.tab !== 'garmin' || !vm.entries.length || !DF.charts.setup()) return;
    DF.charts.steps($('#g-chart-steps'), vm, ui.gRange, STEPS_GOAL);
    DF.charts.sleepScored($('#g-chart-sleep'), vm, ui.gRange);
    DF.charts.heart($('#g-chart-heart'), vm, ui.gRange);
    DF.charts.battery($('#g-chart-battery'), vm, ui.gRange);
  }

  // The Garmin page's table: the last 14 days, newest first.
  function renderGarminDetail(vm) {
    const days = U.dayRange(U.addDays(vm.today, -13), vm.today).reverse();
    const cell = (v) => (v == null || v === '' ? '<td class="is-none">–</td>' : `<td>${esc(String(v))}</td>`);
    const rows = days.map((key) => {
      const e = vm.byDate.get(key) || {};
      const num = (k, fmt = (x) => x) => (typeof e[k] === 'number' ? fmt(e[k]) : null);
      const bb = typeof e.bodyBatteryHigh === 'number' || typeof e.bodyBatteryLow === 'number'
        ? `${typeof e.bodyBatteryHigh === 'number' ? e.bodyBatteryHigh : '–'} → ${typeof e.bodyBatteryLow === 'number' ? e.bodyBatteryLow : '–'}` : null;
      return `<tr><th scope="row">${esc(U.fmtDay(key))}</th>${cell(num('sleep', (x) => `${U.fmtHours(x)} h`))}${cell(num('sleepScore'))}` +
        `${cell(num('steps', U.fmtInt))}${cell(num('restingHr'))}${cell(num('hrv'))}${cell(num('stress'))}${cell(bb)}</tr>`;
    }).join('');
    $('#garmin-table').innerHTML =
      '<thead><tr><th scope="col">Dzień</th><th scope="col">Sen</th><th scope="col">Ocena</th><th scope="col">Kroki</th>' +
      '<th scope="col">Tętno</th><th scope="col">HRV</th><th scope="col">Stres</th><th scope="col">Body Battery</th></tr></thead>' +
      `<tbody>${rows}</tbody>`;
    $('#garmin-caption').textContent = garminActive(vm)
      ? 'Sen, ocena snu i waga trafiają też do wpisu dnia, chyba że wpisałeś je ręcznie: ręczne zawsze wygrywa.'
      : 'Brak danych z zegarka z ostatnich dwóch tygodni.';
  }

  // The mood card: the last 14 days, newest first.
  function renderMoodDetail(vm) {
    const days = U.dayRange(U.addDays(vm.today, -13), vm.today).reverse();
    $('#mood-days').innerHTML = days.map((key) => {
      const e = vm.byDate.get(key);
      const m = e && e.mood ? S.MOODS[e.mood] : null;
      return `<li class="${m ? `is-m${e.mood}` : 'is-none'}"><span class="md-day">${esc(U.fmtShort(key))}</span>` +
        `<span class="md-emoji" aria-hidden="true">${m ? m.emoji : ''}</span><span class="md-label">${m ? esc(m.label) : 'brak oceny'}</span></li>`;
    }).join('');
    const avg = (keys) => {
      const xs = keys.map((key) => vm.byDate.get(key)).filter((e) => e && e.mood).map((e) => e.mood);
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
    };
    const now = avg(days.slice(0, 7));
    const before = avg(days.slice(7));
    $('#mood-note').textContent = 'ostatnie 14 dni';
    $('#mood-caption').textContent = now == null
      ? 'Brak ocen z ostatniego tygodnia.'
      : `Średnia z 7 dni: ${U.fmt1(now)}${before != null ? `, tydzień wcześniej: ${U.fmt1(before)}` : ''}.`;
  }

  // ---------- Garmin: one day, picked on a month calendar ----------

  const { monthStart } = U;

  // Today when the watch already sent it, otherwise the last day it did.
  function garminDefaultDay(vm) {
    if (hasGarmin(vm.byDate.get(vm.today))) return vm.today;
    const last = S.sorted(vm.entries).filter((e) => e.date <= vm.today && hasGarmin(e)).pop();
    return last ? last.date : vm.today;
  }

  function renderGarminDay(vm) {
    if (!ui.gDay || ui.gDay > vm.today) {
      ui.gDay = garminDefaultDay(vm);
      ui.gMonth = monthStart(ui.gDay);
    }
    if (!ui.gMonth) ui.gMonth = monthStart(ui.gDay);
    const first = ui.gMonth;
    const firstEntry = S.sorted(vm.entries)[0];
    $('#g-cal-title').textContent = U.monthTitle(first);
    $('#g-cal-next').disabled = first >= monthStart(vm.today);
    $('#g-cal-prev').disabled = !!firstEntry && first <= monthStart(firstEntry.date);

    $('#g-cal').innerHTML = DF.datepicker.grid(first, (key) => {
      const e = vm.byDate.get(key);
      const g = hasGarmin(e);
      return {
        cls: g ? 'has-g' : '', pressed: key === ui.gDay, disabled: key > vm.today,
        label: [g ? 'dane z zegarka' : '', e && S.isTraining(e) ? e.training : ''].filter(Boolean).join(', '),
        inner: g ? '<i class="g-cal-dot" aria-hidden="true"></i>' : ''
      };
    });
    $('#g-cal-today').setAttribute('aria-pressed', String(ui.gDay === vm.today));
    renderGarminDayView(vm, ui.gDay);
  }

  function renderGarminDayView(vm, key) {
    const e = vm.byDate.get(key) || {};
    const num = (k) => (typeof e[k] === 'number' ? e[k] : null);
    // The 30 days before this one, as a yardstick for each number.
    const before = U.dayRange(U.addDays(key, -30), U.addDays(key, -1));
    const usual = (k) => mean(numbersOf(vm, before, k));
    const vs = (k, v, fmt, better) => {
      const u = usual(k);
      if (v == null || u == null) return '';
      const diff = v - u;
      if (Math.abs(diff) < 0.5) return `<span class="g-vs">jak zwykle (${fmt(u)})</span>`;
      const good = better === 'up' ? diff > 0 : diff < 0;
      return `<span class="g-vs is-${good ? 'good' : 'bad'}">${diff > 0 ? '▲' : '▼'} ${fmt(Math.abs(diff))} wobec śr. 30 dni</span>`;
    };
    const stat = (icon, accent, label, value, sub, extra = '') =>
      `<div class="g-stat is-${accent}"><p class="g-stat-label"><svg aria-hidden="true"><use href="#${icon}"/></svg>${label}</p>` +
      `<p class="g-stat-value">${value}</p>${sub ? `<p class="g-stat-sub">${sub}</p>` : ''}${extra}</div>`;

    const stats = [];
    const sleep = num('sleep');
    const score = num('sleepScore');
    if (sleep != null || score != null) {
      stats.push(stat('i-moon', 'cyan', 'Sen', sleep != null ? `${U.fmtHours(sleep)}<small>h</small>` : '–',
        score != null ? `ocena ${score}/100` : '', vs('sleep', sleep, (x) => `${U.fmtHours(Math.round(x * 10) / 10)} h`, 'up')));
    }
    const steps = num('steps');
    if (steps != null) {
      stats.push(stat('i-steps', 'lime', 'Kroki', U.fmtInt(steps),
        steps >= STEPS_GOAL ? 'cel osiągnięty' : `${Math.round((steps / STEPS_GOAL) * 100)}% celu ${U.fmtInt(STEPS_GOAL)}`,
        meter(Math.min(1, steps / STEPS_GOAL)) + vs('steps', steps, U.fmtInt, 'up')));
    }
    const hr = num('restingHr');
    if (hr != null) stats.push(stat('i-heart', 'pink', 'Tętno spocz.', `${hr}<small>ud./min</small>`, '', vs('restingHr', hr, U.fmtInt, 'down')));
    const hrv = num('hrv');
    if (hrv != null || e.hrvStatus) {
      stats.push(stat('i-insight', 'violet', 'HRV nocą', hrv != null ? `${hrv}<small>ms</small>` : '–',
        e.hrvStatus ? `status: ${HRV_LABELS[e.hrvStatus] || e.hrvStatus}` : '', vs('hrv', hrv, U.fmtInt, 'up')));
    }
    const bbHi = num('bodyBatteryHigh');
    const bbLo = num('bodyBatteryLow');
    if (bbHi != null || bbLo != null) {
      stats.push(stat('i-battery', 'cyan', 'Body Battery', `${bbHi != null ? bbHi : '–'}<small>→ ${bbLo != null ? bbLo : '–'}</small>`,
        'najwyżej → najniżej', (bbHi != null ? meter(bbHi / 100) : '') + vs('bodyBatteryHigh', bbHi, U.fmtInt, 'up')));
    }
    const stress = num('stress');
    if (stress != null) stats.push(stat('i-bolt', 'amber', 'Stres', `${stress}<small>/100</small>`, `poziom: ${STRESS_LEVEL(stress)}`, vs('stress', stress, U.fmtInt, 'down')));
    const vo2 = num('vo2max');
    if (vo2 != null) stats.push(stat('i-heart', 'lime', 'VO2max', U.fmt1(vo2), ''));

    const acts = e.activity ? String(e.activity).split(/;\s*/).filter(Boolean) : [];
    const journal = [];
    if (typeof e.weight === 'number') journal.push(`<span class="chip-o is-lime">${U.fmtWeight(e.weight)} kg</span>`);
    if (typeof e.kcal === 'number') journal.push(`<span class="chip-o is-amber">${U.fmtInt(e.kcal)} kcal</span>`);
    if (S.hasMacros(e)) journal.push(`<span class="chip-o">${esc(macroLine(e))}</span>`);
    if (S.isTraining(e)) journal.push(`<span class="chip-o is-cyan">${esc(e.training)}</span>`);
    if (Array.isArray(e.workout) && e.workout.length) {
      const n = e.workout.length;
      journal.push(`<span class="chip-o">${n} ${U.plural(n, 'ćwiczenie', 'ćwiczenia', 'ćwiczeń')}</span>`);
    }
    if (e.mood) journal.push(`<span class="chip-o">${S.MOODS[e.mood].emoji} ${esc(S.MOODS[e.mood].label)}</span>`);

    const rel = U.diffDays(key, vm.today);
    const when = rel === 0 ? 'dziś' : rel === 1 ? 'wczoraj' : `${rel} dni temu`;
    const writable = store.canWrite();
    $('#g-dayview').innerHTML =
      `<div class="card-head"><div><p class="eyebrow">// ${esc(when)}</p>` +
      `<h3 id="h-g-day">${esc(capitalize(WEEKDAYS_LONG[U.weekdayIndex(key)]))}, ${esc(U.fmtLong(key))}</h3></div>` +
      (writable ? `<button type="button" class="link" data-edit-day="${key}"><svg aria-hidden="true"><use href="#i-edit"/></svg>Edytuj dzień</button>` : '') +
      '</div>' +
      (stats.length
        ? `<div class="g-stats">${stats.join('')}</div>`
        : '<p class="g-day-empty">Zegarek nic nie przysłał z tego dnia. Wybierz w kalendarzu dzień z kropką.</p>') +
      (acts.length ? `<div class="g-day-row"><p class="g-day-label">Aktywności</p><div>${acts.map((x) => `<span class="g-act">${esc(x)}</span>`).join('')}</div></div>` : '') +
      (journal.length || e.note
        ? `<div class="g-day-row"><p class="g-day-label">Z dziennika</p><div class="g-day-chips">${journal.join('')}</div>` +
          `${e.note ? `<p class="g-day-note">„${esc(e.note)}”</p>` : ''}</div>`
        : '');
  }

  // ---------- gym ----------

  const DIR_MARK = { up: '▲', down: '▼', same: '=', new: 'nowe' };

  function cmpBadge(cmp) {
    if (!cmp) return '';
    return `<span class="cmp is-${cmp.dir}" title="${esc(cmp.text)}">${cmp.dir === 'new' ? 'nowe' : `${DIR_MARK[cmp.dir]} ${esc(cmp.dir === 'same' ? '' : cmp.text)}`.trim()}</span>`;
  }

  // The trend of an exercise's e1RM: three last sessions against the three before (W.trend). Without
  // a weight there is no e1RM, so the plain comparison stays.
  function trendBadge(ex) {
    const t = ex.trend;
    if (!t) return cmpBadge(ex.count > 1 ? ex.cmp : null);
    if (t.dir === 'few') return `<span class="cmp is-same" title="Strzałka pojawi się po 4 treningach z tego okresu">${t.n} z 4</span>`;
    const pct = `${t.pct > 0 ? '+' : t.pct < 0 ? U.MINUS : ''}${U.fmt1(Math.abs(t.pct * 100))}%`;
    if (t.dir === 'same') return '<span class="cmp is-same" title="e1RM: zmiana poniżej 3%, czyli w granicach zwykłych wahań">= stoi</span>';
    return `<span class="cmp is-${t.dir}" title="e1RM: średnia z 3 ostatnich treningów wobec wcześniejszych">${DIR_MARK[t.dir]} ${pct}</span>`;
  }

  // "Pull up 20 - 2x6, 1x5" with the name in bold.
  function exLine(it) {
    if (!it.key) return `<span class="ex-raw">${esc(it.text)}</span>`;
    const rest = `${it.kg == null ? 'bez obciążenia · ' : ''}${W.describe(it)}${it.mark ? ' (!)' : ''}${it.remark ? ` (${it.remark})` : ''}`;
    return `<b>${esc(it.name)}</b><span>${esc(rest)}</span>`;
  }

  function renderGym(vm) {
    const s = vm.settings;
    const has = vm.gym.length > 0;
    $('#gym-empty').hidden = has;
    $('#gym-cols').hidden = !has;
    if (!has) return;
    renderLowerB(vm);

    const list = vm.gym.slice().reverse();
    $('#sessions').innerHTML = list.slice(0, ui.sessionLimit).map((g) => {
      const counts = [g.up ? `<span class="cmp is-up">▲ ${g.up}</span>` : '', g.down ? `<span class="cmp is-down">▼ ${g.down}</span>` : ''].join('');
      return `<li><button type="button" class="session" data-date="${g.date}" title="Edytuj trening">` +
        '<span class="session-head">' +
          `<span class="session-date"><b>${U.fromKey(g.date).getDate()}.${String(U.fromKey(g.date).getMonth() + 1).padStart(2, '0')}</b><small>${U.WEEKDAYS[U.weekdayIndex(g.date)]}</small></span>` +
          `<span class="session-name">${g.training ? `<i class="dot t-${trainingColor(g.training, s)}"></i>${esc(g.training)}` : 'Trening'}${g.gym ? `<small>${esc(g.gym)}</small>` : ''}</span>` +
          `<span class="session-counts">${counts}</span>` +
        '</span>' +
        `<ul class="session-items">${g.items.map((it) => `<li>${exLine(it)}${cmpBadge(it.cmp)}</li>`).join('')}</ul>` +
        '</button></li>';
    }).join('');
    $('#btn-sessions-more').hidden = list.length <= ui.sessionLimit;

    // Newest first; exercises not done for EX_RECENT_DAYS hide behind a button (years of notes = hundreds of names).
    const ordered = W.byRecent(vm.gym, vm.exercises);
    const since = U.addDays(vm.gym[vm.gym.length - 1].date, -EX_RECENT_DAYS);
    const recent = ordered.filter((ex) => ex.last.date >= since);
    const older = ordered.length - recent.length;
    const more = $('#btn-ex-more');
    more.hidden = older === 0;
    more.textContent = ui.exAll ? 'Tylko ostatnie 6 tygodni' : `Pokaż starsze ćwiczenia (${older})`;
    $('#ex-list').innerHTML = (ui.exAll ? ordered : recent).map((ex) => {
      const last = ex.last;
      const lastText = W.describe(last);
      const best = [last.e1rm != null ? `e1RM ${U.fmt1(last.e1rm)} kg` : '', ex.best.kg != null ? `rekord ${W.fmtKg(ex.best.kg)} kg` : `rekord ${W.total(ex.best.reps)} powt.`].filter(Boolean).join(', ');
      return `<li><button type="button" class="ex-row" data-key="${esc(ex.key)}">` +
        `<span class="ex-name">${esc(ex.name)}</span>` +
        `<span class="ex-last">${esc(lastText)}</span>` +
        `<span class="ex-meta">${esc(U.fmtShort(last.date))}, ${esc(best)}</span>` +
        `${trendBadge(ex)}` +
        '</button></li>';
    }).join('');
  }

  function openExercise(key) {
    const ex = ui.vm.exercises.find((x) => x.key === key);
    if (!ex) return;
    $('#h-exercise').textContent = ex.name;
    const best = ex.best.kg != null ? `rekord ${W.fmtKg(ex.best.kg)} kg (${U.fmtShort(ex.best.date)})` : '';
    const t = ex.trend;
    const now = t ? `e1RM ${U.fmt1(t.value)} kg${t.pct != null ? ` (${U.signed(t.pct * 100)}%)` : ''}` : '';
    $('#ex-note').textContent = [now, `${ex.count} ${U.plural(ex.count, 'trening', 'treningi', 'treningów')}`, best].filter(Boolean).join(', ');
    let prev = null;
    const rows = ex.history.map((h) => {
      const cmp = W.compare(prev, h);
      prev = h;
      return `<tr><th scope="row">${esc(U.fmtDay(h.date))}</th>` +
        `<td>${esc(W.describe(h))}${h.mark ? ' (!)' : ''}</td><td>${h.e1rm != null ? `${esc(U.fmt1(h.e1rm))} kg` : '–'}</td><td>${cmpBadge(cmp)}</td><td>${esc([h.training, h.gym].filter(Boolean).join(', '))}</td></tr>`;
    }).reverse().join('');
    $('#ex-table').innerHTML = '<thead><tr><th scope="col">Dzień</th><th scope="col">Serie</th><th scope="col">e1RM</th><th scope="col">Zmiana</th><th scope="col">Trening</th></tr></thead>' +
      `<tbody>${rows}</tbody>`;
    openDetail('d-exercise');
    if (DF.charts.setup()) DF.charts.exercise($('#chart-exercise'), ex.history);
  }

  // When a second leg day makes sense (P.lowerB). Shown from the start of the cut.
  function renderLowerB(vm) {
    const box = $('#lower-b');
    box.hidden = !P.inCut(vm.today);
    if (box.hidden) return;
    const b = P.lowerB(vm.entries, vm.settings.weeklyTrainings, vm.slopeDay, vm.today);
    box.innerHTML = `<h3>${b.ready ? 'Możesz dorzucić drugi dzień nóg' : 'Drugi dzień nóg: jeszcze nie'}</h3>` +
      `<ul class="checklist">${b.rules.map((r) => `<li class="ck is-${r.ok ? 'good' : 'none'}"><svg aria-hidden="true"><use href="#${r.ok ? 'i-check2' : 'i-dash'}"/></svg>` +
        `<span class="ck-text"><b>${esc(r.text)}</b></span><span class="ck-val">${esc(r.now)}</span></li>`).join('')}</ul>`;
  }

  const openGym = (date) => G.open(date);

  function bindGym() {
    G.init({ vm: () => ui.vm, toast, busy: () => ui.busy, setBusy, openSettings, update, trainingColor, exLine, cmpBadge });
    $('#btn-gym').addEventListener('click', () => openGym());
    $('#q-gym').addEventListener('click', () => openGym());
    $('#btn-sessions-more').addEventListener('click', () => { ui.sessionLimit += 10; renderGym(ui.vm); });
    $('#btn-ex-more').addEventListener('click', () => { ui.exAll = !ui.exAll; renderGym(ui.vm); });
    $('#sessions').addEventListener('click', (ev) => {
      const b = ev.target.closest('.session');
      if (b) openGym(b.dataset.date);
    });
    $('#ex-list').addEventListener('click', (ev) => {
      const b = ev.target.closest('.ex-row');
      if (b) openExercise(b.dataset.key);
    });
  }

  const TAB_KEY = 'dziennik-formy.tab';
  const TABS = ['przeglad', 'tygodnie', 'dziennik', 'silownia', 'garmin'];

  function setTab(name, scroll) {
    const tab = TABS.includes(name) ? name : 'przeglad';
    document.body.dataset.tab = tab;
    $$('#tabs [role="tab"]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    try { localStorage.setItem(TAB_KEY, tab); } catch (_) { /* ignore */ }
    if (scroll) window.scrollTo({ top: 0, behavior: 'instant' });
    if (tab === 'garmin') drawGarminCharts(ui.vm);
  }

  // Charts are drawn when their card opens, not on every update: closed cards cost nothing.
  const CHARTS = {
    'd-weight': (vm) => DF.charts.weight($('#chart-weight'), vm, ui.range),
    'd-kcal': (vm) => DF.charts.kcal($('#chart-kcal'), vm, ui.range),
    'd-macro': (vm) => DF.charts.macro($('#chart-macro'), vm, ui.range),
    'd-sleep': (vm) => {
      DF.charts.sleep($('#chart-sleep'), vm, ui.range);
      DF.charts.sleepScore($('#chart-sleep-score'), vm, ui.range);
    }
  };

  function drawCharts(id) {
    const vm = ui.vm;
    if (!vm || !vm.entries.length || !CHARTS[id] || !DF.charts.setup()) return;
    CHARTS[id](vm);
  }

  function openDetail(id) {
    const dialog = document.getElementById(id);
    if (!dialog || dialog.open) return;
    dialog.showModal();
    drawCharts(id);
  }

  // The month on the calendar tab: what was done, what the plan has ahead, and the picked day under it.
  function renderCalendar(vm) {
    if (!ui.calDay) ui.calDay = vm.today;
    if (!ui.calMonth) ui.calMonth = monthStart(ui.calDay);
    const first = ui.calMonth;
    const oldest = vm.entries.length ? monthStart(S.sorted(vm.entries)[0].date) : first;
    $('#cal-title').textContent = U.monthTitle(first);
    $('#cal-prev').disabled = first <= oldest;
    $('#cal-next').disabled = first >= monthStart(P.END > vm.today ? P.END : vm.today, 1);
    $('#cal-grid').innerHTML = DF.datepicker.grid(first, (key) => {
      const e = vm.byDate.get(key) || {};
      const notes = P.dayNotes(key, vm.free);
      const marks = [];
      if (S.isTraining(e)) marks.push(`<i class="dot t-${trainingColor(e.training, vm.settings)}"></i>`);
      if (e.dayType === 'free' || notes.some((n) => n.kind === 'free')) marks.push('<i class="cal-star">★</i>');
      if (e.dayType === 'sick') marks.push('<i class="cal-sick">+</i>');
      return {
        cls: [notes.some((n) => n.kind === 'pause') ? 'is-pause' : '', S.isLogged(e) ? 'has-g' : '', key > vm.today ? 'is-ahead' : ''].filter(Boolean).join(' '),
        pressed: key === ui.calDay,
        label: [S.isTraining(e) ? e.training : '', e.dayType === 'free' ? 'wolny dzień' : e.dayType === 'sick' ? 'coś mnie bierze' : '',
          ...notes.filter((n) => n.kind !== 'holiday').map((n) => n.text)].filter(Boolean).join(', '),
        inner: marks.length ? `<span class="cal-marks" aria-hidden="true">${marks.join('')}</span>` : ''
      };
    });
    $('#cal-legend').innerHTML = vm.settings.trainings
      .map((t) => `<span class="lg"><i class="sw sw-sq t-${trainingColor(t, vm.settings)}"></i>${esc(t)}</span>`)
      .concat('<span class="lg"><i class="cal-star">★</i>wolny dzień</span>', '<span class="lg"><i class="cal-sick">+</i>coś mnie bierze</span>').join('');
    renderCalendarDay(vm);
  }

  function renderCalendarDay(vm) {
    const key = ui.calDay;
    const e = vm.byDate.get(key) || null;
    const notes = P.dayNotes(key, vm.free).map((n) => `<span class="chip-o is-${{ holiday: 'red', free: 'amber', pause: 'cyan', event: 'lime' }[n.kind]}">${esc(n.text)}</span>`);
    if (e && e.dayType === 'free') notes.push('<span class="chip-o is-amber">wolny dzień</span>');
    if (e && e.dayType === 'sick') notes.push('<span class="chip-o is-red">coś mnie bierze</span>');
    const past = key <= vm.today;
    const gym = e && Array.isArray(e.workout) && e.workout.length;
    const buttons = past && store.canWrite()
      ? `<div class="row-actions"><button type="button" class="link" data-cal="entry">${icon('i-edit')}${e ? 'Edytuj dzień' : 'Dodaj wpis'}</button>` +
        `<button type="button" class="link" data-cal="gym">${icon('i-dumbbell')}${gym ? 'Otwórz trening' : 'Zapisz trening'}</button></div>` : '';
    $('#cal-day').innerHTML = `<h3>${esc(capitalize(WEEKDAYS_LONG[U.weekdayIndex(key)]))}, ${esc(U.fmtLong(key))}</h3>` +
      (notes.length ? `<div class="chip-row">${notes.join('')}</div>` : '') +
      `<p class="card-text">${esc(e ? `${capitalize(dayDetails(e))}.` : past ? 'Brak wpisu.' : notes.length ? '' : 'Zwykły dzień planu.')}</p>${buttons}`;
  }

  // Week by week, newest first: a calendar row of days plus what the week averaged out to.
  function renderWeeks(vm) {
    const all = S.weeks(vm.entries, vm.today);
    const rows = all.slice().reverse();
    const writable = store.canWrite();
    $('#weeks-list').innerHTML = rows.slice(0, ui.weekLimit).map((w) => weekCard(w, vm, writable)).join('');
    $('#btn-weeks-more').hidden = rows.length <= ui.weekLimit;
    $('#weeks-note').textContent = `${all.length} ${U.plural(all.length, 'tydzień', 'tygodnie', 'tygodni')} od pierwszego wpisu`;
  }

  function weekDelta(delta) {
    if (delta == null) return '';
    const d = Math.round(delta * 10) / 10; // one decimal, like the average it sits next to
    const title = 'Zmiana średniej wobec poprzedniego tygodnia z pomiarami';
    if (d === 0) return ` <em class="delta" title="${esc(title)}">bez zmian</em>`;
    return ` <em class="delta is-${d < 0 ? 'down' : 'up'}" title="${esc(title)}">${d < 0 ? '▼' : '▲'} ${U.fmt1(Math.abs(d))}</em>`;
  }

  function weekDay(d, vm, writable) {
    const e = d.entry;
    const cls = ['wk-day'];
    if (d.key === vm.today) cls.push('is-today');
    if (d.future) cls.push('is-future');
    else if (!e) cls.push('is-empty');
    const what = e ? entrySummary(e) : d.future ? 'jeszcze przed nami' : 'brak wpisu';
    const label = `${U.fmtDay(d.key)}: ${what}`;
    const weight = e && typeof e.weight === 'number' ? U.fmtWeight(e.weight) : '';
    const marks = e
      ? (S.isTraining(e) ? `<i class="dot t-${trainingColor(e.training, vm.settings)}"></i>` : '') +
        (e.mood ? `<span class="emoji">${S.MOODS[e.mood].emoji}</span>` : '')
      : '';
    const tag = writable && !d.future ? 'button' : 'div';
    const attrs = tag === 'button' ? ` type="button" data-date="${d.key}"` : '';
    return `<${tag} class="${cls.join(' ')}"${attrs} title="${esc(label)}" aria-label="${esc(label)}">` +
      `<span class="wk-num">${U.fromKey(d.key).getDate()}</span>` +
      `<span class="wk-kg">${weight}</span>` +
      `<span class="wk-mark">${marks}</span>` +
      `</${tag}>`;
  }

  function weekCard(w, vm, writable) {
    const s = vm.settings;
    const current = w.start === U.weekStart(vm.today);
    const avg = w.weight
      ? `${U.fmt1(w.weight.avg)}<small>kg</small>${weekDelta(w.delta)}`
      : '<span class="none">–</span>';
    const sub = w.weight
      ? `średnia z ${w.weight.count} ${U.plural(w.weight.count, 'pomiaru', 'pomiarów', 'pomiarów')}`
      : 'bez pomiarów wagi';
    const kcal = w.kcal
      ? `<span class="kcal-${S.kcalState(w.kcal.avg, s.kcalTarget)}">${U.fmtInt(w.kcal.avg)}<small> kcal/dzień</small></span>`
      : '<span class="none">–</span>';
    const trainings = `${w.trainings.length}${s.weeklyTrainings > 0 ? `<small>/${s.weeklyTrainings}</small>` : ''}`;
    const mood = w.mood
      ? `<span class="emoji">${S.MOODS[Math.round(w.mood.avg)].emoji}</span>${U.fmt1(w.mood.avg)}`
      : '<span class="none">–</span>';
    const sleepParts = [];
    if (w.sleep) sleepParts.push(`${U.fmt1(w.sleep.avg)}<small> h</small>`);
    if (w.sleepScore) sleepParts.push(`${U.fmtInt(w.sleepScore.avg)}<small>/100</small>`);
    const sleep = sleepParts.length ? sleepParts.join(' <small>·</small> ') : '<span class="none">–</span>';
    const macros = w.macros
      ? esc(macroLine({ protein: w.macros.protein && w.macros.protein.avg, fat: w.macros.fat && w.macros.fat.avg, carbs: w.macros.carbs && w.macros.carbs.avg }))
      : '<span class="none">–</span>';
    const g = w.garmin || {};
    const garminFacts = (g.steps ? `<div><dt>Kroki</dt><dd>${U.fmtInt(g.steps.avg)}<small>/dzień</small></dd></div>` : '') +
      (g.restingHr || g.hrv
        ? `<div><dt>Tętno · HRV</dt><dd>${g.restingHr ? U.fmtInt(g.restingHr.avg) : '–'}<small> bpm</small> <small>·</small> ${g.hrv ? U.fmtInt(g.hrv.avg) : '–'}<small> ms</small></dd></div>`
        : '');
    return `<article class="wk${current ? ' is-current' : ''}">` +
      '<div class="wk-top">' +
        `<h3 class="wk-range">${U.fmtRange(w.start, w.end)}${current ? '<span class="wk-tag">ten tydzień</span>' : ''}</h3>` +
        `<p class="wk-avg">${avg}</p>` +
        `<p class="wk-sub">${esc(sub)}</p>` +
      '</div>' +
      `<div class="wk-days">${w.days.map((d) => weekDay(d, vm, writable)).join('')}</div>` +
      '<dl class="wk-facts">' +
        `<div><dt>Kalorie</dt><dd>${kcal}</dd></div>` +
        `<div><dt>Makro</dt><dd title="Białko, tłuszcze, węgle: średnia na dzień">${macros}</dd></div>` +
        `<div><dt>Treningi</dt><dd>${trainings}</dd></div>` +
        `<div><dt>Samopoczucie</dt><dd>${mood}</dd></div>` +
        `<div><dt>Sen</dt><dd>${sleep}</dd></div>` +
        garminFacts +
        `<div><dt>Wpisy</dt><dd>${w.logged}<small>/7</small></dd></div>` +
      '</dl>' +
      '</article>';
  }

  // After an update only the cards that are open get their charts redrawn.
  function renderCharts(vm) {
    if (!vm || !vm.entries.length) return;
    $$('#range button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.range === String(ui.range))));
    Object.keys(CHARTS).forEach((id) => { if (document.getElementById(id).open) drawCharts(id); });
  }

  function renderMacroNote(vm) {
    const s = vm.settings;
    $('#macro-note').textContent = S.MACROS.some(({ key }) => s[`${key}Target`] != null)
      ? `cel: ${macroLine({ protein: s.proteinTarget, fat: s.fatTarget, carbs: s.carbsTarget })}`
      : '';
  }

  function moodAlpha(mood) {
    return mood ? [0, 0.35, 0.5, 0.68, 0.84, 1][mood] : 0.9;
  }

  function renderHeatmap(vm) {
    const s = vm.settings;
    const firstMonday = U.addDays(U.weekStart(vm.today), -7 * (HEAT_WEEKS - 1));
    const lastDay = U.addDays(U.weekStart(vm.today), 6);
    const cells = [];
    const starts = [];
    let trainings = 0;

    for (let w = 0; w < HEAT_WEEKS; w++) {
      for (let d = 0; d < 7; d++) {
        const key = U.addDays(firstMonday, w * 7 + d);
        if (U.fromKey(key).getDate() === 1) starts.push([w, key]);
        const e = vm.byDate.get(key);
        let cls = 'hm-cell';
        let style = `grid-column:${w + 2};grid-row:${d + 2}`;
        if (key > vm.today) {
          cls += ' is-future';
        } else if (e && S.isTraining(e)) {
          cls += ` t-${trainingColor(e.training, s)}`;
          style += `;--a:${moodAlpha(e.mood)}`;
          trainings++;
        } else {
          cls += e ? ' is-rest' : ' is-empty';
        }
        if (key === vm.today) cls += ' is-today';
        cells.push(`<span class="${cls}" style="${style}" data-key="${key}"></span>`);
      }
    }
    if (!starts.length || starts[0][0] >= 3) starts.unshift([0, firstMonday]);
    const months = starts
      .filter(([w]) => w <= HEAT_WEEKS - 3) // a label in the last columns would stick out of the grid
      .map(([w, key]) => `<span class="hm-month" style="grid-column:${w + 2}">${U.monthShort(key)}</span>`);
    const weekdays = [[2, 'pn'], [4, 'śr'], [6, 'pt']].map(([row, t]) => `<span class="hm-wd" style="grid-row:${row}">${t}</span>`);

    const heat = $('#heatmap');
    heat.innerHTML = months.join('') + weekdays.join('') + cells.join('');
    heat.setAttribute('aria-label', `Treningi od ${U.fmtShort(firstMonday)} do ${U.fmtShort(lastDay)}: ${trainings}.`);

    const total = vm.entries.filter(S.isTraining).length;
    $('#train-count').textContent = `${total} ${U.plural(total, 'trening', 'treningi', 'treningów')} od startu`;
    $('#heat-caption').textContent = 'Mocniejszy kolor to lepsze samopoczucie. Stuknij dzień, żeby zobaczyć szczegóły.';
    $('#heat-legend').innerHTML = s.trainings
      .map((t) => `<span class="lg"><i class="sw sw-sq t-${trainingColor(t, s)}"></i>${esc(t)}</span>`)
      .concat('<span class="lg"><i class="sw sw-sq is-rest"></i>bez treningu</span>')
      .join('');
  }

  const INSIGHT_WORDS = {
    mood: { fmt: (v) => U.fmt1(v), unit: '', subject: 'samopoczucie jest średnio', more: 'wyższe', less: 'niższe', flat: 'Samopoczucie podobne w obu przypadkach.' },
    kcal: { fmt: (v) => U.fmtInt(v), unit: ' kcal', subject: 'jesz średnio', more: 'więcej', less: 'mniej', flat: 'Kalorie podobne w obu przypadkach.' },
    hours: { fmt: (v) => U.fmt1(v), unit: ' h', subject: 'śpisz średnio', more: 'dłużej', less: 'krócej', flat: 'Sen podobny w obu przypadkach.' }
  };

  function insightValue(kind, v) {
    const w = INSIGHT_WORDS[kind];
    const emoji = kind === 'mood' ? `<span class="emoji" aria-hidden="true">${S.MOODS[U.clamp(Math.round(v), 1, 5)].emoji}</span>` : '';
    return `${emoji}${esc(w.fmt(v))}<small>${w.unit}</small>`;
  }

  function insightItem(it) {
    const w = INSIGHT_WORDS[it.kind];
    const days = (n) => `${n} ${U.plural(n, 'dzień', 'dni', 'dni')}`;
    if (!it.ready) {
      const need = [[it.labelA, it.a.n], [it.labelB, it.b.n]]
        .filter(([, n]) => n < S.INSIGHT_MIN)
        .map(([label, n]) => `${label}: ${n} z ${S.INSIGHT_MIN}`);
      return `<li class="insight is-pending"><h3>${esc(it.title)}</h3><p>Za mało danych (${esc(need.join(', '))}).</p></li>`;
    }
    const text = it.strong
      ? `${capitalize(it.labelA)} ${w.subject} o ${w.fmt(Math.abs(it.diff))}${w.unit} ${it.diff > 0 ? w.more : w.less} niż ${it.labelB}.`
      : w.flat;
    const row = (label, g) => `<div><dt>${esc(label)}</dt><dd>${insightValue(it.kind, g.avg)}</dd><dd class="n">${esc(days(g.n))}</dd></div>`;
    return `<li class="insight${it.strong ? ' is-strong' : ''}"><h3>${esc(it.title)}</h3><p>${esc(text)}</p>` +
      `<dl>${row(it.labelA, it.a)}${row(it.labelB, it.b)}</dl></li>`;
  }

  function renderInsights(vm) {
    // Strong findings first, then the rest that have data, then the ones still waiting.
    const rank = (it) => (it.strong ? 0 : it.ready ? 1 : 2);
    const list = vm.insights.slice().sort((a, b) => rank(a) - rank(b));
    $('#insights').innerHTML = list.map(insightItem).join('');
    const ready = list.filter((it) => it.ready).length;
    $('#insights-caption').textContent = ready
      ? 'Średnie z Twoich wpisów, nie dowód przyczyny. Im więcej dni, tym pewniejszy wynik.'
      : `Każde porównanie potrzebuje co najmniej ${S.INSIGHT_MIN} dni w obu grupach. Sen z danego dnia to noc przed nim.`;
  }

  function renderBadges(vm) {
    const on = vm.badges.filter((b) => b.unlocked).length;
    $('#badges-count').textContent = `${on} z ${vm.badges.length}`;
    $('#badges').innerHTML = vm.badges.map((b) => `
      <li>
        <button type="button" class="badge b-${b.color} ${b.unlocked ? 'is-on' : 'is-off'}" data-id="${b.id}"
          aria-label="${esc(`${b.title}. ${b.desc}. ${b.unlocked ? 'Zdobyta' : 'Do zdobycia'}.`)}">
          <span class="badge-plate" aria-hidden="true"><span>${esc(b.mark)}</span></span>
          <span class="badge-title" aria-hidden="true">${esc(b.title)}</span>
        </button>
      </li>`).join('');
    $('#badge-caption').textContent = 'Stuknij odznakę, żeby zobaczyć, za co jest.';
  }

  function renderLog(vm) {
    const s = vm.settings;
    const all = S.sorted(vm.entries);
    const prevWeight = new Map();
    let last = null;
    all.forEach((e) => {
      if (typeof e.weight === 'number') {
        prevWeight.set(e.date, last);
        last = e.weight;
      }
    });
    const rows = all.reverse();
    const writable = store.canWrite();
    let html = '';
    let month = '';
    rows.slice(0, ui.logLimit).forEach((e) => {
      const m = U.monthTitle(e.date);
      if (m !== month) {
        html += `${month ? '</ul>' : ''}<h3 class="log-month">${m}</h3><ul class="log-list">`;
        month = m;
      }
      html += `<li>${logRow(e, prevWeight.get(e.date), s, writable, vm.today)}</li>`;
    });
    if (month) html += '</ul>';
    $('#log').innerHTML = html;
    $('#btn-more').hidden = rows.length <= ui.logLimit;
    $('#log-count').textContent = `${rows.length} ${U.plural(rows.length, 'wpis', 'wpisy', 'wpisów')}`;
  }

  function logRow(e, prev, s, writable, today) {
    const tag = writable ? 'button' : 'div';
    const attrs = writable ? ` type="button" data-date="${e.date}" title="Edytuj wpis"` : '';
    const none = '<span class="none">–</span>';

    let weight = none;
    if (typeof e.weight === 'number') {
      weight = `${U.fmtWeight(e.weight)}<small> kg</small>`;
      const diff = prev != null ? Math.round((e.weight - prev) * 100) / 100 : 0;
      if (diff < 0) weight += ` <em class="delta is-down" title="Mniej niż w poprzednim pomiarze">▼ ${U.fmtWeight(-diff)}</em>`;
      else if (diff > 0) weight += ` <em class="delta is-up" title="Więcej niż w poprzednim pomiarze">▲ ${U.fmtWeight(diff)}</em>`;
    }
    const macros = S.hasMacros(e) ? `<small class="log-macro" title="Białko, tłuszcze, węgle">${esc(macroLine(e))}</small>` : '';
    const kcal = (typeof e.kcal === 'number'
      ? `<span class="kcal-${S.kcalState(e.kcal, s.kcalTarget)}">${U.fmtInt(e.kcal)}<small> kcal</small></span>`
      : macros ? '' : none) + macros;
    const gymCount = Array.isArray(e.workout) ? e.workout.length : 0;
    const dayType = e.dayType ? `<span class="log-type is-${e.dayType}">${e.dayType === 'free' ? '★ wolny dzień' : '+ coś mnie bierze'}</span>` : '';
    const training = S.isTraining(e)
      ? `<i class="dot t-${trainingColor(e.training, s)}"></i>${esc(e.training)}${gymCount ? ` <small>${gymCount} ćw.</small>` : ''}`
      : dayType || '<span class="none">bez treningu</span>';
    const mood = e.mood ? `<span title="${S.MOODS[e.mood].label}">${S.MOODS[e.mood].emoji}</span>` : '';
    const sleepParts = [];
    if (typeof e.sleep === 'number') sleepParts.push(`${U.fmtHours(e.sleep)}<small> h</small>`);
    if (typeof e.sleepScore === 'number') sleepParts.push(`<small title="Ocena snu">${e.sleepScore}/100</small>`);
    const sleep = sleepParts.length ? `<span class="log-sleep" title="Sen">${sleepParts.join(' ')}</span>` : '';
    const garmin = garminParts(e);
    const garminLine = garmin.length ? `<span class="log-garmin" title="Z Garmina">${esc(garmin.join(' · '))}</span>` : '';
    const note = e.note ? `<span class="log-note">${esc(e.note)}</span>` : '';

    return `<${tag} class="log-row${e.date === today ? ' is-today' : ''}"${attrs}>` +
      `<span class="log-day"><b>${U.fromKey(e.date).getDate()}</b><small>${U.WEEKDAYS[U.weekdayIndex(e.date)]}</small></span>` +
      `<span class="log-weight">${weight}</span>` +
      `<span class="log-kcal">${kcal}</span>` +
      `<span class="log-train">${training}</span>` +
      `<span class="log-mood">${mood}</span>` +
      sleep +
      garminLine +
      note +
      `</${tag}>`;
  }

  // ---------- updates and celebrations ----------

  function snapshot(vm) {
    return { full: vm.pl.full, count: vm.pl.count, badges: vm.badges.filter((b) => b.unlocked).map((b) => b.id) };
  }

  function seenKey() {
    const cfg = store.getConfig();
    return SEEN_PREFIX + (cfg ? `${cfg.owner}/${cfg.repo}` : 'local');
  }

  function readSeen() {
    try { return JSON.parse(localStorage.getItem(seenKey()) || 'null'); } catch (_) { return null; }
  }

  function writeSeen(snap) {
    try { localStorage.setItem(seenKey(), JSON.stringify(snap)); } catch (_) { /* ignore */ }
  }

  // kind: 'init' (first render or back from demo), 'demo', 'save', 'reload'
  function update(kind, info = {}) {
    const vm = compute();
    ui.vm = vm;
    const before = kind === 'init' ? readSeen() : kind === 'demo' ? null : ui.snap;
    const after = snapshot(vm);
    const grew = !!before && before.count === after.count && after.full > before.full;
    const fresh = kind === 'init' || kind === 'demo';

    if (grew && !fresh) {
      const r = $('#c-progress').getBoundingClientRect();
      if (r.bottom < 60) window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    render(vm, { animateFrom: fresh ? 0 : grew ? before.full : null, delay: grew && !fresh ? 350 : 0 });

    if (before && kind !== 'demo') {
      const landed = fresh ? 150 + after.full * 110 + 650 : 350 + 700;
      celebrate(before, after, vm, info, landed);
    }
    ui.snap = after;
    if (store.state.mode === 'github' || store.state.mode === 'local') writeSeen(after);
    G.drawBar();
  }

  function celebrate(before, after, vm, info, delay) {
    const news = [];
    if (before.count === after.count && after.full > before.full) {
      const n = after.full - before.full;
      news.push(`${n === 1 ? 'Nowy talerz' : `${n} ${U.plural(n, 'nowy talerz', 'nowe talerze', 'nowych talerzy')}`} na sztandze. ${U.fmt1(vm.prog.lost)} kg w dół.`);
    }
    vm.badges
      .filter((b) => b.unlocked && !before.badges.includes(b.id))
      .forEach((b) => news.push(`Nowa odznaka: ${b.title}.`));
    if (info.weightDate && vm.latest && vm.latest.date === info.weightDate && S.isNewLow(vm.entries, vm.today)) {
      news.push('Najniższa waga od startu.');
    }
    if (!news.length) return;
    setTimeout(() => DF.confetti.burst(barbellOrigin()), delay);
    news.forEach((text, i) => setTimeout(() => toast(text), delay + i * 400));
  }

  function barbellOrigin() {
    const r = $('#pg-bar').getBoundingClientRect();
    if (!r.width || r.bottom < 0 || r.top > window.innerHeight) return null;
    return { x: r.left + r.width / 2, y: r.top };
  }

  async function refresh(manual) {
    if (ui.loading || store.state.mode === 'demo') return;
    ui.loading = true;
    $('#btn-refresh').classList.add('is-spinning');
    await store.load();
    ui.loading = false;
    $('#btn-refresh').classList.remove('is-spinning');
    update('reload');
    if (manual && !store.state.error) toast('Dane odświeżone');
  }

  function showDemo() {
    store.enterDemo();
    closeSheet(settingsSheet, true);
    ui.logLimit = 21;
    ui.weekLimit = 8;
    update('demo');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function leaveDemo() {
    store.exitDemo();
    closeSheet(settingsSheet, true);
    ui.logLimit = 21;
    ui.weekLimit = 8;
    update('init');
    await refresh(false);
  }

  // ---------- toasts, sheets, busy state ----------

  function toast(text, action, isError) {
    const box = $('#toasts');
    const el = document.createElement('div');
    el.className = `toast${isError ? ' is-error' : ''}`;
    const p = document.createElement('p');
    p.textContent = text;
    el.append(p);
    if (action) {
      const a = document.createElement('a');
      a.href = action.href;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = action.label;
      el.append(a);
    }
    box.append(el);
    while (box.children.length > 4) box.firstElementChild.remove();
    setTimeout(() => {
      el.classList.add('is-leaving');
      setTimeout(() => el.remove(), 300);
    }, isError ? 7000 : 4500);
  }

  function showSheet(dialog) {
    if (!dialog.open) dialog.showModal();
  }

  function closeSheet(dialog, force) {
    if (ui.busy && !force) return;
    if (dialog.open) dialog.close();
  }

  function setBusy(on, button, label) {
    ui.busy = on;
    document.body.classList.toggle('is-busy', on);
    if (!button) return;
    if (on) {
      button.dataset.label = button.textContent;
      button.textContent = label;
      button.disabled = true;
    } else {
      if (button.dataset.label) button.textContent = button.dataset.label;
      button.disabled = false;
    }
  }

  function showMsg(sel, text, isError) {
    const el = $(sel);
    el.hidden = false;
    el.textContent = text;
    el.classList.toggle('is-error', !!isError);
  }

  function hideMsg(sel) {
    $(sel).hidden = true;
  }

  // ---------- entry form ----------

  const blank = (v) => v === undefined || v === null || v === '';
  const same = (a, b) => (blank(a) ? undefined : a) === (blank(b) ? undefined : b);

  function readForm() {
    const weightRaw = $('#f-weight').value.trim();
    const kcalRaw = $('#f-kcal').value.trim();
    const training = $('#f-trainings [aria-pressed="true"]');
    const mood = $('#f-moods [aria-pressed="true"]');
    const sleepRaw = $('#f-sleep').value.trim();
    const sleepScoreRaw = $('#f-sleep-score').value.trim();
    const macroRaw = {};
    const macros = {};
    S.MACROS.forEach(({ key }) => {
      macroRaw[key] = $(`#f-${key}`).value.trim();
      macros[key] = U.parseNumber(macroRaw[key]);
    });
    return {
      date: $('#f-date').value,
      weightRaw,
      kcalRaw,
      sleepRaw,
      sleepScoreRaw,
      macroRaw,
      ...macros,
      weight: U.parseNumber(weightRaw),
      kcal: U.parseNumber(kcalRaw),
      training: training ? training.dataset.training : '',
      mood: mood ? Number(mood.dataset.mood) : null,
      sleep: U.parseNumber(sleepRaw),
      sleepScore: U.parseNumber(sleepScoreRaw),
      note: $('#f-note').value.trim()
    };
  }

  function formEntry(v) {
    const e = { date: v.date };
    if (v.weight != null) e.weight = Math.round(v.weight * 100) / 100;
    if (v.kcal != null) e.kcal = Math.round(v.kcal);
    S.MACROS.forEach(({ key }) => { if (v[key] != null) e[key] = Math.round(v[key]); });
    if (v.training) e.training = v.training;
    if (v.mood) e.mood = v.mood;
    if (v.sleep != null) e.sleep = Math.round(v.sleep * 100) / 100;
    if (v.sleepScore != null) e.sleepScore = Math.round(v.sleepScore);
    if (v.note) e.note = v.note.slice(0, 280);
    return e;
  }

  function validate(v) {
    const L = store.LIMITS;
    const out = (n, [lo, hi]) => n != null && (n < lo || n > hi);
    const range = ([lo, hi]) => `${U.fmtInt(lo)}–${U.fmtInt(hi)}`;
    if (!U.isValidKey(v.date)) return 'Wybierz dzień.';
    if (v.date > U.todayKey()) return 'Nie da się dodać wpisu z przyszłości.';
    if (v.weightRaw && v.weight == null) return 'Waga musi być liczbą, np. 84,2.';
    if (out(v.weight, L.weight)) return `Waga poza zakresem ${range(L.weight)} kg.`;
    if (v.kcalRaw && v.kcal == null) return 'Kalorie muszą być liczbą, np. 2450.';
    if (out(v.kcal, L.kcal)) return `Kalorie poza zakresem ${range(L.kcal)}.`;
    for (const { key, label } of S.MACROS) {
      if (v.macroRaw[key] && v[key] == null) return `${label} musi być liczbą gramów, np. 160.`;
      if (out(v[key], L.macro)) return `${label} poza zakresem ${range(L.macro)} g.`;
    }
    if (v.sleepRaw && v.sleep == null) return 'Sen musi być liczbą godzin, np. 7,5.';
    if (out(v.sleep, L.sleep)) return `Sen poza zakresem ${range(L.sleep)} h.`;
    if (v.sleepScoreRaw && v.sleepScore == null) return 'Ocena snu musi być liczbą, np. 82.';
    if (out(v.sleepScore, L.sleepScore)) return `Ocena snu poza zakresem ${range(L.sleepScore)}.`;
    const noMacros = S.MACROS.every(({ key }) => v[key] == null);
    if (v.weight == null && v.kcal == null && noMacros && !v.training && !v.mood && v.sleep == null && v.sleepScore == null && !v.note) {
      return 'Wpisz przynajmniej jedną rzecz: wagę, kalorie, makro, trening, samopoczucie, sen albo notatkę.';
    }
    return null;
  }

  function isDirty() {
    const now = formEntry(readForm());
    const was = ui.original || {};
    return store.FORM_FIELDS.some((f) => !same(now[f], was[f]));
  }

  function showFormError(text) {
    const el = $('#entry-error');
    el.hidden = false;
    el.textContent = text;
  }

  function hideFormError() {
    $('#entry-error').hidden = true;
  }

  function pressOnly(container, match) {
    $$('[aria-pressed]', container).forEach((b) => b.setAttribute('aria-pressed', String(match(b))));
  }

  function buildTrainingChips(settings, current) {
    const names = settings.trainings.slice();
    if (current && !names.includes(current)) names.push(current);
    $('#f-trainings').innerHTML = names
      .map((t) => `<button type="button" class="chip" data-training="${esc(t)}" aria-pressed="false"><i class="dot t-${trainingColor(t, settings)}"></i>${esc(t)}</button>`)
      .concat('<button type="button" class="chip" data-training="" aria-pressed="false">Bez treningu</button>')
      .join('');
  }

  function weightPlaceholder(date) {
    const before = S.weightEntries(ui.vm.entries).filter((e) => e.date <= date);
    const ref = before.length ? before[before.length - 1] : ui.vm.latest;
    if (ref) return U.weightInput(ref.weight);
    const start = ui.vm.settings.startWeight;
    return typeof start === 'number' ? U.weightInput(start) : 'np. 84,2';
  }

  function updateDayChips() {
    const date = $('#f-date').value;
    $$('.day-chip').forEach((b) => {
      b.setAttribute('aria-pressed', String(date === U.addDays(U.todayKey(), Number(b.dataset.offset))));
    });
  }

  function updateKcalHint() {
    const target = ui.vm.settings.kcalTarget;
    const k = U.parseNumber($('#f-kcal').value);
    const hint = $('#kcal-hint');
    hint.className = 'hint';
    if (k == null || k < 0) {
      hint.textContent = `Cel: ${U.fmtInt(target)} kcal`;
      return;
    }
    const state = S.kcalState(k, target);
    const diff = Math.round(k - target);
    hint.textContent = state === 'ok'
      ? `W celu (${U.signed(diff, U.fmtInt)} kcal)`
      : state === 'over' ? `${U.fmtInt(diff)} kcal ponad cel` : `${U.fmtInt(-diff)} kcal poniżej celu`;
    hint.classList.add(`is-${state}`);
  }

  // Calories implied by the typed macros, and how far they are from the typed calories.
  function updateMacroHint() {
    const v = readForm();
    const hint = $('#macro-hint');
    const s = ui.vm.settings;
    const fromMacros = S.macroKcal(v);
    const goal = macroLine({ protein: s.proteinTarget, fat: s.fatTarget, carbs: s.carbsTarget });
    if (fromMacros == null) {
      hint.textContent = goal ? `Cel: ${goal}` : 'Opcjonalnie. Z trzech wartości policzę kalorie.';
      $('#f-kcal').placeholder = 'np. 2450';
      return;
    }
    $('#f-kcal').placeholder = String(Math.round(fromMacros));
    const typed = v.kcal;
    const off = typed != null && typed > 0 ? Math.abs(fromMacros - typed) / typed : 0;
    hint.textContent = `Z makro wychodzi ${U.fmtInt(fromMacros)} kcal` +
      (off > 0.1 ? `, a w kaloriach jest ${U.fmtInt(typed)}. Sprawdź, czy wszystko się zgadza.` : typed == null ? '. Puste pole kalorii uzupełni się tą wartością.' : '.');
  }

  // keepTyped: switching to a day without an entry keeps what the user already typed.
  function fillForm(date, keepTyped) {
    const e = ui.vm.byDate.get(date) || null;
    ui.original = e ? Object.assign({}, e) : null;
    $('#entry-title').textContent = e ? 'Edytuj wpis' : 'Nowy wpis';
    $('#btn-delete').hidden = !e;
    disarmDelete();
    hideFormError();
    $('#f-weight').placeholder = weightPlaceholder(date);
    const auto = garminActive(ui.vm);
    $('#auto-fields').open = !auto;
    $('#auto-summary').textContent = auto ? 'Sen i trening przychodzą z Garmina. Rozwiń, żeby poprawić ręcznie.' : 'Sen i trening';
    updateDayChips();
    if (!e && keepTyped) return;
    $('#f-weight').value = e && typeof e.weight === 'number' ? U.weightInput(e.weight) : '';
    $('#f-kcal').value = e && typeof e.kcal === 'number' ? String(e.kcal) : '';
    S.MACROS.forEach(({ key }) => { $(`#f-${key}`).value = e && typeof e[key] === 'number' ? String(e[key]) : ''; });
    buildTrainingChips(ui.vm.settings, e && e.training);
    pressOnly($('#f-trainings'), (b) => !!e && b.dataset.training === (e.training || ''));
    pressOnly($('#f-moods'), (b) => !!e && Number(b.dataset.mood) === e.mood);
    $('#f-sleep').value = e && typeof e.sleep === 'number' ? U.fmtHours(e.sleep) : '';
    $('#f-sleep-score').value = e && typeof e.sleepScore === 'number' ? String(e.sleepScore) : '';
    $('#f-note').value = e && e.note ? e.note : '';
    updateKcalHint();
    updateMacroHint();
  }

  function openEntry(date) {
    if (!store.canWrite()) {
      toast('Dodaj token w ustawieniach, żeby zapisywać wpisy.');
      openSettings();
      return;
    }
    const d = date || U.todayKey();
    const input = $('#f-date');
    input.max = U.todayKey();
    input.value = d;
    fillForm(d, false);
    showSheet(entrySheet);
    if (window.matchMedia('(pointer: fine)').matches) $('#f-kcal').focus();
  }

  function stepWeight(step) {
    const input = $('#f-weight');
    const current = U.parseNumber(input.value);
    const base = current != null ? current : U.parseNumber(input.placeholder);
    if (base == null) return;
    input.value = U.weightInput(Math.round((base + (current != null ? step : 0)) * 100) / 100);
  }

  function disarmDelete() {
    clearTimeout(ui.deleteTimer);
    ui.deleteArmed = false;
    const btn = $('#btn-delete');
    btn.textContent = 'Usuń wpis';
    btn.classList.remove('is-armed');
  }

  async function onSave(ev) {
    ev.preventDefault();
    if (ui.busy) return;
    const v = readForm();
    const error = validate(v);
    if (error) {
      showFormError(error);
      return;
    }
    hideFormError();
    const entry = formEntry(v);
    const fromMacros = S.macroKcal(entry);
    if (entry.kcal == null && fromMacros != null) entry.kcal = Math.round(fromMacros);
    const btn = $('#btn-save');
    setBusy(true, btn, 'Zapisuję…');
    try {
      const res = await store.upsertEntry(entry, ui.original);
      setBusy(false, btn);
      closeSheet(entrySheet, true);
      update('save', { weightDate: entry.weight != null ? entry.date : null });
      toast(res.unchanged ? 'Bez zmian' : 'Wpis zapisany');
    } catch (err) {
      setBusy(false, btn);
      showFormError(err.message);
    }
  }

  async function onDelete() {
    if (ui.busy || !ui.original) return;
    const btn = $('#btn-delete');
    if (!ui.deleteArmed) {
      ui.deleteArmed = true;
      btn.textContent = 'Na pewno usunąć?';
      btn.classList.add('is-armed');
      ui.deleteTimer = setTimeout(disarmDelete, 4000);
      return;
    }
    disarmDelete();
    const date = ui.original.date;
    setBusy(true, btn, 'Usuwam…');
    try {
      const res = await store.deleteEntry(date);
      setBusy(false, btn);
      closeSheet(entrySheet, true);
      update('save');
      toast('Wpis usunięty');
    } catch (err) {
      setBusy(false, btn);
      showFormError(err.message);
    }
  }

  // ---------- settings ----------

  function renderConnStatus() {
    const cfg = store.getConfig();
    const token = store.getToken();
    const st = store.state;
    let html;
    if (!cfg) {
      html = 'Nie wiadomo, z którego repozytorium czytać. Uzupełnij owner i repo w pliku web/config.js.';
    } else {
      const branch = st.branch || cfg.staging;
      const link = `<a href="${esc(store.fileUrl(cfg, branch))}" target="_blank" rel="noopener">${esc(`${cfg.owner}/${cfg.repo}`)}</a>`;
      const write = token ? 'Zapis włączony.' : 'Bez tokenu: tylko podgląd.';
      const weekly = cfg.staging === cfg.branch ? ''
        : ` Wpisy zapisują się na gałęzi ${esc(cfg.staging)}, a do ${esc(cfg.branch)} trafiają jednym commitem w niedzielę o 23:00 (tydzień od poniedziałku do niedzieli).`;
      html = st.mode !== 'demo' && st.error
        ? `Połączenie z ${link} nie działa. ${esc(st.error.message)}`
        : `Dane z ${link}, gałąź ${esc(branch)}. ${write}${weekly}`;
    }
    $('#conn-status').innerHTML = html;
  }

  function fillGoals() {
    const s = store.state.data.settings;
    $('#g-name').value = s.name || '';
    $('#g-startDate').value = s.startDate;
    $('#g-startWeight').value = U.weightInput(s.startWeight);
    $('#g-targetDate').value = s.targetDate;
    $('#g-targetWeight').value = U.weightInput(s.targetWeight);
    $('#g-kcal').value = String(s.kcalTarget);
    S.MACROS.forEach(({ key }) => { $(`#g-${key}`).value = s[`${key}Target`] != null ? String(s[`${key}Target`]) : ''; });
    updateGoalsMacroHint();
    $('#g-weekly').value = String(s.weeklyTrainings);
    $('#g-trainings').value = s.trainings.join(', ');
    const writable = store.canWrite();
    $('#btn-save-goals').disabled = !writable;
    $('#goals-hint').textContent = writable
      ? 'Zapisują się w pliku z danymi, więc Claude też je widzi.'
      : 'Tylko podgląd. Po dodaniu tokenu cele zapiszesz w pliku z danymi.';
  }

  function openSettings() {
    $('#s-token').value = '';
    $('#s-token').placeholder = store.getToken() ? 'Token zapisany. Wklej nowy, żeby go zmienić.' : 'github_pat_…';
    $('#btn-forget-token').hidden = !store.getToken();
    $('#btn-demo').textContent = store.state.mode === 'demo' ? 'Wróć do moich danych' : 'Pokaż przykładowe dane';
    hideMsg('#gh-msg');
    hideMsg('#goals-msg');
    renderConnStatus();
    fillGoals();
    showSheet(settingsSheet);
  }

  // The repo comes from config.js, so the only thing to set up here is the token.
  async function onSaveToken(ev) {
    ev.preventDefault();
    if (ui.busy) return;
    const token = $('#s-token').value.trim();
    if (!token && !store.getToken()) {
      showMsg('#gh-msg', 'Wklej token, żeby zapisywać wpisy.', true);
      return;
    }
    if (token) store.setToken(token);
    if (store.state.mode === 'demo') store.exitDemo();

    const btn = $('#btn-connect');
    setBusy(true, btn, 'Sprawdzam…');
    await store.load();
    setBusy(false, btn);
    ui.logLimit = 21;
    ui.weekLimit = 8;
    update('init');

    $('#s-token').value = '';
    $('#s-token').placeholder = store.getToken() ? 'Token zapisany. Wklej nowy, żeby go zmienić.' : 'github_pat_…';
    $('#btn-forget-token').hidden = !store.getToken();
    $('#btn-demo').textContent = 'Pokaż przykładowe dane';
    renderConnStatus();
    fillGoals();
    if (store.state.error) {
      showMsg('#gh-msg', store.state.error.message, true);
    } else {
      const n = store.state.data.entries.length;
      showMsg('#gh-msg', `Token zapisany. W pliku ${U.plural(n, 'jest', 'są', 'jest')} ${n} ${U.plural(n, 'wpis', 'wpisy', 'wpisów')}.${store.canWrite() ? '' : ' Bez tokenu tylko podgląd.'}`);
    }
  }

  function onForgetToken() {
    store.clearToken();
    $('#btn-forget-token').hidden = true;
    $('#s-token').placeholder = 'github_pat_…';
    showMsg('#gh-msg', 'Token usunięty z tej przeglądarki.');
    renderConnStatus();
    fillGoals();
    if (ui.vm) render(ui.vm, {});
  }

  // Grams → calories check for the macro targets, so they can be matched to the calorie target.
  function updateGoalsMacroHint() {
    const g = {};
    S.MACROS.forEach(({ key }) => { g[key] = U.parseNumber($(`#g-${key}`).value); });
    const kcal = S.macroKcal(g);
    const target = U.parseNumber($('#g-kcal').value);
    $('#g-macro-hint').textContent = kcal == null
      ? 'Puste pole znaczy bez celu. Makro i tak będzie na wykresie.'
      : `Razem ${U.fmtInt(kcal)} kcal${target ? ` przy celu ${U.fmtInt(target)} kcal (${U.signed(kcal - target, U.fmtInt)}).` : '.'}`;
  }

  function validateGoals(g) {
    const L = store.LIMITS;
    const inRange = (n, [lo, hi]) => n != null && n >= lo && n <= hi;
    if (!U.isValidKey(g.startDate) || !U.isValidKey(g.targetDate)) return 'Uzupełnij datę startu i termin celu.';
    if (g.targetDate <= g.startDate) return 'Termin celu musi być po dacie startu.';
    if (!inRange(g.startWeight, L.weight) || !inRange(g.targetWeight, L.weight)) {
      return `Wagi muszą być liczbami z zakresu ${L.weight[0]}–${L.weight[1]} kg.`;
    }
    if (g.targetWeight >= g.startWeight) return 'Waga docelowa musi być niższa niż waga na starcie.';
    if (!inRange(g.kcalTarget, L.kcalTarget)) {
      return `Kalorie dziennie: liczba z zakresu ${U.fmtInt(L.kcalTarget[0])}–${U.fmtInt(L.kcalTarget[1])}.`;
    }
    for (const { key, label } of S.MACROS) {
      const v = g[`${key}Target`];
      if (v === undefined) return `${label}: wpisz liczbę gramów albo zostaw puste.`;
      if (v !== null && !inRange(v, L.macroTarget)) return `${label}: liczba z zakresu ${L.macroTarget[0]}–${U.fmtInt(L.macroTarget[1])} g.`;
    }
    if (!inRange(g.weeklyTrainings, L.weeklyTrainings)) {
      return `Treningi w tygodniu: liczba od ${L.weeklyTrainings[0]} do ${L.weeklyTrainings[1]}.`;
    }
    if (!g.trainings.length) return 'Podaj przynajmniej jeden rodzaj treningu.';
    if (g.trainings.length > 8) return 'Maksymalnie 8 rodzajów treningu.';
    return null;
  }

  async function onSaveGoals(ev) {
    ev.preventDefault();
    if (ui.busy) return;
    const g = {
      name: $('#g-name').value.trim(),
      startDate: $('#g-startDate').value,
      startWeight: U.parseNumber($('#g-startWeight').value),
      targetDate: $('#g-targetDate').value,
      targetWeight: U.parseNumber($('#g-targetWeight').value),
      kcalTarget: U.parseNumber($('#g-kcal').value),
      weeklyTrainings: U.parseNumber($('#g-weekly').value),
      trainings: [...new Set($('#g-trainings').value.split(',').map((t) => t.trim()).filter(Boolean))]
    };
    // null = cleared field (the target is removed), undefined = not a number.
    S.MACROS.forEach(({ key }) => {
      const raw = $(`#g-${key}`).value.trim();
      const n = U.parseNumber(raw);
      g[`${key}Target`] = !raw ? null : n == null ? undefined : Math.round(n);
    });
    const error = validateGoals(g);
    if (error) {
      showMsg('#goals-msg', error, true);
      return;
    }
    g.kcalTarget = Math.round(g.kcalTarget);
    g.weeklyTrainings = Math.round(g.weeklyTrainings);
    const btn = $('#btn-save-goals');
    setBusy(true, btn, 'Zapisuję…');
    try {
      await store.saveSettings(g);
      setBusy(false, btn);
      update('save');
      fillGoals();
      showMsg('#goals-msg', 'Cele zapisane.');
    } catch (err) {
      setBusy(false, btn);
      showMsg('#goals-msg', err.message, true);
    }
  }

  // ---------- events ----------

  function bind() {
    $('#fab').addEventListener('click', () => openEntry());
    $('#btn-settings').addEventListener('click', openSettings);
    $('#btn-refresh').addEventListener('click', () => refresh(true));
    $('#btn-demo-empty').addEventListener('click', showDemo);
    $('#btn-demo').addEventListener('click', () => (store.state.mode === 'demo' ? leaveDemo() : showDemo()));
    $('#btn-more').addEventListener('click', () => {
      ui.logLimit += 30;
      renderLog(ui.vm);
    });
    $('#btn-weeks-more').addEventListener('click', () => {
      ui.weekLimit += 8;
      renderWeeks(ui.vm);
    });

    $('#quick-form').addEventListener('submit', onQuickSave);
    $('#q-kcal').addEventListener('input', () => { ui.quickDirty = true; updateKcalPill(); });
    $('#q-weight').addEventListener('input', () => { ui.quickDirty = true; });
    $('#q-moods').addEventListener('click', (ev) => {
      const b = ev.target.closest('.qmood');
      if (!b) return;
      const on = b.getAttribute('aria-pressed') !== 'true';
      pressOnly($('#q-moods'), (x) => on && x === b);
      ui.quickDirty = true;
    });
    $('#q-types').addEventListener('click', (ev) => { const b = ev.target.closest('[data-type]'); if (b) onDayType(b); });
    $('#q-more').addEventListener('click', () => openEntry());
    $('#btn-home').addEventListener('click', () => setTab('przeglad', true));
    $('#btn-fx').addEventListener('click', () => {
      const on = document.body.classList.toggle('no-fx') === false;
      $('#btn-fx').setAttribute('aria-pressed', String(on));
      try { localStorage.setItem(FX_KEY, on ? 'on' : 'off'); } catch (_) { /* ignore */ }
    });

    // the dashboard cards: anything with data-detail opens its detail card
    $('#dash').addEventListener('click', (ev) => {
      const t = ev.target.closest('[data-detail]');
      if (!t) return;
      if (t.dataset.detail.startsWith('tab:')) setTab(t.dataset.detail.slice(4), true);
      else openDetail(t.dataset.detail);
    });
    $('#g-range').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-range]');
      if (!b || !ui.vm) return;
      ui.gRange = Number(b.dataset.range);
      try { localStorage.setItem(G_RANGE_KEY, String(ui.gRange)); } catch (_) { /* ignore */ }
      renderGarminPage(ui.vm);
      drawGarminCharts(ui.vm);
    });
    $('#g-cal').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-date]');
      if (!b || b.disabled || !ui.vm) return;
      ui.gDay = b.dataset.date;
      renderGarminDay(ui.vm);
    });
    const shiftMonth = (n) => {
      if (!ui.vm) return;
      ui.gMonth = monthStart(ui.gMonth || monthStart(ui.vm.today), n);
      renderGarminDay(ui.vm);
    };
    $('#g-cal-prev').addEventListener('click', () => shiftMonth(-1));
    $('#g-cal-next').addEventListener('click', () => shiftMonth(1));
    $('#g-cal-today').addEventListener('click', () => {
      if (!ui.vm) return;
      ui.gDay = ui.vm.today;
      ui.gMonth = monthStart(ui.gDay);
      renderGarminDay(ui.vm);
    });
    $('#cal-grid').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-date]');
      if (!b || !ui.vm) return;
      ui.calDay = b.dataset.date;
      $$('#cal-grid [data-date]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      renderCalendarDay(ui.vm);
    });
    [['#cal-prev', -1], ['#cal-next', 1]].forEach(([sel, n]) => $(sel).addEventListener('click', () => {
      ui.calMonth = monthStart(ui.calMonth, n);
      renderCalendar(ui.vm);
    }));
    $('#cal-day').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-cal]');
      if (b) (b.dataset.cal === 'gym' ? openGym : openEntry)(ui.calDay);
    });
    $('#g-dayview').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-edit-day]');
      if (b) openEntry(b.dataset.editDay);
    });
    // a button inside a card that opens another card
    $$('[data-open]').forEach((b) => b.addEventListener('click', () => {
      const from = b.closest('dialog');
      if (from) from.close();
      openDetail(b.dataset.open);
    }));
    $('#act-metric').addEventListener('change', (ev) => {
      ui.metric = METRICS[ev.target.value] ? ev.target.value : 'kcal';
      try { localStorage.setItem(METRIC_KEY, ui.metric); } catch (_) { /* ignore */ }
      renderActivity(ui.vm);
    });
    $('#act-bars').addEventListener('click', (ev) => {
      const b = ev.target.closest('.pb');
      if (!b) return;
      if (b.dataset.date === ui.pick && store.canWrite()) return openEntry(b.dataset.date);
      ui.pick = b.dataset.date;
      ui.pickManual = true;
      placePick(ui.vm);
    });
    $('#act-edit').addEventListener('click', () => openEntry(ui.pick));
    $('#sess-cards').addEventListener('click', (ev) => {
      const c = ev.target.closest('.sess');
      if (!c) return;
      if (c.dataset.new) openGym();
      else if (c.dataset.gym) openGym(c.dataset.date);
      else openEntry(c.dataset.date);
    });
    $('#sess-prev').addEventListener('click', () => { ui.sessPage++; renderSessionsCard(ui.vm); });
    $('#sess-next').addEventListener('click', () => { ui.sessPage = Math.max(0, ui.sessPage - 1); renderSessionsCard(ui.vm); });

    $('#tabs').addEventListener('click', (ev) => {
      const b = ev.target.closest('[role="tab"]');
      if (b) setTab(b.dataset.tab, true);
    });
    ['#f-date', '#g-startDate', '#g-targetDate'].forEach((sel) => DF.datepicker.attach($(sel)));
    bindGym();
    $('#tiles').addEventListener('click', (ev) => {
      const t = ev.target.closest('.tile');
      if (!t) return;
      if (t.dataset.detail.startsWith('tab:')) setTab(t.dataset.detail.slice(4), true);
      else openDetail(t.dataset.detail);
    });
    $$('dialog.detail').forEach((dialog) => {
      $$('[data-close]', dialog).forEach((b) => b.addEventListener('click', () => dialog.close()));
      dialog.addEventListener('click', (ev) => { if (ev.target === dialog) dialog.close(); });
    });

    $('#weeks-list').addEventListener('click', (ev) => {
      const day = ev.target.closest('button.wk-day');
      if (day) openEntry(day.dataset.date);
    });

    $('#range').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-range]');
      if (!b) return;
      ui.range = b.dataset.range === 'all' ? 'all' : Number(b.dataset.range);
      try { localStorage.setItem(RANGE_KEY, JSON.stringify(ui.range)); } catch (_) { /* ignore */ }
      renderCharts(ui.vm);
    });

    $('#log').addEventListener('click', (ev) => {
      const row = ev.target.closest('button.log-row');
      if (row) openEntry(row.dataset.date);
    });

    $('#heatmap').addEventListener('click', (ev) => {
      const cell = ev.target.closest('.hm-cell');
      if (!cell || cell.classList.contains('is-future')) return;
      const key = cell.dataset.key;
      const e = ui.vm.byDate.get(key);
      let text = `${U.fmtDay(key)}: brak wpisu.`;
      if (e) text = `${U.fmtDay(key)}: ${dayDetails(e)}.`;
      $('#heat-caption').textContent = text;
      $$('#heatmap .is-picked').forEach((c) => c.classList.remove('is-picked'));
      cell.classList.add('is-picked');
    });

    $('#badges').addEventListener('click', (ev) => {
      const btn = ev.target.closest('.badge');
      if (!btn) return;
      const b = ui.vm.badges.find((x) => x.id === btn.dataset.id);
      $('#badge-caption').textContent = `${b.title}: ${b.desc.charAt(0).toLowerCase()}${b.desc.slice(1)}. ${b.unlocked ? 'Zdobyta.' : 'Jeszcze do zdobycia.'}`;
    });

    // Entry form
    $('#entry-form').addEventListener('submit', onSave);
    $('#btn-delete').addEventListener('click', onDelete);
    $('#f-date').addEventListener('change', () => {
      const date = $('#f-date').value;
      if (U.isValidKey(date)) fillForm(date, isDirty());
    });
    $$('.day-chip').forEach((b) => b.addEventListener('click', () => {
      const date = U.addDays(U.todayKey(), Number(b.dataset.offset));
      const dirty = isDirty();
      $('#f-date').value = date;
      fillForm(date, dirty);
    }));
    $$('.step').forEach((b) => b.addEventListener('click', () => stepWeight(Number(b.dataset.step))));
    $('#f-kcal').addEventListener('input', () => { updateKcalHint(); updateMacroHint(); });
    S.MACROS.forEach(({ key }) => $(`#f-${key}`).addEventListener('input', updateMacroHint));
    ['#g-protein', '#g-fat', '#g-carbs', '#g-kcal'].forEach((sel) => $(sel).addEventListener('input', updateGoalsMacroHint));
    $('#f-trainings').addEventListener('click', (ev) => {
      const chip = ev.target.closest('.chip');
      if (!chip) return;
      const on = chip.getAttribute('aria-pressed') !== 'true';
      pressOnly($('#f-trainings'), (b) => on && b === chip);
    });
    $('#f-moods').addEventListener('click', (ev) => {
      const mood = ev.target.closest('.mood');
      if (!mood) return;
      const on = mood.getAttribute('aria-pressed') !== 'true';
      pressOnly($('#f-moods'), (b) => on && b === mood);
    });

    // Settings
    $('#gh-form').addEventListener('submit', onSaveToken);
    $('#btn-forget-token').addEventListener('click', onForgetToken);
    $('#goals-form').addEventListener('submit', onSaveGoals);

    // Sheets: close button, backdrop click, Esc (not while saving)
    [entrySheet, settingsSheet].forEach((dialog) => {
      $$('[data-close]', dialog).forEach((b) => b.addEventListener('click', () => closeSheet(dialog)));
      dialog.addEventListener('click', (ev) => { if (ev.target === dialog) closeSheet(dialog); });
      dialog.addEventListener('cancel', (ev) => { if (ui.busy) ev.preventDefault(); });
    });
    entrySheet.addEventListener('close', disarmDelete);

    // "n" opens a new entry on desktop
    document.addEventListener('keydown', (ev) => {
      if (ev.key !== 'n' || ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat) return;
      if (document.querySelector('dialog[open]')) return;
      const t = ev.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (!store.canWrite()) return;
      ev.preventDefault();
      openEntry();
    });

    // Back to the tab after logging something through Claude: pull the new data.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || store.state.mode !== 'github') return;
      if (ui.busy || document.querySelector('dialog[open]')) return;
      if (Date.now() - store.state.loadedAt < 20000) return;
      refresh(false);
    });
  }

  async function loadFonts() {
    if (!document.fonts || !document.fonts.load) return;
    // The sample text pulls in both subsets (Polish letters live in latin-ext).
    const faces = ['400 15px "Outfit"', '500 46px "Outfit"', '600 20px "Outfit"', '400 12px "JetBrains Mono"'];
    await Promise.race([
      Promise.all(faces.map((f) => document.fonts.load(f, 'Aą1'))).catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 1500))
    ]);
  }

  async function init() {
    bind();
    try {
      const saved = JSON.parse(localStorage.getItem(RANGE_KEY) || 'null');
      if (saved === 30 || saved === 90 || saved === 'all') ui.range = saved;
    } catch (_) { /* ignore */ }
    try {
      if (localStorage.getItem(FX_KEY) === 'off') {
        document.body.classList.add('no-fx');
        $('#btn-fx').setAttribute('aria-pressed', 'false');
      }
      const gRange = Number(localStorage.getItem(G_RANGE_KEY));
      if ([7, 30, 90].includes(gRange)) ui.gRange = gRange;
      const metric = localStorage.getItem(METRIC_KEY);
      if (metric && METRICS[metric]) ui.metric = metric;
    } catch (_) { /* ignore */ }
    let tab = 'przeglad';
    try { tab = localStorage.getItem(TAB_KEY) || tab; } catch (_) { /* ignore */ }
    setTab(tab);
    await Promise.all([store.load(), loadFonts()]);
    update('init');
    G.resume();
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  DF.app = { update, compute, openEntry, openSettings };
  init();
})(window.DF = window.DF || {});
