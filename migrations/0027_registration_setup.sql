CREATE TABLE linuxdo_registration_states (
  fingerprint TEXT PRIMARY KEY,
  linuxdo_id TEXT NOT NULL,
  username TEXT NOT NULL,
  username_key TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  bookmark_id TEXT
);
CREATE INDEX linuxdo_registration_by_expiration ON linuxdo_registration_states(expires_at);
CREATE INDEX linuxdo_registration_by_identity ON linuxdo_registration_states(linuxdo_id);
CREATE INDEX linuxdo_registration_by_username ON linuxdo_registration_states(username_key,expires_at);

-- Preserve an existing global closure while introducing independent controls.
INSERT INTO settings (key,value)
SELECT 'linuxdo_signup_enabled','0' WHERE EXISTS (
  SELECT 1 FROM settings WHERE key = 'registration_disabled' AND value = '1'
)
ON CONFLICT(key) DO UPDATE SET value = excluded.value;

-- Password registration is new and requires an administrator to enable it.
INSERT INTO settings (key,value) VALUES ('registration_disabled','1')
ON CONFLICT(key) DO UPDATE SET value = excluded.value;
INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0027_registration_setup','1');
