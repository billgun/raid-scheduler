import type { Context } from "hono";
import { listMembers } from "../db/members";
import type { DiscordApi } from "../discord/rest";
import { isLeader, type AppEnv } from "./auth";

export async function meHandler(c: Context<AppEnv>, discord: DiscordApi) {
  const member = c.get("member");
  const [leader, members] = await Promise.all([isLeader(discord, member), listMembers(c.env.DB, member.groupId)]);
  return c.json({
    memberId: member.id,
    displayName: member.displayName,
    groupId: member.groupId,
    isLeader: leader,
    announcePost: member.group.announcePost,
    memberCount: members.length,
    dmOnCount: members.filter((m) => m.notifyDm).length,
  });
}
