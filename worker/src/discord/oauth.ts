import { DiscordError } from "./rest";

const API = "https://discord.com/api";

/** What the Worker needs from Discord's OAuth2 for sign-in. Scopes used: identify and guilds. */
export interface DiscordOAuth {
  exchangeCode(code: string, redirectUri: string): Promise<{ accessToken: string }>;
  getUser(accessToken: string): Promise<{ id: string; username: string; globalName: string | null }>;
  getGuilds(accessToken: string): Promise<{ id: string; name: string }[]>;
  /** Ends the user's grant. Revoking any token revokes all tokens of that authorization. */
  revoke(accessToken: string): Promise<void>;
}

const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const bad = () => new DiscordError(502); // Discord answered 2xx with something we cannot use

/**
 * The client secret is only ever sent in the form body of Discord's token and revoke calls. Errors carry the
 * HTTP status only, never request or response bodies. The refresh token Discord returns is dropped.
 */
export function makeDiscordOAuth(
  clientId: string,
  clientSecret: string,
  fetchFn: typeof fetch = (input, init) => fetch(input, init),
): DiscordOAuth {
  async function post(path: string, fields: Record<string, string>): Promise<Response> {
    const res = await fetchFn(`${API}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...fields }),
    });
    if (!res.ok) throw new DiscordError(res.status);
    return res;
  }

  async function getJson(path: string, accessToken: string): Promise<unknown> {
    const res = await fetchFn(`${API}/v10${path}`, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!res.ok) throw new DiscordError(res.status);
    return res.json().catch(() => {
      throw bad();
    });
  }

  return {
    async exchangeCode(code, redirectUri) {
      const res = await post("/oauth2/token", { grant_type: "authorization_code", code, redirect_uri: redirectUri });
      const body = (await res.json().catch(() => null)) as { access_token?: unknown } | null;
      if (!body || !isStr(body.access_token)) throw bad();
      return { accessToken: body.access_token };
    },

    async getUser(accessToken) {
      const u = (await getJson("/users/@me", accessToken)) as { id?: unknown; username?: unknown; global_name?: unknown } | null;
      if (!u || !isStr(u.id) || !isStr(u.username)) throw bad();
      return { id: u.id, username: u.username, globalName: isStr(u.global_name) ? u.global_name : null };
    },

    async getGuilds(accessToken) {
      const list = await getJson("/users/@me/guilds?limit=200", accessToken);
      if (!Array.isArray(list)) throw bad();
      return list.map((g: { id?: unknown; name?: unknown }) => {
        if (!g || !isStr(g.id) || typeof g.name !== "string") throw bad();
        return { id: g.id, name: g.name };
      });
    },

    async revoke(accessToken) {
      await post("/oauth2/token/revoke", { token: accessToken, token_type_hint: "access_token" });
    },
  };
}
