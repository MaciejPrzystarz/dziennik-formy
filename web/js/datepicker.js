/* Dziennik formy: month grids that start on Monday, with Polish holidays, and a date field built on
   one. The browser's own date picker follows the phone's language, this one is always Polish. */
(function (DF) {
  'use strict';

  const U = DF.utils;
  const esc = U.escapeHtml;
  const LONG = ['poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota', 'niedziela'];
  const HEAD = `<div class="g-cal-wd" aria-hidden="true">${U.WEEKDAYS.map((d) => `<span>${d}</span>`).join('')}</div>`;

  // Cells of the month of `first`. `cell(key)` returns { cls, label, inner, disabled, pressed } extras.
  function grid(first, cell) {
    const today = U.todayKey();
    const out = [];
    for (let i = 0; i < U.weekdayIndex(first); i++) out.push('<span class="g-cal-cell is-pad" aria-hidden="true"></span>');
    U.dayRange(first, U.addDays(U.monthStart(first, 1), -1)).forEach((key) => {
      const c = cell(key) || {};
      const holiday = U.holidayName(key);
      const cls = ['g-cal-cell'];
      if (key === today) cls.push('is-today');
      if (holiday || U.weekdayIndex(key) === 6) cls.push('is-red');
      if (c.cls) cls.push(c.cls);
      const label = [`${LONG[U.weekdayIndex(key)]}, ${U.fmtLong(key, true)}`, holiday, c.label].filter(Boolean).join(', ');
      out.push(`<button type="button" class="${cls.join(' ')}" data-date="${key}" aria-pressed="${!!c.pressed}"${c.disabled ? ' disabled' : ''}` +
        ` aria-label="${esc(label)}"><span>${U.fromKey(key).getDate()}</span>${c.inner || ''}</button>`);
    });
    return out.join('');
  }

  const icon = (id) => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;

  // Turns <input id="x"> into a button that shows the date in Polish and opens a month under it. The
  // input stays as the value: code that reads or sets `.value` and listens for `change` works as before.
  function attach(input) {
    let month = null;
    const wrap = document.createElement('div');
    wrap.className = 'datepick';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'date-btn';
    btn.id = `${input.id}-btn`;
    btn.setAttribute('aria-expanded', 'false');
    const pop = document.createElement('div');
    pop.className = 'date-pop';
    pop.hidden = true;
    input.type = 'hidden';
    input.after(wrap);
    wrap.append(btn);
    // The month opens under the whole row, so the "Dziś" and "Wczoraj" chips stay where they were.
    (input.closest('.date-row') || wrap).after(pop);
    const label = document.querySelector(`label[for="${input.id}"]`);
    if (label) label.htmlFor = btn.id;

    const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    const value = () => native.get.call(input);

    function show() {
      const v = value();
      const ok = U.isValidKey(v);
      btn.innerHTML = `${icon('i-weeks')}<span>${ok ? `${esc(U.WEEKDAYS[U.weekdayIndex(v)])}, ${esc(U.fmtLong(v))}` : 'Wybierz dzień'}</span>`;
    }

    function render() {
      const max = input.max || '';
      pop.innerHTML = `<div class="g-cal-head"><button type="button" class="icon-btn" data-shift="-1" aria-label="Poprzedni miesiąc">${icon('i-arrow-l')}</button>` +
        `<p class="g-cal-title" aria-live="polite">${esc(U.monthTitle(month))}</p>` +
        `<button type="button" class="icon-btn" data-shift="1" aria-label="Następny miesiąc"${max && U.monthStart(month, 1) > max ? ' disabled' : ''}>${icon('i-arrow-r')}</button></div>` +
        `${HEAD}<div class="g-cal-grid">${grid(month, (key) => ({ disabled: !!max && key > max, pressed: key === value() }))}</div>`;
    }

    function toggle(open) {
      if (open) {
        month = U.monthStart(U.isValidKey(value()) ? value() : U.todayKey());
        render();
      }
      pop.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
    }

    Object.defineProperty(input, 'value', {
      configurable: true,
      get: value,
      set(v) { native.set.call(input, v); show(); toggle(false); }
    });
    btn.addEventListener('click', () => toggle(pop.hidden));
    pop.addEventListener('click', (ev) => {
      const shift = ev.target.closest('[data-shift]');
      if (shift) {
        month = U.monthStart(month, Number(shift.dataset.shift));
        render();
        return;
      }
      const day = ev.target.closest('[data-date]');
      if (!day || day.disabled) return;
      input.value = day.dataset.date;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      btn.focus();
    });
    show();
  }

  DF.datepicker = { grid, attach, HEAD };
})(window.DF = window.DF || {});
