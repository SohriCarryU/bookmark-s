import type { Database, Statement } from './db.js'
import type { EarnedLevel, GroupQuotas, LevelProgress, QuotaKey } from '../shared/user-levels.js'

export function recordEarnedLevel(userIdSql: string, params: unknown[]): Statement {
  return {
    sql: `INSERT INTO user_levels (user_id,level)
      SELECT user_id,level FROM user_level_progress WHERE user_id = ${userIdSql} AND level > 0
      ON CONFLICT(user_id) DO UPDATE SET level = excluded.level WHERE excluded.level > user_levels.level`,
    params,
  }
}

export const quotaColumns = { bookmarks: 'bookmark_limit', comments: 'comment_limit', favorites: 'favorite_limit', tags: 'tag_limit' } as const
export const bookmarkTagLimitSql = 'CASE WHEN tag_limit_unlimited = 0 THEN tag_limit ELSE NULL END'
export const directPublishesSql = "SELECT COUNT(*) FROM operations WHERE action = 'create' AND actor_id = ?"

export function levelLimitSql(kind: QuotaKey) {
  return `(SELECT ${kind === 'tags' ? bookmarkTagLimitSql : quotaColumns[kind]} FROM user_groups WHERE id = 'group-level-' ||
    COALESCE((SELECT level FROM user_levels WHERE user_id = ?),0))`
}

export function getLevelGroupSettings(db: Database) {
  return db.all<GroupQuotas & { permissions: string }>(`SELECT permissions,bookmark_limit AS bookmarks,comment_limit AS comments,
    favorite_limit AS favorites,${bookmarkTagLimitSql} AS tags
    FROM user_groups WHERE id IN ('group-level-0','group-level-1','group-level-2','group-level-3','group-level-4') ORDER BY id`)
}

export async function getLevelProgress(db: Database, id: string): Promise<(Omit<LevelProgress, 'level'> & { level: EarnedLevel }) | undefined> {
  return db.get<Omit<LevelProgress, 'level'> & { level: EarnedLevel }>(`
    SELECT COALESCE(earned.level,0) AS level, approved_sites AS approvedSites, comment_likes AS commentLikes,
      (SELECT COUNT(*) FROM user_favorites WHERE user_id = progress.user_id) AS favoriteCount
    FROM user_level_progress AS progress LEFT JOIN user_levels AS earned ON earned.user_id = progress.user_id
    WHERE progress.user_id = ?`, [id])
}

export async function getCommentQuota(db: Database, userId: string, bookmarkId: string, unlimited: boolean) {
  const row = await db.get<{ limit: number | null; used: number }>(`
    SELECT ${levelLimitSql('comments')} AS "limit",
      (SELECT COUNT(*) FROM bookmark_comments WHERE author_id = account.id AND bookmark_id = ?) AS used
    FROM (SELECT id FROM users WHERE id = ? UNION ALL SELECT 'owner' WHERE ? = 'owner') AS account`, [userId, bookmarkId, userId, userId])
  return row ? { used: row.used, limit: unlimited ? null : row.limit } : undefined
}
