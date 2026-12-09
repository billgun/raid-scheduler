import { describe, it, expect } from "vitest";
import { formatCode, generateLoginCode, normalizeCode, safeEqual } from "../src/lib/codes";

const ALPHABET = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/;

describe("login codes", () => {
  it("are 8 characters from the unambiguous alphabet", () => {
    for (let i = 0; i < 1000; i++) expect(generateLoginCode()).toMatch(ALPHABET);
  });

  it("are not all the same", () => {
    const seen = new Set(Array.from({ length: 50 }, () => generateLoginCode()));
    expect(seen.size).toBeGreaterThan(45);
  });

  it("use every symbol of the alphabet over enough samples (no unreachable characters)", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) for (const ch of generateLoginCode()) seen.add(ch);
    expect(seen.size).toBe(32);
  });

  it("are shown as XXXX-XXXX", () => {
    expect(formatCode("ABCD2345")).toBe("ABCD-2345");
  });

  it("are read back case-insensitively, ignoring spaces and dashes", () => {
    expect(normalizeCode(" abcd-2345 ")).toBe("ABCD2345");
    expect(normalizeCode("ab cd 23 45")).toBe("ABCD2345");
  });

  it("compare in constant time: equal, different, and different lengths", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("", "")).toBe(true);
  });
});
