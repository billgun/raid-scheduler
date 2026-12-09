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

### Phase 3: Discord sign-in (approach B2)
- Plugin opens the Worker's login page in the browser and polls for the result only while the sign-in dialog is open, with a time limit.
- Phishing protection: the plugin shows a short code that the browser page must display before the user approves. Login attempts are single use and expire in about 5 minutes; the poll secret is separate from the id in the URL.
- Worker: Discord OAuth secret stored as a Worker secret; routes to start, complete and poll a login; sessions stored hashed, with expiry and a sign-out route; migration `0002`, applied to the remote database before deploying.
- After sign-in the Worker lists the caller's servers that have a group. Each shows a Join button. Join registers the caller, subject to the raider-role gate. Already-registered statics show as joined.
- Every API call names its static, and the Worker checks the caller is a member of it. Keys are used only until Phase 3 lands, then removed along with `/register`'s key output (no users yet, so no transition period).

## Constraints

- Deploy order each phase: Worker (and migration) first, then plugin build. No compatibility shims for old plugin builds.
- Sessions reach all statics, so they expire and can be signed out.
- Dalamud rules: no background polling outside the sign-in dialog.

## My calls (correct me)

- Request no email permission and discard Discord's access token after reading identity and servers.
- Overlaps are shown only to the member, a privacy choice.
- Phase 1 comes first and can ship alone.
- Each phase gets its own plan, built test-first with a final review, as before.

## Left to the builder

Names of routes and tables, the calendar's exact layout, and how the picker looks.
