ALTER TABLE users ADD COLUMN registration_method TEXT NOT NULL DEFAULT 'unknown'
  CHECK (registration_method IN ('linuxdo','direct','admin','unknown'));

UPDATE users SET registration_method = 'linuxdo' WHERE linuxdo_id IS NOT NULL;

-- Creation events predate stored registration methods and identify accounts by name.
-- Only match a creation event recorded with the current account, even if a name was reused.
WITH managed_creations AS (
  SELECT target_name, MAX(created_at) AS created_at
  FROM account_admin_events WHERE scope = 'user' AND action = 'create'
  GROUP BY target_name
)
UPDATE users SET registration_method = 'admin' FROM managed_creations
WHERE users.registration_method = 'unknown' AND managed_creations.target_name = users.username
  AND julianday(managed_creations.created_at) BETWEEN julianday(users.created_at) AND julianday(users.created_at, '+1 minute');

CREATE INDEX users_by_registration_method ON users(registration_method);
INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0026_user_registration_method','1');
