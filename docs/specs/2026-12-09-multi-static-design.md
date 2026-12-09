# Multiple statics, calendar and Discord sign-in: design

Status: draft for Billy's approval (2026-12-09). Builds on `2026-12-09-raid-scheduler-design.md` and `2026-12-09-plugin-design.md`.

## Intent

A person can belong to several statics (one static = one Discord server) and sees them together in game. They sign in with Discord once instead of running `/register` and pasting a key per static. A calendar shows every static's confirmed raids so double-booking across statics is visible to the person it affects.

## Goals

- One plugin install holds several statics and switches between them.
- A combined calendar of confirmed raids from all of a person's statics, with clashes marked.
- Sign in with Discord replaces `/register` and key pasting. There are no users of the plugin yet, so no backward compatibility is kept: once sign-in works, per-static keys are removed.
- Joining a static is deliberate and gated: pressing Join, and holding the static's raider role if one is set.

## Non-goals and anti-goals

- No blocking of overlapping raids across statics. Booking over someone's other static is allowed; avoiding clashes is the member's responsibility.
- A leader never sees a member's other statics. Clashes are visible only to the member.
- Nobody is registered without pressing Join. Joining a server for fun must not make anyone a static member.
- No email, no refresh tokens, no Discord access token kept after sign-in. Only the caller's own statics are ever listed, never every group in the database.

## Approaches considered

- **A. Several keys in the plugin, calendar built client-side.** No Worker auth changes; still `/register` plus paste per static.
- **B1. Discord sign-in with `identify` only.** Lists statics already registered in; `/register` still needed. Small gain for the cost.
- **B2. Discord sign-in with `identify` and `guilds`.** Matches the person's servers to known groups; no `/register`. Broader consent screen.

Chosen by Billy: **A first, then B2**, with an explicit Join and a raider-role gate. A is plugin work that B2 needs anyway (the static list, picker and calendar), so B2 then adds only login and Worker work.

## Parts

### Phase 1: Raider role and removal (Worker)
- `/setup` gains an optional `raider_role`. If set, `/register` (and later Join) is refused unless the caller holds that role (checked live via the bot, like leaders). If not set, behaviour is unchanged.
- A leader-only `/remove member:@user` unregisters someone and deletes their availability, so a mistaken or unwanted member can be removed.
- Independent of everything below and fixes the "anyone in the server can join" gap that exists today.

### Phase 2: Several statics in the plugin (approach A)
- Settings hold a list of statics: name, server URL, key. The old single-key settings are replaced outright (no migration; there are no users yet).
- The main window has a static picker. Switching reloads the grid and keeps the unsaved-edits guard.
- The calendar tab: one `GET /api/week` per static for the next 14 days (existing endpoint), merged by time. A clash marker where two confirmed raids overlap. Shown to the member only; no Worker change.

### Phase 3: Discord sign-in (approach B2, type-back code)
- **Type-back code, decided by Billy for security (2026-12-09).** The plugin asks the Worker to start a sign-in and opens the returned link in the browser. After the user approves on Discord, the browser page shows a one-time code and the user types it into the plugin. The plugin sends `{loginId, code}` to exchange it for a session. Someone who only holds the link cannot finish without the code, which appears only in the approver's browser. No polling, so no Dalamud polling exception is needed.
- Logins are single use, expire in 10 minutes, and die after 5 wrong codes. The code is 8 characters from an unambiguous 32-symbol alphabet, stored hashed and compared in constant time. The page says to type it only into the plugin and never share it.
- Worker: Discord OAuth client secret as a Worker secret; routes to start a login, redirect to Discord, handle the callback, exchange the code, and sign out; sessions stored hashed, sliding 30 days: every use pushes the expiry 30 days ahead (written at most once a day per session), with no absolute cap (Billy's decision), so an active member never signs in again and someone unused for 30 days must. Discord's refresh token is never requested or kept. A sign-out route ends one session and a sign-out-everywhere route ends all of the user's sessions (for a lost or shared PC). Scopes `identify guilds` only. Discord's access token is revoked right after reading identity and servers, never stored. Migration `0004` (new tables, `groups.name`), applied to the remote database before deploying. The `members` table is not rebuilt (that would cascade-delete availability); the old key column stays but no key is accepted.
- After sign-in the plugin lists the caller's statics: servers from their Discord list that have a group (named from the Discord server name), plus statics they already belong to. Each unjoined one shows a Join button. Join checks live that the caller is in the server and passes the raider-role gate (shared with `/register`).
- Every API call carries the session token and an `X-Static` header naming the group; the Worker checks the caller is a member of it (403 otherwise). `/register` stays as a Discord-side way to join but no longer prints a key; the key path is removed. A removed member loses access to that static only.
- Known limit: the server list is read at sign-in, so a server joined later appears after signing in again.

## Constraints

- Deploy order each phase: Worker (and migration) first, then plugin build. No compatibility shims for old plugin builds.
- Sessions reach all statics, so they expire after 30 days unused and can be signed out. Because there is no absolute cap, a stolen token stays valid while it keeps being used; sign-out, sign-out-everywhere and `/remove` cut access at once.
- Dalamud rules: the plugin makes no background requests; the sign-in link opens only from a button press.

## My calls (correct me)

- Request no email permission and discard Discord's access token after reading identity and servers.
- Overlaps are shown only to the member, a privacy choice.
- Phase 1 comes first and can ship alone.
- Each phase gets its own plan, built test-first with a final review, as before.

## Left to the builder

Names of routes and tables, the calendar's exact layout, and how the picker looks.
