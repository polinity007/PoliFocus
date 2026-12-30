'use strict';

/**
 * PoliFocus engine tests. Run with:  node tests/focus.test.js
 * Plain Node assert — no test framework, no dependencies.
 */

const assert = require('node:assert');
const F = require('../focus.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('ok   ' + name);
  } catch (error) {
    failed += 1;
    console.log('FAIL ' + name);
    console.log('     ' + String(error && error.message).split('\n').join('\n     '));
  }
}

/** Local noon on a given day, so timezone never shifts the date key. */
function noon(year, month, day) {
  return new Date(year, month - 1, day, 12, 0, 0);
}

function focusOn(year, month, day, minutes) {
  return F.createSessionRecord({
    mode: 'focus',
    durationMinutes: minutes === undefined ? 25 : minutes,
    endedAt: noon(year, month, day),
  });
}

/* ---------------- Settings & durations ---------------- */

test('defaults are the classic 25/5/15 with interval 4', () => {
  const { ok, settings } = F.validateSettings({});
  assert.strictEqual(ok, true);
  assert.deepStrictEqual(settings, {
    focusMinutes: 25,
    shortBreakMinutes: 5,
    longBreakMinutes: 15,
    longBreakInterval: 4,
    autoStartBreaks: false,
    autoStartFocus: false,
  });
});

test('valid custom settings pass through, rounded', () => {
  const { ok, settings } = F.validateSettings({
    focusMinutes: 50.4,
    shortBreakMinutes: 10,
    longBreakMinutes: 30,
    longBreakInterval: 3,
    autoStartBreaks: true,
  });
  assert.strictEqual(ok, true);
  assert.strictEqual(settings.focusMinutes, 50);
  assert.strictEqual(settings.longBreakInterval, 3);
  assert.strictEqual(settings.autoStartBreaks, true);
  assert.strictEqual(settings.autoStartFocus, false);
});

test('out-of-range durations are rejected and fall back to defaults', () => {
  const { ok, errors, settings } = F.validateSettings({
    focusMinutes: 0,
    shortBreakMinutes: 61,
    longBreakMinutes: 500,
    longBreakInterval: 1,
  });
  assert.strictEqual(ok, false);
  assert.strictEqual(Object.keys(errors).length, 4);
  assert.strictEqual(settings.focusMinutes, 25);
  assert.strictEqual(settings.longBreakInterval, 4);
});

test('non-numeric and NaN durations are rejected', () => {
  const { ok, errors } = F.validateSettings({ focusMinutes: '25', shortBreakMinutes: NaN });
  assert.strictEqual(ok, false);
  assert.ok(errors.focusMinutes);
  assert.ok(errors.shortBreakMinutes);
});

test('boundary values are accepted', () => {
  const { ok, settings } = F.validateSettings({
    focusMinutes: 180,
    shortBreakMinutes: 1,
    longBreakMinutes: 90,
    longBreakInterval: 12,
  });
  assert.strictEqual(ok, true);
  assert.strictEqual(settings.focusMinutes, 180);
});

test('null / garbage settings input yields defaults', () => {
  assert.deepStrictEqual(F.validateSettings(null).settings.focusMinutes, 25);
  assert.deepStrictEqual(F.validateSettings('nope').settings.shortBreakMinutes, 5);
});

test('durationSecondsFor converts each mode', () => {
  assert.strictEqual(F.durationSecondsFor('focus', {}), 1500);
  assert.strictEqual(F.durationSecondsFor('shortBreak', {}), 300);
  assert.strictEqual(F.durationSecondsFor('longBreak', { longBreakMinutes: 20 }), 1200);
  assert.strictEqual(F.durationSecondsFor('unknown', {}), 1500);
});

/* ---------------- Cycle sequencing ---------------- */

test('focus leads to a short break before the interval is reached', () => {
  const step = F.nextMode('focus', 0, {});
  assert.strictEqual(step.mode, 'shortBreak');
  assert.strictEqual(step.completedFocusInCycle, 1);
  assert.strictEqual(step.cycleComplete, false);
});

test('the 4th focus session leads to a long break', () => {
  const step = F.nextMode('focus', 3, {});
  assert.strictEqual(step.mode, 'longBreak');
  assert.strictEqual(step.completedFocusInCycle, 4);
  assert.strictEqual(step.cycleComplete, true);
});

test('short break returns to focus, keeping the cycle count', () => {
  const step = F.nextMode('shortBreak', 2, {});
  assert.strictEqual(step.mode, 'focus');
  assert.strictEqual(step.completedFocusInCycle, 2);
});

test('long break returns to focus and resets the cycle count', () => {
  const step = F.nextMode('longBreak', 4, {});
  assert.strictEqual(step.mode, 'focus');
  assert.strictEqual(step.completedFocusInCycle, 0);
});

test('a custom interval of 2 gives a long break after two focus sessions', () => {
  assert.strictEqual(F.nextMode('focus', 0, { longBreakInterval: 2 }).mode, 'shortBreak');
  assert.strictEqual(F.nextMode('focus', 1, { longBreakInterval: 2 }).mode, 'longBreak');
});

test('full default cycle sequence is focus/short x3, focus, long', () => {
  assert.deepStrictEqual(F.cycleSequence({}), [
    'focus', 'shortBreak',
    'focus', 'shortBreak',
    'focus', 'shortBreak',
    'focus', 'longBreak',
  ]);
});

test('cycle sequence respects a custom interval', () => {
  assert.deepStrictEqual(F.cycleSequence({ longBreakInterval: 3 }), [
    'focus', 'shortBreak', 'focus', 'shortBreak', 'focus', 'longBreak',
  ]);
});

test('auto-start rules follow the settings flags', () => {
  assert.strictEqual(F.shouldAutoStart('shortBreak', {}), false);
  assert.strictEqual(F.shouldAutoStart('longBreak', { autoStartBreaks: true }), true);
  assert.strictEqual(F.shouldAutoStart('focus', { autoStartBreaks: true }), false);
  assert.strictEqual(F.shouldAutoStart('focus', { autoStartFocus: true }), true);
});

/* ---------------- Formatting ---------------- */

test('formatTime renders MM:SS', () => {
  assert.strictEqual(F.formatTime(0), '00:00');
  assert.strictEqual(F.formatTime(9), '00:09');
  assert.strictEqual(F.formatTime(65), '01:05');
  assert.strictEqual(F.formatTime(1500), '25:00');
  assert.strictEqual(F.formatTime(3599), '59:59');
});

test('formatTime renders H:MM:SS past an hour and clamps negatives', () => {
  assert.strictEqual(F.formatTime(3600), '1:00:00');
  assert.strictEqual(F.formatTime(5400), '1:30:00');
  assert.strictEqual(F.formatTime(-30), '00:00');
  assert.strictEqual(F.formatTime(NaN), '00:00');
});

test('formatTime rounds partial seconds up so 24:59.2 shows 25:00', () => {
  assert.strictEqual(F.formatTime(1499.2), '25:00');
  assert.strictEqual(F.formatTime(0.1), '00:01');
});

test('formatMinutes renders compact human durations', () => {
  assert.strictEqual(F.formatMinutes(0), '0m');
  assert.strictEqual(F.formatMinutes(25), '25m');
  assert.strictEqual(F.formatMinutes(60), '1h');
  assert.strictEqual(F.formatMinutes(95), '1h 35m');
  assert.strictEqual(F.formatMinutes(-5), '0m');
});

test('progressFraction is clamped to [0, 1]', () => {
  assert.strictEqual(F.progressFraction(1500, 1500), 0);
  assert.strictEqual(F.progressFraction(750, 1500), 0.5);
  assert.strictEqual(F.progressFraction(0, 1500), 1);
  assert.strictEqual(F.progressFraction(-10, 1500), 1);
  assert.strictEqual(F.progressFraction(2000, 1500), 0);
  assert.strictEqual(F.progressFraction(10, 0), 0);
});

/* ---------------- Dates ---------------- */

test('dateKey uses the local calendar day, zero-padded', () => {
  assert.strictEqual(F.dateKey(noon(2026, 1, 5)), '2026-01-05');
  assert.strictEqual(F.dateKey('not a date'), null);
});

test('addDays crosses month and year boundaries', () => {
  assert.strictEqual(F.dateKey(F.addDays(noon(2026, 1, 31), 1)), '2026-02-01');
  assert.strictEqual(F.dateKey(F.addDays(noon(2026, 1, 1), -1)), '2025-12-31');
  assert.strictEqual(F.dateKey(F.addDays(noon(2024, 2, 28), 1)), '2024-02-29'); // leap year
});

test('diffDayKeys counts whole days and rejects garbage', () => {
  assert.strictEqual(F.diffDayKeys('2026-01-01', '2026-01-02'), 1);
  assert.strictEqual(F.diffDayKeys('2026-01-02', '2026-01-01'), -1);
  assert.strictEqual(F.diffDayKeys('2025-12-31', '2026-01-01'), 1);
  assert.strictEqual(F.diffDayKeys('junk', '2026-01-01'), null);
});

/* ---------------- Stats aggregation ---------------- */

test('aggregateStats counts today, week and total focus only', () => {
  const now = noon(2026, 3, 10);
  const sessions = [
    focusOn(2026, 3, 10, 25),
    focusOn(2026, 3, 10, 50),
    focusOn(2026, 3, 9, 25),
    focusOn(2026, 3, 4, 25), // 6 days ago: inside the 7-day week
    focusOn(2026, 3, 3, 25), // 7 days ago: outside the week
    F.createSessionRecord({ mode: 'shortBreak', durationMinutes: 5, endedAt: now }),
  ];
  const stats = F.aggregateStats(sessions, now);
  assert.deepStrictEqual(stats.today, { sessions: 2, minutes: 75 });
  assert.deepStrictEqual(stats.week, { sessions: 4, minutes: 125 });
  assert.deepStrictEqual(stats.total, { sessions: 5, minutes: 150 });
});

test('aggregateStats byDay is 7 zero-filled days, oldest first', () => {
  const now = noon(2026, 3, 10);
  const stats = F.aggregateStats([focusOn(2026, 3, 10, 25)], now);
  assert.strictEqual(stats.byDay.length, 7);
  assert.strictEqual(stats.byDay[0].day, '2026-03-04');
  assert.strictEqual(stats.byDay[6].day, '2026-03-10');
  assert.deepStrictEqual(stats.byDay[0], { day: '2026-03-04', sessions: 0, minutes: 0 });
  assert.deepStrictEqual(stats.byDay[6], { day: '2026-03-10', sessions: 1, minutes: 25 });
});

test('aggregateStats handles empty and invalid input', () => {
  const now = noon(2026, 3, 10);
  for (const input of [[], null, undefined, [null, { mode: 'focus' }]]) {
    const stats = F.aggregateStats(input, now);
    assert.deepStrictEqual(stats.today, { sessions: 0, minutes: 0 });
    assert.deepStrictEqual(stats.total, { sessions: 0, minutes: 0 });
    assert.strictEqual(stats.byDay.length, 7);
  }
});

test('zero-minute focus records do not count toward stats', () => {
  const now = noon(2026, 3, 10);
  const stats = F.aggregateStats([focusOn(2026, 3, 10, 0)], now);
  assert.strictEqual(stats.today.sessions, 0);
});

/* ---------------- Streaks ---------------- */

test('streak counts consecutive days ending today', () => {
  const now = noon(2026, 3, 10);
  const sessions = [focusOn(2026, 3, 8), focusOn(2026, 3, 9), focusOn(2026, 3, 10)];
  const streak = F.calculateStreak(sessions, now);
  assert.strictEqual(streak.current, 3);
  assert.strictEqual(streak.longest, 3);
  assert.strictEqual(streak.lastFocusDay, '2026-03-10');
});

test('streak stays alive when the last focus day was yesterday', () => {
  const now = noon(2026, 3, 10);
  const sessions = [focusOn(2026, 3, 8), focusOn(2026, 3, 9)];
  assert.strictEqual(F.calculateStreak(sessions, now).current, 2);
});

test('streak is broken after a gap of two or more days', () => {
  const now = noon(2026, 3, 10);
  const sessions = [focusOn(2026, 3, 6), focusOn(2026, 3, 7), focusOn(2026, 3, 8)];
  const streak = F.calculateStreak(sessions, now);
  assert.strictEqual(streak.current, 0);
  assert.strictEqual(streak.longest, 3);
});

test('multiple sessions on one day count once toward the streak', () => {
  const now = noon(2026, 3, 10);
  const sessions = [focusOn(2026, 3, 10), focusOn(2026, 3, 10), focusOn(2026, 3, 9)];
  assert.strictEqual(F.calculateStreak(sessions, now).current, 2);
});

test('longest streak is found in the middle of the history', () => {
  const now = noon(2026, 3, 20);
  const sessions = [
    focusOn(2026, 3, 1), focusOn(2026, 3, 2), focusOn(2026, 3, 3), focusOn(2026, 3, 4),
    focusOn(2026, 3, 10),
    focusOn(2026, 3, 19), focusOn(2026, 3, 20),
  ];
  const streak = F.calculateStreak(sessions, now);
  assert.strictEqual(streak.longest, 4);
  assert.strictEqual(streak.current, 2);
});

test('streak crosses month boundaries', () => {
  const now = noon(2026, 2, 1);
  const sessions = [focusOn(2026, 1, 30), focusOn(2026, 1, 31), focusOn(2026, 2, 1)];
  assert.strictEqual(F.calculateStreak(sessions, now).current, 3);
});

test('empty history gives a zero streak', () => {
  assert.deepStrictEqual(F.calculateStreak([], noon(2026, 3, 10)), {
    current: 0,
    longest: 0,
    lastFocusDay: null,
  });
});

test('future-dated sessions do not create a current streak', () => {
  const now = noon(2026, 3, 10);
  const sessions = [focusOn(2026, 3, 12), focusOn(2026, 3, 13)];
  assert.strictEqual(F.calculateStreak(sessions, now).current, 0);
});

test('breaks alone never build a streak', () => {
  const now = noon(2026, 3, 10);
  const sessions = [
    F.createSessionRecord({ mode: 'longBreak', durationMinutes: 15, endedAt: now }),
  ];
  assert.strictEqual(F.calculateStreak(sessions, now).current, 0);
});

/* ---------------- Tasks ---------------- */

test('validateTask trims the title and defaults the estimate to 1', () => {
  const { ok, task } = F.validateTask('  Write the report  ');
  assert.strictEqual(ok, true);
  assert.deepStrictEqual(task, { title: 'Write the report', estimate: 1 });
});

test('validateTask rejects empty titles and bad estimates', () => {
  assert.strictEqual(F.validateTask('   ').ok, false);
  assert.strictEqual(F.validateTask('Task', 0).ok, false);
  assert.strictEqual(F.validateTask('Task', 21).ok, false);
  assert.strictEqual(F.validateTask('Task', 'three').ok, false);
  assert.strictEqual(F.validateTask('x'.repeat(121), 1).ok, false);
});

test('taskProgress reports done, remaining, percent and completion', () => {
  assert.deepStrictEqual(
    F.taskProgress({ estimate: 4, completedPomodoros: 1 }),
    { done: 1, estimate: 4, remaining: 3, percent: 25, complete: false }
  );
  assert.deepStrictEqual(
    F.taskProgress({ estimate: 2, completedPomodoros: 3 }),
    { done: 3, estimate: 2, remaining: 0, percent: 100, complete: true }
  );
  assert.deepStrictEqual(
    F.taskProgress(null),
    { done: 0, estimate: 1, remaining: 1, percent: 0, complete: false }
  );
});

test('remainingPomodoros sums open tasks only', () => {
  const tasks = [
    { estimate: 4, completedPomodoros: 1, done: false },
    { estimate: 2, completedPomodoros: 2, done: false },
    { estimate: 5, completedPomodoros: 0, done: true },
  ];
  assert.strictEqual(F.remainingPomodoros(tasks), 3);
  assert.strictEqual(F.remainingPomodoros(null), 0);
});

/* ---------------- Session records ---------------- */

test('createSessionRecord normalises mode, minutes and day', () => {
  const record = F.createSessionRecord({
    mode: 'bogus',
    durationMinutes: 24.6,
    taskId: 't1',
    taskTitle: 'Report',
    endedAt: noon(2026, 3, 10),
  });
  assert.strictEqual(record.mode, 'focus');
  assert.strictEqual(record.durationMinutes, 25);
  assert.strictEqual(record.day, '2026-03-10');
  assert.strictEqual(record.taskTitle, 'Report');
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed > 0) process.exit(1);
