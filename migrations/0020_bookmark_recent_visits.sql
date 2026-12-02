-- Keep short-lived visits through a delete and restore of the same bookmark.
CREATE TABLE IF NOT EXISTS bookmark_recent_visits (
  visited_at INTEGER NOT NULL,
  bookmark_id TEXT NOT NULL,
  visits INTEGER NOT NULL CHECK(visits > 0),
  PRIMARY KEY (visited_at, bookmark_id)
) WITHOUT ROWID;

CREATE TRIGGER IF NOT EXISTS bookmark_record_recent_visit AFTER UPDATE OF clicks ON bookmarks
WHEN NEW.clicks = OLD.clicks + 1
BEGIN
  DELETE FROM bookmark_recent_visits WHERE visited_at <= unixepoch() - 86400;
  INSERT INTO bookmark_recent_visits (visited_at,bookmark_id,visits) VALUES (unixepoch(),NEW.id,1)
  ON CONFLICT(visited_at,bookmark_id) DO UPDATE SET visits = visits + 1;
END;

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0020_bookmark_recent_visits','1');
