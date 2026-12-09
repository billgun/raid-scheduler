import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { createApp } from "../src/app";
import { hashKey } from "../src/lib/keys";
import { allowAll, fakeDiscord, fakeOAuth, MANAGE_GUILD, signedInteraction, slash, type FakeOAuthOpts } from "./fakes";

const T0 = 1_800_000_000_000; // fixed "now" in unix ms
const MIN = 60_000;
const CODE_RE = /([2-9A-HJ-NP-Z]{4})-([2-9A-HJ-NP-Z]{4})/;

function world(oauthOpts?: FakeOAuthOpts) {
  let now = T0;
  const oauth = fakeOAuth(oauthOpts);
  const app = createApp({ discord: fakeDiscord(), verify: allowAll, oauth, now: () => now });
  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    app.fetch(
      new Request(`https://worker.test${path}`, {
        method,
        headers: { "content-type": "application/json", ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
    );
  const start = async () => (await call("POST", "/auth/start")).json<{ loginId: string; url: string }>();
  /** start → open the login link → Discord approves → callback. Returns what a user would see. */
  const approve = async () => {
    const { loginId, url } = await start();
    const redirect = await call("GET", new URL(url).pathname);
    const state = new URL(redirect.headers.get("location")!).searchParams.get("state")!;
    const cb = await call("GET", `/auth/callback?code=discord-code&state=${state}`);
    const html = await cb.text();
    const m = CODE_RE.exec(html);
    return { loginId, state, cb, html, code: m ? m[0] : null };
  };
  const exchange = (loginId: string, code: string) => call("POST", "/auth/exchange", { loginId, code });
  return { app, oauth, call, start, approve, exchange, advance: (ms: number) => { now += ms; } };
}

describe("POST /auth/start", () => {
  it("returns a login id and a link on this Worker", async () => {
    const w = world();
    const res = await w.call("POST", "/auth/start");
    expect(res.status).toBe(200);
    const out = await res.json<any>();
    expect(out.loginId).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(out.url).toBe(`https://worker.test/auth/login/${out.loginId}`);
  });

  it("caps pending logins at 200 with 429", async () => {
    const w = world();
    for (let i = 0; i < 200; i++) {
      await env.DB.prepare("INSERT INTO logins (id, state, status, created_at, expires_at) VALUES (?, ?, 'pending', ?, ?)")
        .bind(`cap-${i}`, `cap-state-${i}`, T0, T0 + 5 * MIN).run();
    }
    try {
      const res = await w.call("POST", "/auth/start");
      expect(res.status).toBe(429);
      expect((await res.json<any>()).error).toBe("too_many_logins");
    } finally {
      await env.DB.prepare("DELETE FROM logins WHERE id LIKE 'cap-%'").run();
    }
  });

  it("one client cannot hold more than 5 pending logins, and others are unaffected", async () => {
    const w = world();
    const as = (ip: string) =>
      w.app.fetch(new Request("https://worker.test/auth/start", { method: "POST", headers: { "CF-Connecting-IP": ip } }), env);
    try {
      for (let i = 0; i < 5; i++) expect((await as("198.51.100.7")).status, String(i)).toBe(200);
      const res = await as("198.51.100.7");
      expect(res.status).toBe(429);
      expect((await res.json<any>()).error).toBe("too_many_logins");
      expect((await as("198.51.100.8")).status).toBe(200);
    } finally {
      await env.DB.prepare("DELETE FROM logins WHERE client_hash IS NOT NULL").run();
    }
  });

  it("prunes expired logins and sessions", async () => {
    const w = world();
    await env.DB.prepare("INSERT INTO logins (id, state, status, created_at, expires_at) VALUES ('old-l', 'old-s', 'pending', ?, ?)").bind(T0 - 20 * MIN, T0 - 10 * MIN).run();
    await env.DB.prepare("INSERT INTO sessions (token_hash, discord_user_id, display_name, guilds_json, created_at, last_used_at, expires_at) VALUES ('old-h', 'u', 'n', '[]', ?, ?, ?)").bind(T0 - 40 * 86400_000, T0 - 40 * 86400_000, T0 - 10 * MIN).run();
    await w.call("POST", "/auth/start");
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM logins WHERE id = 'old-l'").first<{ n: number }>()).toEqual({ n: 0 });
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions WHERE token_hash = 'old-h'").first<{ n: number }>()).toEqual({ n: 0 });
  });
});

describe("GET /auth/login/:id", () => {
  it("redirects a pending login to Discord's consent screen with scope, state and redirect_uri", async () => {
    const w = world();
    const { url } = await w.start();
    const res = await w.call("GET", new URL(url).pathname);
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe("https://discord.com/oauth2/authorize");
    expect(loc.searchParams.get("response_type")).toBe("code");
    expect(loc.searchParams.get("client_id")).toBe("test-app-id");
    expect(loc.searchParams.get("scope")).toBe("identify guilds");
    expect(loc.searchParams.get("redirect_uri")).toBe("https://worker.test/auth/callback");
    expect(loc.searchParams.get("prompt")).toBe("consent");
    expect(loc.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("an unknown or expired link shows the error page", async () => {
    const w = world();
    expect((await w.call("GET", "/auth/login/nope")).status).toBe(404);
    const { url } = await w.start();
    w.advance(10 * MIN);
    const res = await w.call("GET", new URL(url).pathname);
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("not valid or has expired");
  });
});

describe("GET /auth/callback", () => {
  it("shows the code, with the warning and safe page headers, and never the access token", async () => {
    const w = world();
    const a = await w.approve();
    expect(a.cb.status).toBe(200);
    expect(a.code).not.toBeNull();
    expect(a.html).toContain("Never share it");
    expect(a.html).not.toContain("access-token-1");
    expect(a.cb.headers.get("content-type")).toContain("text/html");
    expect(a.cb.headers.get("cache-control")).toBe("no-store");
    expect(a.cb.headers.get("referrer-policy")).toBe("no-referrer");
    expect(a.cb.headers.get("content-security-policy")).toBe("default-src 'none'; style-src 'unsafe-inline'");
    expect(w.oauth.count("revoke")).toBe(1);
    expect(w.oauth.calls.find((c) => c.fn === "exchangeCode")!.args).toEqual(["discord-code", "https://worker.test/auth/callback"]);
  });

  it("a second callback with the same state shows the error page and uses Discord no more", async () => {
    const w = world();
    const a = await w.approve();
    const again = await w.call("GET", `/auth/callback?code=x&state=${a.state}`);
    expect(again.status).toBe(400);
    expect(await again.text()).not.toMatch(CODE_RE);
    expect(w.oauth.count("exchangeCode")).toBe(1);
    // the first code still works
    expect((await w.exchange(a.loginId, a.code!)).status).toBe(200);
  });

  it("an unknown, missing or expired state shows the error page and calls Discord not at all", async () => {
    const w = world();
    expect((await w.call("GET", "/auth/callback?code=x&state=nope")).status).toBe(400);
    expect((await w.call("GET", "/auth/callback")).status).toBe(400);
    const { url } = await w.start();
    const state = new URL((await w.call("GET", new URL(url).pathname)).headers.get("location")!).searchParams.get("state")!;
    w.advance(10 * MIN);
    expect((await w.call("GET", `/auth/callback?code=x&state=${state}`)).status).toBe(400);
    expect(w.oauth.count("exchangeCode")).toBe(0);
  });

  it("Discord's access_denied marks the login dead", async () => {
    const w = world();
    const { loginId, url } = await w.start();
    const state = new URL((await w.call("GET", new URL(url).pathname)).headers.get("location")!).searchParams.get("state")!;
    const res = await w.call("GET", `/auth/callback?error=access_denied&state=${state}`);
    expect(await res.text()).toContain("cancelled");
    expect((await w.exchange(loginId, "ABCD-2345")).status).toBe(410);
    expect(w.oauth.count("exchangeCode")).toBe(0);
  });

  it("a Discord failure shows a generic error and kills the login", async () => {
    const w = world({ failExchange: true });
    const a = await w.approve();
    expect(a.cb.status).toBe(502);
    expect(a.code).toBeNull();
    expect((await w.exchange(a.loginId, "ABCD-2345")).status).toBe(410);
  });

  it("revokes the access token even when reading the server list fails", async () => {
    const w = world({ failGuilds: true });
    const a = await w.approve();
    expect(a.code).toBeNull();
    expect(w.oauth.count("revoke")).toBe(1);
  });

  it("names only groups that exist and creates none", async () => {
    const w = world({ guilds: [{ id: "g-named", name: "Static <b>Named</b>" }, { id: "g-nogroup", name: "Nope" }] });
    await w.app.fetch(signedInteraction(slash("setup", { guildId: "g-named", permissions: MANAGE_GUILD, options: { channel: "c", leader_role: "r" } })), env);
    await w.approve();
    const named = await env.DB.prepare("SELECT name FROM groups WHERE guild_id = 'g-named'").first<{ name: string }>();
    expect(named!.name).toBe("Static <b>Named</b>");
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM groups WHERE guild_id = 'g-nogroup'").first<{ n: number }>()).toEqual({ n: 0 });
  });

  it("escapes anything it prints", async () => {
    const w = world({ user: { id: "u9", username: "<script>x</script>", globalName: null } });
    const a = await w.approve();
    expect(a.html).not.toContain("<script>");
  });
});

describe("POST /auth/exchange", () => {
  it("returns a working session token and the display name", async () => {
    const w = world();
    const a = await w.approve();
    const res = await w.exchange(a.loginId, a.code!);
    expect(res.status).toBe(200);
    const out = await res.json<any>();
    expect(out.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(out.displayName).toBe("Alex");
    const row = await env.DB.prepare("SELECT discord_user_id, expires_at FROM sessions WHERE token_hash = ?").bind(await hashKey(out.token)).first<any>();
    expect(row.discord_user_id).toBe("u1");
    expect(row.expires_at).toBe(T0 + 30 * 86400_000);
  });

  it("accepts the code in lower case, without the dash and with spaces", async () => {
    const w = world();
    const a = await w.approve();
    const typed = a.code!.toLowerCase().replace("-", " ");
    expect((await w.exchange(a.loginId, typed)).status).toBe(200);
  });

  it("works once: a second exchange is 410", async () => {
    const w = world();
    const a = await w.approve();
    expect((await w.exchange(a.loginId, a.code!)).status).toBe(200);
    expect((await w.exchange(a.loginId, a.code!)).status).toBe(410);
  });

  it("a wrong code is 400 invalid_code; the 5th wrong one kills the login even for the right code", async () => {
    const w = world();
    const before = await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions").first<{ n: number }>();
    const a = await w.approve();
    for (let i = 0; i < 4; i++) {
      const res = await w.exchange(a.loginId, "ZZZZ-ZZZZ");
      expect(res.status).toBe(400);
      expect((await res.json<any>()).error).toBe("invalid_code");
    }
    expect((await w.exchange(a.loginId, "ZZZZ-ZZZZ")).status).toBe(410);
    expect((await w.exchange(a.loginId, a.code!)).status).toBe(410);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions").first<{ n: number }>()).toEqual(before); // no session was created
  });

  it("the right code still works after four wrong ones", async () => {
    const w = world();
    const a = await w.approve();
    for (let i = 0; i < 4; i++) await w.exchange(a.loginId, "ZZZZ-ZZZZ");
    expect((await w.exchange(a.loginId, a.code!)).status).toBe(200);
  });

  it("a login that was never approved, is unknown or has expired is 410", async () => {
    const w = world();
    const { loginId } = await w.start();
    expect((await w.exchange(loginId, "ABCD-2345")).status).toBe(410);
    expect((await w.exchange("nope", "ABCD-2345")).status).toBe(410);
    const a = await w.approve();
    w.advance(10 * MIN);
    expect((await w.exchange(a.loginId, a.code!)).status).toBe(410);
  });

  it("a malformed body is 400 invalid_body", async () => {
    const w = world();
    for (const bad of [{}, { loginId: "x" }, { code: "x" }, { loginId: 1, code: 2 }, [], "x"]) {
      const res = await w.call("POST", "/auth/exchange", bad);
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect((await res.json<any>()).error).toBe("invalid_body");
    }
  });

  it("stores only hashes: the code, the token and the access token appear in no row", async () => {
    const w = world();
    const a = await w.approve();
    const token = (await (await w.exchange(a.loginId, a.code!)).json<any>()).token as string;
    const dump = JSON.stringify([
      ...(await env.DB.prepare("SELECT * FROM logins WHERE id = ?").bind(a.loginId).all()).results,
      ...(await env.DB.prepare("SELECT * FROM sessions WHERE token_hash = ?").bind(await hashKey(token)).all()).results,
    ]);
    expect(dump).not.toContain(token);
    expect(dump).not.toContain(a.code!.replace("-", ""));
    expect(dump).not.toContain(a.code!);
    expect(dump).not.toContain("access-token-1");
  });
});

describe("sign-out", () => {
  const login = async (w: ReturnType<typeof world>) => {
    const a = await w.approve();
    return (await (await w.exchange(a.loginId, a.code!)).json<any>()).token as string;
  };
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  it("POST /auth/signout removes that session only", async () => {
    const w = world();
    const t1 = await login(w);
    const t2 = await login(w);
    expect((await w.call("POST", "/auth/signout", undefined, bearer(t1))).status).toBe(200);
    expect((await w.call("POST", "/auth/signout", undefined, bearer(t1))).status).toBe(401);
    expect((await w.call("POST", "/auth/signout", undefined, bearer(t2))).status).toBe(200);
  });

  it("POST /auth/signout-all removes every session of that user and leaves other users alone", async () => {
    const w = world({ user: { id: "u-signout-all", username: "ann", globalName: "Ann" } });
    const a1 = await login(w);
    const a2 = await login(w);
    w.oauth.opts.user = { id: "u-signout-other", username: "bo", globalName: "Bo" };
    const b = await login(w);

    const res = await w.call("POST", "/auth/signout-all", undefined, bearer(a1));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, signedOut: 2 });
    expect((await w.call("POST", "/auth/signout", undefined, bearer(a2))).status).toBe(401);
    expect((await w.call("POST", "/auth/signout", undefined, bearer(a1))).status).toBe(401);
    expect((await w.call("POST", "/auth/signout", undefined, bearer(b))).status).toBe(200);
  });

  it("sign-out needs a known session", async () => {
    const w = world();
    expect((await w.call("POST", "/auth/signout")).status).toBe(401);
    expect((await w.call("POST", "/auth/signout-all", undefined, bearer("x".repeat(43)))).status).toBe(401);
  });
});

describe("without an OAuth client", () => {
  it("the callback fails closed", async () => {
    const app = createApp({ discord: fakeDiscord(), verify: allowAll, now: () => T0 });
    const call = (path: string, method = "GET") => app.fetch(new Request(`https://worker.test${path}`, { method }), env);
    const { url } = await (await call("/auth/start", "POST")).json<{ url: string }>();
    const state = new URL((await call(new URL(url).pathname)).headers.get("location")!).searchParams.get("state")!;
    const res = await call(`/auth/callback?code=x&state=${state}`);
    expect(res.status).toBe(503);
  });
});
