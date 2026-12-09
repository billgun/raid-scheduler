import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { createApp } from "../src/app";
import { getGroupByGuild } from "../src/db/groups";
import { getMember } from "../src/db/members";
import { allowAll, fakeDiscord, signedInteraction, slash, MANAGE_GUILD } from "./fakes";

const app = createApp({ discord: fakeDiscord(), verify: allowAll });
const run = async (body: unknown) => (await (await app.fetch(signedInteraction(body), env)).json()) as any;

async function setupGroup(guildId: string) {
  await run(slash("setup", { guildId, permissions: MANAGE_GUILD, options: { channel: "c", leader_role: "leaderRole" } }));
  return (await getGroupByGuild(env.DB, guildId))!;
}
async function registered(guildId: string, userId = "u1") {
  const g = await setupGroup(guildId);
  await run(slash("register", { guildId, userId }));
  return { g, m: (await getMember(env.DB, g.id, userId))! };
}

describe("/notify", () => {
  it("with no options shows the current values", async () => {
    await registered("gn1");
    const r = await run(slash("notify", { guildId: "gn1" }));
    expect(r.data.flags).toBe(64);
    expect(r.data.content).toMatch(/channel.*on/i);
    expect(r.data.content).toMatch(/dm.*on/i);
  });
  it("dm:off sets notifyDm=false and leaves channel alone", async () => {
    const { g } = await registered("gn2");
    await run(slash("notify", { guildId: "gn2", options: { dm: "off" } }));
    const m = (await getMember(env.DB, g.id, "u1"))!;
    expect(m.notifyDm).toBe(false);
    expect(m.notifyChannel).toBe(true);
  });
  it("channel:off then dm:on changes only what was given", async () => {
    const { g } = await registered("gn3");
    await run(slash("notify", { guildId: "gn3", options: { channel: "off", dm: "off" } }));
    await run(slash("notify", { guildId: "gn3", options: { dm: "on" } }));
    const m = (await getMember(env.DB, g.id, "u1"))!;
    expect([m.notifyChannel, m.notifyDm]).toEqual([false, true]);
  });
  it("from an unregistered user says to run /register", async () => {
    await setupGroup("gn4");
    const r = await run(slash("notify", { guildId: "gn4", userId: "stranger", options: { dm: "off" } }));
    expect(r.data.content).toContain("/register");
  });
});

describe("/announce", () => {
  it("post:off by a non-leader is refused and nothing changes", async () => {
    const g = await setupGroup("ga1");
    const r = await run(slash("announce", { guildId: "ga1", roles: ["somebody"], options: { post: "off" } }));
    expect(r.data.flags).toBe(64);
    expect((await getGroupByGuild(env.DB, "ga1"))!.announcePost).toBe(true);
    expect(g.announcePost).toBe(true);
  });
  it("post:off by a leader sets announcePost=false, post:on restores it", async () => {
    await setupGroup("ga2");
    await run(slash("announce", { guildId: "ga2", roles: ["leaderRole"], options: { post: "off" } }));
    expect((await getGroupByGuild(env.DB, "ga2"))!.announcePost).toBe(false);
    await run(slash("announce", { guildId: "ga2", roles: ["leaderRole"], options: { post: "on" } }));
    expect((await getGroupByGuild(env.DB, "ga2"))!.announcePost).toBe(true);
  });
  it("before /setup says so", async () => {
    const r = await run(slash("announce", { guildId: "ga3", options: { post: "off" } }));
    expect(r.data.content).toContain("/setup");
  });
});

describe("/unregister", () => {
  it("deletes the member and their availability via cascade", async () => {
    const { g, m } = await registered("gu1");
    await env.DB.prepare("INSERT INTO availability (member_id, slot) VALUES (?, ?)").bind(m.id, 100).run();
    await run(slash("unregister", { guildId: "gu1" }));
    expect(await getMember(env.DB, g.id, "u1")).toBeNull();
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM availability WHERE member_id = ?").bind(m.id).first<{ n: number }>();
    expect(row!.n).toBe(0);
  });
  it("from an unregistered user says to run /register", async () => {
    await setupGroup("gu2");
    const r = await run(slash("unregister", { guildId: "gu2", userId: "nobody" }));
    expect(r.data.content).toContain("/register");
  });
});
