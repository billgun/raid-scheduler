import { verifyKey } from "discord-interactions";
import { createApp } from "./app";
import { makeDiscordApi } from "./discord/rest";
import type { Env } from "./env";

export default {
  fetch: (req: Request, env: Env, ctx: ExecutionContext) =>
    createApp({
      discord: makeDiscordApi(env.DISCORD_TOKEN),
      verify: (b, s, t) => verifyKey(b, s, t, env.DISCORD_PUBLIC_KEY),
    }).fetch(req, env, ctx),
};
