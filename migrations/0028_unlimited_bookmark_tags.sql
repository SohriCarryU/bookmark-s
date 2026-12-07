ALTER TABLE user_groups ADD COLUMN tag_limit_unlimited INTEGER NOT NULL DEFAULT 0 CHECK (tag_limit_unlimited IN (0,1));

-- The API checks the acting user's limit in the same transaction as the tag edit.
DROP TRIGGER IF EXISTS bookmark_tags_limit;

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0028_unlimited_bookmark_tags','1');
