# Plugin redesign: MVP scope

Date: 2026-12-10. Status: scope agreed, no plan or code yet.
Prototype (mockup only, sample data): https://claude.ai/artifact/EGoicD4Dc2M13moCh7bmdg

## Goal
Finish the MVP plugin window now that Discord sign-in works. Everything else is deferred.

## In scope (MVP)
1. **Two-column window.** Left: "All calendars" on top, then the user's statics. Right: the calendar.
2. **Leader marker.** A crown on the right of each static the user leads. No crown means member.
3. **All calendars view.** Each static's confirmed raids in its own colour. Slots where two statics have a raid at the same time are marked as an overlap. Clicking a raid opens that static.
4. **Single static view.** The existing heat map of who is free; click a slot to set own availability.
5. **Best raid blocks.** Per static, one block per day: the run of consecutive hours with the most raiders free the whole time. Two controls: raid length in hours (1 to 5, default 3) and raid days per week (1 to 4, default 2).
6. **Raiders list** for the selected static: names, crown on the leader, "(you)".
7. **Leader and member actions.**
   - Leader: confirm a raid from a block, Remind and Cancel on a confirmed raid (the flow that exists today), Refresh.
   - Member: set own availability, Refresh, Leave static.
8. Existing behaviour stays: Discord sign-in and sign-out, the statics list and Join, per-member notification toggles.

## Out of scope (deferred, each needs its own design pass)
- Creating a static inside the game. It breaks the tie between a static and a Discord server (announce channel, raider role, `/remove`). Creating stays `/setup` in Discord.
- Right-click "Invite to static" in game (Dalamud `IContextMenu`). Needs a way to match a character to a Discord account.
- In-game pings (toast, chat line) and any background polling. Polling conflicts with the rule that no request starts without a user action.
- Reaching people outside Discord servers (shared bot server via `guilds.join`, web push, ntfy, calendar feed).
- Discord `/availability` command. Small and additive, the first thing to do after the MVP. Needs a stored timezone per user and `npm run register`.
- Free-text availability ("I'm free Wednesday evening").
- A generic "Notify raiders" button. Notification stays per raid (confirmed, reminder, cancelled), as in `worker/src/notify.ts`.

## What the plugin already has (checked in `RaidScheduler.Core/Models.cs`)
- `WeekData.Availability` maps a slot to the member ids free then, and `WeekData.Members` lists the members. Best blocks can be computed in `RaidScheduler.Core` with no server change, and unit tested there.
- `MeResponse.IsLeader` and `MemberCount` exist, per static (sent with `X-Static`).

## Open questions for the plan
1. `StaticInfo` has `GroupId`, `Name` and `Joined` only. The crown needs leader status per static. Options: add `isLeader` to `/api/statics` (small additive Worker change), or call `/api/me` once per static. The first is cheaper.
2. "All calendars" needs raids from every joined static. `GET /api/week` is per static, so this is one call per static unless the Worker gets an all-statics endpoint. Decide before building the view.
3. Leave static: does a Worker route exist for a member leaving? If not, it is a new route, or the button waits.
4. Raiders list: is `WeekData.Members` all members, and does it say who leads? If not, add the leader id to the response.
5. Timezone display: slots are UTC hours on the wire, convert to local for display only.
6. The mockup's Create static button is a placeholder. For the MVP, either drop it or have it explain that creating a static is done with `/setup` in Discord.

## Rulings (2026-12-10, after the worker code was checked)
1. **Crown.** Add `isLeader` to `GET /api/statics`. Leader status is a live Discord role check (`isLeader` in `api/auth.ts`), so check only joined statics, in parallel; a failed lookup gives `false` and never fails the list.
2. **All calendars.** New session-only `GET /api/overview?from&to`: the caller's joined statics' confirmed raids in one D1 query, no Discord calls, no leader field. Names come from the statics list the plugin already has.
3. **Leave.** No HTTP route exists (only `/unregister` in Discord). Add session-only `DELETE /api/statics/:groupId/membership` reusing `deleteMember`. Raids stay (`raids.created_by` is `ON DELETE SET NULL`, migration 0003); the member's availability is deleted, same as `/unregister`.
4. **Raiders list leader flag.** New nullable column `members.is_leader` (migration 0005, ADD COLUMN only), written whenever a live leader check already runs, returned per member by `/api/week`. **Display only: authorization stays the live check.** It can be stale until that member's next check. The remote migration needs the user's OK, with row counts checked before and after.
5. The Create static placeholder is dropped from the MVP.

## Rules to respect (from AGENTS.md)
- Logic that can be tested without Dalamud goes in `RaidScheduler.Core`; the Dalamud project stays thin.
- Test first. Run `cd worker && npx vitest run && npx tsc`, `dotnet build plugin/RaidScheduler.sln -c Release` (0 warnings) and `dotnet test plugin/RaidScheduler.Tests`.
- ImGui: `Ui.ColoredText` and `Ui.Tooltip`; network calls start from a user action through `Pending<T>`; `Draw` never waits on them.
- Never rebuild the `members` table. Config lists start empty.
- Ask before pushing, remote D1 migrations, `npm run deploy` and `npm run register`.

## Next step
Write the plan in `docs/plans/`, answering the open questions first, then execute task by task.
