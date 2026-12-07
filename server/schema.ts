// Keep migrations/0001_initial.sql in sync; api.test.ts checks schema and seed parity.
export const schemaSql = `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  icon TEXT NOT NULL DEFAULT 'Folder',
  color TEXT NOT NULL DEFAULT '#6f77eb',
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category_id TEXT NOT NULL REFERENCES categories(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS bookmarks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  category_id TEXT NOT NULL REFERENCES categories(id),
  clicks INTEGER NOT NULL DEFAULT 0 CHECK(clicks >= 0),
  pinned INTEGER NOT NULL DEFAULT 0 CHECK(pinned IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  source_submission_id TEXT UNIQUE REFERENCES submissions(id)
);
CREATE INDEX IF NOT EXISTS bookmarks_category_ranking ON bookmarks(category_id, pinned DESC, clicks DESC);
CREATE INDEX IF NOT EXISTS submissions_status_created ON submissions(status, created_at DESC);
`

export const seedSql = `INSERT OR IGNORE INTO categories (id,name,icon,color,sort_order) VALUES ('development','开发工具','Code2','#6f77eb',0);
INSERT OR IGNORE INTO categories (id,name,icon,color,sort_order) VALUES ('design','设计灵感','Palette','#b775d3',1);
INSERT OR IGNORE INTO categories (id,name,icon,color,sort_order) VALUES ('productivity','效率应用','Zap','#f2a348',2);
INSERT OR IGNORE INTO categories (id,name,icon,color,sort_order) VALUES ('learning','阅读学习','BookOpen','#53a98c',3);
INSERT OR IGNORE INTO categories (id,name,icon,color,sort_order) VALUES ('explore','探索发现','Compass','#619ee8',4);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('github','GitHub','https://github.com','代码、灵感和开源世界，在这里相遇。','development',1286,1);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('vercel','Vercel','https://vercel.com','让每一个好想法，都有自己的线上地址。','development',864,0);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('mdn','MDN Web Docs','https://developer.mozilla.org/zh-CN/','值得收藏的 Web 开发文档与学习指南。','development',732,0);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('stackoverflow','Stack Overflow','https://stackoverflow.com','每一个开发难题，都有人和你一起思考。','development',628,0);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('figma','Figma','https://www.figma.com','把脑海里的界面，变成看得见的设计。','design',1080,1);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('dribbble','Dribbble','https://dribbble.com','看看全球设计师正在创造什么。','design',956,0);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('behance','Behance','https://www.behance.net','从优秀创意作品里，发现新的可能。','design',815,0);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('awwwards','Awwwards','https://www.awwwards.com','让人忍不住多看一眼的网站设计。','design',642,0);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('coolors','Coolors','https://coolors.co','为下一个灵感，找到恰到好处的配色。','design',428,0);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('notion','Notion','https://www.notion.so','笔记、计划和知识，都有一个舒服的位置。','productivity',1146,1);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('excalidraw','Excalidraw','https://excalidraw.com','用轻松的手绘线条，把复杂想法讲清楚。','productivity',739,0);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('tldraw','tldraw','https://www.tldraw.com','打开一块白板，让想法自由生长。','productivity',586,0);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('tinypng','TinyPNG','https://tinypng.com','让图片轻一点，让网页快一点。','productivity',512,0);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('readcv','Readwise Reader','https://readwise.io/read','把值得细读的文章，留给专注的时刻。','learning',684,0);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('wikipedia','Wikipedia','https://zh.wikipedia.org','从一个问题出发，探索整个知识世界。','learning',963,0);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('coursera','Coursera','https://www.coursera.org','和世界一流的老师，学习下一项技能。','learning',568,0);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('freecodecamp','freeCodeCamp','https://www.freecodecamp.org/chinese/','通过实践和免费课程，开启编程之旅。','learning',496,0);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('unsplash','Unsplash','https://unsplash.com','记录世界的光影，为创作找到好照片。','explore',827,0);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('producthunt','Product Hunt','https://www.producthunt.com','每天发现一些让生活更有趣的新产品。','explore',762,0);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('huggingface','Hugging Face','https://huggingface.co','和开源社区一起，探索 AI 的下一种可能。','explore',634,0);
INSERT OR IGNORE INTO bookmarks (id,title,url,description,category_id,clicks,pinned) VALUES ('neal','Neal.fun','https://neal.fun','给自己五分钟，发现互联网的有趣角落。','explore',419,0);
`

// Keep migrations/0002_tags.sql in sync; upgrade and seed parity are tested.
export const tagsMigrationSql = `-- Add tags without changing existing bookmarks, rankings or folders.
CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 24),
  normalized_name TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS bookmark_tags (
  bookmark_id TEXT NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (bookmark_id, tag_id)
);
CREATE INDEX IF NOT EXISTS bookmark_tags_by_tag ON bookmark_tags(tag_id, bookmark_id);
CREATE TABLE IF NOT EXISTS submission_tags (
  submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (submission_id, tag_id)
);
CREATE INDEX IF NOT EXISTS submission_tags_by_tag ON submission_tags(tag_id, submission_id);
-- Keep concurrent additions inside the same limit as API validation.
CREATE TRIGGER IF NOT EXISTS bookmark_tags_limit BEFORE INSERT ON bookmark_tags
WHEN NOT EXISTS (SELECT 1 FROM bookmark_tags WHERE bookmark_id = NEW.bookmark_id AND tag_id = NEW.tag_id)
  AND (SELECT COUNT(*) FROM bookmark_tags WHERE bookmark_id = NEW.bookmark_id) >= 12
BEGIN
  SELECT RAISE(ABORT, 'BOOKMARK_TAG_LIMIT');
END;

-- Only the original example ID + URL pairs receive demonstration labels.
INSERT OR IGNORE INTO tags (id,name,normalized_name) VALUES ('tag-example-1','开源','开源');
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-1' FROM bookmarks WHERE id = 'github' AND url = 'https://github.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-1' FROM bookmarks WHERE id = 'excalidraw' AND url = 'https://excalidraw.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-1' FROM bookmarks WHERE id = 'tldraw' AND url = 'https://www.tldraw.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-1' FROM bookmarks WHERE id = 'wikipedia' AND url = 'https://zh.wikipedia.org';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-1' FROM bookmarks WHERE id = 'freecodecamp' AND url = 'https://www.freecodecamp.org/chinese/';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-1' FROM bookmarks WHERE id = 'huggingface' AND url = 'https://huggingface.co';
INSERT OR IGNORE INTO tags (id,name,normalized_name) VALUES ('tag-example-2','协作','协作');
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-2' FROM bookmarks WHERE id = 'github' AND url = 'https://github.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-2' FROM bookmarks WHERE id = 'figma' AND url = 'https://www.figma.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-2' FROM bookmarks WHERE id = 'notion' AND url = 'https://www.notion.so';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-2' FROM bookmarks WHERE id = 'excalidraw' AND url = 'https://excalidraw.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-2' FROM bookmarks WHERE id = 'tldraw' AND url = 'https://www.tldraw.com';
INSERT OR IGNORE INTO tags (id,name,normalized_name) VALUES ('tag-example-3','免费','免费');
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-3' FROM bookmarks WHERE id = 'mdn' AND url = 'https://developer.mozilla.org/zh-CN/';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-3' FROM bookmarks WHERE id = 'stackoverflow' AND url = 'https://stackoverflow.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-3' FROM bookmarks WHERE id = 'coolors' AND url = 'https://coolors.co';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-3' FROM bookmarks WHERE id = 'excalidraw' AND url = 'https://excalidraw.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-3' FROM bookmarks WHERE id = 'tinypng' AND url = 'https://tinypng.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-3' FROM bookmarks WHERE id = 'wikipedia' AND url = 'https://zh.wikipedia.org';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-3' FROM bookmarks WHERE id = 'freecodecamp' AND url = 'https://www.freecodecamp.org/chinese/';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-3' FROM bookmarks WHERE id = 'unsplash' AND url = 'https://unsplash.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-3' FROM bookmarks WHERE id = 'neal' AND url = 'https://neal.fun';
INSERT OR IGNORE INTO tags (id,name,normalized_name) VALUES ('tag-example-4','前端','前端');
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-4' FROM bookmarks WHERE id = 'vercel' AND url = 'https://vercel.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-4' FROM bookmarks WHERE id = 'mdn' AND url = 'https://developer.mozilla.org/zh-CN/';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-4' FROM bookmarks WHERE id = 'awwwards' AND url = 'https://www.awwwards.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-4' FROM bookmarks WHERE id = 'freecodecamp' AND url = 'https://www.freecodecamp.org/chinese/';
INSERT OR IGNORE INTO tags (id,name,normalized_name) VALUES ('tag-example-5','设计','设计');
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-5' FROM bookmarks WHERE id = 'figma' AND url = 'https://www.figma.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-5' FROM bookmarks WHERE id = 'dribbble' AND url = 'https://dribbble.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-5' FROM bookmarks WHERE id = 'behance' AND url = 'https://www.behance.net';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-5' FROM bookmarks WHERE id = 'awwwards' AND url = 'https://www.awwwards.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-5' FROM bookmarks WHERE id = 'coolors' AND url = 'https://coolors.co';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-5' FROM bookmarks WHERE id = 'excalidraw' AND url = 'https://excalidraw.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-5' FROM bookmarks WHERE id = 'tldraw' AND url = 'https://www.tldraw.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-5' FROM bookmarks WHERE id = 'unsplash' AND url = 'https://unsplash.com';
INSERT OR IGNORE INTO tags (id,name,normalized_name) VALUES ('tag-example-6','文档','文档');
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-6' FROM bookmarks WHERE id = 'mdn' AND url = 'https://developer.mozilla.org/zh-CN/';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-6' FROM bookmarks WHERE id = 'notion' AND url = 'https://www.notion.so';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-6' FROM bookmarks WHERE id = 'wikipedia' AND url = 'https://zh.wikipedia.org';
INSERT OR IGNORE INTO tags (id,name,normalized_name) VALUES ('tag-example-7','AI','ai');
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-7' FROM bookmarks WHERE id = 'huggingface' AND url = 'https://huggingface.co';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-7' FROM bookmarks WHERE id = 'producthunt' AND url = 'https://www.producthunt.com';
INSERT OR IGNORE INTO tags (id,name,normalized_name) VALUES ('tag-example-8','学习','学习');
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-8' FROM bookmarks WHERE id = 'mdn' AND url = 'https://developer.mozilla.org/zh-CN/';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-8' FROM bookmarks WHERE id = 'stackoverflow' AND url = 'https://stackoverflow.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-8' FROM bookmarks WHERE id = 'readcv' AND url = 'https://readwise.io/read';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-8' FROM bookmarks WHERE id = 'wikipedia' AND url = 'https://zh.wikipedia.org';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-8' FROM bookmarks WHERE id = 'coursera' AND url = 'https://www.coursera.org';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-8' FROM bookmarks WHERE id = 'freecodecamp' AND url = 'https://www.freecodecamp.org/chinese/';
INSERT OR IGNORE INTO tags (id,name,normalized_name) VALUES ('tag-example-9','灵感','灵感');
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-9' FROM bookmarks WHERE id = 'dribbble' AND url = 'https://dribbble.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-9' FROM bookmarks WHERE id = 'behance' AND url = 'https://www.behance.net';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-9' FROM bookmarks WHERE id = 'awwwards' AND url = 'https://www.awwwards.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-9' FROM bookmarks WHERE id = 'unsplash' AND url = 'https://unsplash.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-9' FROM bookmarks WHERE id = 'producthunt' AND url = 'https://www.producthunt.com';
INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) SELECT id,'tag-example-9' FROM bookmarks WHERE id = 'neal' AND url = 'https://neal.fun';

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0002_tags','1');
`

// Keep migrations/0003_accounts.sql in sync; upgrade and seed parity are tested.
export const accountsMigrationSql = `-- Preserve existing content and add account permissions, authors and site visibility.
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  username_key TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('admin','user')),
  can_add_bookmarks INTEGER NOT NULL DEFAULT 0 CHECK(can_add_bookmarks IN (0,1)),
  session_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK(role != 'admin' OR can_add_bookmarks = 1)
);
ALTER TABLE bookmarks ADD COLUMN created_by TEXT;
ALTER TABLE submissions ADD COLUMN created_by TEXT;
INSERT OR IGNORE INTO settings (key,value) VALUES ('site_mode','public');
INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0003_accounts','1');
`

// Keep migrations/0004_site_permissions.sql in sync; upgrade and seed parity are tested.
export const sitePermissionsMigrationSql = `-- User capabilities are shared site settings; legacy per-user grants no longer apply.
INSERT OR IGNORE INTO settings (key,value) VALUES ('allow_user_add_bookmarks','0');
INSERT OR IGNORE INTO settings (key,value) VALUES ('allow_user_pin_bookmarks','0');
INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0004_site_permissions','1');
`

// Keep migrations/0005_collections_preferences.sql in sync.
export const collectionsMigrationSql = `-- Preserve the existing global pin while giving each folder its own membership and pin.
CREATE TABLE IF NOT EXISTS bookmark_categories (
  bookmark_id TEXT NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL REFERENCES categories(id),
  pinned INTEGER NOT NULL DEFAULT 0 CHECK(pinned IN (0,1)),
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bookmark_id, category_id)
);
CREATE INDEX IF NOT EXISTS bookmark_categories_by_category ON bookmark_categories(category_id, pinned DESC, bookmark_id);
INSERT OR IGNORE INTO bookmark_categories (bookmark_id,category_id,pinned) SELECT id,category_id,pinned FROM bookmarks;
CREATE TABLE IF NOT EXISTS submission_categories (
  submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL REFERENCES categories(id),
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (submission_id, category_id)
);
INSERT OR IGNORE INTO submission_categories (submission_id,category_id) SELECT id,category_id FROM submissions;
-- Keep legacy importers that insert one category per record compatible.
CREATE TRIGGER IF NOT EXISTS bookmark_categories_on_insert AFTER INSERT ON bookmarks
BEGIN
  INSERT OR IGNORE INTO bookmark_categories (bookmark_id,category_id,pinned) VALUES (NEW.id,NEW.category_id,NEW.pinned);
END;
CREATE TRIGGER IF NOT EXISTS submission_categories_on_insert AFTER INSERT ON submissions
BEGIN
  INSERT OR IGNORE INTO submission_categories (submission_id,category_id) VALUES (NEW.id,NEW.category_id);
END;
CREATE TABLE IF NOT EXISTS bookmark_editors (
  bookmark_id TEXT NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (bookmark_id, username)
);
CREATE TABLE IF NOT EXISTS user_blocked_tags (
  user_id TEXT NOT NULL,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, tag_id)
);
CREATE TRIGGER IF NOT EXISTS user_preferences_on_delete AFTER DELETE ON users
BEGIN
  DELETE FROM user_blocked_tags WHERE user_id = OLD.id;
END;
-- Absence of this row preserves the environment password and legacy owner cookies.
CREATE TABLE IF NOT EXISTS owner_auth (
  id TEXT PRIMARY KEY CHECK(id = 'owner'),
  password_hash TEXT NOT NULL,
  session_version INTEGER NOT NULL DEFAULT 1 CHECK(session_version >= 1)
);
INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0005_collections_preferences','1');
`

// Keep migrations/0006_operations.sql in sync.
export const operationsMigrationSql = `-- History begins at this upgrade; existing bookmarks receive no fabricated events.
CREATE TABLE IF NOT EXISTS operations (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  reverted_at TEXT,
  reverted_by TEXT,
  revert_of TEXT REFERENCES operations(id)
);
CREATE INDEX IF NOT EXISTS operations_created ON operations(created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS operation_changes (
  operation_id TEXT NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
  bookmark_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  before_revision INTEGER NOT NULL DEFAULT 0,
  after_revision INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (operation_id,bookmark_id)
);
CREATE TABLE IF NOT EXISTS operation_tag_changes (
  operation_id TEXT NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  PRIMARY KEY (operation_id,tag_id)
);
CREATE TABLE IF NOT EXISTS operation_submission_changes (
  operation_id TEXT NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
  submission_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  PRIMARY KEY (operation_id,submission_id)
);
-- Revisions survive deletion and increase only for a transaction's actual content changes.
CREATE TABLE IF NOT EXISTS bookmark_revisions (
  bookmark_id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS operation_guards (id TEXT PRIMARY KEY, valid INTEGER NOT NULL);
CREATE TRIGGER IF NOT EXISTS operation_guard_check BEFORE INSERT ON operation_guards
WHEN NEW.valid != 1
BEGIN
  SELECT RAISE(ABORT, 'AUDIT_REVERT_CONFLICT');
END;
INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0006_operations','1');
`

// Keep migrations/0007_category_operations.sql in sync.
export const categoryOperationsMigrationSql = `CREATE TABLE IF NOT EXISTS operation_category_changes (
  operation_id TEXT NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  PRIMARY KEY (operation_id,category_id)
);
-- Category metadata was immutable before this migration. Preserve it as an internal
-- dependency of existing snapshots before folder editing becomes available.
UPDATE operation_changes SET before_json = json_set(before_json,'$._categoryDetails',json((
  SELECT json_group_array(json(item)) FROM (SELECT json_object('id',c.id,'name',c.name,'icon',c.icon,'color',c.color,'sortOrder',c.sort_order) AS item
    FROM json_each(operation_changes.before_json,'$.categoryIds') selected JOIN categories c ON c.id = selected.value ORDER BY CAST(selected.key AS INTEGER))
))) WHERE before_json IS NOT NULL;
UPDATE operation_changes SET after_json = json_set(after_json,'$._categoryDetails',json((
  SELECT json_group_array(json(item)) FROM (SELECT json_object('id',c.id,'name',c.name,'icon',c.icon,'color',c.color,'sortOrder',c.sort_order) AS item
    FROM json_each(operation_changes.after_json,'$.categoryIds') selected JOIN categories c ON c.id = selected.value ORDER BY CAST(selected.key AS INTEGER))
))) WHERE after_json IS NOT NULL;
UPDATE operation_submission_changes SET before_json = json_set(before_json,'$._categoryDetails',json((
  SELECT json_group_array(json(item)) FROM (SELECT json_object('id',c.id,'name',c.name,'icon',c.icon,'color',c.color,'sortOrder',c.sort_order) AS item
    FROM json_each(operation_submission_changes.before_json,'$.categoryIds') selected JOIN categories c ON c.id = selected.value ORDER BY CAST(selected.key AS INTEGER))
))) WHERE before_json IS NOT NULL;
UPDATE operation_submission_changes SET after_json = json_set(after_json,'$._categoryDetails',json((
  SELECT json_group_array(json(item)) FROM (SELECT json_object('id',c.id,'name',c.name,'icon',c.icon,'color',c.color,'sortOrder',c.sort_order) AS item
    FROM json_each(operation_submission_changes.after_json,'$.categoryIds') selected JOIN categories c ON c.id = selected.value ORDER BY CAST(selected.key AS INTEGER))
))) WHERE after_json IS NOT NULL;
INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0007_category_operations','1');
`

// Keep migrations/0008_personal_favorites.sql in sync.
export const personalFavoritesMigrationSql = `-- Personal favorites are private account preferences, not shared bookmark content.
CREATE TABLE IF NOT EXISTS user_favorites (
  user_id TEXT NOT NULL,
  bookmark_id TEXT NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, bookmark_id)
);
CREATE INDEX IF NOT EXISTS user_favorites_by_bookmark ON user_favorites(bookmark_id);
-- The configured owner is a virtual account, so user_id cannot reference users.
CREATE TRIGGER IF NOT EXISTS user_favorites_on_user_delete AFTER DELETE ON users
BEGIN
  DELETE FROM user_favorites WHERE user_id = OLD.id;
END;
-- Rollbacks recreate shared bookmark rows. Preserve only the current favorites
-- during that transaction, without putting personal data into operation history.
-- Deleting the rollback guard removes this transient storage before commit.
CREATE TABLE IF NOT EXISTS favorite_revert_stash (
  guard_id TEXT NOT NULL REFERENCES operation_guards(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  bookmark_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (guard_id, user_id, bookmark_id)
);
INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0008_personal_favorites','1');
`

// Keep migrations/0009_bookmark_icons.sql in sync.
export const bookmarkIconsMigrationSql = `-- Custom icons are optional; existing bookmarks keep automatic discovery.
ALTER TABLE bookmarks ADD COLUMN icon_url TEXT;
-- Append the same final key used by bookmarkSnapshot so historical JSON remains
-- comparable and old edits/deletions can still be safely reverted after upgrade.
UPDATE operation_changes SET before_json = json_set(before_json,'$.iconUrl',NULL)
  WHERE before_json IS NOT NULL AND json_type(before_json,'$.iconUrl') IS NULL;
UPDATE operation_changes SET after_json = json_set(after_json,'$.iconUrl',NULL)
  WHERE after_json IS NOT NULL AND json_type(after_json,'$.iconUrl') IS NULL;
INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0009_bookmark_icons','1');
`

// Keep migrations/0010_user_groups.sql in sync.
export const userGroupsMigrationSql = `-- Replace the fixed admin/user split with reusable permission groups.
CREATE TABLE IF NOT EXISTS user_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  permissions TEXT NOT NULL DEFAULT '[]',
  is_system INTEGER NOT NULL DEFAULT 0 CHECK(is_system IN (0,1)),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS user_group_members (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, group_id)
);
CREATE INDEX IF NOT EXISTS user_group_members_by_group ON user_group_members(group_id, user_id);
INSERT OR IGNORE INTO user_groups (id,name,description,permissions,is_system,is_default)
VALUES ('group-admin','管理员','拥有收藏馆全部管理权限。','["*"]',1,0);
INSERT OR IGNORE INTO user_groups (id,name,description,permissions,is_system,is_default)
VALUES ('group-user','普通用户','可以浏览收藏馆，其他权限由站点配置或额外用户组授予。','[]',1,1);
INSERT OR IGNORE INTO user_group_members (user_id,group_id)
SELECT id,'group-admin' FROM users WHERE role = 'admin';
INSERT OR IGNORE INTO user_group_members (user_id,group_id)
SELECT id,'group-user' FROM users WHERE role != 'admin';
INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0010_user_groups','1');
`

// Keep migrations/0011_scoped_pin_permissions.sql in sync.
export const scopedPinPermissionsMigrationSql = `-- Split legacy pin access into independent folder and all-bookmark permissions.
INSERT OR IGNORE INTO settings (key,value)
SELECT 'allow_user_pin_category_bookmarks',value FROM settings WHERE key = 'allow_user_pin_bookmarks';
INSERT OR IGNORE INTO settings (key,value)
SELECT 'allow_user_pin_all_bookmarks',value FROM settings WHERE key = 'allow_user_pin_bookmarks';
UPDATE user_groups
SET permissions = replace(replace(permissions,'"pin_bookmarks"','"pin_category_bookmarks"'),'"pin_category_bookmarks"','"pin_category_bookmarks","pin_all_bookmarks"')
WHERE permissions LIKE '%"pin_bookmarks"%';
INSERT OR IGNORE INTO settings (key,value) VALUES ('allow_user_pin_category_bookmarks','0');
INSERT OR IGNORE INTO settings (key,value) VALUES ('allow_user_pin_all_bookmarks','0');
INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0011_scoped_pin_permissions','1');
`

// Keep migrations/0012_group_site_permissions.sql in sync.
export const groupSitePermissionsMigrationSql = `-- Move legacy site-wide user capabilities into the default user group.
UPDATE user_groups
SET permissions = json_insert(permissions, '$[#]', 'add_bookmarks')
WHERE id = 'group-user'
  AND (SELECT value FROM settings WHERE key = 'allow_user_add_bookmarks') = '1'
  AND NOT EXISTS (SELECT 1 FROM json_each(permissions) WHERE value = 'add_bookmarks');
UPDATE user_groups
SET permissions = json_insert(permissions, '$[#]', 'pin_category_bookmarks')
WHERE id = 'group-user'
  AND (SELECT value FROM settings WHERE key = 'allow_user_pin_category_bookmarks') = '1'
  AND NOT EXISTS (SELECT 1 FROM json_each(permissions) WHERE value = 'pin_category_bookmarks');
UPDATE user_groups
SET permissions = json_insert(permissions, '$[#]', 'pin_all_bookmarks')
WHERE id = 'group-user'
  AND (SELECT value FROM settings WHERE key = 'allow_user_pin_all_bookmarks') = '1'
  AND NOT EXISTS (SELECT 1 FROM json_each(permissions) WHERE value = 'pin_all_bookmarks');
INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0012_group_site_permissions','1');
`

// Keep migrations/0013_bookmark_comments.sql in sync.
export const bookmarkCommentsMigrationSql = `
CREATE TABLE IF NOT EXISTS bookmark_comments (
  id TEXT PRIMARY KEY,
  bookmark_id TEXT NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bookmark_comments_bookmark
  ON bookmark_comments(bookmark_id, created_at DESC, id DESC);

-- Rollbacks recreate bookmark rows. Retain current comments during that transaction.
CREATE TABLE IF NOT EXISTS bookmark_comment_revert_stash (
  guard_id TEXT NOT NULL REFERENCES operation_guards(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  bookmark_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (guard_id, id)
);

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0013_bookmark_comments','1');
`

// Keep migrations/0014_bookmark_comment_likes.sql in sync.
export const bookmarkCommentLikesMigrationSql = `
CREATE TABLE IF NOT EXISTS bookmark_comment_likes (
  comment_id TEXT NOT NULL REFERENCES bookmark_comments(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  PRIMARY KEY (comment_id, user_id)
);

-- The environment owner can like comments without a row in users.
CREATE INDEX IF NOT EXISTS bookmark_comment_likes_by_user ON bookmark_comment_likes(user_id);
CREATE TRIGGER IF NOT EXISTS bookmark_comment_likes_on_user_delete AFTER DELETE ON users
BEGIN
  DELETE FROM bookmark_comment_likes WHERE user_id = OLD.id;
END;

CREATE TABLE IF NOT EXISTS bookmark_comment_like_revert_stash (
  guard_id TEXT NOT NULL,
  comment_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (guard_id, comment_id, user_id),
  FOREIGN KEY (guard_id, comment_id) REFERENCES bookmark_comment_revert_stash(guard_id, id) ON DELETE CASCADE
);

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0014_bookmark_comment_likes','1');
`

// Keep migrations/0015_bookmark_votes.sql in sync.
export const bookmarkVotesMigrationSql = `
CREATE TABLE IF NOT EXISTS bookmark_votes (
  bookmark_id TEXT NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  vote INTEGER NOT NULL CHECK (vote IN (-1, 1)),
  PRIMARY KEY (bookmark_id, user_id)
);

-- The environment owner is a virtual account with no row in users.
CREATE INDEX IF NOT EXISTS bookmark_votes_by_user ON bookmark_votes(user_id);
CREATE TRIGGER IF NOT EXISTS bookmark_votes_on_user_delete AFTER DELETE ON users
BEGIN
  DELETE FROM bookmark_votes WHERE user_id = OLD.id;
END;

CREATE TABLE IF NOT EXISTS bookmark_vote_revert_stash (
  guard_id TEXT NOT NULL REFERENCES operation_guards(id) ON DELETE CASCADE,
  bookmark_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  vote INTEGER NOT NULL,
  PRIMARY KEY (guard_id, bookmark_id, user_id)
);

CREATE INDEX IF NOT EXISTS operation_changes_by_bookmark ON operation_changes(bookmark_id, operation_id);

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0015_bookmark_votes','1');
`

// Keep migrations/0016_account_management.sql in sync.
export const accountManagementMigrationSql = `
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
`

// Keep migrations/0017_user_levels.sql in sync.
export const userLevelsMigrationSql = `
ALTER TABLE submissions ADD COLUMN submitter_id TEXT;

-- Bind older recommendations only when their author was already this account.
UPDATE submissions SET submitter_id = (
  SELECT id FROM users WHERE username = submissions.created_by AND created_at <= submissions.created_at
)
WHERE created_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS submissions_by_submitter_status ON submissions(submitter_id,status,url);
CREATE INDEX IF NOT EXISTS bookmark_comments_by_author ON bookmark_comments(author_id,bookmark_id,id);

CREATE TABLE IF NOT EXISTS user_levels (
  user_id TEXT PRIMARY KEY,
  level INTEGER NOT NULL CHECK (level BETWEEN 1 AND 3)
);

CREATE VIEW IF NOT EXISTS user_level_progress AS
WITH accounts(id) AS (SELECT id FROM users UNION ALL SELECT 'owner'),
metrics AS (
  SELECT accounts.id AS user_id,
    (SELECT COUNT(DISTINCT url) FROM submissions WHERE submitter_id = accounts.id AND status = 'approved') AS approved_sites,
    (SELECT COUNT(*) FROM bookmark_comments comments JOIN bookmark_comment_likes likes ON likes.comment_id = comments.id
      WHERE comments.author_id = accounts.id AND likes.user_id != accounts.id) AS comment_likes
  FROM accounts
)
SELECT metrics.*, MAX(COALESCE(user_levels.level, 0), CASE
  WHEN approved_sites >= 10 AND comment_likes >= 10 THEN 3
  WHEN comment_likes >= 3 AND (approved_sites >= 3 OR user_levels.level >= 1) THEN 2
  WHEN approved_sites >= 3 THEN 1
  ELSE 0 END) AS level
FROM metrics LEFT JOIN user_levels ON user_levels.user_id = metrics.user_id;

INSERT OR IGNORE INTO user_levels (user_id,level) SELECT user_id,level FROM user_level_progress WHERE level > 0;

CREATE TRIGGER IF NOT EXISTS user_levels_on_user_delete AFTER DELETE ON users
BEGIN
  DELETE FROM user_levels WHERE user_id = OLD.id;
END;

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0017_user_levels','1');
`

// Keep migrations/0018_revoked_sessions.sql in sync.
export const revokedSessionsMigrationSql = `
CREATE TABLE IF NOT EXISTS revoked_sessions (
  fingerprint TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS revoked_sessions_by_expiration ON revoked_sessions(expires_at);

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0018_revoked_sessions','1');
`

// Keep migrations/0019_linuxdo_login.sql in sync.
export const linuxDoLoginMigrationSql = `
ALTER TABLE users ADD COLUMN linuxdo_id TEXT;
CREATE UNIQUE INDEX users_by_linuxdo_id ON users(linuxdo_id) WHERE linuxdo_id IS NOT NULL;

CREATE TABLE linuxdo_login_states (
  fingerprint TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  bookmark_id TEXT
);
CREATE INDEX linuxdo_login_states_by_expiration ON linuxdo_login_states(expires_at);

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0019_linuxdo_login','1');
`

// Keep migrations/0020_bookmark_recent_visits.sql in sync.
export const recentVisitsMigrationSql = `-- Keep short-lived visits through a delete and restore of the same bookmark.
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
`

// Keep migrations/0021_level_groups.sql in sync.
export const levelGroupsMigrationSql = `WITH levels(level) AS (VALUES (0), (1), (2), (3), (4))
INSERT INTO user_groups (id,name,description,permissions,is_system,is_default)
SELECT 'group-level-' || level,
  CASE WHEN EXISTS (SELECT 1 FROM user_groups WHERE name = level || ' 级')
    THEN level || ' 级等级组 · ' || lower(hex(randomblob(6))) ELSE level || ' 级' END,
  '按账号当前等级自动分配。',
  CASE WHEN level = 4 THEN '["unlimited_quotas"]' ELSE '[]' END, 1, 0
FROM levels;

-- Preserve progress earned on older deployments before deriving permissions from it.
INSERT INTO user_levels (user_id,level)
SELECT user_id,level FROM user_level_progress WHERE level > 0
ON CONFLICT(user_id) DO UPDATE SET level = excluded.level WHERE excluded.level > user_levels.level;

CREATE VIEW effective_user_group_members AS
SELECT user_id,group_id FROM user_group_members
UNION ALL
SELECT users.id, 'group-level-' || CASE WHEN EXISTS (
  SELECT 1 FROM user_group_members member JOIN user_groups g ON g.id = member.group_id
  WHERE member.user_id = users.id AND EXISTS (
    SELECT 1 FROM json_each(CASE WHEN json_valid(g.permissions) THEN
      CASE WHEN json_type(g.permissions) = 'array' THEN g.permissions ELSE '[]' END ELSE '[]' END)
    WHERE value IN ('*','unlimited_quotas')
  )
) THEN 4 ELSE COALESCE(user_levels.level,0) END
FROM users LEFT JOIN user_levels ON user_levels.user_id = users.id
UNION ALL
SELECT 'owner','group-level-4';

-- The account audit row also invalidates a concurrent delegated permission check.
CREATE TRIGGER user_levels_log_insert AFTER INSERT ON user_levels
BEGIN
  INSERT INTO account_admin_events (id,scope,action,actor_name,target_name)
  SELECT lower(hex(randomblob(16))),'user','level_upgrade','系统',username || ' → ' || NEW.level || ' 级'
  FROM users WHERE id = NEW.user_id;
END;

CREATE TRIGGER user_levels_log_upgrade AFTER UPDATE OF level ON user_levels WHEN NEW.level > OLD.level
BEGIN
  INSERT INTO account_admin_events (id,scope,action,actor_name,target_name)
  SELECT lower(hex(randomblob(16))),'user','level_upgrade','系统',username || ' → ' || NEW.level || ' 级'
  FROM users WHERE id = NEW.user_id;
END;

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0021_level_groups','1');
`

// Keep migrations/0022_remove_regular_group.sql in sync.
export const removeRegularGroupMigrationSql = `DELETE FROM user_groups WHERE id = 'group-user';

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0022_remove_regular_group','1');
`

// Keep migrations/0023_nsfw_preferences.sql in sync.
export const nsfwPreferencesMigrationSql = `CREATE TABLE IF NOT EXISTS user_nsfw_opt_ins (
  user_id TEXT PRIMARY KEY NOT NULL
);

CREATE VIEW IF NOT EXISTS nsfw_tags AS
SELECT id FROM tags WHERE normalized_name IN ('nsfw','#nsfw');

CREATE TRIGGER IF NOT EXISTS user_nsfw_on_delete AFTER DELETE ON users
BEGIN
  DELETE FROM user_nsfw_opt_ins WHERE user_id = OLD.id;
END;

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0023_nsfw_preferences','1');
`

// Keep migrations/0024_group_permissions_and_quotas.sql in sync.
export const groupQuotasMigrationSql = `
ALTER TABLE user_groups ADD COLUMN bookmark_limit INTEGER CHECK (bookmark_limit >= 0);
ALTER TABLE user_groups ADD COLUMN comment_limit INTEGER CHECK (comment_limit >= 0);
ALTER TABLE user_groups ADD COLUMN favorite_limit INTEGER CHECK (favorite_limit >= 0);

UPDATE user_groups SET
  comment_limit = CASE id WHEN 'group-level-0' THEN 1 WHEN 'group-level-1' THEN 2 WHEN 'group-level-2' THEN 3 WHEN 'group-level-3' THEN 4 END,
  favorite_limit = CASE id WHEN 'group-level-0' THEN 10 WHEN 'group-level-1' THEN 100 WHEN 'group-level-2' THEN 1000 WHEN 'group-level-3' THEN 10000 END
WHERE id IN ('group-level-0','group-level-1','group-level-2','group-level-3');

-- Retain the batch permissions existing global tag managers already had.
UPDATE user_groups SET permissions = (
  SELECT json_group_array(value) FROM (
    SELECT value FROM json_each(user_groups.permissions)
    UNION SELECT 'add_bookmark_tags'
    UNION SELECT 'remove_bookmark_tags'
  )
) WHERE CASE WHEN json_valid(permissions) THEN json_type(permissions) = 'array' ELSE 0 END
  AND EXISTS (SELECT 1 FROM json_each(permissions) WHERE value = 'manage_tags');

CREATE INDEX operations_direct_publish_by_actor ON operations(actor_id) WHERE action = 'create';

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0024_group_permissions_and_quotas','1');
`

// Keep migrations/0025_bookmark_tag_quotas.sql in sync.
export const bookmarkTagQuotasMigrationSql = `
ALTER TABLE user_groups ADD COLUMN tag_limit INTEGER NOT NULL DEFAULT 12 CHECK (tag_limit BETWEEN 0 AND 12);

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0025_bookmark_tag_quotas','1');
`

// Keep migrations/0026_user_registration_method.sql in sync.
export const registrationMethodsMigrationSql = `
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
`

// Keep migrations/0027_registration_setup.sql in sync.
export const registrationSetupMigrationSql = `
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
`

// Keep migrations/0028_unlimited_bookmark_tags.sql in sync.
export const unlimitedBookmarkTagsMigrationSql = `
ALTER TABLE user_groups ADD COLUMN tag_limit_unlimited INTEGER NOT NULL DEFAULT 0 CHECK (tag_limit_unlimited IN (0,1));

-- The API checks the acting user's limit in the same transaction as the tag edit.
DROP TRIGGER IF EXISTS bookmark_tags_limit;

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0028_unlimited_bookmark_tags','1');
`

// Keep migrations/0029_bookmark_submission_permissions.sql in sync.
export const bookmarkSubmissionPermissionsMigrationSql = `
-- Preserve account submissions for the existing levels, including the unlimited level.
UPDATE user_groups
SET permissions = json_insert(
  CASE WHEN json_valid(permissions) THEN CASE json_type(permissions) WHEN 'array' THEN permissions ELSE '[]' END ELSE '[]' END,
  '$[#]', 'submit_bookmarks'
)
WHERE id IN ('group-level-0','group-level-1','group-level-2','group-level-3','group-level-4')
  AND NOT EXISTS (
    SELECT 1 FROM json_each(CASE WHEN json_valid(permissions) THEN permissions ELSE '[]' END)
    WHERE typeof(key) = 'integer' AND value IN ('*','submit_bookmarks')
  );

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0029_bookmark_submission_permissions','1');
`

// Keep migrations/0030_bookmark_review_and_inbox.sql in sync.
export const bookmarkReviewAndInboxMigrationSql = `
-- Keep both review permissions for groups with the former combined grant.
UPDATE user_groups SET permissions = (
  SELECT json_group_array(value) FROM (
    SELECT value FROM json_each(user_groups.permissions) WHERE value != 'review_submissions'
    UNION SELECT 'review_user_submissions'
    UNION SELECT 'review_anonymous_submissions'
  )
) WHERE CASE WHEN json_valid(permissions) THEN json_type(permissions) = 'array' ELSE 0 END
  AND EXISTS (SELECT 1 FROM json_each(permissions) WHERE value = 'review_submissions');

ALTER TABLE submissions ADD COLUMN rejection_reason TEXT;

CREATE TABLE user_inbox_messages (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  read_at TEXT
);
CREATE INDEX user_inbox_messages_by_user ON user_inbox_messages(user_id,created_at DESC,id DESC);
CREATE INDEX user_inbox_unread_by_user ON user_inbox_messages(user_id) WHERE read_at IS NULL;

-- Delivery is part of the decision transaction. Reverting an approval also notifies the submitter.
CREATE TRIGGER submission_review_message AFTER UPDATE OF status ON submissions
WHEN NEW.status != OLD.status AND (
  NEW.submitter_id = 'owner' OR EXISTS (SELECT 1 FROM users WHERE id = NEW.submitter_id)
)
BEGIN
  INSERT INTO user_inbox_messages (id,user_id,subject,body)
  VALUES (
    lower(hex(randomblob(16))), NEW.submitter_id,
    CASE NEW.status
      WHEN 'approved' THEN '书签审核通过'
      WHEN 'rejected' THEN '书签审核未通过'
      ELSE '书签回到待审核'
    END,
    '《' || NEW.title || '》' || CASE NEW.status
      WHEN 'approved' THEN '已通过审核并发布。'
      WHEN 'rejected' THEN '未通过审核。' || CASE WHEN NEW.rejection_reason IS NULL THEN '' ELSE char(10) || '拒绝理由：' || NEW.rejection_reason END
      ELSE '的审核结果已撤回，书签回到待审核队列。'
    END
  );
END;

CREATE TRIGGER user_inbox_on_delete AFTER DELETE ON users
BEGIN
  DELETE FROM user_inbox_messages WHERE user_id = OLD.id;
END;

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0030_bookmark_review_and_inbox','1');
`

// Keep migrations/0031_linuxdo_initial_levels.sql in sync.
export const linuxDoInitialLevelsMigrationSql = `
ALTER TABLE linuxdo_registration_states ADD COLUMN trust_level INTEGER NOT NULL DEFAULT 0
  CHECK (typeof(trust_level) = 'integer' AND trust_level >= 0);

INSERT OR IGNORE INTO settings (key,value) VALUES ('migration_0031_linuxdo_initial_levels','1');
`
