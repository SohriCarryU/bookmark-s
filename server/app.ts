import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import type { Database, Statement } from './db.js'
import { hashPassword, verifyPassword } from './password.js'
import { ApiError } from './errors.js'
import { auditedMutation, bookmarkHistory, listBookmarkEditors, listOperations, operationDetail, revertOperation } from './audit.js'
import { RateLimiter, RateLimitError } from './rate-limit.js'
import { customSiteIconUrl, publicIconUrl, siteIconCacheVersion, siteIconOrigin } from '../shared/site-icons.js'
import type { SiteIconResolver } from './site-icons.js'
import type { BookmarkSnapshotResolver } from './bookmark-snapshot.js'
import type { BookmarkPreviewResolver } from './bookmark-preview.js'
import type { WebDavBackupService } from './webdav-backup.js'
import type { S3BackupService } from './s3-backup.js'
import { allPermissions, bookmarkEditPermissions, bookmarkFieldPermissions, expandPermissions, permissionKeys, permissionLabels, unlimitedQuotaPermission, type PermissionKey } from '../shared/permissions.js'
import { compareBookmarkPopularity, type BookmarkRanking } from '../shared/bookmark-ranking.js'
import { bookmarkTagLimitSql, directPublishesSql, getCommentQuota, getLevelGroupSettings, getLevelProgress, levelLimitSql, quotaColumns, recordEarnedLevel } from './user-levels.js'
import { defaultBookmarkTagLimit, maxTagsPerRequest, quotaKeys, quotaLabels, type EarnedLevel, type GroupQuotas, type LevelProgress, type UserLevel } from '../shared/user-levels.js'
import { registrationMethodLabels, type RegistrationMethod } from '../shared/registration-methods.js'
import { commonSecurityHeaders } from '../shared/security.js'
import { externalLoginStartPath, isLinuxDoInitialLevelMode, linuxDoBookmarkParam, linuxDoCallbackPath, linuxDoProvider, linuxDoRegistrationPath, linuxDoResultParam, type LinuxDoLoginResult, type LinuxDoRegistration, type LinuxDoSettings } from '../shared/linuxdo-login.js'
import { createLinuxDoClient, type LinuxDoConfig, type LinuxDoIdentity } from './linuxdo.js'

export interface AppConfig {
  adminUsername: string
  adminPassword: string
  sessionSecret: string
  secureCookies?: boolean
  publicOrigin?: string
  linuxDo?: LinuxDoConfig
  /** Each runtime supplies a trusted client address; request headers are not trusted by default. */
  clientIp?: (context: Context) => string
  /** Runtime-specific public-network transport and a bounded icon cache. */
  resolveSiteIcon?: SiteIconResolver
  resolveBookmarkSnapshot?: BookmarkSnapshotResolver
  resolveBookmarkPreview?: BookmarkPreviewResolver
  webdav?: WebDavBackupService
  s3?: S3BackupService
}

interface Category {
  id: string
  name: string
  icon: string
  color: string
  sortOrder: number
}
interface Bookmark {
  id: string
  title: string
  url: string
  iconUrl: string | null
  description: string
  categoryId: string
  categoryIds: string[]
  pinnedCategoryIds: string[]
  editedBy: string[]
  clicks: number
  pinned: boolean | number
  createdAt: string
  createdBy: string | null
  anonymousContributor?: boolean
  tags: Tag[]
}
interface Tag { id: string; name: string }
interface BookmarkComment { id: string; authorId: string; authorName: string; body: string; createdAt: string }
interface TagInput { name: string; normalizedName: string }
type BookmarkRow = Omit<Bookmark, 'anonymousContributor'> & { anonymousContributor: number }
interface Submission extends Omit<Bookmark, 'clicks' | 'pinned' | 'pinnedCategoryIds' | 'editedBy' | 'iconUrl' | 'anonymousContributor'> {
  status: 'pending' | 'approved' | 'rejected'
}
interface InboxMessage {
  id: string
  subject: string
  body: string
  createdAt: string
  readAt: string | null
}
export interface User {
  id: string
  username: string
  role: 'admin' | 'user'
  canAddBookmarks: boolean
  canPinBookmarks: boolean
  canPinCategoryBookmarks: boolean
  canPinAllBookmarks: boolean
  isOwner: boolean
  groups?: UserGroupSummary[]
  permissions?: PermissionKey[]
}
export interface UserGroupSummary {
  id: string
  name: string
  description: string
  permissions: PermissionKey[]
  isSystem: boolean
  isDefault: boolean
  level?: UserLevel
  quotas?: GroupQuotas
}
interface UserGroup extends UserGroupSummary { memberCount: number }
interface StoredUser extends Pick<User, 'id' | 'username' | 'role'> {
  passwordHash: string
  sessionVersion: number
  disabledAt: string | null
}
interface DirectoryUser extends Pick<User, 'id' | 'username' | 'role'> {
  createdAt: string | null
  lastLoginAt: string | null
  disabledAt: string | null
  registrationMethod: RegistrationMethod
}
interface PasswordState { passwordHash: string; sessionVersion: number }
export interface SiteSettings {
  siteMode: 'public' | 'private'
  cacheSiteIcons: boolean
  registrationDisabled: boolean
}
type SessionFingerprint = { fingerprint: string; expiresAt: number }
type AppEnv = { Variables: { user: User | null; settings: SiteSettings; linuxDoSettings: LinuxDoSettings; visitorId: string; clientIp: string; accountRevision: number; authSession?: SessionFingerprint } }
const userFields = 'id, username, role, password_hash AS passwordHash, session_version AS sessionVersion, disabled_at AS disabledAt'
const groupPermissionKeys = new Set<string>([...permissionKeys, 'edit_bookmarks', 'review_submissions'])
function levelOfGroup(id: string): UserLevel | undefined {
  const level = /^group-level-([0-4])$/.exec(id)?.[1]
  return level === undefined ? undefined : Number(level) as UserLevel
}
function parsePermissions(value: string): PermissionKey[] {
  try {
    const parsed: unknown = JSON.parse(value || '[]')
    if (!Array.isArray(parsed)) return []
    if (parsed.includes('*')) return [...allPermissions]
    return expandPermissions(parsed.filter((item): item is string => typeof item === 'string'))
  } catch { return [] }
}
const bookmarkFields = `id, title, url, description, category_id AS categoryId, clicks, pinned, created_at AS createdAt,
  created_by AS createdBy, icon_url AS iconUrl, (source_submission_id IS NOT NULL AND created_by IS NULL) AS anonymousContributor`
const submissionFields = 'id, title, url, description, category_id AS categoryId, status, created_at AS createdAt, created_by AS createdBy, rejection_reason AS rejectionReason'
const submissionReviewScope = '((? AND created_by IS NOT NULL) OR (? AND created_by IS NULL))'
const categoryFields = 'id, name, icon, color, sort_order AS sortOrder'
const COOKIE_NAME = 'bookmark_s_session'
const VISITOR_COOKIE_NAME = 'bookmark_s_visitor'
const LINUXDO_STATE_SECONDS = 10 * 60
const authTokenFormat = /^[A-Za-z0-9_-]{43}$/
const MAX_BLOCKED_TAGS = 1000
const hideNsfwBookmark = `NOT EXISTS (
  SELECT 1 FROM bookmark_tags link JOIN nsfw_tags ON nsfw_tags.id = link.tag_id
  WHERE link.bookmark_id = bookmarks.id AND NOT EXISTS (SELECT 1 FROM user_nsfw_opt_ins WHERE user_id = ?)
)`
const visibleBookmarkConditions = `${hideNsfwBookmark} AND NOT EXISTS (
  SELECT 1 FROM bookmark_tags link JOIN user_blocked_tags blocked ON blocked.tag_id = link.tag_id
  WHERE link.bookmark_id = bookmarks.id AND blocked.user_id = ? AND blocked.tag_id NOT IN (SELECT id FROM nsfw_tags)
)`
const siteSettingKeys = { siteMode: 'site_mode', cacheSiteIcons: 'cache_site_icons', registrationDisabled: 'registration_disabled' } as const
const linuxDoSettingKeys = {
  loginEnabled: 'linuxdo_login_enabled',
  signupEnabled: 'linuxdo_signup_enabled',
  initialLevelMode: 'linuxdo_initial_level_mode',
} as const
const siteAndAuthSettingKeys = [...Object.values(siteSettingKeys), ...Object.values(linuxDoSettingKeys)]
const publicSite = `(SELECT value FROM settings WHERE key = '${siteSettingKeys.siteMode}') = 'public'`
const directSignupAllowed = `${publicSite} AND (SELECT value FROM settings WHERE key = '${siteSettingKeys.registrationDisabled}') = '0'`
const linuxDoLoginAllowed = `NOT EXISTS (SELECT 1 FROM settings WHERE key = '${linuxDoSettingKeys.loginEnabled}' AND value = '0')`
const linuxDoSignupEnabled = `${linuxDoLoginAllowed}
  AND NOT EXISTS (SELECT 1 FROM settings WHERE key = '${linuxDoSettingKeys.signupEnabled}' AND value = '0')`
const linuxDoSignupAllowed = `${linuxDoSignupEnabled} AND ${publicSite}`
const quotaPermissions = { bookmarks: 'add_bookmarks', tags: 'add_bookmark_tags', comments: null, favorites: null } as const
const directRegistrationPath = '/api/auth/register'
const guestRoutes = new Set(['/api/bootstrap', '/api/health', '/api/auth/login', '/api/auth/logout', externalLoginStartPath,
  linuxDoCallbackPath, linuxDoRegistrationPath, directRegistrationPath])
const VISITOR_SECONDS = 60 * 60 * 24 * 180
const SESSION_SECONDS = 60 * 60 * 24 * 7
const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const decode = (value: string) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), character => character.charCodeAt(0))
const asBookmark = ({ anonymousContributor, ...bookmark }: BookmarkRow): Bookmark => ({
  ...bookmark, pinned: Boolean(bookmark.pinned), ...(anonymousContributor ? { anonymousContributor: true } : {}),
})
const usernameKey = (value: string) => value.normalize('NFKC').toLowerCase()
const validUsername = (value: string) => value.length <= 40 && /^[\p{L}\p{N}_.-]+$/u.test(value)

function stringField(value: unknown, label: string, max: number, required = true): string {
  if (typeof value !== 'string') {
    if (!required && value === undefined) return ''
    throw new ApiError(`请填写${label}`)
  }
  const trimmed = value.trim()
  if (required && !trimmed) throw new ApiError(`请填写${label}`)
  if (trimmed.length > max) throw new ApiError(`${label}不能超过 ${max} 个字符`)
  return trimmed
}

function passwordField(value: unknown): string {
  if (typeof value !== 'string' || value.length < 10 || value.length > 256) throw new ApiError('密码需要为 10–256 个字符')
  return value
}

function roleField(value: unknown): User['role'] {
  if (value !== 'admin' && value !== 'user') throw new ApiError('请选择管理员或用户权限')
  return value
}

function groupIdsField(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 100
    || value.some(id => typeof id !== 'string' || !id.trim() || id.length > 100)) {
    throw new ApiError('用户组列表格式不正确')
  }
  return [...new Set(value.map(id => id.trim()))]
}

function permissionsField(value: unknown): PermissionKey[] {
  if (!Array.isArray(value) || value.length > groupPermissionKeys.size || value.some(permission => typeof permission !== 'string' || !groupPermissionKeys.has(permission))) {
    throw new ApiError('权限列表格式不正确')
  }
  return expandPermissions(value)
}

function tagName(value: unknown): TagInput {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) throw new ApiError('标签名称格式不正确')
  const name = value.normalize('NFKC').trim().replace(/\s+/g, ' ')
  if (!name || [...name].length > 24) throw new ApiError('标签名称需要为 1–24 个字符')
  return { name, normalizedName: name.toLowerCase() }
}

function tagInputs(value: unknown, limit: number | null = defaultBookmarkTagLimit): TagInput[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > maxTagsPerRequest) throw new ApiError(`标签需要是名称数组，每次最多提交 ${maxTagsPerRequest} 个标签`)
  const unique = new Map<string, TagInput>()
  for (const input of value) {
    const tag = tagName(input)
    if (!unique.has(tag.normalizedName)) unique.set(tag.normalizedName, tag)
  }
  if (limit !== null && unique.size > limit) throw new ApiError(`每个书签最多 ${limit} 个标签`)
  return [...unique.values()]
}

function createTagStatements(tags: TagInput[]): Statement[] {
  if (!tags.length) return []
  return [{
    sql: `INSERT INTO tags (id,name,normalized_name)
      SELECT json_extract(value,'$.id'),json_extract(value,'$.name'),json_extract(value,'$.normalizedName')
      FROM json_each(?) WHERE 1 ON CONFLICT(normalized_name) DO NOTHING`,
    params: [JSON.stringify(tags.map(tag => ({ id: crypto.randomUUID(), ...tag })))],
  }]
}

function assignTagStatement(table: 'bookmark' | 'submission', ids: string[], tags: TagInput[]): Statement {
  // JSON arrays use two bind parameters even for 200 bookmarks, below D1's limit.
  return {
    sql: `INSERT OR IGNORE INTO ${table}_tags (${table}_id, tag_id)
      SELECT selected.value, tags.id FROM json_each(?) AS selected CROSS JOIN tags
      WHERE tags.normalized_name IN (SELECT value FROM json_each(?))`,
    params: [JSON.stringify(ids), JSON.stringify(tags.map(tag => tag.normalizedName))],
  }
}

function removeBookmarkTags(ids: string[], tags: TagInput[]): Statement {
  return {
    sql: `DELETE FROM bookmark_tags WHERE bookmark_id IN (SELECT value FROM json_each(?))
      AND tag_id IN (SELECT id FROM tags WHERE normalized_name IN (SELECT value FROM json_each(?)))`,
    params: [JSON.stringify(ids), JSON.stringify(tags.map(tag => tag.normalizedName))],
  }
}

function websiteUrl(value: unknown) {
  const raw = stringField(value, '网站链接', 2048)
  let url: URL
  try { url = new URL(raw) } catch { throw new ApiError('请输入完整的网址，例如 https://example.com') }
  if (!['https:', 'http:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
    throw new ApiError('网站链接必须是有效的 HTTP 或 HTTPS 地址')
  }
  return url.pathname === '/' && !url.search && !url.hash ? url.origin : url.href
}

function bookmarkIconUrl(value: unknown): string | null {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) return null
  const url = typeof value === 'string' ? customSiteIconUrl(value) : undefined
  if (!url) throw new ApiError('自定义图标必须是有效的公网 HTTPS 图片地址，长度不能超过 4096 个字符')
  return url.href
}

async function readBody(c: Context, { allowEmpty = false } = {}): Promise<Record<string, unknown>> {
  if (allowEmpty && await c.req.text() === '') return {}
  if (c.req.header('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') throw new ApiError('请使用 JSON 格式提交数据')
  try {
    const value: unknown = await c.req.json()
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error()
    return value as Record<string, unknown>
  } catch { throw new ApiError('提交的数据格式不正确') }
}

export function createApp(db: Database, config: AppConfig) {
  const app = new Hono<AppEnv>()
  let publicOrigin: string | undefined
  if (config.publicOrigin) {
    const url = new URL(config.publicOrigin)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('PUBLIC_URL must be an HTTP or HTTPS origin, for example https://bookmarks.example.com')
    }
    publicOrigin = url.origin
  }
  const encoder = new TextEncoder()
  const signingKey = crypto.subtle.importKey('raw', encoder.encode(config.sessionSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
  const linuxDo = createLinuxDoClient(config.linuxDo, publicOrigin)
  const linuxDoCookieName = linuxDo?.secure ? '__Host-bookmark_s_linuxdo' : 'bookmark_s_linuxdo'
  const linuxDoRegistrationCookie = linuxDo?.secure ? '__Host-bookmark_s_linuxdo_register' : 'bookmark_s_linuxdo_register'
  const linuxDoCookieOptions = { httpOnly: true, secure: linuxDo?.secure ?? false, sameSite: 'Lax', path: '/' } as const
  const rateLimiter = new RateLimiter()
  const owner: User = { id: 'owner', username: config.adminUsername, role: 'admin', canAddBookmarks: true, canPinBookmarks: true, canPinCategoryBookmarks: true, canPinAllBookmarks: true, isOwner: true }

  async function setSession(c: Context, user: Pick<User, 'id' | 'username'>, version: number | undefined, secure: boolean) {
    const payload = encode(encoder.encode(JSON.stringify({ id: user.id, username: user.username, version, nonce: crypto.randomUUID(), expires: Date.now() + SESSION_SECONDS * 1000 })))
    const signature = encode(new Uint8Array(await crypto.subtle.sign('HMAC', await signingKey, encoder.encode(payload))))
    setCookie(c, COOKIE_NAME, `${payload}.${signature}`, { httpOnly: true, secure, sameSite: 'Lax', path: '/', maxAge: SESSION_SECONDS })
  }

  async function linuxDoFingerprint(state: string, browserKey: string) {
    return encode(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(`${state}:${browserKey}`))))
  }

  function existingLinuxDoAccount(identityId: string) {
    return db.get<StoredUser>(`UPDATE users SET last_login_at = MAX(COALESCE(last_login_at,''),?)
      WHERE linuxdo_id = ? AND disabled_at IS NULL AND ${linuxDoLoginAllowed} RETURNING ${userFields}`,
    [new Date().toISOString(), identityId])
  }

  function linuxDoRegistrationFingerprint(c: Context) {
    const token = getCookie(c, linuxDoRegistrationCookie) ?? ''
    return linuxDo && authTokenFormat.test(token) ? linuxDoFingerprint('registration', token) : undefined
  }

  async function pendingLinuxDoRegistration(c: Context): Promise<LinuxDoRegistration | undefined> {
    const fingerprint = await linuxDoRegistrationFingerprint(c)
    if (!fingerprint) return undefined
    return db.get<LinuxDoRegistration>(`SELECT fingerprint AS id,username,bookmark_id AS bookmarkId FROM linuxdo_registration_states
      WHERE fingerprint = ? AND expires_at > ? AND ${linuxDoSignupAllowed}`, [fingerprint, Date.now()])
  }

  async function getSettings(): Promise<{ site: SiteSettings; auth: LinuxDoSettings }> {
    const rows = await db.all<{ key: string; value: string }>(
      `SELECT key,value FROM settings WHERE key IN (${siteAndAuthSettingKeys.map(() => '?').join(',')})`, siteAndAuthSettingKeys,
    )
    const values = new Map(rows.map(row => [row.key, row.value]))
    const initialLevelMode = values.get(linuxDoSettingKeys.initialLevelMode)
    return {
      site: {
        siteMode: values.get(siteSettingKeys.siteMode) === 'private' ? 'private' : 'public',
        cacheSiteIcons: values.get(siteSettingKeys.cacheSiteIcons) !== '0',
        registrationDisabled: values.get(siteSettingKeys.registrationDisabled) !== '0',
      },
      auth: {
        configured: !!linuxDo,
        loginEnabled: values.get(linuxDoSettingKeys.loginEnabled) !== '0',
        signupEnabled: values.get(linuxDoSettingKeys.signupEnabled) !== '0',
        initialLevelMode: isLinuxDoInitialLevelMode(initialLevelMode) ? initialLevelMode : 'zero',
      },
    }
  }

  async function ownerPassword() {
    return db.get<PasswordState>("SELECT password_hash AS passwordHash, session_version AS sessionVersion FROM owner_auth WHERE id = 'owner'")
  }

  async function validOwnerPassword(password: string, stored?: PasswordState) {
    if (stored) return verifyPassword(password, stored.passwordHash)
    const [supplied, expected] = await Promise.all([
      crypto.subtle.digest('SHA-256', encoder.encode(password)),
      crypto.subtle.digest('SHA-256', encoder.encode(config.adminPassword)),
    ])
    const left = new Uint8Array(supplied)
    const right = new Uint8Array(expected)
    let difference = 0
    for (let index = 0; index < left.length; index++) difference |= left[index] ^ right[index]
    return difference === 0
  }

  async function groupsForUser(userId: string): Promise<UserGroupSummary[]> {
    const rows = await db.all<{ id: string; name: string; description: string; permissions: string; isSystem: number; isDefault: number }>(
      `SELECT g.id,g.name,g.description,g.permissions,g.is_system AS isSystem,g.is_default AS isDefault
       FROM effective_user_group_members member JOIN user_groups g ON g.id = member.group_id
       WHERE member.user_id = ? ORDER BY g.is_system DESC,g.name,g.id`, [userId])
    return rows.map(group => ({ id: group.id, name: group.name, description: group.description,
      permissions: parsePermissions(group.permissions), isSystem: Boolean(group.isSystem), isDefault: Boolean(group.isDefault), level: levelOfGroup(group.id) }))
  }

  async function listGroups(): Promise<UserGroup[]> {
    const rows = await db.all<GroupQuotas & { id: string; name: string; description: string; permissions: string; isSystem: number; isDefault: number; memberCount: number }>(
      `SELECT user_groups.id,user_groups.name,user_groups.description,user_groups.permissions,
        user_groups.is_system AS isSystem,user_groups.is_default AS isDefault,COUNT(member.user_id) AS memberCount,
        bookmark_limit AS bookmarks,comment_limit AS comments,favorite_limit AS favorites,${bookmarkTagLimitSql} AS tags
       FROM user_groups LEFT JOIN effective_user_group_members member ON member.group_id = user_groups.id
       GROUP BY user_groups.id ORDER BY user_groups.is_system DESC,user_groups.name,user_groups.id`)
    return rows.map(group => {
      const level = levelOfGroup(group.id)
      return { id: group.id, name: group.name, description: group.description,
        permissions: parsePermissions(group.permissions), isSystem: Boolean(group.isSystem), isDefault: Boolean(group.isDefault),
        level, memberCount: group.memberCount + (group.id === 'group-admin' ? 1 : 0),
        quotas: level !== undefined && level < 4
          ? { bookmarks: group.bookmarks, comments: group.comments, favorites: group.favorites, tags: group.tags }
          : undefined }
    })
  }

  async function defaultGroupIds() {
    const groups = await db.all<{ id: string }>('SELECT id FROM user_groups WHERE is_default = 1 ORDER BY name,id')
    return groups.map(group => group.id)
  }

  async function buildUser(user: Pick<User, 'id' | 'username'>): Promise<User> {
    const groups = await groupsForUser(user.id)
    const permissions = new Set<PermissionKey>()
    if (user.id === owner.id) allPermissions.forEach(permission => permissions.add(permission))
    for (const group of groups) group.permissions.forEach(permission => permissions.add(permission))
    return {
      id: user.id, username: user.username, role: groups.some(group => group.id === 'group-admin') || user.id === owner.id ? 'admin' : 'user',
      canAddBookmarks: permissions.has('add_bookmarks'),
      canPinCategoryBookmarks: permissions.has('pin_category_bookmarks'),
      canPinAllBookmarks: permissions.has('pin_all_bookmarks'),
      canPinBookmarks: permissions.has('pin_category_bookmarks') || permissions.has('pin_all_bookmarks'),
      isOwner: user.id === owner.id, groups, permissions: [...permissions],
    }
  }

  function hasPermission(user: User, permission: PermissionKey) {
    return user.isOwner || (user.permissions ?? []).includes(permission)
  }

  async function accountLevelProgress(user: User): Promise<LevelProgress | undefined> {
    const [progress, groups, published] = await Promise.all([
      getLevelProgress(db, user.id), getLevelGroupSettings(db), db.get<{ total: number }>(`SELECT (${directPublishesSql}) AS total`, [user.id]),
    ])
    const levelPermissions = groups.map(group => parsePermissions(group.permissions))
    const quotasByLevel = groups.map(({ permissions, ...quotas }, level) => levelPermissions[level].includes(unlimitedQuotaPermission)
      ? { bookmarks: null, comments: null, favorites: null, tags: null } : quotas)
    const permissionsByLevel = levelPermissions.map(permissions => permissions.filter(permission => permission !== unlimitedQuotaPermission))
    return progress && { ...progress, quotasByLevel, permissionsByLevel, publishedBookmarks: published?.total ?? 0,
      level: hasPermission(user, unlimitedQuotaPermission) ? 4 : progress.level }
  }

  function publicGroup<T extends UserGroupSummary>(group: T, viewer: User) {
    if (hasPermission(viewer, unlimitedQuotaPermission)) return group
    return { ...group, permissions: group.permissions.filter(permission => permission !== unlimitedQuotaPermission) }
  }

  function publicAccount(user: User, viewer: User): User {
    if (hasPermission(viewer, unlimitedQuotaPermission)) return user
    return { ...user, permissions: user.permissions?.filter(permission => permission !== unlimitedQuotaPermission),
      groups: user.groups?.filter(group => group.level !== 4).map(group => publicGroup(group, viewer)) }
  }

  function canManageGroup(actor: User, group: UserGroupSummary) {
    return actor.isOwner || (group.id !== 'group-admin' && group.permissions.every(permission => hasPermission(actor, permission)))
  }

  function canEditGroup(actor: User, group: UserGroupSummary) {
    if (group.level === 4) return actor.role === 'admin'
    return (!group.isSystem || group.level !== undefined) && canManageGroup(actor, group)
  }

  function canAssignGroup(actor: User, group: UserGroupSummary) {
    return group.level === undefined && canManageGroup(actor, group)
  }

  function accountQuotas(actor: User, groups: UserGroup[]) {
    const level = actor.groups?.find(group => group.level !== undefined)?.level
    return level === undefined ? undefined : groups.find(group => group.level === level)?.quotas
  }

  function withinQuota(limit: number | null, maximum: number | null) {
    return maximum === null || (limit !== null && limit <= maximum)
  }

  function canGrantQuotas(actor: User, groups: UserGroup[], quotas: GroupQuotas | undefined, permissions: readonly PermissionKey[]) {
    if (hasPermission(actor, unlimitedQuotaPermission)) return true
    const actorQuotas = accountQuotas(actor, groups)
    if (!actorQuotas || !quotas) return false
    return quotaKeys.every(key => {
      const permission = quotaPermissions[key]
      return (permission !== null && !permissions.includes(permission)) || withinQuota(quotas[key], actorQuotas[key])
    })
  }

  function canManageAccount(actor: User, target: User, groups: UserGroup[]) {
    if (target.isOwner || target.id === actor.id) return false
    if (actor.isOwner) return true
    return target.role !== 'admin' && (target.groups ?? []).every(group => canManageGroup(actor, group))
      && canGrantQuotas(actor, groups, accountQuotas(target, groups), target.permissions ?? [])
  }

  function canGrantLevel(actor: User, groups: UserGroup[], level: EarnedLevel, extraPermissions: PermissionKey[] = []) {
    const group = groups.find(group => group.level === level)
    return actor.isOwner || (!!group && canManageGroup(actor, group)
      && canGrantQuotas(actor, groups, group.quotas, [...group.permissions, ...extraPermissions]))
  }

  async function assertAssignableGroups(actor: User, ids: string[], level: EarnedLevel) {
    const available = await listGroups()
    const groups = available.filter(group => ids.includes(group.id))
    if (groups.length !== ids.length) throw new ApiError('选择的用户组不存在', 404)
    if (groups.some(group => !canAssignGroup(actor, group))) {
      throw new ApiError('你没有分配所选用户组的权限', 403)
    }
    const extraPermissions = groups.flatMap(group => group.permissions)
    if (!extraPermissions.includes(unlimitedQuotaPermission) && !canGrantLevel(actor, available, level, extraPermissions)) {
      throw new ApiError('你没有分配该等级组权限或额度的权限', 403)
    }
  }

  function accountEvent(c: Context<AppEnv>, scope: 'user' | 'group', action: string, target: string): Statement {
    return {
      sql: 'INSERT INTO account_admin_events (id,scope,action,actor_name,target_name) VALUES (?,?,?,?,?)',
      params: [crypto.randomUUID(), scope, action, c.get('user')!.username, target],
    }
  }

  async function saveAccountChanges(c: Context<AppEnv>, statements: Statement[], options: { checkRevision?: boolean; userId?: string } = {}) {
    const checkRevision = options.checkRevision || !c.get('user')!.isOwner
    const id = crypto.randomUUID()
    try {
      if (!checkRevision && !options.userId) return await db.batch(statements)
      // Check the same policy revision that was read before authentication.
      // The guard and writes share one transaction in both SQLite and D1.
      await db.batch([
        { sql: `INSERT INTO operation_guards (id,valid) SELECT ?,
            (? = 0 OR (SELECT COALESCE(MAX(rowid),0) FROM account_admin_events) = ?)
            AND (? IS NULL OR EXISTS (SELECT 1 FROM users WHERE id = ?))`,
          params: [id, checkRevision ? 1 : 0, c.get('accountRevision'), options.userId ?? null, options.userId ?? null] },
        ...statements,
        { sql: 'DELETE FROM operation_guards WHERE id = ?', params: [id] },
      ])
    } catch (error) {
      if (error instanceof Error && /AUDIT_REVERT_CONFLICT|FOREIGN KEY constraint/.test(error.message)) {
        throw new ApiError('账号或用户组已被其他管理员修改，请刷新后重试', 409)
      }
      throw error
    }
  }

  function rateLimit(c: Context<AppEnv>, purpose: string, max: number, seconds: number) {
    return rateLimiter.reserve([{ key: JSON.stringify([purpose, c.get('clientIp')]), max, seconds }])
  }

  async function visitorIdentity(c: Context) {
    const token = getCookie(c, VISITOR_COOKIE_NAME)
    if (token && token.length < 200) {
      try {
        const parts = token.split('.')
        const [id, expires, signature] = parts
        if (parts.length === 3 && /^[0-9a-f-]{36}$/.test(id) && /^\d{13}$/.test(expires) && Number(expires) > Date.now()
          && await crypto.subtle.verify('HMAC', await signingKey, decode(signature), encoder.encode(`visitor:${id}.${expires}`))) {
          return { id }
        }
      } catch { /* Invalid signatures and malformed cookies receive a new anonymous ID. */ }
    }
    const id = crypto.randomUUID()
    const payload = `${id}.${Date.now() + VISITOR_SECONDS * 1000}`
    const signature = encode(new Uint8Array(await crypto.subtle.sign('HMAC', await signingKey, encoder.encode(`visitor:${payload}`))))
    return { id, cookie: `${payload}.${signature}` }
  }

  async function getUser(c: Context<AppEnv>) {
    const token = getCookie(c, COOKIE_NAME)
    if (!token || token.length > 2048) return null
    const parts = token.split('.')
    if (parts.length !== 2) return null
    const [payload, signature] = parts
    let session: { id?: string; username?: string; version?: number; expires: number }
    try {
      const valid = await crypto.subtle.verify('HMAC', await signingKey, decode(signature), encoder.encode(payload))
      if (!valid) return null
      session = JSON.parse(new TextDecoder().decode(decode(payload)))
      if (!session || !Number.isSafeInteger(session.expires) || session.expires <= Date.now()) return null
    } catch { return null }
    // Fingerprint the authenticated payload, independent of the cookie's encoding.
    const fingerprint = encode(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(payload))))
    if (await db.get('SELECT 1 FROM revoked_sessions WHERE fingerprint = ?', [fingerprint])) return null
    const authSession = { fingerprint, expiresAt: session.expires }
    // Keep existing environment-admin sessions valid through this upgrade.
    if ((session.id === 'owner' || session.id === undefined) && session.username === config.adminUsername) {
      const stored = await ownerPassword()
      if (stored && session.version !== stored.sessionVersion) return null
      c.set('authSession', authSession)
      return owner
    }
    if (typeof session.id !== 'string' || !Number.isInteger(session.version)) return null
    const user = await db.get<StoredUser>(`SELECT ${userFields} FROM users WHERE id = ?`, [session.id])
    if (!user || user.disabledAt || user.sessionVersion !== session.version) return null
    const activeUser = await buildUser(user)
    c.set('authSession', authSession)
    return activeUser
  }

  function requirePermission(permission: PermissionKey) {
    return async (c: Context<AppEnv>, next: () => Promise<void>) => {
      const user = c.get('user')
      if (!user) throw new ApiError('请先登录账户', 401)
      if (!hasPermission(user, permission)) throw new ApiError('当前账户没有执行此操作的权限', 403)
      await next()
    }
  }

  async function requireUser(c: Context<AppEnv>, next: () => Promise<void>) {
    if (!c.get('user')) throw new ApiError('请先登录账户', 401)
    await next()
  }

  async function requireBookmarkCreator(c: Context<AppEnv>, next: () => Promise<void>) {
    const user = c.get('user')
    if (!user) throw new ApiError('请先登录账户', 401)
    if (!user.canAddBookmarks && !hasPermission(user, 'add_bookmarks')) throw new ApiError('当前账户没有添加书签的权限', 403)
    await next()
  }

  async function validateBookmark(body: Record<string, unknown>) {
    const title = stringField(body.title, '网站名称', 80)
    const url = websiteUrl(body.url)
    const description = stringField(body.description, '网站介绍', 300, false)
    const input = body.categoryIds === undefined ? [body.categoryId] : body.categoryIds
    if (!Array.isArray(input) || !input.length || input.length > 100) throw new ApiError('请选择 1–100 个文件夹')
    const categoryIds = [...new Set(input.map(value => stringField(value, '文件夹', 100)))]
    const found = await db.all<{ id: string }>('SELECT id FROM categories WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(categoryIds)])
    if (found.length !== categoryIds.length) throw new ApiError('选择的文件夹不存在')
    return { title, url, description, categoryId: categoryIds[0], categoryIds }
  }

  async function categoryDeletionPreview(id: string) {
    const [category, counts, targetCategories] = await Promise.all([
      db.get<Category>(`SELECT ${categoryFields} FROM categories WHERE id = ?`, [id]),
      db.get<{ bookmarkCount: number; exclusiveBookmarkCount: number; submissionCount: number; exclusiveSubmissionCount: number }>(`SELECT
        (SELECT COUNT(*) FROM bookmark_categories WHERE category_id = ?) AS bookmarkCount,
        (SELECT COUNT(*) FROM bookmark_categories source WHERE source.category_id = ? AND NOT EXISTS
          (SELECT 1 FROM bookmark_categories other WHERE other.bookmark_id = source.bookmark_id AND other.category_id != source.category_id)) AS exclusiveBookmarkCount,
        (SELECT COUNT(*) FROM submission_categories WHERE category_id = ?) AS submissionCount,
        (SELECT COUNT(*) FROM submission_categories source WHERE source.category_id = ? AND NOT EXISTS
          (SELECT 1 FROM submission_categories other WHERE other.submission_id = source.submission_id AND other.category_id != source.category_id)) AS exclusiveSubmissionCount`, [id, id, id, id]),
      db.all<Category>(`SELECT ${categoryFields} FROM categories WHERE id != ? ORDER BY sort_order,name`, [id]),
    ])
    if (!category) throw new ApiError('这个文件夹不存在', 404)
    return { category, ...counts!, targetCategories }
  }

  function categoryStatements(table: 'bookmark' | 'submission', id: string, categoryIds: string[]): Statement[] {
    return [
      { sql: `DELETE FROM ${table}_categories WHERE ${table}_id = ? AND category_id NOT IN (SELECT value FROM json_each(?))`, params: [id, JSON.stringify(categoryIds)] },
      { sql: `INSERT INTO ${table}_categories (${table}_id,category_id,position)
        SELECT ?,value,CAST(key AS INTEGER) FROM json_each(?) WHERE true
        ON CONFLICT(${table}_id,category_id) DO UPDATE SET position = excluded.position`, params: [id, JSON.stringify(categoryIds)] },
    ]
  }

  async function findBookmark(id: string) {
    const bookmark = await db.get<BookmarkRow>(`SELECT ${bookmarkFields} FROM bookmarks WHERE id = ?`, [id])
    if (!bookmark) throw new ApiError('这个书签不存在', 404)
    return asBookmark((await withTags([bookmark], 'bookmark'))[0])
  }

  async function visibleBookmark(c: Context<AppEnv>) {
    const userId = c.get('user')?.id ?? null
    const bookmark = await db.get<{ id: string; url: string }>(`SELECT id,url FROM bookmarks WHERE id = ? AND ${visibleBookmarkConditions}`,
      [c.req.param('id'), userId, userId])
    if (!bookmark) throw new ApiError('这个书签不存在', 404)
    return bookmark
  }

  function publicComment({ authorId, liked = 0, likeCount = 0, ...comment }: BookmarkComment & { liked?: number; likeCount?: number }, user: User | null) {
    return { ...comment, liked: Boolean(liked), likeCount, canDelete: !!user && (user.id === authorId || hasPermission(user, 'delete_bookmarks')) }
  }

  async function withTags<T extends { id: string }>(records: T[], table: 'bookmark' | 'submission'): Promise<Array<T & { tags: Tag[] }>> {
    if (!records.length) return []
    const assignments = await db.all<Tag & { recordId: string }>(
      `SELECT tags.id, tags.name, links.${table}_id AS recordId FROM ${table}_tags AS links
        JOIN tags ON tags.id = links.tag_id
        WHERE links.${table}_id IN (SELECT value FROM json_each(?)) ORDER BY tags.normalized_name, tags.id`,
      [JSON.stringify(records.map(record => record.id))],
    )
    const byRecord = new Map<string, Tag[]>()
    for (const { recordId, id, name } of assignments) {
      if (!byRecord.has(recordId)) byRecord.set(recordId, [])
      byRecord.get(recordId)!.push({ id, name })
    }
    const categories = await db.all<{ recordId: string; categoryId: string; pinned?: number }>(
      `SELECT ${table}_id AS recordId,category_id AS categoryId${table === 'bookmark' ? ',pinned' : ''} FROM ${table}_categories
       WHERE ${table}_id IN (SELECT value FROM json_each(?)) ORDER BY position,category_id`, [JSON.stringify(records.map(record => record.id))])
    const editors = table === 'bookmark' ? await listBookmarkEditors(db, records.map(record => record.id)) : []
    const categoryMap = new Map<string, Array<{ categoryId: string; pinned?: number }>>()
    const editorMap = new Map<string, string[]>()
    for (const link of categories) categoryMap.set(link.recordId, [...(categoryMap.get(link.recordId) ?? []), link])
    for (const editor of editors) editorMap.set(editor.recordId, [...(editorMap.get(editor.recordId) ?? []), editor.username])
    return records.map(record => {
      const links = categoryMap.get(record.id) ?? []
      return { ...record, tags: byRecord.get(record.id) ?? [], categoryId: links[0]?.categoryId, categoryIds: links.map(link => link.categoryId),
        ...(table === 'bookmark' ? { pinnedCategoryIds: links.filter(link => link.pinned).map(link => link.categoryId), editedBy: editorMap.get(record.id) ?? [] } : {}),
      }
    })
  }

  async function listTags(includeUnused = false, bookmarkIds?: string[]) {
    return db.all<Tag & { count: number }>(
      `SELECT tags.id, tags.name, COUNT(bookmark_tags.bookmark_id) AS count FROM tags
        LEFT JOIN bookmark_tags ON tags.id = bookmark_tags.tag_id ${bookmarkIds === undefined ? '' : 'AND bookmark_tags.bookmark_id IN (SELECT value FROM json_each(?))'} GROUP BY tags.id
        ${includeUnused ? '' : 'HAVING COUNT(bookmark_tags.bookmark_id) > 0'}
        ORDER BY count DESC, tags.normalized_name, tags.id`,
      bookmarkIds === undefined ? [] : [JSON.stringify(bookmarkIds)],
    )
  }

  async function blockedTags(userId: string | null) {
    const rows = await db.all<{ tagId: string }>(`SELECT tag_id AS tagId FROM user_blocked_tags
      WHERE user_id = ? AND tag_id NOT IN (SELECT id FROM nsfw_tags)
      UNION ALL SELECT id FROM nsfw_tags WHERE NOT EXISTS (SELECT 1 FROM user_nsfw_opt_ins WHERE user_id = ?)
      ORDER BY tagId`, [userId, userId])
    return rows.map(row => row.tagId)
  }

  async function preferences(user: User) {
    const nsfwEnabled = !!await db.get('SELECT 1 FROM user_nsfw_opt_ins WHERE user_id = ?', [user.id])
    const rows = await db.all<Tag & { count: number; nsfw: number; blocked: number }>(`
      SELECT tags.id,tags.name,COUNT(bookmark_tags.bookmark_id) AS count,nsfw_tags.id IS NOT NULL AS nsfw,
        blocked.tag_id IS NOT NULL AS blocked
      FROM tags LEFT JOIN bookmark_tags ON tags.id = bookmark_tags.tag_id
      LEFT JOIN nsfw_tags ON nsfw_tags.id = tags.id
      LEFT JOIN user_blocked_tags blocked ON blocked.user_id = ? AND blocked.tag_id = tags.id
      GROUP BY tags.id HAVING ? = 1 OR count > 0 OR nsfw OR blocked
      ORDER BY count DESC,tags.normalized_name,tags.id`, [user.id, hasPermission(user, 'manage_tags') ? 1 : 0])
    return {
      nsfwEnabled,
      nsfwTagIds: rows.filter(tag => tag.nsfw).map(tag => tag.id),
      blockedTagIds: rows.filter(tag => tag.nsfw ? !nsfwEnabled : tag.blocked).map(tag => tag.id).sort(),
      tags: rows.map(({ id, name, count }) => ({ id, name, count })),
    }
  }

  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    for (const [name, value] of Object.entries(commonSecurityHeaders)) c.header(name, value)
    await next()
  })
  app.use('/api/*', bodyLimit({ maxSize: 16 * 1024, onError: c => c.json({ error: '提交内容过大，请缩短后重试' }, 413) }))
  app.use('/api/*', async (c, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
      const origin = c.req.header('origin')
      const expectedOrigin = publicOrigin ?? new URL(c.req.url).origin
      // Check browser writes, while allowing non-browser clients without cookies/origin.
      if (origin && origin !== expectedOrigin) throw new ApiError('请求来源不受信任，请刷新页面后重试', 403)
      const fetchSite = c.req.header('sec-fetch-site')
      if (fetchSite === 'cross-site' || (fetchSite === 'same-site' && !origin)) throw new ApiError('不允许跨站提交', 403)
    }
    const { site: settings, auth } = await getSettings()
    if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) &&
      (/^\/api\/(users|user-groups)(\/|$)/.test(c.req.path) || /^\/api\/submissions\/[^/]+\/(approve|reject)$/.test(c.req.path) ||
       ['/api/settings', '/api/settings/auth'].includes(c.req.path))) {
      const revision = await db.get<{ revision: number }>('SELECT COALESCE(MAX(rowid),0) AS revision FROM account_admin_events')
      c.set('accountRevision', revision?.revision ?? 0)
    }
    const user = await getUser(c)
    c.set('user', user)
    c.set('settings', settings)
    c.set('linuxDoSettings', auth)
    c.set('clientIp', config.clientIp?.(c) || 'local')
    if (!user && settings.siteMode === 'private' && !guestRoutes.has(c.req.path)) {
      throw new ApiError('这是私人书签站，请先登录后查看', 401)
    }
    if (c.req.path === '/api/health') return next()
    const visitor = await visitorIdentity(c)
    c.set('visitorId', visitor.id)
    await next()
    if (visitor.cookie) setCookie(c, VISITOR_COOKIE_NAME, visitor.cookie, {
      httpOnly: true, secure: config.secureCookies ?? new URL(c.req.url).protocol === 'https:',
      sameSite: 'Lax', path: '/', maxAge: VISITOR_SECONDS,
    })
  })

  app.get('/api/health', c => c.json({ ok: true }))

  app.get('/api/bootstrap', async c => {
    const user = c.get('user')
    const settings = c.get('settings')
    const auth = c.get('linuxDoSettings')
    const loginProviders = auth.configured && auth.loginEnabled ? [linuxDoProvider] : undefined
    if (settings.siteMode === 'private' && !user) return c.json({
      ...settings, canViewContent: false, user: null, loginProviders, categories: [], bookmarks: [], tags: [], favoriteBookmarkIds: [],
      stats: { totalBookmarks: 0, totalClicks: 0, totalCategories: 0 },
    })
    const [categories, records, blockedTagIds, favorites, rankings, levelProgress, recentVisits, linuxDoRegistration, unreadInbox] = await Promise.all([
      db.all<Category>(`SELECT ${categoryFields} FROM categories ORDER BY sort_order, name`),
      db.all<BookmarkRow>(`SELECT ${bookmarkFields} FROM bookmarks`),
      blockedTags(user?.id ?? null),
      user ? db.all<{ bookmarkId: string }>('SELECT bookmark_id AS bookmarkId FROM user_favorites WHERE user_id = ? ORDER BY created_at DESC,bookmark_id', [user.id]) : Promise.resolve([]),
      db.all<BookmarkRanking & { id: string }>(`
        SELECT bookmarks.id, COALESCE(votes.likes, 0) AS likes, COALESCE(votes.dislikes, 0) AS dislikes,
          COALESCE(votes.vote, 0) AS vote,
          COALESCE((
            SELECT MAX(op.created_at) FROM operation_changes AS changes
            JOIN operations AS op ON op.id = changes.operation_id
            LEFT JOIN operations AS source ON source.id = op.revert_of
            WHERE changes.bookmark_id = bookmarks.id AND changes.before_json IS NOT NULL AND changes.after_json IS NOT NULL
              AND COALESCE(source.action, op.action) IN ('edit', 'batch_tags', 'tag_rename', 'tag_delete', 'category_edit', 'category_delete')
          ), bookmarks.created_at) AS editedAt
        FROM bookmarks
        LEFT JOIN (
          SELECT bookmark_id, SUM(vote = 1) AS likes, SUM(vote = -1) AS dislikes,
            MAX(CASE WHEN user_id = ? THEN vote END) AS vote
          FROM bookmark_votes GROUP BY bookmark_id
        ) AS votes ON votes.bookmark_id = bookmarks.id`, [user?.id ?? null]),
      user ? accountLevelProgress(user) : undefined,
      db.all<{ bookmarkId: string; visits: number }>(`SELECT bookmark_id AS bookmarkId, SUM(visits) AS visits
        FROM bookmark_recent_visits WHERE visited_at > unixepoch() - 86400 AND visited_at <= unixepoch()
        GROUP BY bookmark_id ORDER BY visits DESC, bookmark_id`),
      !user && auth.configured && auth.loginEnabled && auth.signupEnabled ? pendingLinuxDoRegistration(c) : undefined,
      user ? db.get<{ total: number }>('SELECT COUNT(*) AS total FROM user_inbox_messages WHERE user_id = ? AND read_at IS NULL', [user.id]) : undefined,
    ])
    const blocked = new Set(blockedTagIds)
    const bookmarks = (await withTags(records, 'bookmark')).filter(bookmark => !bookmark.tags.some(tag => blocked.has(tag.id))).map(asBookmark)
    const visibleIds = new Set(bookmarks.map(bookmark => bookmark.id))
    const visibleVisits = recentVisits.filter(({ bookmarkId }) => visibleIds.has(bookmarkId))
    const mostVisits = visibleVisits[0]?.visits
    const spotlightBookmarkIds = visibleVisits.filter(({ visits }) => visits === mostVisits).map(({ bookmarkId }) => bookmarkId)
    const bookmarkRankings = Object.fromEntries(rankings.filter(({ id }) => visibleIds.has(id)).map(({ id, ...ranking }) => [id, ranking]))
    bookmarks.sort((a, b) => Number(b.pinned) - Number(a.pinned) || compareBookmarkPopularity(a, b, bookmarkRankings) || a.id.localeCompare(b.id))
    const tags = await listTags(!!user && hasPermission(user, 'manage_tags') && !blocked.size, blocked.size ? bookmarks.map(bookmark => bookmark.id) : undefined)
    return c.json({
      categories,
      bookmarks,
      bookmarkRankings,
      spotlightBookmarkIds,
      favoriteBookmarkIds: favorites.filter(favorite => visibleIds.has(favorite.bookmarkId)).map(favorite => favorite.bookmarkId),
      tags,
      user,
      unreadInboxCount: unreadInbox?.total,
      loginProviders,
      linuxDoSettings: user && hasPermission(user, 'manage_settings') ? auth : undefined,
      linuxDoRegistration,
      levelProgress,
      ...settings,
      canViewContent: true,
      bookmarkSnapshotsEnabled: settings.siteMode === 'public' && !!config.resolveBookmarkSnapshot,
      bookmarkPreviewsEnabled: settings.siteMode === 'public' && !!config.resolveBookmarkPreview,
      stats: { totalBookmarks: bookmarks.length, totalClicks: bookmarks.reduce((sum, bookmark) => sum + bookmark.clicks, 0), totalCategories: categories.length },
    })
  })

  app.get('/api/bookmarks/:id/icon', async c => {
    rateLimit(c, 'icons:ip', 600, 60)
    const user = c.get('user')
    rateLimiter.reserve([{ key: user ? `icons:user:${user.id}` : `icons:visitor:${c.get('visitorId')}`, max: 180, seconds: 60 }])
    // Accept a saved, visible bookmark ID only. A query string can version the
    // browser image, but can never choose a fetch URL or override privacy mode.
    const bookmark = await db.get<{ url: string; iconUrl: string | null }>(`SELECT url,icon_url AS iconUrl FROM bookmarks WHERE id = ?
      AND ${visibleBookmarkConditions}`, [c.req.param('id'), user?.id ?? null, user?.id ?? null])
    if (!bookmark || (!siteIconOrigin(bookmark.url) && !customSiteIconUrl(bookmark.iconUrl ?? '')) || !config.resolveSiteIcon) throw new ApiError('暂无可用的网站图标', 404)
    if (!c.get('settings').cacheSiteIcons) throw new ApiError('服务器图标缓存已关闭', 404)
    const publicMode = c.get('settings').siteMode === 'public'
    const icon = await config.resolveSiteIcon(bookmark.url, { allowFallback: publicMode, iconUrl: bookmark.iconUrl })
    if (!icon) throw new ApiError('暂无可用的网站图标', 404)
    // Old/unversioned URLs must not retain a newer image under a stale cache key.
    const version = siteIconCacheVersion(bookmark.url, { allowFallback: publicMode, iconUrl: bookmark.iconUrl })
    const cacheable = publicMode && version !== undefined && c.req.query('v') === version
    // Only public images may be reused locally; shared caches must not retain them.
    // Cookie changes select a new entry, but already cached public bytes cannot be revoked.
    c.header('Cache-Control', cacheable ? 'private, max-age=86400, immutable' : 'no-store')
    c.header('Vary', 'Cookie', { append: true })
    c.header('Content-Type', icon.contentType)
    c.header('Cross-Origin-Resource-Policy', 'same-origin')
    c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox")
    return c.body(new Uint8Array(icon.bytes))
  })

  app.post('/api/auth/login', async c => {
    // A wider IP ceiling remains even when anonymous cookies/account names rotate.
    rateLimit(c, 'login:ip', 120, 15 * 60)
    const body = await readBody(c)
    const username = stringField(body.username, '用户名', 100)
    const release = rateLimiter.reserve([
      { key: JSON.stringify(['login:account', usernameKey(username), c.get('clientIp')]), max: 12, seconds: 15 * 60 },
      { key: `login:visitor:${c.get('visitorId')}`, max: 12, seconds: 15 * 60 },
    ])
    let user: User
    let version: number | undefined
    try {
      if (typeof body.password !== 'string' || body.password.length > 256) throw new ApiError('用户名或密码不正确', 401)
      if (usernameKey(username) === usernameKey(config.adminUsername)) {
        const stored = await ownerPassword()
        if (!await validOwnerPassword(body.password, stored)) throw new ApiError('用户名或密码不正确', 401)
        user = owner
        version = stored?.sessionVersion
        await db.run(`INSERT INTO settings (key,value) VALUES ('owner_last_login_at',?)
          ON CONFLICT(key) DO UPDATE SET value = MAX(value,excluded.value)`, [new Date().toISOString()])
      } else {
        const stored = await db.get<StoredUser>(`SELECT ${userFields} FROM users WHERE username_key = ?`, [usernameKey(username)])
        if (!await verifyPassword(body.password, stored?.passwordHash) || !stored || stored.disabledAt) throw new ApiError('用户名或密码不正确', 401)
        if (!await db.get(`UPDATE users SET last_login_at = MAX(COALESCE(last_login_at,''),?)
          WHERE id = ? AND disabled_at IS NULL AND session_version = ? RETURNING id`, [new Date().toISOString(), stored.id, stored.sessionVersion])) {
          throw new ApiError('用户名或密码不正确', 401)
        }
        user = await buildUser(stored)
        version = stored.sessionVersion
      }
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) release()
      throw error
    }
    // Successes do not exhaust the browser/account failure budgets.
    release()
    await setSession(c, user, version, config.secureCookies ?? new URL(c.req.url).protocol === 'https:')
    return c.json({ user })
  })

  app.get(externalLoginStartPath, async c => {
    if (!linuxDo || !c.get('linuxDoSettings').loginEnabled || c.req.query('provider') !== linuxDoProvider.id) throw new ApiError('此登录方式未启用', 404)
    if (c.get('user')) return c.redirect('/')
    const fetchSite = c.req.header('sec-fetch-site')
    if (fetchSite === 'cross-site' || fetchSite === 'same-site') throw new ApiError('请从本站登录窗口发起授权', 403)
    rateLimit(c, 'linuxdo:start:ip', 60, 10 * 60)
    const state = encode(crypto.getRandomValues(new Uint8Array(32)))
    const browserKey = encode(crypto.getRandomValues(new Uint8Array(32)))
    const fingerprint = await linuxDoFingerprint(state, browserKey)
    const bookmark = c.req.query('bookmark')
    const bookmarkId = bookmark && /^[\w-]{1,128}$/.test(bookmark) ? bookmark : null
    const now = Date.now()
    await db.batch([
      { sql: 'DELETE FROM linuxdo_login_states WHERE expires_at <= ?', params: [now] },
      { sql: 'DELETE FROM linuxdo_registration_states WHERE expires_at <= ?', params: [now] },
      { sql: 'INSERT INTO linuxdo_login_states (fingerprint,expires_at,bookmark_id) VALUES (?,?,?)', params: [fingerprint, now + LINUXDO_STATE_SECONDS * 1000, bookmarkId] },
    ])
    setCookie(c, linuxDoCookieName, browserKey, { ...linuxDoCookieOptions, maxAge: LINUXDO_STATE_SECONDS })
    return c.redirect(linuxDo.authorize(state))
  })

  app.get(linuxDoCallbackPath, async c => {
    let bookmarkId: string | null = null
    function finish(result: LinuxDoLoginResult) {
      const params = new URLSearchParams({ [linuxDoResultParam]: result })
      if (bookmarkId) params.set(linuxDoBookmarkParam, bookmarkId)
      return c.redirect(`/?${params}`, 303)
    }
    if (!linuxDo) return finish('unavailable')
    const states = c.req.queries('state')
    const state = states?.length === 1 ? states[0] : ''
    const browserKey = getCookie(c, linuxDoCookieName) ?? ''
    if (!authTokenFormat.test(state) || !authTokenFormat.test(browserKey)) return finish('expired')
    const pending = await db.get<{ bookmarkId: string | null }>(`DELETE FROM linuxdo_login_states
      WHERE fingerprint = ? AND expires_at > ? RETURNING bookmark_id AS bookmarkId`, [await linuxDoFingerprint(state, browserKey), Date.now()])
    if (!pending) return finish('expired')
    bookmarkId = pending.bookmarkId
    deleteCookie(c, linuxDoCookieName, linuxDoCookieOptions)
    if (c.get('user')) return finish('success')
    if (!c.get('linuxDoSettings').loginEnabled) return finish('unavailable')
    const providerError = c.req.query('error')
    if (providerError) return finish(providerError === 'access_denied' ? 'cancelled' : 'unavailable')
    const codes = c.req.queries('code')
    const code = codes?.length === 1 ? codes[0] : ''
    if (!code || code.length > 2048) return finish('expired')
    let identity: LinuxDoIdentity
    try {
      identity = await linuxDo.identity(code)
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      return finish(error.status === 403 ? 'denied' : 'unavailable')
    }
    const account = await existingLinuxDoAccount(identity.id)
    if (account) {
      await setSession(c, account, account.sessionVersion, linuxDo.secure)
      return finish('success')
    }

    const { site, auth } = await getSettings()
    if (!auth.loginEnabled) return finish('unavailable')
    if (await db.get('SELECT 1 FROM users WHERE linuxdo_id = ? AND disabled_at IS NOT NULL', [identity.id])) return finish('denied')
    if (site.siteMode !== 'public' || !auth.signupEnabled) return finish('signup-closed')
    const key = usernameKey(identity.username)
    if (!validUsername(identity.username) || !validUsername(key)) return finish('unavailable')
    if (key === usernameKey(config.adminUsername)) return finish('name-conflict')

    const token = encode(crypto.getRandomValues(new Uint8Array(32)))
    const created = await db.get(`INSERT INTO linuxdo_registration_states (fingerprint,linuxdo_id,username,username_key,expires_at,bookmark_id,trust_level)
      SELECT ?,?,?,?,?,?,? WHERE ${linuxDoSignupAllowed}
        AND NOT EXISTS (SELECT 1 FROM users WHERE linuxdo_id = ? OR username_key = ?)
      RETURNING fingerprint`, [await linuxDoFingerprint('registration', token), identity.id, identity.username, key,
      Date.now() + LINUXDO_STATE_SECONDS * 1000, bookmarkId, identity.trustLevel, identity.id, key])
    if (!created) {
      const current = await getSettings()
      if (!current.auth.loginEnabled) return finish('unavailable')
      if (current.site.siteMode !== 'public' || !current.auth.signupEnabled) return finish('signup-closed')
      const concurrent = await existingLinuxDoAccount(identity.id)
      if (!concurrent) return finish('name-conflict')
      await setSession(c, concurrent, concurrent.sessionVersion, linuxDo.secure)
      return finish('success')
    }
    setCookie(c, linuxDoRegistrationCookie, token, { ...linuxDoCookieOptions, maxAge: LINUXDO_STATE_SECONDS })
    return finish('register')
  })

  app.post(directRegistrationPath, async c => {
    const settings = c.get('settings')
    if (settings.siteMode !== 'public' || settings.registrationDisabled) throw new ApiError('本站暂未开放直接注册', 403)
    if (c.get('user')) throw new ApiError('当前已登录账号', 409)
    rateLimit(c, 'registration:direct:ip', 5, 600)
    const body = await readBody(c)
    if (Object.keys(body).some(key => key !== 'username' && key !== 'password')) throw new ApiError('注册字段格式不正确')
    const username = stringField(body.username, '用户名', 40).normalize('NFKC')
    const key = usernameKey(username)
    if (!validUsername(username) || !validUsername(key)) throw new ApiError('用户名仅支持字母、数字、中文、下划线、点和短横线，最多 40 个字符')
    if (key === usernameKey(config.adminUsername)) throw new ApiError('这个用户名已经被占用', 409)
    const passwordHash = await hashPassword(passwordField(body.password))
    const now = new Date().toISOString()
    const account = await db.get<StoredUser>(`INSERT INTO users (id,username,username_key,password_hash,last_login_at,registration_method)
      SELECT ?,?,?,?,?,'direct' WHERE ${directSignupAllowed}
        AND NOT EXISTS (SELECT 1 FROM linuxdo_registration_states WHERE username_key = ? AND expires_at > ? AND ${linuxDoSignupAllowed})
      ON CONFLICT DO NOTHING RETURNING ${userFields}`, [crypto.randomUUID(), username, key, passwordHash, now, key, Date.now()])
    if (!account) {
      const current = (await getSettings()).site
      if (current.siteMode !== 'public' || current.registrationDisabled) throw new ApiError('本站暂未开放直接注册', 403)
      throw new ApiError('这个用户名已经被占用', 409)
    }
    const user = await buildUser(account)
    await setSession(c, account, account.sessionVersion, config.secureCookies ?? new URL(c.req.url).protocol === 'https:')
    return c.json({ user }, 201)
  })

  app.post(linuxDoRegistrationPath, async c => {
    const auth = c.get('linuxDoSettings')
    if (!linuxDo || !auth.loginEnabled || !auth.signupEnabled || c.get('settings').siteMode !== 'public') {
      throw new ApiError('本站暂未开放 Linux DO 注册', 403)
    }
    if (c.get('user')) throw new ApiError('当前已登录账号', 409)
    rateLimit(c, 'registration:linuxdo:ip', 12, 600)
    const fingerprint = await linuxDoRegistrationFingerprint(c)
    if (!fingerprint || !await db.get('SELECT 1 FROM linuxdo_registration_states WHERE fingerprint = ? AND expires_at > ?',
      [fingerprint, Date.now()])) throw new ApiError('Linux DO 注册授权已失效，请重新授权', 401)
    const body = await readBody(c)
    if (Object.keys(body).some(key => key !== 'password' && key !== 'registrationId')) throw new ApiError('注册字段格式不正确')
    // The form ID prevents an old tab from configuring the account of a newer authorization.
    // Authentication always depends on the independently verified HttpOnly cookie.
    if (body.registrationId !== fingerprint) throw new ApiError('注册窗口已失效，请重新授权', 409)
    const passwordHash = await hashPassword(passwordField(body.password))
    const id = crypto.randomUUID()
    await db.batch([
      { sql: `INSERT INTO users (id,username,username_key,password_hash,linuxdo_id,last_login_at,registration_method)
          SELECT ?,username,username_key,?,linuxdo_id,?,'linuxdo' FROM linuxdo_registration_states
          WHERE fingerprint = ? AND expires_at > ? AND username_key <> ? AND ${linuxDoSignupAllowed}
          ON CONFLICT DO NOTHING`,
      params: [id, passwordHash, new Date().toISOString(), fingerprint, Date.now(), usernameKey(config.adminUsername)] },
      // Apply the current policy to the verified profile in the same transaction that creates the account.
      { sql: `WITH initial_level(value) AS (
          SELECT CASE (SELECT value FROM settings WHERE key = ?)
            WHEN 'match' THEN MIN(3,trust_level)
            WHEN 'minus-one' THEN MAX(0,MIN(3,trust_level - 1))
            ELSE 0 END
          FROM linuxdo_registration_states WHERE fingerprint = ?
        )
        INSERT INTO user_levels (user_id,level)
          SELECT users.id,initial_level.value FROM users CROSS JOIN initial_level
          WHERE users.id = ? AND initial_level.value > 0`,
      params: [linuxDoSettingKeys.initialLevelMode, fingerprint, id] },
      { sql: 'DELETE FROM linuxdo_registration_states WHERE linuxdo_id = (SELECT linuxdo_id FROM users WHERE id = ?)', params: [id] },
    ])
    const account = await db.get<StoredUser>(`SELECT ${userFields} FROM users WHERE id = ? AND disabled_at IS NULL`, [id])
    if (!account) {
      const current = await getSettings()
      if (!current.auth.loginEnabled || !current.auth.signupEnabled || current.site.siteMode !== 'public') {
        throw new ApiError('本站暂未开放 Linux DO 注册', 403)
      }
      if (await db.get('SELECT 1 FROM linuxdo_registration_states WHERE fingerprint = ? AND expires_at > ?', [fingerprint, Date.now()])) {
        throw new ApiError('该 Linux DO 账号或论坛用户名已被使用，请重新登录', 409)
      }
      throw new ApiError('Linux DO 注册授权已失效，请重新授权', 401)
    }
    deleteCookie(c, linuxDoRegistrationCookie, linuxDoCookieOptions)
    const user = await buildUser(account)
    await setSession(c, account, account.sessionVersion, linuxDo.secure)
    return c.json({ user }, 201)
  })

  app.post('/api/auth/logout', async c => {
    const session = c.get('authSession')
    if (session) await db.batch([
      { sql: 'DELETE FROM revoked_sessions WHERE expires_at <= ?', params: [Date.now()] },
      { sql: 'INSERT INTO revoked_sessions (fingerprint,expires_at) VALUES (?,?) ON CONFLICT(fingerprint) DO NOTHING', params: [session.fingerprint, session.expiresAt] },
    ])
    const registration = await linuxDoRegistrationFingerprint(c)
    if (registration) {
      await db.run('DELETE FROM linuxdo_registration_states WHERE fingerprint = ?', [registration])
      deleteCookie(c, linuxDoRegistrationCookie, linuxDoCookieOptions)
    }
    deleteCookie(c, COOKIE_NAME, { path: '/', secure: config.secureCookies ?? new URL(c.req.url).protocol === 'https:', sameSite: 'Lax' })
    return c.json({ ok: true })
  })

  app.get('/api/me/preferences', requireUser, async c => c.json(await preferences(c.get('user')!)))
  app.get('/api/me/level', requireUser, async c => {
    const progress = await accountLevelProgress(c.get('user')!)
    if (!progress) throw new ApiError('登录已失效，请重新登录', 401)
    return c.json(progress)
  })

  app.on(['PUT', 'DELETE'], '/api/me/favorites/:bookmarkId', requireUser, async c => {
    // This resource is always owned by the authenticated account, never a body field.
    if ((await c.req.text()).trim()) {
      const body = await readBody(c)
      if (Object.keys(body).length) throw new ApiError('收藏操作不接受额外字段')
    }
    const user = c.get('user')!
    const bookmarkId = c.req.param('bookmarkId')!
    if (c.req.method === 'DELETE') {
      await db.run('DELETE FROM user_favorites WHERE user_id = ? AND bookmark_id = ?', [user.id, bookmarkId])
      return c.json({ bookmarkId, favorited: false })
    }
    // Resolve both bookmark existence and account deletion inside the write.
    // The no-op update makes retries idempotent without changing the first saved date.
    const unlimited = Number(hasPermission(user, unlimitedQuotaPermission))
    const saved = await db.get<{ bookmarkId: string }>(`INSERT INTO user_favorites (user_id,bookmark_id)
      SELECT ?,id FROM bookmarks WHERE id = ? AND (? = 'owner' OR EXISTS (SELECT 1 FROM users WHERE id = ? AND disabled_at IS NULL))
        AND (? OR EXISTS (SELECT 1 FROM user_favorites WHERE user_id = ? AND bookmark_id = bookmarks.id)
          OR COALESCE((SELECT COUNT(*) FROM user_favorites WHERE user_id = ?) < ${levelLimitSql('favorites')}, 1))
      ON CONFLICT(user_id,bookmark_id) DO UPDATE SET bookmark_id = excluded.bookmark_id
      RETURNING bookmark_id AS bookmarkId`, [user.id, bookmarkId, user.id, user.id, unlimited, user.id, user.id, user.id])
    if (!saved) {
      if (!user.isOwner && !await db.get('SELECT id FROM users WHERE id = ? AND disabled_at IS NULL', [user.id])) throw new ApiError('登录已失效，请重新登录', 401)
      if (!await db.get('SELECT id FROM bookmarks WHERE id = ?', [bookmarkId])) throw new ApiError('这个书签不存在', 404)
      const quota = await db.get<{ max: number }>(`SELECT ${levelLimitSql('favorites')} AS max`, [user.id])
      if (quota?.max === 0) throw new ApiError('当前等级未开放个人收藏', 409)
      throw new ApiError(`个人收藏已达当前等级的 ${quota?.max ?? 0} 个上限，请先取消收藏或升级`, 409)
    }
    return c.json({ bookmarkId, favorited: true })
  })

  app.patch('/api/me/preferences', requireUser, async c => {
    const user = c.get('user')!
    const body = await readBody(c)
    const keys = Object.keys(body)
    if (!keys.length || keys.some(key => !['blockedTagIds', 'nsfwEnabled'].includes(key))) throw new ApiError('个人设置字段格式不正确')
    if ('nsfwEnabled' in body && typeof body.nsfwEnabled !== 'boolean') throw new ApiError('NSFW 开关格式不正确')
    let nsfwEnabled = body.nsfwEnabled as boolean | undefined
    const statements: Statement[] = []
    if ('blockedTagIds' in body) {
      if (!Array.isArray(body.blockedTagIds) || body.blockedTagIds.length > MAX_BLOCKED_TAGS + 2
        || body.blockedTagIds.some(id => typeof id !== 'string' || !id || id.length > 100)) throw new ApiError('请选择有效的屏蔽标签')
      const ids = [...new Set(body.blockedTagIds as string[])]
      const current = await preferences(user)
      const available = new Set(current.tags.map(tag => tag.id))
      if (ids.some(id => !available.has(id))) throw new ApiError('选择的标签不存在或不可见')
      const nsfwIds = new Set(current.nsfwTagIds)
      const ordinaryIds = ids.filter(id => !nsfwIds.has(id))
      if (ordinaryIds.length > MAX_BLOCKED_TAGS) throw new ApiError('请选择有效的屏蔽标签')
      if (nsfwEnabled === undefined && nsfwIds.size) nsfwEnabled = ids.length === ordinaryIds.length
      statements.push(
        { sql: 'DELETE FROM user_blocked_tags WHERE user_id = ?', params: [user.id] },
        { sql: `INSERT INTO user_blocked_tags (user_id,tag_id) SELECT ?,value FROM json_each(?)
          WHERE value NOT IN (SELECT id FROM nsfw_tags) AND (? = 'owner' OR EXISTS (SELECT 1 FROM users WHERE id = ?))`,
          params: [user.id, JSON.stringify(ordinaryIds), user.id, user.id] },
      )
    } else {
      statements.push({ sql: 'DELETE FROM user_blocked_tags WHERE user_id = ? AND tag_id IN (SELECT id FROM nsfw_tags)', params: [user.id] })
    }
    if (nsfwEnabled === true) statements.push({ sql: `INSERT OR IGNORE INTO user_nsfw_opt_ins (user_id)
      SELECT ? WHERE ? = 'owner' OR EXISTS (SELECT 1 FROM users WHERE id = ?)`, params: [user.id, user.id, user.id] })
    if (nsfwEnabled === false) statements.push({ sql: 'DELETE FROM user_nsfw_opt_ins WHERE user_id = ?', params: [user.id] })
    await db.batch(statements)
    return c.json(await preferences(user))
  })

  app.post('/api/me/password', requireUser, async c => {
    const user = c.get('user')!
    rateLimit(c, `password:${user.id}`, 12, 15 * 60)
    const body = await readBody(c)
    if (Object.keys(body).some(key => !['currentPassword', 'newPassword'].includes(key))) throw new ApiError('密码字段格式不正确')
    if (typeof body.currentPassword !== 'string' || body.currentPassword.length > 256) throw new ApiError('当前密码不正确', 401)
    const newPassword = passwordField(body.newPassword)
    const stored = user.isOwner ? await ownerPassword()
      : await db.get<PasswordState>('SELECT password_hash AS passwordHash, session_version AS sessionVersion FROM users WHERE id = ?', [user.id])
    const valid = user.isOwner ? await validOwnerPassword(body.currentPassword, stored)
      : stored && await verifyPassword(body.currentPassword, stored.passwordHash)
    if (!valid) throw new ApiError('当前密码不正确', 401)
    const passwordHash = await hashPassword(newPassword)
    const updated = user.isOwner && !stored
      ? await db.get<{ id: string }>("INSERT INTO owner_auth (id,password_hash,session_version) VALUES ('owner',?,1) ON CONFLICT(id) DO NOTHING RETURNING id", [passwordHash])
      : await db.get<{ id: string }>(`UPDATE ${user.isOwner ? 'owner_auth' : 'users'} SET password_hash = ?, session_version = session_version + 1
        WHERE id = ? AND password_hash = ? AND session_version = ? RETURNING id`, [passwordHash, user.id, stored!.passwordHash, stored!.sessionVersion])
    if (!updated) throw new ApiError('密码已被其他操作更新，请重新登录后再试', 409)
    deleteCookie(c, COOKIE_NAME, { path: '/', secure: config.secureCookies ?? new URL(c.req.url).protocol === 'https:', sameSite: 'Lax' })
    return c.json({ ok: true })
  })

  app.get('/api/settings', requirePermission('manage_settings'), c => c.json(c.get('settings')))

  const webdavService = () => {
    if (!config.webdav) throw new ApiError('WebDAV 备份服务尚未启用，请更新并重启服务。', 503)
    return config.webdav
  }
  app.get('/api/settings/webdav', requirePermission('manage_backups'), async c => c.json(await webdavService().getSettings()))
  app.put('/api/settings/webdav', requirePermission('manage_backups'), async c => {
    rateLimit(c, 'webdav:save', 30, 60)
    return c.json(await webdavService().saveSettings(await readBody(c)))
  })
  app.post('/api/settings/webdav/test', requirePermission('manage_backups'), async c => {
    rateLimit(c, 'webdav:test', 5, 60)
    await webdavService().testConnection(await readBody(c))
    return c.json({ ok: true })
  })
  app.post('/api/settings/webdav/backup', requirePermission('manage_backups'), async c => {
    rateLimit(c, 'webdav:backup', 3, 60)
    return c.json(await webdavService().backup())
  })

  const s3Service = () => {
    if (!config.s3) throw new ApiError('S3 备份服务尚未启用，请更新并重启服务。', 503)
    return config.s3
  }
  app.get('/api/settings/s3', requirePermission('manage_backups'), async c => c.json(await s3Service().getSettings()))
  app.put('/api/settings/s3', requirePermission('manage_backups'), async c => {
    rateLimit(c, 's3:save', 30, 60)
    return c.json(await s3Service().saveSettings(await readBody(c)))
  })
  app.post('/api/settings/s3/test', requirePermission('manage_backups'), async c => {
    rateLimit(c, 's3:test', 5, 60)
    await s3Service().testConnection(await readBody(c))
    return c.json({ ok: true })
  })
  app.post('/api/settings/s3/backup', requirePermission('manage_backups'), async c => {
    rateLimit(c, 's3:backup', 3, 60)
    return c.json(await s3Service().backup())
  })

  app.patch('/api/settings', requirePermission('manage_settings'), async c => {
    const actor = c.get('user')!
    const body = await readBody(c)
    const provided = Object.keys(body)
    if (!provided.length || provided.some(key => !Object.hasOwn(siteSettingKeys, key))) throw new ApiError('没有可更新的配置字段')
    if ('siteMode' in body && !['public', 'private'].includes(body.siteMode as string)) throw new ApiError('请选择公开或私人模式')
    if ('cacheSiteIcons' in body && typeof body.cacheSiteIcons !== 'boolean') throw new ApiError('图标缓存开关格式不正确')
    if ('registrationDisabled' in body && typeof body.registrationDisabled !== 'boolean') throw new ApiError('注册开关格式不正确')
    if ('registrationDisabled' in body && actor.role !== 'admin') throw new ApiError('只有管理员可以更改注册规则', 403)
    const statements: Statement[] = provided.map(key => ({
      sql: 'INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      params: [siteSettingKeys[key as keyof typeof siteSettingKeys], typeof body[key] === 'boolean' ? body[key] ? '1' : '0' : body[key]],
    }))
    if (body.siteMode === 'private') statements.push({ sql: 'DELETE FROM linuxdo_registration_states', params: [] })
    if (body.siteMode === 'public' && actor.role !== 'admin') {
      const current = c.get('settings')
      const auth = c.get('linuxDoSettings')
      if (current.siteMode === 'private' && (!current.registrationDisabled || (auth.configured && auth.loginEnabled && auth.signupEnabled))) {
        throw new ApiError('只有管理员可以在开放注册的情况下切换到公开模式', 403)
      }
      const guard = crypto.randomUUID()
      await saveAccountChanges(c, [
        { sql: `INSERT INTO operation_guards (id,valid) SELECT ?, ${publicSite} OR (
          NOT EXISTS (SELECT 1 FROM settings WHERE key = ? AND value = '0') AND (? = 0 OR NOT (${linuxDoSignupEnabled})))`,
          params: [guard, siteSettingKeys.registrationDisabled, Number(!!linuxDo)] },
        ...statements,
        { sql: 'DELETE FROM operation_guards WHERE id = ?', params: [guard] },
      ])
    } else await saveAccountChanges(c, statements, { checkRevision: true })
    return c.json((await getSettings()).site)
  })

  app.get('/api/settings/auth', requirePermission('manage_settings'), c => c.json(c.get('linuxDoSettings')))
  app.patch('/api/settings/auth', requirePermission('manage_settings'), async c => {
    if (c.get('user')!.role !== 'admin') throw new ApiError('只有管理员可以更改登录与注册规则', 403)
    const body = await readBody(c)
    const provided = Object.keys(body)
    if (!provided.length || provided.some(key => !Object.hasOwn(linuxDoSettingKeys, key) ||
      (key === 'initialLevelMode' ? !isLinuxDoInitialLevelMode(body[key]) : typeof body[key] !== 'boolean'))) {
      throw new ApiError('登录与注册设置格式不正确')
    }
    const statements = provided.map(key => ({
      sql: 'INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      params: [linuxDoSettingKeys[key as keyof typeof linuxDoSettingKeys], typeof body[key] === 'boolean' ? (body[key] ? '1' : '0') : body[key]],
    }))
    if (body.loginEnabled === false || body.signupEnabled === false) statements.push({ sql: 'DELETE FROM linuxdo_registration_states', params: [] })
    await saveAccountChanges(c, statements, { checkRevision: true })
    return c.json((await getSettings()).auth)
  })

  app.get('/api/users/directory', requirePermission('manage_users'), async c => {
    const actor = c.get('user')!
    const query = usernameKey(stringField(c.req.query('q'), '搜索关键词', 100, false))
    const group = stringField(c.req.query('group'), '用户组', 100, false)
    if (levelOfGroup(group) === 4 && !hasPermission(actor, unlimitedQuotaPermission)) throw new ApiError('这个用户组不存在', 404)
    const status = c.req.query('status') ?? ''
    const registrationMethod = c.req.query('registrationMethod') ?? ''
    const sort = c.req.query('sort') ?? 'name'
    const requestedPage = Number(c.req.query('page') ?? 1)
    if (!Number.isInteger(requestedPage) || requestedPage < 1 || requestedPage > 1_000_000
      || (registrationMethod && !Object.hasOwn(registrationMethodLabels, registrationMethod))
      || !['', 'active', 'suspended'].includes(status) || !['name', 'recent', 'login'].includes(sort)) throw new ApiError('账号筛选参数不正确')
    const directory = `WITH directory AS (
      SELECT 'owner' AS id, ? AS username, ? AS username_key, 'admin' AS role, NULL AS createdAt,
        (SELECT value FROM settings WHERE key = 'owner_last_login_at') AS lastLoginAt, NULL AS disabledAt, 'builtin' AS registrationMethod
      UNION ALL SELECT id,username,username_key,role,created_at,last_login_at,disabled_at,registration_method FROM users
    )`
    const where = `WHERE instr(username_key,?) > 0
      AND (? = '' OR (id = 'owner' AND ? = 'group-admin') OR EXISTS (
        SELECT 1 FROM effective_user_group_members WHERE user_id = directory.id AND group_id = ?
      )) AND (? = '' OR ((disabledAt IS NULL) = (? = 'active')))${registrationMethod ? ' AND registrationMethod = ?' : ''}`
    const params = [owner.username, usernameKey(owner.username), query, group, group, group, status, status,
      ...(registrationMethod ? [registrationMethod] : [])]
    const pageSize = 20
    const [count, summary, groups] = await Promise.all([
      db.get<{ total: number }>(`${directory} SELECT COUNT(*) AS total FROM directory ${where}`, params),
      db.get<{ users: number; suspended: number }>('SELECT COUNT(*) + 1 AS users, COUNT(disabled_at) AS suspended FROM users'),
      listGroups(),
    ])
    const total = count?.total ?? 0
    const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)))
    const order = { name: "(id = 'owner') DESC,", recent: 'createdAt DESC,', login: 'lastLoginAt DESC,' }[sort as 'name' | 'recent' | 'login']
    const rows = await db.all<DirectoryUser>(`${directory}
      SELECT id,username,role,createdAt,lastLoginAt,disabledAt,registrationMethod FROM directory ${where}
      ORDER BY ${order} username_key,id LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize])
    const users = await Promise.all(rows.map(async row => {
      const user = await buildUser(row)
      return { ...publicAccount(user, actor), createdAt: row.createdAt, lastLoginAt: row.lastLoginAt, disabledAt: row.disabledAt,
        registrationMethod: row.registrationMethod, manageable: canManageAccount(actor, user, groups) }
    }))
    const canCreate = canGrantLevel(actor, groups, 0) || groups.some(group => canAssignGroup(actor, group) && group.permissions.includes(unlimitedQuotaPermission))
    return c.json({ users, groups: groups.filter(group => group.level !== 4 || hasPermission(actor, unlimitedQuotaPermission))
      .map(group => ({ ...publicGroup(group, actor), assignable: canAssignGroup(actor, group) })), canCreate, summary, total, page, pageSize })
  })

  app.get('/api/users/activity', requireUser, async c => {
    const actor = c.get('user')!
    const scopes = [hasPermission(actor, 'manage_users') ? 'user' : '', hasPermission(actor, 'manage_groups') ? 'group' : '']
    if (!scopes.some(Boolean)) throw new ApiError('当前账户没有查看管理日志的权限', 403)
    const requestedPage = Number(c.req.query('page') ?? 1)
    if (!Number.isInteger(requestedPage) || requestedPage < 1 || requestedPage > 1_000_000) throw new ApiError('分页参数不正确')
    const count = await db.get<{ total: number }>('SELECT COUNT(*) AS total FROM account_admin_events WHERE scope IN (?,?)', scopes)
    const total = count?.total ?? 0
    const pageSize = 20
    const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)))
    const events = await db.all(`SELECT id,scope,action,actor_name AS actorName,target_name AS targetName,created_at AS createdAt
      FROM account_admin_events WHERE scope IN (?,?) ORDER BY created_at DESC,rowid DESC LIMIT ? OFFSET ?`,
    [...scopes, pageSize, (page - 1) * pageSize])
    return c.json({ events, total, page, pageSize })
  })

  app.get('/api/users', requirePermission('manage_users'), async c => {
    const query = usernameKey(stringField(c.req.query('q'), '搜索关键词', 100, false))
    const role = c.req.query('role') === undefined ? undefined : roleField(c.req.query('role'))
    const users = await db.all<StoredUser>(`SELECT ${userFields} FROM users ORDER BY created_at, username_key, id`)
    return c.json({ users: [owner, ...(await Promise.all(users.map(user => buildUser(user))))]
      .filter(user => (!role || user.role === role) && usernameKey(user.username).includes(query))
      .map(user => publicAccount(user, c.get('user')!)) })
  })

  app.post('/api/users', requirePermission('manage_users'), async c => {
    const body = await readBody(c)
    if (Object.keys(body).some(key => !['username', 'password', 'groupIds', 'role'].includes(key))) throw new ApiError('用户字段格式不正确')
    const username = stringField(body.username, '用户名', 40).normalize('NFKC')
    if (!validUsername(username)) throw new ApiError('用户名仅支持字母、数字、中文、下划线、点和短横线，最多 40 个字符')
    const key = usernameKey(username)
    if (key === usernameKey(config.adminUsername) || await db.get('SELECT id FROM users WHERE username_key = ?', [key])) {
      throw new ApiError('这个用户名已经存在', 409)
    }
    const password = passwordField(body.password)
    // `role` is accepted for older clients. New clients always send groupIds.
    if (body.role !== undefined) roleField(body.role)
    const groupIds = body.groupIds === undefined
      ? body.role === 'admin' ? ['group-admin'] : await defaultGroupIds()
      : groupIdsField(body.groupIds)
    await assertAssignableGroups(c.get('user')!, groupIds, 0)
    const id = crypto.randomUUID()
    const passwordHash = await hashPassword(password)
    await saveAccountChanges(c, [
      { sql: "INSERT INTO users (id,username,username_key,password_hash,role,can_add_bookmarks,registration_method) VALUES (?,?,?,?,'user',0,'admin')",
        params: [id, username, key, passwordHash] },
      ...groupIds.map(groupId => ({ sql: 'INSERT INTO user_group_members (user_id,group_id) VALUES (?,?)', params: [id, groupId] })),
      accountEvent(c, 'user', 'create', username),
    ])
    return c.json({ user: await buildUser({ id, username }) }, 201)
  })

  app.patch('/api/users/:id', requirePermission('manage_users'), async c => {
    const id = c.req.param('id')!
    const actor = c.get('user')!
    if (id === owner.id || id === actor.id) throw new ApiError('不能在此修改内置管理员或当前账号', 403)
    const existing = await db.get<StoredUser>(`SELECT ${userFields} FROM users WHERE id = ?`, [id])
    if (!existing) throw new ApiError('这个用户不存在', 404)
    if (!canManageAccount(actor, await buildUser(existing), await listGroups())) throw new ApiError('你没有管理此账号的权限', 403)
    const body = await readBody(c)
    if (!Object.keys(body).length || Object.keys(body).some(key => !['role', 'groupIds', 'password', 'status', 'revokeSessions'].includes(key))) throw new ApiError('没有可更新的用户字段')
    if ('status' in body && body.status !== 'active' && body.status !== 'suspended') throw new ApiError('请选择有效的账号状态')
    if ('revokeSessions' in body && body.revokeSessions !== true) throw new ApiError('请选择有效的会话操作')
    const updates: string[] = []
    const values: unknown[] = []
    if (body.role !== undefined) {
      const role = roleField(body.role)
      updates.push('role = ?', 'can_add_bookmarks = ?')
      values.push(role, role === 'admin' ? 1 : 0)
    }
    const groupIds = body.groupIds === undefined
      ? body.role === undefined ? undefined : body.role === 'admin' ? ['group-admin'] : await defaultGroupIds()
      : groupIdsField(body.groupIds)
    if (groupIds) {
      const earned = actor.isOwner ? undefined : await db.get<{ level: EarnedLevel }>('SELECT level FROM user_levels WHERE user_id = ?', [id])
      await assertAssignableGroups(actor, groupIds, earned?.level ?? 0)
    }
    const events: Statement[] = []
    if ('password' in body) {
      updates.push('password_hash = ?')
      values.push(await hashPassword(passwordField(body.password)))
      events.push(accountEvent(c, 'user', 'password_reset', existing.username))
    }
    const statusChanged = body.status !== undefined && (body.status === 'suspended') !== Boolean(existing.disabledAt)
    if (statusChanged) {
      updates.push('disabled_at = ?')
      values.push(body.status === 'suspended' ? new Date().toISOString() : null)
      events.push(accountEvent(c, 'user', body.status === 'suspended' ? 'suspend' : 'activate', existing.username))
    }
    if (statusChanged || 'password' in body || body.revokeSessions) updates.push('session_version = session_version + 1')
    if (body.revokeSessions) events.push(accountEvent(c, 'user', 'revoke_sessions', existing.username))
    if (groupIds) events.push(accountEvent(c, 'user', 'groups_update', existing.username))
    const statements: Statement[] = []
    if (updates.length) statements.push({ sql: `UPDATE users SET ${updates.join(', ')} WHERE id = ?`, params: [...values, id] })
    if (groupIds) statements.push(
      { sql: 'DELETE FROM user_group_members WHERE user_id = ?', params: [id] },
      ...groupIds.map(groupId => ({ sql: 'INSERT INTO user_group_members (user_id,group_id) VALUES (?,?)', params: [id, groupId] })),
    )
    if (statements.length) await saveAccountChanges(c, [...statements, ...events], { checkRevision: Boolean(groupIds || 'status' in body), userId: id })
    const updated = await db.get<StoredUser>(`SELECT ${userFields} FROM users WHERE id = ?`, [id])
    if (!updated) throw new ApiError('这个用户不存在', 404)
    return c.json({ user: await buildUser(updated) })
  })

  app.delete('/api/users/:id', requirePermission('manage_users'), async c => {
    const id = c.req.param('id')!
    if (id === owner.id) throw new ApiError('不能删除内置管理员', 403)
    if (id === c.get('user')!.id) throw new ApiError('不能删除当前登录的账户', 403)
    const existing = await db.get<StoredUser>(`SELECT ${userFields} FROM users WHERE id = ?`, [id])
    if (!existing) throw new ApiError('这个用户不存在', 404)
    if (!canManageAccount(c.get('user')!, await buildUser(existing), await listGroups())) throw new ApiError('你没有管理此账号的权限', 403)
    await saveAccountChanges(c, [
      { sql: 'DELETE FROM users WHERE id = ?', params: [id] },
      accountEvent(c, 'user', 'delete', existing.username),
    ], { checkRevision: true })
    return c.json({ ok: true })
  })

  app.get('/api/user-groups', requirePermission('manage_groups'), async c => {
    const actor = c.get('user')!
    return c.json({ groups: (await listGroups()).filter(group => group.level !== 4 || hasPermission(actor, unlimitedQuotaPermission)).map(group => ({
      ...publicGroup(group, actor), manageable: canEditGroup(actor, group),
    })) })
  })

  app.post('/api/user-groups', requirePermission('manage_groups'), async c => {
    const body = await readBody(c)
    if (Object.keys(body).some(key => !['name', 'description', 'permissions', 'isDefault'].includes(key))) throw new ApiError('用户组字段格式不正确')
    const name = stringField(body.name, '用户组名称', 40)
    const description = stringField(body.description, '用户组说明', 160, false)
    const permissions = permissionsField(body.permissions ?? [])
    if (!permissions.every(permission => hasPermission(c.get('user')!, permission))) throw new ApiError('不能授予当前账号没有的权限', 403)
    if (body.isDefault !== undefined && typeof body.isDefault !== 'boolean') throw new ApiError('默认用户组格式不正确')
    const id = crypto.randomUUID()
    try {
      await saveAccountChanges(c, [
        { sql: 'INSERT INTO user_groups (id,name,description,permissions,is_default) VALUES (?,?,?,?,?)', params: [id, name, description, JSON.stringify(permissions), body.isDefault ? 1 : 0] },
        accountEvent(c, 'group', 'group_create', name),
      ])
    } catch (error) {
      if (String(error).includes('UNIQUE constraint failed')) throw new ApiError('这个用户组名称已经存在', 409)
      throw error
    }
    const group = (await listGroups()).find(item => item.id === id)!
    return c.json({ group }, 201)
  })

  app.patch('/api/user-groups/:id', requirePermission('manage_groups'), async c => {
    const id = c.req.param('id')!
    const actor = c.get('user')!
    const groups = await listGroups()
    const existing = groups.find(group => group.id === id)
    if (!existing) throw new ApiError('这个用户组不存在', 404)
    const body = await readBody(c)
    if (!Object.keys(body).length || Object.keys(body).some(key => !['name', 'description', 'permissions', 'isDefault', 'quotas'].includes(key))) throw new ApiError('没有可更新的用户组字段')
    const editableQuotas = existing.level !== undefined && existing.level < 4
    if (existing.isSystem && Object.keys(body).some(key => key !== 'permissions' && !(editableQuotas && key === 'quotas'))) {
      throw new ApiError('此系统用户组配置不可修改', 403)
    }
    if (!canEditGroup(actor, existing)) throw new ApiError('你没有管理此用户组的权限', 403)
    const fields: string[] = []
    const values: unknown[] = []
    const unlimited = hasPermission(actor, unlimitedQuotaPermission)
    const actorQuotas = unlimited ? undefined : accountQuotas(actor, groups)
    if (!unlimited && !actorQuotas) throw new ApiError('无法验证当前账号的额度', 403)
    const nextQuotas = existing.quotas && { ...existing.quotas }
    let permissions = existing.permissions
    const name = 'name' in body ? stringField(body.name, '用户组名称', 40) : existing.name
    if ('name' in body) { fields.push('name = ?'); values.push(name) }
    if ('description' in body) { fields.push('description = ?'); values.push(stringField(body.description, '用户组说明', 160, false)) }
    if ('permissions' in body) {
      permissions = permissionsField(body.permissions)
      if (editableQuotas && permissions.includes(unlimitedQuotaPermission)) throw new ApiError('0–3 级用户组使用对应等级的额度', 400)
      if (existing.level === 4 && !permissions.includes(unlimitedQuotaPermission)) permissions.push(unlimitedQuotaPermission)
      if (!permissions.every(permission => hasPermission(actor, permission))) throw new ApiError('不能授予当前账号没有的权限', 403)
      fields.push('permissions = ?')
      values.push(JSON.stringify(permissions))
    }
    if ('quotas' in body) {
      if (!editableQuotas || !nextQuotas) throw new ApiError('只有 0–3 级用户组可设置额度', 400)
      const quotas = body.quotas as Partial<GroupQuotas> | null
      if (!quotas || typeof quotas !== 'object' || Array.isArray(quotas) ||
        !Object.keys(quotas).length || Object.keys(quotas).some(key => !quotaKeys.some(quota => quota === key))) {
        throw new ApiError('用户组额度格式不正确')
      }
      for (const key of quotaKeys) {
        if (!Object.hasOwn(quotas, key)) continue
        const value = quotas[key] ?? null
        if (value !== null && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)) {
          throw new ApiError(`${quotaLabels[key]}须为非负整数`)
        }
        if (key === 'tags' && value !== null && value > defaultBookmarkTagLimit) {
          throw new ApiError(`每条书签的标签上限须为 0–${defaultBookmarkTagLimit} 的整数`)
        }
        if (actorQuotas && value !== nextQuotas[key] && !withinQuota(value, actorQuotas[key])) {
          throw new ApiError('设置的额度不能超过当前账号的额度', 403)
        }
        nextQuotas[key] = value
        if (key === 'tags') {
          fields.push('tag_limit_unlimited = ?')
          values.push(Number(value === null))
          if (value === null) continue
        }
        fields.push(`${quotaColumns[key]} = ?`)
        values.push(value)
      }
    }
    const newQuotaGrants = (['bookmarks', 'tags'] as const).filter(key =>
      permissions.includes(quotaPermissions[key]) && !existing.permissions.includes(quotaPermissions[key]))
    if (actorQuotas && newQuotaGrants.length) {
      const affectedQuotas = nextQuotas ? [nextQuotas] : (await db.all<{ groupId: string }>(
        `SELECT DISTINCT level.group_id AS groupId
         FROM effective_user_group_members member JOIN effective_user_group_members level ON level.user_id = member.user_id
         WHERE member.group_id = ? AND level.group_id GLOB 'group-level-[0-4]'`, [id],
      )).map(({ groupId }) => groups.find(group => group.id === groupId)?.quotas)
      if (affectedQuotas.some(quotas => !quotas || newQuotaGrants.some(key => !withinQuota(quotas[key], actorQuotas[key])))) {
        throw new ApiError('开启权限时设置的额度不能超过当前账号的额度', 403)
      }
    }
    if ('isDefault' in body) {
      if (typeof body.isDefault !== 'boolean') throw new ApiError('默认用户组格式不正确')
      fields.push('is_default = ?'); values.push(body.isDefault ? 1 : 0)
    }
    try {
      await saveAccountChanges(c, [
        { sql: `UPDATE user_groups SET ${fields.join(', ')} WHERE id = ?`, params: [...values, id] },
        accountEvent(c, 'group', 'group_update', name),
      ], { checkRevision: true })
    }
    catch (error) { if (String(error).includes('UNIQUE constraint failed')) throw new ApiError('这个用户组名称已经存在', 409); throw error }
    return c.json({ group: (await listGroups()).find(item => item.id === id)! })
  })

  app.delete('/api/user-groups/:id', requirePermission('manage_groups'), async c => {
    const id = c.req.param('id')!
    const group = (await listGroups()).find(item => item.id === id)
    if (!group) throw new ApiError('这个用户组不存在', 404)
    if (group.isSystem) throw new ApiError('系统用户组不可删除', 403)
    if (!canAssignGroup(c.get('user')!, group)) throw new ApiError('你没有管理此用户组的权限', 403)
    if (group.memberCount > 0) throw new ApiError('该用户组仍有成员，请先为成员调整用户组', 409)
    await saveAccountChanges(c, [
      { sql: 'DELETE FROM user_groups WHERE id = ?', params: [id] },
      accountEvent(c, 'group', 'group_delete', group.name),
    ], { checkRevision: true })
    return c.json({ ok: true })
  })

  app.get('/api/operations', requirePermission('view_operations'), async c => c.json(await listOperations(db, {
    q: c.req.query('q'), action: c.req.query('action'), actor: c.req.query('actor'), page: c.req.query('page'), pageSize: c.req.query('pageSize'),
  })))
  app.get('/api/operations/:id', requirePermission('view_operations'), async c => {
    const detail = await operationDetail(db, c.req.param('id')!)
    return c.json(hasPermission(c.get('user')!, 'revert_bookmarks') ? detail : { ...detail, canRevert: false, revertReason: '当前账户没有回退操作的权限' })
  })
  app.post('/api/operations/:id/revert', requirePermission('revert_bookmarks'), async c => c.json(await revertOperation(db, c.req.param('id')!, c.get('user')!)))

  app.post('/api/bookmarks/:id/click', async c => {
    rateLimit(c, 'click', 180, 60)
    const result = await db.get<{ url: string; clicks: number }>(`UPDATE bookmarks SET clicks = clicks + 1 WHERE id = ? AND ${hideNsfwBookmark} RETURNING url, clicks`,
      [c.req.param('id'), c.get('user')?.id ?? null])
    if (!result) throw new ApiError('这个书签不存在', 404)
    return c.json(result)
  })

  app.on(['PUT', 'DELETE'], '/api/bookmarks/:id/vote', requireUser, async c => {
    const user = c.get('user')!
    const bookmark = await visibleBookmark(c)
    rateLimiter.reserve([{ key: `bookmark-vote:user:${user.id}`, max: 60, seconds: 60 }])
    if (c.req.method === 'DELETE') {
      await db.run('DELETE FROM bookmark_votes WHERE bookmark_id = ? AND user_id = ?', [bookmark.id, user.id])
    } else {
      const body = await readBody(c)
      if (Object.keys(body).length !== 1 || (body.vote !== 1 && body.vote !== -1)) throw new ApiError('请选择赞或踩')
      const saved = await db.get(`INSERT INTO bookmark_votes (bookmark_id,user_id,vote)
        SELECT id,?,? FROM bookmarks WHERE id = ? AND (? = 'owner' OR EXISTS (SELECT 1 FROM users WHERE id = ?))
        ON CONFLICT(bookmark_id,user_id) DO UPDATE SET vote = excluded.vote
        RETURNING bookmark_id`, [user.id, body.vote, bookmark.id, user.id, user.id])
      if (!saved) {
        if (!user.isOwner && !await db.get('SELECT id FROM users WHERE id = ?', [user.id])) throw new ApiError('登录已失效，请重新登录', 401)
        throw new ApiError('这个书签不存在', 404)
      }
    }
    return c.json({ ok: true })
  })

  app.get('/api/bookmarks/:id/history', requirePermission('view_operations'), async c => c.json(await bookmarkHistory(db, c.req.param('id')!)))

  app.get('/api/bookmarks/:id/snapshot', async c => {
    const bookmark = await visibleBookmark(c)
    if (c.get('settings').siteMode !== 'public' || !config.resolveBookmarkSnapshot || !publicIconUrl(bookmark.url)) return c.body(null, 404)
    const url = new URL(bookmark.url)
    if (url.port) return c.body(null, 404)
    rateLimit(c, 'bookmark-snapshot', 30, 60)
    const image = await config.resolveBookmarkSnapshot(url)
    if (!image) return c.body(null, 404)
    c.header('Content-Type', 'image/jpeg')
    c.header('Cross-Origin-Resource-Policy', 'same-origin')
    return c.body(new Uint8Array(image))
  })

  app.get('/api/bookmarks/:id/preview', async c => {
    const bookmark = await visibleBookmark(c)
    if (c.get('settings').siteMode !== 'public' || !config.resolveBookmarkPreview) return c.body(null, 404)
    const url = publicIconUrl(bookmark.url)
    if (!url) return c.body(null, 404)
    rateLimit(c, 'bookmark-preview', 30, 60)
    const image = await config.resolveBookmarkPreview(url)
    if (!image) return c.body(null, 404)
    c.header('Content-Type', image.contentType)
    c.header('Cross-Origin-Resource-Policy', 'same-origin')
    return c.body(new Uint8Array(image.bytes))
  })

  app.get('/api/bookmarks/:id/comments', async c => {
    const bookmark = await visibleBookmark(c)
    const user = c.get('user')
    const before = c.req.query('before')
    const cursor = before?.match(/^(\d{1,16})\/(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)\/([a-f0-9-]{36})$/)
    if (before !== undefined && (!cursor || !Number.isSafeInteger(Number(cursor[1])))) throw new ApiError('评论分页参数无效')
    const pageSize = 20
    const comments = await db.all<BookmarkComment & { likeCount: number; liked: number }>(`
      WITH ranked AS (
        SELECT id,author_id AS authorId,author_name AS authorName,body,created_at AS createdAt,
          (SELECT COUNT(*) FROM bookmark_comment_likes WHERE comment_id = comments.id) AS likeCount
        FROM bookmark_comments comments WHERE bookmark_id = ?
      )
      SELECT ranked.*, EXISTS(
        SELECT 1 FROM bookmark_comment_likes WHERE comment_id = ranked.id AND user_id = ?
      ) AS liked FROM ranked
      ${cursor ? 'WHERE (likeCount,createdAt,id) < (?,?,?)' : ''}
      ORDER BY likeCount DESC,createdAt DESC,id DESC LIMIT ?`,
    [bookmark.id, user?.id ?? null, ...(cursor ? [Number(cursor[1]), cursor[2], cursor[3]] : []), pageSize + 1])
    const last = comments[pageSize - 1]
    return c.json({
      comments: comments.slice(0, pageSize).map(comment => publicComment(comment, user)),
      nextCursor: comments.length > pageSize ? `${last.likeCount}/${last.createdAt}/${last.id}` : null,
      commentQuota: user ? await getCommentQuota(db, user.id, bookmark.id, hasPermission(user, unlimitedQuotaPermission)) : undefined,
    })
  })

  app.post('/api/bookmarks/:id/comments', requireUser, async c => {
    const user = c.get('user')!
    const bookmark = await visibleBookmark(c)
    const body = stringField((await readBody(c)).body, '评论', 1000)
    rateLimiter.reserve([{ key: `comment:user:${user.id}`, max: 10, seconds: 60 }])
    const comment = { id: crypto.randomUUID(), authorId: user.id, authorName: user.username, body, createdAt: new Date().toISOString() }
    const unlimited = hasPermission(user, unlimitedQuotaPermission)
    const inserted = await db.get(`INSERT INTO bookmark_comments (id,bookmark_id,author_id,author_name,body,created_at)
      SELECT ?,id,?,?,?,? FROM bookmarks WHERE id = ?
        AND (? = 'owner' OR EXISTS (SELECT 1 FROM users WHERE id = ? AND disabled_at IS NULL))
        AND (? OR COALESCE((SELECT COUNT(*) FROM bookmark_comments WHERE bookmark_id = bookmarks.id AND author_id = ?) < ${levelLimitSql('comments')}, 1))
      RETURNING id`,
    [comment.id, comment.authorId, comment.authorName, comment.body, comment.createdAt, bookmark.id, user.id, user.id, Number(unlimited), user.id, user.id])
    if (!inserted) {
      if (!user.isOwner && !await db.get('SELECT id FROM users WHERE id = ? AND disabled_at IS NULL', [user.id])) throw new ApiError('登录已失效，请重新登录', 401)
      await visibleBookmark(c)
      const quota = await getCommentQuota(db, user.id, bookmark.id, unlimited)
      if (quota?.limit === 0) throw new ApiError('当前等级未开放评论', 409)
      throw new ApiError(`这条书签已达当前等级的 ${quota?.limit ?? 1} 条评论上限，请先删除自己的评论或升级`, 409)
    }
    return c.json(publicComment(comment, user), 201)
  })

  app.delete('/api/bookmarks/:id/comments/:commentId', requireUser, async c => {
    const user = c.get('user')!
    const bookmark = await visibleBookmark(c)
    const commentId = c.req.param('commentId')
    const comment = await db.get<{ authorId: string }>('SELECT author_id AS authorId FROM bookmark_comments WHERE bookmark_id = ? AND id = ?', [bookmark.id, commentId])
    if (!comment) throw new ApiError('这条评论不存在', 404)
    if (comment.authorId !== user.id && !hasPermission(user, 'delete_bookmarks')) throw new ApiError('当前账户没有删除这条评论的权限', 403)
    await db.run('DELETE FROM bookmark_comments WHERE bookmark_id = ? AND id = ?', [bookmark.id, commentId])
    return c.json({ ok: true })
  })

  app.on(['PUT', 'DELETE'], '/api/bookmarks/:id/comments/:commentId/like', requireUser, async c => {
    const user = c.get('user')!
    const bookmark = await visibleBookmark(c)
    const commentId = c.req.param('commentId')
    if (!await db.get('SELECT id FROM bookmark_comments WHERE id = ? AND bookmark_id = ?', [commentId, bookmark.id])) {
      throw new ApiError('这条评论不存在', 404)
    }
    rateLimiter.reserve([{ key: `comment-like:user:${user.id}`, max: 60, seconds: 60 }])
    if (c.req.method === 'PUT') {
      await db.batch([{ sql: `INSERT INTO bookmark_comment_likes (comment_id,user_id)
        SELECT id,? FROM bookmark_comments WHERE id = ? AND bookmark_id = ?
          AND (? = 'owner' OR EXISTS (SELECT 1 FROM users WHERE id = ? AND disabled_at IS NULL))
        ON CONFLICT(comment_id,user_id) DO NOTHING`, params: [user.id, commentId, bookmark.id, user.id, user.id] },
      recordEarnedLevel('(SELECT author_id FROM bookmark_comments WHERE id = ?)', [commentId])])
    } else {
      await db.run('DELETE FROM bookmark_comment_likes WHERE comment_id = ? AND user_id = ?', [commentId, user.id])
    }
    return c.json({ ok: true })
  })

  app.post('/api/bookmarks', requireBookmarkCreator, async c => {
    const user = c.get('user')!
    const body = await readBody(c)
    if (Object.hasOwn(body, 'iconUrl') && !hasPermission(user, 'edit_bookmark_icon')) throw new ApiError('当前账户没有设置自定义图标的权限', 403)
    const { title, url, description, categoryId, categoryIds } = await validateBookmark(body)
    const iconUrl = bookmarkIconUrl(body.iconUrl)
    const tags = tagInputs(body.tags)
    if (await db.get('SELECT id FROM bookmarks WHERE url = ?', [url])) throw new ApiError('这个网站已经在书签里了', 409)
    const id = crypto.randomUUID()
    try {
      await auditedMutation(db, 'create', user, { bookmarkIds: [id] }, [
        // The audit transaction has already counted this publish before checking the limit.
        { sql: `INSERT INTO operation_guards (id,valid) SELECT ?, ? OR
          COALESCE((${directPublishesSql}) <= ${levelLimitSql('bookmarks')}, 1)`,
          params: [id, Number(hasPermission(user, unlimitedQuotaPermission)), user.id, user.id] },
        { sql: 'INSERT INTO bookmarks (id,title,url,description,category_id,created_by,icon_url) VALUES (?,?,?,?,?,?,?)', params: [id, title, url, description, categoryId, user.username, iconUrl] },
        ...categoryStatements('bookmark', id, categoryIds),
        ...createTagStatements(tags), assignTagStatement('bookmark', [id], tags),
        { sql: 'DELETE FROM operation_guards WHERE id = ?', params: [id] },
      ])
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('AUDIT_REVERT_CONFLICT')) throw error
      const quota = await db.get<{ max: number }>(`SELECT ${levelLimitSql('bookmarks')} AS max`, [user.id])
      throw new ApiError(`累计直接发布已达当前等级的 ${quota?.max ?? 0} 个书签上限，仍可提交书签供审核`, 409)
    }
    return c.json({ bookmark: await findBookmark(id) }, 201)
  })

  async function saveBookmarkEdits(action: 'edit' | 'batch_tags', user: User, ids: string[], statements: Statement[], addedTags: TagInput[]) {
    if (!addedTags.length) return auditedMutation(db, action, user, { bookmarkIds: ids }, statements)
    const tags = createTagStatements(addedTags)
    const assignTags = assignTagStatement('bookmark', ids, addedTags)
    if (hasPermission(user, unlimitedQuotaPermission)) {
      return auditedMutation(db, action, user, { bookmarkIds: ids }, [...statements, ...tags, assignTags])
    }

    // Measure newly linked tags after removals, inside the same transaction as the write.
    const guard = crypto.randomUUID()
    try {
      return await auditedMutation(db, action, user, { bookmarkIds: ids }, [
        ...statements, ...tags,
        { sql: `WITH additions AS (
            SELECT selected.value AS bookmark_id,COUNT(*) AS amount FROM json_each(?) selected CROSS JOIN tags
            WHERE tags.normalized_name IN (SELECT value FROM json_each(?))
              AND NOT EXISTS (SELECT 1 FROM bookmark_tags WHERE bookmark_id = selected.value AND tag_id = tags.id)
            GROUP BY selected.value
          )
          INSERT INTO operation_guards (id,valid) SELECT ?, NOT EXISTS (
            SELECT 1 FROM additions WHERE amount + (SELECT COUNT(*) FROM bookmark_tags WHERE bookmark_id = additions.bookmark_id)
              > ${levelLimitSql('tags')}
          )`,
        params: [JSON.stringify(ids), JSON.stringify(addedTags.map(tag => tag.normalizedName)), guard, user.id] },
        assignTags,
        { sql: 'DELETE FROM operation_guards WHERE id = ?', params: [guard] },
      ])
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('AUDIT_REVERT_CONFLICT')) throw error
      const quota = await db.get<{ max: number | null }>(`SELECT ${levelLimitSql('tags')} AS max`, [user.id])
      if (quota?.max === null) throw new ApiError('标签额度已更新，请重试', 409)
      throw new ApiError(`添加标签后，每条书签最多可有 ${quota?.max ?? defaultBookmarkTagLimit} 个标签（当前等级上限）`, 409)
    }
  }

  app.post('/api/bookmarks/batch-tags', requireUser, async c => {
    const body = await readBody(c)
    if (!Array.isArray(body.bookmarkIds) || !body.bookmarkIds.length || body.bookmarkIds.length > 200
      || body.bookmarkIds.some(id => typeof id !== 'string' || !id.trim() || id.length > 100)) {
      throw new ApiError('请一次选择 1–200 个书签')
    }
    if (body.mode !== 'add' && body.mode !== 'remove') throw new ApiError('请选择添加或移除标签')
    const permission = body.mode === 'add' ? 'add_bookmark_tags' : 'remove_bookmark_tags'
    if (!hasPermission(c.get('user')!, permission)) throw new ApiError(`当前账户没有${permissionLabels[permission]}的权限`, 403)
    const tags = tagInputs(body.tags, null)
    if (!tags.length) throw new ApiError('请至少选择一个标签')
    const ids = [...new Set(body.bookmarkIds as string[])]
    const selected = await db.all<BookmarkRow>(`SELECT ${bookmarkFields} FROM bookmarks WHERE id IN (SELECT value FROM json_each(?))`, [JSON.stringify(ids)])
    if (selected.length !== ids.length) throw new ApiError('部分书签已不存在，请刷新后重试', 404)
    await saveBookmarkEdits('batch_tags', c.get('user')!, ids,
      body.mode === 'remove' ? [removeBookmarkTags(ids, tags)] : [], body.mode === 'add' ? tags : [])
    const updated = await withTags(selected, 'bookmark')
    return c.json({ bookmarks: updated.map(asBookmark), tags: await listTags(true) })
  })

  app.patch('/api/bookmarks/:id', requireUser, async c => {
    const id = c.req.param('id')!
    const body = await readBody(c)
    const keys = Object.keys(body)
    const pinOnly = Object.hasOwn(body, 'pinned') && keys.every(key => ['pinned', 'categoryId'].includes(key))
    const user = c.get('user')!
    if (!keys.length) throw new ApiError('没有可更新的书签字段')
    const requireEdit = (permission: PermissionKey) => {
      if (!hasPermission(user, permission)) throw new ApiError(`当前账户没有${permissionLabels[permission]}的权限`, 403)
    }
    if ('pinned' in body) requireEdit(pinOnly && 'categoryId' in body ? 'pin_category_bookmarks' : 'pin_all_bookmarks')
    if (!pinOnly) {
      if (!bookmarkEditPermissions.some(permission => hasPermission(user, permission))) throw new ApiError('当前账户没有编辑书签的权限', 403)
      for (const key of keys) {
        if (Object.hasOwn(bookmarkFieldPermissions, key)) requireEdit(bookmarkFieldPermissions[key as keyof typeof bookmarkFieldPermissions])
        else if (key === 'addTags') requireEdit('add_bookmark_tags')
        else if (key === 'removeTags') requireEdit('remove_bookmark_tags')
        else if (key === 'tags') {
          if (!hasPermission(user, 'add_bookmark_tags')) requireEdit('remove_bookmark_tags')
        } else if (key !== 'pinned') throw new ApiError('没有可更新的书签字段')
      }
    }
    const existing = await findBookmark(id)
    if (pinOnly) {
      if (typeof body.pinned !== 'boolean') throw new ApiError('置顶状态格式不正确')
      if ('categoryId' in body) {
        const categoryId = stringField(body.categoryId, '文件夹', 100)
        if (!existing.categoryIds.includes(categoryId)) throw new ApiError('书签不属于这个文件夹')
        await auditedMutation(db, 'pin', c.get('user')!, { bookmarkIds: [id] }, [
          { sql: 'UPDATE bookmark_categories SET pinned = ? WHERE bookmark_id = ? AND category_id = ?', params: [body.pinned ? 1 : 0, id, categoryId] },
        ])
      } else await auditedMutation(db, 'pin', c.get('user')!, { bookmarkIds: [id] }, [{ sql: 'UPDATE bookmarks SET pinned = ? WHERE id = ?', params: [body.pinned ? 1 : 0, id] }])
      return c.json({ bookmark: await findBookmark(id) })
    }
    if ('pinned' in body && typeof body.pinned !== 'boolean') throw new ApiError('置顶状态格式不正确')
    const value = await validateBookmark({ ...existing, ...body, ...('categoryId' in body && !('categoryIds' in body) ? { categoryIds: [body.categoryId] } : {}) })
    let addedTags = tagInputs(body.addTags, null)
    let removedTags = tagInputs(body.removeTags, null)
    if ('tags' in body) {
      if ('addTags' in body || 'removeTags' in body) throw new ApiError('请选择一种标签更新方式')
      const previous = existing.tags.map(tag => tagName(tag.name))
      const requested = tagInputs(body.tags, null)
      addedTags = requested.filter(tag => !previous.some(old => old.normalizedName === tag.normalizedName))
      removedTags = previous.filter(tag => !requested.some(next => next.normalizedName === tag.normalizedName))
      if (addedTags.length) requireEdit('add_bookmark_tags')
      if (removedTags.length) requireEdit('remove_bookmark_tags')
    }
    if (addedTags.some(tag => removedTags.some(removed => removed.normalizedName === tag.normalizedName))) {
      throw new ApiError('同一个标签不能同时添加和移除')
    }
    if ('url' in body && await db.get('SELECT id FROM bookmarks WHERE url = ? AND id != ?', [value.url, id])) throw new ApiError('这个网站已经在书签里了', 409)
    const fields: string[] = []
    const values: unknown[] = []
    for (const key of ['title', 'url', 'description'] as const) {
      if (Object.hasOwn(body, key)) { fields.push(`${key} = ?`); values.push(value[key]) }
    }
    if ('categoryIds' in body || 'categoryId' in body) { fields.push('category_id = ?'); values.push(value.categoryId) }
    if ('pinned' in body) { fields.push('pinned = ?'); values.push(body.pinned ? 1 : 0) }
    if (body.iconUrl !== undefined) { fields.push('icon_url = ?'); values.push(bookmarkIconUrl(body.iconUrl)) }
    await saveBookmarkEdits('edit', user, [id], [
      ...(fields.length ? [{ sql: `UPDATE bookmarks SET ${fields.join(', ')} WHERE id = ?`, params: [...values, id] }] : []),
      ...('categoryIds' in body || 'categoryId' in body ? categoryStatements('bookmark', id, value.categoryIds) : []),
      ...(removedTags.length ? [removeBookmarkTags([id], removedTags)] : []),
    ], addedTags)
    return c.json({ bookmark: await findBookmark(id) })
  })

  app.delete('/api/bookmarks/:id', requirePermission('delete_bookmarks'), async c => {
    await findBookmark(c.req.param('id')!)
    await auditedMutation(db, 'delete', c.get('user')!, { bookmarkIds: [c.req.param('id')!] }, [{ sql: 'DELETE FROM bookmarks WHERE id = ?', params: [c.req.param('id')] }])
    return c.json({ ok: true })
  })

  app.post('/api/tags', requirePermission('manage_tags'), async c => {
    const tag = tagName((await readBody(c)).name)
    if (await db.get('SELECT id FROM tags WHERE normalized_name = ?', [tag.normalizedName])) throw new ApiError('这个标签已经存在', 409)
    const id = crypto.randomUUID()
    await db.run('INSERT INTO tags (id,name,normalized_name) VALUES (?,?,?)', [id, tag.name, tag.normalizedName])
    return c.json({ tag: { id, name: tag.name } }, 201)
  })

  app.patch('/api/tags/:id', requirePermission('manage_tags'), async c => {
    const id = c.req.param('id')!
    if (!await db.get('SELECT id FROM tags WHERE id = ?', [id])) throw new ApiError('这个标签不存在', 404)
    const tag = tagName((await readBody(c)).name)
    if (await db.get('SELECT id FROM tags WHERE normalized_name = ? AND id != ?', [tag.normalizedName, id])) throw new ApiError('这个标签已经存在', 409)
    await auditedMutation(db, 'tag_rename', c.get('user')!, { tagIds: [id] }, [{ sql: 'UPDATE tags SET name = ?, normalized_name = ? WHERE id = ?', params: [tag.name, tag.normalizedName, id] }])
    return c.json({ tag: { id, name: tag.name } })
  })

  app.delete('/api/tags/:id', requirePermission('manage_tags'), async c => {
    const id = c.req.param('id')!
    if (!await db.get('SELECT id FROM tags WHERE id = ?', [id])) throw new ApiError('这个标签不存在', 404)
    await auditedMutation(db, 'tag_delete', c.get('user')!, { tagIds: [id] }, [{ sql: 'DELETE FROM tags WHERE id = ?', params: [id] }])
    return c.json({ ok: true })
  })

  app.post('/api/categories', requirePermission('manage_categories'), async c => {
    const body = await readBody(c)
    const name = stringField(body.name, '分类名称', 24)
    const icon = body.icon === undefined ? 'Folder' : stringField(body.icon, '分类图标', 40)
    const color = body.color === undefined ? '#6f77eb' : stringField(body.color, '分类颜色', 7)
    if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(icon)) throw new ApiError('分类图标格式不正确')
    if (!/^#[a-fA-F0-9]{6}$/.test(color)) throw new ApiError('分类颜色需要是六位十六进制颜色值')
    if (await db.get('SELECT id FROM categories WHERE name = ? COLLATE NOCASE', [name])) throw new ApiError('这个分类已经存在', 409)
    const id = crypto.randomUUID()
    // Determine the tail position in the insert itself, so concurrent sorting
    // or another new folder cannot leave this folder in an outdated position.
    await db.run('INSERT INTO categories (id,name,icon,color,sort_order) SELECT ?,?,?,?,COALESCE(MAX(sort_order), -1) + 1 FROM categories', [id, name, icon, color])
    return c.json({ category: await db.get<Category>(`SELECT ${categoryFields} FROM categories WHERE id = ?`, [id]) }, 201)
  })

  app.put('/api/categories/order', requirePermission('manage_categories'), async c => {
    const body = await readBody(c)
    const ids = body.categoryIds
    if (Object.keys(body).some(key => key !== 'categoryIds') || !Array.isArray(ids)
      || ids.some(id => typeof id !== 'string' || !id || id.length > 100 || id !== id.trim())
      || new Set(ids).size !== ids.length) throw new ApiError('请提交完整且不重复的文件夹顺序')
    const categories = await db.all<Category>(`SELECT ${categoryFields} FROM categories ORDER BY sort_order,name`)
    const selected = new Set(ids)
    if (ids.length !== categories.length || categories.some(category => !selected.has(category.id))) {
      throw new ApiError('文件夹列表已发生变化，请刷新后重新排序', 409)
    }
    // Leave gaps from deleted folders alone when the visible order is unchanged.
    if (categories.every((category, index) => category.id === ids[index])) return c.json({ categories })
    const guard = crypto.randomUUID()
    const serialized = JSON.stringify(ids)
    try {
      await auditedMutation(db, 'category_order', c.get('user')!, { categoryIds: ids }, [
        { sql: `INSERT INTO operation_guards (id,valid) SELECT ?,CASE WHEN (SELECT COUNT(*) FROM categories) = json_array_length(?)
          AND NOT EXISTS (SELECT 1 FROM categories WHERE id NOT IN (SELECT value FROM json_each(?))) THEN 1 ELSE 0 END`, params: [guard, serialized, serialized] },
        { sql: 'UPDATE categories SET sort_order = (SELECT CAST(key AS INTEGER) FROM json_each(?) WHERE value = categories.id)', params: [serialized] },
        { sql: 'DELETE FROM operation_guards WHERE id = ?', params: [guard] },
      ])
    } catch (error) {
      if (error instanceof Error && /AUDIT_REVERT_CONFLICT/.test(error.message)) throw new ApiError('文件夹列表已发生变化，请刷新后重新排序', 409)
      throw error
    }
    return c.json({ categories: await db.all<Category>(`SELECT ${categoryFields} FROM categories ORDER BY sort_order,name`) })
  })

  app.patch('/api/categories/:id', requirePermission('manage_categories'), async c => {
    const id = c.req.param('id')!
    if (!await db.get('SELECT id FROM categories WHERE id = ?', [id])) throw new ApiError('这个文件夹不存在', 404)
    const body = await readBody(c)
    const keys = Object.keys(body)
    if (!keys.length || keys.some(key => !['name', 'icon', 'color'].includes(key))) throw new ApiError('没有可更新的文件夹字段')
    const values: unknown[] = []
    const fields: string[] = []
    if ('name' in body) {
      const name = stringField(body.name, '分类名称', 24)
      if (await db.get('SELECT id FROM categories WHERE name = ? COLLATE NOCASE AND id != ?', [name, id])) throw new ApiError('这个分类已经存在', 409)
      fields.push('name = ?'); values.push(name)
    }
    if ('icon' in body) {
      const icon = stringField(body.icon, '分类图标', 40)
      if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(icon)) throw new ApiError('分类图标格式不正确')
      fields.push('icon = ?'); values.push(icon)
    }
    if ('color' in body) {
      const color = stringField(body.color, '分类颜色', 7)
      if (!/^#[a-fA-F0-9]{6}$/.test(color)) throw new ApiError('分类颜色需要是六位十六进制颜色值')
      fields.push('color = ?'); values.push(color)
    }
    await auditedMutation(db, 'category_edit', c.get('user')!, { categoryIds: [id] }, [{
      sql: `UPDATE categories SET ${fields.join(', ')} WHERE id = ?`, params: [...values, id],
    }])
    const category = await db.get<Category>(`SELECT ${categoryFields} FROM categories WHERE id = ?`, [id])
    if (!category) throw new ApiError('这个文件夹不存在', 404)
    return c.json({ category })
  })

  app.get('/api/categories/:id/deletion-preview', requirePermission('manage_categories'), async c => c.json(await categoryDeletionPreview(c.req.param('id')!)))

  app.delete('/api/categories/:id', requirePermission('manage_categories'), async c => {
    const id = c.req.param('id')!
    const body = c.req.raw.body ? await readBody(c) : {}
    if (Object.keys(body).some(key => key !== 'targetCategoryId')) throw new ApiError('删除文件夹的参数不正确')
    const target = 'targetCategoryId' in body ? stringField(body.targetCategoryId, '目标文件夹', 100) : null
    const preview = await categoryDeletionPreview(id)
    if (target && !preview.targetCategories.some(category => category.id === target)) throw new ApiError('请选择其他有效的目标文件夹')
    if (!target && (preview.exclusiveBookmarkCount || preview.exclusiveSubmissionCount)) throw new ApiError('请选择目标文件夹，保留仅属于此文件夹的书签和分享')
    const guard = crypto.randomUUID()
    const statements: Statement[] = [{
      sql: `INSERT INTO operation_guards (id,valid) SELECT ?,CASE WHEN EXISTS (SELECT 1 FROM categories WHERE id = ?)
        AND ((? IS NOT NULL AND ? != ? AND EXISTS (SELECT 1 FROM categories WHERE id = ?))
          OR (? IS NULL AND NOT EXISTS (SELECT 1 FROM bookmark_categories source WHERE source.category_id = ? AND NOT EXISTS
            (SELECT 1 FROM bookmark_categories other WHERE other.bookmark_id = source.bookmark_id AND other.category_id != source.category_id))
          AND NOT EXISTS (SELECT 1 FROM submission_categories source WHERE source.category_id = ? AND NOT EXISTS
            (SELECT 1 FROM submission_categories other WHERE other.submission_id = source.submission_id AND other.category_id != source.category_id)))) THEN 1 ELSE 0 END`,
      params: [guard, id, target, target, id, target, target, id, id],
    }]
    for (const table of ['bookmark', 'submission'] as const) {
      statements.push(
        { sql: `INSERT INTO ${table}_categories (${table}_id,category_id,position${table === 'bookmark' ? ',pinned' : ''})
          SELECT source.${table}_id,?,source.position${table === 'bookmark' ? ',source.pinned' : ''} FROM ${table}_categories source
          WHERE source.category_id = ? AND NOT EXISTS (SELECT 1 FROM ${table}_categories other WHERE other.${table}_id = source.${table}_id AND other.category_id != source.category_id)`, params: [target, id] },
        { sql: `DELETE FROM ${table}_categories WHERE category_id = ?`, params: [id] },
        { sql: `UPDATE ${table}s SET category_id = (SELECT category_id FROM ${table}_categories WHERE ${table}_id = ${table}s.id ORDER BY position,category_id LIMIT 1) WHERE category_id = ?`, params: [id] },
      )
    }
    statements.push({ sql: 'DELETE FROM categories WHERE id = ?', params: [id] }, { sql: 'DELETE FROM operation_guards WHERE id = ?', params: [guard] })
    try {
      await auditedMutation(db, 'category_delete', c.get('user')!, { categoryIds: [id] }, statements)
    } catch (error) {
      if (error instanceof Error && /AUDIT_REVERT_CONFLICT|FOREIGN KEY constraint|NOT NULL constraint/.test(error.message)) {
        throw new ApiError('文件夹内容或目标已发生变化，请刷新删除预览后重试', 409)
      }
      throw error
    }
    return c.json({ ok: true })
  })

  app.get('/api/me/inbox', requireUser, async c => {
    const userId = c.get('user')!.id
    const before = c.req.query('before')
    if (before !== undefined && !/^[a-f0-9]{32}$/.test(before)) throw new ApiError('收件箱分页参数不正确')
    const messages = await db.all<InboxMessage>(`SELECT id,subject,body,created_at AS createdAt,read_at AS readAt
      FROM user_inbox_messages WHERE user_id = ?
      ${before ? 'AND (created_at,id) < (SELECT created_at,id FROM user_inbox_messages WHERE user_id = ? AND id = ?)' : ''}
      ORDER BY created_at DESC,id DESC LIMIT 31`, before ? [userId, userId, before] : [userId])
    return c.json({ messages: messages.slice(0, 30), nextCursor: messages.length > 30 ? messages[29].id : null })
  })

  app.post('/api/me/inbox/read', requireUser, async c => {
    await db.run("UPDATE user_inbox_messages SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id = ? AND read_at IS NULL", [c.get('user')!.id])
    return c.json({ ok: true })
  })

  function reviewerScope(c: Context<AppEnv>) {
    const user = c.get('user')
    if (!user) throw new ApiError('请先登录账户', 401)
    const reviewUsers = hasPermission(user, 'review_user_submissions')
    const reviewAnonymous = hasPermission(user, 'review_anonymous_submissions')
    if (!reviewUsers && !reviewAnonymous) throw new ApiError('当前账户没有审核书签的权限', 403)
    return [Number(reviewUsers), Number(reviewAnonymous)]
  }

  function requiresOtherReviewer(reviewer: User, submitterId: string | null) {
    return reviewer.role !== 'admin' && reviewer.id === submitterId
  }

  async function pendingSubmission(id: string, scope: number[]) {
    const submission = await db.get<Submission & { submitterId: string | null }>(
      `SELECT ${submissionFields},submitter_id AS submitterId FROM submissions WHERE id = ? AND ${submissionReviewScope}`, [id, ...scope],
    )
    if (!submission) throw new ApiError('这条投稿不存在', 404)
    if (submission.status !== 'pending') throw new ApiError('这条投稿已经处理过了', 409)
    return submission
  }

  app.get('/api/submissions', async c => {
    const scope = reviewerScope(c)
    const reviewer = c.get('user')!
    const rows = await db.all<Submission & { submitterId: string | null }>(`SELECT ${submissionFields},submitter_id AS submitterId FROM submissions WHERE ${submissionReviewScope}
      ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC,id DESC`, scope)
    const submissions = rows.map(({ submitterId, ...submission }) =>
      submission.status === 'pending' && requiresOtherReviewer(reviewer, submitterId) ? { ...submission, requiresOtherReviewer: true } : submission)
    return c.json({ submissions: await withTags(submissions, 'submission') })
  })

  async function createSubmission(c: Context<AppEnv>, anonymous: boolean) {
    const user = c.get('user')
    if (user && (!anonymous || c.get('settings').siteMode === 'private') && !hasPermission(user, 'submit_bookmarks')) {
      throw new ApiError('当前账户没有提交书签审核的权限', 403)
    }
    const submitter = anonymous ? null : user
    rateLimiter.reserve([
      { key: JSON.stringify(['submission:ip', c.get('clientIp')]), max: 60, seconds: 60 * 60 },
      { key: user ? `submission:user:${user.id}` : `submission:visitor:${c.get('visitorId')}`, max: 5, seconds: 60 * 60 },
    ])
    const body = await readBody(c)
    if (Object.hasOwn(body, 'iconUrl')) throw new ApiError('推荐书签不支持自定义图标，请由管理员审核时设置')
    const { title, url, description, categoryId, categoryIds } = await validateBookmark(body)
    const tags = tagInputs(body.tags)
    if (await db.get('SELECT id FROM bookmarks WHERE url = ?', [url])) throw new ApiError('这个网站已经被收录啦，试试分享其他网站', 409)
    if (await db.get("SELECT id FROM submissions WHERE url = ? AND status = 'pending'", [url])) throw new ApiError('这个网站已经在审核队列里啦', 409)
    const id = crypto.randomUUID()
    await db.batch([
      { sql: 'INSERT INTO submissions (id,title,url,description,category_id,created_by,submitter_id) VALUES (?,?,?,?,?,?,?)', params: [id, title, url, description, categoryId, submitter?.username ?? null, submitter?.id ?? null] },
      ...categoryStatements('submission', id, categoryIds),
      ...createTagStatements(tags), assignTagStatement('submission', [id], tags),
    ])
    const submission = await db.get<Submission>(`SELECT ${submissionFields} FROM submissions WHERE id = ?`, [id])
    return c.json({ submission: (await withTags([submission!], 'submission'))[0] }, 201)
  }

  app.post('/api/submissions', c => createSubmission(c, false))
  app.post('/api/submissions/anonymous', c => createSubmission(c, true))

  app.post('/api/submissions/:id/approve', async c => {
    const id = c.req.param('id')!
    const scope = reviewerScope(c)
    const reviewer = c.get('user')!
    const submission = await pendingSubmission(id, scope)
    if (requiresOtherReviewer(reviewer, submission.submitterId)) throw new ApiError('请由另一位审核员处理此投稿', 403)
    const body = await readBody(c, { allowEmpty: true })
    const accepted = ['title', 'url', 'description', 'categoryId', 'categoryIds', 'tags', 'iconUrl']
    if (Object.keys(body).some(key => !accepted.includes(key))) throw new ApiError('审核书签字段格式不正确')
    if (Object.hasOwn(body, 'iconUrl') && !hasPermission(reviewer, 'edit_bookmark_icon')) throw new ApiError('当前账户没有设置自定义图标的权限', 403)
    const existing = (await withTags([submission], 'submission'))[0]
    const value = await validateBookmark({ ...existing, ...body, ...('categoryId' in body && !('categoryIds' in body) ? { categoryIds: [body.categoryId] } : {}) })
    const iconUrl = bookmarkIconUrl(body.iconUrl)
    const tags = 'tags' in body ? tagInputs(body.tags) : undefined
    if (tags === undefined && existing.tags.length > defaultBookmarkTagLimit) {
      throw new ApiError(`每个书签最多 ${defaultBookmarkTagLimit} 个标签`)
    }
    const categoryChanged = 'categoryIds' in body || 'categoryId' in body
    if (await db.get('SELECT id FROM bookmarks WHERE url = ?', [value.url])) throw new ApiError('这个网站已经被收录，请调整网址或忽略这条推荐', 409)
    const bookmarkId = crypto.randomUUID()
    const guard = crypto.randomUUID()
    try {
      await auditedMutation(db, 'approve', reviewer, { bookmarkIds: [bookmarkId], submissionIds: [id] }, [
        // Checking inside the transaction also prevents a stale review from
        // accepting a recommendation another administrator just handled.
        { sql: `INSERT INTO operation_guards (id,valid) SELECT ?,CASE WHEN EXISTS
          (SELECT 1 FROM submissions WHERE id = ? AND status = 'pending' AND ${submissionReviewScope})
          AND (? OR (SELECT COALESCE(MAX(rowid),0) FROM account_admin_events) = ?) THEN 1 ELSE 0 END`,
        params: [guard, id, ...scope, Number(reviewer.isOwner), c.get('accountRevision')] },
        { sql: `INSERT INTO bookmarks (id,title,url,description,category_id,source_submission_id,created_by,icon_url)
          SELECT ?,?,?,?,${categoryChanged ? '?' : 'category_id'},id,created_by,? FROM submissions WHERE id = ? AND status = 'pending'`,
          params: [bookmarkId, value.title, value.url, value.description, ...(categoryChanged ? [value.categoryId] : []), iconUrl, id] },
        ...(categoryChanged ? categoryStatements('bookmark', bookmarkId, value.categoryIds) : [{
          sql: `INSERT INTO bookmark_categories (bookmark_id,category_id,position)
            SELECT bookmarks.id,submission_categories.category_id,submission_categories.position FROM bookmarks
            JOIN submission_categories ON submission_categories.submission_id = bookmarks.source_submission_id
            WHERE bookmarks.id = ?
            ON CONFLICT(bookmark_id,category_id) DO UPDATE SET position = excluded.position`, params: [bookmarkId],
        }]),
        ...(tags === undefined ? [{
          sql: `INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id)
            SELECT bookmarks.id,submission_tags.tag_id FROM bookmarks JOIN submission_tags
              ON submission_tags.submission_id = bookmarks.source_submission_id
            WHERE bookmarks.id = ?`, params: [bookmarkId],
        }] : [...createTagStatements(tags), assignTagStatement('bookmark', [bookmarkId], tags)]),
        { sql: "UPDATE submissions SET status = 'approved' WHERE id = ? AND status = 'pending'", params: [id] },
        recordEarnedLevel('(SELECT submitter_id FROM submissions WHERE id = ?)', [id]),
        { sql: 'DELETE FROM operation_guards WHERE id = ?', params: [guard] },
      ])
    } catch (error) {
      if (error instanceof Error && error.message.includes('AUDIT_REVERT_CONFLICT')) throw new ApiError('投稿已经处理过了或审核权限有变，请刷新审核列表', 409)
      if (error instanceof Error && error.message.includes('FOREIGN KEY constraint')) throw new ApiError('选择的文件夹已发生变化，请重新选择后保存', 409)
      throw error
    }
    return c.json({ bookmark: await findBookmark(bookmarkId) })
  })

  app.post('/api/submissions/:id/reject', async c => {
    const id = c.req.param('id')!
    const scope = reviewerScope(c)
    const reviewer = c.get('user')!
    const submission = await pendingSubmission(id, scope)
    const body = await readBody(c, { allowEmpty: true })
    if (Object.keys(body).some(key => key !== 'reason')) throw new ApiError('拒绝投稿字段格式不正确')
    const reason = stringField(body.reason, '拒绝理由', 500, submission.createdBy !== null)
    const result = await db.get<{ id: string }>(`UPDATE submissions SET status = 'rejected',rejection_reason = ?
      WHERE id = ? AND status = 'pending' AND ${submissionReviewScope}
      AND (? OR (SELECT COALESCE(MAX(rowid),0) FROM account_admin_events) = ?) RETURNING id`,
    [reason || null, id, ...scope, Number(reviewer.isOwner), c.get('accountRevision')])
    if (!result) throw new ApiError('投稿已经处理过了或审核权限有变，请刷新审核列表', 409)
    return c.json({ ok: true })
  })

  app.all('/api/*', c => c.json({ error: '找不到这个接口' }, 404))
  app.notFound(c => c.json({ error: '找不到这个接口' }, 404))
  app.onError((error, c) => {
    c.header('Cache-Control', 'no-store')
    if (error instanceof RateLimitError) c.header('Retry-After', String(error.retryAfter))
    if (error instanceof ApiError) return c.json({ error: error.message }, error.status)
    if (error.message.includes('UNIQUE constraint failed')) return c.json({ error: '这条记录已经存在，请刷新后重试' }, 409)
    console.error('[bookmark-s] API error:', error)
    return c.json({ error: '服务暂时出了点问题，请稍后重试' }, 500)
  })
  return app
}
