CREATE TABLE IF NOT EXISTS bookmark_comment_likes (
  comment_id TEXT NOT NULL REFERENCES bookmark_comments(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  PRIMARY KEY (comment_id, user_id)
);

-- The environment owner can like comments without a row in users.
CREATE INDEX IF NOT EXISTS bookmark_comment_likes_by_user ON bookmark_comment_likes(user_id);
CREATE TRIGGER IF NOT EXISTS bookmark_comment_likes_on_user_delete AFTER DELETE ON users
BEGIN
  DELETE FROM bookmark_comment_likes WHERE user_id = OLD.id;
END;

CREATE TABLE IF NOT EXISTS bookmark_comment_like_revert_stash (
  guard_id TEXT NOT NULL,
  comment_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (guard_id, comment_id, user_id),
  FOREIGN KEY (guard_id, comment_id) REFERENCES bookmark_comment_revert_stash(guard_id, id) ON DELETE CASCADE
);

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0014_bookmark_comment_likes','1');
