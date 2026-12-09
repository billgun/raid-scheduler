import type { Group } from "../db/groups";
import { getGroupByGuild, upsertGroup } from "../db/groups";
import { getMember, touchDisplayName, upsertMemberWithKey, type Member } from "../db/members";
import { generateKey, hashKey } from "../lib/keys";
import type { DiscordApi } from "./rest";

const MANAGE_GUILD = 0x20n;

export type Interaction = {
  type: number;
  guild_id?: string;
  member?: {
    user: { id: string; username: string; global_name?: string | null };
    nick?: string | null;
    roles: string[];
    permissions: string;
  };
  data?: { name: string; options?: { name: string; value: string | number | boolean }[] };
};

export type Ctx = {
  db: D1Database;
  discord: DiscordApi;
  origin: string;
  guildId: string;
  userId: string;
  displayName: string;
  roles: string[];
  permissions: bigint;
  opts: Record<string, string>;
  group: Group | null;
  /** The caller's membership, if registered. */
  member: Member | null;
};

type Handler = (ctx: Ctx) => Promise<string>;

/** Every reply is ephemeral (flags: 64) so keys and settings are only visible to the caller. */
export const reply = (content: string) => ({ type: 4, data: { content, flags: 64 } });

const handlers: Record<string, Handler> = {
  async setup(ctx) {
    if ((ctx.permissions & MANAGE_GUILD) === 0n) {
      return "You need the Manage Server permission to run /setup.";
    }
    const channel = ctx.opts.channel;
    const role = ctx.opts.leader_role;
    if (!channel || !role) return "Please give both a channel and a leader role.";
    await upsertGroup(ctx.db, ctx.guildId, channel, role);
    return `Raid Scheduler is set up. Raids will be announced in <#${channel}>. Leaders are members with <@&${role}>. Everyone can now run /register.`;
  },

  async register(ctx) {
    if (!ctx.group) return "This server isn't set up yet. Please ask an admin to run /setup first.";
    const key = generateKey();
    await upsertMemberWithKey(ctx.db, ctx.group.id, ctx.userId, ctx.displayName, await hashKey(key));
    return [
      "Your Raid Scheduler key (only you can see this message):",
      `Key: \`${key}\``,
      `Server URL: \`${ctx.origin}\``,
      "Paste both into /raidsched config in game. Running /register again replaces this key.",
    ].join("\n");
  },
};

export function registerHandler(name: string, h: Handler) {
  handlers[name] = h;
}

export async function handleCommand(
  deps: { db: D1Database; discord: DiscordApi; origin: string },
  body: Interaction,
) {
  const name = body.data?.name ?? "";
  const m = body.member;
  if (!body.guild_id || !m) return reply("Raid Scheduler commands only work inside a server.");

  const group = await getGroupByGuild(deps.db, body.guild_id);
  const member = group ? await getMember(deps.db, group.id, m.user.id) : null;
  const displayName = m.nick ?? m.user.global_name ?? m.user.username;

  // Spec: display name is refreshed on every slash command from a registered member.
  if (member && member.displayName !== displayName) await touchDisplayName(deps.db, member.id, displayName);

  const handler = handlers[name];
  if (!handler) return reply("Unknown command.");

  const opts: Record<string, string> = {};
  for (const o of body.data?.options ?? []) opts[o.name] = String(o.value);

  const content = await handler({
    ...deps,
    guildId: body.guild_id,
    userId: m.user.id,
    displayName,
    roles: m.roles,
    permissions: BigInt(m.permissions || "0"),
    opts,
    group,
    member,
  });
  return reply(content);
}
