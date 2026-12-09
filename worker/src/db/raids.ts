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
