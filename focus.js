'use strict';

/**
 * PoliFocus — pure timer / stats engine.
 *
 * No DOM, no storage, no timers: every function here is deterministic
 * given its inputs, so the same module runs in the browser (as
 * `window.PoliFocus`) and in Node (via `module.exports`) for tests.
 */

const MODES = Object.freeze({
  FOCUS: 'focus',
  SHORT_BREAK: 'shortBreak',
  LONG_BREAK: 'longBreak',
});

const MODE_LABELS = Object.freeze({
  focus: 'Focus',
  shortBreak: 'Short break',
  longBreak: 'Long break',
});

const DEFAULT_SETTINGS = Object.freeze({
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  longBreakInterval: 4, // a long break after this many focus sessions
  autoStartBreaks: false,
  autoStartFocus: false,
});

/** Inclusive [min, max] bounds for each numeric setting. */
const SETTING_LIMITS = Object.freeze({
  focusMinutes: [1, 180],
  shortBreakMinutes: [1, 60],
  longBreakMinutes: [1, 90],
  longBreakInterval: [2, 12],
});

const MAX_TASK_ESTIMATE = 20;
const MAX_TASK_TITLE_LENGTH = 120;

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Validate one duration-ish value.
 * Returns { ok: true, value } with the rounded value, or
 * { ok: false, error } describing the problem.
 */
function validateDuration(value, min, max, label) {
  const name = label || 'Duration';
  if (!isFiniteNumber(value)) {
    return { ok: false, error: name + ' must be a number.' };
  }
  const rounded = Math.round(value);
  if (rounded < min || rounded > max) {
    return {
      ok: false,
      error: name + ' must be between ' + min + ' and ' + max + '.',
    };
  }
  return { ok: true, value: rounded };
}

/**
 * Validate a (possibly partial) settings object.
 * Missing fields fall back to defaults; invalid fields are reported
 * and also fall back, so the returned settings are always usable.
 * Returns { ok, errors: {field: message}, settings }.
 */
function validateSettings(input) {
  const source = input && typeof input === 'object' ? input : {};
  const errors = {};
  const settings = {};

  const numericFields = [
    ['focusMinutes', 'Focus duration'],
    ['shortBreakMinutes', 'Short break duration'],
    ['longBreakMinutes', 'Long break duration'],
    ['longBreakInterval', 'Long break interval'],
  ];

  for (const [field, label] of numericFields) {
    if (source[field] === undefined || source[field] === null) {
      settings[field] = DEFAULT_SETTINGS[field];
      continue;
    }
    const [min, max] = SETTING_LIMITS[field];
    const result = validateDuration(source[field], min, max, label);
    if (result.ok) {
      settings[field] = result.value;
    } else {
      errors[field] = result.error;
      settings[field] = DEFAULT_SETTINGS[field];
    }
  }

  settings.autoStartBreaks = source.autoStartBreaks === true;
  settings.autoStartFocus = source.autoStartFocus === true;

  return { ok: Object.keys(errors).length === 0, errors, settings };
}

/** Duration in seconds for a mode under the given settings. */
function durationSecondsFor(mode, settings) {
  const s = validateSettings(settings).settings;
  switch (mode) {
    case MODES.SHORT_BREAK:
      return s.shortBreakMinutes * 60;
    case MODES.LONG_BREAK:
      return s.longBreakMinutes * 60;
    case MODES.FOCUS:
    default:
      return s.focusMinutes * 60;
  }
}

/* ------------------------------------------------------------------ */
/* Cycle sequencing                                                    */
/* ------------------------------------------------------------------ */

/**
 * Decide what comes after `currentMode`.
 *
 * `completedFocusInCycle` counts focus sessions finished since the
 * last long break (not including the one that just ended, if the
 * current mode is focus). Returns:
 *   { mode, completedFocusInCycle, cycleComplete }
 * where the returned count already includes a just-finished focus
 * session, and resets to 0 when a long break finishes.
 */
function nextMode(currentMode, completedFocusInCycle, settings) {
  const s = validateSettings(settings).settings;
  const count = isFiniteNumber(completedFocusInCycle)
    ? Math.max(0, Math.floor(completedFocusInCycle))
    : 0;

  if (currentMode === MODES.FOCUS) {
    const finished = count + 1;
    if (finished >= s.longBreakInterval) {
      return {
        mode: MODES.LONG_BREAK,
        completedFocusInCycle: finished,
        cycleComplete: true,
      };
    }
    return {
      mode: MODES.SHORT_BREAK,
      completedFocusInCycle: finished,
      cycleComplete: false,
    };
  }

  if (currentMode === MODES.LONG_BREAK) {
    return { mode: MODES.FOCUS, completedFocusInCycle: 0, cycleComplete: false };
  }

  // Short break (or anything unexpected) leads back to focus.
  return { mode: MODES.FOCUS, completedFocusInCycle: count, cycleComplete: false };
}

/**
 * The full sequence of modes for one cycle, e.g. with interval 4:
 * focus, short, focus, short, focus, short, focus, long.
 */
function cycleSequence(settings) {
  const s = validateSettings(settings).settings;
  const sequence = [];
  let mode = MODES.FOCUS;
  let count = 0;
  // Hard cap guards against any pathological interval value.
  for (let i = 0; i < 100; i += 1) {
    sequence.push(mode);
    const step = nextMode(mode, count, s);
    count = step.completedFocusInCycle;
    mode = step.mode;
    if (mode === MODES.FOCUS && count === 0) break;
  }
  return sequence;
}

/** Should the next phase start on its own under these settings? */
function shouldAutoStart(nextModeName, settings) {
  const s = validateSettings(settings).settings;
  if (nextModeName === MODES.FOCUS) return s.autoStartFocus;
  return s.autoStartBreaks;
}

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */

/** Seconds -> "MM:SS", or "H:MM:SS" once past an hour. Clamps at 0. */
function formatTime(totalSeconds) {
  const safe = isFiniteNumber(totalSeconds) ? Math.max(0, Math.ceil(totalSeconds)) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) return hours + ':' + mm + ':' + ss;
  return mm + ':' + ss;
}

/** Minutes -> "25m", "1h", "1h 5m", "0m". */
function formatMinutes(totalMinutes) {
  const safe = isFiniteNumber(totalMinutes) ? Math.max(0, Math.round(totalMinutes)) : 0;
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  if (hours === 0) return minutes + 'm';
  if (minutes === 0) return hours + 'h';
  return hours + 'h ' + minutes + 'm';
}

/** Fraction of a phase elapsed, clamped to [0, 1]. */
function progressFraction(remainingSeconds, totalSeconds) {
  if (!isFiniteNumber(totalSeconds) || totalSeconds <= 0) return 0;
  const remaining = isFiniteNumber(remainingSeconds) ? remainingSeconds : totalSeconds;
  const fraction = 1 - remaining / totalSeconds;
  return Math.min(1, Math.max(0, fraction));
}

/* ------------------------------------------------------------------ */
/* Dates                                                               */
/* ------------------------------------------------------------------ */

/** Local calendar day key, "YYYY-MM-DD", for a Date or timestamp. */
function dateKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return year + '-' + month + '-' + day;
}

/** A new Date `days` calendar days after `value` (local time). */
function addDays(value, days) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  date.setDate(date.getDate() + days);
  return date;
}

/** Whole calendar days from key A to key B (B - A), or null if invalid. */
function diffDayKeys(keyA, keyB) {
  const parse = (key) => {
    if (typeof key !== 'string') return null;
    const parts = key.split('-').map(Number);
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
    return Date.UTC(parts[0], parts[1] - 1, parts[2]);
  };
  const a = parse(keyA);
  const b = parse(keyB);
  if (a === null || b === null) return null;
  return Math.round((b - a) / 86400000);
}

/* ------------------------------------------------------------------ */
/* Sessions, stats and streaks                                         */
/* ------------------------------------------------------------------ */

/**
 * Build a completed-session record. Only focus sessions count toward
 * stats and streaks; breaks are recorded too so history can show them.
 */
function createSessionRecord(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const mode = Object.values(MODES).includes(opts.mode) ? opts.mode : MODES.FOCUS;
  const endedAt = opts.endedAt instanceof Date ? opts.endedAt : new Date(opts.endedAt || Date.now());
  const durationMinutes = isFiniteNumber(opts.durationMinutes)
    ? Math.max(0, Math.round(opts.durationMinutes))
    : 0;
  return {
    id: typeof opts.id === 'string' && opts.id ? opts.id : null,
    mode,
    durationMinutes,
    taskId: typeof opts.taskId === 'string' ? opts.taskId : null,
    taskTitle: typeof opts.taskTitle === 'string' ? opts.taskTitle : null,
    endedAt: endedAt.toISOString(),
    day: dateKey(endedAt),
  };
}

function isCountableFocus(session) {
  return (
    session &&
    session.mode === MODES.FOCUS &&
    isFiniteNumber(session.durationMinutes) &&
    session.durationMinutes > 0 &&
    typeof session.day === 'string'
  );
}

/**
 * Aggregate focus stats relative to `now` (Date or timestamp).
 * "Week" is the last 7 calendar days including today.
 * Returns { today, week, total, byDay } where each bucket is
 * { sessions, minutes } and byDay is oldest-first, 7 entries of
 * { day, sessions, minutes } (zero-filled for quiet days).
 */
function aggregateStats(sessions, now) {
  const list = Array.isArray(sessions) ? sessions.filter(isCountableFocus) : [];
  const todayKey = dateKey(now instanceof Date ? now : new Date(now || Date.now()));

  const byDay = [];
  const indexByDay = new Map();
  for (let offset = 6; offset >= 0; offset -= 1) {
    const key = dateKey(addDays(now instanceof Date ? now : new Date(now || Date.now()), -offset));
    const entry = { day: key, sessions: 0, minutes: 0 };
    byDay.push(entry);
    indexByDay.set(key, entry);
  }

  const today = { sessions: 0, minutes: 0 };
  const week = { sessions: 0, minutes: 0 };
  const total = { sessions: 0, minutes: 0 };

  for (const session of list) {
    total.sessions += 1;
    total.minutes += session.durationMinutes;

    if (session.day === todayKey) {
      today.sessions += 1;
      today.minutes += session.durationMinutes;
    }
    const bucket = indexByDay.get(session.day);
    if (bucket) {
      bucket.sessions += 1;
      bucket.minutes += session.durationMinutes;
      week.sessions += 1;
      week.minutes += session.durationMinutes;
    }
  }

  return { today, week, total, byDay };
}

/**
 * Current and longest day streaks of completed focus sessions.
 *
 * The current streak stays alive if the most recent focus day is
 * today or yesterday (you have not broken it yet today). A gap of
 * two or more days ends it. Future-dated sessions are ignored for
 * the current streak.
 */
function calculateStreak(sessions, now) {
  const list = Array.isArray(sessions) ? sessions.filter(isCountableFocus) : [];
  const days = Array.from(new Set(list.map((s) => s.day))).sort();
  if (days.length === 0) return { current: 0, longest: 0, lastFocusDay: null };

  let longest = 1;
  let run = 1;
  for (let i = 1; i < days.length; i += 1) {
    if (diffDayKeys(days[i - 1], days[i]) === 1) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > longest) longest = run;
  }

  const todayKey = dateKey(now instanceof Date ? now : new Date(now || Date.now()));
  const pastDays = days.filter((day) => diffDayKeys(day, todayKey) >= 0);
  if (pastDays.length === 0) {
    return { current: 0, longest, lastFocusDay: days[days.length - 1] };
  }

  const lastFocusDay = pastDays[pastDays.length - 1];
  const gap = diffDayKeys(lastFocusDay, todayKey);
  let current = 0;
  if (gap === 0 || gap === 1) {
    current = 1;
    for (let i = pastDays.length - 1; i > 0; i -= 1) {
      if (diffDayKeys(pastDays[i - 1], pastDays[i]) === 1) {
        current += 1;
      } else {
        break;
      }
    }
  }

  return { current, longest, lastFocusDay };
}

/* ------------------------------------------------------------------ */
/* Tasks                                                               */
/* ------------------------------------------------------------------ */

/**
 * Validate task input. Returns { ok, errors, task } where task is
 * { title, estimate } with a trimmed title and clamped estimate.
 */
function validateTask(title, estimate) {
  const errors = {};
  const cleanTitle = typeof title === 'string' ? title.trim() : '';
  if (!cleanTitle) {
    errors.title = 'Give the task a title.';
  } else if (cleanTitle.length > MAX_TASK_TITLE_LENGTH) {
    errors.title = 'Title must be ' + MAX_TASK_TITLE_LENGTH + ' characters or fewer.';
  }

  let cleanEstimate = 1;
  if (estimate !== undefined && estimate !== null && estimate !== '') {
    const result = validateDuration(estimate, 1, MAX_TASK_ESTIMATE, 'Estimate');
    if (result.ok) {
      cleanEstimate = result.value;
    } else {
      errors.estimate = result.error;
    }
  }

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    task: { title: cleanTitle, estimate: cleanEstimate },
  };
}

/** Progress for one task: { done, estimate, remaining, percent, complete }. */
function taskProgress(task) {
  const estimate =
    task && isFiniteNumber(task.estimate) ? Math.max(1, Math.round(task.estimate)) : 1;
  const done =
    task && isFiniteNumber(task.completedPomodoros)
      ? Math.max(0, Math.floor(task.completedPomodoros))
      : 0;
  const remaining = Math.max(0, estimate - done);
  return {
    done,
    estimate,
    remaining,
    percent: Math.min(100, Math.round((done / estimate) * 100)),
    complete: done >= estimate,
  };
}

/** Total estimated pomodoros still to do across open tasks. */
function remainingPomodoros(tasks) {
  if (!Array.isArray(tasks)) return 0;
  return tasks
    .filter((task) => task && !task.done)
    .reduce((sum, task) => sum + taskProgress(task).remaining, 0);
}

const PoliFocus = {
  MODES,
  MODE_LABELS,
  DEFAULT_SETTINGS,
  SETTING_LIMITS,
  MAX_TASK_ESTIMATE,
  MAX_TASK_TITLE_LENGTH,
  validateDuration,
  validateSettings,
  durationSecondsFor,
  nextMode,
  cycleSequence,
  shouldAutoStart,
  formatTime,
  formatMinutes,
  progressFraction,
  dateKey,
  addDays,
  diffDayKeys,
  createSessionRecord,
  aggregateStats,
  calculateStreak,
  validateTask,
  taskProgress,
  remainingPomodoros,
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = PoliFocus;
}
if (typeof window !== 'undefined') {
  window.PoliFocus = PoliFocus;
}
