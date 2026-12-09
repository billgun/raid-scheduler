import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { createApp } from "../src/app";
import { allowAll, fakeDiscord, registerKey, signedInteraction, slash } from "./fakes";

const get = (app: ReturnType<typeof createApp>, path: string, key?: string) =>
  app.fetch(new Request(`https://worker.test${path}`, { headers: key ? { Authorization: `Bearer ${key}` } : {} }), env);

describe("GET /api/me", () => {
  it("no header → 401 unauthorized", async () => {
    const app = createApp({ discord: fakeDiscord(), verify: allowAll });
    const res = await get(app, "/api/me");
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: "unauthorized" });
  });
  it("unknown key → 401", async () => {
    const app = createApp({ discord: fakeDiscord(), verify: allowAll });
    expect((await get(app, "/api/me", "x".repeat(43))).status).toBe(401);
  });
  it("rejects rotated key", async () => {
    const app = createApp({ discord: fakeDiscord(), verify: allowAll });
    const oldKey = await registerKey(app, env, "ge1", "u1");
    expect((await get(app, "/api/me", oldKey)).status).toBe(200);
    const newKey = await registerKey(app, env, "ge1", "u1");
    expect((await get(app, "/api/me", oldKey)).status).toBe(401);
    expect((await get(app, "/api/me", newKey)).status).toBe(200);
  });
  it("a key from group A never reads group B", async () => {
    const app = createApp({ discord: fakeDiscord(), verify: allowAll });
    const keyA = await registerKey(app, env, "ge2a", "u1", "A");
    await registerKey(app, env, "ge2b", "u2", "B");
    const me = await (await get(app, "/api/me", keyA)).json<any>();
    expect(me.displayName).toBe("A");
    expect(me.memberCount).toBe(1);
  });
  it("isLeader false without the leader role, true with it (checked live)", async () => {
    const discord = fakeDiscord({ roles: { u1: ["other"] } });
    const app = createApp({ discord, verify: allowAll });
    const key = await registerKey(app, env, "ge3", "u1");
    expect((await (await get(app, "/api/me", key)).json<any>()).isLeader).toBe(false);
    discord.opts.roles.u1 = ["other", "leaderRole"];
    expect((await (await get(app, "/api/me", key)).json<any>()).isLeader).toBe(true);
    discord.opts.roles.u1 = null; // left the guild
    expect((await (await get(app, "/api/me", key)).json<any>()).isLeader).toBe(false);
  });
  it("returns the documented shape; counts reflect /notify dm:off", async () => {
    const app = createApp({ discord: fakeDiscord(), verify: allowAll });
    const key = await registerKey(app, env, "ge4", "u1", "Alex");
    await registerKey(app, env, "ge4", "u2", "Bo");
    let me = await (await get(app, "/api/me", key)).json<any>();
    expect(me).toMatchObject({ displayName: "Alex", isLeader: false, announcePost: true, memberCount: 2, dmOnCount: 2 });
    expect(typeof me.memberId).toBe("number");
    expect(typeof me.groupId).toBe("number");
    await app.fetch(signedInteraction(slash("notify", { guildId: "ge4", userId: "u2", options: { dm: "off" } })), env);
    me = await (await get(app, "/api/me", key)).json<any>();
    expect(me).toMatchObject({ memberCount: 2, dmOnCount: 1 });
  });
});

describe("GET /api/me notification settings", () => {
  it("includes the caller's own notifyChannel and notifyDm, following /notify", async () => {
    const app = createApp({ discord: fakeDiscord(), verify: allowAll });
    const key = await registerKey(app, env, "gn-me", "u1");
    await registerKey(app, env, "gn-me", "u2");
    let me = await (await get(app, "/api/me", key)).json<any>();
    expect([me.notifyChannel, me.notifyDm]).toEqual([true, true]);
    await app.fetch(signedInteraction(slash("notify", { guildId: "gn-me", userId: "u1", options: { dm: "off" } })), env);
    me = await (await get(app, "/api/me", key)).json<any>();
    expect([me.notifyChannel, me.notifyDm]).toEqual([true, false]);
  });
});
