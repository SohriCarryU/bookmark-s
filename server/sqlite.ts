import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import type { Database, Statement } from './db.js'
import { bookmarkReviewAndInboxMigrationSql, bookmarkSubmissionPermissionsMigrationSql, linuxDoInitialLevelsMigrationSql } from './schema.js'
import { bookmarkCommentsMigrationSql, bookmarkCommentLikesMigrationSql, bookmarkVotesMigrationSql, accountManagementMigrationSql, userLevelsMigrationSql, revokedSessionsMigrationSql, linuxDoLoginMigrationSql, recentVisitsMigrationSql, levelGroupsMigrationSql, removeRegularGroupMigrationSql, nsfwPreferencesMigrationSql, groupQuotasMigrationSql, bookmarkTagQuotasMigrationSql, registrationMethodsMigrationSql, registrationSetupMigrationSql, unlimitedBookmarkTagsMigrationSql } from './schema.js'
import { schemaSql, seedSql, tagsMigrationSql, accountsMigrationSql, sitePermissionsMigrationSql, collectionsMigrationSql, operationsMigrationSql, categoryOperationsMigrationSql, personalFavoritesMigrationSql, bookmarkIconsMigrationSql, userGroupsMigrationSql, scopedPinPermissionsMigrationSql, groupSitePermissionsMigrationSql } from './schema.js'

export function createSqliteDatabase(filename: string): Database & { close(): void } {
  const sqlite = new DatabaseSync(filename)
  sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
  sqlite.exec(schemaSql)
  // Seed only a new database. An emptied collection stays empty after a restart.
  const seeded = sqlite.prepare("SELECT value FROM settings WHERE key = 'seeded'").get()
  if (!seeded) {
    sqlite.exec(`BEGIN; ${seedSql} INSERT INTO settings (key, value) VALUES ('seeded', '1'); COMMIT;`)
  }
  const tagsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0002_tags'").get()
  if (!tagsMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${tagsMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const accountsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0003_accounts'").get()
  if (!accountsMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${accountsMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const permissionsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0004_site_permissions'").get()
  if (!permissionsMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${sitePermissionsMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const collectionsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0005_collections_preferences'").get()
  if (!collectionsMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${collectionsMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const operationsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0006_operations'").get()
  if (!operationsMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${operationsMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const categoryOperationsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0007_category_operations'").get()
  if (!categoryOperationsMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${categoryOperationsMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const personalFavoritesMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0008_personal_favorites'").get()
  if (!personalFavoritesMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${personalFavoritesMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const bookmarkIconsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0009_bookmark_icons'").get()
  if (!bookmarkIconsMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${bookmarkIconsMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const userGroupsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0010_user_groups'").get()
  if (!userGroupsMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${userGroupsMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const scopedPinsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0011_scoped_pin_permissions'").get()
  if (!scopedPinsMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${scopedPinPermissionsMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const groupSitePermissionsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0012_group_site_permissions'").get()
  if (!groupSitePermissionsMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${groupSitePermissionsMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const bookmarkCommentsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0013_bookmark_comments'").get()
  if (!bookmarkCommentsMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${bookmarkCommentsMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const commentLikesMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0014_bookmark_comment_likes'").get()
  if (!commentLikesMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${bookmarkCommentLikesMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const bookmarkVotesMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0015_bookmark_votes'").get()
  if (!bookmarkVotesMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${bookmarkVotesMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const accountManagementMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0016_account_management'").get()
  if (!accountManagementMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${accountManagementMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const userLevelsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0017_user_levels'").get()
  if (!userLevelsMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${userLevelsMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const revokedSessionsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0018_revoked_sessions'").get()
  if (!revokedSessionsMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${revokedSessionsMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const linuxDoMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0019_linuxdo_login'").get()
  if (!linuxDoMigrated) {
    try {
      sqlite.exec('BEGIN IMMEDIATE')
      if (!sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0019_linuxdo_login'").get()) sqlite.exec(linuxDoLoginMigrationSql)
      sqlite.exec('COMMIT')
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const recentVisitsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0020_bookmark_recent_visits'").get()
  if (!recentVisitsMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${recentVisitsMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const levelGroupsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0021_level_groups'")
  if (!levelGroupsMigrated.get()) {
    try {
      sqlite.exec('BEGIN IMMEDIATE')
      if (!levelGroupsMigrated.get()) sqlite.exec(levelGroupsMigrationSql)
      sqlite.exec('COMMIT')
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const regularGroupRemoved = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0022_remove_regular_group'").get()
  if (!regularGroupRemoved) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${removeRegularGroupMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const nsfwPreferencesMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0023_nsfw_preferences'").get()
  if (!nsfwPreferencesMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${nsfwPreferencesMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const groupQuotasMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0024_group_permissions_and_quotas'").get()
  if (!groupQuotasMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${groupQuotasMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const bookmarkTagQuotasMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0025_bookmark_tag_quotas'").get()
  if (!bookmarkTagQuotasMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${bookmarkTagQuotasMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const registrationMethodsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0026_user_registration_method'").get()
  if (!registrationMethodsMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${registrationMethodsMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const registrationSetupMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0027_registration_setup'").get()
  if (!registrationSetupMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${registrationSetupMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const unlimitedBookmarkTagsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0028_unlimited_bookmark_tags'").get()
  if (!unlimitedBookmarkTagsMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${unlimitedBookmarkTagsMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const bookmarkSubmissionPermissionsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0029_bookmark_submission_permissions'").get()
  if (!bookmarkSubmissionPermissionsMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${bookmarkSubmissionPermissionsMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const bookmarkReviewAndInboxMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0030_bookmark_review_and_inbox'").get()
  if (!bookmarkReviewAndInboxMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${bookmarkReviewAndInboxMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  const linuxDoInitialLevelsMigrated = sqlite.prepare("SELECT value FROM settings WHERE key = 'migration_0031_linuxdo_initial_levels'").get()
  if (!linuxDoInitialLevelsMigrated) {
    try {
      sqlite.exec(`BEGIN IMMEDIATE; ${linuxDoInitialLevelsMigrationSql} COMMIT;`)
    } catch (error) {
      sqlite.exec('ROLLBACK')
      sqlite.close()
      throw error
    }
  }
  return {
    async all<T>(sql: string, params: unknown[] = []) {
      return sqlite.prepare(sql).all(...params as SQLInputValue[]) as T[]
    },
    async get<T>(sql: string, params: unknown[] = []) {
      return sqlite.prepare(sql).get(...params as SQLInputValue[]) as T | undefined
    },
    async run(sql: string, params: unknown[] = []) {
      sqlite.prepare(sql).run(...params as SQLInputValue[])
    },
    async batch(statements: Statement[]) {
      sqlite.exec('BEGIN IMMEDIATE')
      try {
        for (const { sql, params = [] } of statements) sqlite.prepare(sql).run(...params as SQLInputValue[])
        sqlite.exec('COMMIT')
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
    async readBatch<T>(statements: Statement[]) {
      if (!statements.length) return []
      sqlite.exec('BEGIN')
      try {
        // Keep the complete read loop synchronous so requests using this same
        // connection cannot accidentally join the read transaction.
        const rows = statements.map(({ sql, params = [] }) => sqlite.prepare(sql).all(...params as SQLInputValue[]) as T[])
        sqlite.exec('COMMIT')
        return rows
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
    close() { sqlite.close() },
  }
}
