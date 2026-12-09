# Raid Scheduler Worker

One Cloudflare Worker that is both the Discord bot (slash commands over the Interactions Endpoint) and the plugin's HTTP API, backed by D1. Design: `../docs/specs/2026-12-09-raid-scheduler-design.md`.

Routes:

- `POST /interactions`: Discord slash commands, signature-verified.
- `GET /api/me`, `GET /api/week`, `PUT /api/availability`, `POST /api/raids`, `DELETE /api/raids/:id`: the plugin API. Send `Authorization: Bearer <session token>` and `X-Static: <group id>`. Account routes (`GET /api/statics`, `POST /api/statics/:groupId/join`) need only the session token. Sign-in is under `/auth/*` (see Sign-in below).

## Develop

```sh
cd worker
npm install
npm test          # Vitest on the Workers runtime with a local D1
npx tsc           # type check
```

## Deploy (one time)

You need a Cloudflare account (Free plan is enough) and a Discord account. Run everything from `worker/`.

### 1. Create the Discord application and bot

1. Go to <https://discord.com/developers/applications> and click **New Application**.
2. Copy the **Application ID** (General Information) and the **Public Key**.
3. Open **Bot**, click **Reset Token**, and copy the token. It is shown once.
4. Open **OAuth2 → URL Generator**. Scopes: `bot` and `applications.commands`. Bot permissions: View Channels, Send Messages, Read Message History. Open the generated URL and invite the bot to your server. Mention Everyone is not needed.

### 2. Create the database and apply the schema

```sh
npx wrangler login
npx wrangler d1 create raid-scheduler
```

Copy the `database_id` it prints into `wrangler.jsonc`, replacing `local-placeholder`. Then:

```sh
npx wrangler d1 migrations apply raid-scheduler --remote
```

### 3. Set the secrets and deploy

```sh
npx wrangler secret put DISCORD_TOKEN        # the bot token
npx wrangler secret put DISCORD_PUBLIC_KEY   # the application's public key
npx wrangler secret put DISCORD_APP_ID       # the application ID
npm run deploy
```

`deploy` prints the Worker URL, `https://raid-scheduler.<your-subdomain>.workers.dev`.

### 4. Point Discord at the Worker

In the Developer Portal, open **General Information** and set **Interactions Endpoint URL** to `https://<worker-url>/interactions`. Discord sends a PING when you save, so the Worker must already be deployed with the right public key.

### 5. Register the slash commands

```sh
cp .dev.vars.example .dev.vars    # then fill in DISCORD_TOKEN and DISCORD_APP_ID
npm run register
```

`.dev.vars` is git-ignored. `npm run register -- --dry` prints the command JSON without sending it. Global commands can take a minute to show up in Discord.

### 6. Set up the server

1. An admin with Manage Server runs `/setup channel:#raids leader_role:@Raid Leader`.
2. Each member runs `/register` (or joins from the plugin after signing in with Discord). There is no key to copy any more.
3. In game: add the dev plugin, sign in with Discord from the plugin, then open `/raidsched`.

Sign-in uses Discord OAuth with a code you type back into the plugin, and sessions last 30 days after last use. Set the secret with `npx wrangler secret put DISCORD_CLIENT_SECRET` and add `<worker-url>/auth/callback` as a redirect in the Discord Developer Portal (OAuth2).

**Who can join.** By default anyone in the server can `/register`. To limit it, add `raider_role:@Raider` to `/setup`: only members holding that role can register (or get a new key). Re-running `/setup` without `raider_role` keeps the stored role; `any_member:on` removes it. The gate never removes existing members: a leader runs `/remove member:@someone` to remove one (their availability is deleted and they lose access to that static). Leaders can also `/announce post:on|off`; members use `/notify` and `/unregister`.

**Upgrading an existing deployment.** Apply the new migration to the live database before deploying (`npx wrangler d1 migrations apply raid-scheduler --remote`), deploy, then run `npm run register` so Discord shows the new options.

## Smoke test

```sh
curl -H "Authorization: Bearer <session token>" -H "X-Static: <group id>" https://<worker-url>/api/me
```

Expect JSON with `"isLeader": true` for someone holding the leader role. To confirm a raid an hour or two ahead (slots are UTC hours, `floor(unixSeconds / 3600)`):

```sh
START=$(( $(date +%s) / 3600 + 2 ))
curl -X POST https://<worker-url>/api/raids \
  -H "Authorization: Bearer <session token>" -H "X-Static: <group id>" -H "Content-Type: application/json" \
  -d "{\"startSlot\": $START, \"endSlot\": $((START + 2)), \"title\": \"smoke test\"}"
```

This should post in the announce channel, DM members who have DMs on, and return `{ "raid": ..., "dmFailed": [] }`. Cancel it with `DELETE /api/raids/<id>`.

## Notes

- Free plan limit: 50 subrequests per request. A confirm makes about N + 3 Discord calls (2N + 3 the first time, while DM channels are cached), fine up to about 20 members.
- No scheduled jobs: old availability (more than 4 weeks back) is pruned whenever someone saves.
- Leader status is checked live against Discord on `/api/me` and on every leader-only action.
- A new raid that overlaps a confirmed raid in the same group is rejected with 409 `raid_overlaps` before anything is posted. Cancelled raids don't block, and back-to-back raids are fine.
