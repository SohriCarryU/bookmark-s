CREATE TABLE IF NOT EXISTS user_nsfw_opt_ins (
  user_id TEXT PRIMARY KEY NOT NULL
);

CREATE VIEW IF NOT EXISTS nsfw_tags AS
SELECT id FROM tags WHERE normalized_name IN ('nsfw','#nsfw');

CREATE TRIGGER IF NOT EXISTS user_nsfw_on_delete AFTER DELETE ON users
BEGIN
  DELETE FROM user_nsfw_opt_ins WHERE user_id = OLD.id;
END;

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0023_nsfw_preferences','1');
