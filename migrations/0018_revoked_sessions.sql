CREATE TABLE IF NOT EXISTS revoked_sessions (
  fingerprint TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS revoked_sessions_by_expiration ON revoked_sessions(expires_at);

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0018_revoked_sessions','1');
