import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { createApp } from "../src/app";
import { getGroupByGuild } from "../src/db/groups";
import { getMemberByKeyHash } from "../src/db/members";
import { hashKey } from "../src/lib/keys";
import { allowAll, fakeDiscord, signedInteraction, slash, MANAGE_GUILD } from "./fakes";

const mk = (verify = allowAll) => createApp({ discord: fakeDiscord(), verify });
const post = async (app: ReturnType<typeof mk>, body: unknown) => app.fetch(signedInteraction(body), env);

describe("interactions: plumbing", () => {
  it("PING returns PONG", async () => {
    const res = await post(mk(), { type: 1 });
    expect(await res.json()).toEqual({ type: 1 });
  });
  it("bad signature → 401", async () => {
    const res = await post(mk(async () => false), { type: 1 });
    expect(res.status).toBe(401);
  });
});

describe("/setup", () => {
  const opts = { options: { channel: "chan1", leader_role: "role1" } };
  it("without Manage Server → ephemeral refusal, no group", async () => {
    const res = await (await post(mk(), slash("setup", { ...opts, guildId: "gs0" }))).json<any>();
    expect(res.data.flags).toBe(64);
    expect(await getGroupByGuild(env.DB, "gs0")).toBeNull();
  });
  it("creates group with channel + role", async () => {
    const res = await (await post(mk(), slash("setup", { ...opts, guildId: "gs1", permissions: MANAGE_GUILD }))).json<any>();
    expect(res.data.flags).toBe(64);
    const g = await getGroupByGuild(env.DB, "gs1");
    expect(g!.leaderRoleId).toBe("role1");
    expect(g!.announceChannelId).toBe("chan1");
  });
});

describe("/register", () => {
  it('before /setup → ephemeral "ask an admin to run /setup"', async () => {
    const res = await (await post(mk(), slash("register", { guildId: "gr0" }))).json<any>();
    expect(res.data.flags).toBe(64);
    expect(res.data.content).toContain("ask an admin to run /setup");
  });
  it("replies ephemeral with a key that authenticates", async () => {
    const app = mk();
    await post(app, slash("setup", { guildId: "gr1", permissions: MANAGE_GUILD, options: { channel: "c", leader_role: "r" } }));
    const res = await (await post(app, slash("register", { guildId: "gr1", userId: "u9", nick: "Nick" }))).json<any>();
    expect(res.type).toBe(4);
    expect(res.data.flags).toBe(64);
    const key = res.data.content.match(/`([A-Za-z0-9_-]{43})`/)[1];
    const m = await getMemberByKeyHash(env.DB, await hashKey(key));
    expect(m).not.toBeNull();
    expect(m!.displayName).toBe("Nick");
    expect(res.data.content).toContain("https://worker.test");
    expect(res.data.content).toContain("Paste both into /raidsched config in game. Running /register again replaces this key.");
  });
  it("display name falls back: nick ?? global_name ?? username", async () => {
    const app = mk();
    await post(app, slash("setup", { guildId: "gr2", permissions: MANAGE_GUILD, options: { channel: "c", leader_role: "r" } }));
    const res = await (await post(app, slash("register", { guildId: "gr2", userId: "u8", globalName: "Glob" }))).json<any>();
    const key = res.data.content.match(/`([A-Za-z0-9_-]{43})`/)[1];
    expect((await getMemberByKeyHash(env.DB, await hashKey(key)))!.displayName).toBe("Glob");
  });
});
