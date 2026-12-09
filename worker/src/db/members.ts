import { type Group, rowToGroup } from "./groups";

export type Member = {
  id: number;
  groupId: number;
  discordUserId: string;
  displayName: string;
  notifyChannel: boolean;
  notifyDm: boolean;
  dmChannelId: string | null;
};

type MemberRow = {
  id: number;
  group_id: number;
  discord_user_id: string;
  display_name: string;
  notify_channel: number;
  notify_dm: number;
  dm_channel_id: string | null;
};

export function rowToMember(r: MemberRow): Member {
  return {
    id: r.id,
    groupId: r.group_id,
    discordUserId: r.discord_user_id,
    displayName: r.display_name,
    notifyChannel: r.notify_channel === 1,
    notifyDm: r.notify_dm === 1,
    dmChannelId: r.dm_channel_id,
  };
}

export async function getMember(db: D1Database, groupId: number, discordUserId: string): Promise<Member | null> {
  const r = await db
    .prepare("SELECT * FROM members WHERE group_id = ? AND discord_user_id = ?")
    .bind(groupId, discordUserId)
    .first<MemberRow>();
  return r ? rowToMember(r) : null;
}

export async function listMembers(db: D1Database, groupId: number): Promise<Member[]> {
  const { results } = await db
    .prepare("SELECT * FROM members WHERE group_id = ? ORDER BY id")
    .bind(groupId)
    .all<MemberRow>();
  return results.map(rowToMember);
}

/** Creates the member, or rotates the key hash if they already exist. */
export async function upsertMemberWithKey(
  db: D1Database,
  groupId: number,
  discordUserId: string,
  displayName: string,
  keyHash: string,
): Promise<Member> {
  await db
    .prepare(
      `INSERT INTO members (group_id, discord_user_id, display_name, key_hash, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(group_id, discord_user_id) DO UPDATE SET
         key_hash = excluded.key_hash,
         display_name = excluded.display_name`,
    )
    .bind(groupId, discordUserId, displayName, keyHash, Math.floor(Date.now() / 1000))
    .run();
  return (await getMember(db, groupId, discordUserId))!;
}

/** The caller's membership in one group, with the group, for session requests. */
export async function getAuthedMember(
  db: D1Database,
  groupId: number,
  discordUserId: string,
): Promise<(Member & { group: Group }) | null> {
  const r = await db
    .prepare(
      `SELECT m.*, g.guild_id AS g_guild_id, g.announce_channel_id AS g_channel,
              g.leader_role_id AS g_role, g.announce_post AS g_post,
              g.raider_role_id AS g_raider, g.name AS g_name
       FROM members m JOIN groups g ON g.id = m.group_id
       WHERE m.group_id = ? AND m.discord_user_id = ?`,
    )
    .bind(groupId, discordUserId)
    .first<MemberRow & { g_guild_id: string; g_channel: string; g_role: string; g_post: number; g_raider: string | null; g_name: string | null }>();
  if (!r) return null;
  const group = rowToGroup({
    id: r.group_id,
    guild_id: r.g_guild_id,
    announce_channel_id: r.g_channel,
    leader_role_id: r.g_role,
    announce_post: r.g_post,
    raider_role_id: r.g_raider,
    name: r.g_name,
  });
  return { ...rowToMember(r), group };
}

export async function getMemberByKeyHash(
  db: D1Database,
  keyHash: string,
): Promise<(Member & { group: Group }) | null> {
  const r = await db
    .prepare(
      `SELECT m.*, g.guild_id AS g_guild_id, g.announce_channel_id AS g_channel,
              g.leader_role_id AS g_role, g.announce_post AS g_post,
              g.raider_role_id AS g_raider
       FROM members m JOIN groups g ON g.id = m.group_id
       WHERE m.key_hash = ?`,
    )
    .bind(keyHash)
    .first<MemberRow & { g_guild_id: string; g_channel: string; g_role: string; g_post: number; g_raider: string | null }>();
  if (!r) return null;
  const group = rowToGroup({
    id: r.group_id,
    guild_id: r.g_guild_id,
    announce_channel_id: r.g_channel,
    leader_role_id: r.g_role,
    announce_post: r.g_post,
    raider_role_id: r.g_raider,
  });
  return { ...rowToMember(r), group };
}

export async function deleteMember(db: D1Database, groupId: number, discordUserId: string): Promise<void> {
  await db.prepare("DELETE FROM members WHERE group_id = ? AND discord_user_id = ?").bind(groupId, discordUserId).run();
}

export async function setNotify(
  db: D1Database,
  memberId: number,
  opts: { channel?: boolean; dm?: boolean },
): Promise<void> {
  if (opts.channel !== undefined)
    await db.prepare("UPDATE members SET notify_channel = ? WHERE id = ?").bind(opts.channel ? 1 : 0, memberId).run();
  if (opts.dm !== undefined)
    await db.prepare("UPDATE members SET notify_dm = ? WHERE id = ?").bind(opts.dm ? 1 : 0, memberId).run();
}

export async function setDmChannel(db: D1Database, memberId: number, channelId: string): Promise<void> {
  await db.prepare("UPDATE members SET dm_channel_id = ? WHERE id = ?").bind(channelId, memberId).run();
}

export async function touchDisplayName(db: D1Database, memberId: number, name: string): Promise<void> {
  await db.prepare("UPDATE members SET display_name = ? WHERE id = ?").bind(name, memberId).run();
}
