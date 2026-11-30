ALTER TABLE users ADD COLUMN disabled_at TEXT;
ALTER TABLE users ADD COLUMN last_login_at TEXT;

CREATE TABLE IF NOT EXISTS account_admin_events (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('user','group')),
  action TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  target_name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS account_admin_events_by_scope ON account_admin_events(scope, created_at DESC, id DESC);

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0016_account_management','1');
