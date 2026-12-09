import type { Context } from "hono";
import { getWeek, replaceAvailability } from "../db/availability";
import { apiError, type AppEnv } from "./auth";

/** A range is at most 2 weeks of hourly slots. */
export const MAX_RANGE = 336;

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);

/** Returns an error response, or null when [from, to) is a valid range. */
export function checkRange(c: Context<AppEnv>, from: unknown, to: unknown): Response | null {
  if (!isInt(from) || !isInt(to)) {
    return c.json(apiError("invalid_range", "`from` and `to` must be integers."), 400);
  }
  if (from >= to) return c.json(apiError("invalid_range", "`from` must be less than `to`."), 400);
  if (to - from > MAX_RANGE) {
    return c.json(apiError("range_too_large", `A range can be at most ${MAX_RANGE} slots.`), 400);
  }
  return null;
}

export async function weekHandler(c: Context<AppEnv>) {
  const member = c.get("member");
  const q = (name: string) => {
    const v = c.req.query(name);
    return v !== undefined && /^-?\d+$/.test(v) ? Number(v) : NaN;
  };
  const from = q("from");
  const to = q("to");
  const bad = checkRange(c, from, to);
  if (bad) return bad;
  return c.json(await getWeek(c.env.DB, member.groupId, member.id, from, to));
}

export async function putAvailabilityHandler(c: Context<AppEnv>) {
  const member = c.get("member");
  const body = (await c.req.json().catch(() => null)) as { from?: unknown; to?: unknown; slots?: unknown } | null;
  if (!body || typeof body !== "object") return c.json(apiError("invalid_body", "Body must be a JSON object."), 400);

  const bad = checkRange(c, body.from, body.to);
  if (bad) return bad;
  const from = body.from as number;
  const to = body.to as number;

  if (!Array.isArray(body.slots) || !body.slots.every(isInt)) {
    return c.json(apiError("invalid_body", "`slots` must be an array of integers."), 400);
  }
  const slots = [...new Set(body.slots as number[])].sort((a, b) => a - b);
  if (slots.some((s) => s < from || s >= to)) {
    return c.json(apiError("invalid_slots", "Every slot must be inside [from, to)."), 400);
  }

  const nowSlot = Math.floor(Date.now() / 3_600_000);
  await replaceAvailability(c.env.DB, member.id, from, to, slots, nowSlot);
  return c.json({ ok: true });
}
