import type { MiddlewareHandler } from "hono";
import type { Env } from "../env";
import type { Group } from "../db/groups";
import { getMemberByKeyHash, type Member } from "../db/members";
import type { DiscordApi } from "../discord/rest";
import { hashKey } from "../lib/keys";

export type AuthedMember = Member & { group: Group };
export type AppEnv = { Bindings: Env; Variables: { member: AuthedMember } };

export const apiError = (error: string, message: string) => ({ error, message });

/** Bearer member key → member (+ group). The key is looked up by its SHA-256 hash. */
export const requireMember: MiddlewareHandler<AppEnv> = async (c, next) => {
  const m = /^Bearer (\S+)$/.exec(c.req.header("Authorization") ?? "");
  const member = m ? await getMemberByKeyHash(c.env.DB, await hashKey(m[1])) : null;
  if (!member) return c.json(apiError("unauthorized", "Missing or invalid member key."), 401);
  c.set("member", member);
  await next();
};

/** Leader = holds the group's leader role right now, checked live against Discord. */
export async function isLeader(discord: DiscordApi, member: AuthedMember): Promise<boolean> {
  const roles = await discord.getMemberRoles(member.group.guildId, member.discordUserId);
  return roles !== null && roles.includes(member.group.leaderRoleId);
}
