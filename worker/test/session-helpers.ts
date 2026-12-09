import { env } from "cloudflare:test";
import { createSession } from "../src/db/sessions";
import { generateKey } from "../src/lib/keys";
import { signedInteraction, slash, MANAGE_GUILD } from "./fakes";

type AppLike = { fetch: (r: Request, e: any) => Response | Promise<Response> };

/** Creates a session straight in the database (the login flow has its own tests). */
export async function makeSession(
  discordUserId: string,
  guilds: { id: string; name: string }[] = [],
  nowMs = Date.now(),
  displayName = discordUserId,
): Promise<string> {
  const token = generateKey();
  await createSession(env.DB, token, { discordUserId, displayName, guildsJson: JSON.stringify(guilds) }, nowMs);
  return token;
}

/** Runs /setup for a guild (an admin user), optionally with a raider role. Returns the group id. */
export async function setupGroup(app: AppLike, guildId: string, extra: Record<string, string> = {}): Promise<number> {
  await app.fetch(
    signedInteraction(slash("setup", { guildId, userId: "admin-setup", permissions: MANAGE_GUILD, options: { channel: "chan", leader_role: "leaderRole", ...extra } })),
    env,
  );
  const g = await env.DB.prepare("SELECT id FROM groups WHERE guild_id = ?").bind(guildId).first<{ id: number }>();
  return g!.id;
}

export function api(app: AppLike, token: string | null, groupId?: number) {
  return (method: string, path: string, body?: unknown) =>
    app.fetch(
      new Request(`https://worker.test${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(groupId !== undefined ? { "X-Static": String(groupId) } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
    );
}
