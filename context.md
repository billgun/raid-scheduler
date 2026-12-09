# Raid Scheduler: project context

Last updated: 2026-12-10 (plugin redesign built on branch `plugin-redesign`, not yet merged, deployed or run in game).

## What it is
A Discord-driven raid scheduler for FFXIV statics.
- `worker/`: Cloudflare Worker (Hono) + D1. Discord slash commands, the plugin API and Discord sign-in. Live at https://raid-scheduler.billgun.workers.dev
- `plugin/`: Dalamud plugin (net10.0-windows, Dalamud 15, ImGui). `RaidScheduler.Core` holds the Dalamud-free logic and is the only part with unit tests.
- Repo: GitHub billgun/raid-scheduler, default branch `master`.

## Where things stand
- Phases 1-3 are done, deployed and pushed (master at 8acc667 when this was written).
  - Phase 1: raider role, `/remove`, `/unregister`, notification toggles, Remind.
  - Phase 2: several statics, a static picker, a calendar window that shows overlaps.
  - Phase 3: sign in with Discord. Member keys are gone.
- Remote D1 is at migrations 0001-0004. Worker version 4c5db30f. 6 slash commands registered: /setup /register /notify /announce /remove /unregister.
- Tests: worker 157 passing, plugin Core 97 passing.
- NOT yet run in game: the in-game checklists in `plugin/README.md` (notifications, Remind, gear button, several statics, Discord sign-in).

## Plugin redesign (branch plugin-redesign; scope: docs/specs/2026-12-10-plugin-redesign-scope.md, plan: docs/plans/2026-12-10-plugin-redesign.md)
- Window: left column (All calendars, statics with a gold crown for ones you lead, Join, Refresh list), calendar on the right. Best raid blocks (raid length and days per week, kept in the config), raiders list, Confirm on a block for leaders, Leave static for members.
- New Worker routes: `GET /api/overview?from&to` (session only, confirmed raids of joined statics, one query, no Discord calls), `DELETE /api/statics/:groupId/membership` (leave; raids stay, availability goes), `isLeader` on `GET /api/statics` (live Discord role check, joined statics only, a failure gives false).
- Migration 0005 adds `members.is_leader` (nullable). It is a DISPLAY-ONLY cache written by every live leader check (`liveLeader` in api/auth.ts) and returned per member by `/api/week`. Authorization is still the live check. NOT applied to the remote D1 yet: ask the user first, and check row counts before and after.
- Core: `BestBlocks`, `Overlaps`, `CellSlots`. The old CalendarWindow (`/raidsched calendar`) still exists but has no button any more.
- Deferred (see the scope doc): in-game create static, right-click invite, in-game pings, reaching people outside Discord servers, Discord `/availability`.

## How sign-in works
Type-back code flow, so a stolen link alone cannot sign anyone in.
1. Plugin `POST /auth/start` gets a loginId and a link. Plugin opens the link on a button press.
2. Browser `/auth/login/:id` redirects to Discord (scope `identify guilds`, `prompt=consent`).
3. `/auth/callback` exchanges the code, reads the user and server list, revokes the Discord token, then shows an 8-character code (`XXXX-XXXX`).
4. Plugin `POST /auth/exchange {loginId, code}` returns a session token.
- Logins are single use, expire in 10 minutes and allow 5 guesses (reserved atomically before comparing). At most 5 pending logins per client and 200 overall.
- Only hashes of the code and the session token are stored.
- Sessions slide: 30 days after last use, extended at most once a day, NO absolute cap (a deliberate choice). `/auth/signout` ends one session, `/auth/signout-all` ends all of that Discord user's sessions.
- `/api/*` member routes take `Authorization: Bearer <session>` plus `X-Static: <groupId>`. `GET /api/statics` and `POST /api/statics/:id/join` need only the session.
- Joining re-checks the Discord server live and applies the raider-role gate.

## Rules and gotchas
- Slots are UTC hours (`floor(unixSeconds / 3600)`).
- Never rebuild the `members` table: DROP cascades and wipes availability. `members.key_hash` stays; Join stores the hash of a random unseen key.
- Dalamud loads config with Newtonsoft, which ADDS saved list items to a list that already has items. Config lists must start empty.
- Plugin UI: use `Ui.ColoredText` / `Ui.Tooltip`, never `TextColored` / `SetTooltip` (Discord names can contain `%s`). No request starts without a user action; use the `Pending<T>` pattern.
- TitleBarButton `Priority`: lower sits closer to the default buttons.
- Secrets: the Discord bot token, public key and OAuth client secret live in Wrangler secrets / `.dev.vars` and are never printed or committed. The user sets `DISCORD_CLIENT_SECRET` themselves with `cd worker` then `npx wrangler secret put DISCORD_CLIENT_SECRET`.
- No plugin users existed before Phase 3, so no backward compatibility was kept.

## Commands
- Worker tests: `cd worker && npx vitest run`, types: `npx tsc`
- Worker release: `npx wrangler d1 migrations apply raid-scheduler --remote`, then `npm run deploy`, then `npm run register` (check row counts before and after a migration)
- Plugin: `dotnet build plugin/RaidScheduler.sln -c Release`, `dotnet test plugin/RaidScheduler.Tests`. DLL: `plugin/RaidScheduler/bin/x64/Release/RaidScheduler.dll`
- Docs: plans in `docs/plans/`, design in `docs/specs/2026-12-09-multi-static-design.md`

## Open items
- The user will redesign the plugin UI now that sign-in works ("not exactly what I had in mind").
- Deferred minors from the Phase 3 review:
  - Sign out clears the local token only when the window draws the result.
  - A 401 on sign-out shows the wrong "could not be reached" text.
  - The callback runs one UPDATE per server (up to 200); check D1 batch limits.
  - Refreshing the code page loses the code.
  - The code page could name the account being approved.
  - The statics window keeps the old list across sign-out and sign-in until Refresh.
  - `/remove` does not stick when a static has no raider role (the member can Join again). This is a product question for the user.
- Known limits: the server list is read at sign-in, so servers joined later need a fresh sign-in. A stolen session lives while it is used (mitigated by sign-out, sign-out everywhere and `/remove`).
- Earlier deferred Phase 1 and 2 minors are not re-listed here.
