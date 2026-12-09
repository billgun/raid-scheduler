import type { Group } from "../db/groups";
import { getGroupByGuild, setAnnouncePost, upsertGroup } from "../db/groups";
import {
  deleteMember,
  getMember,
  setNotify,
  touchDisplayName,
  upsertMemberWithKey,
  type Member,
} from "../db/members";
import { canJoin } from "../lib/join";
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
    const raiderRole = ctx.opts.raider_role;
    const anyMember = ctx.opts.any_member === "on";
    if (raiderRole && anyMember) return "Choose either raider_role or any_member, not both.";
    const group = await upsertGroup(
      ctx.db, ctx.guildId, channel, role,
      raiderRole ? { roleId: raiderRole } : anyMember ? { roleId: null } : undefined,
    );
    const who = group.raiderRoleId
      ? `Only members with <@&${group.raiderRoleId}> can /register.`
      : "Everyone in the server can run /register.";
    return `Raid Scheduler is set up. Raids will be announced in <#${channel}>. Leaders are members with <@&${role}>. ${who}`;
  },

  async register(ctx) {
    if (!ctx.group) return "This server isn't set up yet. Please ask an admin to run /setup first.";
    const gate = canJoin(ctx.group, ctx.roles);
    if (!gate.ok) return `You need the <@&${gate.roleId}> role to join this static.`;
    if (ctx.member) return "You're already registered. In game, open the Raid Scheduler plugin and sign in with Discord.";
    // The table requires a key hash; nobody ever sees this key and no key is accepted for sign-in any more.
    await upsertMemberWithKey(ctx.db, ctx.group.id, ctx.userId, ctx.displayName, await hashKey(generateKey()));
    return "You're registered in this static. In game, open the Raid Scheduler plugin and sign in with Discord.";
  },

  async notify(ctx) {
    if (!ctx.member) return "You're not registered yet. Run /register first.";
    const channel = parseOnOff(ctx.opts.channel);
    const dm = parseOnOff(ctx.opts.dm);
    if (channel !== undefined || dm !== undefined) {
      await setNotify(ctx.db, ctx.member.id, { channel, dm });
    }
    // Show the values that are now in effect.
    const nowChannel = channel ?? ctx.member.notifyChannel;
    const nowDm = dm ?? ctx.member.notifyDm;
    const state = (b: boolean) => (b ? "on" : "off");
    return `Your notifications: channel mention ${state(nowChannel)}, DM ${state(nowDm)}.`;
  },

  async announce(ctx) {
    if (!ctx.group) return "This server isn't set up yet. Please ask an admin to run /setup first.";
    // The interaction's own role list is authoritative at this moment.
    if (!ctx.roles.includes(ctx.group.leaderRoleId)) return "Only leaders can change this.";
    const post = parseOnOff(ctx.opts.post);
    if (post === undefined) return "Please choose post:on or post:off.";
    await setAnnouncePost(ctx.db, ctx.group.id, post);
    return post
      ? "Raids will be posted in the announce channel."
      : "Channel posts are off. Confirm and cancel will send DMs only.";
  },

  async remove(ctx) {
    if (!ctx.group) return "This server isn't set up yet. Please ask an admin to run /setup first.";
    if (!ctx.roles.includes(ctx.group.leaderRoleId)) return "Only leaders can remove members.";
    const target = ctx.opts.member;
    if (!target) return "Please choose a member to remove.";
    if (target === ctx.userId) return "To leave, run /unregister.";
    if (!(await getMember(ctx.db, ctx.group.id, target))) return "That person isn't registered.";
    await deleteMember(ctx.db, ctx.group.id, target);
    return `Removed <@${target}>. Their availability is deleted.`;
  },

  async unregister(ctx) {
    if (!ctx.group || !ctx.member) return "You're not registered. Run /register first.";
    await deleteMember(ctx.db, ctx.group.id, ctx.userId);
    return "You're unregistered and your availability has been deleted. Run /register to join again.";
  },
};

/** Boolean options come in as the string choices "on" / "off". */
function parseOnOff(v: string | undefined): boolean | undefined {
  if (v === "on") return true;
  if (v === "off") return false;
  return undefined;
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
