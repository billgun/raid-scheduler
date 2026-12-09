# Plugin Redesign (MVP) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the redesigned plugin window: statics list with crowns, an all-calendars overlap view, best raid blocks, a raiders list, and leader and member actions.

**Architecture:** Four small additive Worker changes first (leader flag, overview, leave, cached leader column), then Dalamud-free logic in `RaidScheduler.Core` (models, client calls, best blocks, overlaps) with unit tests, then the thin ImGui layer.

**Tech Stack:** Cloudflare Worker (Hono, D1, vitest), .NET 10 plugin (Dalamud 15, ImGui), xUnit.

**Spec:** `docs/specs/2026-12-10-plugin-redesign-scope.md` (including its Rulings). Visual reference: https://claude.ai/artifact/EGoicD4Dc2M13moCh7bmdg (mockup, sample data).

## Global Constraints
- All slots on the wire are UTC hour indexes (`floor(unixSeconds / 3600)`); convert to local only for display. `endSlot` is exclusive.
- Never DROP or rebuild `members`; migration 0005 is `ADD COLUMN` only.
- `members.is_leader` is for display only. Every authorization still uses the live Discord check.
- Config lists in the plugin start empty. ImGui text uses `Ui.ColoredText` and `Ui.Tooltip`. Network calls start from a user action via `Pending<T>`; `Draw` never waits on them.
- Plugin logic testable without Dalamud lives in `RaidScheduler.Core`.
- No secrets in code, logs or commits. Keep the user's name and email out of everything.
- Before calling anything done: `cd worker && npx vitest run && npx tsc`, `dotnet build plugin/RaidScheduler.sln -c Release` (0 warnings), `dotnet test plugin/RaidScheduler.Tests`.
- Commits end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Ask before pushing, the remote migration, `npm run deploy`. No new slash commands, so no `npm run register`.

## Review Focus
Each line has its test in the task named.
1. A raid night crossing local midnight, and DST change days: a block belongs to the local day of its start (Task 5).
2. Block to raid off-by-one: block `[h, h+L)` becomes `StartSlot=h, EndSlot=h+L` (Task 5).
3. Blocks in the past, with nobody free, or overlapping a confirmed raid must never be suggested (Task 5).
4. Overlaps need real range intersection across two different statics, ignoring cancelled raids (Task 6; overview excludes cancelled in Task 3).
5. A Discord failure while looking up one static's leader role gives `isLeader=false` for that row, not a failed list (Task 2).
6. A raid in a static the caller only could join, not joined, never appears in the overview (Task 3).

---

### Task 1: Cached leader flag on members
**Files:** Create `worker/migrations/0005_member_leader.sql`. Modify `worker/src/db/members.ts`, `worker/src/api/auth.ts`, `worker/src/api/me.ts`, `worker/src/api/raids.ts`, `worker/src/db/availability.ts`. Test: `worker/test/api-week.test.ts`, `worker/test/db-members.test.ts`.

**Interfaces:**
- Produces: `Member.isLeader: boolean | null`; `noteLeader(db: D1Database, memberId: number, value: boolean): Promise<void>` in `db/members.ts`; `liveLeader(discord: DiscordApi, db: D1Database, member: AuthedMember): Promise<boolean | null>` in `api/auth.ts` (null when the Discord lookup failed); `GET /api/week` members become `{ id, displayName, isLeader: boolean }`.

- [ ] **Step 1: Failing tests.** `noteLeader` sets the column and a second identical call changes nothing (assert `meta.changes` of the `UPDATE ... WHERE is_leader IS NULL OR is_leader != ?` is 0). `liveLeader` returns null and writes nothing when `getMemberRoles` returns null. `GET /api/week` returns `isLeader: true` for a member after `GET /api/me` ran for a leader, and `false` for a member never checked.
- [ ] **Step 2: Run and see them fail:** `cd worker && npx vitest run test/api-week.test.ts test/db-members.test.ts`.
- [ ] **Step 3: Implement.** Migration: `ALTER TABLE members ADD COLUMN is_leader INTEGER;`. Map it in `rowToMember`. `liveLeader` calls `discord.getMemberRoles`, returns null on null roles, else the role test, and calls `noteLeader` only when the value is known. Replace the three `isLeader(...)` calls in `me.ts` and `raids.ts` with `liveLeader(...) === true` (authorization unchanged: null means forbidden). Add `isLeader` to the week members mapping (`null` becomes `false`).
- [ ] **Step 4: Run the whole worker suite and `npx tsc`;** expected all pass.
- [ ] **Step 5: Commit** `feat(worker): cache the leader flag for display`.

### Task 2: isLeader on the statics list
**Files:** Modify `worker/src/api/statics.ts`, `worker/src/app.ts`, `worker/src/db/groups.ts`. Test: `worker/test/api-statics.test.ts`.

**Interfaces:**
- Consumes: `liveLeader` (Task 1). Produces: `GET /api/statics` rows `{ groupId, name, joined, isLeader }`. `listGroupsForUser` rows carry `memberId: number | null`.

- [ ] **Step 1: Failing tests.** (a) joined static where the user holds the leader role: `isLeader: true`; (b) joinable-not-joined row: `isLeader: false` and `getMemberRoles` not called for it; (c) `getMemberRoles` rejecting or returning null for one static: that row `false`, the other rows and a 200 unaffected.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement** `listStaticsHandler(c, deps)` (pass `deps.discord`; update the route in `app.ts`). Run the lookups for joined rows with `Promise.all`, each wrapped so a thrown error or null becomes `false`.
- [ ] **Step 4: Full worker suite and `npx tsc`.**
- [ ] **Step 5: Commit** `feat(worker): statics list says which you lead`.

### Task 3: All-statics overview endpoint
**Files:** Create `worker/src/api/overview.ts`. Modify `worker/src/db/raids.ts`, `worker/src/app.ts`. Test: create `worker/test/api-overview.test.ts`.

**Interfaces:**
- Produces: `GET /api/overview?from&to` (session only, no `X-Static`), reusing `checkRange` and `MAX_RANGE` from `api/week.ts` (export `checkRange`). Response `{ raids: { groupId, id, startSlot, endSlot, title, dutyName }[] }`. `listConfirmedRaidsForUser(db, discordUserId, from, to)` in `db/raids.ts`: one query joining `raids` to `members` on `group_id` filtered by `discord_user_id`, `status = 'confirmed'`, `start_slot < to AND end_slot > from`, ordered by `group_id, start_slot, id`.

- [ ] **Step 1: Failing tests.** Returns raids of every joined static in range; omits a cancelled raid; omits a raid in a group the user has not joined (but could); omits a raid outside the range; 401 without a session; 400 for a bad or over-long range.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement** the query and handler; register `app.get("/api/overview", requireSession(deps.now), overviewHandler)`.
- [ ] **Step 4: Full worker suite and `npx tsc`.**
- [ ] **Step 5: Commit** `feat(worker): all-statics raid overview`.

### Task 4: Leave a static
**Files:** Modify `worker/src/api/statics.ts`, `worker/src/app.ts`. Test: `worker/test/api-statics.test.ts`.

**Interfaces:**
- Produces: `DELETE /api/statics/:groupId/membership`, session only, returns `{ groupId, joined: false }`. Idempotent: not a member or no such group also returns 200 `joined: false`. Reuses `deleteMember(db, groupId, discordUserId)`.

- [ ] **Step 1: Failing tests.** Leaving removes the member and their availability; a raid they created remains with `created_by` NULL; leaving twice returns 200 both times; another user's membership in the same group is untouched; 401 without a session; a non-numeric id returns 404.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement** the handler (same id parsing as `joinStaticHandler`) and route.
- [ ] **Step 4: Full worker suite and `npx tsc`.**
- [ ] **Step 5: Commit** `feat(worker): leave a static from the plugin`.

### Task 5: Core models, client calls and best blocks
**Files:** Modify `plugin/RaidScheduler.Core/Models.cs`, `ApiClient.cs`. Create `plugin/RaidScheduler.Core/BestBlocks.cs`. Test: `plugin/RaidScheduler.Tests/ApiClientTests.cs`, create `BestBlocksTests.cs`. Read first: `ApiClient.cs`, `WeekGrid.cs`, `TimeSlots.cs`, `VisibleHours.cs`, `FakeHandler.cs`.

**Interfaces:**
- Produces: `StaticInfo(long GroupId, string Name, bool Joined, bool IsLeader)`; `MemberInfo(long Id, string DisplayName, bool IsLeader)`; `OverviewRaid(long GroupId, long Id, long StartSlot, long EndSlot, string? Title, string? DutyName)`; `OverviewResponse(List<OverviewRaid> Raids)`; `ApiClient.GetOverviewAsync(long from, long to): Task<ApiResult<OverviewResponse>>` and `LeaveStaticAsync(long groupId): Task<ApiResult<bool>>` (session only, same header handling as `JoinStaticAsync`).
- `record Block(long StartSlot, long EndSlot, int FreeAllBlock, int MemberCount)`; `static IReadOnlyList<Block> BestBlocks.Find(WeekData week, long nowSlot, TimeZoneInfo zone, int lengthHours, int maxBlocks)`.

- [ ] **Step 1: Failing client tests** following the existing `ApiClientTests` style: the overview request path and query, the leave request method and path, and parsing of `isLeader` on statics and members.
- [ ] **Step 2: Failing `BestBlocksTests`:** (a) a 3-hour block over hours where 8, 7, 8 of 8 are free reports `FreeAllBlock = 7`; (b) `EndSlot == StartSlot + lengthHours` (exclusive); (c) one block per local day, the highest `FreeAllBlock`, ties by total free then earliest; (d) a block starting 23:00 local and running past midnight belongs to the day it starts on, in a zone with a non-whole-hour offset and on a DST change day (use `TimeZoneInfo` with real rules); (e) no block starts before `nowSlot`; (f) a block where nobody is free is never returned; (g) a block overlapping a confirmed raid in `week.Raids` is skipped and a cancelled one does not block; (h) results sorted by start; at most `maxBlocks`; `lengthHours` outside 1 to 5 throws `ArgumentOutOfRangeException`.
- [ ] **Step 3: Run and see them fail:** `dotnet test plugin/RaidScheduler.Tests`.
- [ ] **Step 4: Implement** the models, client methods and `BestBlocks.Find`. Approach: for each candidate start slot, `FreeAllBlock` is the minimum of `Availability[slot].Count` over the block (missing slot = 0); group by `TimeZoneInfo.ConvertTime` local date of the start; keep the best per day.
- [ ] **Step 5: Build (0 warnings) and run the whole plugin test suite.**
- [ ] **Step 6: Commit** `feat(plugin): overview and leave calls, best blocks`.

### Task 6: Core overlaps
**Files:** Create `plugin/RaidScheduler.Core/Overlaps.cs`. Test: create `plugin/RaidScheduler.Tests/OverlapsTests.cs`.

**Interfaces:**
- Consumes: `OverviewRaid` (Task 5). Produces: `record Overlap(long StartSlot, long EndSlot, long GroupIdA, long GroupIdB)`; `static IReadOnlyList<Overlap> Overlaps.Find(IEnumerable<OverviewRaid> raids)`.

- [ ] **Step 1: Failing tests:** two raids of different groups with different starts but intersecting ranges overlap, and the result is the intersection `[max start, min end)`; ranges that only touch (`end == start`) do not overlap; two raids of the same group never overlap; three mutually overlapping groups yield three pairs; empty input yields empty.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement** a pairwise comparison across groups (sizes are tiny; no sorting cleverness).
- [ ] **Step 4: Build (0 warnings) and run the plugin tests.**
- [ ] **Step 5: Commit** `feat(plugin): overlap detection across statics`.

### Task 7: Window shell, statics list and All calendars view
**Files:** Modify `plugin/RaidScheduler/MainWindow.cs`, `StaticsWindow.cs`, `Plugin.cs` as needed. Read first: those three, `CalendarWindow.cs`, `StaticClients.cs`, `Ui.cs`, `Pending.cs`. No unit tests (ImGui); the Core logic is already tested.

**Interfaces:** Consumes `StaticInfo.IsLeader`, `GetOverviewAsync`, `Overlaps.Find`.

- [ ] **Step 1: Two-column layout.** Left, fixed width: "All calendars" (with "N statics, M overlaps") then each joined static (colour dot, name, raider count) with a crown drawn at the right edge for `IsLeader`, plus a tooltip "You lead this static"; the selected row is highlighted. Right: the calendar. Joinable statics keep the existing Join flow. No Create static button.
- [ ] **Step 2: All calendars view.** One overview request when the user opens it or presses Refresh (via `Pending<T>`, never from `Draw`). Cells show each raid in its static's colour; overlap cells use the amber colour with a count. Clicking a raid selects that static. An "Overlaps this week" summary lists each overlap with both static names.
- [ ] **Step 3: Build** `dotnet build plugin/RaidScheduler.sln -c Release` (0 warnings) and run `dotnet test plugin/RaidScheduler.Tests`.
- [ ] **Step 4: Commit** `feat(plugin): two-column window with all-calendars view`.

### Task 8: Single static view, best blocks, roster, actions
**Files:** Modify `plugin/RaidScheduler/MainWindow.cs`, `ConfirmDialog.cs` if a new confirm is needed. Read first: `MainWindow.cs` raid section (remind and cancel flow around the `Remind`/`Cancel` buttons), `ConfirmDialog.cs`, `GridSelection.cs`.

**Interfaces:** Consumes `BestBlocks.Find`, `MemberInfo.IsLeader`, `LeaveStaticAsync`, `MeResponse.IsLeader`.

- [ ] **Step 1: Best blocks card.** Two stepper controls: raid length (1 to 5, default 3) and raid days per week (1 to 4, default 2); store both in `Configuration` (plain ints, no lists). Show each block as "Wed 20:00 to 23:00, N of M free the whole block" in local time.
- [ ] **Step 2: Leader actions.** For a leader, each block has a Confirm button that opens the existing create-raid flow prefilled with `StartSlot` and `EndSlot` from the block. Remind and Cancel stay as today. A member sees "Only the leader can confirm raids", Refresh and Leave static.
- [ ] **Step 3: Raiders list.** From `WeekData.Members`: names, a crown for `IsLeader`, "(you)" for `WeekData.Me`; the crown is display only.
- [ ] **Step 4: Leave static.** Two-step confirm that says availability is deleted and rejoining starts empty; on success remove the static from the list and select All calendars.
- [ ] **Step 5: Build (0 warnings) and run the plugin tests.**
- [ ] **Step 6: Commit** `feat(plugin): best blocks, raiders list and leader actions`.

### Task 9: Docs, final checks and release checklist
**Files:** Modify `plugin/README.md`, `context.md`.

- [ ] **Step 1:** Add in-game checklist items to `plugin/README.md`: crowns match your Discord role, All calendars overlaps, best blocks for a leader and a member, Confirm prefill, Leave static.
- [ ] **Step 2:** Update `context.md` (state, new endpoints, the `is_leader` display-only rule, open items).
- [ ] **Step 3:** Run the full verification commands from Global Constraints; expected all green, 0 warnings.
- [ ] **Step 4: Commit** `docs: plugin redesign checklist and context`.
- [ ] **Step 5: Release (ask the user first, one at a time):** check D1 row counts, apply migration 0005 remotely, check counts again, `npm run deploy`, then push.
