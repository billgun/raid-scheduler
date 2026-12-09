# Notification Settings, Remind and Settings Button Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (or subagent-driven-development). Steps use checkbox syntax.

**Goal:** Members set their own channel-ping and DM preferences in game, leaders send a reminder for an upcoming raid, and the main window has a Settings button.

**Architecture:** Worker gains two routes and two `/api/me` fields; the plugin's Core client and models follow; the main window gets the screens. Design agreed with Billy in chat (2026-12-09), with advisor review.

**Spec context:** `docs/specs/2026-12-09-raid-scheduler-design.md` §7 (notifications, `/notify`, `/announce` stay in Discord too) and `docs/specs/2026-12-09-plugin-design.md`.

## Global Constraints

- **Deploy order: Worker first, then the plugin build.** The plugin's strict JSON reading makes new `MeResponse` fields required; an old Worker would make the new plugin fail with `bad_response`. The old plugin ignores extra fields, so a new Worker is safe with it.
- Leader checks are live against Discord on every leader-only action (`isLeader`). Errors are `{ "error", "message" }`.
- Pings use explicit `allowed_mentions.users` only (existing `notifyRaid`). Each member's own `notifyChannel` / `notifyDm` still apply. No free-text messages: the reminder text is built by the Worker.
- The settings window stays request-free. The toggles live in the main window and send one request per change.
- No new database columns, no cooldown.

## Review Focus

1. A member must not change another member's settings, and a key from group A must not touch group B (`PUT /api/notify` acts only on the caller).
2. Remind on a cancelled raid, an ended raid, another group's raid, or by a non-leader must send nothing (409 / 404 / 403, zero Discord calls).
3. After a toggle the plugin's cached profile must match the server (the "nobody will be notified" warning reads it).
4. A reminder must not edit or duplicate the original confirmation message and must not store a new message id.
5. Double click on Remind (plugin) is blocked by the in-flight lock; repeat reminders later are allowed by design, behind a two-click prompt.

---

### Task A: Worker routes

**Files:** Modify `worker/src/api/me.ts`, `worker/src/api/raids.ts`, `worker/src/notify.ts`, `worker/src/app.ts`; Create `worker/src/api/notify.ts`; Test `worker/test/api-me.test.ts`, `worker/test/api-notify.test.ts`, `worker/test/api-raids.test.ts`.

**Interfaces:**
- `GET /api/me` adds `notifyChannel: boolean`, `notifyDm: boolean` (the caller's own).
- `PUT /api/notify` body `{ channel?: boolean, dm?: boolean }`, at least one, booleans only, else 400 `invalid_body`. Returns the full `/api/me` payload after the change (200).
- `formatRaid(r, kind: "confirmed" | "cancelled" | "reminder")`: reminder first line is `⏰ **Raid reminder**` + the same duty/title suffix and time line.
- `POST /api/raids/:id/remind` → `{ raid, dmFailed }`. 403 non-leader; 404 unknown id or other group; 409 `raid_cancelled`; 409 `raid_over` (`endSlot <= nowSlot`); 502 `discord_post_failed`. Calls `notifyRaid` without `existing`, so it is a fresh channel post (if `announcePost`) plus DMs per member settings, and does not change the stored message id.

- [ ] Write failing tests: me includes the two fields and they follow `/notify`; `PUT /api/notify` updates only the given fields, rejects empty/non-boolean/malformed bodies, returns updated counts (`dmOnCount`), affects only the caller; remind sends the reminder text with exact first line, mentions per `notifyChannel`, DMs per `notifyDm`, reuses cached DM channels, honours `announcePost=false`, leaves the raid row untouched, returns `dmFailed`; the 403/404/409/502 cases send nothing.
- [ ] Run `npx vitest run` in `worker/`. Expected: new tests FAIL.
- [ ] Implement. Share one `buildMe` between `GET /api/me` and `PUT /api/notify`.
- [ ] Run tests and `npx tsc`. Expected: all pass.
- [ ] Commit `feat(worker): notification settings and raid reminders`.
- [ ] Deploy (`npm run deploy` in `worker/`) after tests pass.

### Task B: Plugin Core client

**Files:** Modify `plugin/RaidScheduler.Core/Models.cs`, `ApiClient.cs`; Test `plugin/RaidScheduler.Tests/ApiClientTests.cs`.

**Interfaces:**
- `MeResponse` gains `bool NotifyChannel, bool NotifyDm` (after `DmOnCount`).
- `Task<ApiResult<MeResponse>> SetNotifyAsync(bool? channel, bool? dm)`: `PUT /api/notify`, body has only the given fields.
- `Task<ApiResult<RaidResponse>> RemindRaidAsync(long raidId)`: `POST /api/raids/{id}/remind`, no body.

- [ ] Write failing tests: `/api/me` JSON with the new fields parses; a body without them is `bad_response`; `SetNotifyAsync(null, false)` sends exactly `{"dm":false}`; both given sends both; `RemindRaidAsync(7)` is `POST https://x.test/api/raids/7/remind`, parses `{raid, dmFailed}`, and maps 409 `raid_over`.
- [ ] Run `dotnet test plugin/RaidScheduler.Tests`. Expected: FAIL. Implement. Expected: PASS.
- [ ] Commit `feat(plugin): client for notification settings and reminders`.

### Task C: Plugin screens

**Files:** Modify `plugin/RaidScheduler/MainWindow.cs`, `Plugin.cs`, `plugin/README.md`.

- [ ] Settings button in the main window toolbar (`MainWindow` takes an `Action openSettings` from `Plugin`).
- [ ] "My notifications" collapsible section in the main window: two checkboxes (ping me in the channel, DM me), bound to `me.NotifyChannel` / `me.NotifyDm`. A change starts `SetNotifyAsync` on its own `Pending`; the boxes are disabled while it runs; on success `me` is replaced with the returned profile, on failure the error shows inline and the box returns to the server value.
- [ ] **Remind** button on each upcoming raid for leaders: first click shows "Remind N members?" with Yes/No (N = `me.MemberCount`); Yes starts `RemindRaidAsync` on a `Pending`; disabled while any raid request runs (`RaidBusy` includes it); success sets the notice "Reminder sent." plus the "Couldn't DM: ..." text; errors show inline.
- [ ] Build `dotnet build plugin/RaidScheduler.sln -c Release` (expected 0 warnings) and `dotnet test plugin/RaidScheduler.Tests`.
- [ ] Add to the README checklist: Settings button opens settings; toggles persist after reopening and change what `/notify` shows in Discord; Remind asks first, posts the reminder (not editing the original), DMs, and is refused for cancelled/ended raids; non-leaders see no Remind.
- [ ] Commit `feat(plugin): settings button, notification toggles and remind`.
