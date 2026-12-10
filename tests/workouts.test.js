/* Tests for gym notes: web/js/workouts.js and the `workout` field in web/js/store.js. */
(function () {
  'use strict';

  const { test, assert } = DFTest;
  const W = DF.workouts;
  const store = DF.store;
  const TRAININGS = ['Upper A', 'Lower', 'Upper B', 'Rower'];

  test('parseLine: the notes format', () => {
    assert.deepEqual(W.parseLine('Pull up 20 - 2x6, 1x5'), { name: 'Pull up', kg: 20, mark: false, reps: [6, 6, 5] });
    assert.deepEqual(W.parseLine('DB side delts 14 (!) - 1x9, 1x8'), { name: 'DB side delts', kg: 14, mark: true, reps: [9, 8] });
    assert.deepEqual(W.parseLine('C lats pullover 22,5 - 3x10'), { name: 'C lats pullover', kg: 22.5, mark: false, reps: [10, 10, 10] });
    assert.deepEqual(W.parseLine('Dips - 12, 10, 8'), { name: 'Dips', kg: null, mark: false, reps: [12, 10, 8] });
    assert.deepEqual(W.parseLine('T-bar row 40kg 2x8'), { name: 'T-bar row', kg: 40, mark: false, reps: [8, 8] });
  });

  test('parseLine: lines that are not exercises', () => {
    assert.equal(W.parseLine(''), null);
    assert.equal(W.parseLine('rozgrzewka 10 min'), null);
    assert.equal(W.parseLine('Pull up 20 - dużo'), null);
    assert.equal(W.parseLine('19.11 (upper B)'), null);
  });

  test('formatLine: tidies to the notes format, groups equal sets', () => {
    assert.equal(W.formatLine(W.parseLine('pull up  20kg -  1x6,1x6 , 1x5')), 'pull up 20 - 2x6, 1x5');
    assert.equal(W.formatLine(W.parseLine('DB side delts 14 - 9, 8 (!)')), 'DB side delts 14 (!) - 1x9, 1x8');
    assert.equal(W.formatLine(W.parseLine('Squat 102,5 - 3x5')), 'Squat 102,5 - 3x5');
  });

  test('parseHeader: date and training, year never in the future', () => {
    assert.deepEqual(W.parseHeader('19.11 (upper B)', '2026-11-26', TRAININGS), { date: '2026-11-19', training: 'Upper B' });
    assert.deepEqual(W.parseHeader('28.12', '2026-11-26', TRAININGS), { date: '2025-12-28', training: null });
    assert.deepEqual(W.parseHeader('3.1.2027 - lower', '2026-11-26', TRAININGS), { date: '2027-01-03', training: 'Lower' });
    assert.deepEqual(W.parseHeader('20.11 (push)', '2026-11-26', TRAININGS), { date: '2026-11-20', training: 'Push' });
    assert.equal(W.parseHeader('31.02', '2026-11-26', TRAININGS), null);
  });

  test('parseText: a pasted note becomes days, odd lines kept and flagged', () => {
    const text = '12.11 (upper A)\nPull up 17,5 - 2x6\n\n19.11 (upper B)\nPull up 20 - 2x6, 1x5\nrozciąganie\n26.11 (upper A)';
    const days = W.parseText(text, { today: '2026-11-26', trainings: TRAININGS, fallback: { date: '2026-11-26', training: null } });
    assert.deepEqual(days.map((d) => [d.date, d.training, d.lines.length]), [['2026-11-12', 'Upper A', 1], ['2026-11-19', 'Upper B', 2], ['2026-11-26', 'Upper A', 0]]);
    assert.deepEqual(days[1].lines.map((l) => [l.ok, l.text]), [[true, 'Pull up 20 - 2x6, 1x5'], [false, 'rozciąganie']]);
  });

  test('parseText: no header uses the date and training picked in the form', () => {
    const days = W.parseText('Squat 100 - 3x5', { today: '2026-11-26', trainings: TRAININGS, fallback: { date: '2026-11-25', training: 'Lower' } });
    assert.deepEqual(days.map((d) => [d.date, d.training, d.header]), [['2026-11-25', 'Lower', false]]);
  });

  test('compare: more weight first, then more reps in total', () => {
    const r = (kg, reps) => ({ kg, reps });
    assert.equal(W.compare(null, r(20, [6])).dir, 'new');
    assert.deepEqual(W.compare(r(20, [6, 6, 5]), r(22.5, [5, 5])), { dir: 'up', text: '+2,5 kg' });
    assert.deepEqual(W.compare(r(20, [6, 6, 5]), r(20, [6, 6, 6])), { dir: 'up', text: '+1 powtórzenie' });
    assert.deepEqual(W.compare(r(20, [6, 6]), r(20, [6, 6])), { dir: 'same', text: 'bez zmian' });
    assert.equal(W.compare(r(20, [6, 6]), r(17.5, [8, 8])).dir, 'down');
  });

  test('sessions, exercises, nextTraining: history from the entries', () => {
    const entries = [
      { date: '2026-11-12', training: 'Upper A', workout: ['Pull up 17,5 - 2x6', 'M bench press 90 - 2x7'] },
      { date: '2026-11-14', training: 'Lower', workout: ['Squat 100 - 3x5'] },
      { date: '2026-11-16', training: 'Rower' },
      { date: '2026-11-19', training: 'Upper B', workout: ['Pull up 20 - 2x6, 1x5', 'M bench press 90 - 2x8', 'notatka'] }
    ];
    const all = W.sessions(entries);
    assert.deepEqual(all.map((s) => s.date), ['2026-11-12', '2026-11-14', '2026-11-19']);
    const prog = W.withProgress(all);
    assert.deepEqual([prog[2].up, prog[2].down, prog[2].fresh], [2, 0, 0]);
    const ex = W.exercises(all);
    const pull = ex.find((x) => x.key === 'pull up');
    assert.deepEqual([pull.count, pull.best.kg, pull.cmp.dir], [2, 20, 'up']);
    assert.equal(W.nextTraining(all, TRAININGS), 'Upper A');
    assert.equal(W.nextTraining(all.slice(0, 1), TRAININGS), 'Lower');
    assert.equal(W.nextTraining([], TRAININGS), 'Upper A');
    assert.equal(W.lastOf(all, 'Upper A').date, '2026-11-12');
  });

  test('byRecent: exercises by their last session, newest first', () => {
    const all = W.sessions([
      { date: '2025-01-10', workout: ['Siady 110 - 3x5', 'Pull up 10 - 3x8'] },
      { date: '2026-12-01', workout: ['M bench press 100 - 2x6', 'Pull up 25 - 3x5'] }
    ]);
    assert.deepEqual(W.byRecent(all, W.exercises(all)).map((x) => x.key), ['m bench press', 'pull up', 'siady']);
  });

  test('store: workout kept as lines, after Garmin, before the note', () => {
    const e = store.cleanEntry({ date: '2026-11-19', note: 'ok', workout: ['  Pull up 20 -  2x6 ', '', 5, 'Squat 100 - 3x5'], steps: 9000, training: 'Upper B' });
    assert.deepEqual(e.workout, ['Pull up 20 - 2x6', 'Squat 100 - 3x5']);
    const line = store.serialize({ settings: store.normalizeSettings({}), entries: [e] }).split('\n').find((l) => l.includes('2026-11-19'));
    assert.ok(line.indexOf('"steps"') < line.indexOf('"workout"') && line.indexOf('"workout"') < line.indexOf('"note"'), line);
    assert.ok(line.includes('"workout": ["Pull up 20 - 2x6", "Squat 100 - 3x5"]'), line);
  });

  test('store: the entry form and Garmin leave the workout alone', () => {
    const server = { date: '2026-11-19', kcal: 2400, workout: ['Pull up 20 - 2x6'] };
    const merged = store.mergeForm(server, { date: '2026-11-19', kcal: 2500, mood: 4 }, { date: '2026-11-19', kcal: 2400 });
    assert.deepEqual(merged.workout, ['Pull up 20 - 2x6']);
    const data = store.normalize({ entries: [server] });
    const g = store.applyGarmin(data, [{ date: '2026-11-19', steps: 8000 }]);
    assert.deepEqual(g.data.entries[0].workout, ['Pull up 20 - 2x6']);
  });

  test('store: weekly merge carries workouts to main', () => {
    const main = store.normalize({ entries: [{ date: '2026-11-17', kcal: 2300 }] });
    const staged = store.normalize({ entries: [{ date: '2026-11-17', kcal: 2300 }, { date: '2026-11-19', training: 'Upper B', workout: ['Pull up 20 - 2x6, 1x5'] }] });
    const m = store.weeklyMerge(main, staged, '2026-11-21', main);
    assert.deepEqual(m.days, ['2026-11-19']);
    assert.deepEqual(m.data.entries[1].workout, ['Pull up 20 - 2x6, 1x5']);
  });

  test('store: workoutMessage', () => {
    assert.equal(store.workoutMessage([{ date: '2026-11-19', training: 'Upper B', lines: ['a', 'b'] }]), 'trening: 2026-11-19 (Upper B, 2 ćwiczenia)');
    assert.equal(store.workoutMessage([{ date: '2026-11-19', lines: [] }]), 'trening: usuń 2026-11-19');
    assert.equal(store.workoutMessage([{ date: '2026-11-19', lines: ['a'] }, { date: '2026-11-12', lines: ['b'] }]), 'trening: 2026-11-12, 2026-11-19 (2 treningi)');
  });

  test('demoData: strength days have gym notes the parser reads', () => {
    const d = store.demoData('2026-11-26');
    const days = d.entries.filter((e) => e.workout);
    assert.ok(days.length > 15);
    assert.ok(days.every((e) => e.workout.every((l) => W.parseLine(l))));
  });
})();
