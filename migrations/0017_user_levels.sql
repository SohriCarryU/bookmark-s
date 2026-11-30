ALTER TABLE submissions ADD COLUMN submitter_id TEXT;

-- Bind older recommendations only when their author was already this account.
UPDATE submissions SET submitter_id = (
  SELECT id FROM users WHERE username = submissions.created_by AND created_at <= submissions.created_at
)
WHERE created_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS submissions_by_submitter_status ON submissions(submitter_id,status,url);
CREATE INDEX IF NOT EXISTS bookmark_comments_by_author ON bookmark_comments(author_id,bookmark_id,id);

CREATE TABLE IF NOT EXISTS user_levels (
  user_id TEXT PRIMARY KEY,
  level INTEGER NOT NULL CHECK (level BETWEEN 1 AND 3)
);

CREATE VIEW IF NOT EXISTS user_level_progress AS
WITH accounts(id) AS (SELECT id FROM users UNION ALL SELECT 'owner'),
metrics AS (
  SELECT accounts.id AS user_id,
    (SELECT COUNT(DISTINCT url) FROM submissions WHERE submitter_id = accounts.id AND status = 'approved') AS approved_sites,
    (SELECT COUNT(*) FROM bookmark_comments comments JOIN bookmark_comment_likes likes ON likes.comment_id = comments.id
      WHERE comments.author_id = accounts.id AND likes.user_id != accounts.id) AS comment_likes
  FROM accounts
)
SELECT metrics.*, MAX(COALESCE(user_levels.level, 0), CASE
  WHEN approved_sites >= 10 AND comment_likes >= 10 THEN 3
  WHEN comment_likes >= 3 AND (approved_sites >= 3 OR user_levels.level >= 1) THEN 2
  WHEN approved_sites >= 3 THEN 1
  ELSE 0 END) AS level
FROM metrics LEFT JOIN user_levels ON user_levels.user_id = metrics.user_id;

INSERT OR IGNORE INTO user_levels (user_id,level) SELECT user_id,level FROM user_level_progress WHERE level > 0;

CREATE TRIGGER IF NOT EXISTS user_levels_on_user_delete AFTER DELETE ON users
BEGIN
  DELETE FROM user_levels WHERE user_id = OLD.id;
END;

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0017_user_levels','1');
