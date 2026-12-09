# Discord Sign-in Implementation Plan (Phase 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Members sign in with Discord (type-back code), see every static they can join, join with one click, and use all statics with one session. Per-static keys are removed.

**Architecture:** The Worker gains OAuth login routes, sessions and a static-aware auth middleware that resolves `session + X-Static header` to the same `AuthedMember` the handlers already use, so existing API handlers and their tests stay as they are. The plugin replaces its per-static URL/key list with one server URL, one session token and an active static id.

**Tech Stack:** Cloudflare Worker, D1, Hono, vitest pool-workers; C# plugin (Core + xUnit + Dalamud/ImGui).

**Spec:** `docs/specs/2026-12-09-multi-static-design.md` (Phase 3, type-back code decided by Billy).

## Global Constraints

- **Security first (Billy: "we can't compromise on security").** Scopes `identify guilds` only. Discord's access token is revoked right after use and never stored or logged. Only hashes of the session token and of the one-time code are stored (`hashKey`). The session token is returned only by `POST /auth/exchange`, never in a URL or page. Codes are compared in constant time.
- **Type-back flow, no polling.** Start → browser → Discord approval → page shows an 8-character code → user types it in the plugin → exchange. Login: single use, expires 10 minutes after start, `approved` only once, dead after 5 wrong codes.
- Code alphabet: `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` (32 symbols, one random byte `& 31` each, no bias), shown as `XXXX-XXXX`, accepted case-insensitively with spaces/dashes ignored.
- Sessions slide: expiry is 30 days after last use, extended by up to 30 days at most once per 24 hours per session (no write otherwise), with **no absolute cap** (Billy's decision). Discord's refresh token is never requested or kept. `GET /api/statics`, `POST /api/statics/:groupId/join` and `POST /auth/signout` need only a session; every other `/api` route needs session + `X-Static: <groupId>` and a member row for that group, else 403 `not_a_member` (missing header: 400 `static_required`). Leader checks stay live via Discord.
- Browser pages: `Content-Type: text/html; charset=utf-8`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'`; every dynamic value HTML-escaped.
- **Do not rebuild `members`** (a `DROP TABLE` cascades and deletes all availability). `key_hash` stays `NOT NULL UNIQUE`; Join stores the hash of a random key nobody sees.
- Never print `.dev.vars` or secret values. The client secret is set by Billy himself (`npx wrangler secret put DISCORD_CLIENT_SECRET`), never passed through Claude.
- Deploy order: migration `0004` to the remote database, then Worker deploy, then plugin build. No users exist, so no compatibility shims.
- Plugin: no request from `Draw` except via `Pending<T>`; the sign-in link opens only from a button press; text from the network goes through `Ui.ColoredText`/`TextUnformatted`.

## Review Focus

1. A login cannot be replayed: a used or expired `state`, a second callback, a consumed login, or the 6th code attempt never yields a session; a wrong or missing code never does either.
2. A session for user X never reaches a static X has not joined; `X-Static` of another group → 403; `/remove` cuts access to that static only; the old key no longer authenticates (401).
3. Join: not in the server (live bot check), missing raider role, unknown group → refused with nothing written; an existing member (e.g. Billy's current row) stays untouched, availability and notify settings included.
4. No leaks: no access token or code in logs, URLs, error bodies or stored rows beyond hashes; pages escape output; errors never echo user input.
5. Unauthenticated `/auth/start` cannot fill the database: pending logins are capped (429) and expired rows are pruned on each start.

---

### Task 1: Migration, config and OAuth seam

**Files:**
- Create: `worker/migrations/0004_sessions.sql`, `worker/src/discord/oauth.ts`, `worker/src/lib/codes.ts`, `worker/test/discord-oauth.test.ts`, `worker/test/codes.test.ts`
- Modify: `worker/src/env.ts`, `worker/src/app.ts` (Deps), `worker/src/index.ts`, `worker/test/fakes.ts`, `worker/src/db/groups.ts` (name)

**Interfaces:**
- Migration `0004`: `ALTER TABLE groups ADD COLUMN name TEXT;` `logins(id TEXT PRIMARY KEY, state TEXT UNIQUE NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending','approved','consumed','dead')), created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, code_hash TEXT, attempts INTEGER NOT NULL DEFAULT 0, discord_user_id TEXT, display_name TEXT, guilds_json TEXT)`; `sessions(id INTEGER PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, discord_user_id TEXT NOT NULL, display_name TEXT NOT NULL, guilds_json TEXT NOT NULL, created_at INTEGER NOT NULL, last_used_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)` with an index on `sessions(expires_at)` and `logins(expires_at)`.
- `Env` gains `DISCORD_CLIENT_SECRET: string`. `Group` gains `name: string | null`.
- `export interface DiscordOAuth { exchangeCode(code: string, redirectUri: string): Promise<{ accessToken: string }>; getUser(accessToken: string): Promise<{ id: string; username: string; globalName: string | null }>; getGuilds(accessToken: string): Promise<{ id: string; name: string }[]>; revoke(accessToken: string): Promise<void>; }` and `makeDiscordOAuth(clientId: string, clientSecret: string): DiscordOAuth` (form-encoded `POST https://discord.com/api/oauth2/token` with `client_id`, `client_secret`, `grant_type=authorization_code`, `code`, `redirect_uri`; revoke `POST .../oauth2/token/revoke` with `token` and `token_type_hint=access_token`; `GET https://discord.com/api/v10/users/@me` and `/users/@me/guilds?limit=200` with `Authorization: Bearer`; non-2xx throws `DiscordError`).
- `Deps` gains `oauth: DiscordOAuth` and `now?: () => number` (unix ms, default `Date.now`). `fakeOAuth(opts)` in `fakes.ts` records calls and can fail on demand.
- `lib/codes.ts`: `generateLoginCode(): string` (8 chars of the alphabet above, no dash), `formatCode(c): string` (`XXXX-XXXX`), `normalizeCode(input: string): string` (uppercase, drops spaces and dashes), `safeEqual(a: string, b: string): boolean` (constant time on equal-length strings).

- [ ] **Step 1: Write failing tests.** `codes.test.ts`: 1000 generated codes are 8 chars all in the alphabet; `formatCode("ABCD2345")` is `ABCD-2345`; `normalizeCode(" abcd-2345 ")` is `ABCD2345`; `safeEqual` true/false and false for different lengths. `discord-oauth.test.ts` (stub global `fetch`): exchange sends a form body with exactly those fields and the secret only in the body, returns the access token; getUser maps `global_name`; getGuilds maps `{id, name}` and requests `limit=200`; revoke posts the token; a 400/401 from Discord throws `DiscordError`; the secret never appears in a thrown error message.
- [ ] **Step 2: Run** `npx vitest run` in `worker/`. Expected: FAIL.
- [ ] **Step 3: Implement** the migration, env/Deps/fakes changes, `oauth.ts`, `codes.ts`, `Group.name` mapping; wire `makeDiscordOAuth(env.DISCORD_APP_ID, env.DISCORD_CLIENT_SECRET)` in `index.ts` and a `now` default in `createApp`.
- [ ] **Step 4: Run** `npx vitest run` and `npx tsc`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(worker): sessions schema, OAuth client and login codes`.

### Task 2: Login routes

**Files:** Create `worker/src/api/auth-login.ts`, `worker/src/db/logins.ts`, `worker/src/db/sessions.ts`, `worker/test/auth-login.test.ts`; Modify `worker/src/app.ts`.

**Interfaces** (all mounted outside `/api/*`, no auth except sign-out):
- `POST /auth/start` → `200 { loginId, url }`, `url = <origin>/auth/login/<loginId>`. Prunes expired logins/sessions, refuses with 429 `too_many_logins` when 200 logins are pending, creates a `pending` login (random id and `state`, 32 bytes base64url each, expiry now+10min).
- `GET /auth/login/:id` → 302 to `https://discord.com/oauth2/authorize?response_type=code&client_id=<DISCORD_APP_ID>&scope=identify%20guilds&state=<state>&redirect_uri=<origin>/auth/callback&prompt=consent` for a pending, unexpired login; otherwise an HTML "This sign-in link is not valid or has expired" page (404).
- `GET /auth/callback?code&state` → finds the login by `state` (must be `pending` and unexpired, else the same error page; Discord's `error=access_denied` marks it `dead` and shows "Sign-in was cancelled"). Exchanges the code, reads user and guilds, revokes the access token (best effort, in `finally`), sets groups' `name` from the guild list for guilds that have a group, generates the code, stores `code_hash`, `discord_user_id`, `display_name` (`globalName ?? username`), `guilds_json` (id and name only) and `approved`, then returns the HTML page showing the code as `XXXX-XXXX` with the warning "Type this into the Raid Scheduler plugin in your game. Never share it with anyone, including anyone who sent you this link." A Discord failure marks the login `dead` and shows a generic error page.
- `POST /auth/exchange { loginId, code }` → on an `approved`, unexpired login with `attempts < 5` and a matching code: marks it `consumed`, creates a session (token = `generateKey()`, expiry now + 30 days) and returns `200 { token, displayName }`. Wrong code: `attempts+1`, `400 invalid_code`; the 5th wrong attempt marks it `dead` (`410 login_expired`). Unknown, pending, consumed, dead or expired login: `410 login_expired`. Malformed body: `400 invalid_body`.
- `POST /auth/signout` (session token in `Authorization`) → deletes that session, `200 { ok: true }`; unknown token 401.
- `POST /auth/signout-all` (session token) → deletes every session of that Discord user (all devices, including the caller's), `200 { ok: true, signedOut: <count> }`; unknown token 401. Sessions of other users are never touched.

- [ ] **Step 1: Write failing tests** (fake OAuth, `now` injected): full happy path (start → login redirect has the right URL and state → callback page contains a code and the escaped warning, never the access token → exchange returns a working session token); callback twice → second shows the error page; callback with unknown/expired state; expiry at exactly 10 minutes; `access_denied`; Discord failure; wrong code ×4 then right code works; wrong ×5 then right code → 410; exchange twice → second 410; exchange before approval → 410; code accepted lowercase and with a dash; the access token is revoked even when guilds fails; `groups.name` set only for groups that exist; stored rows hold hashes only (assert the raw code and token are absent from the `logins`/`sessions` rows); response headers on the pages; 429 at 200 pending; expired rows pruned on start; sign-out removes the session; sign-out-everywhere removes all of one user's sessions (two sessions for the same user both stop working) and leaves another user's session valid.
- [ ] **Step 2: Run** `npx vitest run`. Expected: FAIL.
- [ ] **Step 3: Implement** routes and db helpers to the interfaces above.
- [ ] **Step 4: Run** `npx vitest run` and `npx tsc`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(worker): Discord sign-in with a type-back code`.

### Task 3: Static-aware auth, static list and Join

**Files:** Modify `worker/src/api/auth.ts`, `worker/src/app.ts`, `worker/src/discord/rest.ts`, `worker/src/discord/interactions.ts`, `worker/test/fakes.ts`; Create `worker/src/api/statics.ts`, `worker/src/lib/join.ts`, `worker/test/api-statics.test.ts`, `worker/test/api-session-auth.test.ts`.

**Interfaces:**
- Both session middlewares apply the sliding rule: when the session's `last_used_at` is more than 24 hours old, set `last_used_at = now` and `expires_at = now + 30 days` (one update), otherwise write nothing. `requireMember` accepts `Authorization: Bearer <session token>` plus `X-Static: <groupId>` (digits only): valid unexpired session and a member row for (group, `discord_user_id`) → `c.set("member", …)` exactly as today; no/garbled session → 401 `unauthorized`; missing header → 400 `static_required`; no membership → 403 `not_a_member`. Routes `/api/statics*` use a lighter `requireSession` that sets `session`.
- `DiscordApi.getMemberInfo(guildId, userId): Promise<{ roles: string[]; nick: string | null; username: string; globalName: string | null } | null>` (null for 404); `getMemberRoles` keeps working.
- `lib/join.ts`: `canJoin(group, roles): { ok: true } | { ok: false; message: string }` implementing the raider gate; used by `/register` (replacing its inline check) and Join.
- `GET /api/statics` → `{ statics: [{ groupId, name, joined }] }`: groups whose `guildId` is in the session's `guilds_json`, plus every group where the user already has a member row; `name` is `groups.name`, else "Static <groupId>".
- `POST /api/statics/:groupId/join` → `200 { groupId, name, joined: true }`: unknown group 404 `not_found`; guild not in the session's list, or live `getMemberInfo` null → 403 `not_in_server`; `canJoin` false → 403 `missing_role` (message names the role); an existing member → 200 with no writes; otherwise inserts a member (display name `nick ?? globalName ?? username`, hash of a random key).
- `/api/me` unchanged.

- [ ] **Step 1: Write failing tests:** session + `X-Static` reaches an existing handler (`/api/me`) for a joined static; missing header 400; another group 403; expired session 401; garbage token 401; sliding expiry: a use within 24 hours writes nothing, a use after 24 hours moves `expires_at` to now+30 days, a session unused for 30 days is 401, and a session active for over 90 days is still valid (no cap); old-style key 401 (only after Task 4 removes it, so assert it in Task 4); statics list shows joinable, joined and name fallback; Join happy path, not-in-server, missing role (nothing written), unknown group, double join leaves availability and notify settings untouched; after `/remove` the same session gets 403 for that static and still works for another; `/register` and Join share the raider gate.
- [ ] **Step 2: Run** `npx vitest run`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above; keep `AuthedMember`.
- [ ] **Step 4: Run** `npx vitest run` and `npx tsc`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(worker): static-aware sessions, static list and join`.

### Task 4: Remove the key path

**Files:** Modify `worker/src/discord/interactions.ts`, `worker/src/db/members.ts`, `worker/src/api/auth.ts`, `worker/test/fakes.ts` and the 6 test files that use `registerKey` or build a `Bearer` header, `worker/README.md`.

**Interfaces:**
- `/register` keeps the raider gate but no longer creates or prints a key: it registers the member (hash of a random key nobody sees) and replies "You're registered. Open the plugin and sign in with Discord." Re-running it changes nothing for an existing member.
- `getMemberByKeyHash` and the key branch of `requireMember` are deleted; an old key now gets 401.
- Test helper: `registerKey` (kept under that name to limit churn) registers the member through `/setup` + `/register` and returns a **session token** created through the real login routes with the fake OAuth; a new `authHeaders(token)` returns `{ Authorization, "X-Static": <groupId> }` (a module-level map from token to group id), and the 6 call sites use it.

- [ ] **Step 1: Write failing tests:** an old random 43-char key and the previous key format get 401; `/register` reply contains no key-looking 43-char string, mentions signing in, keeps the raider gate, and is idempotent.
- [ ] **Step 2: Run** `npx vitest run`. Expected: FAIL.
- [ ] **Step 3: Implement** the changes; update `worker/README.md` (sign-in flow, client secret and redirect URI setup, the new routes).
- [ ] **Step 4: Run** `npx vitest run` and `npx tsc`. Expected: all pass (the existing suite now authenticates through sessions).
- [ ] **Step 5: Commit** `feat(worker): remove member keys; sign-in is the only way in`.

### Task 5: Plugin Core client

**Files:** Modify `plugin/RaidScheduler.Core/Models.cs`, `ApiClient.cs`; Test `plugin/RaidScheduler.Tests/ApiClientTests.cs`.

**Interfaces:**
- `ApiClient` settings become `Func<(string BaseUrl, string Token, long? StaticId)>`; when `StaticId` is set every request adds `X-Static: <id>`.
- Models: `LoginStart(string LoginId, string Url)`, `SessionResponse(string Token, string DisplayName)`, `StaticInfo(long GroupId, string Name, bool Joined)`, `StaticsResponse(List<StaticInfo> Statics)`.
- Methods (no `X-Static`): `StartLoginAsync()`, `ExchangeCodeAsync(string loginId, string code)` (code sent as typed), `GetStaticsAsync()`, `JoinStaticAsync(long groupId)`, `SignOutAsync()`, `SignOutEverywhereAsync()` (`POST /auth/signout-all`).
- `ErrorText` gains plain wording for `invalid_code` ("That code is wrong. Check it and try again."), `login_expired` ("This sign-in has expired. Start again."), `not_a_member`, `static_required`, `missing_role`, `not_in_server`, `too_many_logins`.

- [ ] **Step 1: Write failing tests:** the `X-Static` header is sent only when set; each new method's verb, path and body (`{"loginId":…,"code":…}`); parsing of each response; missing fields → `bad_response`; error mapping for `invalid_code` (400) and `login_expired` (410); `ErrorText` wording for each new code; the token never appears in a thrown or returned error message.
- [ ] **Step 2: Run** `dotnet test plugin/RaidScheduler.Tests`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces; update existing tests for the new settings tuple.
- [ ] **Step 4: Run** `dotnet test plugin/RaidScheduler.Tests`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(plugin): client for sign-in, statics and join`.

### Task 6: Plugin screens

**Files:** Modify `plugin/RaidScheduler/Configuration.cs`, `StaticClients.cs`, `Plugin.cs`, `ConfigWindow.cs`, `MainWindow.cs`, `CalendarWindow.cs`, `plugin/README.md`; Create `plugin/RaidScheduler/SignInWindow.cs`, `StaticsWindow.cs`.

**Interfaces:**
- `Configuration`: replaces `Statics` with `ServerUrl` (default the Worker address), `SessionToken`, `SignedInAs`, `ActiveStaticId` (long, 0 = none), `KnownStatics` (cached `List<StaticInfo>` of joined ones, for the picker). Hours settings stay. The list starts empty (Newtonsoft list merging).
- `StaticClients`: `ForActive` (token + active static id, read each call), `For(long groupId)` (same token, that static), `Anonymous` (no static, for sign-in and statics calls).
- `SignInWindow`: not signed in → "Sign in with Discord" button starts a login (`Pending`) and shows an "Open in browser" button that calls `Util.OpenLink` (button press only) plus a code box and Submit (`Pending`); text: "After approving on Discord, type the code shown in your browser. Only type a code you saw yourself." Errors via `ErrorText`. On success stores token and display name, loads statics, closes. Signed in → shows "Signed in as <name>", Sign out (calls `SignOutAsync`) and Sign out everywhere (calls `SignOutEverywhereAsync` after a two-click "Sign out of all devices?" confirm); both always clear the local token even if the call fails.
- `StaticsWindow`: lists statics from `GetStaticsAsync` (name, "joined" or a Join button; Join runs `JoinStaticAsync`, then refreshes and caches joined ones). `/raidsched statics` and a button in the main toolbar open it.
- `MainWindow`: picker over `KnownStatics` (display name, "Static <id>" fallback), same switch rules as Phase 2 but by static id; when signed out or no static is active the window shows "Sign in with Discord" / "Join a static" buttons instead of the grid. A 401 from any request clears the session locally and shows "Your sign-in expired. Sign in again."
- `ConfigWindow`: server URL, hours, sign-in status and Sign in/out buttons; the per-static list is removed.
- `CalendarWindow`: one load per joined static through `clients.For(id)`, named from `KnownStatics`; behaviour otherwise as Phase 2.
- `/raidsched signin` opens the sign-in window.

- [ ] **Step 1:** Implement config and `StaticClients`, then the windows and rewiring.
- [ ] **Step 2: Run** `dotnet build plugin/RaidScheduler.sln -c Release` (expected: 0 errors, 0 warnings) and `dotnet test plugin/RaidScheduler.Tests` (expected: all pass).
- [ ] **Step 3: README checklist:** sign-in opens the browser and shows a code; a wrong code is refused with the plain message and 5 wrong ones end the sign-in; the right code signs in and shows your name; the code can't be used twice; Sign out clears it; Sign out everywhere asks first and then invalidates the session (a second device or a saved copy of the token gets 401); statics list shows your servers, Join works, a server where you lack the raider role refuses with the role named; the picker, grid, leader controls, notifications and calendar follow the chosen static; `/remove` in Discord makes that static disappear or refuse on next load without affecting the others; an old key can't be used; restart keeps the sign-in and the active static.
- [ ] **Step 4: Commit** `feat(plugin): Discord sign-in, statics list and join`.

### Task 7: Release (every step needs Billy's go-ahead; steps 1-2 are Billy's own)

- [ ] **1. (Billy)** Discord Developer Portal → OAuth2: add the redirect `https://raid-scheduler.billgun.workers.dev/auth/callback`; press Reset Secret and copy the Client Secret.
- [ ] **2. (Billy)** In `worker/`: `npx wrangler secret put DISCORD_CLIENT_SECRET` and paste it. Claude never sees it.
- [ ] **3.** `npx wrangler d1 migrations apply raid-scheduler --remote` (migration `0004`); check that `members` and `availability` row counts are unchanged and that the existing member row still exists.
- [ ] **4.** `npm run deploy`, then `npm run register` (the `/register` description changes).
- [ ] **5.** Live check without secrets: `POST /auth/start` returns a login URL; opening it reaches Discord's consent screen. Billy then signs in from the plugin and works the checklist.
