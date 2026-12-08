# Quadrant TodoList

An Obsidian plugin that combines the Eisenhower Matrix with a calendar. Tasks can belong to one of four quadrants or stay unassigned for a while, multi-day tasks are drawn as Gantt-style bars across the month grid, and tasks can be dragged directly on the calendar to reschedule them.

Chinese translation: [README.zh.md](README.zh.md)

## Features

- **Four quadrants, optional** — Q1 Do now / Q2 Schedule / Q3 Delegate or simplify / Q4 Reduce or drop. Names and colours are editable in Settings. A task can also be saved as **No quadrant** and stay unassigned until you decide where it belongs.
- **Month view** — create tasks inside any date cell; multi-day tasks become bars split per week and strictly aligned to the date columns. Drag a bar to move the whole range, drag its end handles to change the duration. Hovering highlights the covered days.
- **Unscheduled inbox** — an inline input below the calendar: type a title and press Enter to add a task with no date. Drag it onto a day to schedule it; drag a scheduled task back into the inbox to clear its dates.
- **Day detail** — click a day for a 2x2 quadrant board where tasks can be checked, edited or deleted, plus a 5-star self-rating and a three-part daily review. Drag a task between quadrants, and completed tasks show a completion time accurate to the minute.
- **Day view inbox** — today's day view also has an **Unscheduled** section. Add an unassigned task there, drag it into a quadrant to schedule it for today, or drag a task from a quadrant back into the inbox to unschedule it.
- **Day-view date limit** — new tasks created from the day view have their start date locked to the viewed day; the end date can be that day or a later date. Month view creation stays unrestricted.
- **Repeating tasks** — choose **Daily**, **Weekly**, **Monthly**, **Yearly**, or **Does not repeat**, then set an end date (up to 366 occurrences). Each occurrence is an independent task, so completing or moving one day does not affect the others. Edit or delete a single occurrence, or apply the change / delete the whole series.
- **Daily notes** — one Markdown file per day in a configurable vault folder, rendered as 2x2 coloured callout cards that match the day view. Each generated line carries a hidden task id; ticking, renaming or adding a task in the note can sync back to the plugin data and calendar.
- **Monthly / yearly statistics** — KPIs, a 12-month trend chart (click a bar to jump to that month), quadrant summaries, a month x quadrant table and a full-year list.
- **Holidays and solar terms** — built-in public holidays (including adjusted workdays), the 24 solar terms computed from the Sun's apparent longitude (works for any year, offline) and fixed festivals. Can be switched off.
- **Vault-local data with configurable paths** — tasks, reviews and settings live in a JSON file inside your vault. Data root and subpath are separate settings, with folder suggestions; daily notes have their own configurable folder.
- **Bilingual UI** — follows the Obsidian interface language (Chinese / English) by default, and can be locked to either in Settings.
- **Liquid Glass styling** — the day view, statistics and daily-note cards use a soft glass theme; the month calendar keeps the standard Obsidian look.
- **Keyboard shortcut** — `Ctrl+T` on Windows/Linux and `Cmd+T` on macOS opens Quadrant TodoList. You can change it in **Settings -> Hotkeys**.
- **Localized date picker** — date fields use a `YYYY-MM-DD` text input plus a built-in calendar popover in English or Chinese, so they no longer inherit the operating system's native date-control language.

The month calendar and the day detail are always in sync: every write broadcasts a refresh to all open views.

## Installation

### From the community plugin directory

1. Open **Settings -> Community plugins**.
2. Turn off **Restricted mode** if it is on.
3. Click **Browse**, search for `Quadrant TodoList`, then click **Install**.
4. Enable the plugin in the **Installed plugins** list.

### Manual installation

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/JiuYang-cell/quadrant-todo/releases).
2. In your vault, create the folder `.obsidian/plugins/quadrant-todo/` if it does not exist.
3. Copy the three files into that folder.
4. Restart Obsidian (or press `Ctrl+R` / `Cmd+R` to reload), then enable **Quadrant TodoList** under **Settings -> Community plugins**.

Requires Obsidian 1.4.0 or newer. `isDesktopOnly` is false, so it also runs on mobile.

## Usage

### Open the view

Click the **calendar-days** icon in the left ribbon, press `Ctrl+T` / `Cmd+T`, or run **Open Quadrant TodoList** from the Command Palette. The view opens on the month calendar; use the tabs to switch between **Month**, **Day**, **Monthly** and **Yearly**.

### Create a task

1. Click the `+` button in a date cell, the **+ New task** toolbar button, or run the **New quadrant task** command.
2. Type a title, pick a quadrant (Q1-Q4) or choose **No quadrant**, then optionally set a start/end date and a note.
3. Click **Save**. If **Single day** is off, a date is required; choose a date range, tick **Single day**, or choose **No quadrant** to keep it unscheduled.

### Day view inbox

In today's day view, the **Unscheduled** section lists undated tasks and tasks without a quadrant:

- Click its `+` button to create a new unassigned task.
- Drag an item into a quadrant to schedule it for today.
- Drag a task from any quadrant back into the inbox to clear its quadrant and dates.

### Plan on the calendar

- **Drag a single-day task** onto another day to reschedule it. A translucent copy follows the pointer and the target day is highlighted.
- **Drag a multi-day bar** to move the whole date range (across weeks and months). Drag the handles at its left/right ends to change only the start or end date.
- **Drag a scheduled task into the Unscheduled inbox** to remove its dates; **drag an inbox item onto a day** to schedule it.
- **Click a task** to edit it; **click a day number** to open that day's detail.

### Day detail and daily review

Click any day to open a 2x2 quadrant board. Tick tasks complete, edit or delete them, drag them between quadrants, and fill in the **daily review** at the bottom: a 5-star completion rating plus "What went well", "What to improve" and "Tomorrow's focus". Reviews are saved automatically as you type. Use the **Daily note** button to write the day into a Markdown note in your vault.

### Daily notes

- The note contains a managed `<!-- qt-daily:start -->` … `<!-- qt-daily:end -->` block and is rendered as 2x2 coloured cards.
- Completed tasks show `Done HH:MM` in the day view and `(done HH:MM)` in the note.
- Ticking a checkbox, renaming a task or adding a `- [ ]` line under a quadrant in the note is synced back to the plugin data and calendar (configurable in Settings).
- Your own content outside the managed block is never overwritten.

### Statistics

The **Monthly** tab shows KPIs, a quadrant breakdown and a per-task table. The **Yearly** tab adds a 12-month bar chart, a month x quadrant distribution table and a full-year task list.

### Settings

Open **Settings -> Quadrant TodoList** to configure:

- Interface language (auto / Chinese / English), first day of the week, default view, default quadrant, show completed tasks, tasks per cell, statistics scope, holiday display.
- Quadrant names, axes and colours.
- **Daily note folder**, auto-sync to notes, and sync note edits back to the calendar.
- **Data root path** and **data subpath** (with folder suggestions), plus **Reload**, **Export to file** and **Scan & import**.
- Clear all tasks and export a task backup.

## Data and storage

| What | Where |
| --- | --- |
| Tasks, reviews, settings | `<data root>/<data subpath>/quadrant-todo.json`. Defaults to `四象限计划/数据/quadrant-todo.json`; both parts are editable with path suggestions. |
| Daily notes | One `YYYY-MM-DD.md` per day in the folder set by **Settings -> Daily note folder**. |
| Fallback cache | `.obsidian/plugins/quadrant-todo/data.json` — used only when the vault file does not exist yet. |

Because the data file lives in the vault, it syncs with Obsidian Sync, git or any other sync method. To move to another vault, copy the JSON file there (or point the data path at its new location) and click **Reload**.

If the data file ever contains git conflict markers, the plugin falls back to the local side of the conflict and warns you to merge before editing tasks.

## Development

`main.js` is hand-written CommonJS with a single dependency (`obsidian`); there is no build step.

```bash
node --check main.js
```

Releases are automated by `.github/workflows/release.yml`: push a tag whose name matches `version` in `manifest.json` and the workflow verifies the match, generates a cryptographic build-provenance attestation for the three files with `actions/attest`, then creates a GitHub Release with `main.js`, `manifest.json` and `styles.css` attached.

## Feedback and privacy

- **GitHub Issues is the source of truth** for reproducible bugs and concrete feature requests: [open an issue](https://github.com/JiuYang-cell/quadrant-todo/issues/new/choose). Templates ask for version, platform, and reproduction steps.
- **GitHub Discussions** is for open-ended design questions and workflows: [join the discussion](https://github.com/JiuYang-cell/quadrant-todo/discussions).
- **The Obsidian forum** is the community space for usage questions and shared setups: [search Quadrant TodoList](https://forum.obsidian.md/search?q=Quadrant%20TodoList).
- The same links are available inside **Settings → Quadrant TodoList → Feedback & support**, so users do not have to hunt for them.
- **No telemetry.** The plugin does not send usage events, analytics, task content, vault paths, or identifiers anywhere. Feedback happens only when a user chooses to open one of the links and submit it.

## License

MIT — see [LICENSE](LICENSE).
