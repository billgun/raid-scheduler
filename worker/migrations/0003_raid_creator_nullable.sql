-- A member who created a raid could not be removed or unregister: raids.created_by had no ON DELETE
-- action. Rebuild the table so the raid stays and created_by becomes NULL. Nothing references raids.
CREATE TABLE raids_new (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  start_slot INTEGER NOT NULL,
  end_slot INTEGER NOT NULL,
  title TEXT,
  duty_id INTEGER,
  duty_name TEXT,
  status TEXT NOT NULL CHECK (status IN ('confirmed','cancelled')),
  discord_message_id TEXT,
  created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO raids_new SELECT id, group_id, start_slot, end_slot, title, duty_id, duty_name, status, discord_message_id, created_by, created_at FROM raids;
DROP TABLE raids;
ALTER TABLE raids_new RENAME TO raids;
