import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { createApp } from './app.js'
import { createSqliteDatabase } from './sqlite.js'
import { levelLimits, defaultBookmarkTagLimit, type LevelProgress } from '../shared/user-levels.js'
import { unlimitedQuotaPermission } from '../shared/permissions.js'

const config = {
  adminUsername: 'admin',
  adminPassword: 'bookmark-s-demo',
  sessionSecret: 'user-level-test-secret-at-least-32-characters',
}
const password = 'a-test-member-password'

test('approved sites and other users’ likes promote accounts and unlock atomic quotas', async t => {
  const db = createSqliteDatabase(':memory:')
  t.after(() => db.close())
  let app = createApp(db, config)
  const request = (path: string, method = 'GET', body?: object, cookie?: string) => app.request('http://localhost/api' + path, {
    method,
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
  })
  async function login(username: string, suppliedPassword = password) {
    const result = await request('/auth/login', 'POST', { username, password: suppliedPassword })
    assert.equal(result.status, 200)
    return result.headers.get('set-cookie')!.split(';')[0]
  }
  const owner = await login('admin', config.adminPassword)
  for (const username of ['author', 'reviewer-one', 'reviewer-two']) {
    assert.equal((await request('/users', 'POST', { username, password }, owner)).status, 201)
  }
  const author = await login('author')
  const voters = [owner, await login('reviewer-one'), await login('reviewer-two')]
  assert.equal((await request('/user-groups/group-level-1', 'PATCH', { permissions: ['add_bookmarks', 'submit_bookmarks'] }, owner)).status, 200)
  assert.equal((await request('/user-groups/group-level-2', 'PATCH', { permissions: ['pin_category_bookmarks', 'submit_bookmarks'] }, owner)).status, 200)
  assert.equal((await request('/user-groups/group-level-3', 'PATCH', { permissions: [unlimitedQuotaPermission] }, owner)).status, 400)
  assert.equal((await request('/users', 'POST', { username: 'direct-level', password, groupIds: ['group-level-3'] }, owner)).status, 403)
  async function checkGroups(level: number, canAdd = false, canPin = false) {
    const { user } = await (await request('/bootstrap', 'GET', undefined, author)).json()
    assert.deepEqual(user.groups.map((group: { id: string }) => group.id), [`group-level-${level}`])
    assert.equal(user.canAddBookmarks, canAdd)
    assert.equal(user.canPinCategoryBookmarks, canPin)
    const directory = await (await request(`/users/directory?group=group-level-${level}&q=author`, 'GET', undefined, owner)).json()
    assert.equal(directory.total, 1)
    assert.equal(directory.groups.find((group: { level?: number }) => group.level === level).assignable, false)
  }
  const progress = async (): Promise<LevelProgress> => (await request('/me/level', 'GET', undefined, author)).json()
  const comment = (bookmarkId: string, body: string) => request(`/bookmarks/${bookmarkId}/comments`, 'POST', { body }, author)
  const commentsPath = '/bookmarks/github/comments'
  assert.equal((await request('/me/level')).status, 401)
  const quotasByLevel = [
    ...levelLimits.map(limits => ({ ...limits, bookmarks: null, tags: defaultBookmarkTagLimit })),
    { bookmarks: null, comments: null, favorites: null, tags: null },
  ]
  const permissionsByLevel = [
    ['submit_bookmarks'], ['add_bookmarks', 'submit_bookmarks'], ['submit_bookmarks', 'pin_category_bookmarks'], ['submit_bookmarks'], ['submit_bookmarks'],
  ]
  assert.deepEqual(await progress(), { level: 0, approvedSites: 0, commentLikes: 0, favoriteCount: 0, publishedBookmarks: 0, quotasByLevel, permissionsByLevel })
  await checkGroups(0)
  const competing = await Promise.all([comment('github', 'First comment'), comment('github', 'Another comment')])
  assert.deepEqual(competing.map(result => result.status).sort(), [201, 409])
  const oldest = await competing.find(result => result.status === 201)!.json()
  const quota = async () => (await (await request(commentsPath, 'GET', undefined, author)).json()).commentQuota
  assert.deepEqual(await quota(), { used: 1, limit: 1 })

  const bookmarks = await db.all<{ id: string }>('SELECT id FROM bookmarks ORDER BY id LIMIT 11')
  const favorite = (bookmarkId: string, method = 'PUT') => request('/me/favorites/' + bookmarkId, method, undefined, author)
  for (const item of bookmarks.slice(0, 9)) assert.equal((await favorite(item.id)).status, 200)
  const candidates = await Promise.all(bookmarks.slice(9).map(item => favorite(item.id)))
  assert.deepEqual(candidates.map(result => result.status).sort(), [200, 409])
  assert.equal((await favorite(bookmarks[0].id)).status, 200)
  assert.equal((await progress()).favoriteCount, 10)
  assert.equal((await favorite(bookmarks[0].id, 'DELETE')).status, 200)
  assert.equal((await progress()).favoriteCount, 9)

  async function approveSite(index: number, cookie?: string) {
    const submissionResult = await request('/submissions', 'POST', {
      title: 'Recommended site ' + index, url: 'https://level-sites.example/' + index, categoryId: 'development',
    }, cookie)
    assert.equal(submissionResult.status, 201)
    const { submission } = await submissionResult.json()
    const approval = await request(`/submissions/${submission.id}/approve`, 'POST', undefined, owner)
    assert.equal(approval.status, 200)
  }
  await approveSite(0)
  assert.equal((await progress()).approvedSites, 0)
  await approveSite(1, author)
  await approveSite(2, author)
  assert.equal((await progress()).level, 0)
  await approveSite(3, author)
  assert.equal((await progress()).level, 1)
  await checkGroups(1, true)
  assert.deepEqual(await quota(), { used: 1, limit: 2 })
  for (const item of bookmarks) assert.equal((await favorite(item.id)).status, 200)
  assert.equal((await progress()).favoriteCount, 11)
  const secondComment = await comment('github', 'Second comment after reaching level one')
  assert.equal(secondComment.status, 201)
  const second = await secondComment.json()
  const like = (bookmarkId: string, commentId: string, cookie: string, method = 'PUT') =>
    request(`/bookmarks/${bookmarkId}/comments/${commentId}/like`, method, undefined, cookie)
  assert.equal((await like('github', oldest.id, author)).status, 200)
  assert.equal((await progress()).commentLikes, 0)
  for (const cookie of voters.slice(0, 2)) assert.equal((await like('github', oldest.id, cookie)).status, 200)
  assert.equal((await like('github', oldest.id, voters[0])).status, 200)
  assert.equal((await progress()).commentLikes, 2)
  assert.equal((await progress()).level, 1)
  assert.equal((await like('github', oldest.id, voters[2])).status, 200)
  assert.equal((await progress()).level, 2)
  await checkGroups(2, false, true)
  assert.equal((await like('github', oldest.id, voters[2], 'DELETE')).status, 200)
  assert.equal((await progress()).commentLikes, 2)
  assert.equal((await progress()).level, 2)
  assert.equal((await like('github', oldest.id, voters[2])).status, 200)
  assert.deepEqual(await quota(), { used: 2, limit: 3 })

  const elsewhere = await (await comment('notion', 'A comment on another bookmark')).json()
  const third = await (await comment('github', 'Third comment')).json()
  for (const [bookmarkId, id] of [['github', second.id], ['notion', elsewhere.id], ['github', third.id]]) {
    for (const cookie of voters) assert.equal((await like(bookmarkId, id, cookie)).status, 200)
  }
  assert.equal((await progress()).commentLikes, 12)
  assert.equal((await progress()).level, 2)
  assert.equal((await comment('github', 'A fourth comment is not available yet')).status, 409)
  for (let index = 4; index <= 10; index++) {
    if (index === 6) app = createApp(db, config) // Keep the production hourly submission limit in place.
    await approveSite(index, author)
  }
  assert.deepEqual(await progress(), { level: 3, approvedSites: 10, commentLikes: 12, favoriteCount: 11, publishedBookmarks: 0, quotasByLevel, permissionsByLevel })
  await checkGroups(3)
  const upgrades = await db.all<{ target: string }>("SELECT target_name AS target FROM account_admin_events WHERE action = 'level_upgrade' ORDER BY rowid")
  assert.deepEqual(upgrades.map(event => event.target), ['author → 1 级', 'author → 2 级', 'author → 3 级'])
  assert.equal((await comment('github', 'Fourth comment')).status, 201)
  assert.deepEqual(await quota(), { used: 4, limit: 4 })
  assert.equal((await comment('github', 'A fifth won’t fit')).status, 409)
  assert.equal((await request(`${commentsPath}/${oldest.id}`, 'DELETE', undefined, author)).status, 200)
  assert.equal((await progress()).level, 3)
  assert.equal((await progress()).commentLikes, 9)
  assert.equal((await comment('github', 'The freed slot can be used again')).status, 201)
})

test('favorite quotas at levels one through three cap saves, while the owner can save beyond ten thousand', async t => {
  const db = createSqliteDatabase(':memory:')
  t.after(() => db.close())
  const app = createApp(db, config)
  const login = await app.request('http://localhost/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: config.adminUsername, password: config.adminPassword }),
  })
  assert.equal(login.status, 200)
  const owner = login.headers.get('set-cookie')!.split(';')[0]
  const created = await app.request('http://localhost/api/users', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: owner },
    body: JSON.stringify({ username: 'collector', password }),
  })
  assert.equal(created.status, 201)
  const { user } = await created.json()
  const memberLogin = await app.request('http://localhost/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'collector', password }),
  })
  assert.equal(memberLogin.status, 200)
  const cookie = memberLogin.headers.get('set-cookie')!.split(';')[0]
  await db.run(`WITH RECURSIVE entries(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM entries WHERE n < 10001)
    INSERT INTO bookmarks (id,title,url,category_id)
    SELECT printf('quota-%05d',n),'Quota fixture','https://example.com/quota/' || n,'development' FROM entries`)
  const bookmarkId = (index: number) => 'quota-' + String(index).padStart(5, '0')
  const save = (index: number, session = cookie) => app.request('http://localhost/api/me/favorites/' + bookmarkId(index), {
    method: 'PUT', headers: { Cookie: session },
  })
  for (const [level, limit] of [[1, 100], [2, 1000], [3, 10000]]) {
    await db.batch([
      { sql: 'INSERT INTO user_levels (user_id,level) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET level = excluded.level', params: [user.id, level] },
      { sql: 'DELETE FROM user_favorites WHERE user_id = ?', params: [user.id] },
      { sql: 'INSERT INTO user_favorites (user_id,bookmark_id) SELECT ?,id FROM bookmarks WHERE id BETWEEN ? AND ?',
        params: [user.id, bookmarkId(1), bookmarkId(limit - 1)] },
    ])
    assert.equal((await save(limit)).status, 200)
    assert.equal((await save(limit + 1)).status, 409)
    assert.equal((await save(1)).status, 200)
  }
  await db.run("INSERT INTO user_favorites (user_id,bookmark_id) SELECT 'owner',bookmark_id FROM user_favorites WHERE user_id = ?", [user.id])
  assert.equal((await save(10001, owner)).status, 200)
  assert.equal((await (await app.request('http://localhost/api/me/level', { headers: { Cookie: owner } })).json()).level, 4)
})

test('level four follows group permissions and its permission is hidden outside the authorized scope', async t => {
  const db = createSqliteDatabase(':memory:')
  t.after(() => db.close())
  const app = createApp(db, config)
  const call = (path: string, method: string, cookie?: string, data?: object) =>
    app.request('http://localhost/api' + path, {
      method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}) },
      body: data && JSON.stringify(data),
    })
  async function login(username: string, suppliedPassword = password) {
    const response = await call('/auth/login', 'POST', undefined, { username, password: suppliedPassword })
    assert.equal(response.status, 200)
    return response.headers.get('set-cookie')!.split(';')[0]
  }
  const owner = await login(config.adminUsername, config.adminPassword)
  async function group(name: string, permissions: string[]) {
    const response = await call('/user-groups', 'POST', owner, { name, permissions })
    assert.equal(response.status, 201)
    return (await response.json()).group
  }
  const editors = await group('Collection collaborators', [unlimitedQuotaPermission, 'manage_groups'])
  const managers = await group('Account support', ['manage_users', 'manage_groups'])
  const users = [
    { username: 'editor', groupIds: [editors.id] },
    { username: 'manager', groupIds: [managers.id] },
    { username: 'administrator', groupIds: ['group-admin'] },
  ]
  for (const user of users) assert.equal((await call('/users', 'POST', owner, { ...user, password })).status, 201)
  const editor = await login('editor')
  const manager = await login('manager')
  const administrator = await login('administrator')
  const level = async (cookie: string) => (await (await call('/me/level', 'GET', cookie)).json()).level
  assert.equal(await level(owner), 4)
  assert.equal(await level(administrator), 4)
  assert.equal(await level(editor), 4)
  assert.equal(await level(manager), 0)
  for (const path of ['/bootstrap', '/users', '/users/directory', '/user-groups']) {
    const response = await call(path, 'GET', manager)
    assert.equal(response.status, 200)
    const payload = await response.text()
    assert.ok(!payload.includes(unlimitedQuotaPermission))
    assert.ok(!payload.includes('group-level-4'))
  }
  assert.equal((await call('/users/directory?group=group-level-4', 'GET', manager)).status, 404)
  const directory = await (await call('/users/directory?group=group-level-4', 'GET', owner)).json()
  assert.deepEqual(directory.users.map((user: { username: string }) => user.username), ['admin', 'administrator', 'editor'])
  assert.equal(directory.groups.find((entry: { id: string }) => entry.id === 'group-level-4').memberCount, 3)
  const fourthLevel = '/user-groups/group-level-4'
  const editableLevelFour = async (cookie: string) => {
    const { groups } = await (await call('/user-groups', 'GET', cookie)).json()
    return groups.find((entry: { id: string }) => entry.id === 'group-level-4').manageable
  }
  assert.equal(await editableLevelFour(owner), true)
  assert.equal(await editableLevelFour(administrator), true)
  assert.equal(await editableLevelFour(editor), false)
  for (const delegate of [manager, editor]) {
    assert.equal((await call(fourthLevel, 'PATCH', delegate, { permissions: [] })).status, 403)
  }
  const change = await call(fourthLevel, 'PATCH', owner, { permissions: ['edit_bookmark_title'] })
  assert.equal(change.status, 200)
  assert.deepEqual((await change.json()).group.permissions, ['edit_bookmark_title', unlimitedQuotaPermission])
  const progress: LevelProgress = await (await call('/me/level', 'GET', editor)).json()
  assert.deepEqual(progress.permissionsByLevel?.[4], ['edit_bookmark_title'])
  assert.deepEqual(progress.quotasByLevel?.[4], { bookmarks: null, comments: null, favorites: null, tags: null })
  assert.equal((await call('/bookmarks/github', 'PATCH', editor, { title: 'Updated by a level-four member' })).status, 200)
  const cleared = await call(fourthLevel, 'PATCH', administrator, { permissions: [] })
  assert.equal(cleared.status, 200)
  assert.deepEqual((await cleared.json()).group.permissions, [unlimitedQuotaPermission])
  assert.equal((await call('/bookmarks/github', 'PATCH', editor, { title: 'Permission removed' })).status, 403)
  assert.equal(await level(editor), 4)
  const groupList = await (await call('/user-groups', 'GET', manager)).json()
  assert.equal(groupList.groups.find((entry: { id: string }) => entry.id === editors.id).manageable, false)
  assert.equal((await call('/user-groups', 'POST', manager, { name: 'Forbidden grant', permissions: [unlimitedQuotaPermission] })).status, 403)
  assert.equal((await call('/user-groups/' + editors.id, 'PATCH', manager, { permissions: [] })).status, 403)

  const commentPath = '/bookmarks/github/comments'
  for (let i = 0; i < 5; i++) assert.equal((await call(commentPath, 'POST', editor, { body: 'Comment ' + i })).status, 201)
  const quota = async () => (await (await call(commentPath, 'GET', editor)).json()).commentQuota
  assert.deepEqual(await quota(), { used: 5, limit: null })
  const bookmarks = await db.all<{ id: string }>('SELECT id FROM bookmarks ORDER BY id LIMIT 12')
  for (const { id } of bookmarks.slice(0, 11)) assert.equal((await call('/me/favorites/' + id, 'PUT', editor)).status, 200)
  assert.equal((await call('/user-groups/' + editors.id, 'PATCH', owner, { permissions: [] })).status, 200)
  assert.equal(await level(editor), 0)
  assert.equal((await (await call('/bootstrap', 'GET', editor)).json()).user.groups.find((group: { level?: number }) => group.level !== undefined).level, 0)
  assert.deepEqual(await quota(), { used: 5, limit: 1 })
  assert.equal((await call(commentPath, 'POST', editor, { body: 'Quota re-enabled' })).status, 409)
  assert.equal((await call('/me/favorites/' + bookmarks[11].id, 'PUT', editor)).status, 409)
})

test('upgrading links historical approvals to the original account and records earned levels', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const migrations = new URL('../migrations/', import.meta.url)
  const upgrade = '0017_user_levels.sql'
  for (const name of readdirSync(migrations).filter(name => name.endsWith('.sql') && name < upgrade).sort()) {
    db.exec(readFileSync(new URL(name, migrations), 'utf8'))
  }
  db.exec(`INSERT INTO users (id,username,username_key,password_hash,created_at)
    VALUES ('current-reader','reader','reader','fixture','2025-01-02T00:00:00.000Z');
    INSERT INTO submissions (id,title,url,category_id,created_by,status,created_at) VALUES
      ('past-account','Older approval','https://example.com/old','development','reader','approved','2025-01-01T00:00:00.000Z'),
      ('current-one','Current approval 1','https://example.com/1','development','reader','approved','2025-01-02T00:00:00.000Z'),
      ('current-two','Current approval 2','https://example.com/2','development','reader','approved','2025-01-03T00:00:00.000Z'),
      ('current-three','Current approval 3','https://example.com/3','development','reader','approved','2025-01-03T00:00:00.000Z')`)
  db.exec(readFileSync(new URL(upgrade, migrations), 'utf8'))
  assert.equal(db.prepare("SELECT submitter_id FROM submissions WHERE id = 'past-account'").get()?.submitter_id, null)
  assert.equal(db.prepare("SELECT approved_sites FROM user_level_progress WHERE user_id = 'current-reader'").get()?.approved_sites, 3)
  assert.equal(db.prepare("SELECT level FROM user_levels WHERE user_id = 'current-reader'").get()?.level, 1)
  const levelGroups = '0021_level_groups.sql'
  for (const name of readdirSync(migrations).filter(name => name.endsWith('.sql') && name > upgrade && name < levelGroups).sort()) {
    db.exec(readFileSync(new URL(name, migrations), 'utf8'))
  }
  db.exec(`DELETE FROM user_levels;
    INSERT INTO user_groups (id,name) VALUES ('custom-level-name','1 级');
    INSERT INTO user_group_members (user_id,group_id) VALUES ('current-reader','custom-level-name');`)
  db.exec(readFileSync(new URL(levelGroups, migrations), 'utf8'))
  assert.deepEqual(db.prepare("SELECT group_id FROM effective_user_group_members WHERE user_id = 'current-reader' ORDER BY group_id").all().map(row => row.group_id), ['custom-level-name', 'group-level-1'])
  db.exec(`PRAGMA foreign_keys = ON;
    UPDATE user_groups SET permissions = '["add_bookmarks"]' WHERE id = 'group-user';
    INSERT INTO user_group_members (user_id,group_id) VALUES ('current-reader','group-user');
    UPDATE user_groups SET permissions = '["pin_category_bookmarks"]' WHERE id = 'group-level-1';`)
  db.exec(readFileSync(new URL('0022_remove_regular_group.sql', migrations), 'utf8'))
  assert.equal(db.prepare("SELECT id FROM user_groups WHERE id = 'group-user'").get(), undefined)
  assert.deepEqual(db.prepare("SELECT group_id FROM effective_user_group_members WHERE user_id = 'current-reader' ORDER BY group_id").all().map(row => row.group_id), ['custom-level-name', 'group-level-1'])
  assert.equal(db.prepare("SELECT permissions FROM user_groups WHERE id = 'group-level-1'").get()?.permissions, '["pin_category_bookmarks"]')
})
