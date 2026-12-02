# Quadrant Todo

An Obsidian plugin that combines the Eisenhower Matrix with a calendar. Every task belongs to one of four quadrants, multi-day tasks are drawn as Gantt-style bars across the month grid, and tasks can be dragged directly on the calendar to reschedule them.

Chinese translation: [README.zh.md](README.zh.md)

## Features

- **Four quadrants** — Q1 Do now / Q2 Schedule / Q3 Delegate or simplify / Q4 Reduce or drop. Names and colours are editable in Settings.
- **Month view** — create tasks inside any date cell; multi-day tasks become bars split per week and strictly aligned to the date columns. Drag a bar to move the whole range, drag its end handles to change the duration. Hovering highlights the covered days.
- **Unscheduled inbox** — an inline input below the calendar: type a title and press Enter to add a task with no date. Drag it onto a day to schedule it; drag a scheduled task back into the inbox to clear its dates.
- **Day detail** — click a day for a 2x2 quadrant board where tasks can be checked, edited or deleted, plus a 5-star self-rating and a three-part daily review.
- **Monthly / yearly statistics** — KPIs, a 12-month trend chart (click a bar to jump to that month), quadrant summaries, a month x quadrant table and a full-year list.
- **Holidays and solar terms** — built-in public holidays (including adjusted workdays), the 24 solar terms computed from the Sun's apparent longitude (works for any year, offline) and fixed festivals. Can be switched off.
- **Daily notes** — one Markdown file per day in a configurable vault folder, listing tasks by quadrant plus the review. Only the `<!-- qt-daily:start -->` … `<!-- qt-daily:end -->` block is updated, so anything you write yourself is preserved.
- **Vault-local data** — tasks, reviews and settings live in a JSON file inside your vault, not in the plugin folder. Reinstalling the plugin, switching devices or moving to another vault loads the data back automatically.
- **Bilingual UI** — follows the Obsidian interface language (Chinese / English) by default, and can be locked to either in Settings.

The month calendar and the day detail are always in sync: every write broadcasts a refresh to all open views.

## Installation

### From the community plugin directory

1. Open **Settings -> Community plugins**.
2. Turn off **Restricted mode** if it is on.
3. Click **Browse**, search for `Quadrant Todo`, then click **Install**.
4. Enable the plugin in the **Installed plugins** list.

### Manual installation

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/JiuYang-cell/quadrant-todo/releases).
2. In your vault, create the folder `.obsidian/plugins/quadrant-todo/` if it does not exist.
3. Copy the three files into that folder.
4. Restart Obsidian (or press `Ctrl+R` / `Cmd+R` to reload), then enable **Quadrant Todo** under **Settings -> Community plugins**.

Requires Obsidian 1.4.0 or newer. `isDesktopOnly` is false, so it also runs on mobile.

## Usage

### Open the view

Click the **calendar-days** icon in the left ribbon, or run **Open Quadrant Todo** from the Command Palette. The view opens on the month calendar; use the tabs to switch between **Month**, **Day**, **Monthly** and **Yearly**. The ribbon icon, view tab, commands and settings page are all labelled with the plugin name `Quadrant Todo`.

### Create a task

1. Click the `+` button in a date cell, the **+ New task** toolbar button, or run the **New quadrant task** command.
2. Type a title, pick a quadrant (Q1-Q4, required), and optionally set a start/end date and a note.
3. Click **Save**. Leave the dates empty (or use the "leave empty = unscheduled" shortcut) and the task goes to the **Unscheduled** inbox instead.
4. In the inbox you can also use the inline quick-add row: title, quadrant and an optional date, then press Enter. It keeps the last quadrant selected so you can add several tasks in a row.

### Plan on the calendar

- **Drag a single-day task** onto another day to reschedule it. A translucent copy follows the pointer and the target day is highlighted.
- **Drag a multi-day bar** to move the whole date range (across weeks and months). Drag the handles at its left/right ends to change only the start or end date. Cut-off ends have no handle, so a bar clipped by the week boundary cannot be resized by mistake.
- **Drag a scheduled task into the Unscheduled inbox** to remove its dates; **drag an inbox item onto a day** to schedule it.
- **Click a task** to edit it; **click a day number** to open that day's detail. A tooltip shows the target date while dragging.

### Day detail and daily review

Click any day to open a 2x2 quadrant board. Tick tasks complete, edit or delete them, and fill in the **daily review** at the bottom: a 5-star completion rating plus "What went well", "What to improve" and "Tomorrow's focus". Reviews are saved automatically as you type. Use the **Daily note** button (or the **Open today's detail note** command) to write the day into a Markdown note in your vault.

### Statistics

The **Monthly** tab shows KPIs, a quadrant breakdown and a per-task table. The **Yearly** tab adds a 12-month bar chart (click a bar to jump straight to that month's statistics), a month x quadrant distribution table and a full-year task list. Use the arrows to change year or month.

### Holidays on the calendar

Date cells show the holiday name, `Off`, `Adjusted workday`, solar term or festival. Days off get a tinted background and adjusted workdays a dashed outline. Disable the whole feature in Settings if you prefer a plain calendar.

### Settings

Open **Settings -> Quadrant Todo** to configure:

- Interface language (auto / Chinese / English), first day of the week, default view, default quadrant, show completed tasks, tasks per cell, statistics scope, holiday display.
- Quadrant names, axes and colours.
- **Note folder** for daily notes, auto-sync, and a button to generate notes for all existing dates.
- **Data file** path, plus **Reload**, **Export to file** and **Scan & import** (imports tasks back from the managed blocks of daily notes).

## Data and storage

| What | Where |
| --- | --- |
| Tasks, reviews, settings | A JSON file inside your vault. The default path is displayed in **Settings -> Data file** and can be changed freely. |
| Daily notes | One `YYYY-MM-DD.md` per day, in the folder set by **Settings -> Note folder**. |
| Fallback cache | `.obsidian/plugins/quadrant-todo/data.json` — used only when the vault file does not exist yet. |

Because the data file lives in the vault, it syncs with Obsidian Sync, git or any other sync method. To move to another vault, copy the JSON file to the same path there (or point **Data file** at its new location) and click **Reload**; the plugin also reads it automatically on startup. Reinstalling or updating the plugin never removes your tasks.

If the data file ever contains git conflict markers, the plugin falls back to the local side of the conflict and warns you to merge before editing tasks.

## Development

`main.js` is hand-written CommonJS with a single dependency (`obsidian`); there is no build step.

```bash
node --check main.js
node _test.js          # fake DOM + fake Obsidian API, 100 assertions
```

Releases are automated by `.github/workflows/release.yml`: push a tag whose name matches `version` in `manifest.json` and the workflow verifies the match, generates a cryptographic build-provenance attestation for the three files with `actions/attest`, then creates a GitHub Release with `main.js`, `manifest.json` and `styles.css` attached.

## License

MIT — see [LICENSE](LICENSE).
