-- Discord sign-in. Logins are short-lived and single use; sessions are what the plugin keeps.
-- Only hashes are stored (code_hash, token_hash). members is deliberately not touched: rebuilding it would
-- cascade-delete every availability row.
ALTER TABLE groups ADD COLUMN name TEXT;

CREATE TABLE logins (
  id TEXT PRIMARY KEY,
  state TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','consumed','dead')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  code_hash TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  discord_user_id TEXT,
  display_name TEXT,
  guilds_json TEXT,
  client_hash TEXT -- sha256 of the caller's IP, to cap pending logins per client; never the IP itself
);
CREATE INDEX logins_expires ON logins(expires_at);

CREATE TABLE sessions (
  id INTEGER PRIMARY KEY,
  token_hash TEXT UNIQUE NOT NULL,
  discord_user_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  guilds_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(discord_user_id);
CREATE INDEX sessions_expires ON sessions(expires_at);
