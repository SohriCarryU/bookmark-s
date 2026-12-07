import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createApp } from './app.js'
import { createSqliteDatabase } from './sqlite.js'
import type { Database } from './db.js'

const config = { adminUsername: 'admin', adminPassword: 'bookmark-s-demo', sessionSecret: 'accounts-test-secret-at-least-32-characters', secureCookies: false }
const password = 'a-strong-user-password'
const input = { title: 'Member resource', url: 'https://member.example', categoryId: 'explore' }
function setup(wrapDatabase?: (db: Database) => Database, filename = ':memory:') {
  const db = createSqliteDatabase(filename)
  const app = createApp(wrapDatabase ? wrapDatabase(db) : db, config)
  const request = (path: string, method = 'GET', body?: unknown, cookie?: string) => app.request(`http://localhost${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(cookie ? { Cookie: cookie } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const login = async (username = config.adminUsername, suppliedPassword = config.adminPassword) => {
    const response = await request('/api/auth/login', 'POST', { username, password: suppliedPassword })
    assert.equal(response.status, 200)
    return response.headers.get('set-cookie')!.split(';')[0]
  }
  const createUser = async (owner: string, username = 'reader', extras: Record<string, unknown> = {}) => {
    const response = await request('/api/users', 'POST', { username, password, ...extras }, owner)
    assert.equal(response.status, 201)
    return (await response.json()).user
  }
  return { db, request, login, createUser }
}

async function setGroupPermissions(db: Database, permissions: string[]) {
  await db.run("UPDATE user_groups SET permissions = ? WHERE id = 'group-level-0'", [JSON.stringify(permissions)])
}

test('admin manages accounts with salted hashes, validated names, and an immutable environment owner', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  assert.equal((await request('/api/users')).status, 401)
  const owner = await login()
  const users = await (await request('/api/users', 'GET', undefined, owner)).json()
  assert.deepEqual(users.users, [{ id: 'owner', username: 'admin', role: 'admin', canAddBookmarks: true, canPinBookmarks: true, canPinCategoryBookmarks: true, canPinAllBookmarks: true, isOwner: true }])
  for (const changes of [{ role: 'user' }, { canAddBookmarks: false }, { password: 'another-valid-password' }]) {
    assert.equal((await request('/api/users/owner', 'PATCH', changes, owner)).status, 403)
  }
  const reader = await createUser(owner)
  assert.equal(reader.role, 'user')
  assert.equal(reader.canAddBookmarks, false)
  const writer = await createUser(owner, 'writer')
  const stored = await db.all<{ password_hash: string }>('SELECT password_hash FROM users ORDER BY username')
  assert.equal(stored.length, 2)
  assert.ok(stored.every(row => row.password_hash.startsWith('pbkdf2-sha256$100000$') && !row.password_hash.includes(password)))
  assert.notEqual(stored[0].password_hash, stored[1].password_hash)
  const listed = await (await request('/api/users', 'GET', undefined, owner)).json()
  assert.ok(listed.users.every((user: object) => !('passwordHash' in user) && !('password_hash' in user)))
  assert.equal((await request('/api/users', 'POST', { username: 'ＲＥＡＤＥＲ', password }, owner)).status, 409)
  assert.equal((await request('/api/users', 'POST', { username: 'ADMIN', password }, owner)).status, 409)
  for (const username of ['bad name', '@admin', 'line\nbreak', 'x'.repeat(41)]) {
    assert.equal((await request('/api/users', 'POST', { username, password }, owner)).status, 400)
  }
  assert.equal((await request('/api/users', 'POST', { username: 'short', password: '123456789' }, owner)).status, 400)
  assert.equal((await request('/api/users', 'POST', { username: 'invalid', password, role: 'guest' }, owner)).status, 400)
  assert.equal((await request('/api/users', 'POST', { username: 'invalid', password, canAddBookmarks: 'true' }, owner)).status, 400)
  assert.equal((await request(`/api/users/${writer.id}`, 'PATCH', { username: 'renamed' }, owner)).status, 400)
  assert.equal((await request('/api/auth/login', 'POST', { username: 'reader', password: 'wrong' })).status, 401)
  assert.equal((await request('/api/auth/login', 'POST', { username: 'unknown', password })).status, 401)
  const cookie = await login('READER', password)
  assert.deepEqual((await (await request('/api/bootstrap', 'GET', undefined, cookie)).json()).user, reader)
})

test('user-group permissions take effect immediately and never grant management or author spoofing', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  const reader = await createUser(owner)
  const cookie = await login(reader.username, password)
  assert.equal((await request('/api/bookmarks', 'POST', input)).status, 401)
  assert.equal((await request('/api/bookmarks', 'POST', input, cookie)).status, 403)
  await setGroupPermissions(db, ['add_bookmarks'])
  const added = await request('/api/bookmarks', 'POST', { ...input, createdBy: 'admin', role: 'admin', pinned: true }, cookie)
  assert.equal(added.status, 201)
  const { bookmark } = await added.json()
  assert.equal(bookmark.createdBy, 'reader')
  assert.equal(bookmark.pinned, false)
  for (const [path, method, body] of [
    [`/api/bookmarks/${bookmark.id}`, 'PATCH', { pinned: true }],
    [`/api/bookmarks/${bookmark.id}`, 'DELETE', undefined],
    ['/api/bookmarks/batch-tags', 'POST', { bookmarkIds: [bookmark.id], mode: 'add', tags: ['owned'] }],
    ['/api/categories', 'POST', { name: 'owned' }],
    ['/api/tags', 'POST', { name: 'owned' }],
    ['/api/tags/tag-example-1', 'PATCH', { name: 'owned' }],
    ['/api/tags/tag-example-1', 'DELETE', undefined],
    ['/api/submissions', 'GET', undefined],
    ['/api/submissions/missing/approve', 'POST', undefined],
    ['/api/submissions/missing/reject', 'POST', undefined],
    ['/api/users', 'GET', undefined],
    ['/api/users', 'POST', { username: 'injected', password, role: 'admin' }],
    [`/api/users/${reader.id}`, 'PATCH', { role: 'admin' }],
    ['/api/settings', 'GET', undefined],
    ['/api/settings', 'PATCH', { siteMode: 'private' }],
  ] as const) assert.equal((await request(path, method, body, cookie)).status, 403, `${method} ${path}`)
  await setGroupPermissions(db, [])
  assert.equal((await request('/api/bookmarks', 'POST', { ...input, url: 'https://revoked.example' }, cookie)).status, 403)
  assert.equal((await (await request('/api/bootstrap', 'GET', undefined, cookie)).json()).user.canAddBookmarks, false)
  assert.equal((await request(`/api/bookmarks/${bookmark.id}`, 'PATCH', { createdBy: 'forged' }, owner)).status, 400)
  assert.equal((await (await request(`/api/bookmarks/${bookmark.id}`, 'PATCH', { title: 'Edited by admin' }, owner)).json()).bookmark.createdBy, 'reader')
})

test('promotion and demotion change existing sessions immediately and admins always can add', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  const reader = await createUser(owner)
  const cookie = await login(reader.username, password)
  const promoted = await request(`/api/users/${reader.id}`, 'PATCH', { role: 'admin' }, owner)
  assert.equal((await promoted.json()).user.canAddBookmarks, true)
  assert.equal((await request('/api/settings', 'PATCH', { siteMode: 'private' }, cookie)).status, 200)
  assert.equal((await request(`/api/users/${reader.id}`, 'PATCH', { role: 'user' }, owner)).status, 200)
  assert.equal((await request('/api/settings', 'GET', undefined, cookie)).status, 403)
  assert.equal((await request('/api/bookmarks', 'POST', input, cookie)).status, 403)
  const admin = await createUser(owner, 'second-admin', { role: 'admin' })
  assert.equal(admin.canAddBookmarks, true)
  assert.equal(admin.canPinBookmarks, true)
})

test('user-group permissions apply to existing sessions and ignore old per-user grants', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  const first = await createUser(owner, 'first')
  const second = await createUser(owner, 'second')
  const cookies = [await login(first.username, password), await login(second.username, password)]
  // Old installations may still contain individual grants; these must not affect capabilities.
  await db.run('UPDATE users SET can_add_bookmarks = 1 WHERE id = ?', [first.id])
  const defaults = { siteMode: 'public', cacheSiteIcons: true, registrationDisabled: true }
  assert.deepEqual(await (await request('/api/settings', 'GET', undefined, owner)).json(), defaults)
  for (const permissions of [[], ['add_bookmarks'], ['pin_category_bookmarks'], ['pin_all_bookmarks'], ['add_bookmarks', 'pin_category_bookmarks', 'pin_all_bookmarks'], []]) {
    await setGroupPermissions(db, permissions)
    const allowUserAddBookmarks = permissions.includes('add_bookmarks')
    const allowUserPinCategoryBookmarks = permissions.includes('pin_category_bookmarks')
    const allowUserPinAllBookmarks = permissions.includes('pin_all_bookmarks')
    for (const [index, cookie] of cookies.entries()) {
      const state = await (await request('/api/bootstrap', 'GET', undefined, cookie)).json()
      assert.equal(state.user.canAddBookmarks, allowUserAddBookmarks)
      assert.equal(state.user.canPinCategoryBookmarks, allowUserPinCategoryBookmarks)
      assert.equal(state.user.canPinAllBookmarks, allowUserPinAllBookmarks)
      assert.equal(state.user.canPinBookmarks, allowUserPinCategoryBookmarks || allowUserPinAllBookmarks)
      const added = await request('/api/bookmarks', 'POST', { ...input, url: `https://matrix-${index}-${allowUserAddBookmarks}-${allowUserPinCategoryBookmarks}-${allowUserPinAllBookmarks}.example` }, cookie)
      assert.equal(added.status, allowUserAddBookmarks ? 201 : 403)
      assert.equal((await request('/api/bookmarks/github', 'PATCH', { pinned: false }, cookie)).status, allowUserPinAllBookmarks ? 200 : 403)
      assert.equal((await request('/api/bookmarks/github', 'PATCH', { categoryId: 'development', pinned: true }, cookie)).status, allowUserPinCategoryBookmarks ? 200 : 403)
    }
    const listed = await (await request('/api/users', 'GET', undefined, owner)).json()
    assert.ok(listed.users.filter((user: { role: string }) => user.role === 'user').every((user: { canAddBookmarks: boolean; canPinCategoryBookmarks: boolean; canPinAllBookmarks: boolean }) => user.canAddBookmarks === allowUserAddBookmarks && user.canPinCategoryBookmarks === allowUserPinCategoryBookmarks && user.canPinAllBookmarks === allowUserPinAllBookmarks))
    const ownerState = await (await request('/api/bootstrap', 'GET', undefined, owner)).json()
    assert.equal(ownerState.user.canAddBookmarks, true)
    assert.equal(ownerState.user.canPinBookmarks, true)
  }
  assert.equal((await request('/api/bookmarks', 'POST', { ...input, url: 'https://owner-can-add.example' }, owner)).status, 201)
  assert.equal((await request('/api/bookmarks/github', 'PATCH', { pinned: true }, owner)).status, 200)
  assert.equal((await request('/api/users', 'POST', { username: 'old-grant', password, canAddBookmarks: true }, owner)).status, 400)
  assert.equal((await request(`/api/users/${first.id}`, 'PATCH', { canAddBookmarks: true }, owner)).status, 400)
})

test('settings partially update atomically and pin-only users cannot change any other bookmark field', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  await setGroupPermissions(db, ['pin_category_bookmarks'])
  const reader = await createUser(owner)
  assert.equal(reader.canPinBookmarks, true)
  assert.equal(reader.canPinCategoryBookmarks, true)
  assert.equal(reader.canPinAllBookmarks, false)
  assert.equal(reader.canAddBookmarks, false)
  const cookie = await login(reader.username, password)
  const settings = { siteMode: 'public', cacheSiteIcons: true, registrationDisabled: true }
  assert.deepEqual(await (await request('/api/settings', 'GET', undefined, owner)).json(), settings)
  for (const changes of [{}, { unknown: true }, { allowUserAddBookmarks: 'true' }, { allowUserPinCategoryBookmarks: 1 }, { allowUserPinAllBookmarks: 'no' }, { siteMode: 'invalid' }, { allowUserPinCategoryBookmarks: false, cacheSiteIcons: null }]) {
    assert.equal((await request('/api/settings', 'PATCH', changes, owner)).status, 400)
    assert.deepEqual(await (await request('/api/settings', 'GET', undefined, owner)).json(), settings)
  }
  const before = await db.get('SELECT * FROM bookmarks WHERE id = ?', ['github'])
  for (const changes of [{ title: 'forged' }, { pinned: false, title: 'forged' }, { pinned: false, createdBy: 'forged' }, { pinned: false, tags: [] }, { pinned: false, url: 'https://forged.example' }, { pinned: false, clicks: 99999 }]) {
    assert.equal((await request('/api/bookmarks/github', 'PATCH', changes, cookie)).status, 403)
    assert.deepEqual(await db.get('SELECT * FROM bookmarks WHERE id = ?', ['github']), before)
  }
  for (const pinned of [null, 'true', 1]) assert.equal((await request('/api/bookmarks/github', 'PATCH', { pinned }, cookie)).status, 403)
  const folderPin = await request('/api/bookmarks/github', 'PATCH', { categoryId: 'development', pinned: false }, cookie)
  assert.equal(folderPin.status, 200)
  assert.equal((await folderPin.json()).bookmark.pinnedCategoryIds.includes('development'), false)
  assert.equal((await (await request('/api/bookmarks/github', 'PATCH', { categoryId: 'development', pinned: true }, cookie)).json()).bookmark.pinnedCategoryIds.includes('development'), true)
  assert.equal((await request('/api/bookmarks/github', 'PATCH', { pinned: true }, cookie)).status, 403)
  assert.equal((await request('/api/bookmarks/missing', 'PATCH', { pinned: true }, cookie)).status, 403)
  assert.equal((await request('/api/bookmarks/github', 'PATCH', { pinned: true })).status, 401)
  assert.equal((await request('/api/bookmarks/github', 'DELETE', undefined, cookie)).status, 403)
  assert.equal((await request('/api/settings', 'PATCH', { cacheSiteIcons: true }, cookie)).status, 403)
})

test('server icon caching defaults on and only administrators can change it with a boolean', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  const defaults = { siteMode: 'public', cacheSiteIcons: true, registrationDisabled: true }
  assert.equal(await db.get("SELECT value FROM settings WHERE key = 'cache_site_icons'"), undefined)
  assert.equal((await (await request('/api/bootstrap')).json()).cacheSiteIcons, true)
  assert.deepEqual(await (await request('/api/settings', 'GET', undefined, owner)).json(), defaults)
  assert.equal((await request('/api/settings', 'PATCH', { cacheSiteIcons: false })).status, 401)
  const reader = await createUser(owner)
  const readerCookie = await login(reader.username, password)
  assert.equal((await request('/api/settings', 'PATCH', { cacheSiteIcons: false }, readerCookie)).status, 403)
  for (const cacheSiteIcons of [null, 0, 1, '', 'false', [], {}]) {
    const response = await request('/api/settings', 'PATCH', { cacheSiteIcons, siteMode: 'private' }, owner)
    assert.equal(response.status, 400)
    assert.equal((await response.json()).error, '图标缓存开关格式不正确')
    assert.deepEqual(await (await request('/api/settings', 'GET', undefined, owner)).json(), defaults)
  }
  assert.equal(await db.get("SELECT value FROM settings WHERE key = 'cache_site_icons'"), undefined)
  const admin = await createUser(owner, 'second-admin', { role: 'admin' })
  const adminCookie = await login(admin.username, password)
  const disabled = await request('/api/settings', 'PATCH', { cacheSiteIcons: false }, adminCookie)
  assert.equal(disabled.status, 200)
  assert.deepEqual(await disabled.json(), { ...defaults, cacheSiteIcons: false })
  for (const cookie of [undefined, readerCookie, adminCookie]) {
    assert.equal((await (await request('/api/bootstrap', 'GET', undefined, cookie)).json()).cacheSiteIcons, false)
  }
  assert.equal((await request('/api/settings', 'PATCH', { siteMode: 'private' }, adminCookie)).status, 200)
  const privateState = await (await request('/api/bootstrap')).json()
  assert.equal(privateState.canViewContent, false)
  assert.equal(privateState.cacheSiteIcons, false)
  assert.deepEqual(privateState.bookmarks, [])
})

test('server icon caching choices survive unrelated setting edits and database restarts', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'bookmark-s-icon-settings-'))
  const filename = join(directory, 'data.sqlite')
  let state = setup(undefined, filename)
  t.after(() => {
    state.db.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const owner = await state.login()
  for (const cacheSiteIcons of [false, true]) {
    assert.equal((await state.request('/api/settings', 'PATCH', { cacheSiteIcons }, owner)).status, 200)
    await setGroupPermissions(state.db, ['pin_category_bookmarks'])
    state.db.close()
    state = setup(undefined, filename)
    const stored = await state.db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'cache_site_icons'")
    assert.equal(stored?.value, cacheSiteIcons ? '1' : '0')
    const settings = await (await state.request('/api/settings', 'GET', undefined, owner)).json()
    assert.equal(settings.cacheSiteIcons, cacheSiteIcons)
    assert.equal((await (await state.request('/api/bootstrap')).json()).cacheSiteIcons, cacheSiteIcons)
  }
})

test('user search filters names and roles while deletion preserves history and immediately revokes sessions', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  const alice = await createUser(owner, 'Alice')
  const secondAdmin = await createUser(owner, 'alice-admin', { role: 'admin' })
  await createUser(owner, 'Bob')
  const cookie = await login(alice.username, password)
  const adminCookie = await login(secondAdmin.username, password)
  const search = async (query: string) => (await (await request(`/api/users?${query}`, 'GET', undefined, owner)).json()).users
  assert.deepEqual((await search('q=ALICE')).map((user: { username: string }) => user.username).sort(), ['Alice', 'alice-admin'])
  assert.deepEqual((await search('q=Alice&role=user')).map((user: { id: string }) => user.id), [alice.id])
  assert.deepEqual((await search('q=ＡＬＩＣＥ&role=admin')).map((user: { id: string }) => user.id), [secondAdmin.id])
  assert.equal((await search('role=admin')).length, 2)
  assert.equal((await search('q=%25')).length, 0)
  assert.equal((await request('/api/users?role=guest', 'GET', undefined, owner)).status, 400)
  assert.equal((await request('/api/users?q=Alice', 'GET', undefined, cookie)).status, 403)
  assert.equal((await request('/api/users/owner', 'DELETE', undefined, owner)).status, 403)
  assert.equal((await request(`/api/users/${secondAdmin.id}`, 'DELETE', undefined, adminCookie)).status, 403)
  assert.equal((await request(`/api/users/${alice.id}`, 'DELETE', undefined, cookie)).status, 403)
  assert.equal((await request(`/api/users/${alice.id}`, 'DELETE')).status, 401)
  await setGroupPermissions(db, ['add_bookmarks', 'submit_bookmarks'])
  const bookmark = (await (await request('/api/bookmarks', 'POST', input, cookie)).json()).bookmark
  const submission = (await (await request('/api/submissions', 'POST', { ...input, url: 'https://alice-pending.example' }, cookie)).json()).submission
  assert.equal((await request(`/api/users/${alice.id}`, 'DELETE', undefined, owner)).status, 200)
  assert.equal((await request(`/api/users/${alice.id}`, 'DELETE', undefined, owner)).status, 404)
  assert.equal((await request('/api/auth/login', 'POST', { username: 'Alice', password })).status, 401)
  const state = await (await request('/api/bootstrap', 'GET', undefined, cookie)).json()
  assert.equal(state.user, null)
  assert.equal(state.bookmarks.find((item: { id: string }) => item.id === bookmark.id).createdBy, 'Alice')
  assert.equal((await request('/api/bookmarks', 'POST', { ...input, url: 'https://deleted-alice.example' }, cookie)).status, 401)
  const approved = await request(`/api/submissions/${submission.id}/approve`, 'POST', undefined, owner)
  assert.equal(approved.status, 200)
  assert.equal((await approved.json()).bookmark.createdBy, 'Alice')
  await request('/api/settings', 'PATCH', { siteMode: 'private' }, owner)
  assert.equal((await (await request('/api/bootstrap', 'GET', undefined, cookie)).json()).canViewContent, false)
})

test('private mode returns an empty anonymous bootstrap and blocks every content endpoint', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  const reader = await createUser(owner)
  const cookie = await login(reader.username, password)
  const publicState = await (await request('/api/bootstrap')).json()
  assert.equal(publicState.siteMode, 'public')
  assert.equal(publicState.canViewContent, true)
  const beforeClicks = publicState.bookmarks.find((item: { id: string }) => item.id === 'github').clicks
  assert.equal((await request('/api/settings', 'PATCH', { siteMode: 'secret' }, owner)).status, 400)
  assert.equal((await request('/api/settings', 'PATCH', { siteMode: 'private' }, owner)).status, 200)
  assert.deepEqual(await (await request('/api/bootstrap')).json(), {
    siteMode: 'private', cacheSiteIcons: true, registrationDisabled: true, canViewContent: false, user: null, categories: [], bookmarks: [], tags: [], favoriteBookmarkIds: [],
    stats: { totalBookmarks: 0, totalClicks: 0, totalCategories: 0 },
  })
  for (const [path, method, body] of [
    ['/api/bookmarks/github/click', 'POST', undefined],
    ['/api/bookmarks', 'POST', input],
    ['/api/submissions', 'POST', input],
    ['/api/submissions', 'GET', undefined],
    ['/api/users', 'GET', undefined],
    ['/api/settings', 'GET', undefined],
  ] as const) assert.equal((await request(path, method, body)).status, 401, path)
  assert.equal((await db.get<{ clicks: number }>('SELECT clicks FROM bookmarks WHERE id = ?', ['github']))?.clicks, beforeClicks)
  assert.equal((await db.all('SELECT id FROM submissions')).length, 0)
  assert.equal((await request('/api/health')).status, 200)
  const memberState = await (await request('/api/bootstrap', 'GET', undefined, cookie)).json()
  assert.equal(memberState.canViewContent, true)
  assert.equal(memberState.bookmarks.length, 21)
  assert.equal((await request('/api/bookmarks/github/click', 'POST', undefined, cookie)).status, 200)
  assert.equal((await request('/api/settings', 'PATCH', { siteMode: 'public' }, owner)).status, 200)
  assert.equal((await (await request('/api/bootstrap')).json()).bookmarks.length, 21)
})

test('submission review permissions are scoped by author and results go only to the submitter', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  const author = await createUser(owner)
  const member = await login(author.username, password)
  async function reviewer(username: string, permission: string) {
    const group = await request('/api/user-groups', 'POST', { name: username, permissions: [permission] }, owner)
    assert.equal(group.status, 201)
    await createUser(owner, username, { groupIds: [(await group.json()).group.id] })
    return login(username, password)
  }
  const userReviewer = await reviewer('member-reviewer', 'review_user_submissions')
  const anonymousReviewer = await reviewer('anonymous-reviewer', 'review_anonymous_submissions')
  async function submit(name: string, cookie?: string) {
    const result = await request('/api/submissions', 'POST', { ...input, title: name, url: `https://${name}.example` }, cookie)
    assert.equal(result.status, 201)
    return (await result.json()).submission.id as string
  }
  const signedId = await submit('member-submission', member)
  const approvedId = await submit('to-approve', member)
  const guestId = await submit('guest-submission')
  const review = (id: string, action: string, actor: string, body?: object) => request(`/api/submissions/${id}/${action}`, 'POST', body, actor)
  const list = async (cookie: string) => (await (await request('/api/submissions', 'GET', undefined, cookie)).json()).submissions
    .map((item: { id: string }) => item.id).sort()
  assert.deepEqual(await list(userReviewer), [signedId, approvedId].sort())
  assert.deepEqual(await list(anonymousReviewer), [guestId])
  const reviewerSubmission = await submit('reviewer-submission', userReviewer)
  const ownQueue = await (await request('/api/submissions', 'GET', undefined, userReviewer)).json()
  assert.equal(ownQueue.submissions.find((item: { id: string }) => item.id === reviewerSubmission).requiresOtherReviewer, true)
  assert.equal((await review(reviewerSubmission, 'approve', userReviewer)).status, 403)
  assert.equal((await review(approvedId, 'approve', userReviewer, { iconUrl: 'https://icons.example/review.png' })).status, 403)
  for (const action of ['approve', 'reject']) {
    assert.equal((await review(signedId, action, anonymousReviewer)).status, 404)
    assert.equal((await review(guestId, action, userReviewer)).status, 404)
    assert.equal((await review(signedId, action, member)).status, 403)
  }
  for (const reason of [undefined, '  ', 'a'.repeat(501)]) {
    assert.equal((await review(signedId, 'reject', userReviewer, { reason })).status, 400)
  }
  const decisions = await Promise.all([
    review(signedId, 'reject', userReviewer, { reason: '  链接无法打开。\n请检查后重新提交。  ' }),
    review(signedId, 'reject', userReviewer, { reason: '  链接无法打开。\n请检查后重新提交。  ' }),
  ])
  assert.deepEqual(decisions.map(result => result.status).sort(), [200, 409])
  assert.equal((await review(guestId, 'reject', anonymousReviewer)).status, 200)
  assert.equal((await review(approvedId, 'approve', userReviewer)).status, 200)
  const inbox = async (cookie: string) => (await (await request('/api/me/inbox', 'GET', undefined, cookie)).json()).messages
  assert.equal((await request('/api/me/inbox')).status, 401)
  assert.equal((await request('/api/me/inbox/read', 'POST')).status, 401)
  assert.deepEqual(await inbox(owner), [])
  assert.deepEqual(await inbox(userReviewer), [])
  assert.deepEqual(await inbox(anonymousReviewer), [])
  const messages = await inbox(member)
  assert.equal(messages.length, 2)
  assert.ok(messages.some((item: { subject: string; body: string }) => item.subject === '书签审核未通过' && item.body.includes('链接无法打开。\n请检查后重新提交。')))
  assert.ok(messages.some((item: { subject: string; body: string }) => item.subject === '书签审核通过' && item.body.includes('to-approve')))
  assert.ok(messages.every((item: { readAt: string | null }) => item.readAt === null))
  assert.deepEqual((await (await request(`/api/me/inbox?before=${messages[0].id}`, 'GET', undefined, userReviewer)).json()).messages, [])
  assert.equal((await request('/api/me/inbox/read', 'POST', undefined, userReviewer)).status, 200)
  const unread = async () => (await (await request('/api/bootstrap', 'GET', undefined, member)).json()).unreadInboxCount
  assert.equal(await unread(), 2)
  assert.equal((await request('/api/me/inbox/read', 'POST', undefined, member)).status, 200)
  assert.equal(await unread(), 0)
  const operation = await db.get<{ id: string }>("SELECT id FROM operations WHERE action = 'approve'")
  assert.equal((await request(`/api/operations/${operation!.id}/revert`, 'POST', undefined, owner)).status, 200)
  assert.ok((await inbox(member)).some((item: { subject: string }) => item.subject === '书签回到待审核'))
  assert.equal(await unread(), 1)
  assert.equal((await request(`/api/users/${author.id}`, 'DELETE', undefined, owner)).status, 200)
  assert.deepEqual(await db.all('SELECT id FROM user_inbox_messages'), [])
})

test('anonymous submissions omit the author even when logged in and respect private site access', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  const reader = await createUser(owner)
  const member = await login(reader.username, password)
  await setGroupPermissions(db, [])
  assert.equal((await request('/api/submissions', 'POST', input, member)).status, 403)
  const anonymousPath = '/api/submissions/anonymous'
  const response = await request(anonymousPath, 'POST', { ...input, createdBy: reader.username, submitter_id: reader.id }, member)
  assert.equal(response.status, 201)
  const { submission } = await response.json()
  assert.equal(submission.createdBy, null)
  const stored = await db.get<{ created_by: string | null; submitter_id: string | null }>(
    'SELECT created_by,submitter_id FROM submissions WHERE id = ?', [submission.id],
  )
  assert.deepEqual({ ...stored }, { created_by: null, submitter_id: null })
  const approval = await request(`/api/submissions/${submission.id}/approve`, 'POST', undefined, owner)
  assert.equal(approval.status, 200)
  const { bookmark } = await approval.json()
  assert.equal(bookmark.anonymousContributor, true)
  assert.equal(bookmark.createdBy, null)
  const progress = await (await request('/api/me/level', 'GET', undefined, member)).json()
  assert.equal(progress.approvedSites, 0)
  assert.deepEqual((await (await request('/api/me/inbox', 'GET', undefined, member)).json()).messages, [])

  assert.equal((await request('/api/settings', 'PATCH', { siteMode: 'private' }, owner)).status, 200)
  const privateInput = { ...input, url: 'https://private-anonymous.example' }
  assert.equal((await request(anonymousPath, 'POST', privateInput)).status, 401)
  assert.equal((await request(anonymousPath, 'POST', privateInput, member)).status, 403)
  await setGroupPermissions(db, ['submit_bookmarks'])
  const privateSubmission = await request(anonymousPath, 'POST', privateInput, member)
  assert.equal(privateSubmission.status, 201)
  assert.equal((await privateSubmission.json()).submission.createdBy, null)
})

test('recommendations bind signed-in authors and preserve them through approval without leaking pending tags', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  const reader = await createUser(owner)
  const cookie = await login(reader.username, password)
  assert.equal((await request('/api/bookmarks', 'POST', input, cookie)).status, 403)
  assert.equal((await request('/api/submissions', 'GET', undefined, cookie)).status, 403)
  const anonymous = await (await request('/api/submissions', 'POST', { ...input, url: 'https://anonymous.example', createdBy: 'forged' })).json()
  assert.equal(anonymous.submission.createdBy, null)
  const member = await (await request('/api/submissions', 'POST', { ...input, tags: ['secret pending tag'], createdBy: 'admin' }, cookie)).json()
  assert.equal(member.submission.createdBy, 'reader')
  assert.equal(member.submission.status, 'pending')
  assert.equal((await request(`/api/submissions/${member.submission.id}/approve`, 'POST', undefined, cookie)).status, 403)
  const before = await (await request('/api/bootstrap', 'GET', undefined, cookie)).json()
  assert.ok(before.bookmarks.every((bookmark: { url: string }) => bookmark.url !== input.url))
  assert.ok(before.tags.every((tag: { name: string }) => tag.name !== 'secret pending tag'))
  const approved = await (await request(`/api/submissions/${member.submission.id}/approve`, 'POST', undefined, owner)).json()
  assert.equal(approved.bookmark.createdBy, 'reader')
  const anonymousApproved = await (await request(`/api/submissions/${anonymous.submission.id}/approve`, 'POST', undefined, owner)).json()
  assert.equal(anonymousApproved.bookmark.createdBy, null)
  assert.equal((await request('/api/user-groups/group-level-0', 'PATCH', { permissions: ['add_bookmarks'] }, owner)).status, 200)
  const direct = { ...input, url: 'https://direct-only.example' }
  assert.equal((await request('/api/submissions', 'POST', direct, cookie)).status, 403)
  assert.equal((await request('/api/bookmarks', 'POST', direct, cookie)).status, 201)
  const adminAdded = await (await request('/api/bookmarks', 'POST', { ...input, url: 'https://admin.example' }, owner)).json()
  assert.equal(adminAdded.bookmark.createdBy, 'admin')
})

test('reset passwords invalidate existing cookies and only accept the new password', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  const reader = await createUser(owner, 'reader')
  await setGroupPermissions(db, ['add_bookmarks'])
  const cookie = await login(reader.username, password)
  assert.equal((await request(`/api/users/${reader.id}`, 'PATCH', { password: 'replacement-password' }, owner)).status, 200)
  assert.equal((await request('/api/bookmarks', 'POST', input, cookie)).status, 401)
  assert.equal((await (await request('/api/bootstrap', 'GET', undefined, cookie)).json()).user, null)
  assert.equal((await request('/api/auth/login', 'POST', { username: reader.username, password })).status, 401)
  const refreshed = await login(reader.username, 'replacement-password')
  assert.equal((await request('/api/bookmarks', 'POST', input, refreshed)).status, 201)
  await db.run('DELETE FROM users WHERE id = ?', [reader.id])
  assert.equal((await request('/api/bookmarks', 'POST', { ...input, url: 'https://deleted.example' }, refreshed)).status, 401)
})

test('directory filters and paginates accounts, and lifecycle actions preserve user content', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  const reader = await createUser(owner, 'Lifecycle')
  const path = `/api/users/${reader.id}`
  const firstSession = await login(reader.username, password)
  const secondSession = await login(reader.username, password)
  const state = async (query = '') => (await (await request('/api/users/directory?' + query, 'GET', undefined, owner)).json())
  const firstList = await state('q=lifecycle&group=group-level-0&status=active')
  assert.equal(firstList.total, 1)
  assert.equal(firstList.users[0].id, reader.id)
  assert.ok(firstList.users[0].createdAt)
  assert.ok(firstList.users[0].lastLoginAt)
  assert.equal(firstList.users[0].manageable, true)
  assert.equal(firstList.users[0].registrationMethod, 'admin')
  assert.equal((await state('q=lifecycle&group=group-level-0&status=active&registrationMethod=admin')).total, 1)
  assert.equal((await state('q=lifecycle&registrationMethod=linuxdo')).total, 0)
  assert.deepEqual((await state('registrationMethod=builtin')).users.map((user: { id: string }) => user.id), ['owner'])
  assert.equal((await state('registrationMethod=direct')).total, 0)
  assert.equal(firstList.users[0].passwordHash, undefined)
  assert.equal((await request('/api/users/directory?registrationMethod=invalid', 'GET', undefined, owner)).status, 400)
  assert.equal((await request('/api/users/directory?page=-1', 'GET', undefined, owner)).status, 400)
  assert.equal((await request('/api/users/directory', 'GET', undefined, firstSession)).status, 403)

  await db.run("UPDATE bookmarks SET created_by = ? WHERE id = 'github'", [reader.username])
  assert.equal((await request(path, 'PATCH', { revokeSessions: true }, owner)).status, 200)
  for (const cookie of [firstSession, secondSession]) {
    assert.equal((await (await request('/api/bootstrap', 'GET', undefined, cookie)).json()).user, null)
  }
  const currentSession = await login(reader.username, password)
  assert.equal((await request(path, 'PATCH', { status: 'suspended' }, owner)).status, 200)
  assert.equal((await (await request('/api/bootstrap', 'GET', undefined, currentSession)).json()).user, null)
  assert.equal((await request('/api/auth/login', 'POST', { username: reader.username, password })).status, 401)
  const suspended = await state('status=suspended')
  assert.equal(suspended.total, 1)
  assert.equal(suspended.summary.suspended, 1)
  assert.ok(suspended.users[0].disabledAt)
  assert.equal((await request(path, 'PATCH', { status: 'active' }, owner)).status, 200)
  assert.equal((await (await request('/api/bootstrap', 'GET', undefined, currentSession)).json()).user, null)
  await login(reader.username, password)
  assert.equal((await db.get<{ createdBy: string }>("SELECT created_by AS createdBy FROM bookmarks WHERE id = 'github'"))?.createdBy, reader.username)

  await db.run(`WITH RECURSIVE entries(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM entries WHERE n < 21)
    INSERT INTO users (id,username,username_key,password_hash)
    SELECT 'page-' || n,'page-' || n,'page-' || n,'fixture' FROM entries`)
  const firstPage = await state('q=page-')
  const secondPage = await state('q=page-&page=2')
  assert.equal(firstPage.total, 21)
  assert.equal(firstPage.users.length, 20)
  assert.equal(secondPage.users.length, 1)
  assert.equal((await state('q=page-&page=500')).page, 2)
  assert.equal(new Set([...firstPage.users, ...secondPage.users].map(user => user.id)).size, 21)

  const audit = await (await request('/api/users/activity', 'GET', undefined, owner)).json()
  assert.deepEqual(audit.events.map((event: { action: string }) => event.action), ['activate', 'suspend', 'revoke_sessions', 'create'])
  assert.ok(audit.events.every((event: { actorName: string; targetName: string }) => event.actorName === 'admin' && event.targetName === reader.username))
  assert.ok(!JSON.stringify(audit).includes(password))
})

test('delegated account and group permissions allow routine work within the actor’s scope', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  const createdGroup = await request('/api/user-groups', 'POST', {
    name: 'Account support', permissions: ['manage_users', 'manage_groups'],
  }, owner)
  assert.equal(createdGroup.status, 201)
  const { group } = await createdGroup.json()
  const staff = await createUser(owner, 'staff', { groupIds: [group.id] })
  const ownerManaged = await createUser(owner, 'protected-admin', { role: 'admin' })
  const delegated = await login(staff.username, password)
  const directory = await (await request('/api/users/directory', 'GET', undefined, delegated)).json()
  assert.equal(directory.groups.find((entry: { id: string }) => entry.id === 'group-admin').assignable, false)
  assert.equal(directory.users.find((entry: { id: string }) => entry.id === ownerManaged.id).manageable, false)
  assert.equal((await request('/api/users', 'POST', { username: 'extra-admin', password, role: 'admin' }, delegated)).status, 403)
  assert.equal((await request(`/api/users/${staff.id}`, 'PATCH', { groupIds: ['group-admin'] }, delegated)).status, 403)
  assert.equal((await request(`/api/users/${ownerManaged.id}`, 'PATCH', { password: 'replacement-password' }, delegated)).status, 403)
  assert.equal((await request(`/api/users/${ownerManaged.id}`, 'DELETE', undefined, delegated)).status, 403)
  assert.equal((await request('/api/user-groups', 'POST', { name: 'Overreach', permissions: ['manage_settings'] }, delegated)).status, 403)
  assert.equal((await request(`/api/user-groups/${group.id}`, 'PATCH', { permissions: ['manage_settings'] }, delegated)).status, 403)
  const ordinary = await createUser(delegated, 'ordinary')
  assert.equal((await request(`/api/users/${ordinary.id}`, 'PATCH', { status: 'suspended' }, delegated)).status, 200)
  assert.equal((await request('/api/user-groups', 'POST', { name: 'Basic accounts', permissions: [] }, delegated)).status, 201)
  assert.equal((await request('/api/users/activity', 'GET', undefined, await login(ownerManaged.username, password))).status, 200)
  assert.equal((await request('/api/users/activity', 'GET', undefined, undefined)).status, 401)
})

test('pending delegated writes fail when the actor loses management access', async t => {
  let target: string | undefined
  let captured!: () => void
  let resume!: () => void
  const read = new Promise<void>(resolve => { captured = resolve })
  const released = new Promise<void>(resolve => { resume = resolve })
  const { db, request, login, createUser } = setup(database => ({
    ...database,
    async get<T>(sql: string, params?: unknown[]) {
      const row = await database.get<T>(sql, params)
      if (target && params?.[0] === target && sql.startsWith('SELECT id, username, role,')) {
        target = undefined
        captured()
        await released
      }
      return row
    },
  }))
  t.after(() => { resume(); db.close() })
  const owner = await login()
  const groupResponse = await request('/api/user-groups', 'POST', { name: 'Support', permissions: ['manage_users'] }, owner)
  const { group } = await groupResponse.json()
  const staff = await createUser(owner, 'delegated', { groupIds: [group.id] })
  const ordinary = await createUser(owner, 'target')
  const delegate = await login(staff.username, password)
  assert.equal((await request('/api/user-groups', 'GET', undefined, delegate)).status, 403)
  const directory = await (await request('/api/users/directory', 'GET', undefined, delegate)).json()
  assert.equal(directory.canCreate, true)
  assert.equal(directory.groups.find((entry: { id: string }) => entry.id === 'group-level-0').assignable, false)
  target = ordinary.id
  const pending = request(`/api/users/${ordinary.id}`, 'PATCH', { status: 'suspended' }, delegate)
  await read
  assert.equal((await request(`/api/user-groups/${group.id}`, 'PATCH', { permissions: [] }, owner)).status, 200)
  resume()
  assert.equal((await pending).status, 409)
  const active = await (await request('/api/users/directory?q=target&status=active', 'GET', undefined, owner)).json()
  assert.equal(active.total, 1)
  assert.equal((await request('/api/users/activity', 'GET', undefined, delegate)).status, 403)
})

test('accounts can rely on their level alone and delegates cannot grant elevated level permissions', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  const createGroup = async (name: string, permissions: string[], isDefault = false) => {
    const response = await request('/api/user-groups', 'POST', { name, permissions, isDefault }, owner)
    assert.equal(response.status, 201)
    return (await response.json()).group
  }
  const support = await createGroup('Account support', ['manage_users'])
  const staff = await createUser(owner, 'delegate', { groupIds: [support.id] })
  await db.run('INSERT INTO user_levels (user_id,level) VALUES (?,1)', [staff.id])
  const delegate = await login(staff.username, password)
  const scopedDefault = await createGroup('Default supplement', ['pin_category_bookmarks'], true)
  const withDefault = await createUser(owner, 'with-default')
  assert.ok(withDefault.groups.some((group: { id: string }) => group.id === scopedDefault.id))
  const cleared = await request(`/api/users/${withDefault.id}`, 'PATCH', { groupIds: [] }, owner)
  assert.equal(cleared.status, 200)
  assert.deepEqual((await cleared.json()).user.groups.map((group: { id: string }) => group.id), ['group-level-0'])
  assert.equal((await request(`/api/user-groups/${scopedDefault.id}`, 'PATCH', { isDefault: false }, owner)).status, 200)
  assert.equal((await request(`/api/user-groups/${scopedDefault.id}`, 'DELETE', undefined, owner)).status, 200)
  const withLevelOnly = await createUser(delegate, 'level-only', { groupIds: [] })
  assert.deepEqual(withLevelOnly.groups.map((group: { id: string }) => group.id), ['group-level-0'])
  await setGroupPermissions(db, ['add_bookmarks'])
  assert.equal((await (await request('/api/users/directory', 'GET', undefined, delegate)).json()).canCreate, false)
  assert.equal((await request('/api/users', 'POST', { username: 'forbidden-level-grant', password, groupIds: [] }, delegate)).status, 403)
})

test('delegated site settings and database backup permissions are independent', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  for (const [username, permission] of [['site-editor', 'manage_settings'], ['backup-operator', 'manage_backups']]) {
    const created = await request('/api/user-groups', 'POST', { name: username, permissions: [permission] }, owner)
    assert.equal(created.status, 201)
    await createUser(owner, username, { groupIds: [(await created.json()).group.id] })
  }
  const editor = await login('site-editor', password)
  const operator = await login('backup-operator', password)
  assert.equal((await request('/api/settings', 'GET', undefined, editor)).status, 200)
  assert.equal((await request('/api/settings', 'GET', undefined, operator)).status, 403)
  assert.equal((await request('/api/settings', 'PATCH', { cacheSiteIcons: false }, editor)).status, 200)
  assert.equal((await request('/api/settings', 'PATCH', { registrationDisabled: false }, editor)).status, 403)
  assert.equal((await request('/api/settings/auth', 'PATCH', { initialLevelMode: 'match' }, editor)).status, 403)
  assert.equal((await request('/api/settings', 'PATCH', { siteMode: 'private' }, editor)).status, 200)
  assert.equal((await request('/api/settings', 'PATCH', { siteMode: 'public' }, editor)).status, 200)
  assert.equal((await request('/api/settings', 'PATCH', { siteMode: 'private', registrationDisabled: false }, owner)).status, 200)
  assert.equal((await request('/api/settings', 'PATCH', { siteMode: 'public' }, editor)).status, 403)
  assert.equal((await request('/api/auth/register', 'POST', { username: 'registration-closed', password })).status, 403)
  for (const service of ['s3', 'webdav']) {
    assert.equal((await request('/api/settings/' + service, 'GET', undefined, editor)).status, 403)
    assert.equal((await request('/api/settings/' + service + '/backup', 'POST', undefined, editor)).status, 403)
    assert.equal((await request('/api/settings/' + service, 'GET', undefined, operator)).status, 503)
  }
})

test('submission approval cannot finish after a delegated review permission is revoked', async t => {
  let captureApproval!: () => void
  let releaseApproval!: () => void
  const approvalCaptured = new Promise<void>(resolve => { captureApproval = resolve })
  const approvalReleased = new Promise<void>(resolve => { releaseApproval = resolve })
  const { db, request, login, createUser } = setup(database => ({
    ...database,
    async batch(statements) {
      if (statements.some(statement => statement.sql.startsWith('INSERT INTO operations') && statement.params?.[1] === 'approve')) {
        captureApproval()
        await approvalReleased
      }
      await database.batch(statements)
    },
  }))
  t.after(() => { releaseApproval(); db.close() })
  const owner = await login()
  const created = await request('/api/user-groups', 'POST', {
    name: 'Delegate reviewers', permissions: ['review_user_submissions'],
  }, owner)
  assert.equal(created.status, 201)
  const { group } = await created.json()
  const reviewer = await createUser(owner, 'delegate-reviewer', { groupIds: [group.id] })
  const author = await createUser(owner, 'submission-author')
  const submitted = await request('/api/submissions', 'POST', input, await login(author.username, password))
  assert.equal(submitted.status, 201)
  const { submission } = await submitted.json()
  const reviewerSession = await login(reviewer.username, password)
  const approvalPath = `/api/submissions/${submission.id}/approve`
  const approval = Promise.resolve(request(approvalPath, 'POST', undefined, reviewerSession))
  await Promise.race([approvalCaptured, approval.then(() => assert.fail('Approval did not reach the guarded write'))])
  assert.equal((await request(`/api/user-groups/${group.id}`, 'PATCH', { permissions: [] }, owner)).status, 200)
  releaseApproval()
  assert.equal((await approval).status, 409)
  assert.equal((await db.get<{ status: string }>('SELECT status FROM submissions WHERE id = ?', [submission.id]))?.status, 'pending')
  assert.equal(await db.get('SELECT id FROM bookmarks WHERE source_submission_id = ?', [submission.id]), undefined)
  assert.equal((await request(approvalPath, 'POST', undefined, reviewerSession)).status, 403)
})

test('delegated account and group management stays within the actor’s effective quotas', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  const created = await request('/api/user-groups', 'POST', {
    name: 'Account support', permissions: ['manage_users', 'manage_groups', 'add_bookmarks', 'add_bookmark_tags'],
  }, owner)
  assert.equal(created.status, 201)
  const { group } = await created.json()
  assert.equal((await request('/api/user-groups/group-level-0', 'PATCH', { quotas: { bookmarks: 3, tags: 3 } }, owner)).status, 200)
  const support = await createUser(owner, 'quota-support', { groupIds: [group.id] })
  const supplemental = await request('/api/user-groups', 'POST', { name: 'Quota editor' }, owner)
  assert.equal(supplemental.status, 201)
  const { group: extra } = await supplemental.json()
  const senior = await createUser(owner, 'quota-senior', { groupIds: [extra.id] })
  const peer = await createUser(owner, 'quota-peer')
  await db.run('INSERT INTO user_levels (user_id,level) VALUES (?,1)', [senior.id])
  const delegate = await login(support.username, password)

  const directory = await (await request('/api/users/directory', 'GET', undefined, delegate)).json()
  const manageable = (id: string) => directory.users.find((user: { id: string }) => user.id === id).manageable
  assert.equal(manageable(peer.id), true)
  assert.equal(manageable(senior.id), false)
  assert.equal((await request(`/api/users/${peer.id}`, 'PATCH', { status: 'suspended' }, delegate)).status, 200)
  assert.equal((await request(`/api/users/${senior.id}`, 'PATCH', { password: 'a-replacement-test-password' }, delegate)).status, 403)
  const level = '/api/user-groups/group-level-1'
  const supplementalPath = `/api/user-groups/${extra.id}`
  const permissions = ['submit_bookmarks', 'add_bookmarks', 'add_bookmark_tags']
  assert.equal((await request(level, 'PATCH', { permissions }, delegate)).status, 403)
  assert.equal((await request(supplementalPath, 'PATCH', { permissions: ['add_bookmarks'] }, delegate)).status, 403)
  assert.equal((await request(level, 'PATCH', { permissions, quotas: { bookmarks: 3, tags: 3 } }, delegate)).status, 200)
  assert.equal((await request(supplementalPath, 'PATCH', { permissions: ['add_bookmarks'] }, delegate)).status, 200)
})

test('a concurrent password reset cannot undo an administrator demotion', async t => {
  let heldId: string | undefined
  let captureRead!: () => void
  let releaseRead!: () => void
  const readCaptured = new Promise<void>(resolve => { captureRead = resolve })
  const readReleased = new Promise<void>(resolve => { releaseRead = resolve })
  const { db, request, login, createUser } = setup(database => ({
    ...database,
    async get<T>(sql: string, params?: unknown[]) {
      const row = await database.get<T>(sql, params)
      if (heldId && params?.[0] === heldId && sql.startsWith('SELECT id, username, role,')) {
        heldId = undefined
        captureRead()
        await readReleased
      }
      return row
    },
  }))
  t.after(() => { releaseRead(); db.close() })
  const owner = await login()
  const admin = await createUser(owner, 'managed-admin', { role: 'admin' })
  heldId = admin.id
  const resetting = request(`/api/users/${admin.id}`, 'PATCH', { password: 'replacement-password' }, owner)
  await readCaptured
  const demoted = await request(`/api/users/${admin.id}`, 'PATCH', { role: 'user' }, owner)
  assert.equal(demoted.status, 200)
  releaseRead()
  const reset = await resetting
  assert.equal(reset.status, 200)
  assert.equal((await reset.json()).user.role, 'user')
  const cookie = await login(admin.username, 'replacement-password')
  assert.equal((await request('/api/settings', 'GET', undefined, cookie)).status, 403)
})

test('account migration preserves old content and keeps mode, users and authors after restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'bookmark-s-accounts-'))
  const filename = join(directory, 'data.sqlite')
  const old = new DatabaseSync(filename)
  old.exec(readFileSync(new URL('../migrations/0001_initial.sql', import.meta.url), 'utf8'))
  old.exec(readFileSync(new URL('../migrations/0002_tags.sql', import.meta.url), 'utf8'))
  old.exec("UPDATE bookmarks SET clicks = 7777, pinned = 0 WHERE id = 'github'")
  old.exec("INSERT INTO submissions (id,title,url,category_id) VALUES ('legacy','Old pending','https://legacy.example','explore')")
  const existingTags = old.prepare('SELECT * FROM bookmark_tags ORDER BY bookmark_id,tag_id').all()
  old.close()
  let db = createSqliteDatabase(filename)
  try {
    assert.deepEqual(await db.all('SELECT * FROM bookmark_tags ORDER BY bookmark_id,tag_id'), existingTags)
    const github = await db.get<{ clicks: number; pinned: number; created_by: string | null }>('SELECT clicks,pinned,created_by FROM bookmarks WHERE id = ?', ['github'])
    assert.deepEqual({ ...github }, { clicks: 7777, pinned: 0, created_by: null })
    assert.equal((await db.get<{ created_by: string | null }>('SELECT created_by FROM submissions WHERE id = ?', ['legacy']))?.created_by, null)
    await db.run("UPDATE settings SET value = 'private' WHERE key = 'site_mode'")
    await db.run('INSERT INTO users (id,username,username_key,password_hash) VALUES (?,?,?,?)', ['persisted', 'member', 'member', 'test-hash'])
    await db.run("UPDATE bookmarks SET created_by = 'member' WHERE id = 'github'")
    db.close()
    db = createSqliteDatabase(filename)
    assert.equal((await db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'site_mode'"))?.value, 'private')
    assert.equal((await db.all('SELECT id FROM users')).length, 1)
    assert.equal((await db.get<{ created_by: string }>("SELECT created_by FROM bookmarks WHERE id = 'github'"))?.created_by, 'member')
    assert.equal((await db.all('SELECT id FROM bookmarks')).length, 21)
  } finally {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('legacy account and bookmark data survives removal of the regular user group', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'bookmark-s-site-permissions-'))
  const filename = join(directory, 'data.sqlite')
  const old = new DatabaseSync(filename)
  for (const migration of ['0001_initial.sql', '0002_tags.sql', '0003_accounts.sql']) {
    old.exec(readFileSync(new URL(`../migrations/${migration}`, import.meta.url), 'utf8'))
  }
  old.exec("INSERT INTO users (id,username,username_key,password_hash,can_add_bookmarks) VALUES ('legacy','Legacy','legacy','legacy-salted-hash',1)")
  old.exec("UPDATE settings SET value = 'private' WHERE key = 'site_mode'")
  old.exec("INSERT INTO settings (key,value) VALUES ('allow_user_add_bookmarks','1'),('allow_user_pin_bookmarks','1')")
  old.exec("UPDATE bookmarks SET created_by = 'Legacy', clicks = 8899 WHERE id = 'github'")
  const originalUsers = old.prepare("SELECT *,NULL AS disabled_at,NULL AS last_login_at,NULL AS linuxdo_id,'unknown' AS registration_method FROM users ORDER BY id").all()
  const originalBookmarks = old.prepare('SELECT *,NULL AS icon_url FROM bookmarks ORDER BY id').all()
  old.close()
  let db = createSqliteDatabase(filename)
  try {
    assert.deepEqual(await db.all('SELECT * FROM users ORDER BY id'), originalUsers)
    assert.deepEqual(await db.all('SELECT * FROM bookmarks ORDER BY id'), originalBookmarks)
    assert.equal((await db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'site_mode'"))?.value, 'private')
    assert.equal(await db.get("SELECT id FROM user_groups WHERE id = 'group-user'"), undefined)
    assert.equal((await db.get<{ group_id: string }>("SELECT group_id FROM effective_user_group_members WHERE user_id = 'legacy'"))?.group_id, 'group-level-0')
    assert.equal((await db.get<{ permissions: string }>("SELECT permissions FROM user_groups WHERE id = 'group-level-0'"))?.permissions, '["submit_bookmarks"]')
    db.close()
    db = createSqliteDatabase(filename)
    assert.equal(await db.get("SELECT id FROM user_groups WHERE id = 'group-user'"), undefined)
    assert.deepEqual(await db.all('SELECT * FROM users ORDER BY id'), originalUsers)
    assert.deepEqual(await db.all('SELECT * FROM bookmarks ORDER BY id'), originalBookmarks)
  } finally {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('registration method migration distinguishes Linux DO and confirmed admin creations from uncertain history', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  for (const migration of ['0001_initial.sql', '0003_accounts.sql', '0016_account_management.sql', '0019_linuxdo_login.sql']) {
    db.exec(readFileSync(new URL(`../migrations/${migration}`, import.meta.url), 'utf8'))
  }
  db.exec(`
    INSERT INTO users (id,username,username_key,password_hash,created_at,linuxdo_id) VALUES
      ('linux','LinuxUser','linuxuser','','2026-01-03T08:00:00.000Z','forum-id'),
      ('managed','Managed','managed','legacy-hash','2026-01-03T08:00:00.000Z',NULL),
      ('reused','Reused','reused','legacy-hash','2026-01-03T08:00:01.000Z',NULL),
      ('unrecorded','Unrecorded','unrecorded','legacy-hash','2026-01-03T08:00:00.000Z',NULL);
    INSERT INTO account_admin_events (id,scope,action,actor_name,target_name,created_at) VALUES
      ('create-managed','user','create','owner','Managed','2026-01-03T08:00:00.005Z'),
      ('create-old-user','user','create','owner','Reused','2026-01-03T08:00:00.500Z'),
      ('change-linux','user','password_reset','owner','LinuxUser','2026-01-03T08:00:00.400Z');
  `)
  db.exec(readFileSync(new URL('../migrations/0026_user_registration_method.sql', import.meta.url), 'utf8'))
  const rows = db.prepare('SELECT id,registration_method FROM users ORDER BY id').all()
  assert.deepEqual(rows.map(row => [row.id, row.registration_method]), [
    ['linux', 'linuxdo'], ['managed', 'admin'], ['reused', 'unknown'], ['unrecorded', 'unknown'],
  ])
})

test('bookmark field and tag permissions authorize only the selected operations', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  const reader = await createUser(owner)
  const member = await login(reader.username, password)
  const groupPath = '/api/user-groups/group-level-0'
  const edit = (body: object) => request('/api/bookmarks/github', 'PATCH', body, member)
  const batch = (mode: string, tags: string[]) => request('/api/bookmarks/batch-tags', 'POST', { mode, tags, bookmarkIds: ['github'] }, member)
  assert.equal((await request(groupPath, 'PATCH', { permissions: ['edit_bookmark_title', 'add_bookmark_tags'] }, owner)).status, 200)
  const renamed = await edit({ title: 'Renamed' })
  assert.equal(renamed.status, 200)
  const originalTags: string[] = (await renamed.json()).bookmark.tags.map((tag: { name: string }) => tag.name)
  for (const body of [
    { title: 'Rejected', description: 'Forbidden' }, { url: 'https://other.example' },
    { categoryIds: ['explore'] }, { iconUrl: 'https://other.example/icon.png' },
    { removeTags: ['开源'] }, { tags: ['Replacement'] }, { pinned: true, title: 'Forbidden' },
  ]) assert.equal((await edit(body)).status, 403)
  const edits = await Promise.all([edit({ addTags: ['First'] }), edit({ addTags: ['Second'] })])
  assert.deepEqual(edits.map(response => response.status), [200, 200])
  assert.equal((await batch('add', ['Batch'])).status, 200)
  assert.equal((await batch('remove', ['First'])).status, 403)
  assert.equal((await request('/api/operations/some-id/revert', 'POST', {}, member)).status, 403)
  assert.equal((await request('/api/tags', 'POST', { name: 'Global management' }, member)).status, 403)

  assert.equal((await request(groupPath, 'PATCH', { permissions: ['remove_bookmark_tags', 'edit_bookmark_description'] }, owner)).status, 200)
  assert.equal((await edit({ addTags: ['Unauthorized'] })).status, 403)
  assert.equal((await batch('add', ['Unauthorized'])).status, 403)
  assert.equal((await edit({ tags: [...originalTags, 'First', 'Second', 'Batch', 'Unauthorized'] })).status, 403)
  assert.equal((await batch('remove', ['Batch'])).status, 200)
  const response = await edit({ description: 'New description', removeTags: ['FIRST'] })
  assert.equal(response.status, 200)
  const { bookmark } = await response.json()
  assert.equal(bookmark.title, 'Renamed')
  assert.equal(bookmark.description, 'New description')
  assert.deepEqual(bookmark.tags.map((tag: { name: string }) => tag.name).sort(), [...originalTags, 'Second'].sort())

  await setGroupPermissions(db, ['edit_bookmarks'])
  assert.equal((await edit({ title: 'Legacy', description: 'Preserved grant', tags: ['Replacement'] })).status, 200)
})

test('editable level quotas apply immediately and count only successful direct publishes', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  const reader = await createUser(owner)
  const member = await login(reader.username, password)
  const group = '/api/user-groups/group-level-0'
  const quotas = { bookmarks: 1, comments: 2, favorites: 1, tags: 12 }
  const changed = await request(group, 'PATCH', { permissions: ['add_bookmarks', 'submit_bookmarks'], quotas }, owner)
  assert.equal(changed.status, 200)
  assert.deepEqual((await changed.json()).group.quotas, quotas)
  for (const invalid of [{ comments: -1 }, { favorites: 'unlimited' }, { bookmarks: 1.5 }, { unknown: 2 }]) {
    assert.equal((await request(group, 'PATCH', { quotas: invalid }, owner)).status, 400)
  }
  assert.equal((await request('/api/user-groups/group-level-4', 'PATCH', { quotas }, owner)).status, 403)

  const publish = (name: string, cookie = member) => request('/api/bookmarks', 'POST', { ...input, url: `https://${name}.example` }, cookie)
  const publishes = await Promise.all([publish('one'), publish('two')])
  assert.deepEqual(publishes.map(response => response.status).sort(), [201, 409])
  const { bookmark } = await publishes.find(response => response.status === 201)!.json()
  assert.equal((await request(`/api/bookmarks/${bookmark.id}`, 'DELETE', undefined, owner)).status, 200)
  assert.equal((await publish('after-delete')).status, 409)

  const pending = await request('/api/submissions', 'POST', { ...input, url: 'https://reviewed.example' }, member)
  assert.equal(pending.status, 201)
  const { submission } = await pending.json()
  assert.equal((await request(`/api/submissions/${submission.id}/approve`, 'POST', undefined, owner)).status, 200)
  const level = await (await request('/api/me/level', 'GET', undefined, member)).json()
  assert.equal(level.publishedBookmarks, 1)
  assert.equal(level.approvedSites, 1)
  assert.deepEqual(level.quotasByLevel[0], quotas)

  const comment = (id: string, body: string, cookie = member) => request(`/api/bookmarks/${id}/comments`, 'POST', { body }, cookie)
  const favorite = (id: string, cookie = member) => request(`/api/me/favorites/${id}`, 'PUT', undefined, cookie)
  assert.equal((await comment('github', 'One')).status, 201)
  assert.equal((await comment('github', 'Two')).status, 201)
  assert.equal((await comment('github', 'Three')).status, 409)
  assert.equal((await favorite('github')).status, 200)
  assert.equal((await favorite('github')).status, 200)
  assert.equal((await favorite('excalidraw')).status, 409)

  const unlimited = { comments: null, favorites: null, bookmarks: null, tags: 12 }
  assert.equal((await request(group, 'PATCH', { permissions: ['add_bookmarks', 'manage_groups'] }, owner)).status, 200)
  assert.equal((await request('/api/user-groups/group-level-1', 'PATCH', { quotas: unlimited }, member)).status, 403)
  assert.equal((await request(group, 'PATCH', { permissions: ['add_bookmarks'] }, owner)).status, 200)
  const unlimitedGroup = await request(group, 'PATCH', { quotas: unlimited }, owner)
  assert.equal(unlimitedGroup.status, 200)
  assert.deepEqual((await unlimitedGroup.json()).group.quotas, unlimited)
  assert.equal((await comment('github', 'Over the former limit')).status, 201)
  assert.equal((await favorite('excalidraw')).status, 200)
  assert.equal((await publish('unlimited')).status, 201)
  const commentPage = await (await request('/api/bookmarks/github/comments', 'GET', undefined, member)).json()
  assert.deepEqual(commentPage.commentQuota, { used: 3, limit: null })
  const unlimitedProgress = await (await request('/api/me/level', 'GET', undefined, member)).json()
  assert.equal(unlimitedProgress.level, 0)
  assert.deepEqual(unlimitedProgress.quotasByLevel[0], unlimited)

  assert.equal((await request(group, 'PATCH', { quotas: { comments: 0, favorites: 0, bookmarks: 0 } }, owner)).status, 200)
  assert.equal((await comment('excalidraw', 'Disabled')).status, 409)
  assert.equal((await favorite('notion')).status, 409)
  assert.equal((await publish('disabled')).status, 409)
  assert.equal((await comment('excalidraw', 'Administrator', owner)).status, 201)
  assert.equal((await favorite('excalidraw', owner)).status, 200)
  assert.equal((await publish('administrator', owner)).status, 201)

  await db.run('INSERT INTO user_levels (user_id,level) VALUES (?,1)', [reader.id])
  assert.equal((await request('/api/user-groups/group-level-1', 'PATCH', { permissions: ['add_bookmarks'] }, owner)).status, 200)
  assert.equal((await publish('after-upgrade')).status, 201)
  assert.equal((await comment('excalidraw', 'After upgrading')).status, 201)
  assert.equal((await favorite('excalidraw')).status, 200)
})

test('the level tag limit governs single and batch additions without removing existing tags', async t => {
  const { db, request, login, createUser } = setup()
  t.after(() => db.close())
  const owner = await login()
  const reader = await createUser(owner)
  const member = await login(reader.username, password)
  const group = '/api/user-groups/group-level-0'
  const updated = await request(group, 'PATCH', {
    permissions: ['add_bookmark_tags', 'remove_bookmark_tags'], quotas: { tags: 2 },
  }, owner)
  assert.equal(updated.status, 200)
  assert.equal((await updated.json()).group.quotas.tags, 2)
  for (const tags of [-1, 13, 1.5, '2']) {
    assert.equal((await request(group, 'PATCH', { quotas: { tags } }, owner)).status, 400)
  }
  async function create(name: string, tags: string[]) {
    const response = await request('/api/bookmarks', 'POST', { ...input, url: `https://${name}.example`, tags }, owner)
    assert.equal(response.status, 201)
    return (await response.json()).bookmark.id as string
  }
  const first = await create('tag-limit-first', ['Original tag'])
  const second = await create('tag-limit-second', [])
  const edit = (body: object, cookie = member) => request('/api/bookmarks/' + first, 'PATCH', body, cookie)
  const readTags = async (id: string) => (await db.all<{ name: string }>(
    'SELECT name FROM bookmark_tags JOIN tags ON tags.id = tag_id WHERE bookmark_id = ? ORDER BY name', [id],
  )).map(tag => tag.name)
  const added = await Promise.all(['One', 'Two'].map(name => edit({ addTags: [name] })))
  assert.deepEqual(added.map(response => response.status).sort(), [200, 409])
  const firstTags = await readTags(first)
  assert.equal(firstTags.length, 2)
  assert.ok(firstTags.includes('Original tag'))
  assert.equal((await edit({ addTags: firstTags })).status, 200)
  assert.equal((await edit({ tags: [...firstTags, 'Additional'] })).status, 409)

  const batch = await request('/api/bookmarks/batch-tags', 'POST', {
    mode: 'add', tags: ['Do not persist'], bookmarkIds: [first, second],
  }, member)
  assert.equal(batch.status, 409)
  assert.deepEqual(await readTags(first), firstTags)
  assert.deepEqual(await readTags(second), [])
  assert.equal(await db.get('SELECT id FROM tags WHERE normalized_name = ?', ['do not persist']), undefined)

  assert.equal((await edit({ addTags: ['Replacement'], removeTags: ['Original tag'] })).status, 200)
  assert.equal((await edit({ addTags: ['Administrator tag'] }, owner)).status, 200)
  assert.equal((await request(group, 'PATCH', { quotas: { tags: 0 } }, owner)).status, 200)
  assert.equal((await readTags(first)).length, 3)
  assert.equal((await edit({ addTags: ['Over the limit'] })).status, 409)
  assert.equal((await edit({ removeTags: ['Replacement'] })).status, 200)
  assert.equal((await readTags(first)).length, 2)

  assert.equal((await request(group, 'PATCH', {
    permissions: ['manage_groups', 'add_bookmark_tags', 'remove_bookmark_tags'], quotas: { tags: 12 },
  }, owner)).status, 200)
  assert.equal((await request('/api/user-groups/group-level-1', 'PATCH', { quotas: { tags: null } }, member)).status, 403)
  const manyTags = Array.from({ length: 13 }, (_, index) => `Unlimited ${index}`)
  assert.equal((await edit({ addTags: manyTags })).status, 409)
  assert.equal((await readTags(first)).length, 2)

  const unlimited = await request(group, 'PATCH', { quotas: { tags: null } }, owner)
  assert.equal(unlimited.status, 200)
  assert.equal((await unlimited.json()).group.quotas.tags, null)
  const progress = await (await request('/api/me/level', 'GET', undefined, member)).json()
  assert.equal(progress.quotasByLevel[0].tags, null)
  assert.equal((await edit({ addTags: manyTags })).status, 200)
  const unlimitedBatch = await request('/api/bookmarks/batch-tags', 'POST', {
    mode: 'add', tags: ['Unlimited batch'], bookmarkIds: [first, second],
  }, member)
  assert.equal(unlimitedBatch.status, 200)
  assert.equal((await readTags(first)).length, 16)
  assert.deepEqual(await readTags(second), ['Unlimited batch'])
  assert.equal((await request(group, 'PATCH', { quotas: { tags: 12 } }, owner)).status, 200)
  assert.equal((await edit({ addTags: ['Cannot add now'] })).status, 409)
  assert.equal((await edit({ removeTags: ['Unlimited batch'] })).status, 200)
  assert.equal((await readTags(first)).length, 15)
  assert.equal((await request(group, 'PATCH', { permissions: ['remove_bookmark_tags'], quotas: { tags: null } }, owner)).status, 200)
  assert.equal((await edit({ addTags: ['Still needs permission'] })).status, 403)
})
