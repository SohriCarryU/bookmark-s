ALTER TABLE user_groups ADD COLUMN bookmark_limit INTEGER CHECK (bookmark_limit >= 0);
ALTER TABLE user_groups ADD COLUMN comment_limit INTEGER CHECK (comment_limit >= 0);
ALTER TABLE user_groups ADD COLUMN favorite_limit INTEGER CHECK (favorite_limit >= 0);

UPDATE user_groups SET
  comment_limit = CASE id WHEN 'group-level-0' THEN 1 WHEN 'group-level-1' THEN 2 WHEN 'group-level-2' THEN 3 WHEN 'group-level-3' THEN 4 END,
  favorite_limit = CASE id WHEN 'group-level-0' THEN 10 WHEN 'group-level-1' THEN 100 WHEN 'group-level-2' THEN 1000 WHEN 'group-level-3' THEN 10000 END
WHERE id IN ('group-level-0','group-level-1','group-level-2','group-level-3');

-- Retain the batch permissions existing global tag managers already had.
UPDATE user_groups SET permissions = (
  SELECT json_group_array(value) FROM (
    SELECT value FROM json_each(user_groups.permissions)
    UNION SELECT 'add_bookmark_tags'
    UNION SELECT 'remove_bookmark_tags'
  )
) WHERE CASE WHEN json_valid(permissions) THEN json_type(permissions) = 'array' ELSE 0 END
  AND EXISTS (SELECT 1 FROM json_each(permissions) WHERE value = 'manage_tags');

CREATE INDEX operations_direct_publish_by_actor ON operations(actor_id) WHERE action = 'create';

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0024_group_permissions_and_quotas','1');
