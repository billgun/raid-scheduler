import { describe, it, expect } from "vitest";
import { generateKey, hashKey } from "../src/lib/keys";

describe("keys", () => {
  it("generateKey is 43-char base64url and unique", () => {
    const a = generateKey(), b = generateKey();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });
  it("hashKey is stable 64-char hex", async () => {
    expect(await hashKey("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
