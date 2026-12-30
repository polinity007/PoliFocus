'use strict';

/**
 * PoliFocus UI wiring. All timer/stats maths lives in focus.js
 * (window.PoliFocus); this file owns the DOM, the ticking clock and
 * localStorage persistence. Nothing leaves the device.
 */
(function () {
  const F = window.PoliFocus;
  const BASE_TITLE = 'PoliFocus — Pomodoro Focus Timer';

  const STORAGE_KEYS = {
    settings: 'polifocus.settings.v1',
    tasks: 'polifocus.tasks.v1',
    sessions: 'polifocus.sessions.v1',
    theme: 'polifocus.theme.v1',
    activeTaskId: 'polifocus.activeTaskId.v1',
  };

  /* ---------------- Storage helpers ---------------- */

  function loadJSON(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed === null || parsed === undefined ? fallback : parsed;
    } catch (error) {
      return fallback;
    }
  }

  function saveJSON(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      /* Storage full or blocked: the app keeps working in memory. */
    }
  }

  function makeId(prefix) {
    return prefix + '-' + Date.now().toString(36) + '-' +
      Math.random().toString(36).slice(2, 8);
  }

  /* ---------------- State ---------------- */

  let settings = F.validateSettings(loadJSON(STORAGE_KEYS.settings, {})).settings;
  let tasks = loadJSON(STORAGE_KEYS.tasks, []);
  if (!Array.isArray(tasks)) tasks = [];
  let sessions = loadJSON(STORAGE_KEYS.sessions, []);
  if (!Array.isArray(sessions)) sessions = [];
  let activeTaskId = loadJSON(STORAGE_KEYS.activeTaskId, null);

  const timer = {
    mode: F.MODES.FOCUS,
    running: false,
    totalSeconds: F.durationSecondsFor(F.MODES.FOCUS, settings),
    remainingSeconds: F.durationSecondsFor(F.MODES.FOCUS, settings),
    endsAt: null, // timestamp while running; avoids interval drift
    completedFocusInCycle: 0,
    tickHandle: null,
  };

  /* ---------------- Elements ---------------- */

  const el = {};
  [
    'theme-toggle', 'theme-toggle-label', 'timer-face', 'timer-time',
    'timer-mode-label', 'timer-sr', 'progress-fill', 'cycle-dots',
    'start-pause', 'reset', 'skip', 'status-line', 'active-task-label',
    'task-form', 'task-title', 'task-estimate', 'task-error', 'task-list',
    'tasks-empty', 'tasks-summary', 'stat-today-minutes',
    'stat-today-sessions', 'stat-week-minutes', 'stat-week-sessions',
    'stat-streak', 'stat-longest-streak', 'stat-total-sessions',
    'stat-total-minutes', 'week-chart', 'history-list', 'history-empty',
    'clear-history', 'settings-form', 'setting-focus', 'setting-short',
    'setting-long', 'setting-interval', 'setting-auto-breaks',
    'setting-auto-focus', 'settings-error', 'settings-ok', 'settings-reset',
  ].forEach((id) => { el[id] = document.getElementById(id); });
  const modeTabs = Array.from(document.querySelectorAll('.mode-tab'));

  /* ---------------- Theme ---------------- */

  function applyTheme(theme) {
    const dark = theme === 'dark';
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    el['theme-toggle'].setAttribute('aria-pressed', String(dark));
    el['theme-toggle-label'].textContent = dark ? 'Light theme' : 'Dark theme';
    saveJSON(STORAGE_KEYS.theme, dark ? 'dark' : 'light');
  }

  function initialTheme() {
    const saved = loadJSON(STORAGE_KEYS.theme, null);
    if (saved === 'dark' || saved === 'light') return saved;
    return window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  el['theme-toggle'].addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme');
    applyTheme(current === 'dark' ? 'light' : 'dark');
  });

  /* ---------------- Timer rendering ---------------- */

  function activeTask() {
    return tasks.find((task) => task.id === activeTaskId && !task.done) || null;
  }

  function renderActiveTask() {
    const task = activeTask();
    el['active-task-label'].textContent = '';
    if (task) {
      el['active-task-label'].appendChild(document.createTextNode('Working on: '));
      const strong = document.createElement('strong');
      strong.textContent = task.title;
      el['active-task-label'].appendChild(strong);
    } else {
      el['active-task-label'].textContent = 'No task selected';
    }
  }

  function renderCycleDots() {
    const interval = settings.longBreakInterval;
    el['cycle-dots'].textContent = '';
    for (let i = 0; i < interval; i += 1) {
      const dot = document.createElement('span');
      dot.className = 'cycle-dot' + (i < timer.completedFocusInCycle ? ' is-done' : '');
      dot.setAttribute('aria-hidden', 'true');
      el['cycle-dots'].appendChild(dot);
    }
    el['cycle-dots'].setAttribute(
      'aria-label',
      timer.completedFocusInCycle + ' of ' + interval +
        ' focus sessions completed in this cycle'
    );
  }

  function renderTimer() {
    const label = F.MODE_LABELS[timer.mode];
    el['timer-time'].textContent = F.formatTime(timer.remainingSeconds);
    el['timer-mode-label'].textContent = timer.running
      ? label + ' in progress'
      : label + ' — ready';
    const minutesLeft = Math.ceil(timer.remainingSeconds / 60);
    el['timer-sr'].textContent =
      label + ', ' + minutesLeft + (minutesLeft === 1 ? ' minute' : ' minutes') +
      ' remaining' + (timer.running ? ', running' : ', paused');
    el['progress-fill'].style.width =
      (F.progressFraction(timer.remainingSeconds, timer.totalSeconds) * 100) + '%';
    el['start-pause'].textContent = timer.running
      ? 'Pause'
      : (timer.remainingSeconds < timer.totalSeconds ? 'Resume' : 'Start');

    modeTabs.forEach((tab) => {
      const isActive = tab.dataset.mode === timer.mode;
      tab.classList.toggle('is-active', isActive);
      tab.setAttribute('aria-selected', String(isActive));
    });

    if (timer.running) {
      document.title = F.formatTime(timer.remainingSeconds) + ' · ' + label + ' — PoliFocus';
    } else if (!document.title.startsWith('✓')) {
      document.title = BASE_TITLE;
    }
    renderCycleDots();
    renderActiveTask();
  }

  function setStatus(message) {
    el['status-line'].textContent = message;
  }

  /* ---------------- Timer behaviour ---------------- */

  function stopTicking() {
    if (timer.tickHandle !== null) {
      window.clearInterval(timer.tickHandle);
      timer.tickHandle = null;
    }
  }

  function loadMode(mode, completedFocusInCycle) {
    stopTicking();
    timer.mode = mode;
    timer.running = false;
    timer.endsAt = null;
    if (typeof completedFocusInCycle === 'number') {
      timer.completedFocusInCycle = completedFocusInCycle;
    }
    timer.totalSeconds = F.durationSecondsFor(mode, settings);
    timer.remainingSeconds = timer.totalSeconds;
    renderTimer();
  }

  function startTimer() {
    if (timer.running) return;
    el['timer-face'].classList.remove('is-alert');
    document.title = BASE_TITLE;
    timer.running = true;
    timer.endsAt = Date.now() + timer.remainingSeconds * 1000;
    stopTicking();
    timer.tickHandle = window.setInterval(tick, 250);
    setStatus(F.MODE_LABELS[timer.mode] + ' started.');
    renderTimer();
  }

  function pauseTimer() {
    if (!timer.running) return;
    timer.remainingSeconds = Math.max(0, (timer.endsAt - Date.now()) / 1000);
    timer.running = false;
    timer.endsAt = null;
    stopTicking();
    setStatus('Paused with ' + F.formatTime(timer.remainingSeconds) + ' left.');
    renderTimer();
  }

  function tick() {
    timer.remainingSeconds = Math.max(0, (timer.endsAt - Date.now()) / 1000);
    if (timer.remainingSeconds <= 0) {
      completePhase();
      return;
    }
    renderTimer();
  }

  /** Sound-free alert: gold flash + title change (+ vibration where supported). */
  function visualAlert(finishedMode) {
    const face = el['timer-face'];
    face.classList.remove('is-alert');
    // Restart the CSS animation even if it ran recently.
    void face.offsetWidth;
    face.classList.add('is-alert');
    window.setTimeout(() => face.classList.remove('is-alert'), 4000);
    document.title = '✓ ' + F.MODE_LABELS[finishedMode] + ' complete — PoliFocus';
    if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
  }

  function completePhase() {
    const finishedMode = timer.mode;
    const task = finishedMode === F.MODES.FOCUS ? activeTask() : null;

    const record = F.createSessionRecord({
      id: makeId('session'),
      mode: finishedMode,
      durationMinutes: Math.round(timer.totalSeconds / 60),
      taskId: task ? task.id : null,
      taskTitle: task ? task.title : null,
      endedAt: new Date(),
    });
    sessions.push(record);
    saveJSON(STORAGE_KEYS.sessions, sessions);

    if (task) {
      task.completedPomodoros = (task.completedPomodoros || 0) + 1;
      if (F.taskProgress(task).complete) task.done = true;
      saveJSON(STORAGE_KEYS.tasks, tasks);
    }

    const step = F.nextMode(finishedMode, timer.completedFocusInCycle, settings);
    loadMode(step.mode, step.completedFocusInCycle);
    visualAlert(finishedMode);

    if (finishedMode === F.MODES.FOCUS) {
      setStatus(step.cycleComplete
        ? 'Cycle complete. Time for a long break — well done.'
        : 'Focus session complete. Take a short break.');
    } else {
      setStatus('Break over. Ready for the next focus session?');
    }

    renderTasks();
    renderStats();
    renderHistory();

    if (F.shouldAutoStart(step.mode, settings)) startTimer();
  }

  function skipPhase() {
    const step = F.nextMode(timer.mode, timer.completedFocusInCycle, settings);
    loadMode(step.mode, step.completedFocusInCycle);
    setStatus('Skipped to ' + F.MODE_LABELS[step.mode].toLowerCase() + '.');
  }

  el['start-pause'].addEventListener('click', () => {
    if (timer.running) pauseTimer(); else startTimer();
  });
  el['reset'].addEventListener('click', () => {
    loadMode(timer.mode, timer.completedFocusInCycle);
    setStatus(F.MODE_LABELS[timer.mode] + ' reset.');
  });
  el['skip'].addEventListener('click', skipPhase);

  modeTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      loadMode(tab.dataset.mode, timer.completedFocusInCycle);
      setStatus(F.MODE_LABELS[tab.dataset.mode] + ' selected.');
    });
  });

  document.addEventListener('keydown', (event) => {
    const target = event.target;
    const typing = target && (
      target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' || target.isContentEditable
    );
    if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.code === 'Space') {
      event.preventDefault();
      if (timer.running) pauseTimer(); else startTimer();
    } else if (event.key === 'r' || event.key === 'R') {
      loadMode(timer.mode, timer.completedFocusInCycle);
    } else if (event.key === 's' || event.key === 'S') {
      skipPhase();
    }
  });

  /* ---------------- Tasks ---------------- */

  function renderTasks() {
    const list = el['task-list'];
    list.textContent = '';
    el['tasks-empty'].hidden = tasks.length > 0;

    const remaining = F.remainingPomodoros(tasks);
    const openCount = tasks.filter((task) => !task.done).length;
    el['tasks-summary'].textContent = tasks.length === 0
      ? ''
      : openCount + ' open · ' + remaining + ' pomodoro' +
        (remaining === 1 ? '' : 's') + ' to go';

    tasks.forEach((task) => {
      const progress = F.taskProgress(task);
      const item = document.createElement('li');
      item.className = 'task-item' +
        (task.done ? ' is-done' : '') +
        (task.id === activeTaskId && !task.done ? ' is-active' : '');

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'task-check';
      checkbox.checked = Boolean(task.done);
      checkbox.setAttribute('aria-label', 'Mark "' + task.title + '" as done');
      checkbox.addEventListener('change', () => {
        task.done = checkbox.checked;
        if (task.done && activeTaskId === task.id) {
          activeTaskId = null;
          saveJSON(STORAGE_KEYS.activeTaskId, activeTaskId);
        }
        saveJSON(STORAGE_KEYS.tasks, tasks);
        renderTasks();
        renderTimer();
      });

      const main = document.createElement('div');
      main.className = 'task-main';
      const title = document.createElement('div');
      title.className = 'task-title';
      title.textContent = task.title;
      const meta = document.createElement('div');
      meta.className = 'task-meta';
      const pips = document.createElement('span');
      pips.className = 'task-pips';
      pips.setAttribute('aria-hidden', 'true');
      pips.textContent =
        '●'.repeat(Math.min(progress.done, progress.estimate)) +
        '○'.repeat(progress.remaining);
      meta.appendChild(pips);
      meta.appendChild(document.createTextNode(
        ' ' + progress.done + ' of ' + progress.estimate + ' pomodoros' +
        (task.id === activeTaskId && !task.done ? ' · active' : '')
      ));
      main.appendChild(title);
      main.appendChild(meta);

      const actions = document.createElement('div');
      actions.className = 'task-actions';

      if (!task.done) {
        const selectBtn = document.createElement('button');
        selectBtn.type = 'button';
        selectBtn.className = 'btn btn-ghost btn-small';
        selectBtn.textContent = task.id === activeTaskId ? 'Selected' : 'Focus';
        selectBtn.setAttribute(
          'aria-label',
          'Focus on "' + task.title + '" for the next session'
        );
        selectBtn.addEventListener('click', () => {
          activeTaskId = task.id;
          saveJSON(STORAGE_KEYS.activeTaskId, activeTaskId);
          renderTasks();
          renderTimer();
        });
        actions.appendChild(selectBtn);
      }

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'btn btn-ghost btn-small btn-danger-ghost';
      deleteBtn.textContent = 'Delete';
      deleteBtn.setAttribute('aria-label', 'Delete task "' + task.title + '"');
      deleteBtn.addEventListener('click', () => {
        tasks = tasks.filter((t) => t.id !== task.id);
        if (activeTaskId === task.id) {
          activeTaskId = null;
          saveJSON(STORAGE_KEYS.activeTaskId, activeTaskId);
        }
        saveJSON(STORAGE_KEYS.tasks, tasks);
        renderTasks();
        renderTimer();
      });
      actions.appendChild(deleteBtn);

      item.appendChild(checkbox);
      item.appendChild(main);
      item.appendChild(actions);
      list.appendChild(item);
    });
  }

  el['task-form'].addEventListener('submit', (event) => {
    event.preventDefault();
    const estimateRaw = el['task-estimate'].value;
    const result = F.validateTask(
      el['task-title'].value,
      estimateRaw === '' ? undefined : Number(estimateRaw)
    );
    if (!result.ok) {
      el['task-error'].textContent =
        result.errors.title || result.errors.estimate || 'Check the task details.';
      return;
    }
    el['task-error'].textContent = '';
    const task = {
      id: makeId('task'),
      title: result.task.title,
      estimate: result.task.estimate,
      completedPomodoros: 0,
      done: false,
      createdAt: new Date().toISOString(),
    };
    tasks.push(task);
    if (!activeTask()) {
      activeTaskId = task.id;
      saveJSON(STORAGE_KEYS.activeTaskId, activeTaskId);
    }
    saveJSON(STORAGE_KEYS.tasks, tasks);
    el['task-title'].value = '';
    el['task-estimate'].value = '1';
    el['task-title'].focus();
    renderTasks();
    renderTimer();
  });

  /* ---------------- Stats & history ---------------- */

  function sessionWord(count) {
    return count + (count === 1 ? ' session' : ' sessions');
  }

  function renderStats() {
    const now = new Date();
    const stats = F.aggregateStats(sessions, now);
    const streak = F.calculateStreak(sessions, now);

    el['stat-today-minutes'].textContent = F.formatMinutes(stats.today.minutes);
    el['stat-today-sessions'].textContent = sessionWord(stats.today.sessions);
    el['stat-week-minutes'].textContent = F.formatMinutes(stats.week.minutes);
    el['stat-week-sessions'].textContent = sessionWord(stats.week.sessions);
    el['stat-streak'].textContent = String(streak.current);
    el['stat-longest-streak'].textContent = 'Longest: ' + streak.longest;
    el['stat-total-sessions'].textContent = String(stats.total.sessions);
    el['stat-total-minutes'].textContent =
      F.formatMinutes(stats.total.minutes) + ' all time';

    const chart = el['week-chart'];
    chart.textContent = '';
    const maxMinutes = Math.max(1, ...stats.byDay.map((day) => day.minutes));
    const todayKey = F.dateKey(now);
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    stats.byDay.forEach((day) => {
      const wrapper = document.createElement('div');
      wrapper.className = 'week-day' + (day.day === todayKey ? ' is-today' : '');

      const minutes = document.createElement('span');
      minutes.className = 'week-day-minutes';
      minutes.textContent = day.minutes > 0 ? F.formatMinutes(day.minutes) : '';

      const track = document.createElement('div');
      track.className = 'week-bar-track';
      const bar = document.createElement('div');
      bar.className = 'week-bar';
      bar.style.height = Math.round((day.minutes / maxMinutes) * 100) + '%';
      track.appendChild(bar);

      const parts = day.day.split('-').map(Number);
      const label = document.createElement('span');
      label.className = 'week-day-label';
      label.textContent = dayNames[new Date(parts[0], parts[1] - 1, parts[2]).getDay()];

      wrapper.appendChild(minutes);
      wrapper.appendChild(track);
      wrapper.appendChild(label);
      chart.appendChild(wrapper);
    });

    chart.setAttribute(
      'aria-label',
      'Focused minutes, last seven days: ' +
        stats.byDay.map((day) => day.day + ' ' + day.minutes + ' minutes').join(', ')
    );
  }

  function renderHistory() {
    const list = el['history-list'];
    list.textContent = '';
    const recent = sessions.slice(-15).reverse();
    el['history-empty'].hidden = recent.length > 0;

    recent.forEach((session) => {
      const item = document.createElement('li');
      item.className = 'history-item';

      const main = document.createElement('span');
      main.className = 'history-main';
      const badge = document.createElement('span');
      badge.className = 'history-mode';
      badge.textContent = F.MODE_LABELS[session.mode] || session.mode;
      main.appendChild(badge);
      main.appendChild(document.createTextNode(
        F.formatMinutes(session.durationMinutes) +
        (session.taskTitle ? ' — ' + session.taskTitle : '')
      ));

      const when = document.createElement('span');
      when.className = 'history-when';
      const ended = new Date(session.endedAt);
      when.textContent = Number.isNaN(ended.getTime())
        ? session.day
        : ended.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) +
          ', ' + ended.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

      item.appendChild(main);
      item.appendChild(when);
      list.appendChild(item);
    });
  }

  el['clear-history'].addEventListener('click', () => {
    if (sessions.length === 0) return;
    sessions = [];
    saveJSON(STORAGE_KEYS.sessions, sessions);
    renderStats();
    renderHistory();
    setStatus('Session history cleared.');
  });

  /* ---------------- Settings ---------------- */

  function fillSettingsForm() {
    el['setting-focus'].value = settings.focusMinutes;
    el['setting-short'].value = settings.shortBreakMinutes;
    el['setting-long'].value = settings.longBreakMinutes;
    el['setting-interval'].value = settings.longBreakInterval;
    el['setting-auto-breaks'].checked = settings.autoStartBreaks;
    el['setting-auto-focus'].checked = settings.autoStartFocus;
  }

  function readNumber(input) {
    return input.value === '' ? NaN : Number(input.value);
  }

  el['settings-form'].addEventListener('submit', (event) => {
    event.preventDefault();
    const result = F.validateSettings({
      focusMinutes: readNumber(el['setting-focus']),
      shortBreakMinutes: readNumber(el['setting-short']),
      longBreakMinutes: readNumber(el['setting-long']),
      longBreakInterval: readNumber(el['setting-interval']),
      autoStartBreaks: el['setting-auto-breaks'].checked,
      autoStartFocus: el['setting-auto-focus'].checked,
    });
    if (!result.ok) {
      el['settings-ok'].textContent = '';
      el['settings-error'].textContent = Object.values(result.errors).join(' ');
      return;
    }
    el['settings-error'].textContent = '';
    settings = result.settings;
    saveJSON(STORAGE_KEYS.settings, settings);
    fillSettingsForm();
    if (!timer.running) loadMode(timer.mode, timer.completedFocusInCycle);
    else renderTimer();
    el['settings-ok'].textContent = 'Settings saved.';
  });

  el['settings-reset'].addEventListener('click', () => {
    settings = F.validateSettings({}).settings;
    saveJSON(STORAGE_KEYS.settings, settings);
    fillSettingsForm();
    el['settings-error'].textContent = '';
    el['settings-ok'].textContent = 'Defaults restored (25 / 5 / 15, long break after 4).';
    if (!timer.running) loadMode(timer.mode, 0);
  });

  /* ---------------- Init ---------------- */

  applyTheme(initialTheme());
  fillSettingsForm();
  renderTasks();
  renderStats();
  renderHistory();
  loadMode(F.MODES.FOCUS, 0);
})();
