import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { createApp } from "../src/app";
import { formatRaid, notifyRaid } from "../src/notify";
import { allowAll, fakeDiscord, authHeaders, registerKey, signedInteraction, slash, type FakeOpts } from "./fakes";

const now = Math.floor(Date.now() / 3_600_000);
const start = now + 24;

/** A guild with leader u1 (holds leaderRole) and plain members u2, u3. */
async function world(guild: string, opts: FakeOpts = {}) {
  const discord = fakeDiscord({ roles: { u1: ["leaderRole"] }, ...opts });
  const app = createApp({ discord, verify: allowAll });
  const keys = {
    u1: await registerKey(app, env, guild, "u1", "Lead"),
    u2: await registerKey(app, env, guild, "u2", "Bo"),
    u3: await registerKey(app, env, guild, "u3", "Cy"),
  };
  const slashAs = async (name: string, o: Parameters<typeof slash>[1]) =>
    app.fetch(signedInteraction(slash(name, { guildId: guild, ...o })), env);
  const call = (method: string, path: string, key: string, body?: unknown) =>
    app.fetch(
      new Request(`https://worker.test${path}`, {
        method,
        headers: { ...authHeaders(key), "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
    );
  const confirm = (key: string, body: unknown) => call("POST", "/api/raids", key, body);
  const raidRows = async () =>
    (
      await env.DB.prepare(
        "SELECT r.* FROM raids r JOIN groups g ON g.id = r.group_id WHERE g.guild_id = ? ORDER BY r.id",
      )
        .bind(guild)
        .all<any>()
    ).results;
  return { discord, app, keys, slashAs, call, confirm, raidRows };
}

const channelPosts = (d: ReturnType<typeof fakeDiscord>) =>
  d.calls.filter((c) => c.fn === "createMessage" && !String(c.args[0]).startsWith("dm-"));
const dmPosts = (d: ReturnType<typeof fakeDiscord>) =>
  d.calls.filter((c) => c.fn === "createMessage" && String(c.args[0]).startsWith("dm-"));

describe("formatRaid", () => {
  it("matches the exact format", () => {
    expect(formatRaid({ startSlot: 10, endSlot: 13, title: "prog", dutyName: "P9S" })).toBe(
      "📅 **Raid confirmed** — P9S — prog\n<t:36000:F> → <t:46800:t> (<t:36000:R>)",
    );
    expect(formatRaid({ startSlot: 10, endSlot: 13 })).toBe(
      "📅 **Raid confirmed**\n<t:36000:F> → <t:46800:t> (<t:36000:R>)",
    );
    expect(formatRaid({ startSlot: 10, endSlot: 13, title: "t" }, "cancelled")).toBe(
      "❌ **Raid cancelled** — t\n<t:36000:F> → <t:46800:t> (<t:36000:R>)",
    );
  });
});

describe("POST /api/raids: auth and validation", () => {
  it("a non-leader → 403 and nothing is posted", async () => {
    const w = await world("gr-a");
    const res = await w.confirm(w.keys.u2, { startSlot: start, endSlot: start + 2 });
    expect(res.status).toBe(403);
    expect((await res.json<any>()).error).toBe("forbidden");
    expect(w.discord.count("createMessage")).toBe(0);
  });

  it("confirm re-checks leader role", async () => {
    const w = await world("gr-b");
    const me = await (await w.call("GET", "/api/me", w.keys.u1)).json<any>();
    expect(me.isLeader).toBe(true);
    w.discord.opts.roles.u1 = []; // lost the role after the window opened
    const res = await w.confirm(w.keys.u1, { startSlot: start, endSlot: start + 2 });
    expect(res.status).toBe(403);
    expect(await w.raidRows()).toEqual([]);
    expect(w.discord.count("createMessage")).toBe(0);
  });

  it("rejects bad bodies with 400", async () => {
    const w = await world("gr-c");
    const bad = [
      { startSlot: start, endSlot: start }, // end <= start
      { startSlot: start, endSlot: start - 1 },
      { startSlot: start, endSlot: start + 13 }, // longer than 12
      { startSlot: start, endSlot: start + 2, title: "x".repeat(101) },
      { startSlot: start, endSlot: start + 2, dutyName: "x".repeat(101) },
      { startSlot: 1.5, endSlot: 4 },
      { startSlot: start, endSlot: start + 2, title: 5 },
      { startSlot: start, endSlot: start + 2, dutyId: "a" },
      { endSlot: start + 2 },
    ];
    for (const b of bad) expect((await w.confirm(w.keys.u1, b)).status, JSON.stringify(b)).toBe(400);
    expect((await w.call("POST", "/api/raids", w.keys.u1, undefined)).status).toBe(400);
    expect(await w.raidRows()).toEqual([]);
    expect(w.discord.count("createMessage")).toBe(0);
  });

  it("accepts exactly 12 slots, 100-char title and 100-char duty name", async () => {
    const w = await world("gr-d");
    const res = await w.confirm(w.keys.u1, {
      startSlot: start, endSlot: start + 12, title: "t".repeat(100), dutyId: 1, dutyName: "d".repeat(100),
    });
    expect(res.status).toBe(200);
  });
});

describe("POST /api/raids: notifications", () => {
  it("posts one channel message mentioning only notifyChannel members, DMs only notifyDm members, saves the message id", async () => {
    const w = await world("gr-e");
    await w.slashAs("notify", { userId: "u2", options: { channel: "off" } });
    await w.slashAs("notify", { userId: "u3", options: { dm: "off" } });
    const res = await w.confirm(w.keys.u1, { startSlot: start, endSlot: start + 3, title: "prog", dutyId: 7, dutyName: "P9S" });
    expect(res.status).toBe(200);
    const out = await res.json<any>();
    expect(out.dmFailed).toEqual([]);
    expect(out.raid).toMatchObject({ startSlot: start, endSlot: start + 3, title: "prog", dutyName: "P9S", status: "confirmed" });

    const posts = channelPosts(w.discord);
    expect(posts).toHaveLength(1);
    const [channelId, body] = posts[0].args as [string, any];
    expect(channelId).toBe("chan");
    expect(body.content).toContain("<@u1>");
    expect(body.content).toContain("<@u3>");
    expect(body.content).not.toContain("<@u2>");
    expect(body.content.startsWith(formatRaid({ startSlot: start, endSlot: start + 3, title: "prog", dutyName: "P9S" }))).toBe(true);
    expect(body.allowed_mentions).toEqual({ users: ["u1", "u3"] });

    const dms = dmPosts(w.discord);
    expect(dms.map((c) => c.args[0]).sort()).toEqual(["dm-u1", "dm-u2"]);
    expect((dms[0].args[1] as any).content).toContain("https://discord.com/channels/gr-e/chan/msg1");

    const rows = await w.raidRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ discord_message_id: "msg1", status: "confirmed", duty_id: 7, duty_name: "P9S" });
  });

  it("announcePost=false → no channel message, DMs still go out, message id is null", async () => {
    const w = await world("gr-f");
    await w.slashAs("announce", { userId: "u1", roles: ["leaderRole"], options: { post: "off" } });
    const res = await w.confirm(w.keys.u1, { startSlot: start, endSlot: start + 2 });
    expect(res.status).toBe(200);
    expect(channelPosts(w.discord)).toHaveLength(0);
    const dms = dmPosts(w.discord);
    expect(dms).toHaveLength(3);
    expect((dms[0].args[1] as any).content).not.toContain("discord.com/channels");
    expect((await w.raidRows())[0].discord_message_id).toBeNull();
  });

  it("a DM failure for one user → 200 with dmFailed; DM channels are created once per user in total", async () => {
    const w = await world("gr-g", { failDmFor: new Set(["u2"]) });
    const first = await w.confirm(w.keys.u1, { startSlot: start, endSlot: start + 2 });
    expect(first.status).toBe(200);
    expect((await first.json<any>()).dmFailed).toEqual(["Bo"]);
    const second = await w.confirm(w.keys.u1, { startSlot: start + 4, endSlot: start + 6 });
    expect((await second.json<any>()).dmFailed).toEqual(["Bo"]);
    for (const u of ["u1", "u2", "u3"]) {
      expect(w.discord.calls.filter((c) => c.fn === "createDmChannel" && c.args[0] === u)).toHaveLength(1);
    }
    expect(await w.raidRows()).toHaveLength(2);
  });

  it("channel post failure saves nothing", async () => {
    const w = await world("gr-h", { failChannel: true });
    const res = await w.confirm(w.keys.u1, { startSlot: start, endSlot: start + 2 });
    expect(res.status).toBe(502);
    expect((await res.json<any>()).error).toBe("discord_post_failed");
    expect(await w.raidRows()).toEqual([]);
    expect(dmPosts(w.discord)).toHaveLength(0);
  });

  it("title cannot ping", async () => {
    const w = await world("gr-i");
    const res = await w.confirm(w.keys.u1, { startSlot: start, endSlot: start + 2, title: "@everyone <@999>", dutyName: "<@&5> @here" });
    expect(res.status).toBe(200);
    const body = channelPosts(w.discord)[0].args[1] as any;
    expect(body.content).toContain("@everyone <@999>");
    expect(body.allowed_mentions).toEqual({ users: ["u1", "u2", "u3"] });
    expect(body.allowed_mentions.parse).toBeUndefined();
    for (const dm of dmPosts(w.discord)) expect((dm.args[1] as any).allowed_mentions).toEqual({ users: [] });
  });
});

describe("POST /api/raids: overlap guard", () => {
  const book = (w: Awaited<ReturnType<typeof world>>, s: number, e: number) => w.confirm(w.keys.u1, { startSlot: s, endSlot: e });

  it("rejects a raid overlapping a confirmed one with 409, posting and saving nothing", async () => {
    const w = await world("gr-o1");
    expect((await book(w, start, start + 4)).status).toBe(200);
    w.discord.calls.length = 0;
    for (const [s, e] of [[start, start + 4], [start + 2, start + 6], [start - 2, start + 1], [start + 1, start + 2], [start - 3, start + 9]]) {
      const res = await book(w, s, e);
      expect(res.status, `${s}-${e}`).toBe(409);
      expect((await res.json<any>()).error).toBe("raid_overlaps");
    }
    expect(w.discord.count("createMessage")).toBe(0);
    expect(await w.raidRows()).toHaveLength(1);
  });

  it("allows back-to-back raids (end == next start)", async () => {
    const w = await world("gr-o2");
    expect((await book(w, start, start + 2)).status).toBe(200);
    expect((await book(w, start + 2, start + 4)).status).toBe(200);
    expect((await book(w, start - 2, start)).status).toBe(200);
  });

  it("a cancelled raid no longer blocks its time", async () => {
    const w = await world("gr-o3");
    const out = await (await book(w, start, start + 3)).json<any>();
    expect((await book(w, start, start + 3)).status).toBe(409);
    expect((await w.call("DELETE", `/api/raids/${out.raid.id}`, w.keys.u1)).status).toBe(200);
    expect((await book(w, start, start + 3)).status).toBe(200);
  });

  it("another group's raid does not block", async () => {
    const a = await world("gr-o4a");
    const b = await world("gr-o4b");
    expect((await book(a, start, start + 3)).status).toBe(200);
    expect((await book(b, start, start + 3)).status).toBe(200);
  });
});

describe("DELETE /api/raids/:id", () => {
  async function confirmed(guild: string, opts?: FakeOpts) {
    const w = await world(guild, opts);
    const out = await (await w.confirm(w.keys.u1, { startSlot: start, endSlot: start + 2, title: "prog" })).json<any>();
    w.discord.calls.length = 0;
    return { w, id: out.raid.id as number };
  }

  it("edits the original message and posts the reply, DMs members; a second cancel → 409", async () => {
    const { w, id } = await confirmed("gr-j");
    const res = await w.call("DELETE", `/api/raids/${id}`, w.keys.u1);
    expect(res.status).toBe(200);
    const out = await res.json<any>();
    expect(out.raid).toMatchObject({ id, status: "cancelled" });
    expect(out.dmFailed).toEqual([]);

    const edit = w.discord.calls.find((c) => c.fn === "editMessage")!;
    expect(edit.args.slice(0, 2)).toEqual(["chan", "msg1"]);
    expect(String(edit.args[2]).startsWith("❌ **Raid cancelled** — prog")).toBe(true);
    expect(String(edit.args[2])).not.toContain("<@u");
    const posts = channelPosts(w.discord);
    expect(posts).toHaveLength(1);
    expect((posts[0].args[1] as any).content.startsWith("❌ **Raid cancelled** — prog")).toBe(true);
    expect((posts[0].args[1] as any).allowed_mentions).toEqual({ users: ["u1", "u2", "u3"] });
    expect(dmPosts(w.discord)).toHaveLength(3);
    expect((dmPosts(w.discord)[0].args[1] as any).content).toContain("discord.com/channels/gr-j/chan/msg1");

    const again = await w.call("DELETE", `/api/raids/${id}`, w.keys.u1);
    expect(again.status).toBe(409);
    expect((await w.raidRows())[0].status).toBe("cancelled");
  });

  it("non-leader → 403; raid in another group → 404; unknown id → 404", async () => {
    const { w, id } = await confirmed("gr-k");
    expect((await w.call("DELETE", `/api/raids/${id}`, w.keys.u2)).status).toBe(403);
    expect((await w.raidRows())[0].status).toBe("confirmed");

    const other = await world("gr-k2", { roles: { u1: ["leaderRole"] } });
    expect((await other.call("DELETE", `/api/raids/${id}`, other.keys.u1)).status).toBe(404);
    expect((await w.raidRows())[0].status).toBe("confirmed");
    expect((await w.call("DELETE", "/api/raids/999999", w.keys.u1)).status).toBe(404);
    expect((await w.call("DELETE", "/api/raids/abc", w.keys.u1)).status).toBe(404);
  });

  it("cancel re-checks the leader role too", async () => {
    const { w, id } = await confirmed("gr-l");
    w.discord.opts.roles.u1 = [];
    expect((await w.call("DELETE", `/api/raids/${id}`, w.keys.u1)).status).toBe(403);
  });

  it("channel post failure on cancel leaves the raid confirmed", async () => {
    const { w, id } = await confirmed("gr-m");
    w.discord.opts.failChannel = true;
    const res = await w.call("DELETE", `/api/raids/${id}`, w.keys.u1);
    expect(res.status).toBe(502);
    expect((await w.raidRows())[0].status).toBe("confirmed");
  });
});

describe("notifyRaid", () => {
  it("returns messageId null when the channel post is off", async () => {
    const w = await world("gr-n");
    const g = (await env.DB.prepare("SELECT id FROM groups WHERE guild_id='gr-n'").first<any>())!;
    const { getGroupByGuild } = await import("../src/db/groups");
    const { listMembers } = await import("../src/db/members");
    const group = { ...(await getGroupByGuild(env.DB, "gr-n"))!, announcePost: false };
    const r = await notifyRaid(w.discord, env.DB, group, await listMembers(env.DB, g.id), "hi");
    expect(r).toEqual({ messageId: null, dmFailed: [] });
  });
});


describe("formatRaid reminder", () => {
  it("has the reminder heading and the same time line", () => {
    expect(formatRaid({ startSlot: 10, endSlot: 13, title: "prog", dutyName: "P9S" }, "reminder")).toBe(
      "⏰ **Raid reminder** — P9S — prog\n<t:36000:F> → <t:46800:t> (<t:36000:R>)",
    );
  });
});

describe("POST /api/raids/:id/remind", () => {
  async function booked(guild: string, opts?: FakeOpts, body: Record<string, unknown> = {}) {
    const w = await world(guild, opts);
    const out = await (await w.confirm(w.keys.u1, { startSlot: start, endSlot: start + 2, title: "prog", ...body })).json<any>();
    w.discord.calls.length = 0;
    return { w, id: out.raid.id as number };
  }
  const remind = (w: Awaited<ReturnType<typeof world>>, key: string, id: number | string) =>
    w.call("POST", `/api/raids/${id}/remind`, key);

  it("posts a fresh reminder: pings per notifyChannel, DMs per notifyDm, original untouched", async () => {
    const { w, id } = await booked("gr-rm1");
    await w.slashAs("notify", { userId: "u2", options: { channel: "off" } });
    await w.slashAs("notify", { userId: "u3", options: { dm: "off" } });
    const before = (await w.raidRows())[0];
    const res = await remind(w, w.keys.u1, id);
    expect(res.status).toBe(200);
    const out = await res.json<any>();
    expect(out.dmFailed).toEqual([]);
    expect(out.raid).toMatchObject({ id, status: "confirmed", title: "prog" });

    const posts = channelPosts(w.discord);
    expect(posts).toHaveLength(1);
    const body = posts[0].args[1] as any;
    expect(body.content.startsWith(formatRaid({ startSlot: start, endSlot: start + 2, title: "prog" }, "reminder"))).toBe(true);
    expect(body.content).toContain("<@u1>");
    expect(body.content).toContain("<@u3>");
    expect(body.content).not.toContain("<@u2>");
    expect(body.allowed_mentions).toEqual({ users: ["u1", "u3"] });
    expect(w.discord.count("editMessage")).toBe(0);

    const dms = dmPosts(w.discord);
    expect(dms.map((c) => c.args[0]).sort()).toEqual(["dm-u1", "dm-u2"]);
    expect((dms[0].args[1] as any).content).toMatch(/https:\/\/discord\.com\/channels\/gr-rm1\/\S+\/msg\d+$/);

    const after = (await w.raidRows())[0];
    expect(after).toEqual(before); // message id and status unchanged
    expect(await w.raidRows()).toHaveLength(1);
  });

  it("with announcePost off sends DMs only", async () => {
    const { w, id } = await booked("gr-rm2");
    await w.slashAs("announce", { userId: "u1", roles: ["leaderRole"], options: { post: "off" } });
    expect((await remind(w, w.keys.u1, id)).status).toBe(200);
    expect(channelPosts(w.discord)).toHaveLength(0);
    expect(dmPosts(w.discord)).toHaveLength(3);
  });

  it("returns names whose DMs failed", async () => {
    const { w, id } = await booked("gr-rm3", { failDmFor: new Set(["u2"]) });
    const out = await (await remind(w, w.keys.u1, id)).json<any>();
    expect(out.dmFailed).toEqual(["Bo"]);
  });

  it("a non-leader or a lost role → 403, nothing sent", async () => {
    const { w, id } = await booked("gr-rm4");
    expect((await remind(w, w.keys.u2, id)).status).toBe(403);
    w.discord.opts.roles.u1 = [];
    expect((await remind(w, w.keys.u1, id)).status).toBe(403);
    expect(w.discord.count("createMessage")).toBe(0);
  });

  it("a cancelled raid → 409 raid_cancelled, nothing sent", async () => {
    const { w, id } = await booked("gr-rm5");
    await w.call("DELETE", `/api/raids/${id}`, w.keys.u1);
    w.discord.calls.length = 0;
    const res = await remind(w, w.keys.u1, id);
    expect(res.status).toBe(409);
    expect((await res.json<any>()).error).toBe("raid_cancelled");
    expect(w.discord.count("createMessage")).toBe(0);
  });

  it("an ended raid → 409 raid_over, nothing sent", async () => {
    const { w, id } = await booked("gr-rm6", undefined, { startSlot: now - 10, endSlot: now - 8 });
    const res = await remind(w, w.keys.u1, id);
    expect(res.status).toBe(409);
    expect((await res.json<any>()).error).toBe("raid_over");
    expect(w.discord.count("createMessage")).toBe(0);
  });

  it("a raid that has started but not ended can be reminded", async () => {
    const { w, id } = await booked("gr-rm7", undefined, { startSlot: now - 1, endSlot: now + 2 });
    expect((await remind(w, w.keys.u1, id)).status).toBe(200);
  });

  it("another group's raid, an unknown id or a bad id → 404", async () => {
    const { w, id } = await booked("gr-rm8");
    const other = await world("gr-rm8b", { roles: { u1: ["leaderRole"] } });
    expect((await remind(other, other.keys.u1, id)).status).toBe(404);
    expect((await remind(w, w.keys.u1, 999999)).status).toBe(404);
    expect((await remind(w, w.keys.u1, "abc")).status).toBe(404);
    expect(other.discord.count("createMessage")).toBe(0);
  });

  it("a channel post failure → 502 discord_post_failed, no DMs", async () => {
    const { w, id } = await booked("gr-rm9");
    w.discord.opts.failChannel = true;
    const res = await remind(w, w.keys.u1, id);
    expect(res.status).toBe(502);
    expect((await res.json<any>()).error).toBe("discord_post_failed");
    expect(dmPosts(w.discord)).toHaveLength(0);
  });
});
