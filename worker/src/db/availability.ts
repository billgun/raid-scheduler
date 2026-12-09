import { listMembers } from "./members";
import { listRaidsOverlapping, type RaidSummary } from "./raids";

/** Slots older than this many hours behind "now" are pruned on save (4 weeks). */
export const PRUNE_AFTER_SLOTS = 672;

/**
 * Replace this member's slots inside [from, to) with `slots`, and prune the group's
 * old rows. One batch, so it is atomic and costs a single subrequest.
 */
export async function replaceAvailability(
  db: D1Database,
  memberId: number,
  from: number,
  to: number,
  slots: number[],
  nowSlot: number,
): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM availability WHERE member_id = ? AND slot >= ? AND slot < ?").bind(memberId, from, to),
    ...slots.map((s) => db.prepare("INSERT OR IGNORE INTO availability (member_id, slot) VALUES (?, ?)").bind(memberId, s)),
    db
      .prepare(
        `DELETE FROM availability
         WHERE slot < ?
           AND member_id IN (SELECT id FROM members WHERE group_id = (SELECT group_id FROM members WHERE id = ?))`,
      )
      .bind(nowSlot - PRUNE_AFTER_SLOTS, memberId),
  ]);
}

export type Week = {
  me: number;
  members: { id: number; displayName: string; isLeader: boolean }[];
  mine: number[];
  availability: Record<string, number[]>;
  raids: RaidSummary[];
};

export async function getWeek(
  db: D1Database,
  groupId: number,
  memberId: number,
  from: number,
  to: number,
): Promise<Week> {
  const [members, avail, raids] = await Promise.all([
    listMembers(db, groupId),
    db
      .prepare(
        `SELECT a.member_id, a.slot FROM availability a
         JOIN members m ON m.id = a.member_id
         WHERE m.group_id = ? AND a.slot >= ? AND a.slot < ?
         ORDER BY a.slot, a.member_id`,
      )
      .bind(groupId, from, to)
      .all<{ member_id: number; slot: number }>(),
    listRaidsOverlapping(db, groupId, from, to),
  ]);
  const availability: Record<string, number[]> = {};
  const mine: number[] = [];
  for (const r of avail.results) {
    (availability[String(r.slot)] ??= []).push(r.member_id);
    if (r.member_id === memberId) mine.push(r.slot);
  }
  return {
    me: memberId,
    members: members.map((m) => ({ id: m.id, displayName: m.displayName, isLeader: m.isLeader === true })),
    mine,
    availability,
    raids,
  };
}
