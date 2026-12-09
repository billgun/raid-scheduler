import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { createApp } from "../src/app";
import { allowAll, fakeDiscord, registerKey } from "./fakes";

const app = createApp({ discord: fakeDiscord(), verify: allowAll });
const call = (method: string, path: string, key: string | null, body?: string) =>
  app.fetch(
    new Request(`https://worker.test${path}`, {
      method,
      headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), "content-type": "application/json" },
      body,
    }),
    env,
  );
const put = (key: string | null, body: unknown) => call("PUT", "/api/notify", key, typeof body === "string" ? body : JSON.stringify(body));
const me = async (key: string) => (await call("GET", "/api/me", key)).json<any>();

describe("PUT /api/notify", () => {
  it("updates only the given fields and returns the new profile", async () => {
    const k1 = await registerKey(app, env, "gnt1", "u1");
    await registerKey(app, env, "gnt1", "u2");
    const res = await put(k1, { dm: false });
    expect(res.status).toBe(200);
    const out = await res.json<any>();
    expect(out).toMatchObject({ notifyChannel: true, notifyDm: false, memberCount: 2, dmOnCount: 1 });
    expect(typeof out.memberId).toBe("number");

    const out2 = await (await put(k1, { channel: false })).json<any>();
    expect(out2).toMatchObject({ notifyChannel: false, notifyDm: false, dmOnCount: 1 });
    const out3 = await (await put(k1, { channel: true, dm: true })).json<any>();
    expect(out3).toMatchObject({ notifyChannel: true, notifyDm: true, dmOnCount: 2 });
    expect(await me(k1)).toMatchObject({ notifyChannel: true, notifyDm: true });
  });

  it("only ever changes the caller", async () => {
    const k1 = await registerKey(app, env, "gnt2", "u1");
    const k2 = await registerKey(app, env, "gnt2", "u2");
    const other = await registerKey(app, env, "gnt2other", "u3");
    await put(k1, { dm: false, channel: false });
    expect(await me(k2)).toMatchObject({ notifyChannel: true, notifyDm: true });
    expect(await me(other)).toMatchObject({ notifyChannel: true, notifyDm: true });
  });

  it("rejects empty, non-boolean and malformed bodies with 400 invalid_body", async () => {
    const key = await registerKey(app, env, "gnt3", "u1");
    for (const bad of [{}, { dm: "off" }, { channel: 1 }, { dm: null }, [], "null", "{oops", { other: true }]) {
      const res = await put(key, bad);
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect((await res.json<any>()).error).toBe("invalid_body");
    }
    expect(await me(key)).toMatchObject({ notifyChannel: true, notifyDm: true });
  });

  it("needs a valid key", async () => {
    expect((await put(null, { dm: false })).status).toBe(401);
    expect((await put("x".repeat(43), { dm: false })).status).toBe(401);
  });
});
