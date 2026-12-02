ALTER TABLE users ADD COLUMN linuxdo_id TEXT;
CREATE UNIQUE INDEX users_by_linuxdo_id ON users(linuxdo_id) WHERE linuxdo_id IS NOT NULL;

CREATE TABLE linuxdo_login_states (
  fingerprint TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  bookmark_id TEXT
);
CREATE INDEX linuxdo_login_states_by_expiration ON linuxdo_login_states(expires_at);

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0019_linuxdo_login','1');
