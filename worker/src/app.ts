import { Hono } from "hono";
import type { DiscordApi } from "./discord/rest";
import { DiscordError } from "./discord/rest";
import type { DiscordOAuth } from "./discord/oauth";
import { handleCommand, type Interaction } from "./discord/interactions";
import { apiError, requireMember, type AppEnv } from "./api/auth";
import { meHandler } from "./api/me";
import { cancelRaidHandler, createRaidHandler, remindRaidHandler } from "./api/raids";
import { putNotifyHandler } from "./api/notify";
import { putAvailabilityHandler, weekHandler } from "./api/week";

export type Deps = {
  discord: DiscordApi;
  /** Sign-in. Production always supplies it; the login routes fail closed when it is missing. */
  oauth?: DiscordOAuth;
  /** Unix milliseconds. Injectable so expiry can be tested. */
  now?: () => number;
  verify: (body: string, sig: string, ts: string) => Promise<boolean>;
};

export function createApp(deps: Deps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.onError((err, c) => {
    if (err instanceof DiscordError) {
      return c.json(apiError("discord_error", "Discord rejected a request."), 502);
    }
    console.error(err);
    return c.json(apiError("internal", "Something went wrong."), 500);
  });

  app.post("/interactions", async (c) => {
    const raw = await c.req.text();
    const sig = c.req.header("x-signature-ed25519") ?? "";
    const ts = c.req.header("x-signature-timestamp") ?? "";
    if (!(await deps.verify(raw, sig, ts))) return c.text("invalid request signature", 401);

    const body = JSON.parse(raw) as Interaction;
    if (body.type === 1) return c.json({ type: 1 }); // PING → PONG
    if (body.type === 2) {
      return c.json(
        await handleCommand(
          { db: c.env.DB, discord: deps.discord, origin: new URL(c.req.url).origin },
          body,
        ),
      );
    }
    return c.json(apiError("unsupported_interaction", "Unsupported interaction type."), 400);
  });

  app.use("/api/*", requireMember);
  app.get("/api/me", (c) => meHandler(c, deps.discord));
  app.get("/api/week", weekHandler);
  app.put("/api/availability", putAvailabilityHandler);
  app.post("/api/raids", (c) => createRaidHandler(c, deps.discord));
  app.delete("/api/raids/:id", (c) => cancelRaidHandler(c, deps.discord));
  app.post("/api/raids/:id/remind", (c) => remindRaidHandler(c, deps.discord));
  app.put("/api/notify", (c) => putNotifyHandler(c, deps.discord));

  return app;
}


