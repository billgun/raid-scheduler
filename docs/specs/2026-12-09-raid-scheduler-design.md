\# Raid Scheduler — Design



Date: 2026-12-09 · Owner: Billy · Status: draft for approval



\## 1. Intent



A Dalamud plugin for a raid static to find a time everyone can raid, then announce it in Discord.



Each member opens a weekly time-block grid in game and marks when they're free. The raid leader sees how many people are free in every block, picks a block range, and confirms it. A Discord bot then posts the raid in the static's channel and pings the members.



It's for Billy's own static first. It should be publishable to the official Dalamud repo later without a rewrite.



\## 2. Goals, non-goals, anti-goals



\*\*Goals\*\*

\- Members mark weekly availability in game in a few clicks.

\- The leader sees the overlap at a glance (for example "6/8", with who's missing on hover) and confirms a slot.

\- A confirmed raid is posted to Discord with member pings, in each reader's local time.

\- Costs nothing to run and has no server to maintain.

\- The data model handles many groups from day one, so publishing later is a config change, not a migration.



\*\*Non-goals (v1)\*\*

\- In-game reminders or countdown overlays. Discord does the notifying.

\- Job or role composition planning.

\- A web UI, or filling in availability from Discord.

\- Recurring weekly templates beyond a "copy last week" button.

\- One plugin install switching between several statics. The schema allows it, but the plugin UI doesn't expose it.



\*\*Anti-goals (a failure even if it works)\*\*

\- Any background polling or automatic requests to the server. The Dalamud rules forbid it.

\- Storing or sending character names, Content IDs or any game identity.

\- Anything that needs a paid or always-on server.

\- Anything that exposes who uses the plugin outside a member's own group.



\## 3. Constraints



\- \*\*Dalamud repo rules:\*\* no automatic server requests without direct user interaction; minimum data sent; server on HTTPS with a trusted certificate, reached by DNS name; no exposed lists of plugin users.

\- \*\*Dalamud AI policy:\*\* development will be Copilot level (AI writes most of the code, Billy plans, reviews and tests). This must be disclosed in the pull request. Billy must test it personally and be able to explain the design. The plugin icon should be hand-made.

\- \*\*Dalamud API:\*\* target the current API level and SDK at build time. As of this writing that looks like 15.x, on net10.0-windows. Check before scaffolding.

\- \*\*Cloudflare free tier:\*\* 100k Worker requests/day, 10 ms CPU per request, 50 subrequests per request. D1: 5M rows read/day, 100k rows written/day, 500 MB per database. A static uses a tiny fraction of this.

\- \*\*Billy has no C# experience.\*\* Plugin code must be plainly structured and commented well enough that he can explain it in review.



\## 4. Approaches considered



1\. \*\*Bot-issued key, one backend for API and bot (chosen).\*\* Members run `/register` in Discord and get a personal key to paste into the plugin. The same backend serves the plugin API and handles the bot. Fewest moving parts. The bot already knows everyone's Discord ID, which pings need.

2\. \*\*"Login with Discord" through OAuth in a browser.\*\* Smoother for members, but a desktop plugin needs a localhost callback or a pairing flow, plus token refresh. The bot is still needed for pings.

3\. \*\*Supabase with Discord auth.\*\* Less server code, but the same desktop OAuth awkwardness, a separate bot host, and vendor lock-in.



\*\*Hosting:\*\* a long-running Node bot and API were dropped because cost and upkeep are a concern. \*\*Chosen: a single Cloudflare Worker + D1.\*\* Discord slash commands come in over HTTPS through an Interactions Endpoint URL, so the bot needs no always-on gateway connection. Outgoing messages are plain calls to Discord's REST API.



\## 5. Architecture



```

raid-scheduler/

&#x20; worker/    TypeScript · Hono · Cloudflare Workers · D1 (SQLite) · wrangler

&#x20; plugin/    C# · Dalamud SDK · ImGui via Dalamud WindowSystem

&#x20; docs/

```



```

&#x20;FFXIV + plugin ──HTTPS (Bearer key)──▶  Cloudflare Worker  ──REST──▶ Discord API

&#x20;                                         │   ▲                       (post/edit messages,

&#x20;                                         ▼   │                        read member roles)

&#x20;                                         D1  Discord ──interactions──┘

&#x20;                                               (slash commands)

```



One Worker, two route groups:

\- `POST /interactions`: Discord slash commands, verified with the app's Ed25519 public key.

\- `/api/\*`: the plugin API, authenticated with the member key.



\## 6. Identity and groups



\- \*\*Group = one Discord server (guild).\*\* It's created by `/setup` in that server.

\- \*\*Member = (group, Discord user).\*\* It's created by `/register` in that server.

\- \*\*Member key:\*\* 32 random bytes, base64url, shown once in an ephemeral reply (visible only to that user). Only its SHA-256 hash is stored. Running `/register` again rotates the key and invalidates the old one.

\- \*\*Leader = a member with the group's leader role.\*\* The role is set in `/setup`. The role is checked live against Discord, through a REST call to get the guild member, when the plugin opens (`GET /api/me`) and again on every leader-only action. Changing roles in Discord takes effect right away.

\- \*\*Stored per member:\*\* Discord user ID, display name (refreshed on every slash command), key hash, timestamps. Nothing from the game.



\## 7. Discord bot



Slash commands:



| Command | Who | Does |

|---|---|---|

| `/setup channel:<#channel> leader\_role:<@role>` | Manage Server permission | Creates or updates the group: announce channel, leader role. |

| `/announce post:on\\|off` | leader (has leader role) | Group-wide switch for the channel post. Default \*\*on\*\*. When off, confirm and cancel send DMs only. |

| `/register` | anyone in the server | Creates or updates their membership and replies, ephemeral, with a new key plus setup steps. |

| `/notify \[channel:on\\|off] \[dm:on\\|off]` | the member | Sets their own notification preferences. With no options, shows the current ones. Both default to \*\*on\*\*. |

| `/unregister` | the member | Deletes their membership and availability. |



Bot permissions: `bot` + `applications.commands` scopes; View Channel, Send Messages, Read Message History in the announce channel. Mention Everyone is not needed, because pings use explicit `allowed\_mentions.users`.



\*\*Notifications on confirm and cancel\*\*, both default on, each switchable per member:

\- \*\*Channel post (group-wide, set by a leader):\*\* if `/announce post:on` (the default), the announcement goes in the group's channel as the shared record. If it's off, there's no channel message at all, and DMs carry the details without a link back.

\- \*\*Channel ping (per member):\*\* when the channel post is on, members with `channel:on` are @mentioned in it. Members with `channel:off` aren't mentioned.

\- \*\*Safety net:\*\* if the channel post is off and every member has `dm:off`, the plugin's confirm dialog warns the leader that nobody will be notified, and asks before posting.

\- \*\*DM:\*\* members with `dm:on` get a DM with the same details plus a link to the channel post. The DM channel ID is cached per member, so each DM is one Discord call after the first. A DM can fail if the member doesn't allow DMs from that server (Discord error 50007). Failures don't block the confirm. They're returned to the plugin, which shows "Couldn't DM: <names> (DMs from this server are off)".

\- \*\*Budget:\*\* a confirm with N members makes at most about 2N + 3 Discord calls on first use and about N + 3 after that, within the Free plan's 50 subrequests per request up to about 20 members. For larger groups after publishing, move DMs into `ctx.waitUntil` batches or a Queue. Noted for later, not needed for v1.



Messages the bot posts:

\- \*\*Confirmed:\*\* duty name and title (both optional), start/end as Discord timestamps (`<t:unix:F>` and `<t:unix:R>`), so everyone sees their own local time, plus mentions of the members who have `channel:on`.

\- \*\*Cancelled:\*\* the original message is edited to show it's cancelled, and a short reply is posted. Members get the same notifications, according to their own settings.



\## 8. Time model



\- Availability is stored in \*\*UTC hour slots\*\*. A slot is an integer: Unix time ÷ 3600.

\- The plugin shows slots in the user's local time zone (from Windows). Users in time zones offset by half an hour will see block boundaries at :30. Acceptable for v1.

\- A week runs Monday to Sunday in the viewer's local time zone. The grid only shows a visible hour range that each user sets in the plugin's settings (default 17:00–02:00) to stay compact. Hours outside that range are hidden, not deleted.



\## 9. Data model (D1)



```sql

groups(

&#x20; id INTEGER PRIMARY KEY,

&#x20; guild\_id TEXT UNIQUE NOT NULL,

&#x20; announce\_channel\_id TEXT NOT NULL,

&#x20; leader\_role\_id TEXT NOT NULL,

&#x20; announce\_post INTEGER NOT NULL DEFAULT 1,   -- group-wide channel post switch

&#x20; created\_at INTEGER NOT NULL

)

members(

&#x20; id INTEGER PRIMARY KEY,

&#x20; group\_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,

&#x20; discord\_user\_id TEXT NOT NULL,

&#x20; display\_name TEXT NOT NULL,

&#x20; key\_hash TEXT UNIQUE NOT NULL,

&#x20; notify\_channel INTEGER NOT NULL DEFAULT 1,  -- @mention in channel post

&#x20; notify\_dm INTEGER NOT NULL DEFAULT 1,       -- DM on confirm/cancel

&#x20; dm\_channel\_id TEXT,                         -- cached Discord DM channel

&#x20; created\_at INTEGER NOT NULL,

&#x20; UNIQUE(group\_id, discord\_user\_id)

)

availability(

&#x20; member\_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,

&#x20; slot INTEGER NOT NULL,                -- UTC hour index

&#x20; PRIMARY KEY (member\_id, slot)

)

raids(

&#x20; id INTEGER PRIMARY KEY,

&#x20; group\_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,

&#x20; start\_slot INTEGER NOT NULL,

&#x20; end\_slot INTEGER NOT NULL,            -- exclusive

&#x20; title TEXT,

&#x20; duty\_id INTEGER,                      -- ContentFinderCondition row id (optional)

&#x20; duty\_name TEXT,                       -- name as sent by the leader's client

&#x20; status TEXT NOT NULL CHECK (status IN ('confirmed','cancelled')),

&#x20; discord\_message\_id TEXT,

&#x20; created\_by INTEGER NOT NULL REFERENCES members(id),

&#x20; created\_at INTEGER NOT NULL

)

```



Old availability (more than 4 weeks in the past) is pruned whenever someone saves. There's no scheduled job.



\## 10. Plugin API



All routes take `Authorization: Bearer <member key>` and return JSON. Errors use `{ "error": "<code>", "message": "..." }`.



| Method \& path | Who | Purpose |

|---|---|---|

| `GET /api/me` | member | Who am I, my group, and whether I'm a leader. |

| `GET /api/week?from=<slot>\&to=<slot>` | member | My availability slots in that range, all members' availability as `{slot: \[memberId…]}`, the member list (id, display name), and raids that overlap the range. Members see counts and names too. It's their own static. |

| `PUT /api/availability` | member | Body `{ from, to, slots\[] }`: replaces my slots in `\[from, to)` with `slots`. |

| `POST /api/raids` | leader | Body `{ startSlot, endSlot, title?, dutyId?, dutyName? }`: inserts the raid, posts the channel message, sends DMs, stores the message ID. Returns the raid plus `dmFailed: \[displayName…]`. |

| `DELETE /api/raids/:id` | leader | Marks cancelled, edits or replies in the channel, sends DMs. Returns `dmFailed` the same way. |



Hashed-key lookup on every request. No sessions.



\## 11. Plugin



\*\*Command:\*\* `/raidsched` opens the main window. `/raidsched config` opens settings.



\*\*Settings window:\*\* server URL (default: the official Worker URL, user-editable as the Dalamud guidelines recommend), member key (masked), visible hour range, a "Test connection" button.



\*\*Main window:\*\*

```

&#x20;Raid Scheduler — <Group>        Week of Dec 14  \[<] \[>]   \[Refresh]

&#x20;       Mon  Tue  Wed  Thu  Fri  Sat  Sun

&#x20;19:00  ██   ██   ░░   ██   ██   ██   ░░

&#x20;20:00  ██   ██   ░░   ██   ██   ██   ██

&#x20;...

&#x20;\[Copy last week]   \[Save]  (unsaved changes)



&#x20;Upcoming raids

&#x20;  Sat Dec 19, 20:00–23:00 "P9S prog"           \[Cancel] (leader only)

```

\- Click toggles a cell. Click-drag paints, using the first cell's new state.

\- Member mode: a cell shows "you" and the total, like "6/8". The cell color gets greener as more people are free and turns full green when everyone is.

\- Leader mode adds: hovering a cell lists who's missing; shift-drag selects a range to confirm; a confirm dialog with duty, title, start and end, and "Post to Discord".

\- \*\*Duty picker (in the confirm dialog, optional):\*\* a searchable combo built from the game's own `ContentFinderCondition` sheet through Dalamud's `IDataManager`, so it's local, has no network calls, updates automatically with patches and uses the client's language. Filtered to raid-type content: Raids (Normal and Savage), Trials (including Extreme and Unreal) and Ultimates, newest first. The list is built once when the dialog first opens and cached. Choosing a duty fills `dutyId` and `dutyName`. The free-text title stays available for notes ("P9S prog, bring pots"). The exact content-type filter is confirmed at build time against the sheet.

\- \*\*Network only on user action:\*\* opening the window, Refresh, changing weeks, Save, Confirm, Cancel, Test connection. No timers.

\- All HTTP calls are async with a 10-second timeout. Errors show inline in the window, never as crashes or blocking dialogs.

\- Config is saved through Dalamud's plugin config, the standard per-plugin JSON.



\## 12. Security and privacy



\- Only Discord user IDs, display names and hour slots are stored.

\- Keys are stored hashed. A leaked key can only read the group's schedule and edit that one member's availability, and it can be rotated with `/register`.

\- Discord interactions are signature-verified. The bot token and public key are Worker secrets.

\- No public endpoints list groups or members.



\## 13. Setup steps (for the README)



1\. Create a Discord application and bot, and invite it with the `bot` and `applications.commands` scopes.

2\. `wrangler d1 create`, apply migrations, set secrets (`DISCORD\_TOKEN`, `DISCORD\_PUBLIC\_KEY`, `DISCORD\_APP\_ID`), then `wrangler deploy`.

3\. Set the Interactions Endpoint URL to `https://<worker>/interactions`, and run the command-registration script.

4\. In Discord: `/setup`, then each member runs `/register`.

5\. In game: add the dev plugin, paste the server URL and key, then `/raidsched`.



\## 14. Left to the builder



\- The exact Dalamud SDK version and project template, confirmed at build time.

\- The Ed25519 verification library (`discord-interactions` or Web Crypto).

\- ImGui table and grid implementation details, and exact colors.

\- Test setup: Vitest with Miniflare/D1 for the Worker; the plugin logic that doesn't touch the game (time-slot math, grid state) in a separate testable class.



\## 15. Calls made without asking (please check)



\- \*\*Leader = a Discord role,\*\* not a single person. This allows co-leads and is managed in Discord.

\- \*\*Confirm notifies every registered member,\*\* not only those marked free. The raid is for the whole static.

\- \*\*Two levels of notification switches.\*\* Leaders turn the whole channel post on or off with `/announce`. Members choose whether they're @mentioned and whether they get DMs with `/notify`. Everything defaults to on.

\- \*\*`/announce` is a Discord command, not a plugin setting.\*\* It sits next to `/setup` and `/notify`, so all notification settings live in one place. (The plugin could mirror it later.)

\- \*\*`GET /api/me` returns `announcePost`\*\* plus a count of members with DMs on, so the confirm dialog can show the "nobody will be notified" warning without an extra call.

\- \*\*Hourly UTC slots, weeks starting Monday,\*\* visible range 17:00–02:00 by default.

\- \*\*No in-game reminders in v1.\*\*

\- \*\*Duty data comes from the game client, not a web API.\*\* The Worker stores the name the leader's client sent and never looks game data up itself. XIVAPI v2 stays a possible later extra, for example a duty banner image in the Discord message.

\- \*\*Members can see who is free,\*\* not only counts. It's their own static, and it lets them nudge each other.

\- \*\*The key appears in an ephemeral reply\*\* instead of a DM, so it works even if someone has DMs from server members turned off.

