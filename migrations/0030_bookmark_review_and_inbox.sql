-- Keep both review permissions for groups with the former combined grant.
UPDATE user_groups SET permissions = (
  SELECT json_group_array(value) FROM (
    SELECT value FROM json_each(user_groups.permissions) WHERE value != 'review_submissions'
    UNION SELECT 'review_user_submissions'
    UNION SELECT 'review_anonymous_submissions'
  )
) WHERE CASE WHEN json_valid(permissions) THEN json_type(permissions) = 'array' ELSE 0 END
  AND EXISTS (SELECT 1 FROM json_each(permissions) WHERE value = 'review_submissions');

ALTER TABLE submissions ADD COLUMN rejection_reason TEXT;

CREATE TABLE user_inbox_messages (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  read_at TEXT
);
CREATE INDEX user_inbox_messages_by_user ON user_inbox_messages(user_id,created_at DESC,id DESC);
CREATE INDEX user_inbox_unread_by_user ON user_inbox_messages(user_id) WHERE read_at IS NULL;

-- Delivery is part of the decision transaction. Reverting an approval also notifies the submitter.
CREATE TRIGGER submission_review_message AFTER UPDATE OF status ON submissions
WHEN NEW.status != OLD.status AND (
  NEW.submitter_id = 'owner' OR EXISTS (SELECT 1 FROM users WHERE id = NEW.submitter_id)
)
BEGIN
  INSERT INTO user_inbox_messages (id,user_id,subject,body)
  VALUES (
    lower(hex(randomblob(16))), NEW.submitter_id,
    CASE NEW.status
      WHEN 'approved' THEN '书签审核通过'
      WHEN 'rejected' THEN '书签审核未通过'
      ELSE '书签回到待审核'
    END,
    '《' || NEW.title || '》' || CASE NEW.status
      WHEN 'approved' THEN '已通过审核并发布。'
      WHEN 'rejected' THEN '未通过审核。' || CASE WHEN NEW.rejection_reason IS NULL THEN '' ELSE char(10) || '拒绝理由：' || NEW.rejection_reason END
      ELSE '的审核结果已撤回，书签回到待审核队列。'
    END
  );
END;

CREATE TRIGGER user_inbox_on_delete AFTER DELETE ON users
BEGIN
  DELETE FROM user_inbox_messages WHERE user_id = OLD.id;
END;

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0030_bookmark_review_and_inbox','1');
