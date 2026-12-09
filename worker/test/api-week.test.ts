import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { createApp } from "../src/app";
import { allowAll, fakeDiscord, authHeaders, registerKey } from "./fakes";

const app = createApp({ discord: fakeDiscord(), verify: allowAll });
const now = Math.floor(Date.now() / 3_600_000);

const req = (path: string, key: string, init: RequestInit = {}) =>
  app.fetch(
    new Request(`https://worker.test${path}`, {
      ...init,
      headers: { ...authHeaders(key), "content-type": "application/json" },
    }),
    env,
  );
const put = (key: string, body: unknown) => req("/api/availability", key, { method: "PUT", body: JSON.stringify(body) });
const week = async (key: string, from: number, to: number) => (await req(`/api/week?from=${from}&to=${to}`, key)).json<any>();

describe("availability + week", () => {
  it("a save then a reload returns the same mine", async () => {
    const key = await registerKey(app, env, "gw1", "u1", "Alex");
    const res = await put(key, { from: now, to: now + 24, slots: [now + 3, now + 1, now + 3] });
    expect(res.status).toBe(200);
    const w = await week(key, now, now + 24);
    expect(w.mine).toEqual([now + 1, now + 3]);
    expect(w.me).toBeTypeOf("number");
    expect(w.members).toEqual([{ id: w.me, displayName: "Alex", isLeader: false }]);
  });

  it("a second member's slots appear under availability[slot]", async () => {
    const k1 = await registerKey(app, env, "gw2", "u1", "A");
    const k2 = await registerKey(app, env, "gw2", "u2", "B");
    await put(k1, { from: now, to: now + 10, slots: [now + 2] });
    await put(k2, { from: now, to: now + 10, slots: [now + 2, now + 4] });
    const w = await week(k1, now, now + 10);
    const [a, b] = w.members.map((m: any) => m.id);
    expect(w.availability[String(now + 2)].sort()).toEqual([a, b].sort());
    expect(w.availability[String(now + 4)]).toEqual([b]);
    expect(w.mine).toEqual([now + 2]);
  });

  it("a PUT replaces only inside [from,to) and keeps slots outside it", async () => {
    const key = await registerKey(app, env, "gw3", "u1");
    await put(key, { from: now, to: now + 100, slots: [now + 5, now + 50, now + 90] });
    await put(key, { from: now + 40, to: now + 60, slots: [now + 41] });
    expect((await week(key, now, now + 100)).mine).toEqual([now + 5, now + 41, now + 90]);
  });

  it("rejects slots outside range → 400 invalid_slots, writes nothing", async () => {
    const key = await registerKey(app, env, "gw4", "u1");
    await put(key, { from: now, to: now + 10, slots: [now + 1] });
    for (const bad of [now + 10, now - 1]) {
      const res = await put(key, { from: now, to: now + 10, slots: [now + 2, bad] });
      expect(res.status).toBe(400);
      expect((await res.json<any>()).error).toBe("invalid_slots");
    }
    expect((await week(key, now, now + 10)).mine).toEqual([now + 1]);
  });

  it("rejects range over 336 → 400 range_too_large; 336 itself is fine", async () => {
    const key = await registerKey(app, env, "gw5", "u1");
    const res = await put(key, { from: now, to: now + 337, slots: [] });
    expect(res.status).toBe(400);
    expect((await res.json<any>()).error).toBe("range_too_large");
    expect((await put(key, { from: now, to: now + 336, slots: [now] })).status).toBe(200);
    const g = await req(`/api/week?from=${now}&to=${now + 337}`, key);
    expect(g.status).toBe(400);
    expect((await g.json<any>()).error).toBe("range_too_large");
  });

  it("from >= to → 400", async () => {
    const key = await registerKey(app, env, "gw6", "u1");
    expect((await put(key, { from: now + 5, to: now + 5, slots: [] })).status).toBe(400);
    expect((await put(key, { from: now + 6, to: now + 5, slots: [] })).status).toBe(400);
    expect((await req(`/api/week?from=${now + 5}&to=${now + 5}`, key)).status).toBe(400);
  });

  it("non-integer or malformed values → 400", async () => {
    const key = await registerKey(app, env, "gw7", "u1");
    const bodies = [
      { from: 1.5, to: now, slots: [] },
      { from: "a", to: now, slots: [] },
      { from: now, to: now + 5, slots: [now + 1.5] },
      { from: now, to: now + 5, slots: ["x"] },
      { from: now, to: now + 5, slots: "nope" },
      { from: now, to: now + 5 },
    ];
    for (const b of bodies) expect((await put(key, b)).status).toBe(400);
    expect((await req("/api/week?from=abc&to=5", key)).status).toBe(400);
    expect((await req("/api/week", key)).status).toBe(400);
    const notJson = await req("/api/availability", key, { method: "PUT", body: "{oops" });
    expect(notJson.status).toBe(400);
  });

  it("slots older than 672 behind nowSlot are pruned in this group on PUT, other groups untouched", async () => {
    const k1 = await registerKey(app, env, "gw8", "u1");
    await registerKey(app, env, "gw8", "u2");
    await registerKey(app, env, "gw8other", "u3");
    const old = now - 700, edge = now - 672;
    // Seed directly: saving an old slot through the API would prune it in the same batch.
    const seed = (guild: string, user: string, slot: number) =>
      env.DB.prepare(
        "INSERT INTO availability (member_id, slot) SELECT m.id, ? FROM members m JOIN groups g ON g.id = m.group_id WHERE g.guild_id = ? AND m.discord_user_id = ?",
      ).bind(slot, guild, user).run();
    await seed("gw8", "u2", old);
    await seed("gw8", "u2", edge); // exactly at the cutoff: kept by "slot < nowSlot - 672"
    await seed("gw8other", "u3", old);
    await put(k1, { from: now, to: now + 5, slots: [now] }); // u1 saves; u2's old rows are pruned
    const rows = await env.DB.prepare(
      "SELECT g.guild_id AS guild, a.slot FROM availability a JOIN members m ON m.id = a.member_id JOIN groups g ON g.id = m.group_id WHERE g.guild_id IN ('gw8','gw8other')",
    ).all<{ guild: string; slot: number }>();
    expect(rows.results).not.toContainEqual({ guild: "gw8", slot: old });
    expect(rows.results).toContainEqual({ guild: "gw8", slot: edge });
    expect(rows.results).toContainEqual({ guild: "gw8other", slot: old });
  });
  it("week includes raids overlapping the range, not others", async () => {
    const key = await registerKey(app, env, "gw9", "u1");
    const w0 = await week(key, now, now + 10);
    expect(w0.raids).toEqual([]);
    const g = await env.DB.prepare("SELECT id FROM groups WHERE guild_id='gw9'").first<{ id: number }>();
    const m = await env.DB.prepare("SELECT id FROM members WHERE group_id=?").bind(g!.id).first<{ id: number }>();
    const ins = (s: number, e: number, status = "confirmed") =>
      env.DB.prepare("INSERT INTO raids (group_id,start_slot,end_slot,title,duty_name,status,created_by,created_at) VALUES (?,?,?,?,?,?,?,0)").bind(g!.id, s, e, "T", "D", status, m!.id).run();
    await ins(now + 8, now + 12); // overlaps end
    await ins(now + 10, now + 12); // starts at `to` → no
    await ins(now - 3, now); // ends at `from` → no
    await ins(now + 1, now + 2, "cancelled"); // cancelled still listed
    const w = await week(key, now, now + 10);
    expect(w.raids.map((r: any) => [r.startSlot, r.endSlot, r.status])).toEqual([
      [now + 1, now + 2, "cancelled"],
      [now + 8, now + 12, "confirmed"],
    ]);
    expect(w.raids[0]).toMatchObject({ title: "T", dutyName: "D" });
  });

  it("members carry the cached leader flag: true after a live check by a leader, false for one never checked", async () => {
    const discord = fakeDiscord({ roles: { lw1: ["leaderRole"] } });
    const lapp = createApp({ discord, verify: allowAll });
    const lreq = (path: string, key: string) =>
      lapp.fetch(new Request(`https://worker.test${path}`, { headers: authHeaders(key) }), env);
    const k1 = await registerKey(lapp, env, "glw", "lw1", "Lead");
    const k2 = await registerKey(lapp, env, "glw", "lw2", "Plain");
    await lreq("/api/me", k1); // live check writes the flag
    const w = await (await lreq(`/api/week?from=${now}&to=${now + 2}`, k2)).json<any>();
    const byName = Object.fromEntries(w.members.map((m: any) => [m.displayName, m.isLeader]));
    expect(byName).toEqual({ Lead: true, Plain: false });
  });
});
