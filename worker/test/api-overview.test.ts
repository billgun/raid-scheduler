import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { createApp } from "../src/app";
import { insertRaid, markCancelled } from "../src/db/raids";
import { MAX_RANGE } from "../src/api/week";
import { allowAll, fakeDiscord, signedInteraction, slash } from "./fakes";
import { api, makeSession, setupGroup } from "./session-helpers";

const app = createApp({ discord: fakeDiscord(), verify: allowAll });
const register = (guildId: string, userId: string) =>
  app.fetch(signedInteraction(slash("register", { guildId, userId, nick: userId })), env);
const raid = async (groupId: number, start: number, end: number, extra: { title?: string; duty?: string } = {}) => {
  const m = await env.DB.prepare("SELECT id FROM members WHERE group_id = ? LIMIT 1").bind(groupId).first<{ id: number }>();
  return insertRaid(env.DB, { groupId, startSlot: start, endSlot: end, title: extra.title ?? null, dutyId: null, dutyName: extra.duty ?? null, messageId: null, createdBy: m!.id });
};
const overview = async (token: string | null, from: number, to: number) =>
  api(app, token)("GET", `/api/overview?from=${from}&to=${to}`);

describe("GET /api/overview", () => {
  it("returns confirmed raids of every static the caller joined, in range, with the group id", async () => {
    const a = await setupGroup(app, "gov-a");
    const b = await setupGroup(app, "gov-b");
    await register("gov-a", "uov1");
    await register("gov-b", "uov1");
    const r1 = await raid(a, 1000, 1003, { title: "Clear", duty: "Eden" });
    const r2 = await raid(b, 1010, 1012);
    const token = await makeSession("uov1");
    const res = await overview(token, 990, 1100);
    expect(res.status).toBe(200);
    expect((await res.json<any>()).raids).toEqual([
      { groupId: a, id: r1.id, startSlot: 1000, endSlot: 1003, title: "Clear", dutyName: "Eden" },
      { groupId: b, id: r2.id, startSlot: 1010, endSlot: 1012, title: null, dutyName: null },
    ]);
  });

  it("omits cancelled raids and raids outside the range", async () => {
    const g = await setupGroup(app, "gov-c");
    await register("gov-c", "uov2");
    const cancelled = await raid(g, 2000, 2002);
    await markCancelled(env.DB, g, cancelled.id);
    const inside = await raid(g, 2010, 2012);
    await raid(g, 2200, 2203); // after the range
    const token = await makeSession("uov2");
    const raids = (await (await overview(token, 1990, 2100)).json<any>()).raids;
    expect(raids.map((r: any) => r.id)).toEqual([inside.id]);
  });

  it("omits raids of a static the caller could join but has not", async () => {
    const mine = await setupGroup(app, "gov-mine");
    const other = await setupGroup(app, "gov-other");
    await register("gov-mine", "uov3");
    await register("gov-other", "uov3-other"); // someone else leads it; uov3 is not a member
    const ownRaid = await raid(mine, 3000, 3002);
    await raid(other, 3000, 3002);
    const token = await makeSession("uov3", [{ id: "gov-other", name: "o" }]);
    const raids = (await (await overview(token, 2990, 3100)).json<any>()).raids;
    expect(raids.map((r: any) => r.id)).toEqual([ownRaid.id]);
  });

  it("needs a session", async () => {
    expect((await overview(null, 0, 10)).status).toBe(401);
  });

  it("rejects a missing, inverted or over-long range", async () => {
    const token = await makeSession("uov4");
    expect((await api(app, token)("GET", "/api/overview")).status).toBe(400);
    expect((await overview(token, 10, 10)).status).toBe(400);
    expect((await overview(token, 0, MAX_RANGE + 1)).status).toBe(400);
    expect((await overview(token, 0, MAX_RANGE)).status).toBe(200);
  });
});
