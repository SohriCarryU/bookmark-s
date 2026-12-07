-- Preserve account submissions for the existing levels, including the unlimited level.
UPDATE user_groups
SET permissions = json_insert(
  CASE WHEN json_valid(permissions) THEN CASE json_type(permissions) WHEN 'array' THEN permissions ELSE '[]' END ELSE '[]' END,
  '$[#]', 'submit_bookmarks'
)
WHERE id IN ('group-level-0','group-level-1','group-level-2','group-level-3','group-level-4')
  AND NOT EXISTS (
    SELECT 1 FROM json_each(CASE WHEN json_valid(permissions) THEN permissions ELSE '[]' END)
    WHERE typeof(key) = 'integer' AND value IN ('*','submit_bookmarks')
  );

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0029_bookmark_submission_permissions','1');
