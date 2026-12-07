ALTER TABLE linuxdo_registration_states ADD COLUMN trust_level INTEGER NOT NULL DEFAULT 0
  CHECK (typeof(trust_level) = 'integer' AND trust_level >= 0);

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0031_linuxdo_initial_levels','1');
