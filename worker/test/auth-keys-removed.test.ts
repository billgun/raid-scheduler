import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { createApp } from "../src/app";
import { getMember, upsertMemberWithKey } from "../src/db/members";
import { getGroupByGuild } from "../src/db/groups";
import { hashKey } from "../src/lib/keys";
import { allowAll, fakeDiscord, signedInteraction, slash } from "./fakes";
import { setupGroup } from "./session-helpers";

const app = createApp({ discord: fakeDiscord({ roles: { "ukr-yes": ["rr1"], "ukr-no": [] } }), verify: allowAll });
const send = async (body: unknown) => (await app.fetch(signedInteraction(body), env)).json<any>();
const get = (path: string, headers: Record<string, string>) => app.fetch(new Request(`https://worker.test${path}`, { headers }), env);
const KEYLIKE = /[A-Za-z0-9_-]{43}/;

describe("member keys no longer sign anyone in", () => {
  it("a key that used to work (a stored hash) is 401, with or without X-Static", async () => {
    const gid = await setupGroup(app, "gkr-1");
    const legacy = "L".repeat(43);
    await upsertMemberWithKey(env.DB, gid, "ukr1", "Old", await hashKey(legacy));
    expect((await get("/api/me", { Authorization: `Bearer ${legacy}` })).status).toBe(401);
    expect((await get("/api/me", { Authorization: `Bearer ${legacy}`, "X-Static": String(gid) })).status).toBe(401);
    expect((await get("/api/week?from=1&to=2", { Authorization: `Bearer ${legacy}` })).status).toBe(401);
  });
});

describe("/register without a key", () => {
  const register = (guildId: string, userId: string, roles: string[] = []) =>
    send(slash("register", { guildId, userId, roles, nick: `Nick-${userId}` }));

  it("registers the member and says to sign in, with no key in the reply", async () => {
    await setupGroup(app, "gkr-2");
    const res = await register("gkr-2", "ukr2");
    expect(res.data.flags).toBe(64);
    expect(res.data.content).not.toMatch(KEYLIKE);
    expect(res.data.content.toLowerCase()).toContain("sign in");
    const g = (await getGroupByGuild(env.DB, "gkr-2"))!;
    expect((await getMember(env.DB, g.id, "ukr2"))!.displayName).toBe("Nick-ukr2");
  });

  it("running it again changes nothing for an existing member", async () => {
    await setupGroup(app, "gkr-3");
    await register("gkr-3", "ukr3");
    const g = (await getGroupByGuild(env.DB, "gkr-3"))!;
    await send(slash("notify", { guildId: "gkr-3", userId: "ukr3", nick: "Nick-ukr3", options: { dm: "off" } }));
    const before = await env.DB.prepare("SELECT * FROM members WHERE group_id = ? AND discord_user_id = 'ukr3'").bind(g.id).first();
    const res = await register("gkr-3", "ukr3");
    expect(res.data.content).not.toMatch(KEYLIKE);
    expect(await env.DB.prepare("SELECT * FROM members WHERE group_id = ? AND discord_user_id = 'ukr3'").bind(g.id).first()).toEqual(before);
  });

  it("still enforces the raider role", async () => {
    await setupGroup(app, "gkr-4", { raider_role: "rr1" });
    const no = await register("gkr-4", "ukr-no", []);
    expect(no.data.content).toContain("<@&rr1>");
    const g = (await getGroupByGuild(env.DB, "gkr-4"))!;
    expect(await getMember(env.DB, g.id, "ukr-no")).toBeNull();
    await register("gkr-4", "ukr-yes", ["rr1"]);
    expect(await getMember(env.DB, g.id, "ukr-yes")).not.toBeNull();
  });

  it("before /setup it still asks an admin to run /setup", async () => {
    const res = await register("gkr-none", "ukr5");
    expect(res.data.content).toContain("ask an admin to run /setup");
  });
});
