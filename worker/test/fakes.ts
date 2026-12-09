import type { DiscordApi } from "../src/discord/rest";
import { DiscordError } from "../src/discord/rest";
import type { DiscordOAuth } from "../src/discord/oauth";
import { createSession } from "../src/db/sessions";
import { generateKey } from "../src/lib/keys";

export type FakeOpts = {
  /** roles per user id; null = user is not in the guild. Unlisted users have no roles. */
  roles?: Record<string, string[] | null>;
  failDmFor?: Set<string>;
  failChannel?: boolean;
  /** Profile data for getMemberInfo, per user id. Unlisted users have only their id as username. */
  profiles?: Record<string, { nick?: string | null; username?: string; globalName?: string | null }>;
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
    profiles: o.profiles ?? {},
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
    async getMemberInfo(guildId, userId) {
      rec("getMemberInfo", guildId, userId);
      const roles = userId in opts.roles ? opts.roles[userId] : [];
      if (roles === null) return null;
      const p = opts.profiles[userId] ?? {};
      return { roles, nick: p.nick ?? null, username: p.username ?? userId, globalName: p.globalName ?? null };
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

const staticOfToken = new Map<string, number>();

/** Run /setup (once per guild) and /register through the app, then sign the member in; returns a session token. */
export async function registerKey(
  app: { fetch: (r: Request, env: any) => Response | Promise<Response> },
  env: unknown,
  guildId: string,
  userId: string,
  name = userId,
): Promise<string> {
  const send = async (body: unknown) => (await app.fetch(signedInteraction(body), env)).json() as Promise<any>;
  await send(slash("setup", { guildId, userId: "admin-setup", permissions: MANAGE_GUILD, options: { channel: "chan", leader_role: "leaderRole" } }));
  await send(slash("register", { guildId, userId, nick: name }));
  const db = (env as any).DB as D1Database;
  const g = await db.prepare("SELECT id FROM groups WHERE guild_id = ?").bind(guildId).first<{ id: number }>();
  const token = generateKey();
  await createSession(db, token, { discordUserId: userId, displayName: name, guildsJson: "[]" }, Date.now());
  staticOfToken.set(token, g!.id);
  return token;
}

/** Headers for a token from registerKey: the bearer token plus the static it was made for. */
export function authHeaders(token: string): Record<string, string> {
  const id = staticOfToken.get(token);
  return { Authorization: `Bearer ${token}`, ...(id !== undefined ? { "X-Static": String(id) } : {}) };
}

export type FakeOAuthOpts = {
  user?: { id: string; username: string; globalName: string | null };
  guilds?: { id: string; name: string }[];
  failExchange?: boolean;
  failUser?: boolean;
  failGuilds?: boolean;
  failRevoke?: boolean;
};

export type FakeOAuth = DiscordOAuth & {
  calls: { fn: string; args: unknown[] }[];
  opts: Required<FakeOAuthOpts>;
  count(fn: string): number;
};

/** Stands in for Discord's OAuth2: every code is accepted unless failExchange is set. */
export function fakeOAuth(o: FakeOAuthOpts = {}): FakeOAuth {
  const opts: Required<FakeOAuthOpts> = {
    user: o.user ?? { id: "u1", username: "alexu", globalName: "Alex" },
    guilds: o.guilds ?? [],
    failExchange: o.failExchange ?? false,
    failUser: o.failUser ?? false,
    failGuilds: o.failGuilds ?? false,
    failRevoke: o.failRevoke ?? false,
  };
  const calls: FakeOAuth["calls"] = [];
  const rec = (fn: string, ...args: unknown[]) => calls.push({ fn, args });
  return {
    calls,
    opts,
    count: (fn) => calls.filter((c) => c.fn === fn).length,
    async exchangeCode(code, redirectUri) {
      rec("exchangeCode", code, redirectUri);
      if (opts.failExchange) throw new DiscordError(400);
      return { accessToken: "access-token-1" };
    },
    async getUser(accessToken) {
      rec("getUser", accessToken);
      if (opts.failUser) throw new DiscordError(401);
      return opts.user;
    },
    async getGuilds(accessToken) {
      rec("getGuilds", accessToken);
      if (opts.failGuilds) throw new DiscordError(401);
      return opts.guilds;
    },
    async revoke(accessToken) {
      rec("revoke", accessToken);
      if (opts.failRevoke) throw new DiscordError(400);
    },
  };
}
