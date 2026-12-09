import type { MiddlewareHandler } from "hono";
import type { Env } from "../env";
import type { Group } from "../db/groups";
import { getAuthedMember, noteLeader, type Member } from "../db/members";
import { bearerToken, getSessionByToken, touchSession, type Session } from "../db/sessions";
import type { DiscordApi } from "../discord/rest";

export type AuthedMember = Member & { group: Group };
export type AppEnv = { Bindings: Env; Variables: { member: AuthedMember; session?: Session } };

const DAY_MS = 86_400_000;

export const apiError = (error: string, message: string) => ({ error, message });

/** Sliding expiry: a used session is extended to 30 days from now, written at most once a day. */
async function slide(db: D1Database, s: Session, nowMs: number) {
  if (nowMs - s.lastUsedAt > DAY_MS) await touchSession(db, s.id, nowMs);
}

/**
 * A signed-in session (bearer session token), for routes that are not about one static.
 */
export const requireSession = (now: () => number = Date.now): MiddlewareHandler<AppEnv> => async (c, next) => {
  const token = bearerToken(c.req.header("Authorization"));
  const session = token ? await getSessionByToken(c.env.DB, token, now()) : null;
  if (!session) return c.json(apiError("unauthorized", "Not signed in."), 401);
  await slide(c.env.DB, session, now());
  c.set("session", session);
  await next();
};

/**
 * Session token + `X-Static: <groupId>` → the caller's membership in that static, as the same AuthedMember the
 * handlers have always used. Member keys are no longer accepted.
 */
export const requireMember = (now: () => number = Date.now): MiddlewareHandler<AppEnv> => async (c, next) => {
  const token = bearerToken(c.req.header("Authorization"));
  const session = token ? await getSessionByToken(c.env.DB, token, now()) : null;

  if (session) {
    const header = c.req.header("X-Static") ?? "";
    if (!/^\d+$/.test(header) || !Number.isSafeInteger(Number(header))) {
      return c.json(apiError("static_required", "Say which static this is for (X-Static header)."), 400);
    }
    const member = await getAuthedMember(c.env.DB, Number(header), session.discordUserId);
    if (!member) return c.json(apiError("not_a_member", "You are not a member of that static."), 403);
    await slide(c.env.DB, session, now());
    c.set("member", member);
    c.set("session", session);
    return next();
  }

  return c.json(apiError("unauthorized", "Not signed in. Sign in with Discord in the plugin."), 401);
};

/** Leader = holds the group's leader role right now, checked live against Discord. */
export async function isLeader(discord: DiscordApi, member: AuthedMember): Promise<boolean> {
  const roles = await discord.getMemberRoles(member.group.guildId, member.discordUserId);
  return roles !== null && roles.includes(member.group.leaderRoleId);
}

/**
 * The live leader check, also keeping the display-only cache fresh. null = Discord could not say (e.g. the user
 * left the server): nothing is written. Authorization must treat null as not a leader.
 */
export async function liveLeader(discord: DiscordApi, db: D1Database, member: AuthedMember): Promise<boolean | null> {
  const roles = await discord.getMemberRoles(member.group.guildId, member.discordUserId);
  if (roles === null) return null;
  const leader = roles.includes(member.group.leaderRoleId);
  await noteLeader(db, member.id, leader);
  return leader;
}
