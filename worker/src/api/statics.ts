import type { Context } from "hono";
import { getGroupById, listGroupsForUser } from "../db/groups";
import { getMember, upsertMemberWithKey } from "../db/members";
import type { Deps } from "../app";
import { canJoin } from "../lib/join";
import { generateKey, hashKey } from "../lib/keys";
import { apiError, type AppEnv } from "./auth";

type C = Context<AppEnv>;

function sessionGuildIds(guildsJson: string): Set<string> {
  try {
    const list = JSON.parse(guildsJson) as { id?: unknown }[];
    return new Set(list.filter((g) => typeof g?.id === "string").map((g) => g.id as string));
  } catch {
    return new Set();
  }
}

const label = (g: { id: number; name: string | null }) => g.name ?? `Static ${g.id}`;

/**
 * GET /api/statics: statics the caller can use. A group is listed when its server is in the list read at
 * sign-in (joinable), or when the caller is already a member (joined, even if the list is stale).
 */
export async function listStaticsHandler(c: C) {
  const session = c.get("session")!;
  const guildIds = sessionGuildIds(session.guildsJson);
  const rows = await listGroupsForUser(c.env.DB, session.discordUserId);
  const statics = rows
    .filter((g) => g.joined || guildIds.has(g.guildId))
    .map((g) => ({ groupId: g.id, name: label(g), joined: g.joined }));
  return c.json({ statics });
}

/** POST /api/statics/:groupId/join: registers the caller in a static they are in the Discord server of. */
export async function joinStaticHandler(c: C, deps: Deps) {
  const session = c.get("session")!;
  const idStr = c.req.param("groupId") ?? "";
  const group = /^\d+$/.test(idStr) && Number.isSafeInteger(Number(idStr)) ? await getGroupById(c.env.DB, Number(idStr)) : null;
  if (!group) return c.json(apiError("not_found", "No such static."), 404);

  const existing = await getMember(c.env.DB, group.id, session.discordUserId);
  if (existing) return c.json({ groupId: group.id, name: label(group), joined: true }); // nothing to write

  const notInServer = () => c.json(apiError("not_in_server", "You are not in this static's Discord server."), 403);
  if (!sessionGuildIds(session.guildsJson).has(group.guildId)) return notInServer();

  // Re-check live: the list from sign-in can be up to a session old.
  const info = await deps.discord.getMemberInfo(group.guildId, session.discordUserId);
  if (!info) return notInServer();

  if (!canJoin(group, info.roles).ok) {
    return c.json(apiError("missing_role", "This static needs a role you don't have. Ask a leader for the raider role."), 403);
  }

  // A key hash is required by the table; nobody ever sees this key, and no key is accepted for sign-in.
  await upsertMemberWithKey(
    c.env.DB, group.id, session.discordUserId,
    info.nick ?? info.globalName ?? info.username,
    await hashKey(generateKey()),
  );
  return c.json({ groupId: group.id, name: label(group), joined: true });
}
