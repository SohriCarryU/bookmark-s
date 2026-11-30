CREATE TABLE IF NOT EXISTS bookmark_comments (
  id TEXT PRIMARY KEY,
  bookmark_id TEXT NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bookmark_comments_bookmark
  ON bookmark_comments(bookmark_id, created_at DESC, id DESC);

-- Rollbacks recreate bookmark rows. Retain current comments during that transaction.
CREATE TABLE IF NOT EXISTS bookmark_comment_revert_stash (
  guard_id TEXT NOT NULL REFERENCES operation_guards(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  bookmark_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (guard_id, id)
);

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0013_bookmark_comments','1');
