import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { upsertGroup } from "../src/db/groups";
import { upsertMemberWithKey, getMemberByKeyHash } from "../src/db/members";

describe("members", () => {
  it("re-register rotates key", async () => {
    const g = await upsertGroup(env.DB, "g1", "c1", "r1");
    await upsertMemberWithKey(env.DB, g.id, "u1", "Alex", "h1");
    await upsertMemberWithKey(env.DB, g.id, "u1", "Alex", "h2");
    expect(await getMemberByKeyHash(env.DB, "h1")).toBeNull();
    expect((await getMemberByKeyHash(env.DB, "h2"))!.group.guildId).toBe("g1");
  });
  it("defaults are all on", async () => {
    const g = await upsertGroup(env.DB, "g2", "c", "r");
    const m = await upsertMemberWithKey(env.DB, g.id, "u", "A", "h");
    expect([g.announcePost, m.notifyChannel, m.notifyDm]).toEqual([true, true, true]);
  });
});
