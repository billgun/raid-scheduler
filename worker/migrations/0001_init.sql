CREATE TABLE groups (
  id INTEGER PRIMARY KEY,
  guild_id TEXT UNIQUE NOT NULL,
  announce_channel_id TEXT NOT NULL,
  leader_role_id TEXT NOT NULL,
  announce_post INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE members (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  discord_user_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  key_hash TEXT UNIQUE NOT NULL,
  notify_channel INTEGER NOT NULL DEFAULT 1,
  notify_dm INTEGER NOT NULL DEFAULT 1,
  dm_channel_id TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE(group_id, discord_user_id)
);
CREATE TABLE availability (
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL,
  PRIMARY KEY (member_id, slot)
);
CREATE TABLE raids (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  start_slot INTEGER NOT NULL,
  end_slot INTEGER NOT NULL,
  title TEXT,
  duty_id INTEGER,
  duty_name TEXT,
  status TEXT NOT NULL CHECK (status IN ('confirmed','cancelled')),
  discord_message_id TEXT,
  created_by INTEGER NOT NULL REFERENCES members(id),
  created_at INTEGER NOT NULL
);
