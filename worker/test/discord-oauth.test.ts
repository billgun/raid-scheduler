import { describe, it, expect } from "vitest";
import { makeDiscordOAuth } from "../src/discord/oauth";
import { DiscordError } from "../src/discord/rest";

type Call = { url: string; method: string; headers: Record<string, string>; body: string | null };

function fakeFetch(respond: (c: Call) => Response) {
  const calls: Call[] = [];
  const fn = async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    const call = { url: String(input), method: init?.method ?? "GET", headers, body: init?.body ? String(init.body) : null };
    calls.push(call);
    return respond(call);
  };
  return { calls, fn: fn as typeof fetch };
}
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

describe("exchangeCode", () => {
  it("posts a form with the client credentials in the body and returns the access token", async () => {
    const f = fakeFetch(() => json({ access_token: "AT", token_type: "Bearer", expires_in: 604800, refresh_token: "RT", scope: "identify guilds" }));
    const oauth = makeDiscordOAuth("app1", "s3cret", f.fn);
    const out = await oauth.exchangeCode("the-code", "https://w.test/auth/callback");
    expect(out).toEqual({ accessToken: "AT" });

    const c = f.calls[0];
    expect(c.url).toBe("https://discord.com/api/oauth2/token");
    expect(c.method).toBe("POST");
    expect(c.headers["content-type"]).toContain("application/x-www-form-urlencoded");
    expect(c.headers["authorization"]).toBeUndefined();
    const form = new URLSearchParams(c.body!);
    expect(Object.fromEntries(form)).toEqual({
      client_id: "app1",
      client_secret: "s3cret",
      grant_type: "authorization_code",
      code: "the-code",
      redirect_uri: "https://w.test/auth/callback",
    });
  });

  it("never returns or keeps the refresh token", async () => {
    const f = fakeFetch(() => json({ access_token: "AT", refresh_token: "RT" }));
    const out = await makeDiscordOAuth("a", "b", f.fn).exchangeCode("c", "r");
    expect(JSON.stringify(out)).not.toContain("RT");
  });

  it("a rejected code throws DiscordError without the secret in the message", async () => {
    const f = fakeFetch(() => json({ error: "invalid_grant" }, 400));
    const p = makeDiscordOAuth("app1", "s3cret", f.fn).exchangeCode("bad", "r");
    await expect(p).rejects.toBeInstanceOf(DiscordError);
    await expect(p).rejects.not.toThrow(/s3cret/);
  });

  it("a response without an access token is an error", async () => {
    const f = fakeFetch(() => json({ token_type: "Bearer" }));
    await expect(makeDiscordOAuth("a", "b", f.fn).exchangeCode("c", "r")).rejects.toBeInstanceOf(DiscordError);
  });
});

describe("getUser and getGuilds", () => {
  it("getUser sends the bearer token and maps global_name", async () => {
    const f = fakeFetch(() => json({ id: "42", username: "alexu", global_name: "Alex", discriminator: "0" }));
    const u = await makeDiscordOAuth("a", "b", f.fn).getUser("AT");
    expect(u).toEqual({ id: "42", username: "alexu", globalName: "Alex" });
    expect(f.calls[0].url).toBe("https://discord.com/api/v10/users/@me");
    expect(f.calls[0].headers["authorization"]).toBe("Bearer AT");
  });

  it("getUser maps a missing global_name to null", async () => {
    const f = fakeFetch(() => json({ id: "42", username: "alexu" }));
    expect((await makeDiscordOAuth("a", "b", f.fn).getUser("AT")).globalName).toBeNull();
  });

  it("getGuilds returns only id and name, and asks for up to 200", async () => {
    const f = fakeFetch(() => json([{ id: "1", name: "Static A", owner: true, permissions: "8", icon: "x" }, { id: "2", name: "B" }]));
    const g = await makeDiscordOAuth("a", "b", f.fn).getGuilds("AT");
    expect(g).toEqual([{ id: "1", name: "Static A" }, { id: "2", name: "B" }]);
    expect(f.calls[0].url).toBe("https://discord.com/api/v10/users/@me/guilds?limit=200");
    expect(f.calls[0].headers["authorization"]).toBe("Bearer AT");
  });

  it("errors from Discord throw DiscordError", async () => {
    const f = fakeFetch(() => json({}, 401));
    const o = makeDiscordOAuth("a", "b", f.fn);
    await expect(o.getUser("x")).rejects.toBeInstanceOf(DiscordError);
    await expect(o.getGuilds("x")).rejects.toBeInstanceOf(DiscordError);
  });

  it("a body of the wrong shape is an error, not undefined fields", async () => {
    const o = makeDiscordOAuth("a", "b", fakeFetch(() => json({ nope: 1 })).fn);
    await expect(o.getUser("x")).rejects.toBeInstanceOf(DiscordError);
    const o2 = makeDiscordOAuth("a", "b", fakeFetch(() => json({ nope: 1 })).fn);
    await expect(o2.getGuilds("x")).rejects.toBeInstanceOf(DiscordError);
  });
});

describe("revoke", () => {
  it("posts the token with the client credentials", async () => {
    const f = fakeFetch(() => new Response(null, { status: 200 }));
    await makeDiscordOAuth("app1", "s3cret", f.fn).revoke("AT");
    const c = f.calls[0];
    expect(c.url).toBe("https://discord.com/api/oauth2/token/revoke");
    expect(c.method).toBe("POST");
    expect(Object.fromEntries(new URLSearchParams(c.body!))).toEqual({
      client_id: "app1",
      client_secret: "s3cret",
      token: "AT",
      token_type_hint: "access_token",
    });
  });

  it("an error from Discord throws DiscordError", async () => {
    const f = fakeFetch(() => json({}, 400));
    await expect(makeDiscordOAuth("a", "b", f.fn).revoke("AT")).rejects.toBeInstanceOf(DiscordError);
  });
});
