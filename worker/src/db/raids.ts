export type RaidSummary = {
  id: number;
  startSlot: number;
  endSlot: number;
  title: string | null;
  dutyName: string | null;
  status: "confirmed" | "cancelled";
};

type RaidRow = {
  id: number;
  start_slot: number;
  end_slot: number;
  title: string | null;
  duty_name: string | null;
  status: "confirmed" | "cancelled";
};

export function rowToRaidSummary(r: RaidRow): RaidSummary {
  return {
    id: r.id,
    startSlot: r.start_slot,
    endSlot: r.end_slot,
    title: r.title,
    dutyName: r.duty_name,
    status: r.status,
  };
}

/** Raids (confirmed and cancelled) whose [start, end) overlaps [from, to). */
export async function listRaidsOverlapping(
  db: D1Database,
  groupId: number,
  from: number,
  to: number,
): Promise<RaidSummary[]> {
  const { results } = await db
    .prepare("SELECT * FROM raids WHERE group_id = ? AND start_slot < ? AND end_slot > ? ORDER BY start_slot, id")
    .bind(groupId, to, from)
    .all<RaidRow>();
  return results.map(rowToRaidSummary);
}

export type OverviewRaid = RaidSummary & { groupId: number };

/** Confirmed raids overlapping [from, to) in every static this Discord user has joined: one query, no Discord calls. */
export async function listConfirmedRaidsForUser(
  db: D1Database,
  discordUserId: string,
  from: number,
  to: number,
): Promise<OverviewRaid[]> {
  const { results } = await db
    .prepare(
      `SELECT r.* FROM raids r
       JOIN members m ON m.group_id = r.group_id
       WHERE m.discord_user_id = ? AND r.status = 'confirmed' AND r.start_slot < ? AND r.end_slot > ?
       ORDER BY r.group_id, r.start_slot, r.id`,
    )
    .bind(discordUserId, to, from)
    .all<RaidRow & { group_id: number }>();
  return results.map((r) => ({ ...rowToRaidSummary(r), groupId: r.group_id }));
}

export type Raid = RaidSummary & { groupId: number; discordMessageId: string | null };

export async function getRaid(db: D1Database, groupId: number, id: number): Promise<Raid | null> {
  const r = await db
    .prepare("SELECT * FROM raids WHERE id = ? AND group_id = ?")
    .bind(id, groupId)
    .first<RaidRow & { group_id: number; discord_message_id: string | null }>();
  return r ? { ...rowToRaidSummary(r), groupId: r.group_id, discordMessageId: r.discord_message_id } : null;
}

export async function insertRaid(
  db: D1Database,
  r: {
    groupId: number;
    startSlot: number;
    endSlot: number;
    title: string | null;
    dutyId: number | null;
    dutyName: string | null;
    messageId: string | null;
    createdBy: number;
  },
): Promise<RaidSummary> {
  const row = await db
    .prepare(
      `INSERT INTO raids (group_id, start_slot, end_slot, title, duty_id, duty_name, status, discord_message_id, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, ?) RETURNING *`,
    )
    .bind(r.groupId, r.startSlot, r.endSlot, r.title, r.dutyId, r.dutyName, r.messageId, r.createdBy, Math.floor(Date.now() / 1000))
    .first<RaidRow>();
  return rowToRaidSummary(row!);
}

/** Returns the updated raid, or null if it wasn't a confirmed raid in this group. */
export async function markCancelled(db: D1Database, groupId: number, id: number): Promise<RaidSummary | null> {
  const row = await db
    .prepare("UPDATE raids SET status = 'cancelled' WHERE id = ? AND group_id = ? AND status = 'confirmed' RETURNING *")
    .bind(id, groupId)
    .first<RaidRow>();
  return row ? rowToRaidSummary(row) : null;
}
