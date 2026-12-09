# Several Statics and Calendar Implementation Plan (Phase 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The plugin holds several statics (name, server URL, key), a picker in the main window switches between them, and a calendar window lists every static's upcoming confirmed raids with overlaps marked.

**Architecture:** Plugin-only; the Worker is unchanged (the calendar uses the existing `GET /api/week?from&to` once per static). Clash logic lives in Core so it is unit-tested. Each static gets its own `ApiClient` bound to its own URL and key. The main window works on the active static exactly as today.

**Tech Stack:** C# / net10.0, Dalamud 15 + ImGui bindings, xUnit (existing).

**Spec:** `docs/specs/2026-12-09-multi-static-design.md` (Phase 2).

## Global Constraints

- No users exist yet: the old `ServerUrl`/`MemberKey` settings are replaced outright, no migration.
- A key is only ever sent to its own static's URL (https only, existing `ApiClient` rule).
- Overlaps are shown to the member only and never block anything. Raids from different statics clash; a static's own raids cannot overlap (Worker guard) and are not compared.
- No requests from `Draw` except through `Pending<T>`; nothing starts a request on its own except opening a window or pressing a button (existing rule). The calendar loads when it opens and on its Refresh button.
- Unsaved grid edits are never silently dropped: switching static is refused while the grid is dirty (same message style as changing week).
- Tooltips and coloured text use `Ui.Tooltip` / `Ui.ColoredText`, never `SetTooltip`/`TextColored`.

## Review Focus

1. Switching static with unsaved edits is refused; a successful switch clears `me`, the selection, upcoming raids, notices and any open question (Cancel/Remind), so leader controls from static A never show in static B.
2. Static A's key is never sent to static B's URL (each client reads its own entry).
3. In the calendar one static failing (bad key, offline) shows its error and still lists the others.
4. Clash edge cases: back-to-back raids (end == start) do not clash; cancelled and ended raids are ignored; a raid overlapping two others lists both; a static with no raids is fine.
5. Deleting or reordering statics keeps the active index valid; at least one static always remains; blank names show as "Static N".

---

### Task 1: Calendar logic in Core

**Files:**
- Create: `plugin/RaidScheduler.Core/Calendar.cs`
- Test: `plugin/RaidScheduler.Tests/CalendarTests.cs`

**Interfaces:**
- `public sealed record CalendarEntry(string StaticName, RaidSummary Raid, IReadOnlyList<string> ClashesWith);`
- `public static class Calendar`
  - `IReadOnlyList<CalendarEntry> Build(IEnumerable<(string StaticName, IEnumerable<RaidSummary> Raids)> sources, long nowSlot)`: keeps only confirmed raids with `EndSlot > nowSlot`; sorted by `StartSlot`, then `StaticName`; `ClashesWith` = distinct names of other statics that have a kept raid overlapping this one (half-open `[start, end)`), in name order.
  - `string DisplayName(string? name, int index)`: trimmed name, or `"Static {index + 1}"` when blank.

- [ ] **Step 1: Write failing tests** (`CalendarTests`): sorted by start then name across two statics; cancelled and ended raids dropped; overlap marks both entries and names the other static; adjacent raids (`end == start`) do not clash; one raid overlapping two statics' raids lists both names once each; two raids of the same static are never listed as clashing with each other; empty sources give an empty list; `DisplayName` returns the trimmed name, and `"Static 1"` for null/blank/whitespace at index 0 and `"Static 3"` at index 2.
- [ ] **Step 2: Run** `dotnet test plugin/RaidScheduler.Tests`. Expected: FAIL (does not compile: `Calendar` missing).
- [ ] **Step 3: Implement** `Calendar.cs` to the interface above.
- [ ] **Step 4: Run** `dotnet test plugin/RaidScheduler.Tests`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(plugin): calendar merge with cross-static clash detection`.

### Task 2: Several statics in settings and the main window

**Files:**
- Modify: `plugin/RaidScheduler/Configuration.cs`, `Plugin.cs`, `ConfigWindow.cs`, `MainWindow.cs`
- Create: `plugin/RaidScheduler/StaticClients.cs`

**Interfaces:**
- `[Serializable] public sealed class StaticConfig { public string Name = ""; public string Url = "https://raid-scheduler.billgun.workers.dev"; public string Key = ""; }`
- `Configuration`: remove `ServerUrl`/`MemberKey`; add `List<StaticConfig> Statics` (default one entry), `int ActiveIndex`, and `StaticConfig Active` (clamps `ActiveIndex` into range; adds an entry if the list is empty). `Version` becomes 2.
- `StaticClients`: `ApiClient ForActive` (reads `config.Active` on every call, so edits apply at once) and `ApiClient For(StaticConfig s)` (bound to that entry). One shared `HttpClient`.
- `ConfigWindow`: a list of statics, each row with name, URL, key (password-style field), a Test connection button using `For(entry)` (own `Pending`), a Remove button (disabled for the last one) and "Add static". The existing hours settings stay. Edits save on change; removing keeps `ActiveIndex` valid.
- `MainWindow` takes the active client through `StaticClients.ForActive`. Toolbar after the gear: a combo of static display names (`Calendar.DisplayName`). Choosing another is refused with "Unsaved changes. Save or Refresh to discard." while `grid.IsDirty`; otherwise it sets `ActiveIndex`, saves, clears `me`, grid, window, selection, upcoming, notice, error and both open questions, and starts a full load. The title shows the active static's name.

- [ ] **Step 1:** Implement the config types and `StaticClients`; update `Plugin.cs` wiring.
- [ ] **Step 2:** Implement the `ConfigWindow` list UI and the `MainWindow` picker and reset.
- [ ] **Step 3: Run** `dotnet build plugin/RaidScheduler.sln -c Release`. Expected: 0 errors, 0 warnings. Run `dotnet test plugin/RaidScheduler.Tests`. Expected: all pass.
- [ ] **Step 4: Commit** `feat(plugin): several statics with a picker`.

### Task 3: Calendar window

**Files:**
- Create: `plugin/RaidScheduler/CalendarWindow.cs`
- Modify: `plugin/RaidScheduler/Plugin.cs`, `MainWindow.cs`, `plugin/README.md`

**Interfaces:**
- `CalendarWindow(Configuration config, StaticClients clients)`: on open and on its Refresh button, starts one `Pending` per static (a `GetWeekAsync(now, now + 336)` through `clients.For(entry)`); `Draw` takes finished results. Failures are kept per static and shown as an inline line "<name>: <ErrorText>" without hiding the others. Entries come from `Calendar.Build`; lines are grouped by local day and show `HH:mm-HH:mm`, the static name, duty/title, and for clashes a red marker "overlaps with <names>" (via `Ui.ColoredText`). Refresh is disabled while any load runs.
- `/raidsched calendar` toggles it; a Calendar button in the main toolbar (after Refresh) opens it.
- README: add a checklist section (below) and update the command list.

- [ ] **Step 1:** Implement `CalendarWindow` and wire the command and button.
- [ ] **Step 2: Run** `dotnet build plugin/RaidScheduler.sln -c Release` (expected: 0 errors, 0 warnings) and `dotnet test plugin/RaidScheduler.Tests` (expected: all pass).
- [ ] **Step 3: Add to the README checklist:** settings lists statics and lets you add, rename and remove them (not below one); Test connection works per static and a key typed for one static is rejected by another; the picker switches statics and the grid, upcoming raids, leader controls and "My notifications" all belong to the chosen one; switching with unsaved edits is refused; `/raidsched calendar` and the Calendar button list upcoming raids from all statics by day; two raids that overlap in different statics both show an overlap marker naming the other static; with one static offline its error shows and the others still list.
- [ ] **Step 4: Commit** `feat(plugin): calendar of upcoming raids across statics`.
