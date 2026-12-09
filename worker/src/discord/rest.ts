const BASE = "https://discord.com/api/v10";

export class DiscordError extends Error {
  constructor(public status: number, public code?: number) {
    super(`Discord API error ${status}${code ? ` (code ${code})` : ""}`);
    this.name = "DiscordError";
  }
}

export interface DiscordApi {
  /** Role IDs of the guild member, or null if they are not in the guild. */
  getMemberRoles(guildId: string, userId: string): Promise<string[] | null>;
  /** Roles and names of a guild member, or null if they are not in the guild. */
  getMemberInfo(
    guildId: string,
    userId: string,
  ): Promise<{ roles: string[]; nick: string | null; username: string; globalName: string | null } | null>;
  createMessage(
    channelId: string,
    body: { content: string; allowed_mentions: { users: string[] } },
  ): Promise<{ id: string }>;
  editMessage(channelId: string, messageId: string, content: string): Promise<void>;
  createDmChannel(userId: string): Promise<string>;
}

export function makeDiscordApi(token: string): DiscordApi {
  async function call(method: string, path: string, body?: unknown): Promise<Response> {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bot ${token}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { code?: number };
      throw new DiscordError(res.status, j.code);
    }
    return res;
  }

  return {
    async getMemberRoles(guildId, userId) {
      try {
        const res = await call("GET", `/guilds/${guildId}/members/${userId}`);
        return ((await res.json()) as { roles: string[] }).roles;
      } catch (e) {
        if (e instanceof DiscordError && e.status === 404) return null;
        throw e;
      }
    },
    async getMemberInfo(guildId, userId) {
      try {
        const res = await call("GET", `/guilds/${guildId}/members/${userId}`);
        const m = (await res.json()) as {
          roles: string[]; nick?: string | null; user?: { username?: string; global_name?: string | null };
        };
        return {
          roles: m.roles,
          nick: m.nick ?? null,
          username: m.user?.username ?? userId,
          globalName: m.user?.global_name ?? null,
        };
      } catch (e) {
        if (e instanceof DiscordError && e.status === 404) return null;
        throw e;
      }
    },
    async createMessage(channelId, body) {
      const res = await call("POST", `/channels/${channelId}/messages`, body);
      return (await res.json()) as { id: string };
    },
    async editMessage(channelId, messageId, content) {
      await call("PATCH", `/channels/${channelId}/messages/${messageId}`, {
        content,
        allowed_mentions: { users: [] },
      });
    },
    async createDmChannel(userId) {
      const res = await call("POST", "/users/@me/channels", { recipient_id: userId });
      return ((await res.json()) as { id: string }).id;
    },
  };
}
