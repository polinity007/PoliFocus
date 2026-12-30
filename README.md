# PoliFocus

A free Pomodoro focus timer with tasks, session stats and streaks.
No account, no tracking, no server — everything runs in your browser
and your data stays on your device.

**Live demo:** https://polinity007.github.io/PoliFocus/
(available once GitHub Pages is enabled for this repository — see below)

## Features

- **Focus / short break / long break cycles** — classic 25 / 5 / 15
  minutes by default, with a long break after every 4 focus sessions.
- **Custom durations** — set your own focus and break lengths and the
  long-break interval (for example 50 / 10, long break after 3).
- **Optional auto-start** for breaks and/or the next focus session.
- **Task list tied to sessions** — add tasks with an estimated number
  of pomodoros, pick the one you are working on, and watch its
  progress fill in as sessions complete. Mark tasks done or delete
  them any time.
- **Session history** — every completed focus and break session, with
  the task it belonged to.
- **Stats** — focused time and sessions for today, the last 7 days
  (with a simple bar chart) and all time.
- **Streaks** — current and longest day streaks. Your streak stays
  alive until the end of the day after your last focus session.
- **Sound-free alerts** — when a phase ends the timer flashes gold and
  the browser tab title changes, so it works in quiet rooms and
  libraries. (On phones that support it, there is also a short
  vibration.)
- **Light and dark themes** — midnight blue, gold and paper; follows
  your system preference the first time, then remembers your choice.
- **Keyboard accessible** — labelled controls, visible focus rings,
  reduced-motion support, and shortcuts: `Space` start/pause, `R`
  reset, `S` skip (when you are not typing).
- **Mobile-first and installable** — responsive layout plus a PWA
  manifest, so it can be added to a home screen.
- **Private by design** — tasks, sessions, settings and theme are kept
  in your browser's `localStorage` only. Nothing is uploaded anywhere.

## How to run

It is a static site — no build step, no dependencies, no API keys.

**Option 1 — just open it:** download or clone this repository and open
`index.html` in any modern browser.

**Option 2 — serve it locally** (recommended, so the PWA manifest loads
properly):

```bash
git clone https://github.com/polinity007/PoliFocus.git
cd PoliFocus
python3 -m http.server 8000
```

Then visit http://localhost:8000

## GitHub Pages

This repository is ready for GitHub Pages. To publish it, the owner
enables it once in **Settings → Pages → Build and deployment →
Deploy from a branch**, choosing branch `main` and folder `/ (root)`.
The app is then live at https://polinity007.github.io/PoliFocus/

## Project structure

| File | Purpose |
| --- | --- |
| `index.html` | Page structure and accessible labels |
| `styles.css` | Midnight blue + gold + paper theme, light/dark, responsive |
| `focus.js` | Pure timer/stats engine — cycle sequencing, duration validation, stats aggregation, streaks, formatting. No DOM, runs in browser and Node |
| `script.js` | UI wiring: ticking clock, tasks, history, `localStorage` persistence |
| `tests/focus.test.js` | Engine tests using Node's built-in `assert` |
| `manifest.json`, `icon.svg` | PWA manifest and app icon |

## Tests

```bash
node tests/focus.test.js
```

The suite covers cycle sequencing (including custom long-break
intervals), duration validation, stats aggregation across today/week/
total, streak calculation edge cases (yesterday still counts, gaps
break the streak, month boundaries, future-dated sessions), task
validation and progress, and time formatting.

## Notes

- The timer is driven by an end timestamp rather than counting ticks,
  so it stays accurate even if the tab is throttled in the background.
- Skipping a phase does not record a session; only completed phases
  count toward stats and streaks.
- Clearing your browser's site data will remove your tasks and history.

## Licence

MIT — see [LICENSE](LICENSE).
