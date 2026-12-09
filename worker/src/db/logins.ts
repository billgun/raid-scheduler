export const LOGIN_TTL_MS = 10 * 60_000;
export const MAX_CODE_ATTEMPTS = 5;
export const MAX_PENDING_LOGINS = 200;
export const MAX_PENDING_PER_CLIENT = 5;

export type Login = {
  id: string;
  state: string;
  status: "pending" | "approved" | "consumed" | "dead";
  expiresAt: number;
  codeHash: string | null;
  attempts: number;
  discordUserId: string | null;
  displayName: string | null;
  guildsJson: string | null;
};

type LoginRow = {
  id: string; state: string; status: Login["status"]; expires_at: number; code_hash: string | null;
  attempts: number; discord_user_id: string | null; display_name: string | null; guilds_json: string | null;
};

const toLogin = (r: LoginRow): Login => ({
  id: r.id, state: r.state, status: r.status, expiresAt: r.expires_at, codeHash: r.code_hash,
  attempts: r.attempts, discordUserId: r.discord_user_id, displayName: r.display_name, guildsJson: r.guilds_json,
});

const changed = (r: D1Result) => (r.meta.changes ?? 0) === 1;

export async function pruneExpired(db: D1Database, nowMs: number): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM logins WHERE expires_at <= ?").bind(nowMs),
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(nowMs),
  ]);
}

export async function countPending(db: D1Database, nowMs: number): Promise<number> {
  const r = await db.prepare("SELECT COUNT(*) AS n FROM logins WHERE status = 'pending' AND expires_at > ?").bind(nowMs).first<{ n: number }>();
  return r?.n ?? 0;
}

export async function countPendingForClient(db: D1Database, clientHash: string, nowMs: number): Promise<number> {
  const r = await db
    .prepare("SELECT COUNT(*) AS n FROM logins WHERE status = 'pending' AND expires_at > ? AND client_hash = ?")
    .bind(nowMs, clientHash)
    .first<{ n: number }>();
  return r?.n ?? 0;
}

export async function createLogin(db: D1Database, id: string, state: string, nowMs: number, clientHash: string | null = null): Promise<void> {
  await db
    .prepare("INSERT INTO logins (id, state, status, created_at, expires_at, client_hash) VALUES (?, ?, 'pending', ?, ?, ?)")
    .bind(id, state, nowMs, nowMs + LOGIN_TTL_MS, clientHash)
    .run();
}

export async function getLoginById(db: D1Database, id: string): Promise<Login | null> {
  const r = await db.prepare("SELECT * FROM logins WHERE id = ?").bind(id).first<LoginRow>();
  return r ? toLogin(r) : null;
}

export async function getLoginByState(db: D1Database, state: string): Promise<Login | null> {
  const r = await db.prepare("SELECT * FROM logins WHERE state = ?").bind(state).first<LoginRow>();
  return r ? toLogin(r) : null;
}

/** Only a still-pending login can be killed, so a stray duplicate callback never damages an approved one. */
export async function markDead(db: D1Database, id: string): Promise<void> {
  await db.prepare("UPDATE logins SET status = 'dead' WHERE id = ? AND status = 'pending'").bind(id).run();
}

/** pending → approved, once. False if it was no longer pending (a racing second callback). */
export async function approveLogin(
  db: D1Database,
  id: string,
  v: { codeHash: string; discordUserId: string; displayName: string; guildsJson: string },
): Promise<boolean> {
  return changed(
    await db
      .prepare(
        "UPDATE logins SET status = 'approved', code_hash = ?, discord_user_id = ?, display_name = ?, guilds_json = ? WHERE id = ? AND status = 'pending'",
      )
      .bind(v.codeHash, v.discordUserId, v.displayName, v.guildsJson, id)
      .run(),
  );
}

/**
 * Uses up one of the 5 guesses BEFORE the code is compared, in a single statement, so parallel requests cannot
 * get more than 5 guesses in total. False: not approved, expired, or no guesses left.
 */
export async function reserveAttempt(db: D1Database, id: string, nowMs: number): Promise<boolean> {
  return changed(
    await db
      .prepare("UPDATE logins SET attempts = attempts + 1 WHERE id = ? AND status = 'approved' AND attempts < ? AND expires_at > ?")
      .bind(id, MAX_CODE_ATTEMPTS, nowMs)
      .run(),
  );
}

/** After a wrong guess: kill the login once the last guess is used. */
export async function killIfOutOfAttempts(db: D1Database, id: string): Promise<boolean> {
  const r = await db
    .prepare("UPDATE logins SET status = 'dead' WHERE id = ? AND status = 'approved' AND attempts >= ?")
    .bind(id, MAX_CODE_ATTEMPTS)
    .run();
  return changed(r);
}

/** approved → consumed, once. */
export async function consumeLogin(db: D1Database, id: string): Promise<boolean> {
  return changed(await db.prepare("UPDATE logins SET status = 'consumed' WHERE id = ? AND status = 'approved'").bind(id).run());
}
