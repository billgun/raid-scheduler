-- Display-only cache of "holds the leader role", written whenever a live Discord check runs.
-- Authorization never reads it. NULL = never checked. ADD COLUMN only: members is never rebuilt.
ALTER TABLE members ADD COLUMN is_leader INTEGER;
