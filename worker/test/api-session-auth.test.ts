import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { createApp } from "../src/app";
import { hashKey } from "../src/lib/keys";
import { allowAll, fakeDiscord, signedInteraction, slash } from "./fakes";
import { api, makeSession, setupGroup } from "./session-helpers";

const DAY = 86_400_000;
const T0 = Date.now();

function world() {
  let now = T0;
  const discord = fakeDiscord();
  const app = createApp({ discord, verify: allowAll, now: () => now });
  return { app, discord, advance: (ms: number) => { now += ms; }, now: () => now };
}

async function joined(w: ReturnType<typeof world>, guildId: string, userId: string) {
  const groupId = await setupGroup(w.app, guildId);
  await w.app.fetch(signedInteraction(slash("register", { guildId, userId, nick: `Nick-${userId}` })), env);
  return groupId;
}

describe("session + X-Static authentication", () => {
  it("reaches an existing handler for a joined static as that member", async () => {
    const w = world();
    const gid = await joined(w, "gs-a1", "ua1");
    const token = await makeSession("ua1", [], T0);
    const res = await api(w.app, token, gid)("GET", "/api/me");
    expect(res.status).toBe(200);
    const me = await res.json<any>();
    expect(me.groupId).toBe(gid);
    expect(me.displayName).toBe("Nick-ua1");
  });

  it("a missing or malformed X-Static is 400 static_required", async () => {
    const w = world();
    await joined(w, "gs-a2", "ua2");
    const token = await makeSession("ua2", [], T0);
    for (const h of [undefined, "", "abc", "1.5", "-1", "1 2"]) {
      const res = await w.app.fetch(
        new Request("https://worker.test/api/me", { headers: { Authorization: `Bearer ${token}`, ...(h === undefined ? {} : { "X-Static": h }) } }),
        env,
      );
      expect(res.status, String(h)).toBe(400);
      expect((await res.json<any>()).error).toBe("static_required");
    }
  });

  it("a static the user has not joined is 403 not_a_member", async () => {
    const w = world();
    await joined(w, "gs-a3", "ua3");
    const other = await setupGroup(w.app, "gs-a3-other");
    const token = await makeSession("ua3", [], T0);
    const res = await api(w.app, token, other)("GET", "/api/me");
    expect(res.status).toBe(403);
    expect((await res.json<any>()).error).toBe("not_a_member");
    expect((await api(w.app, token, 999999)("GET", "/api/me")).status).toBe(403);
  });

  it("another user's membership is never reachable with my session", async () => {
    const w = world();
    const gid = await joined(w, "gs-a4", "ua4-member");
    const token = await makeSession("ua4-stranger", [], T0);
    expect((await api(w.app, token, gid)("GET", "/api/me")).status).toBe(403);
  });

  it("an expired session, a garbage token and no token are 401", async () => {
    const w = world();
    const gid = await joined(w, "gs-a5", "ua5");
    const old = await makeSession("ua5", [], T0 - 31 * DAY);
    expect((await api(w.app, old, gid)("GET", "/api/me")).status).toBe(401);
    expect((await api(w.app, "x".repeat(43), gid)("GET", "/api/me")).status).toBe(401);
    expect((await api(w.app, null, gid)("GET", "/api/me")).status).toBe(401);
  });

  it("works with the leader and notify routes too (same handlers, same member)", async () => {
    const w = world();
    const gid = await joined(w, "gs-a6", "ua6");
    const token = await makeSession("ua6", [], T0);
    const res = await api(w.app, token, gid)("PUT", "/api/notify", { dm: false });
    expect(res.status).toBe(200);
    expect((await res.json<any>()).notifyDm).toBe(false);
  });
});

describe("sliding session expiry", () => {
  const expiry = async (token: string) =>
    (await env.DB.prepare("SELECT expires_at, last_used_at FROM sessions WHERE token_hash = ?").bind(await hashKey(token)).first<{ expires_at: number; last_used_at: number }>())!;

  it("a use within 24 hours writes nothing", async () => {
    const w = world();
    const gid = await joined(w, "gs-s1", "us1");
    const token = await makeSession("us1", [], T0);
    const before = await expiry(token);
    w.advance(23 * 3_600_000);
    expect((await api(w.app, token, gid)("GET", "/api/me")).status).toBe(200);
    expect(await expiry(token)).toEqual(before);
  });

  it("a use after 24 hours moves the expiry to 30 days from now", async () => {
    const w = world();
    const gid = await joined(w, "gs-s2", "us2");
    const token = await makeSession("us2", [], T0);
    w.advance(25 * 3_600_000);
    expect((await api(w.app, token, gid)("GET", "/api/me")).status).toBe(200);
    expect(await expiry(token)).toEqual({ expires_at: w.now() + 30 * DAY, last_used_at: w.now() });
  });

  it("a session unused for 30 days is 401", async () => {
    const w = world();
    const gid = await joined(w, "gs-s3", "us3");
    const token = await makeSession("us3", [], T0);
    w.advance(30 * DAY);
    expect((await api(w.app, token, gid)("GET", "/api/me")).status).toBe(401);
  });

  it("an active session never expires: still valid after 100 days of daily use", async () => {
    const w = world();
    const gid = await joined(w, "gs-s4", "us4");
    const token = await makeSession("us4", [], T0);
    for (let day = 1; day <= 100; day++) {
      w.advance(DAY + 1000);
      expect((await api(w.app, token, gid)("GET", "/api/me")).status, `day ${day}`).toBe(200);
    }
  });
});

describe("removing a member", () => {
  it("/remove cuts the session's access to that static only", async () => {
    const w = world();
    const a = await joined(w, "gs-r1", "ur-lead");
    const b = await joined(w, "gs-r2", "ur-lead");
    const gidU = await joined(w, "gs-r1", "ur-user");
    await joined(w, "gs-r2", "ur-user");
    const token = await makeSession("ur-user", [], T0);
    expect((await api(w.app, token, gidU)("GET", "/api/me")).status).toBe(200);
    expect(a).toBe(gidU);

    await w.app.fetch(signedInteraction(slash("remove", { guildId: "gs-r1", userId: "ur-lead", roles: ["leaderRole"], options: { member: "ur-user" } })), env);
    expect((await api(w.app, token, a)("GET", "/api/me")).status).toBe(403);
    expect((await api(w.app, token, b)("GET", "/api/me")).status).toBe(200);
  });
});
