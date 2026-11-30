CREATE TABLE IF NOT EXISTS bookmark_votes (
  bookmark_id TEXT NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  vote INTEGER NOT NULL CHECK (vote IN (-1, 1)),
  PRIMARY KEY (bookmark_id, user_id)
);

-- The environment owner is a virtual account with no row in users.
CREATE INDEX IF NOT EXISTS bookmark_votes_by_user ON bookmark_votes(user_id);
CREATE TRIGGER IF NOT EXISTS bookmark_votes_on_user_delete AFTER DELETE ON users
BEGIN
  DELETE FROM bookmark_votes WHERE user_id = OLD.id;
END;

CREATE TABLE IF NOT EXISTS bookmark_vote_revert_stash (
  guard_id TEXT NOT NULL REFERENCES operation_guards(id) ON DELETE CASCADE,
  bookmark_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  vote INTEGER NOT NULL,
  PRIMARY KEY (guard_id, bookmark_id, user_id)
);

CREATE INDEX IF NOT EXISTS operation_changes_by_bookmark ON operation_changes(bookmark_id, operation_id);

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0015_bookmark_votes','1');
