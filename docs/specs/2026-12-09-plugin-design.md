# Raid Scheduler Plugin: Design

Date: 2026-12-09 Â· Owner: Billy Â· Status: draft for approval
Builds on: `docs/specs/2026-12-09-raid-scheduler-design.md` (Â§2, Â§3, Â§8, Â§11 and Â§12 still apply) and the deployed Worker API.

## 1. Intent

The in-game half of the raid scheduler. Members mark free hours on a weekly grid. The leader sees how many people are free in each hour, picks a range, and confirms it. The Worker then posts it to Discord. Billy has no C# experience, so the code must be plainly structured and commented enough for him to explain it in review (Dalamud's AI policy).

**Scope (decided by Billy):** everything in spec Â§11 in one plan: settings, test connection, week grid with save, copy last week, leader overlay, duty picker, confirm dialog, upcoming raids list with cancel.

## 2. Goals, non-goals, anti-goals

**Goals:** member mode and leader mode as in spec Â§11; every error shown inline; logic that doesn't need the game is unit tested.

**Non-goals:** publishing to the official Dalamud repo (a later step, with a hand-made icon and the AI-use disclosure in the PR); reminders or overlays; multiple statics per install; changes to the Worker unless the plugin finds a real gap.

**Anti-goals (failure even if it works):** any timer, polling or request not caused by a user action; sending or storing any game identity (no character name, no Content ID); crashing or blocking the game on a network error.

## 3. Constraints

- **Confirmed on this machine:** Dalamud.NET.Sdk 15.0.0 (the official SamplePlugin uses it), Dalamud 15.0.4.2 installed at `%APPDATA%\XIVLauncher\addon\Hooks\dev` running on net10.0, .NET 10 SDK 10.0.203 installed. The plugin project is net10.0-windows (set by the SDK); Core targets net10.0. The SDK builds against the installed Dalamud, so XIVLauncher with Dalamud must stay installed to compile the plugin project.
- No automatic requests; HTTPS only; the default URL is a DNS name (`https://raid-scheduler.billgun.workers.dev`) and the user can edit it.
- Dalamud APIs can't run outside the game. Billy tests in game via a dev plugin; Claude can only build and unit test.

## 4. Approaches considered

1. **One project.** Everything in the Dalamud plugin project. Simplest layout, but the logic can only be tested by launching the game.
2. **Three projects (chosen).** `RaidScheduler.Core` is a plain class library with no Dalamud references (slot and week math, grid state, API client). `RaidScheduler.Tests` is xUnit and tests Core. `RaidScheduler` is the Dalamud plugin (windows, config, commands, duty list) and is thin. Trades a little extra structure for testing the hard parts without the game, and it keeps the ImGui code short enough for Billy to read.
3. **Dalamud.Hosting with dependency injection.** More idiomatic for large plugins, but adds concepts a first C# project doesn't need. Rejected.

## 5. Design

**Layout**
```
plugin/
  RaidScheduler.sln
  RaidScheduler.Core/    TimeSlots, WeekGrid, ApiClient, models   (net10.0, no Dalamud)
  RaidScheduler.Tests/   xUnit
  RaidScheduler/         Plugin, Configuration, MainWindow, ConfigWindow, ConfirmDialog, DutyList
```

**Core**
- `TimeSlots`: slot = floor(unix seconds / 3600). Converts between slots and local `DateTime` using `TimeZoneInfo.Local`. A week is Monday 00:00 to next Monday 00:00 local, converted to a UTC slot range `[from, to)`. In a daylight-saving week this is 167 or 169 slots, always at most the Worker's 336 cap.
- **Visible hours that cross midnight (default 17:00 to 02:00): raid-night mapping.** The rows after midnight belong to the same raid night, so Sunday's 01:00 row is the early hours of next Monday. The window is [from, to) where rom is Monday 00:00 local and 	o is next Monday 00:00 plus the post-midnight overflow (2 hours by default), so it stays contiguous and under 336 slots. GET and PUT use the same window, so Sunday 01:00 saves without the Worker's 400 `invalid_slots`. The window's first hours (Monday 00:00 to 02:00) are the previous night's overflow and are shown under the previous week's Sunday column, not Monday. Core test: Sunday 01:00 saves without a 400.
- `WeekGrid`: holds the loaded availability, the member's own slots and the dirty state. Operations: toggle a cell; paint a range with the first cell's new state; copy last week (shifted by exactly 7 local days); compute the slot list to save. **Save sends the full `[from, to)` range including slots in hours hidden by the visible-hours setting**, so hiding hours never deletes data.
- `ApiClient`: `HttpClient` with a 10 second timeout, `System.Text.Json`, Bearer key. Methods match the Worker: `GetMe`, `GetWeek`, `PutAvailability`, `CreateRaid`, `CancelRaid`. Errors map to a typed result carrying the Worker's `error` code and `message`. Never throws into the UI.

**Plugin**
- `/raidsched` opens the main window; `/raidsched config` opens settings.
- Settings: server URL, member key (masked), visible hour range (default 17:00 to 02:00, may cross midnight), Test connection (calls `GET /api/me`).
- Main window, member mode: Monday to Sunday grid in local time, each cell shows total free and whether "you" are free ("6/8"), colour greener with more people, full green when everyone is free. Click toggles, drag paints. Refresh, previous and next week, Copy last week, Save with an unsaved-changes marker. Network happens only on open, Refresh, week change, Save, Confirm, Cancel and Test connection.
- Leader mode (when `isLeader` from `/api/me`): hovering a cell lists who is missing; shift-drag selects a range (at most 12 hours); Confirm opens the dialog.
- Confirm dialog: duty (searchable, optional), title (max 100), start and end, "Post to Discord". If `announcePost` is false and `dmOnCount` is 0, warn that nobody will be notified and ask before posting. After posting, show "Couldn't DM: names (DMs from this server are off)" for `dmFailed`. Errors shown inline: 403 not a leader, 409 overlaps a confirmed raid, 502 couldn't post in the channel.
- Duty picker: built once from the game's `ContentFinderCondition` sheet via `IDataManager`, filtered to raid content (Raids, Trials including Extreme and Unreal, Ultimates), newest first. No network. The exact filter is confirmed against the sheet at build time.
- Upcoming raids: independent of the week being viewed. On open and Refresh the plugin also calls `GET /api/week?from=nowSlot&to=nowSlot+336` and lists confirmed raids with `endSlot > nowSlot`, with a Cancel button for leaders that asks first. No Worker change.
- Confirm and Cancel are disabled while a request is in flight. The Worker's overlap guard checks, posts, then inserts, so two near-simultaneous requests could both pass it. Only the plugin's in-flight lock stops a double-click.
- Async pattern, used everywhere: start a `Task`, keep it in a field, check `IsCompleted` in `Draw`, never `.Result` or `await` on the draw thread. One `HttpClient` per plugin, disposed on unload.
- Config is stored with Dalamud's standard plugin configuration.

**Testing**
- xUnit for Core: slot and week math (including daylight-saving weeks and half-hour time zones), toggle and paint, copy last week, hidden-hours preservation on save, and the API client against a fake `HttpMessageHandler` (auth header, request bodies, error mapping, timeout).
- Manual in-game checklist for the plugin project, written into the plan for Billy to run.

## 6. My calls (not from Billy)

- Three-project layout (above).
- Default server URL is Billy's deployed Worker; editable.
- The plugin is loaded as a dev plugin from the build output; no packaging or repository submission now.
- The dialog caps raids at 12 hours to match the Worker, and shows the Worker's message for any API error.

## 7. Left to the builder

Exact Dalamud SDK version and API level, project template and manifest fields; ImGui table and drag implementation; colours; the `ContentFinderCondition` content-type filter; xUnit version.

