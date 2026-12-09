import type { DiscordApi } from "../src/discord/rest";
import { DiscordError } from "../src/discord/rest";

export type FakeOpts = {
  /** roles per user id; null = user is not in the guild. Unlisted users have no roles. */
  roles?: Record<string, string[] | null>;
  failDmFor?: Set<string>;
  failChannel?: boolean;
};

export type FakeDiscord = DiscordApi & {
  calls: { fn: string; args: unknown[] }[];
  opts: Required<FakeOpts>;
  count(fn: string): number;
};

export function fakeDiscord(o: FakeOpts = {}): FakeDiscord {
  const opts: Required<FakeOpts> = {
    roles: o.roles ?? {},
    failDmFor: o.failDmFor ?? new Set(),
    failChannel: o.failChannel ?? false,
  };
  const calls: FakeDiscord["calls"] = [];
  let msgSeq = 0;
  const rec = (fn: string, ...args: unknown[]) => calls.push({ fn, args });
  return {
    calls,
    opts,
    count: (fn) => calls.filter((c) => c.fn === fn).length,
    async getMemberRoles(guildId, userId) {
      rec("getMemberRoles", guildId, userId);
      return userId in opts.roles ? opts.roles[userId] : [];
    },
    async createMessage(channelId, body) {
      rec("createMessage", channelId, body);
      if (channelId.startsWith("dm-")) {
        const user = channelId.slice(3);
        if (opts.failDmFor.has(user)) throw new DiscordError(403, 50007);
      } else if (opts.failChannel) {
        throw new DiscordError(403, 50013);
      }
      return { id: `msg${++msgSeq}` };
    },
    async editMessage(channelId, messageId, content) {
      rec("editMessage", channelId, messageId, content);
    },
    async createDmChannel(userId) {
      rec("createDmChannel", userId);
      return `dm-${userId}`;
    },
  };
}

export const allowAll = async () => true;

export function signedInteraction(body: unknown, origin = "https://worker.test"): Request {
  return new Request(`${origin}/interactions`, {
    method: "POST",
    headers: { "x-signature-ed25519": "sig", "x-signature-timestamp": "ts", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

export type SlashOpts = {
  guildId?: string;
  userId?: string;
  username?: string;
  globalName?: string | null;
  nick?: string | null;
  roles?: string[];
  permissions?: string;
  options?: Record<string, string>;
};

/** Build an application-command interaction body. */
export function slash(name: string, o: SlashOpts = {}) {
  return {
    type: 2,
    guild_id: o.guildId ?? "g1",
    member: {
      user: { id: o.userId ?? "u1", username: o.username ?? "alexu", global_name: o.globalName ?? null },
      nick: o.nick ?? null,
      roles: o.roles ?? [],
      permissions: o.permissions ?? "0",
    },
    data: {
      name,
      options: Object.entries(o.options ?? {}).map(([k, v]) => ({ name: k, value: v })),
    },
  };
}

export const MANAGE_GUILD = "32"; // 0x20

/** Run /setup (once per guild) and /register through the app; returns the member's key. */
export async function registerKey(
  app: { fetch: (r: Request, env: any) => Response | Promise<Response> },
  env: unknown,
  guildId: string,
  userId: string,
  name = userId,
): Promise<string> {
  const send = async (body: unknown) => (await app.fetch(signedInteraction(body), env)).json() as Promise<any>;
  await send(slash("setup", { guildId, userId: "admin-setup", permissions: MANAGE_GUILD, options: { channel: "chan", leader_role: "leaderRole" } }));
  const r = await send(slash("register", { guildId, userId, nick: name }));
  return r.data.content.match(/`([A-Za-z0-9_-]{43})`/)[1];
}

