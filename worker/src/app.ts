import { Hono } from "hono";
import type { Env } from "./env";
import type { DiscordApi } from "./discord/rest";
import { handleCommand, type Interaction } from "./discord/interactions";

export type Deps = {
  discord: DiscordApi;
  verify: (body: string, sig: string, ts: string) => Promise<boolean>;
};

export function createApp(deps: Deps): Hono<{ Bindings: Env }> {
  const app = new Hono<{ Bindings: Env }>();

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
    return c.json({ error: "unsupported_interaction", message: "Unsupported interaction type." }, 400);
  });

  return app;
}
