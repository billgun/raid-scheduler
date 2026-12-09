export type Group = {
  id: number;
  guildId: string;
  announceChannelId: string;
  leaderRoleId: string;
  announcePost: boolean;
};

type GroupRow = {
  id: number;
  guild_id: string;
  announce_channel_id: string;
  leader_role_id: string;
  announce_post: number;
};

export function rowToGroup(r: GroupRow): Group {
  return {
    id: r.id,
    guildId: r.guild_id,
    announceChannelId: r.announce_channel_id,
    leaderRoleId: r.leader_role_id,
    announcePost: r.announce_post === 1,
  };
}

export async function getGroupByGuild(db: D1Database, guildId: string): Promise<Group | null> {
  const r = await db.prepare("SELECT * FROM groups WHERE guild_id = ?").bind(guildId).first<GroupRow>();
  return r ? rowToGroup(r) : null;
}

export async function upsertGroup(
  db: D1Database,
  guildId: string,
  channelId: string,
  leaderRoleId: string,
): Promise<Group> {
  await db
    .prepare(
      `INSERT INTO groups (guild_id, announce_channel_id, leader_role_id, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(guild_id) DO UPDATE SET
         announce_channel_id = excluded.announce_channel_id,
         leader_role_id = excluded.leader_role_id`,
    )
    .bind(guildId, channelId, leaderRoleId, Math.floor(Date.now() / 1000))
    .run();
  return (await getGroupByGuild(db, guildId))!;
}

export async function setAnnouncePost(db: D1Database, groupId: number, on: boolean): Promise<void> {
  await db.prepare("UPDATE groups SET announce_post = ? WHERE id = ?").bind(on ? 1 : 0, groupId).run();
}
