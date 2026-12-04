ALTER TABLE user_groups ADD COLUMN tag_limit INTEGER NOT NULL DEFAULT 12 CHECK (tag_limit BETWEEN 0 AND 12);

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0025_bookmark_tag_quotas','1');
