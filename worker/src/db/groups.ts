export type Group = {
  id: number;
  guildId: string;
  announceChannelId: string;
  leaderRoleId: string;
  announcePost: boolean;
  /** The Discord server's name, learned at sign-in (null until someone signs in). */
  name: string | null;
  /** If set, only members holding this role may register. */
  raiderRoleId: string | null;
};

type GroupRow = {
  id: number;
  guild_id: string;
  announce_channel_id: string;
  leader_role_id: string;
  announce_post: number;
  name?: string | null;
  raider_role_id: string | null;
};

export function rowToGroup(r: GroupRow): Group {
  return {
    id: r.id,
    guildId: r.guild_id,
    announceChannelId: r.announce_channel_id,
    leaderRoleId: r.leader_role_id,
    announcePost: r.announce_post === 1,
    name: r.name ?? null,
    raiderRoleId: r.raider_role_id,
  };
}

export async function getGroupById(db: D1Database, id: number): Promise<Group | null> {
  const r = await db.prepare("SELECT * FROM groups WHERE id = ?").bind(id).first<GroupRow>();
  return r ? rowToGroup(r) : null;
}

/** Every group with whether this Discord user is a member. Groups are few, so the caller filters in code. */
export async function listGroupsForUser(db: D1Database, discordUserId: string): Promise<(Group & { joined: boolean; memberId: number | null })[]> {
  const { results } = await db
    .prepare(
      `SELECT g.*, m.id AS member_id FROM groups g
       LEFT JOIN members m ON m.group_id = g.id AND m.discord_user_id = ?
       ORDER BY g.id`,
    )
    .bind(discordUserId)
    .all<GroupRow & { member_id: number | null }>();
  return results.map((r) => ({ ...rowToGroup(r), joined: r.member_id !== null, memberId: r.member_id }));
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
  /** Omitted: keep the stored raider role. `{ roleId: null }` clears it. */
  raider?: { roleId: string | null },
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
  if (raider) {
    await db.prepare("UPDATE groups SET raider_role_id = ? WHERE guild_id = ?").bind(raider.roleId, guildId).run();
  }
  return (await getGroupByGuild(db, guildId))!;
}

export async function setAnnouncePost(db: D1Database, groupId: number, on: boolean): Promise<void> {
  await db.prepare("UPDATE groups SET announce_post = ? WHERE id = ?").bind(on ? 1 : 0, groupId).run();
}
