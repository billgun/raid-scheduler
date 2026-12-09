import type { Context } from "hono";
import { getRaid, insertRaid, listRaidsOverlapping, markCancelled } from "../db/raids";
import { listMembers } from "../db/members";
import { DiscordError, type DiscordApi } from "../discord/rest";
import { formatRaid, notifyRaid } from "../notify";
import { apiError, liveLeader, type AppEnv } from "./auth";

const MAX_RAID_SLOTS = 12;
const MAX_TEXT = 100;

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);

/** Optional string field: undefined/null/blank → null, wrong type or too long → "invalid". */
function optText(v: unknown): string | null | "invalid" {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" || v.length > MAX_TEXT) return "invalid";
  return v.trim() === "" ? null : v;
}

const forbidden = (c: Context<AppEnv>) =>
  c.json(apiError("forbidden", "Only leaders can do this."), 403);
const postFailed = (c: Context<AppEnv>) =>
  c.json(apiError("discord_post_failed", "Couldn't post in the announce channel. Check the bot's permissions."), 502);

export async function createRaidHandler(c: Context<AppEnv>, discord: DiscordApi) {
  const member = c.get("member");
  if ((await liveLeader(discord, c.env.DB, member)) !== true) return forbidden(c); // checked live, every time

  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return c.json(apiError("invalid_body", "Body must be a JSON object."), 400);

  const { startSlot, endSlot } = body;
  if (!isInt(startSlot) || !isInt(endSlot)) {
    return c.json(apiError("invalid_body", "`startSlot` and `endSlot` must be integers."), 400);
  }
  if (endSlot <= startSlot) return c.json(apiError("invalid_range", "`endSlot` must be after `startSlot`."), 400);
  if (endSlot - startSlot > MAX_RAID_SLOTS) {
    return c.json(apiError("range_too_large", `A raid can be at most ${MAX_RAID_SLOTS} hours.`), 400);
  }
  const title = optText(body.title);
  const dutyName = optText(body.dutyName);
  if (title === "invalid" || dutyName === "invalid") {
    return c.json(apiError("invalid_body", `\`title\` and \`dutyName\` must be strings of at most ${MAX_TEXT} characters.`), 400);
  }
  if (body.dutyId !== undefined && body.dutyId !== null && !isInt(body.dutyId)) {
    return c.json(apiError("invalid_body", "`dutyId` must be an integer."), 400);
  }
  const dutyId = (body.dutyId ?? null) as number | null;

  // A confirmed raid already covering part of this time blocks a new one (cancelled raids do not).
  // Checked before anything is posted, so a rejected request sends nothing.
  const clash = (await listRaidsOverlapping(c.env.DB, member.groupId, startSlot, endSlot)).find((r) => r.status === "confirmed");
  if (clash) {
    return c.json(apiError("raid_overlaps", `This overlaps a confirmed raid (id ${clash.id}). Cancel it first.`), 409);
  }

  const members = await listMembers(c.env.DB, member.groupId);
  let result;
  try {
    result = await notifyRaid(discord, c.env.DB, member.group, members, formatRaid({ startSlot, endSlot, title, dutyName }));
  } catch (e) {
    if (e instanceof DiscordError) return postFailed(c); // channel post failed: nothing saved
    throw e;
  }

  // Saved only after the channel post succeeded.
  const raid = await insertRaid(c.env.DB, {
    groupId: member.groupId,
    startSlot,
    endSlot,
    title,
    dutyId,
    dutyName,
    messageId: result.messageId,
    createdBy: member.id,
  });
  return c.json({ raid, dmFailed: result.dmFailed });
}

export async function cancelRaidHandler(c: Context<AppEnv>, discord: DiscordApi) {
  const member = c.get("member");
  if ((await liveLeader(discord, c.env.DB, member)) !== true) return forbidden(c);

  const idStr = c.req.param("id") ?? "";
  const raid = /^\d+$/.test(idStr) ? await getRaid(c.env.DB, member.groupId, Number(idStr)) : null;
  if (!raid) return c.json(apiError("not_found", "No such raid."), 404);
  if (raid.status === "cancelled") return c.json(apiError("already_cancelled", "This raid is already cancelled."), 409);

  const members = await listMembers(c.env.DB, member.groupId);
  let result;
  try {
    result = await notifyRaid(discord, c.env.DB, member.group, members, formatRaid(raid, "cancelled"), {
      messageId: raid.discordMessageId,
    });
  } catch (e) {
    if (e instanceof DiscordError) return postFailed(c);
    throw e;
  }

  const cancelled = await markCancelled(c.env.DB, member.groupId, raid.id);
  if (!cancelled) return c.json(apiError("already_cancelled", "This raid is already cancelled."), 409);
  return c.json({ raid: cancelled, dmFailed: result.dmFailed });
}



/**
 * POST /api/raids/:id/remind: a fresh reminder post and DMs for a confirmed raid that hasn't ended.
 * Same audience rules as confirm (announcePost, each member's own settings). The original message and the
 * stored raid are left alone.
 */
export async function remindRaidHandler(c: Context<AppEnv>, discord: DiscordApi) {
  const member = c.get("member");
  if ((await liveLeader(discord, c.env.DB, member)) !== true) return forbidden(c);

  const idStr = c.req.param("id") ?? "";
  const raid = /^\d+$/.test(idStr) ? await getRaid(c.env.DB, member.groupId, Number(idStr)) : null;
  if (!raid) return c.json(apiError("not_found", "No such raid."), 404);
  if (raid.status === "cancelled") return c.json(apiError("raid_cancelled", "This raid is cancelled."), 409);
  const nowSlot = Math.floor(Date.now() / 3_600_000);
  if (raid.endSlot <= nowSlot) return c.json(apiError("raid_over", "This raid has already ended."), 409);

  const members = await listMembers(c.env.DB, member.groupId);
  let result;
  try {
    result = await notifyRaid(discord, c.env.DB, member.group, members, formatRaid(raid, "reminder"));
  } catch (e) {
    if (e instanceof DiscordError) return postFailed(c);
    throw e;
  }
  const { discordMessageId: _id, groupId: _g, ...summary } = raid;
  return c.json({ raid: summary, dmFailed: result.dmFailed });
}
