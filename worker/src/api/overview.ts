import type { Context } from "hono";
import { listConfirmedRaidsForUser } from "../db/raids";
import type { AppEnv } from "./auth";
import { checkRange } from "./week";

/**
 * GET /api/overview?from&to (session only): confirmed raids of every static the caller joined, for the
 * all-calendars view. Static names come from GET /api/statics. No Discord calls, so a refresh costs one query.
 */
export async function overviewHandler(c: Context<AppEnv>) {
  const session = c.get("session")!;
  const q = (name: string) => {
    const v = c.req.query(name);
    return v !== undefined && /^-?\d+$/.test(v) ? Number(v) : NaN;
  };
  const from = q("from");
  const to = q("to");
  const bad = checkRange(c, from, to);
  if (bad) return bad;
  const raids = await listConfirmedRaidsForUser(c.env.DB, session.discordUserId, from, to);
  return c.json({
    raids: raids.map((r) => ({ groupId: r.groupId, id: r.id, startSlot: r.startSlot, endSlot: r.endSlot, title: r.title, dutyName: r.dutyName })),
  });
}
