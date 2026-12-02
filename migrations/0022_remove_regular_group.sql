DELETE FROM user_groups WHERE id = 'group-user';

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0022_remove_regular_group','1');
