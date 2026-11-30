import type { Database, Statement } from './db.js'
import { levelLimits, type EarnedLevel, type LevelProgress } from '../shared/user-levels.js'

export function recordEarnedLevel(userIdSql: string, params: unknown[]): Statement {
  return {
    sql: `INSERT INTO user_levels (user_id,level)
      SELECT user_id,level FROM user_level_progress WHERE user_id = ${userIdSql} AND level > 0
      ON CONFLICT(user_id) DO UPDATE SET level = excluded.level WHERE excluded.level > user_levels.level`,
    params,
  }
}

// Bind the account ID to the single parameter in this expression.
export function levelLimitSql(kind: keyof (typeof levelLimits)[number]) {
  const levels = levelLimits.map((limits, level) => `WHEN ${level} THEN ${limits[kind]}`).join(' ')
  return `CASE (SELECT level FROM user_level_progress WHERE user_id = ?) ${levels} ELSE ${levelLimits[0][kind]} END`
}

export async function getLevelProgress(db: Database, id: string): Promise<(Omit<LevelProgress, 'level'> & { level: EarnedLevel }) | undefined> {
  return db.get<Omit<LevelProgress, 'level'> & { level: EarnedLevel }>(`
    SELECT level, approved_sites AS approvedSites, comment_likes AS commentLikes,
      (SELECT COUNT(*) FROM user_favorites WHERE user_id = progress.user_id) AS favoriteCount
    FROM user_level_progress AS progress WHERE user_id = ?`, [id])
}

export async function getCommentQuota(db: Database, userId: string, bookmarkId: string, unlimited: boolean) {
  const row = await db.get<{ level: EarnedLevel; used: number }>(`
    SELECT level,(SELECT COUNT(*) FROM bookmark_comments WHERE author_id = progress.user_id AND bookmark_id = ?) AS used
    FROM user_level_progress AS progress WHERE user_id = ?`, [bookmarkId, userId])
  return row ? { used: row.used, limit: unlimited ? null : levelLimits[row.level].comments } : undefined
}
