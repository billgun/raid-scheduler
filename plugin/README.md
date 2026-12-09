# Raid Scheduler plugin

A Dalamud plugin for a raid static. Members mark the hours they are free on a weekly grid. The raid leader sees how many people are free in each hour, picks a range, and confirms it. The Worker (see `../worker`) then posts it in Discord and DMs the members.

Design: `../docs/specs/2026-12-09-plugin-design.md`. Plan: `../docs/plans/2026-12-09-plugin.md`.

## Build

You need the .NET 10 SDK and XIVLauncher with Dalamud installed (the plugin project compiles against Dalamud in `%APPDATA%\XIVLauncher\addon\Hooks\dev`).

```sh
dotnet build plugin/RaidScheduler.sln -c Release
dotnet test plugin/RaidScheduler.Tests
```

The plugin is built to `plugin/RaidScheduler/bin/x64/Release/RaidScheduler.dll`.

## Load it in game (dev plugin)

1. In game, type `/xlsettings`, open **Experimental**, and under **Dev Plugin Locations** add the full path to `RaidScheduler.dll` above. Save.
2. Type `/xlplugins`, open **Dev Tools → Installed Dev Plugins**, and enable **Raid Scheduler**.
3. In Discord, run `/register` in your server. The reply, visible only to you, has your key and the server URL.
4. In game, `/raidsched config`. Paste the URL and key, then press **Test connection**. It should say "Connected as <name>".
5. `/raidsched` opens the week grid.

Commands: `/raidsched` opens the grid, `/raidsched config` opens settings. Running `/register` again replaces your key.

## Using it

- Click a cell to mark yourself free, click again to unmark. Drag to paint many cells with the first cell's new state. **Save** stores the week. **Copy last week** fills the week from last week's pattern. Cells show how many members are free, and a white border marks the hours you are free.
- Hours after midnight (like 00:00 and 01:00) sit in the column of the evening they belong to.
- Leaders also get: hover a cell to see who is missing; **shift-drag** down a column to select up to 12 hours; **Confirm raid** to pick a duty, add a title and post to Discord; **Cancel** next to each upcoming raid.
- A new raid that overlaps a confirmed one is refused until the old one is cancelled.
- **Several statics:** in settings add one entry per static (name, server URL, the key from `/register` in that server). With two or more, a picker appears in the main window toolbar; the grid, upcoming raids, leader controls and "My notifications" all belong to the chosen static. The window title shows which one.
- **Calendar:** `/raidsched calendar` or the Calendar button lists upcoming confirmed raids from all your statics by day, and marks raids in different statics that overlap. It only shows; it never blocks a booking.


## How it works (for review)

- **Three projects.** `RaidScheduler.Core` is plain C# with no Dalamud code: slot and week math (`TimeSlots`, `VisibleHours`, `WeekWindow`), the grid state (`WeekGrid`), the HTTP client (`ApiClient`) and small helpers. `RaidScheduler.Tests` tests Core. `RaidScheduler` is the thin Dalamud part: `Plugin`, `Configuration`, `ConfigWindow`, `MainWindow`, `ConfirmDialog`, `DutyList`.
- **Slots.** A slot is one UTC hour: `floor(unixSeconds / 3600)`. The Worker stores availability as slots. The grid shows them in your local time zone.
- **Raid nights.** Rows after midnight belong to the same raid night, so Sunday's 01:00 row is early next Monday. A week's range is Monday 00:00 to next Monday 00:00 local plus the number of after-midnight rows. GET and PUT use the same range, so saving Sunday 01:00 is never rejected as out of range.
- **Hidden hours are kept.** Your slots are kept as a set of slot numbers, and Save sends the whole set for the week, including hours hidden by the visible-hours setting.
- **No background requests.** Every request starts from a button press or from opening the window. `Pending<T>` runs a request in the background; `Draw` starts it and picks up the result next frame, and never waits. While a request runs its buttons are disabled, which also stops a double click posting two raids.
- **Errors never crash.** `ApiClient` turns timeouts, offline, bad answers and Worker errors into an `ApiError`, shown inline.
- **Privacy.** The plugin sends only your key, your availability slots and raid fields. No character name, no Content ID.
- **Duties.** The picker is built once from the game's own `ContentFinderCondition` sheet (Raids, Trials including Extreme and Unreal, Ultimates, Chaotic Alliance raid), newest first. No network.

## In-game checklist

Run through this after building. Each item is something the unit tests can't see.

**Settings**
- [ ] `/raidsched config` opens settings. Test connection with an empty key says "Enter the server URL and your key in settings first."
- [ ] With your real key it says "Connected as <name>" (and "(leader)" if you hold the leader role). With a wrong key it says the key isn't valid.
- [ ] Close and reopen the game: URL, key and hours are still there. No request is made until you press Test connection.

**Grid (any member)**
- [ ] `/raidsched` shows the right week with your saved hours.
- [ ] Click toggles a cell; dragging across cells paints them all to the first cell's new state.
- [ ] Save, close the window, reopen: same cells. 00:00 and 01:00 rows appear in the same column as the evening before.
- [ ] Hide some hours in settings (and Refresh), save, show them again: the hours saved there are still set.
- [ ] Copy last week fills this week from last week.
- [ ] Changing week with unsaved edits is refused with an inline message.
- [ ] Turn the network off: Refresh shows "Couldn't reach the server." and the game does not freeze.

**Leader**
- [ ] Hovering a cell lists who is missing. A non-leader sees no leader controls.
- [ ] Shift-drag selects a range. Selecting over 12 hours is refused. Confirm raid opens with the right local times.
- [ ] Duty search narrows the list; the chosen duty appears in the Discord message. Posting sends the channel message and DMs.
- [ ] Double-clicking Post to Discord sends one raid only.
- [ ] Booking an overlapping time shows the overlap message and posts nothing.
- [ ] With `/announce post:off` and every member on `/notify dm:off`, a "Nobody will be notified" warning appears and needs a second click.
- [ ] Cancel asks first, edits the Discord message, and a double click does not cancel twice.
- [ ] Posting or cancelling does not wipe unsaved grid edits.

### Notifications, Remind and the Settings button
Needs the new Worker deployed first (the new plugin rejects an old Worker's `/api/me` with a "bad response" error).

- [ ] The main window title bar has a gear icon on the far left of the title-bar icons (left of the burger, arrow and X) that opens the settings window, with a "Settings" tooltip.
- [ ] "My notifications" shows two boxes matching `/notify` in Discord. Toggling one changes what `/notify` reports, and the change survives closing and reopening the window.
- [ ] While a toggle is being saved the boxes are greyed; a failure shows an inline error and the box goes back to the server's value.
- [ ] After turning your own DM off (and everyone else's), the confirm dialog's "Nobody will be notified" warning reflects it without pressing Refresh.
- [ ] As leader, each upcoming raid has Remind. It asks "Remind N members?" first; Yes posts a new "Raid reminder" message in the channel and DMs, and does not edit the original confirmation.
- [ ] Double-clicking Yes sends one reminder only. Reminding a raid that has already ended is refused with a message and sends nothing.
- [ ] A non-leader sees no Remind or Cancel.

### Several statics and the calendar
- [ ] Restart the game (or reload the plugin) with two statics set up: the list is the same two entries, no blank "Static 1" has appeared, and the active static is unchanged.
- [ ] Settings lists your statics. Add static creates a new entry; each has name, URL and key, a Test connection button and a Remove button. The active one cannot be removed, and at least one always remains.
- [ ] Test connection works per static, and a key from one static is rejected when typed into another static's entry (it is only ever sent to its own URL).
- [ ] With two or more statics the main window shows a picker. Choosing another reloads the grid, upcoming raids, leader controls and "My notifications" for that static, and the title shows its name.
- [ ] Switching with unsaved grid edits is refused with "Unsaved changes. Save or Refresh to discard." The picker is greyed while anything is loading or saving.
- [ ] Switching closes an open Confirm raid dialog and clears any open Cancel/Remind question.
- [ ] `/raidsched calendar` and the Calendar button open a separate window that lists upcoming raids from every static, grouped by day with the static's name in brackets.
- [ ] Two raids at overlapping times in different statics each show a red "overlaps with <other static>". Back-to-back raids do not.
- [ ] With one static's key wrong or the network off, the calendar shows that static's error and still lists the others.
