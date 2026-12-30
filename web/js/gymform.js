/* Dziennik formy: the gym form. Two ways in: tapping (sets with weight, reps and RIR, pre-filled from
   the plan and the last time) and text (a note pasted the way it's written on the phone).
   Everything typed or tapped goes to DF.draft right away; GitHub gets it on "Zapisz trening". */
(function (DF) {
  'use strict';

  const U = DF.utils;
  const W = DF.workouts;
  const P = DF.plan;
  const D = DF.draft;
  const store = DF.store;
  const esc = U.escapeHtml;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const icon = (id) => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
  const RIRS = [0, 1, 2, 3, 4];

  let ctx = null; // what the app lends: vm(), toast, busy(), setBusy, openSettings, update, trainingColor, exLine, cmpBadge
  let st = null; // the session in the form (see fresh)
  let armed = null; // the button waiting for a second tap
  let armTimer = 0;
  let sending = false;

  const sheet = $('#gym-sheet');
  const picker = $('#pick-sheet');

  // ---------- the session in the form ----------

  const planLine = (item) => (item.planned ? P.find(st.training, item.planned) : null);
  const setsLeft = (item) => item.sets.filter((x) => !x.done).length;
  const doneSets = (item) => item.sets.filter((x) => x.done);
  const isOpen = (item, i) => st.at === i && !item.raw;

  const resultOf = (item, sets = doneSets(item)) => {
    if (!sets.length) return null;
    const it = W.fromSets(item.name, sets, item.mark);
    if (item.remark) it.remark = item.remark;
    it.key = W.keyOf(item.name);
    it.bw = bodyWeight();
    it.e1rm = W.e1rm(it);
    return it;
  };

  function bodyWeight() {
    const w = DF.stats.weightEntries(ctx.vm().entries).filter((e) => e.date <= st.date).pop();
    return w ? w.weight : ctx.vm().settings.startWeight;
  }

  // The last time: for the plan's exercises only results since the plan count towards the weights.
  function lastOf(item, planOnly) {
    return W.lastResult(ctx.vm().gymAll, W.keyOf(item.name), {
      date: st.date, training: st.training, gym: st.gym, since: planOnly ? P.SINCE : undefined
    });
  }

  // Sets ready to be tapped: last time's weights and reps, a step more after a full range, the plan's
  // start weight the first time.
  function prefill(item, count) {
    const p = planLine(item);
    const own = p && W.keyOf(p.name) === W.keyOf(item.name);
    const last = lastOf(item, own);
    const n = count || item.count || (p ? p.sets : last ? Math.min(4, last.reps.length) : 2);
    const prev = last ? W.setsOf(last) : [];
    const top = last && p && last.date >= P.SINCE && prev.length >= p.sets && prev.every((x) => x.reps >= p.hi);
    item.sets = Array.from({ length: n }, (_, i) => {
      const x = prev[Math.min(i, prev.length - 1)];
      if (!x) return { kg: own ? p.kg : null, reps: p ? p.lo : 8, rir: null, done: false };
      if (top && x.kg != null) return { kg: x.kg + p.step, reps: p.lo, rir: null, done: false };
      return { kg: x.kg, reps: x.reps, rir: null, done: false };
    });
    return item;
  }

  function planItems() {
    const light = P.isLower(st.training) && P.lowerIsLight(ctx.vm().gymAll, st.date);
    st.light = light;
    return P.session(st.training, { gym: st.gym, light, short: st.short })
      .map((e) => prefill({ name: e.name, planned: e.planned, swapped: !!e.swapped, count: e.sets, sets: [] }));
  }

  // A session without a plan (an old name, "Inny"): the exercises of the last one.
  function templateItems() {
    const last = st.training ? W.lastOf(ctx.vm().gymAll, st.training, st.date) : null;
    return last ? last.items.filter((it) => it.key).map((it) => prefill({ name: it.name, planned: null, sets: [] })) : [];
  }

  const buildItems = () => (P.SESSIONS[st.training] ? planItems() : templateItems());

  // Lines from the file → items, sets marked as done. Lines that aren't exercises stay as they are.
  function itemsFrom(lines, training) {
    return lines.map((text) => {
      const p = W.parseLine(text);
      if (!p) return { raw: text, sets: [] };
      return {
        name: p.name, mark: p.mark, remark: p.remark, planned: P.find(training, p.name) ? p.name : null,
        sets: W.setsOf(p).map((x) => Object.assign({ done: true }, x))
      };
    });
  }

  function lines() {
    return st.items.map((item) => (item.raw ? item.raw : (() => { const r = resultOf(item); return r ? W.formatLine(r) : null; })())).filter(Boolean);
  }

  const countDone = () => st.items.reduce((n, it) => n + doneSets(it).length, 0);
  const countAll = () => st.items.reduce((n, it) => n + it.sets.length, 0);

  function suggested() {
    const vm = ctx.vm();
    return P.next(vm.gymAll, vm.settings.trainings, st.date);
  }

  // A form for `date`: the draft, the saved session, or the next one from the queue.
  function load(date) {
    const draft = D.get(date);
    if (draft && Array.isArray(draft.items)) {
      st = draft;
      return;
    }
    const e = ctx.vm().byDate.get(date) || null;
    const saved = e && Array.isArray(e.workout) && e.workout.length ? e.workout : null;
    st = {
      date, training: e && e.training && !W.CARDIO.test(e.training) ? e.training : null, gym: saved ? W.gymOf(e) : null,
      short: false, mode: 'tap', text: '', items: [], at: 0,
      editDate: saved ? date : null, touched: false, startedAt: Date.now()
    };
    if (saved) {
      st.items = itemsFrom(saved, st.training);
      st.at = -1;
    } else {
      if (!st.training) st.training = (suggested() || {}).training || null;
      st.items = buildItems();
    }
  }

  // Every change ends here: the draft is on the phone before the finger is off the screen.
  let warned = false;
  function changed() {
    st.touched = true;
    st.open = sheet.open;
    if (!D.put(st) && !warned) {
      warned = true;
      ctx.toast('Ta przeglądarka nie pozwala zapisać szkicu. Nie wychodź z aplikacji przed zapisaniem treningu.', null, true);
    }
    foot();
  }

  // ---------- drawing ----------

  const pressed = (on) => ` aria-pressed="${!!on}"`;

  function gyms() {
    const from = U.addDays(st.date, -120);
    const used = ctx.vm().gymAll.filter((s) => s.gym && s.date >= from).map((s) => s.gym);
    return [...new Set([...P.GYMS, ...used, ...(st.gym ? [st.gym] : [])])];
  }

  function draw() {
    const vm = ctx.vm();
    $('#gym-title').textContent = st.editDate ? 'Edytuj trening' : 'Trening';
    $('#w-delete').hidden = !st.editDate;
    disarm();
    $('#w-error').hidden = true;
    const input = $('#w-date');
    input.max = U.todayKey();
    if (input.value !== st.date) input.value = st.date;
    $$('.gym-day').forEach((b) => b.setAttribute('aria-pressed', String(st.date === U.addDays(U.todayKey(), Number(b.dataset.offset)))));

    const s = vm.settings;
    const names = s.trainings.filter((t) => !W.CARDIO.test(t));
    if (st.training && !names.includes(st.training)) names.push(st.training);
    $('#w-trainings').innerHTML = names.map((t) =>
      `<button type="button" class="chip" data-training="${esc(t)}"${pressed(t === st.training)}><i class="dot t-${ctx.trainingColor(t, s)}"></i>${esc(t)}</button>`).join('');
    const next = suggested();
    const sick = P.sickBlock(vm.entries, st.date);
    const hint = [];
    if (sick) hint.push(`Coś Cię bierze: siłownia najwcześniej ${U.fmtDay(sick.back)}.`);
    const light = st.light && P.isLower(st.training) && !st.editDate;
    if (!st.editDate && next) hint.push(`Kolejka: ${next.training}${next.why && !(light && P.isLower(next.training)) ? ` (${next.why})` : ''}.`);
    if (light) hint.push('Nogi po przerwie: po 1 serii, RIR 3.');
    $('#w-queue').textContent = hint.join(' ');
    $('#w-queue').classList.toggle('is-over', !!sick);
    $('#w-variant').hidden = !P.isLower(st.training) || !!st.editDate;
    $$('#w-variant [data-short]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.short === '1') === !!st.short)));

    $('#w-gyms').innerHTML = gyms().map((g) => `<button type="button" class="chip" data-gym="${esc(g)}"${pressed(g === st.gym)}>${esc(g)}</button>`).join('') +
      '<button type="button" class="chip" data-gym-other aria-pressed="false">Inna</button>';
    $('#w-gym-other').hidden = true;
    drawSetup();
    drawMode();
  }

  function drawSetup() {
    $('#w-setup-text').textContent = [U.fmtDay(st.date), st.training || 'bez nazwy', st.gym || 'wybierz siłownię'].join(' · ');
  }

  function drawMode() {
    const tap = st.mode !== 'text';
    $$('#w-mode button').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.mode === 'tap') === tap)));
    $('#w-tap').hidden = !tap;
    $('#w-note').hidden = tap;
    if (tap) drawItems();
    else {
      if ($('#w-text').value !== st.text) $('#w-text').value = st.text;
      drawPreview();
    }
    foot();
  }

  function drawItems() {
    $('#w-items').innerHTML = st.items.map(itemHtml).join('') ||
      '<p class="hint">Dodaj pierwsze ćwiczenie albo wklej notatkę w zakładce „Tekst”.</p>';
  }

  function drawItem(i) {
    const el = $(`#w-items [data-i="${i}"]`);
    if (el) el.outerHTML = itemHtml(st.items[i], i);
  }

  // Numbers from the state back into the fields: "17.50" → "17,5", and the sets that follow the first one.
  function tidyInputs(card) {
    const item = st.items[Number(card.dataset.i)];
    $$('[data-field]', card).forEach((el) => {
      const x = item.sets[Number(el.dataset.k)];
      el.value = el.dataset.field === 'kg' ? kgText(x.kg) : String(x.reps);
    });
  }

  function goal(item) {
    const p = planLine(item);
    if (!p) return '';
    return `${item.count || p.sets} × ${p.lo}–${p.hi}, RIR ${st.light && P.isLower(st.training) ? '3' : p.rir}${p.note ? `, ${p.note}` : ''}`;
  }

  const kgText = (kg) => (kg == null ? '' : W.fmtKg(kg));

  function itemHtml(item, i) {
    if (item.raw) {
      return `<div class="gx is-raw" data-i="${i}"><span class="ex-raw">${esc(item.raw)}</span>` +
        `<button type="button" class="link" data-act="drop">Usuń</button></div>`;
    }
    const done = doneSets(item);
    const full = !setsLeft(item) && item.sets.length > 0;
    const open = isOpen(item, i);
    const g = goal(item);
    const sub = done.length && !open ? W.describe(resultOf(item)) : g ? `cel ${g}` : `${item.sets.length} ${U.plural(item.sets.length, 'seria', 'serie', 'serii')}`;
    const head = `<button type="button" class="gx-head" data-act="open" aria-expanded="${open}">` +
      `<span class="gx-state" aria-hidden="true">${full ? icon('i-check') : `${done.length}/${item.sets.length}`}</span>` +
      `<span class="gx-name"><b>${esc(item.name)}</b><small>${esc(sub)}</small></span>${icon('i-chev')}</button>`;
    return `<div class="gx${open ? ' is-open' : ''}${full ? ' is-done' : ''}" data-i="${i}">${head}${open ? bodyHtml(item, i) : ''}</div>`;
  }

  function bodyHtml(item, i) {
    const last = lastOf(item, false);
    const info = [];
    info.push(last
      ? `<span>ostatnio ${esc(U.fmtShort(last.date))}${last.gym ? `, ${esc(last.gym)}` : ''}: <b>${esc(W.describe(last))}</b></span>`
      : '<span>pierwszy raz</span>');
    if (item.planned && W.keyOf(item.planned) !== W.keyOf(item.name)) {
      info.push(`<span>zamiast: ${esc(item.planned)}${item.swapped ? ` (nie ma w: ${esc(st.gym || '')})` : ''}</span>`);
    }
    const sets = item.sets.map((x, k) => setHtml(x, k)).join('');
    return `<div class="gx-body"><p class="gx-info">${info.join('')}</p>${sets}` +
      `<p class="gx-verdict" aria-live="polite">${verdict(item, last)}</p>` +
      '<div class="gx-actions">' +
        `<button type="button" class="link" data-act="swap">${icon('i-refresh')}Zamień</button>` +
        `<button type="button" class="link" data-act="add-set">${icon('i-plus')}Seria</button>` +
        (item.sets.length > 1 ? `<button type="button" class="link" data-act="cut-set">${icon('i-minus')}Seria</button>` : '') +
        '<button type="button" class="link" data-act="drop">Usuń</button>' +
      '</div>' +
      (i < st.items.length - 1 || st.items.some((x) => !x.raw && setsLeft(x) && x !== item) ? '<button type="button" class="btn btn-outline gx-next" data-act="next">Dalej</button>' : '') +
      '</div>';
  }

  function setHtml(x, k) {
    const step = (act, d, id, label) => `<button type="button" class="step" data-act="${act}" data-k="${k}" data-d="${d}" aria-label="${label}">${icon(id)}</button>`;
    return `<div class="gset${x.done ? ' is-done' : ''}" data-set="${k}"><p class="gset-n">Seria ${k + 1}</p>` +
      '<div class="gset-nums">' +
        `<div class="gnum">${step('kg', -1, 'i-minus', 'Mniejszy ciężar')}<div class="with-unit is-narrow"><input inputmode="decimal" autocomplete="off" enterkeyhint="done" data-field="kg" data-k="${k}" value="${esc(kgText(x.kg))}" placeholder="–" aria-label="Seria ${k + 1}, ciężar w kg"><span class="unit">kg</span></div>${step('kg', 1, 'i-plus', 'Większy ciężar')}</div>` +
        `<div class="gnum">${step('reps', -1, 'i-minus', 'Mniej powtórzeń')}<div class="with-unit is-narrow"><input inputmode="numeric" autocomplete="off" enterkeyhint="done" data-field="reps" data-k="${k}" value="${x.reps}" aria-label="Seria ${k + 1}, powtórzenia"><span class="unit">×</span></div>${step('reps', 1, 'i-plus', 'Więcej powtórzeń')}</div>` +
      '</div>' +
      `<div class="grir" role="group" aria-label="Seria ${k + 1}, powtórzenia w zapasie"><span>RIR</span>` +
        RIRS.map((q) => `<button type="button" data-act="rir" data-k="${k}" data-q="${q}"${pressed(x.done && x.rir === q)}>${q}</button>`).join('') +
      '</div></div>';
  }

  // Under the sets: the e1RM of what's done, and what to do next time once every set is in.
  function verdict(item, last) {
    const r = resultOf(item);
    if (!r) return '<span class="is-wait">Stuknij RIR, żeby zaliczyć serię.</span>';
    const parts = [];
    if (r.e1rm != null) {
      parts.push(`e1RM ${U.fmt1(r.e1rm)} kg${last && last.e1rm != null ? ` (ostatnio ${U.fmt1(last.e1rm)})` : ''}.`);
    }
    const p = planLine(item);
    if (p && !setsLeft(item) && !(st.light && P.isLower(st.training)) && item.sets.length >= p.sets) {
      const kg = r.kg;
      if (item.sets.every((x) => x.reps >= p.hi)) {
        parts.push(kg != null && p.step ? `Góra zakresu: następnym razem ${W.fmtKg(kg + p.step)} kg.` : 'Góra zakresu: czas na trudniejszą wersję.');
      } else if (item.sets.some((x) => x.reps < p.lo)) {
        parts.push('Poniżej zakresu: następnym razem trochę lżej albo ten sam ciężar do skutku.');
      } else {
        parts.push(`Zostań${kg != null ? ` na ${W.fmtKg(kg)} kg` : ''} i dołóż powtórzenie.`);
      }
    }
    return esc(parts.join(' '));
  }

  function foot() {
    const save = $('#w-save');
    if (ctx.busy()) return;
    save.textContent = st.mode === 'text' || !countAll() ? 'Zapisz trening' : `Zapisz trening (${countDone()}/${countAll()})`;
    $('#w-saved').textContent = st.touched ? 'Szkic jest na telefonie. Możesz wyjść z aplikacji.' : '';
  }

  // ---------- text mode ----------

  function readText() {
    return W.parseText(st.text, {
      today: U.todayKey(),
      trainings: ctx.vm().settings.trainings,
      fallback: { date: st.date, training: st.training }
    });
  }

  function drawPreview() {
    const vm = ctx.vm();
    const days = readText();
    const html = days.map((d) => {
      const prev = W.lastBefore(vm.gymAll.filter((x) => x.date !== d.date), d.date);
      const existing = vm.byDate.get(d.date);
      const overwrite = existing && Array.isArray(existing.workout) && existing.workout.length && d.date !== st.editDate;
      const list = d.lines.map((l) => {
        if (!l.ok) return `<li class="is-bad"><span class="ex-raw">${esc(l.text)}</span><span class="cmp is-bad">nie rozpoznano, zapisze się jako tekst</span></li>`;
        const it = Object.assign({ key: W.keyOf(l.ex.name), text: l.text, bw: bodyWeight() }, l.ex);
        const last = prev.get(it.key);
        const was = last ? `<small class="was">ostatnio ${esc(U.fmtShort(last.date))}: ${esc(W.describe(last))}</small>` : '';
        return `<li>${ctx.exLine(it)}${ctx.cmpBadge(W.compare(last || null, it))}${was}</li>`;
      }).join('');
      const head = `${esc(U.fmtDay(d.date))}${d.training ? `, ${esc(d.training)}` : ''}`;
      return `<section class="pv-day"><h3>${head}${overwrite ? ' <span class="cmp is-down">zastąpi zapisany</span>' : ''}</h3>` +
        (d.lines.length ? `<ul>${list}</ul>` : '<p class="hint">Brak ćwiczeń: ten dzień zostanie pominięty.</p>') + '</section>';
    }).join('');
    $('#w-preview').innerHTML = html;
  }

  function setMode(mode) {
    if (mode === st.mode) return;
    if (mode === 'text') {
      if (countDone() || st.items.some((x) => x.raw)) st.text = lines().join('\n');
    } else if (st.text.trim()) {
      const days = readText().filter((d) => d.lines.length);
      if (days.length > 1 || (days[0] && days[0].header)) {
        ctx.toast('Ta notatka ma własne daty. Zapisz ją w zakładce „Tekst”.');
        return;
      }
      // What was tapped but not done yet stays on the list after the lines from the text.
      const typed = days.length ? itemsFrom(days[0].lines.map((l) => l.text), st.training) : [];
      typed.forEach((x) => {
        const before = st.items.find((y) => y.name && x.name && W.keyOf(y.name) === W.keyOf(x.name));
        if (before && before.sets.length > x.sets.length) x.sets = x.sets.concat(before.sets.slice(x.sets.length).filter((y) => !y.done));
      });
      const have = new Set(typed.filter((x) => x.name).map((x) => W.keyOf(x.name)));
      const waiting = st.items.filter((x) => !x.raw && !have.has(W.keyOf(x.name)) && !doneSets(x).length);
      st.items = typed.concat(waiting);
      st.at = st.items.findIndex((x) => !x.raw && setsLeft(x));
    }
    st.mode = mode;
    changed();
    drawMode();
  }

  // ---------- changes ----------

  function setField(i, k, field, raw) {
    const item = st.items[i];
    const x = item.sets[k];
    if (field === 'kg') {
      const v = U.parseNumber(raw);
      x.kg = v != null && v >= 0 && v <= 600 ? Math.round(v * 100) / 100 : null;
      x.by = 'hand';
      // The sets after it that weren't touched take the same weight.
      item.sets.slice(k + 1).forEach((y) => { if (!y.done && y.by !== 'hand') y.kg = x.kg; });
    } else {
      const v = U.parseNumber(raw);
      x.reps = v != null ? U.clamp(Math.round(v), 1, 200) : x.reps;
      x.by = x.by || 'reps';
    }
  }

  function stepSize(item) {
    const p = planLine(item);
    if (p && p.step) return p.step;
    return /^db\b/i.test(item.name) ? 2 : 2.5;
  }

  function goTo(i) {
    const before = st.at;
    st.at = before === i ? -1 : i;
    drawItem(before);
    if (i !== before) drawItem(i);
    changed();
    if (st.at >= 0) {
      const el = $(`#w-items [data-i="${st.at}"]`);
      if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  function onAct(b) {
    const card = b.closest('[data-i]');
    const i = Number(card.dataset.i);
    const item = st.items[i];
    const k = Number(b.dataset.k);
    const act = b.dataset.act;
    if (act === 'open') return goTo(i);
    if (act === 'rir') {
      const q = Number(b.dataset.q);
      const x = item.sets[k];
      const off = x.done && x.rir === q;
      x.done = !off;
      x.rir = off ? null : q;
      if (x.done) $('#w-setup').open = false;
    } else if (act === 'kg') {
      const x = item.sets[k];
      setField(i, k, 'kg', Math.max(0, (x.kg || 0) + Number(b.dataset.d) * stepSize(item)));
    } else if (act === 'reps') {
      setField(i, k, 'reps', Math.max(1, item.sets[k].reps + Number(b.dataset.d)));
    } else if (act === 'add-set') {
      const x = item.sets[item.sets.length - 1] || { kg: null, reps: 8 };
      item.sets.push({ kg: x.kg, reps: x.reps, rir: null, done: false });
    } else if (act === 'cut-set') {
      item.sets.pop();
    } else if (act === 'swap') {
      return openPicker(i);
    } else if (act === 'drop') {
      if (doneSets(item).length && !arm(b, 'Na pewno?')) return;
      st.items.splice(i, 1);
      if (st.at === i) st.at = -1;
      else if (st.at > i) st.at--;
      changed();
      return drawItems();
    } else if (act === 'next') {
      const order = [...st.items.keys()];
      const rest = order.slice(i + 1).concat(order.slice(0, i));
      const to = rest.find((j) => !st.items[j].raw && setsLeft(st.items[j]));
      if (to == null) return goTo(i);
      return goTo(to);
    }
    drawItem(i);
    changed();
  }

  // Another session, gym or variant: what's already done stays, the rest is laid out again.
  function rebuild() {
    if (st.editDate) return;
    const done = st.items.filter((x) => x.raw || doneSets(x).length);
    if (!done.length) {
      st.items = buildItems();
      st.at = 0;
      return;
    }
    const have = new Set(done.filter((x) => x.name).flatMap((x) => [W.keyOf(x.name), x.planned ? W.keyOf(x.planned) : '']));
    const mine = st.items.filter((x) => x.own && !doneSets(x).length); // added by hand
    st.items = done.concat(buildItems().filter((x) => !have.has(W.keyOf(x.name)) && !have.has(W.keyOf(x.planned || ''))), mine);
    st.at = st.items.findIndex((x) => !x.raw && setsLeft(x));
  }

  function pickDate(date) {
    if (!U.isValidKey(date) || date > U.todayKey() || date === st.date) return;
    const other = ctx.vm().byDate.get(date);
    // Nothing tapped yet, or that day has its own draft or session: show that day.
    if (!st.touched || D.get(date) || (other && other.workout && !st.editDate)) {
      if (st.touched) ctx.toast('Szkic poprzedniego dnia został na telefonie.');
      load(date);
      return draw();
    }
    D.remove(st.date);
    st.date = date;
    changed();
    draw();
  }

  // ---------- the exercise picker ----------

  let pickFor = -1; // index of the exercise being swapped, -1 = adding a new one

  function openPicker(i) {
    pickFor = i;
    $('#pick-title').textContent = i >= 0 ? `Zamień: ${st.items[i].name}` : 'Dodaj ćwiczenie';
    $('#pick-search').value = '';
    drawPicker();
    picker.showModal();
  }

  function drawPicker() {
    const q = $('#pick-search').value.trim();
    const key = W.keyOf(q);
    const used = new Set(st.items.filter((x) => x.name).map((x) => W.keyOf(x.name)));
    const item = pickFor >= 0 ? st.items[pickFor] : null;
    const p = item ? planLine(item) : null;
    const subs = p ? [p.name, ...p.subs] : [];
    const seen = new Set(item ? [W.keyOf(item.name)] : []);
    const take = (names, max) => names.filter((n) => {
      const k = W.keyOf(n);
      if (seen.has(k) || (q && !k.includes(key))) return false;
      seen.add(k);
      return true;
    }).slice(0, max);
    const vm = ctx.vm();
    const groups = [
      ['Zamienniki z planu', take(subs, 9)],
      ['Reszta planu', take(P.names(), q ? 20 : 12)],
      ['Z Twojej historii', take(W.byRecent(vm.gym, vm.exercises).map((x) => x.name), q ? 20 : 16)]
    ];
    const row = (n) => {
      const last = W.lastResult(vm.gymAll, W.keyOf(n), { date: st.date, gym: st.gym });
      return `<button type="button" class="pick" data-name="${esc(n)}"><b>${esc(n)}</b><small>${last ? esc(`${U.fmtShort(last.date)}: ${W.describe(last)}`) : 'pierwszy raz'}${used.has(W.keyOf(n)) ? ' · już na liście' : ''}</small></button>`;
    };
    const own = q && !groups.some(([, list]) => list.some((n) => W.keyOf(n) === key))
      ? `<button type="button" class="pick is-own" data-name="${esc(q)}"><b>Dodaj „${esc(q)}”</b><small>nowe ćwiczenie</small></button>` : '';
    $('#pick-list').innerHTML = own + groups.filter(([, list]) => list.length)
      .map(([title, list]) => `<section><h3>${title}</h3>${list.map(row).join('')}</section>`).join('');
  }

  function choose(name) {
    const clean = name.replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!clean || W.parseLine(`${clean} - 1x1`) === null) return;
    picker.close();
    if (pickFor >= 0) {
      const item = st.items[pickFor];
      item.name = clean;
      item.swapped = false;
      item.sets = doneSets(item);
      const want = (planLine(item) || { sets: 2 }).sets;
      if (item.sets.length < (item.count || want)) {
        const rest = prefill({ name: clean, planned: item.planned, sets: [] }, (item.count || want) - item.sets.length).sets;
        item.sets = item.sets.concat(rest);
      }
      st.at = pickFor;
    } else {
      st.items.push(prefill({ name: clean, planned: P.find(st.training, clean) ? clean : null, own: true, sets: [] }));
      st.at = st.items.length - 1;
    }
    changed();
    drawItems();
    const el = $(`#w-items [data-i="${st.at}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  }

  // ---------- two-tap buttons ----------

  function disarm() {
    clearTimeout(armTimer);
    if (armed && armed.isConnected) {
      armed.textContent = armed.dataset.was;
      armed.classList.remove('is-armed');
    }
    armed = null;
  }

  // The first tap asks, the second within 4 s does it.
  function arm(b, text) {
    if (armed === b) {
      disarm();
      return true;
    }
    disarm();
    armed = b;
    b.dataset.was = b.textContent;
    b.textContent = text;
    b.classList.add('is-armed');
    armTimer = setTimeout(disarm, 4000);
    return false;
  }

  // ---------- saving ----------

  const fail = (text) => { const el = $('#w-error'); el.hidden = false; el.textContent = text; el.scrollIntoView({ block: 'nearest' }); };

  function progressCount(days) {
    let ups = 0;
    days.forEach((d) => {
      const prev = W.lastBefore(ctx.vm().gymAll.filter((x) => x.date !== d.date), d.date);
      d.lines.forEach((text) => {
        const p = W.parseLine(text);
        if (p && W.compare(prev.get(W.keyOf(p.name)) || null, Object.assign({ bw: bodyWeight() }, p)).dir === 'up') ups++;
      });
    });
    return ups;
  }

  async function onSave(ev) {
    ev.preventDefault();
    if (ctx.busy()) return;
    const btn = $('#w-save');
    $('#w-error').hidden = true;
    let list;
    if (st.mode === 'text') {
      const days = readText().filter((d) => d.lines.length);
      if (!days.length) return fail('Wpisz przynajmniej jedno ćwiczenie, np. „Pull up 20 - 2x6 (RIR 1), 1x5 (RIR 0)”.');
      if (days.some((d) => d.date > U.todayKey())) return fail('Trening nie może być z przyszłości.');
      list = days.map((d) => ({ date: d.date, training: d.training, gym: d.header ? null : st.gym, lines: d.lines.map((l) => l.text) }));
    } else {
      // Weight or reps changed by hand but no RIR: ask once instead of dropping the set quietly.
      const loose = st.items.flatMap((it) => it.sets.filter((x) => !x.done && x.by).map(() => it.name));
      if (loose.length && !btn.dataset.sure) {
        btn.dataset.sure = '1';
        return fail(`Bez RIR, więc się nie zapiszą: ${[...new Set(loose)].join(', ')}. Stuknij RIR przy tych seriach albo jeszcze raz „Zapisz trening”.`);
      }
      const all = lines();
      if (!all.length) return fail('Stuknij RIR przynajmniej przy jednej serii.');
      list = [{ date: st.date, training: st.training, gym: st.gym, lines: all }];
    }
    delete btn.dataset.sure;
    // An edited day moved to another date: the old day loses its session.
    if (st.editDate && !list.some((d) => d.date === st.editDate) && (st.mode !== 'text' || list.length === 1)) list.push({ date: st.editDate, lines: [] });

    const real = list.filter((d) => d.lines.length);
    const ups = progressCount(real);
    const what = real.length === 1 ? 'Trening zapisany' : `Zapisano ${real.length} ${U.plural(real.length, 'trening', 'treningi', 'treningów')}`;
    const date = st.date;
    ctx.setBusy(true, btn, 'Zapisuję…');
    try {
      const res = await store.saveWorkouts(list);
      ctx.setBusy(false, btn);
      D.dequeue(D.queue().filter((d) => list.some((x) => x.date === d.date))); // an older version waiting for the internet
      finish(date);
      ctx.toast(res.unchanged ? 'Bez zmian' : `${what}.${ups ? ` ${ups} ${U.plural(ups, 'progres', 'progresy', 'progresów')}.` : ''}`);
    } catch (e) {
      ctx.setBusy(false, btn);
      if (e.kind === 'network' && D.enqueue(list)) {
        finish(date);
        ctx.toast('Brak internetu. Trening jest na telefonie, wyślę go sam, gdy wróci zasięg.');
        return;
      }
      foot();
      fail(`${e.message} Szkic został na telefonie.`);
    }
  }

  function finish(date) {
    D.remove(date);
    st = null;
    sheet.close();
    ctx.update('save', {});
  }

  async function onDelete() {
    const b = $('#w-delete');
    if (!arm(b, 'Na pewno usunąć?')) return;
    const date = st.editDate;
    ctx.setBusy(true, b, 'Usuwam…');
    try {
      await store.saveWorkouts([{ date, lines: [] }]);
      ctx.setBusy(false, b);
      D.dequeue(D.queue().filter((d) => d.date === date));
      finish(date);
      ctx.toast('Trening usunięty');
    } catch (e) {
      ctx.setBusy(false, b);
      fail(e.message);
    }
  }

  // Sends what waited for the internet. Quiet: it runs on its own when the app opens or the signal is back.
  async function flush(manual) {
    const list = D.queue();
    if (!list.length || sending || ctx.busy() || !store.canWrite()) return;
    sending = true;
    let error = null;
    try {
      await store.saveWorkouts(list);
      D.dequeue(list);
    } catch (e) {
      error = e;
    }
    sending = false;
    if (!error) {
      ctx.toast(list.length === 1 ? 'Zaległy trening wysłany.' : 'Zaległe treningi wysłane.');
      if (sheet.open) drawBar();
      else ctx.update('save', {});
    } else {
      if (manual) ctx.toast(error.message, null, true);
      drawBar();
    }
  }

  // ---------- the bar under the header ----------

  const clock = (ms) => { const d = new Date(ms); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };

  function drawBar() {
    const draft = D.latest();
    const waiting = D.queue().filter((d) => d.lines.length);
    const rows = [];
    if (draft) {
      const n = (draft.items || []).reduce((s, it) => s + it.sets.filter((x) => x.done).length, 0);
      const when = draft.date === U.todayKey() ? `od ${clock(draft.startedAt)}` : U.fmtDay(draft.date);
      const label = D.isFresh(draft) ? 'Trening w toku' : 'Niedokończony trening';
      rows.push(`<div class="banner-inner is-draft"><p><b>${label}: ${esc(draft.training || 'bez nazwy')}</b>, ${esc(when)}${n ? `, ${n} ${U.plural(n, 'seria', 'serie', 'serii')}` : ''}</p>` +
        `<span><button type="button" class="link" data-bar="drop" data-date="${draft.date}">Odrzuć</button><button type="button" class="banner-action" data-bar="open" data-date="${draft.date}">Wróć</button></span></div>`);
    }
    if (waiting.length) {
      rows.push(`<div class="banner-inner is-draft"><p><b>Czeka na internet:</b> trening z ${esc(waiting.map((d) => U.fmtShort(d.date)).join(', '))}</p>` +
        '<span><button type="button" class="banner-action" data-bar="send">Wyślij teraz</button></span></div>');
    }
    const bar = $('#draft-bar');
    bar.hidden = !rows.length;
    bar.innerHTML = rows.join('');
  }

  // ---------- opening ----------

  function open(date) {
    if (!store.canWrite()) {
      ctx.toast('Dodaj token w ustawieniach, żeby zapisywać treningi.');
      ctx.openSettings();
      return;
    }
    const draft = date ? null : D.latest();
    load(date || (draft && D.isFresh(draft) ? draft.date : U.todayKey()));
    delete $('#w-save').dataset.sure;
    $('#w-setup').open = !countDone();
    draw();
    if (!sheet.open) sheet.showModal();
    if (st.touched) changed(); // remembers that the form is open
    const at = $('#w-items .gx.is-open');
    if (at && countDone()) at.scrollIntoView({ block: 'nearest' });
  }

  // After the app starts: the form comes back if the phone killed the app in the middle of a session.
  function resume() {
    drawBar();
    const draft = D.latest();
    if (draft && D.wantsReopen(draft) && store.canWrite() && !document.querySelector('dialog[open]')) {
      open(draft.date);
      ctx.toast('Wracasz do niedokończonego treningu.');
    }
    flush();
  }

  function init(lent) {
    ctx = lent;
    DF.datepicker.attach($('#w-date'));
    $('#gym-form').addEventListener('submit', onSave);
    $('#w-delete').addEventListener('click', onDelete);
    $('#w-date').addEventListener('change', () => pickDate($('#w-date').value));
    $$('.gym-day').forEach((b) => b.addEventListener('click', () => pickDate(U.addDays(U.todayKey(), Number(b.dataset.offset)))));
    $('#w-trainings').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-training]');
      if (!b || b.dataset.training === st.training) return;
      st.training = b.dataset.training;
      rebuild();
      changed();
      draw();
    });
    $('#w-variant').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-short]');
      if (!b) return;
      st.short = b.dataset.short === '1';
      rebuild();
      changed();
      draw();
    });
    const setGym = (gym) => {
      st.gym = gym || null;
      rebuild();
      changed();
      draw();
    };
    $('#w-gyms').addEventListener('click', (ev) => {
      if (ev.target.closest('[data-gym-other]')) {
        $('#w-gym-other').hidden = false;
        $('#w-gym-other').value = '';
        $('#w-gym-other').focus();
        return;
      }
      const b = ev.target.closest('[data-gym]');
      if (b) setGym(b.dataset.gym === st.gym ? null : b.dataset.gym);
    });
    $('#w-gym-other').addEventListener('change', (ev) => {
      const name = ev.target.value.replace(/\s+/g, ' ').trim().slice(0, 40);
      if (name) setGym(gyms().find((g) => g.toLowerCase() === name.toLowerCase()) || name);
    });
    $('#w-gym-other').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); ev.target.blur(); } });
    $('#w-mode').addEventListener('click', (ev) => { const b = ev.target.closest('[data-mode]'); if (b) setMode(b.dataset.mode); });
    $('#w-text').addEventListener('input', () => { st.text = $('#w-text').value; changed(); drawPreview(); });
    const items = $('#w-items');
    items.addEventListener('click', (ev) => { const b = ev.target.closest('[data-act]'); if (b) onAct(b); });
    items.addEventListener('focusin', (ev) => { if (ev.target.matches('input')) ev.target.select(); });
    items.addEventListener('input', (ev) => {
      const el = ev.target.closest('[data-field]');
      if (!el) return;
      setField(Number(el.closest('[data-i]').dataset.i), Number(el.dataset.k), el.dataset.field, el.value);
      changed();
    });
    items.addEventListener('change', (ev) => {
      const el = ev.target.closest('[data-field]');
      if (el) tidyInputs(el.closest('[data-i]')); // in place: redrawing here would swallow the tap that ended the typing
    });
    items.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.matches('input')) { ev.preventDefault(); ev.target.blur(); } });
    $('#w-add').addEventListener('click', () => openPicker(-1));
    $('#pick-search').addEventListener('input', drawPicker);
    $('#pick-form').addEventListener('submit', (ev) => { ev.preventDefault(); const first = $('#pick-list .pick'); if (first && $('#pick-search').value.trim()) choose(first.dataset.name); });
    $('#pick-list').addEventListener('click', (ev) => { const b = ev.target.closest('[data-name]'); if (b) choose(b.dataset.name); });

    $$('[data-close]', sheet).forEach((b) => b.addEventListener('click', () => { if (!ctx.busy()) sheet.close(); }));
    sheet.addEventListener('click', (ev) => { if (ev.target === sheet && !ctx.busy()) sheet.close(); });
    sheet.addEventListener('cancel', (ev) => { if (ctx.busy()) ev.preventDefault(); });
    sheet.addEventListener('close', () => {
      disarm();
      if (st && st.touched && D.get(st.date)) {
        st.open = false;
        D.put(st);
      }
      st = null;
      drawBar();
    });
    $$('[data-close]', picker).forEach((b) => b.addEventListener('click', () => picker.close()));
    picker.addEventListener('click', (ev) => { if (ev.target === picker) picker.close(); });
    picker.addEventListener('close', (ev) => ev.stopPropagation());

    $('#draft-bar').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-bar]');
      if (!b) return;
      if (b.dataset.bar === 'open') open(b.dataset.date);
      else if (b.dataset.bar === 'send') flush(true);
      else if (arm(b, 'Na pewno?')) { D.remove(b.dataset.date); drawBar(); }
    });
    window.addEventListener('online', () => flush());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') flush(); });
  }

  DF.gymForm = { init, open, resume, drawBar, flush };
})(window.DF = window.DF || {});
