import { verifyKey } from "discord-interactions";
import { createApp } from "./app";
import { makeDiscordApi } from "./discord/rest";
import { makeDiscordOAuth } from "./discord/oauth";
import type { Env } from "./env";

export default {
  fetch: (req: Request, env: Env, ctx: ExecutionContext) =>
    createApp({
      discord: makeDiscordApi(env.DISCORD_TOKEN),
      oauth: makeDiscordOAuth(env.DISCORD_APP_ID, env.DISCORD_CLIENT_SECRET),
      verify: (b, s, t) => verifyKey(b, s, t, env.DISCORD_PUBLIC_KEY),
    }).fetch(req, env, ctx),
};
