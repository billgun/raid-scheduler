import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { createApp } from "../src/app";
import { getGroupByGuild } from "../src/db/groups";
import { getMember } from "../src/db/members";
import { allowAll, fakeDiscord, registerKey, signedInteraction, slash } from "./fakes";

const now = Math.floor(Date.now() / 3_600_000);
const app = createApp({ discord: fakeDiscord(), verify: allowAll });
const send = async (body: unknown) => (await app.fetch(signedInteraction(body), env)).json<any>();
const remove = (guildId: string, callerId: string, target: string, roles: string[] = ["leaderRole"]) =>
  send(slash("remove", { guildId, userId: callerId, roles, options: { member: target } }));
const me = (key: string) =>
  app.fetch(new Request("https://worker.test/api/me", { headers: { Authorization: `Bearer ${key}` } }), env);
const memberOf = async (guildId: string, userId: string) => {
  const g = await getGroupByGuild(env.DB, guildId);
  return g ? getMember(env.DB, g.id, userId) : null;
};

describe("/remove", () => {
  it("a leader removes a member: row, availability and key are gone", async () => {
    await registerKey(app, env, "grm1", "lead");
    const key = await registerKey(app, env, "grm1", "u2");
    await app.fetch(
      new Request("https://worker.test/api/availability", {
        method: "PUT",
        headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ from: now, to: now + 100, slots: [now + 1, now + 2] }),
      }),
      env,
    );
    const m = (await memberOf("grm1", "u2"))!;
    const before = await env.DB.prepare("SELECT COUNT(*) AS n FROM availability WHERE member_id = ?").bind(m.id).first<{ n: number }>();
    expect(before!.n).toBe(2);

    const res = await remove("grm1", "lead", "u2");
    expect(res.data.flags).toBe(64);
    expect(res.data.content).toContain("<@u2>");
    expect(await memberOf("grm1", "u2")).toBeNull();
    const after = await env.DB.prepare("SELECT COUNT(*) AS n FROM availability WHERE member_id = ?").bind(m.id).first<{ n: number }>();
    expect(after!.n).toBe(0);
    expect((await me(key)).status).toBe(401);
  });

  it("a non-leader is refused and nothing changes", async () => {
    await registerKey(app, env, "grm2", "u1");
    await registerKey(app, env, "grm2", "u2");
    const res = await remove("grm2", "u1", "u2", []);
    expect(res.data.content).toContain("Only leaders");
    expect(await memberOf("grm2", "u2")).not.toBeNull();
  });

  it("removing yourself is refused and points to /unregister", async () => {
    await registerKey(app, env, "grm3", "lead");
    const res = await remove("grm3", "lead", "lead");
    expect(res.data.content).toContain("/unregister");
    expect(await memberOf("grm3", "lead")).not.toBeNull();
  });

  it("someone who isn't registered is reported", async () => {
    await registerKey(app, env, "grm4", "lead");
    const res = await remove("grm4", "lead", "ghost");
    expect(res.data.content).toContain("isn't registered");
  });

  it("a server that isn't set up is refused", async () => {
    const res = await remove("grm-none", "lead", "u2");
    expect(res.data.content).toContain("isn't set up");
  });

  it("only affects this server: the same user in another server stays", async () => {
    await registerKey(app, env, "grm5", "lead");
    await registerKey(app, env, "grm5", "u2");
    await registerKey(app, env, "grm5b", "u2");
    await remove("grm5", "lead", "u2");
    expect(await memberOf("grm5", "u2")).toBeNull();
    expect(await memberOf("grm5b", "u2")).not.toBeNull();
  });

  it("removing someone who created a raid works and keeps the raid", async () => {
    await registerKey(app, env, "grm6", "lead");
    const key = await registerKey(app, env, "grm6", "u2");
    const g = (await getGroupByGuild(env.DB, "grm6"))!;
    const m = (await getMember(env.DB, g.id, "u2"))!;
    await env.DB.prepare(
      "INSERT INTO raids (group_id, start_slot, end_slot, status, created_by, created_at) VALUES (?, ?, ?, 'confirmed', ?, 0)",
    ).bind(g.id, now + 10, now + 12, m.id).run();

    const res = await remove("grm6", "lead", "u2");
    expect(res.data.content).toContain("Removed");
    expect(await memberOf("grm6", "u2")).toBeNull();
    expect((await me(key)).status).toBe(401);
    const raid = await env.DB.prepare("SELECT created_by FROM raids WHERE group_id = ?").bind(g.id).first<{ created_by: number | null }>();
    expect(raid).not.toBeNull();
    expect(raid!.created_by).toBeNull();
  });

  it("/unregister works for someone who created a raid", async () => {
    await registerKey(app, env, "grm7", "u2");
    const g = (await getGroupByGuild(env.DB, "grm7"))!;
    const m = (await getMember(env.DB, g.id, "u2"))!;
    await env.DB.prepare(
      "INSERT INTO raids (group_id, start_slot, end_slot, status, created_by, created_at) VALUES (?, ?, ?, 'confirmed', ?, 0)",
    ).bind(g.id, now + 10, now + 12, m.id).run();
    const res = await send(slash("unregister", { guildId: "grm7", userId: "u2" }));
    expect(res.data.content).toContain("unregistered");
    expect(await memberOf("grm7", "u2")).toBeNull();
  });
});
