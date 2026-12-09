import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { createApp } from "../src/app";
import { canJoin } from "../src/lib/join";
import { insertRaid } from "../src/db/raids";
import { allowAll, fakeDiscord, signedInteraction, slash, type FakeOpts } from "./fakes";
import { api, makeSession, setupGroup } from "./session-helpers";

function world(opts?: FakeOpts) {
  const discord = fakeDiscord(opts);
  return { app: createApp({ discord, verify: allowAll }), discord };
}
const members = async (groupId: number) =>
  (await env.DB.prepare("SELECT discord_user_id, display_name FROM members WHERE group_id = ?").bind(groupId).all<any>()).results;

describe("GET /api/statics", () => {
  it("lists joinable, joined and stale-joined statics with names, and nothing else", async () => {
    const w = world();
    const joinable = await setupGroup(w.app, "gst-joinable");
    const joined = await setupGroup(w.app, "gst-joined");
    const stale = await setupGroup(w.app, "gst-stale"); // joined, but missing from the stored server list
    await setupGroup(w.app, "gst-hidden"); // not in the user's list, not joined
    await env.DB.prepare("UPDATE groups SET name = 'Named Static' WHERE id = ?").bind(joinable).run();
    for (const g of ["gst-joined", "gst-stale"])
      await w.app.fetch(signedInteraction(slash("register", { guildId: g, userId: "ust1", nick: "Me" })), env);

    const token = await makeSession("ust1", [
      { id: "gst-joinable", name: "x" }, { id: "gst-joined", name: "y" }, { id: "no-group-here", name: "z" },
    ]);
    const res = await api(w.app, token)("GET", "/api/statics");
    expect(res.status).toBe(200);
    const list = (await res.json<any>()).statics as { groupId: number; name: string; joined: boolean; isLeader: boolean }[];
    expect(list.sort((a, b) => a.groupId - b.groupId)).toEqual(
      [
        { groupId: joinable, name: "Named Static", joined: false, isLeader: false },
        { groupId: joined, name: `Static ${joined}`, joined: true, isLeader: false },
        { groupId: stale, name: `Static ${stale}`, joined: true, isLeader: false },
      ].sort((a, b) => a.groupId - b.groupId),
    );
  });

  it("needs a session (no header, garbage token, and no X-Static required)", async () => {
    const w = world();
    expect((await api(w.app, null)("GET", "/api/statics")).status).toBe(401);
    expect((await api(w.app, "x".repeat(43))("GET", "/api/statics")).status).toBe(401);
    const token = await makeSession("ust2");
    expect((await api(w.app, token)("GET", "/api/statics")).status).toBe(200);
  });

  it("a user with no servers gets an empty list", async () => {
    const w = world();
    const token = await makeSession("ust3", []);
    expect(await (await api(w.app, token)("GET", "/api/statics")).json()).toEqual({ statics: [] });
  });
});

describe("GET /api/statics isLeader", () => {
  const register = (app: any, guildId: string, userId: string) =>
    app.fetch(signedInteraction(slash("register", { guildId, userId, nick: "Me" })), env);

  it("true for a joined static where the user holds the leader role, false elsewhere, and joinable rows are never looked up", async () => {
    const w = world({ roles: { usl1: ["leaderRole"] } });
    const led = await setupGroup(w.app, "gsl-led");
    const plain = await setupGroup(w.app, "gsl-plain");
    const joinable = await setupGroup(w.app, "gsl-joinable");
    await register(w.app, "gsl-led", "usl1");
    await register(w.app, "gsl-plain", "usl1");
    w.discord.opts.roles.usl1 = ["leaderRole"];
    const token = await makeSession("usl1", [{ id: "gsl-joinable", name: "j" }]);
    w.discord.calls.length = 0;
    const list = (await (await api(w.app, token)("GET", "/api/statics")).json<any>()).statics as any[];
    const by = Object.fromEntries(list.map((s) => [s.groupId, s]));
    // the fake gives leaderRole in every guild, so both joined rows are leader; the point is joinable stays false
    expect(by[led].isLeader).toBe(true);
    expect(by[plain].isLeader).toBe(true);
    expect(by[joinable]).toMatchObject({ joined: false, isLeader: false });
    expect(w.discord.calls.filter((c) => c.fn === "getMemberRoles").map((c) => c.args[0]).sort()).toEqual(["gsl-led", "gsl-plain"]);
  });

  it("a failed or null role lookup for one static makes that row false and never fails the list", async () => {
    const w = world({ roles: { usl2: ["leaderRole"] } });
    const good = await setupGroup(w.app, "gsl-good");
    const thrown = await setupGroup(w.app, "gsl-throw");
    const left = await setupGroup(w.app, "gsl-left");
    for (const g of ["gsl-good", "gsl-throw", "gsl-left"]) await register(w.app, g, "usl2");
    const real = w.discord.getMemberRoles.bind(w.discord);
    w.discord.getMemberRoles = async (guildId, userId) => {
      if (guildId === "gsl-throw") throw new Error("discord down");
      if (guildId === "gsl-left") return null;
      return real(guildId, userId);
    };
    const token = await makeSession("usl2", []);
    const res = await api(w.app, token)("GET", "/api/statics");
    expect(res.status).toBe(200);
    const by = Object.fromEntries(((await res.json<any>()).statics as any[]).map((s) => [s.groupId, s.isLeader]));
    expect(by).toEqual({ [good]: true, [thrown]: false, [left]: false });
  });
});

describe("POST /api/statics/:groupId/join", () => {
  it("joins with the server nick as display name and the account then works", async () => {
    const w = world({ profiles: { uj1: { nick: "Nickname", username: "alexu", globalName: "Alex" } } });
    const gid = await setupGroup(w.app, "gsj-1");
    const token = await makeSession("uj1", [{ id: "gsj-1", name: "S" }]);
    const res = await api(w.app, token)("POST", `/api/statics/${gid}/join`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ groupId: gid, name: `Static ${gid}`, joined: true });
    expect(await members(gid)).toEqual([{ discord_user_id: "uj1", display_name: "Nickname" }]);
    const me = await (await api(w.app, token, gid)("GET", "/api/me")).json<any>();
    expect(me.displayName).toBe("Nickname");
    expect([me.notifyChannel, me.notifyDm]).toEqual([true, true]);
  });

  it("display name falls back: nick, then global name, then username", async () => {
    const w = world({ profiles: { uj2: { username: "plain", globalName: "Global" }, uj3: { username: "plain3" } } });
    const gid = await setupGroup(w.app, "gsj-2");
    for (const u of ["uj2", "uj3"]) {
      const t = await makeSession(u, [{ id: "gsj-2", name: "S" }]);
      expect((await api(w.app, t)("POST", `/api/statics/${gid}/join`)).status).toBe(200);
    }
    const names = Object.fromEntries((await members(gid)).map((m: any) => [m.discord_user_id, m.display_name]));
    expect(names).toEqual({ uj2: "Global", uj3: "plain3" });
  });

  it("is refused when the server is not in the user's list; nothing written", async () => {
    const w = world();
    const gid = await setupGroup(w.app, "gsj-3");
    const token = await makeSession("uj4", [{ id: "other", name: "S" }]);
    const res = await api(w.app, token)("POST", `/api/statics/${gid}/join`);
    expect(res.status).toBe(403);
    expect((await res.json<any>()).error).toBe("not_in_server");
    expect(await members(gid)).toEqual([]);
    expect(w.discord.count("getMemberInfo")).toBe(0);
  });

  it("is refused when the live check says the user left the server", async () => {
    const w = world({ roles: { uj5: null } });
    const gid = await setupGroup(w.app, "gsj-4");
    const token = await makeSession("uj5", [{ id: "gsj-4", name: "S" }]);
    const res = await api(w.app, token)("POST", `/api/statics/${gid}/join`);
    expect(res.status).toBe(403);
    expect((await res.json<any>()).error).toBe("not_in_server");
    expect(await members(gid)).toEqual([]);
  });

  it("is refused without the raider role and writes nothing; allowed with it", async () => {
    const w = world({ roles: { "uj6-no": ["other"], "uj6-yes": ["rr9"] } });
    const gid = await setupGroup(w.app, "gsj-5", { raider_role: "rr9" });
    const no = await makeSession("uj6-no", [{ id: "gsj-5", name: "S" }]);
    const res = await api(w.app, no)("POST", `/api/statics/${gid}/join`);
    expect(res.status).toBe(403);
    expect((await res.json<any>()).error).toBe("missing_role");
    expect(await members(gid)).toEqual([]);

    const yes = await makeSession("uj6-yes", [{ id: "gsj-5", name: "S" }]);
    expect((await api(w.app, yes)("POST", `/api/statics/${gid}/join`)).status).toBe(200);
    expect((await members(gid)).length).toBe(1);
  });

  it("an unknown or malformed group id is 404", async () => {
    const w = world();
    const token = await makeSession("uj7", []);
    for (const id of ["999999", "abc", "1.5", "-3"])
      expect((await api(w.app, token)("POST", `/api/statics/${id}/join`)).status, id).toBe(404);
  });

  it("joining again leaves the member, availability and notify settings untouched", async () => {
    const w = world();
    const gid = await setupGroup(w.app, "gsj-6");
    const token = await makeSession("uj8", [{ id: "gsj-6", name: "S" }]);
    await api(w.app, token)("POST", `/api/statics/${gid}/join`);
    const call = api(w.app, token, gid);
    const now = Math.floor(Date.now() / 3_600_000);
    await call("PUT", "/api/availability", { from: now, to: now + 50, slots: [now + 1, now + 2] });
    await call("PUT", "/api/notify", { dm: false });
    const before = await env.DB.prepare("SELECT * FROM members WHERE group_id = ?").bind(gid).first<any>();

    const again = await api(w.app, token)("POST", `/api/statics/${gid}/join`);
    expect(again.status).toBe(200);
    expect(await env.DB.prepare("SELECT * FROM members WHERE group_id = ?").bind(gid).first()).toEqual(before);
    const week = await (await call("GET", `/api/week?from=${now}&to=${now + 50}`)).json<any>();
    expect(week.mine).toEqual([now + 1, now + 2]);
    expect((await (await call("GET", "/api/me")).json<any>()).notifyDm).toBe(false);
  });

  it("needs a session", async () => {
    const w = world();
    expect((await api(w.app, null)("POST", "/api/statics/1/join")).status).toBe(401);
  });
});

describe("the raider gate is shared with /register", () => {
  it("canJoin: no gate lets everyone in; a gate needs the role", () => {
    const base = { raiderRoleId: null } as any;
    expect(canJoin(base, [])).toEqual({ ok: true });
    expect(canJoin({ raiderRoleId: "r1" } as any, ["r1", "x"])).toEqual({ ok: true });
    expect(canJoin({ raiderRoleId: "r1" } as any, ["x"])).toEqual({ ok: false, roleId: "r1" });
    expect(canJoin({ raiderRoleId: "r1" } as any, [])).toEqual({ ok: false, roleId: "r1" });
  });
});

describe("DELETE /api/statics/:groupId/membership", () => {
  const register = (app: any, guildId: string, userId: string) =>
    app.fetch(signedInteraction(slash("register", { guildId, userId, nick: userId })), env);
  const memberId = async (gid: number, user: string) =>
    (await env.DB.prepare("SELECT id FROM members WHERE group_id = ? AND discord_user_id = ?").bind(gid, user).first<{ id: number }>())?.id;

  it("removes the member and their availability, keeps the static, its raids and other members", async () => {
    const w = world();
    const gid = await setupGroup(w.app, "gsd-1");
    await register(w.app, "gsd-1", "usd1");
    await register(w.app, "gsd-1", "usd2");
    const m1 = (await memberId(gid, "usd1"))!;
    const m2 = (await memberId(gid, "usd2"))!;
    await env.DB.prepare("INSERT INTO availability (member_id, slot) VALUES (?, 5), (?, 5)").bind(m1, m2).run();
    const raid = await insertRaid(env.DB, { groupId: gid, startSlot: 10, endSlot: 12, title: null, dutyId: null, dutyName: null, messageId: null, createdBy: m1 });
    const token = await makeSession("usd1");
    const res = await api(w.app, token)("DELETE", `/api/statics/${gid}/membership`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ groupId: gid, joined: false });
    expect(await memberId(gid, "usd1")).toBeUndefined();
    expect(await memberId(gid, "usd2")).toBe(m2);
    const left = (id: number) => env.DB.prepare("SELECT COUNT(*) AS n FROM availability WHERE member_id = ?").bind(id).first<{ n: number }>();
    expect((await left(m1))!.n).toBe(0);
    expect((await left(m2))!.n).toBe(1);
    const kept = await env.DB.prepare("SELECT created_by FROM raids WHERE id = ?").bind(raid.id).first<any>();
    expect(kept).toEqual({ created_by: null });
  });

  it("is idempotent: leaving twice, or a static never joined, is still 200 joined:false", async () => {
    const w = world();
    const gid = await setupGroup(w.app, "gsd-2");
    await register(w.app, "gsd-2", "usd3");
    const token = await makeSession("usd3");
    for (let i = 0; i < 2; i++) {
      const res = await api(w.app, token)("DELETE", `/api/statics/${gid}/membership`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ groupId: gid, joined: false });
    }
    const other = await setupGroup(w.app, "gsd-3");
    expect((await api(w.app, token)("DELETE", `/api/statics/${other}/membership`)).status).toBe(200);
  });

  it("needs a session, and a non-numeric or unknown id is 404", async () => {
    const w = world();
    expect((await api(w.app, null)("DELETE", "/api/statics/1/membership")).status).toBe(401);
    const token = await makeSession("usd4");
    expect((await api(w.app, token)("DELETE", "/api/statics/abc/membership")).status).toBe(404);
    expect((await api(w.app, token)("DELETE", "/api/statics/999999/membership")).status).toBe(404);
  });
});
