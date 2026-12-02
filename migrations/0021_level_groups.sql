WITH levels(level) AS (VALUES (0), (1), (2), (3), (4))
INSERT INTO user_groups (id,name,description,permissions,is_system,is_default)
SELECT 'group-level-' || level,
  CASE WHEN EXISTS (SELECT 1 FROM user_groups WHERE name = level || ' 级')
    THEN level || ' 级等级组 · ' || lower(hex(randomblob(6))) ELSE level || ' 级' END,
  '按账号当前等级自动分配。',
  CASE WHEN level = 4 THEN '["unlimited_quotas"]' ELSE '[]' END, 1, 0
FROM levels;

-- Preserve progress earned on older deployments before deriving permissions from it.
INSERT INTO user_levels (user_id,level)
SELECT user_id,level FROM user_level_progress WHERE level > 0
ON CONFLICT(user_id) DO UPDATE SET level = excluded.level WHERE excluded.level > user_levels.level;

CREATE VIEW effective_user_group_members AS
SELECT user_id,group_id FROM user_group_members
UNION ALL
SELECT users.id, 'group-level-' || CASE WHEN EXISTS (
  SELECT 1 FROM user_group_members member JOIN user_groups g ON g.id = member.group_id
  WHERE member.user_id = users.id AND EXISTS (
    SELECT 1 FROM json_each(CASE WHEN json_valid(g.permissions) THEN
      CASE WHEN json_type(g.permissions) = 'array' THEN g.permissions ELSE '[]' END ELSE '[]' END)
    WHERE value IN ('*','unlimited_quotas')
  )
) THEN 4 ELSE COALESCE(user_levels.level,0) END
FROM users LEFT JOIN user_levels ON user_levels.user_id = users.id
UNION ALL
SELECT 'owner','group-level-4';

-- The account audit row also invalidates a concurrent delegated permission check.
CREATE TRIGGER user_levels_log_insert AFTER INSERT ON user_levels
BEGIN
  INSERT INTO account_admin_events (id,scope,action,actor_name,target_name)
  SELECT lower(hex(randomblob(16))),'user','level_upgrade','系统',username || ' → ' || NEW.level || ' 级'
  FROM users WHERE id = NEW.user_id;
END;

CREATE TRIGGER user_levels_log_upgrade AFTER UPDATE OF level ON user_levels WHEN NEW.level > OLD.level
BEGIN
  INSERT INTO account_admin_events (id,scope,action,actor_name,target_name)
  SELECT lower(hex(randomblob(16))),'user','level_upgrade','系统',username || ' → ' || NEW.level || ' 级'
  FROM users WHERE id = NEW.user_id;
END;

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0021_level_groups','1');
