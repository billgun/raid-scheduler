import type { Context } from "hono";
import { setNotify } from "../db/members";
import type { DiscordApi } from "../discord/rest";
import { apiError, type AppEnv } from "./auth";
import { buildMe } from "./me";

/** PUT /api/notify { channel?, dm? }: the caller's own notification preferences. Returns the updated profile. */
export async function putNotifyHandler(c: Context<AppEnv>, discord: DiscordApi) {
  const member = c.get("member");
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const bad = () => c.json(apiError("invalid_body", "Send `channel` and/or `dm` as true or false."), 400);
  if (!body || typeof body !== "object" || Array.isArray(body)) return bad();

  const { channel, dm } = body;
  if (channel !== undefined && typeof channel !== "boolean") return bad();
  if (dm !== undefined && typeof dm !== "boolean") return bad();
  if (channel === undefined && dm === undefined) return bad();

  await setNotify(c.env.DB, member.id, { channel, dm }); // only ever the caller's own row
  return c.json(await buildMe(c, discord));
}
