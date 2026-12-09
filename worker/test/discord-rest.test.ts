import { afterEach, describe, it, expect, vi } from "vitest";
import { DiscordError, makeDiscordApi } from "../src/discord/rest";

afterEach(() => vi.unstubAllGlobals());

describe("makeDiscordApi", () => {
  it("sends bot auth to the v10 base and returns JSON", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ id: "m1" }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    const api = makeDiscordApi("tok");
    expect(await api.createMessage("c1", { content: "hi", allowed_mentions: { users: [] } })).toEqual({ id: "m1" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://discord.com/api/v10/channels/c1/messages");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bot tok");
  });
  it("throws DiscordError with status and code on non-2xx", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ code: 50007 }), { status: 403 })));
    const err = await makeDiscordApi("t").createDmChannel("u").catch((e) => e);
    expect(err).toBeInstanceOf(DiscordError);
    expect(err).toMatchObject({ status: 403, code: 50007 });
  });
  it("getMemberRoles returns null when the user left the guild (404)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ code: 10007 }), { status: 404 })));
    expect(await makeDiscordApi("t").getMemberRoles("g", "u")).toBeNull();
  });
});
