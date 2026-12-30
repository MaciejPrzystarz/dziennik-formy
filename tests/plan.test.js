/* Tests for the training plan (web/js/plan.js), Polish holidays and drafts (web/js/draft.js). */
(function () {
  'use strict';

  const { test, assert } = DFTest;
  const U = DF.utils;
  const W = DF.workouts;
  const P = DF.plan;
  const D = DF.draft;
  const TRAININGS = ['Upper A', 'Upper B', 'Lower'];
  const day = (date, training) => ({ date, training, workout: ['CSR 120 - 2x8'] });
  const next = (days, today) => P.next(W.sessions(days), TRAININGS, today);

  test('holidays: Easter and the days that follow it', () => {
    assert.equal(U.easter(2027), '2027-03-28');
    assert.equal(U.easter(2026), '2026-04-05');
    assert.equal(U.easter(2038), '2038-04-25');
    assert.equal(U.holidayName('2027-05-27'), 'Boże Ciało');
    assert.equal(U.holidayName('2027-12-24'), 'Wigilia');
    assert.equal(U.holidayName('2024-12-24'), null);
    assert.equal(U.holidayName('2027-01-07'), null);
    assert.equal(U.monthStart('2027-01-31', 1), '2027-02-01');
  });

  test('next: the queue, legs on Friday or Saturday', () => {
    const week = [day('2027-01-04', 'Upper A'), day('2027-01-06', 'Upper B'), day('2027-01-08', 'Lower')];
    assert.equal(next(week, '2027-01-11').training, 'Upper A');
    const short = [day('2027-01-08', 'Lower'), day('2027-01-11', 'Upper A'), day('2027-01-13', 'Upper B')];
    assert.equal(next(short, '2027-01-14').training, 'Upper A', 'Thursday: the next upper goes first');
    assert.equal(next(short, '2027-01-15').training, 'Lower', 'Friday: legs');
    const pushed = short.concat(day('2027-01-14', 'Upper A'));
    assert.equal(next(pushed, '2027-01-16').training, 'Lower', 'legs that were pushed back still wait');
    assert.equal(next(short, '2027-01-25').training, 'Lower', 'over two weeks without legs: any day');
  });

  test('legs after a break are light twice', () => {
    const all = (...dates) => W.sessions(dates.map((d) => day(d, 'Lower')));
    assert.ok(P.lowerIsLight(all('2026-10-14'), '2027-01-02'));
    assert.ok(P.lowerIsLight(all('2026-10-14', '2027-01-02'), '2027-01-08'));
    assert.ok(!P.lowerIsLight(all('2026-10-14', '2027-01-02', '2027-01-08'), '2027-01-15'));
    assert.ok(P.lowerIsLight(all('2027-01-02', '2027-01-08'), '2027-02-01'), 'another long break');
    assert.deepEqual(P.session('Lower', { light: true }).map((e) => [e.sets, e.rir])[0], [1, '3']);
    assert.equal(P.session('Lower', { short: true }).length, 3);
  });

  test('session: what the gym lacks is swapped', () => {
    const names = (gym) => P.session('Upper B', { gym }).map((e) => e.name);
    assert.ok(names('Pasaż').includes('Rozpiętki'));
    assert.ok(names('Domar').includes('C pec fly') && !names('Domar').includes('Rozpiętki'));
    assert.deepEqual(TRAININGS.map((t) => P.session(t).reduce((n, e) => n + e.sets, 0)), [17, 17, 12]);
  });

  test('free days: every three weeks, counted from the last one used', () => {
    const f = P.freeDays([], '2027-01-10');
    assert.deepEqual([f.planned[0], f.planned.length, f.open], ['2027-01-23', 7, false]);
    const used = P.freeDays([{ date: '2027-01-30', dayType: 'free' }], '2027-02-01');
    assert.deepEqual([used.next, used.open], ['2027-02-20', false]);
    assert.ok(P.freeDays([], '2027-01-25').open);
  });

  test('kcalTarget: more when sick and in the Easter week', () => {
    const s = { kcalTarget: 2275 };
    const sick = [{ date: '2027-02-02', dayType: 'sick' }];
    assert.deepEqual(['2027-02-01', '2027-02-02', '2027-02-03', '2027-02-04'].map((d) => P.kcalTarget(s, sick, d)), [2275, 2600, 2600, 2275]);
    assert.equal(P.kcalTarget(s, [], '2027-03-28'), 2600);
    assert.deepEqual(P.sickBlock(sick, '2027-02-03'), { since: '2027-02-02', back: '2027-02-04' });
  });

  test('lowerB: all three conditions', () => {
    const entries = [];
    ['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25'].forEach((m) => {
      entries.push(day(m, 'Upper A'), day(U.addDays(m, 2), 'Upper B'), day(U.addDays(m, 4), 'Lower'), { date: U.addDays(m, 5), mood: 4 });
    });
    assert.ok(P.lowerB(entries, 3, -0.05, '2027-02-01').ready);
    assert.ok(!P.lowerB(entries, 3, -0.02, '2027-02-01').ready, 'too slow');
    assert.ok(!P.lowerB(entries.filter((e) => e.date !== '2027-01-13'), 3, -0.05, '2027-02-01').ready, 'a week with two sessions');
    assert.ok(!P.lowerB(entries.map((e) => (e.date === '2027-01-30' ? { date: e.date, mood: 2 } : e)), 3, -0.05, '2027-02-01').ready, 'fog');
  });

  test('draft: kept per day, the queue keeps the newest version', () => {
    D.put({ date: '2027-01-04', items: [], startedAt: 1, open: true });
    D.put({ date: '2027-01-05', items: [], startedAt: 2 });
    assert.ok(D.get('2027-01-04').open);
    assert.ok(D.wantsReopen(D.get('2027-01-04')) && D.isFresh(D.latest()));
    D.remove('2027-01-04');
    D.remove('2027-01-05');
    assert.equal(D.latest(), null);
    const a = { date: '2027-01-04', lines: ['a'] };
    const b = { date: '2027-01-04', lines: ['b'] };
    assert.ok(D.enqueue([a]));
    D.enqueue([b]);
    D.dequeue([a]);
    assert.deepEqual(D.queue(), [b], 'an older version being sent leaves the newer one waiting');
    D.dequeue([b]);
    assert.deepEqual(D.queue(), []);
  });
})();
