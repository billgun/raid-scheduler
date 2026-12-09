// One-time sign-in codes: 8 characters from 32 unambiguous symbols (no 0/O, 1/I). 32 divides 256, so taking
// the low 5 bits of a random byte is unbiased. About 40 bits, backed by a 5-attempt limit per login.
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export function generateLoginCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => ALPHABET[b & 31]).join("");
}

/** "ABCD2345" → "ABCD-2345" for display. */
export function formatCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** What the user typed → the canonical form: upper case, spaces and dashes dropped. */
export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, "");
}

/** Constant-time equality for strings (false at once only when the lengths differ). */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
