import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { createApp } from "../src/app";
import { getAuthedMember, getMember } from "../src/db/members";
import { liveLeader } from "../src/api/auth";
import { allowAll, fakeDiscord, authHeaders, registerKey, signedInteraction, slash } from "./fakes";

const get = (app: ReturnType<typeof createApp>, path: string, key?: string) =>
  app.fetch(new Request(`https://worker.test${path}`, { headers: key ? authHeaders(key) : {} }), env);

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

describe("liveLeader", () => {
  it("returns null and writes nothing when the user is not in the guild", async () => {
    const discord = fakeDiscord({ roles: { ll1: null } });
    const app = createApp({ discord, verify: allowAll });
    await registerKey(app, env, "gll", "ll1");
    const g = await env.DB.prepare("SELECT id FROM groups WHERE guild_id = ?").bind("gll").first<{ id: number }>();
    const member = await getAuthedMember(env.DB, g!.id, "ll1");
    expect(await liveLeader(discord, env.DB, member!)).toBeNull();
    expect((await getMember(env.DB, g!.id, "ll1"))!.isLeader).toBeNull();
  });
  it("returns true and caches it for a leader", async () => {
    const discord = fakeDiscord({ roles: { ll2: ["leaderRole"] } });
    const app = createApp({ discord, verify: allowAll });
    await registerKey(app, env, "gll2", "ll2");
    const g = await env.DB.prepare("SELECT id FROM groups WHERE guild_id = ?").bind("gll2").first<{ id: number }>();
    const member = await getAuthedMember(env.DB, g!.id, "ll2");
    expect(await liveLeader(discord, env.DB, member!)).toBe(true);
    expect((await getMember(env.DB, g!.id, "ll2"))!.isLeader).toBe(true);
  });
});
