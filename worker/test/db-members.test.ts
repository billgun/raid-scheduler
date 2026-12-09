import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { upsertGroup } from "../src/db/groups";
import { upsertMemberWithKey, getMember } from "../src/db/members";

describe("members", () => {
  it("upserting the same member twice keeps one row", async () => {
    const g = await upsertGroup(env.DB, "g1", "c1", "r1");
    await upsertMemberWithKey(env.DB, g.id, "u1", "Alex", "h1");
    await upsertMemberWithKey(env.DB, g.id, "u1", "Alex2", "h2");
    expect((await getMember(env.DB, g.id, "u1"))!.displayName).toBe("Alex2");
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM members WHERE group_id = ?").bind(g.id).first<{ n: number }>();
    expect(n!.n).toBe(1);
  });
  it("defaults are all on", async () => {
    const g = await upsertGroup(env.DB, "g2", "c", "r");
    const m = await upsertMemberWithKey(env.DB, g.id, "u", "A", "h");
    expect([g.announcePost, m.notifyChannel, m.notifyDm]).toEqual([true, true, true]);
  });
});
