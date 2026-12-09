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
3. In game, `/raidsched signin` (or the Sign in with Discord button in the main window). Press **Sign in with Discord**, then **Open in browser**, approve on Discord, and type the code the browser shows into the plugin.
4. `/raidsched statics` lists the statics in your Discord servers. Press **Join** next to yours.
5. `/raidsched` opens the week grid.

Commands: `/raidsched` opens the grid, `/raidsched signin` the sign-in window, `/raidsched statics` your statics, `/raidsched config` settings, `/raidsched calendar` the calendar.

## Using it

- Click a cell to mark yourself free, click again to unmark. Drag to paint many cells with the first cell's new state. **Save** stores the week. **Copy last week** fills the week from last week's pattern. Cells show how many members are free, and a white border marks the hours you are free.
- Hours after midnight (like 00:00 and 01:00) sit in the column of the evening they belong to.
- Leaders also get: hover a cell to see who is missing; **shift-drag** down a column to select up to 12 hours; **Confirm raid** to pick a duty, add a title and post to Discord; **Cancel** next to each upcoming raid.
- A new raid that overlaps a confirmed one is refused until the old one is cancelled.
- **Several statics:** join each from the Statics window. With two or more, a picker appears in the main window toolbar; the grid, upcoming raids, leader controls and "My notifications" all belong to the chosen static. The window title shows which one.
- **Calendar:** `/raidsched calendar` or the Calendar button lists upcoming confirmed raids from all your statics by day, and marks raids in different statics that overlap. It only shows; it never blocks a booking.


## How it works (for review)

- **Three projects.** `RaidScheduler.Core` is plain C# with no Dalamud code: slot and week math (`TimeSlots`, `VisibleHours`, `WeekWindow`), the grid state (`WeekGrid`), the HTTP client (`ApiClient`) and small helpers. `RaidScheduler.Tests` tests Core. `RaidScheduler` is the thin Dalamud part: `Plugin`, `Configuration`, `ConfigWindow`, `MainWindow`, `ConfirmDialog`, `DutyList`.
- **Slots.** A slot is one UTC hour: `floor(unixSeconds / 3600)`. The Worker stores availability as slots. The grid shows them in your local time zone.
- **Raid nights.** Rows after midnight belong to the same raid night, so Sunday's 01:00 row is early next Monday. A week's range is Monday 00:00 to next Monday 00:00 local plus the number of after-midnight rows. GET and PUT use the same range, so saving Sunday 01:00 is never rejected as out of range.
- **Hidden hours are kept.** Your slots are kept as a set of slot numbers, and Save sends the whole set for the week, including hours hidden by the visible-hours setting.
- **No background requests.** Every request starts from a button press or from opening the window. `Pending<T>` runs a request in the background; `Draw` starts it and picks up the result next frame, and never waits. While a request runs its buttons are disabled, which also stops a double click posting two raids.
- **Errors never crash.** `ApiClient` turns timeouts, offline, bad answers and Worker errors into an `ApiError`, shown inline.
- **Privacy.** The plugin sends only your session token, your availability slots and raid fields. The token is stored in the plugin's config file and sent only to the server address in settings; Discord never gives the plugin your Discord password or token. No character name, no Content ID.
- **Duties.** The picker is built once from the game's own `ContentFinderCondition` sheet (Raids, Trials including Extreme and Unreal, Ultimates, Chaotic Alliance raid), newest first. No network.

## In-game checklist

Run through this after building. Each item is something the unit tests can't see.

**Settings**
- [ ] `/raidsched config` opens settings: server URL, who you are signed in as, and the visible hours.
- [ ] Close and reopen the game: URL, hours, the sign-in and the active static are still there.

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
- [ ] Restart the game (or reload the plugin) with two statics joined: the left column lists the same two, no blank entry has appeared, and the active static is unchanged.
- [ ] `/raidsched statics` lists the statics in your Discord servers: joined ones say "joined", others have Join. Join works; a server whose raider role you lack refuses with a message about the raider role.
- [ ] The main window has a left column with All calendars and each joined static. Choosing a static reloads the grid, upcoming raids, leader controls and "My notifications" for that static, and the title shows its name.
- [ ] Switching with unsaved grid edits is refused with "Unsaved changes. Save or Refresh to discard." The left column is greyed while anything is loading or saving.
- [ ] Switching closes an open Confirm raid dialog and clears any open Cancel/Remind question.
- [ ] `/raidsched calendar` opens a separate window (the old list view; the main window's All calendars replaces the Calendar button) that lists upcoming raids from every static, grouped by day with the static's name in brackets.
- [ ] Two raids at overlapping times in different statics each show a red "overlaps with <other static>". Back-to-back raids do not.
- [ ] With the network off, the calendar shows the error and nothing crashes.

### Redesigned window (crowns, all calendars, best blocks, roster, leave)
- [ ] Statics you lead in Discord (leader role) show a gold crown at the right of their name in the left column; statics where you are only a member have none. "Refresh list" updates the crowns.
- [ ] **All calendars**: one week of confirmed raids from every joined static, each static in its own colour with its first letter. Hours where two statics have a raid at once are amber with a count, and "Overlaps this week" names both statics. Back-to-back raids are not marked.
- [ ] Clicking a single raid in All calendars opens that static. The < and > buttons change the week, Refresh reloads, and nothing is requested until you press something.
- [ ] A static view shows "Best raid blocks this week": the raid length (1 to 5, default 3) and raid days per week (1 to 4, default 2) buttons change the list at once and are still set after a restart. Each block shows local times and "N of M free the whole block".
- [ ] Marking yourself free and pressing Save updates the best blocks (the grid reloads after saving). Blocks in the past, in an hour nobody is free, or on top of a confirmed raid never appear.
- [ ] Two suggested blocks never share an hour, even around midnight (a night such as 22:00 to 01:00 is suggested once).
- [ ] After you Confirm a block, it disappears from the best blocks; after you Cancel that raid it comes back (the week reloads by itself unless you have unsaved grid edits).
- [ ] Sign out while All calendars or Refresh list is still loading, then sign in as another account: no raids or statics of the old account appear.
- [ ] As leader, each block has Confirm, which opens the confirm dialog with that start and end. As member there is no Confirm and the text says only the leader can confirm raids.
- [ ] The Raiders list shows everyone, a crown by the leader(s) and "(you)" by you. A crown can lag until that person was last checked; it is display only.
- [ ] As member, **Leave static** asks first (availability is deleted, rejoining starts empty). After Yes the static disappears from the list and All calendars opens. Leaders are not offered Leave.
- [ ] Leaving then Join again (Your statics window) works, and your raids created before leaving still show in the static.

### Discord sign-in
- [ ] Not signed in, the main window shows "Sign in with Discord" and no grid. `/raidsched signin` opens the sign-in window.
- [ ] **Sign in with Discord** then **Open in browser** opens the Discord approval page; after approving, the browser shows a code like `K7M2-9XQ4` and "Never share it".
- [ ] A wrong code says "That code is wrong. Check it and try again." Five wrong codes end that sign-in ("This sign-in has expired. Start again.") even if the right code is typed afterwards.
- [ ] The right code signs in and shows your Discord name; the same code a second time is refused.
- [ ] After signing in your joined statics appear and the main window loads the first one.
- [ ] **Sign out** clears the sign-in and the main window shows "Sign in with Discord" again.
- [ ] **Sign out everywhere** asks "Sign out of all devices?" first; after Yes, a copy of the old token (for example from a second computer) gets 401 on the next request.
- [ ] `/remove` of you in Discord: on the next load that static disappears from the picker (or shows "You are not a member of this static") and your other statics are unaffected.
- [ ] An old member key (from before sign-in existed) no longer works anywhere.
- [ ] Restart the game: still signed in, same active static, no request made until the window opens.
