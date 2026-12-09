import type { Context } from "hono";
import { listMembers } from "../db/members";
import type { DiscordApi } from "../discord/rest";
import { liveLeader, type AppEnv } from "./auth";

/** The caller's profile: who they are, leader status (live), and the group's notification picture. */
export async function buildMe(c: Context<AppEnv>, discord: DiscordApi) {
  const member = c.get("member");
  const [leader, members] = await Promise.all([liveLeader(discord, c.env.DB, member), listMembers(c.env.DB, member.groupId)]);
  // Read the caller's settings from the fresh member list, not the copy loaded by the auth middleware.
  const mine = members.find((m) => m.id === member.id) ?? member;
  return {
    memberId: member.id,
    displayName: member.displayName,
    groupId: member.groupId,
    isLeader: leader === true,
    announcePost: member.group.announcePost,
    memberCount: members.length,
    dmOnCount: members.filter((m) => m.notifyDm).length,
    notifyChannel: mine.notifyChannel,
    notifyDm: mine.notifyDm,
  };
}

export async function meHandler(c: Context<AppEnv>, discord: DiscordApi) {
  return c.json(await buildMe(c, discord));
}
