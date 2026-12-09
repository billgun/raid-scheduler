import { hashKey } from "../lib/keys";

export const SESSION_TTL_MS = 30 * 86_400_000;

export type Session = {
  id: number;
  discordUserId: string;
  displayName: string;
  guildsJson: string;
  lastUsedAt: number;
  expiresAt: number;
};

export async function createSession(
  db: D1Database,
  token: string,
  v: { discordUserId: string; displayName: string; guildsJson: string },
  nowMs: number,
): Promise<void> {
  await db
    .prepare(
      "INSERT INTO sessions (token_hash, discord_user_id, display_name, guilds_json, created_at, last_used_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(await hashKey(token), v.discordUserId, v.displayName, v.guildsJson, nowMs, nowMs, nowMs + SESSION_TTL_MS)
    .run();
}

/** The unexpired session for a bearer token, or null. */
export async function getSessionByToken(db: D1Database, token: string, nowMs: number): Promise<Session | null> {
  const r = await db
    .prepare("SELECT id, discord_user_id, display_name, guilds_json, last_used_at, expires_at FROM sessions WHERE token_hash = ? AND expires_at > ?")
    .bind(await hashKey(token), nowMs)
    .first<{ id: number; discord_user_id: string; display_name: string; guilds_json: string; last_used_at: number; expires_at: number }>();
  return r
    ? { id: r.id, discordUserId: r.discord_user_id, displayName: r.display_name, guildsJson: r.guilds_json, lastUsedAt: r.last_used_at, expiresAt: r.expires_at }
    : null;
}

/** Sliding expiry: another 30 days from now. Callers only do this when last use was over a day ago. */
export async function touchSession(db: D1Database, id: number, nowMs: number): Promise<void> {
  await db
    .prepare("UPDATE sessions SET last_used_at = ?, expires_at = ? WHERE id = ?")
    .bind(nowMs, nowMs + SESSION_TTL_MS, id)
    .run();
}

export async function deleteSession(db: D1Database, id: number): Promise<void> {
  await db.prepare("DELETE FROM sessions WHERE id = ?").bind(id).run();
}

/** Every session of one Discord user (all devices). Returns how many were removed. */
export async function deleteSessionsForUser(db: D1Database, discordUserId: string): Promise<number> {
  const r = await db.prepare("DELETE FROM sessions WHERE discord_user_id = ?").bind(discordUserId).run();
  return r.meta.changes ?? 0;
}

/** The token from "Authorization: Bearer <token>", or null. */
export function bearerToken(header: string | undefined | null): string | null {
  const m = /^Bearer (\S+)$/.exec(header ?? "");
  return m ? m[1] : null;
}
