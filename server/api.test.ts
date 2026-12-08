import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createApp, type AppConfig } from './app.js'
import { createBookmarkSnapshotResolver } from './bookmark-snapshot.js'
import { createBookmarkPreviewResolver } from './bookmark-preview.js'
import { createSqliteDatabase } from './sqlite.js'

const config = { adminUsername: 'admin', adminPassword: 'bookmark-s-demo', sessionSecret: 'a-test-secret-that-is-at-least-32-characters', secureCookies: false }
function setup(overrides: Partial<AppConfig> = {}) {
  const db = createSqliteDatabase(':memory:')
  const app = createApp(db, { ...config, ...overrides })
  const request = (path: string, method = 'GET', body?: unknown, cookie?: string, extraHeaders: Record<string, string> = {}) => app.request(`http://localhost${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(cookie ? { Cookie: cookie } : {}), ...extraHeaders },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const login = async () => {
    const response = await request('/api/auth/login', 'POST', { username: 'admin', password: 'bookmark-s-demo' })
    assert.equal(response.status, 200)
    assert.match(response.headers.get('set-cookie')!, /HttpOnly/)
    return response.headers.get('set-cookie')!.split(';')[0]
  }
  return { db, app, request, login }
}

test('public bootstrap returns grouped metadata, ranking and atomic click totals', async t => {
  const { db, request } = setup()
  t.after(() => db.close())
  const initial = await (await request('/api/bootstrap')).json()
  assert.equal(initial.categories.length, 5)
  assert.equal(initial.bookmarks.length, 21)
  assert.equal(initial.user, null)
  assert.equal(initial.stats.totalBookmarks, 21)
  assert.equal(typeof initial.bookmarks[0].pinned, 'boolean')
  assert.equal(initial.bookmarks[0].pinned, true)
  const before = initial.bookmarks.find((bookmark: { id: string }) => bookmark.id === 'github').clicks
  const clicks = await Promise.all(Array.from({ length: 8 }, () => request('/api/bookmarks/github/click', 'POST')))
  assert.ok(clicks.every(response => response.status === 200))
  const after = await (await request('/api/bootstrap')).json()
  assert.equal(after.bookmarks.find((bookmark: { id: string }) => bookmark.id === 'github').clicks, before + 8)
  assert.equal(after.stats.totalClicks, initial.stats.totalClicks + 8)
  assert.equal((await db.get<{ visits: number }>("SELECT SUM(visits) AS visits FROM bookmark_recent_visits WHERE bookmark_id = 'github'"))?.visits, 8)
})

test('spotlight ranks visible bookmarks by rolling 24-hour visits and returns all tied leaders', async t => {
  const { db, request, login } = setup()
  t.after(() => db.close())
  const leaders = async (cookie?: string) => (await (await request('/api/bootstrap', 'GET', undefined, cookie)).json()).spotlightBookmarkIds
  await db.run("INSERT INTO bookmark_recent_visits VALUES (unixepoch() - 86401, 'github', 100), (unixepoch() + 3600, 'mdn', 100)")
  assert.deepEqual(await leaders(), [], 'old, future, and seeded cumulative visits do not qualify')
  assert.equal((await request('/api/bookmarks/nonexistent/click', 'POST')).status, 404)
  assert.equal((await request('/api/bookmarks/vercel/click', 'POST')).status, 200)
  assert.equal((await request('/api/bookmarks/vercel/click', 'POST')).status, 200)
  assert.equal((await db.get<{ count: number }>('SELECT COUNT(*) AS count FROM bookmark_recent_visits WHERE visited_at <= unixepoch() - 86400'))?.count, 0)
  await db.run("INSERT INTO bookmark_recent_visits VALUES (unixepoch() - 86300, 'github', 1)")
  assert.deepEqual(await leaders(), ['vercel'])
  assert.equal((await request('/api/bookmarks/github/click', 'POST')).status, 200)
  assert.deepEqual(await leaders(), ['github', 'vercel'])
  const owner = await login()
  assert.equal((await request('/api/me/preferences', 'PATCH', { blockedTagIds: ['tag-example-1'] }, owner)).status, 200)
  assert.deepEqual(await leaders(owner), ['vercel'])
})

test('bookmark voting allows one choice per user and ranks by net votes, clicks, and last edit', async t => {
  const { db, request, login } = setup()
  t.after(() => db.close())
  const owner = await login()
  const account = { username: 'bookmark-voter', password: 'bookmark-voting-password' }
  const registered = await request('/api/users', 'POST', account, owner)
  assert.equal(registered.status, 201)
  const { user } = await registered.json()
  const member = (await request('/api/auth/login', 'POST', account)).headers.get('set-cookie')!.split(';')[0]
  const ids = ['vercel', 'mdn', 'stackoverflow']
  const editTime = '2025-05-01T00:00:00.000Z'
  await db.run("UPDATE bookmarks SET clicks = 10, created_at = '2025-01-01T00:00:00.000Z' WHERE id IN ('mdn','stackoverflow')")
  await db.run("UPDATE bookmarks SET clicks = 20 WHERE id = 'vercel'")
  assert.equal((await request('/api/bookmarks/stackoverflow', 'PATCH', { title: 'Edited Stack Overflow' }, owner)).status, 200)
  await db.run("UPDATE operations SET created_at = ? WHERE action = 'edit'", [editTime])

  async function ranking(cookie?: string) {
    const result = await (await request('/api/bootstrap', 'GET', undefined, cookie)).json()
    return {
      order: result.bookmarks.map((bookmark: { id: string }) => bookmark.id).filter((id: string) => ids.includes(id)),
      votes: result.bookmarkRankings,
    }
  }
  const path = '/api/bookmarks/mdn/vote'
  assert.deepEqual((await ranking()).order, ['vercel', 'stackoverflow', 'mdn'])
  assert.equal((await ranking()).votes.stackoverflow.editedAt, editTime)
  assert.equal((await request(path, 'PUT', { vote: 1 })).status, 401)
  assert.equal((await request(path, 'PUT', { vote: 2 }, owner)).status, 400)
  const retries = await Promise.all([request(path, 'PUT', { vote: 1 }, owner), request(path, 'PUT', { vote: 1 }, owner)])
  assert.deepEqual(retries.map(response => response.status), [200, 200])
  assert.deepEqual((await ranking()).order, ['mdn', 'vercel', 'stackoverflow'])
  assert.deepEqual((await ranking()).votes.mdn, { likes: 1, dislikes: 0, vote: 0, editedAt: '2025-01-01T00:00:00.000Z' })
  assert.equal((await ranking(owner)).votes.mdn.vote, 1)

  assert.equal((await request(path, 'PUT', { vote: -1 }, owner)).status, 200)
  assert.deepEqual((await ranking(owner)).votes.mdn, { likes: 0, dislikes: 1, vote: -1, editedAt: '2025-01-01T00:00:00.000Z' })
  assert.equal((await request(path, 'PUT', { vote: 1 }, member)).status, 200)
  assert.deepEqual((await ranking(member)).order, ['vercel', 'stackoverflow', 'mdn'])
  assert.equal((await ranking(member)).votes.mdn.vote, 1)
  assert.equal((await request('/api/bookmarks/mdn', 'PATCH', { description: 'A revised summary' }, owner)).status, 200)
  const journal = await (await request('/api/operations', 'GET', undefined, owner)).json()
  assert.equal((await request(`/api/operations/${journal.operations[0].id}/revert`, 'POST', undefined, owner)).status, 200)
  const retained = await db.all<{ vote: number }>('SELECT vote FROM bookmark_votes WHERE bookmark_id = ? ORDER BY vote', ['mdn'])
  assert.deepEqual(retained.map(({ vote }) => vote), [-1, 1])
  assert.equal((await request(path, 'DELETE', undefined, owner)).status, 200)
  assert.equal((await request(path, 'DELETE', undefined, owner)).status, 200)
  assert.deepEqual((await ranking()).order, ['mdn', 'vercel', 'stackoverflow'])
  assert.equal((await request(`/api/users/${user.id}`, 'DELETE', undefined, owner)).status, 200)
  assert.equal((await ranking()).votes.mdn.likes, 0)
  assert.equal((await db.all('SELECT * FROM bookmark_vote_revert_stash')).length, 0)
})

test('bookmark comments have trusted authors, stable pagination, and site visibility rules', async t => {
  const { db, request, login } = setup()
  t.after(() => db.close())
  const owner = await login()
  const path = '/api/bookmarks/github/comments'
  assert.equal((await request(path, 'POST', { body: 'anonymous' })).status, 401)
  assert.equal((await request(path, 'POST', { body: '    ' }, owner)).status, 400)
  const created = await request(path, 'POST', { body: '  <b>plain text</b>\nsecond line  ', authorName: 'forged' }, owner)
  assert.equal(created.status, 201)
  const comment = await created.json()
  assert.equal(comment.authorName, 'admin')
  assert.equal(comment.body, '<b>plain text</b>\nsecond line')
  assert.equal(comment.canDelete, true)
  assert.equal(Object.hasOwn(comment, 'authorId'), false)

  const account = { username: 'reviewer', password: 'discussion-password' }
  assert.equal((await request('/api/users', 'POST', account, owner)).status, 201)
  const member = (await request('/api/auth/login', 'POST', account)).headers.get('set-cookie')!.split(';')[0]
  assert.equal((await request(`${path}/${comment.id}`, 'DELETE', undefined, member)).status, 403)
  assert.equal((await (await request(path)).json()).comments[0].canDelete, false)
  for (let i = 0; i < 21; i++) {
    await db.run('INSERT INTO bookmark_comments VALUES (?,?,?,?,?,?)',
      [crypto.randomUUID(), 'github', 'owner', 'admin', `Earlier comment ${i}`, '2025-01-01T00:00:00.000Z'])
  }
  const first = await (await request(path)).json()
  assert.equal(first.comments.length, 20)
  assert.equal(first.comments[0].id, comment.id)
  const secondUrl = `${path}?before=${encodeURIComponent(first.nextCursor)}`
  await request(`${path}/${first.comments.at(-1).id}`, 'DELETE', undefined, owner)
  const second = await (await request(secondUrl)).json()
  assert.equal(second.comments.length, 2)
  assert.equal(second.nextCursor, null)
  assert.equal(new Set([...first.comments, ...second.comments].map(row => row.id)).size, 22)
  assert.equal((await request('/api/bookmarks/gitlab/comments')).status, 404)

  await request('/api/settings', 'PATCH', { siteMode: 'private' }, owner)
  assert.equal((await request(path)).status, 401)
  assert.equal((await request(path, 'GET', undefined, member)).status, 200)
  const tag = await db.get<{ id: string }>('SELECT tag_id AS id FROM bookmark_tags WHERE bookmark_id = ?', ['github'])
  assert.equal((await request('/api/me/preferences', 'PATCH', { blockedTagIds: [tag!.id] }, member)).status, 200)
  assert.equal((await request(path, 'GET', undefined, member)).status, 404)
  assert.equal((await request('/api/bookmarks/github', 'PATCH', { title: 'GitHub updated' }, owner)).status, 200)
  const journal = await (await request('/api/operations', 'GET', undefined, owner)).json()
  assert.equal((await request(`/api/operations/${journal.operations[0].id}/revert`, 'POST', undefined, owner)).status, 200)
  assert.equal((await (await request(path, 'GET', undefined, owner)).json()).comments[0].id, comment.id)
  assert.equal((await db.get<{ total: number }>('SELECT COUNT(*) AS total FROM bookmark_comment_revert_stash'))!.total, 0)
  assert.equal((await request('/api/bookmarks/github', 'DELETE', undefined, owner)).status, 200)
  assert.equal((await db.get<{ total: number }>('SELECT COUNT(*) AS total FROM bookmark_comments'))!.total, 0)
})

test('comment likes are unique per account and paginate by votes then newest first', async t => {
  const { db, request, login } = setup()
  t.after(() => db.close())
  const owner = await login()
  const account = { username: 'voter', password: 'discussion-password' }
  const created = await request('/api/users', 'POST', account, owner)
  assert.equal(created.status, 201)
  const { user } = await created.json()
  const member = (await request('/api/auth/login', 'POST', account)).headers.get('set-cookie')!.split(';')[0]
  const path = '/api/bookmarks/github/comments'
  const comments = await Promise.all(Array.from({ length: 22 }, async (_, index) => {
    const id = crypto.randomUUID()
    await db.run('INSERT INTO bookmark_comments VALUES (?,?,?,?,?,?)',
      [id, 'github', 'owner', 'admin', `Comment ${index}`, new Date(Date.UTC(2025, 0, index + 1)).toISOString()])
    return id
  }))
  const [older, newer] = comments
  const vote = (id: string, method: string, cookie?: string) => request(`${path}/${id}/like`, method, undefined, cookie)
  assert.equal((await vote(older, 'PUT')).status, 401)
  assert.equal((await request(`/api/bookmarks/notion/comments/${older}/like`, 'PUT', undefined, owner)).status, 404)
  const repeated = await Promise.all([vote(older, 'PUT', owner), vote(older, 'PUT', owner)])
  assert.deepEqual(repeated.map(response => response.status), [200, 200])
  assert.equal((await vote(newer, 'PUT', member)).status, 200)

  async function page(cookie?: string, cursor?: string | null): Promise<{
    comments: Array<{ id: string; likeCount: number; liked: boolean; userId?: string }>; nextCursor: string | null;
  }> {
    return (await request(cursor ? `${path}?before=${encodeURIComponent(cursor)}` : path, 'GET', undefined, cookie)).json()
  }
  let result = await page(owner)
  assert.deepEqual(result.comments.slice(0, 3).map(row => [row.id, row.likeCount, row.liked]), [
    [newer, 1, false], [older, 1, true], [comments[21], 0, false],
  ])
  const guest = await page()
  assert.equal(guest.comments[0].likeCount, 1)
  assert.equal(guest.comments[0].liked, false)
  assert.equal(guest.comments[0].userId, undefined)
  assert.ok(result.nextCursor)
  const second = await page(owner, result.nextCursor)
  assert.deepEqual(second.comments.map(row => row.id), [comments[3], comments[2]])
  assert.equal(second.nextCursor, null)

  assert.equal((await vote(older, 'PUT', member)).status, 200)
  result = await page(member)
  assert.deepEqual(result.comments.slice(0, 2).map(row => [row.id, row.likeCount, row.liked]), [
    [older, 2, true], [newer, 1, true],
  ])
  await request('/api/bookmarks/github', 'PATCH', { title: 'GitHub updated' }, owner)
  const journal = await (await request('/api/operations', 'GET', undefined, owner)).json()
  assert.equal((await request(`/api/operations/${journal.operations[0].id}/revert`, 'POST', undefined, owner)).status, 200)
  assert.equal((await page(owner)).comments[0].likeCount, 2)
  assert.equal((await db.all('SELECT * FROM bookmark_comment_like_revert_stash')).length, 0)

  assert.equal((await vote(older, 'DELETE', owner)).status, 200)
  assert.equal((await vote(older, 'DELETE', owner)).status, 200)
  result = await page(owner)
  assert.deepEqual(result.comments.slice(0, 2).map(row => [row.id, row.likeCount, row.liked]), [
    [newer, 1, false], [older, 1, false],
  ])
  assert.equal((await request(`${path}/${older}`, 'DELETE', undefined, owner)).status, 200)
  assert.equal((await db.all('SELECT * FROM bookmark_comment_likes WHERE comment_id = ?', [older])).length, 0)
  assert.equal((await request(`/api/users/${user.id}`, 'DELETE', undefined, owner)).status, 200)
  assert.equal((await page()).comments[0].id, comments[21])
  assert.equal((await db.all('SELECT * FROM bookmark_comment_likes')).length, 0)
})

test('snapshots use the stored public URL, coalesce requests, and are unavailable in private mode', async t => {
  const image = Uint8Array.from([255, 216, 255, 224, 255, 217])
  let calls = 0
  const provider: typeof fetch = async (endpoint, init) => {
    calls++
    assert.equal(String(endpoint), `https://api.cloudflare.com/client/v4/accounts/${'1'.repeat(32)}/browser-rendering/screenshot`)
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-token')
    const options = JSON.parse(String(init?.body))
    assert.equal(options.url, 'https://github.com/')
    assert.equal(options.gotoOptions.waitUntil, 'domcontentloaded')
    assert.ok(options.waitForTimeout > 0)
    return new Response(image, { headers: { 'Content-Type': 'image/jpeg' } })
  }
  const resolveBookmarkSnapshot = createBookmarkSnapshotResolver('1'.repeat(32), 'test-token', provider)
  const { db, request, login } = setup({ resolveBookmarkSnapshot })
  t.after(() => db.close())
  const path = '/api/bookmarks/github/snapshot?url=https://example.org/'
  const responses = await Promise.all([request(path), request(path)])
  for (const response of responses) {
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'image/jpeg')
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), image)
  }
  assert.equal((await request(path)).status, 200)
  assert.equal(calls, 1)
  const owner = await login()
  await request('/api/settings', 'PATCH', { siteMode: 'private' }, owner)
  assert.equal((await request(path)).status, 401)
  assert.equal((await request(path, 'GET', undefined, owner)).status, 404)
  assert.equal(calls, 1)
})

test('public bookmark previews use the saved page and follow only allowed sharing images', async t => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64')
  const calls: string[] = []
  const resolveBookmarkPreview = createBookmarkPreviewResolver(async (url, { accept }) => {
    calls.push(url.href)
    switch (url.href) {
      case 'https://github.com/team/page?tab=about':
        assert.match(accept, /text\/html/)
        return new Response(null, { status: 302, headers: { Location: '/projects/overview' } })
      case 'https://github.com/projects/overview':
        return new Response(`<!doctype html><head>
          <meta property="og:image" content="/restricted">
          <meta property="og:image" content="https://intranet.local/share.png">
          <meta name="twitter:image" content="cover.png?size=large&amp;theme=light">
          </head>`, { headers: { 'Content-Type': 'text/html' } })
      case 'https://github.com/restricted':
        return new Response(null, { status: 302, headers: { Location: 'https://localhost/preview.png' } })
      case 'https://github.com/projects/cover.png?size=large&theme=light':
        assert.match(accept, /image\/png/)
        return new Response(png, { headers: { 'Content-Type': 'image/png' } })
      default:
        assert.fail(`Unexpected preview request for ${url.href}`)
    }
  })
  const { db, request, login } = setup({ resolveBookmarkPreview })
  t.after(() => db.close())
  await db.run("UPDATE bookmarks SET url = ? WHERE id = 'github'", ['https://github.com/team/page?tab=about#details'])
  const initial = await (await request('/api/bootstrap')).json()
  assert.equal(initial.bookmarkSnapshotsEnabled, false)
  assert.equal(initial.bookmarkPreviewsEnabled, true)
  const path = '/api/bookmarks/github/preview?url=https://irrelevant.example.org/'
  const responses = await Promise.all([request(path), request(path)])
  for (const response of responses) {
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'image/png')
    assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin')
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), png)
  }
  assert.equal((await request(path)).status, 200)
  assert.deepEqual(calls, [
    'https://github.com/team/page?tab=about', 'https://github.com/projects/overview',
    'https://github.com/restricted', 'https://github.com/projects/cover.png?size=large&theme=light',
  ])
  const admin = await login()
  assert.equal((await request('/api/settings', 'PATCH', { siteMode: 'private' }, admin)).status, 200)
  assert.equal((await request(path)).status, 401)
  assert.equal((await request(path, 'GET', undefined, admin)).status, 404)
  assert.equal(calls.length, 4)
})

test('admin writes require a signed cookie and same-origin requests', async t => {
  const { db, request, login } = setup()
  t.after(() => db.close())
  assert.equal((await request('/api/bookmarks/github', 'PATCH', { pinned: false })).status, 401)
  assert.equal((await request('/api/auth/login', 'POST', { username: 'admin', password: 'wrong' })).status, 401)
  const cookie = await login()
  assert.equal((await (await request('/api/bootstrap', 'GET', undefined, cookie)).json()).user.username, 'admin')
  assert.equal((await request('/api/bookmarks/github', 'PATCH', { pinned: false }, cookie, { Origin: 'https://evil.example' })).status, 403)
  assert.equal((await request('/api/bookmarks/github', 'PATCH', { pinned: false }, `${cookie}tampered`)).status, 401)
  const response = await request('/api/bookmarks/github', 'PATCH', { pinned: false }, cookie, { Origin: 'http://localhost' })
  assert.equal(response.status, 200)
  assert.equal((await response.json()).bookmark.pinned, false)
  const logout = await request('/api/auth/logout', 'POST', undefined, cookie)
  assert.match(logout.headers.get('set-cookie')!, /Max-Age=0/)
  assert.equal((await request('/api/settings', 'GET', undefined, cookie)).status, 401)
})

test('logout revokes the current session and cleans up expired records', async t => {
  const { db, request, login } = setup()
  t.after(() => db.close())
  const session = await login()
  const anotherSession = await login()
  assert.notEqual(session, anotherSession)
  await db.run('INSERT INTO revoked_sessions (fingerprint,expires_at) VALUES (?,?)', ['expired-test-record', Date.now() - 1])
  const blocked = await request('/api/auth/logout', 'POST', undefined, session, { 'Sec-Fetch-Site': 'same-site' })
  assert.equal(blocked.status, 403)
  assert.equal(blocked.headers.get('X-Frame-Options'), 'DENY')
  assert.equal(blocked.headers.get('Referrer-Policy'), 'no-referrer')
  assert.equal((await request('/api/auth/logout', 'POST', undefined, session, { Origin: 'http://localhost' })).status, 200)
  assert.equal((await request('/api/settings', 'GET', undefined, session)).status, 401)
  assert.equal((await request('/api/settings', 'GET', undefined, anotherSession)).status, 200)
  assert.equal((await request('/api/auth/logout', 'POST', undefined, session)).status, 200)
  assert.equal((await db.all('SELECT fingerprint FROM revoked_sessions')).length, 1)
  assert.equal(await db.get('SELECT fingerprint FROM revoked_sessions WHERE fingerprint = ?', ['expired-test-record']), undefined)
})

test('configured public origin permits HTTPS reverse proxies without trusting arbitrary origins', async t => {
  const db = createSqliteDatabase(':memory:')
  t.after(() => db.close())
  const app = createApp(db, { ...config, publicOrigin: 'https://bookmarks.example.com' })
  const login = (origin: string) => app.request('http://internal:8787/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ username: 'admin', password: 'bookmark-s-demo' }),
  })
  assert.equal((await login('https://bookmarks.example.com')).status, 200)
  assert.equal((await login('https://attacker.example.com')).status, 403)
  assert.throws(() => createApp(db, { ...config, publicOrigin: 'https://example.com/path' }), /PUBLIC_URL/)
})

test('visitor recommendations remain private until approval and cannot be approved twice', async t => {
  const { db, request, login } = setup()
  t.after(() => db.close())
  const input = { title: 'An interesting site', url: 'https://example.com', description: 'Useful description', categoryId: 'explore' }
  const create = await request('/api/submissions', 'POST', input)
  assert.equal(create.status, 201)
  const { submission } = await create.json()
  assert.equal(submission.status, 'pending')
  assert.equal((await request('/api/submissions')).status, 401)
  const publicBefore = await (await request('/api/bootstrap')).json()
  assert.equal(publicBefore.bookmarks.length, 21)
  const cookie = await login()
  const inbox = await (await request('/api/submissions', 'GET', undefined, cookie)).json()
  assert.equal(inbox.submissions[0].id, submission.id)
  const approved = await request(`/api/submissions/${submission.id}/approve`, 'POST', undefined, cookie)
  assert.equal(approved.status, 200)
  const { bookmark } = await approved.json()
  assert.equal(bookmark.url, input.url)
  assert.equal(bookmark.clicks, 0)
  assert.equal((await request(`/api/submissions/${submission.id}/approve`, 'POST', undefined, cookie)).status, 409)
  assert.equal((await (await request('/api/bootstrap')).json()).bookmarks.length, 22)
  const second = await (await request('/api/submissions', 'POST', { ...input, url: 'https://example.org' })).json()
  assert.equal((await request(`/api/submissions/${second.submission.id}/reject`, 'POST', undefined, cookie)).status, 200)
  assert.equal((await request(`/api/submissions/${second.submission.id}/approve`, 'POST', undefined, cookie)).status, 409)
  assert.equal((await request(`/api/bookmarks/${bookmark.id}`, 'DELETE', undefined, cookie)).status, 200)
  assert.equal((await (await request('/api/bootstrap')).json()).bookmarks.length, 21)
})

test('approval saves the reviewed bookmark while retaining the original recommendation', async t => {
  const { db, request, login } = setup()
  t.after(() => db.close())
  const cookie = await login()
  const input = { title: 'Visitor title', url: 'https://visitor.example', description: 'Visitor description', categoryIds: ['explore', 'development'], tags: ['Visitor tag'] }
  const { submission } = await (await request('/api/submissions', 'POST', input)).json()
  const review = {
    title: '  Reviewed title  ', url: 'https://REVIEWED.example:443/', description: ' Reviewed description ',
    categoryIds: ['learning', 'design', 'learning'], tags: [' Reviewed tag ', 'reviewed TAG', 'AI'],
    iconUrl: 'https://icons.example.com/review.svg#preview',
  }
  const approved = await request(`/api/submissions/${submission.id}/approve`, 'POST', review, cookie)
  assert.equal(approved.status, 200)
  const { bookmark } = await approved.json()
  assert.equal(bookmark.title, 'Reviewed title')
  assert.equal(bookmark.url, 'https://reviewed.example')
  assert.equal(bookmark.description, 'Reviewed description')
  assert.equal(bookmark.categoryId, 'learning')
  assert.deepEqual(bookmark.categoryIds, ['learning', 'design'])
  assert.deepEqual(bookmark.tags.map((tag: { name: string }) => tag.name), ['AI', 'Reviewed tag'])
  assert.equal(bookmark.iconUrl, 'https://icons.example.com/review.svg')
  assert.equal(bookmark.createdBy, null)
  assert.equal(bookmark.anonymousContributor, true)
  assert.deepEqual(bookmark.editedBy, ['admin'])
  assert.equal(bookmark.pinned, false)
  assert.equal(bookmark.clicks, 0)
  const inbox = await (await request('/api/submissions', 'GET', undefined, cookie)).json()
  assert.deepEqual(inbox.submissions.find((item: { id: string }) => item.id === submission.id), { ...submission, status: 'approved' })
  assert.equal((await request(`/api/submissions/${submission.id}/approve`, 'POST', { title: 'A second review' }, cookie)).status, 409)
  assert.equal((await db.all('SELECT id FROM bookmarks WHERE source_submission_id = ?', [submission.id])).length, 1)
  const publicData = await (await request('/api/bootstrap')).json()
  assert.ok(publicData.bookmarks.some((item: { id: string }) => item.id === bookmark.id))
  assert.ok(publicData.tags.every((tag: { name: string }) => tag.name !== 'Visitor tag'))
})

test('partial and empty approval bodies keep omitted fields and accept the legacy single category field', async t => {
  const { db, request, login } = setup()
  t.after(() => db.close())
  const cookie = await login()
  const input = { title: 'Partial review', url: 'https://partial-review.example', description: 'Keep this description', categoryIds: ['explore', 'development'], tags: ['Keep this tag'] }
  const { submission } = await (await request('/api/submissions', 'POST', input)).json()
  const result = await request(`/api/submissions/${submission.id}/approve`, 'POST', { categoryId: 'learning' }, cookie)
  assert.equal(result.status, 200)
  const { bookmark } = await result.json()
  assert.deepEqual(bookmark.categoryIds, ['learning'])
  assert.equal(bookmark.title, input.title)
  assert.equal(bookmark.description, input.description)
  assert.deepEqual(bookmark.tags, submission.tags)
  assert.equal(bookmark.iconUrl, null)
  const second = await (await request('/api/submissions', 'POST', { ...input, url: 'https://empty-review.example' })).json()
  const unchanged = await request(`/api/submissions/${second.submission.id}/approve`, 'POST', {}, cookie)
  assert.equal(unchanged.status, 200)
  const original = (await unchanged.json()).bookmark
  assert.deepEqual(original.categoryIds, input.categoryIds)
  assert.deepEqual(original.tags, second.submission.tags)
  assert.equal(original.anonymousContributor, true)
  assert.deepEqual(original.editedBy, [])
})

test('invalid review data and duplicate final URLs leave the recommendation pending and create no partial bookmark', async t => {
  const { db, request, login } = setup()
  t.after(() => db.close())
  const cookie = await login()
  const input = { title: 'Review validation', url: 'https://review-validation.example', categoryIds: ['explore'], tags: ['Original private tag'] }
  const { submission } = await (await request('/api/submissions', 'POST', input)).json()
  const path = `/api/submissions/${submission.id}/approve`
  for (const body of [
    null, [], 'review', { title: '' }, { title: 'x'.repeat(81) }, { description: 'x'.repeat(301) },
    { url: 'javascript:alert(1)' }, { url: 'https://user:password@example.com' },
    { categoryIds: [] }, { categoryIds: ['missing'], tags: ['Must not create'] }, { categoryId: 'missing' },
    { tags: 'invalid' }, { tags: [''] }, { tags: Array.from({ length: 13 }, (_, index) => `Review tag ${index}`) },
    { iconUrl: 'https://127.0.0.1/logo.png' }, { iconUrl: 'http://icons.example.com/logo.png' },
    { createdBy: 'forged' }, { pinned: true }, { status: 'approved' },
  ]) {
    assert.equal((await request(path, 'POST', body, cookie)).status, 400, JSON.stringify(body))
  }
  assert.equal((await request(path, 'POST', { title: 'Review' }, cookie, { 'Content-Type': 'text/plain' })).status, 400)
  assert.equal((await request(path, 'POST', { url: 'https://github.com/', tags: ['Must not create'] }, cookie)).status, 409)
  assert.deepEqual((await (await request('/api/submissions', 'GET', undefined, cookie)).json()).submissions[0], submission)
  assert.equal((await db.all('SELECT id FROM bookmarks')).length, 21)
  assert.equal((await db.all('SELECT id FROM operations')).length, 0)
  assert.equal((await db.all('SELECT id FROM operation_guards')).length, 0)
  assert.equal(await db.get('SELECT id FROM tags WHERE name = ?', ['Must not create']), undefined)
  // A site collected after submission can still be reviewed with a corrected URL.
  assert.equal((await request('/api/bookmarks', 'POST', input, cookie)).status, 201)
  const approved = await request(path, 'POST', { url: 'https://corrected-review.example', tags: [] }, cookie)
  assert.equal(approved.status, 200)
  const { bookmark } = await approved.json()
  assert.equal(bookmark.url, 'https://corrected-review.example')
  assert.deepEqual(bookmark.tags, [])
})

test('validates URLs and categories, prevents duplicates, and allows category creation', async t => {
  const { db, request, login } = setup()
  t.after(() => db.close())
  const cookie = await login()
  const input = { title: 'My site', url: 'https://example.com', description: '', categoryId: 'explore' }
  assert.equal((await request('/api/bookmarks', 'POST', { ...input, url: 'javascript:alert(1)' }, cookie)).status, 400)
  assert.equal((await request('/api/bookmarks', 'POST', { ...input, categoryId: 'missing' }, cookie)).status, 400)
  const category = await (await request('/api/categories', 'POST', { name: '我的收藏' }, cookie)).json()
  assert.equal(category.category.sortOrder, 5)
  assert.equal((await request('/api/categories', 'POST', { name: '我的收藏' }, cookie)).status, 409)
  const created = await request('/api/bookmarks', 'POST', { ...input, categoryId: category.category.id }, cookie)
  assert.equal(created.status, 201)
  assert.equal((await request('/api/bookmarks', 'POST', input, cookie)).status, 409)
  const { bookmark } = await created.json()
  assert.equal((await request(`/api/bookmarks/${bookmark.id}`, 'PATCH', { clicks: 999 }, cookie)).status, 400)
})

test('login and recommendation endpoints apply basic rate limits', async t => {
  const { db, request } = setup()
  t.after(() => db.close())
  for (let index = 0; index < 12; index++) await request('/api/auth/login', 'POST', { username: 'admin', password: 'wrong' })
  const response = await request('/api/auth/login', 'POST', { username: 'admin', password: 'wrong' })
  assert.equal(response.status, 429)
  assert.ok(Number(response.headers.get('retry-after')) > 0)
  const visitorCookie = (await request('/api/bootstrap')).headers.get('set-cookie')!.split(';')[0]
  for (let index = 0; index < 5; index++) {
    assert.equal((await request('/api/submissions', 'POST', { title: 'Site', url: `https://example${index}.com`, categoryId: 'explore' }, visitorCookie)).status, 201)
  }
  assert.equal((await request('/api/submissions', 'POST', { title: 'Site', url: 'https://limited.example', categoryId: 'explore' }, visitorCookie)).status, 429)
})

test('SQLite persists changes and never reseeds an intentionally emptied collection', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'bookmark-s-test-'))
  const filename = join(directory, 'data.sqlite')
  let db = createSqliteDatabase(filename)
  try {
    await db.run('UPDATE bookmarks SET clicks = 99999 WHERE id = ?', ['github'])
    db.close()
    db = createSqliteDatabase(filename)
    assert.equal((await db.get<{ clicks: number }>('SELECT clicks FROM bookmarks WHERE id = ?', ['github']))?.clicks, 99999)
    await db.run('DELETE FROM bookmarks')
    db.close()
    db = createSqliteDatabase(filename)
    assert.equal((await db.all('SELECT id FROM bookmarks')).length, 0)
  } finally {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('Cloudflare migration and local initialization produce the same schema and seed collection', async t => {
  const local = createSqliteDatabase(':memory:')
  const migration = new DatabaseSync(':memory:')
  t.after(() => { local.close(); migration.close() })
  migration.exec(readFileSync(new URL('../migrations/0001_initial.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0002_tags.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0003_accounts.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0004_site_permissions.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0005_collections_preferences.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0006_operations.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0007_category_operations.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0008_personal_favorites.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0009_bookmark_icons.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0010_user_groups.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0011_scoped_pin_permissions.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0012_group_site_permissions.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0013_bookmark_comments.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0014_bookmark_comment_likes.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0015_bookmark_votes.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0016_account_management.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0017_user_levels.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0018_revoked_sessions.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0019_linuxdo_login.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0020_bookmark_recent_visits.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0021_level_groups.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0022_remove_regular_group.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0023_nsfw_preferences.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0024_group_permissions_and_quotas.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0025_bookmark_tag_quotas.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0026_user_registration_method.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0027_registration_setup.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0028_unlimited_bookmark_tags.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0029_bookmark_submission_permissions.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0030_bookmark_review_and_inbox.sql', import.meta.url), 'utf8'))
  migration.exec(readFileSync(new URL('../migrations/0031_linuxdo_initial_levels.sql', import.meta.url), 'utf8'))
  for (const table of ['settings', 'categories', 'submissions', 'bookmarks', 'tags', 'bookmark_tags', 'submission_tags', 'users', 'user_groups', 'user_group_members', 'bookmark_categories', 'submission_categories', 'bookmark_editors', 'user_blocked_tags', 'owner_auth', 'operations', 'operation_changes', 'operation_tag_changes', 'operation_submission_changes', 'bookmark_revisions', 'operation_guards', 'operation_category_changes', 'user_favorites', 'favorite_revert_stash']) {
    assert.deepEqual(await local.all(`PRAGMA table_info(${table})`), migration.prepare(`PRAGMA table_info(${table})`).all())
  }
  for (const sql of [
    'SELECT * FROM bookmark_comments ORDER BY id',
    'SELECT * FROM bookmark_comment_revert_stash ORDER BY guard_id,id',
    'SELECT * FROM bookmark_comment_likes ORDER BY comment_id,user_id',
    'SELECT * FROM bookmark_comment_like_revert_stash ORDER BY guard_id,comment_id,user_id',
    'SELECT * FROM bookmark_votes ORDER BY bookmark_id,user_id',
    'SELECT * FROM bookmark_vote_revert_stash ORDER BY guard_id,bookmark_id,user_id',
    'SELECT * FROM account_admin_events ORDER BY id',
    'SELECT * FROM user_levels ORDER BY user_id',
    'SELECT * FROM user_level_progress ORDER BY user_id',
    'SELECT * FROM effective_user_group_members ORDER BY user_id,group_id',
    'SELECT * FROM user_nsfw_opt_ins ORDER BY user_id',
    'SELECT * FROM revoked_sessions ORDER BY fingerprint',
    'SELECT * FROM linuxdo_login_states ORDER BY fingerprint',
    'SELECT * FROM linuxdo_registration_states ORDER BY fingerprint',
    'SELECT * FROM bookmark_recent_visits ORDER BY visited_at,bookmark_id',
    'SELECT id,submitter_id,rejection_reason FROM submissions ORDER BY id',
    'SELECT * FROM user_inbox_messages ORDER BY id',
    'SELECT * FROM settings ORDER BY key',
    'SELECT * FROM categories ORDER BY id',
    'SELECT id,title,url,description,category_id,clicks,pinned,source_submission_id,created_by,icon_url FROM bookmarks ORDER BY id',
    'SELECT * FROM users ORDER BY id',
    'SELECT id,name,description,permissions,is_system,is_default,bookmark_limit,comment_limit,favorite_limit,tag_limit,tag_limit_unlimited FROM user_groups ORDER BY id',
    'SELECT * FROM user_group_members ORDER BY user_id,group_id',
    'SELECT * FROM bookmark_categories ORDER BY bookmark_id,category_id',
    'SELECT * FROM submission_categories ORDER BY submission_id,category_id',
    'SELECT * FROM bookmark_editors ORDER BY bookmark_id,username',
    'SELECT * FROM user_blocked_tags ORDER BY user_id,tag_id',
    'SELECT * FROM user_favorites ORDER BY user_id,bookmark_id',
    'SELECT * FROM favorite_revert_stash ORDER BY guard_id,user_id,bookmark_id',
    'SELECT * FROM owner_auth ORDER BY id',
    'SELECT * FROM operations ORDER BY id',
    'SELECT * FROM bookmark_revisions ORDER BY bookmark_id',
    'SELECT * FROM tags ORDER BY id',
    'SELECT * FROM bookmark_tags ORDER BY bookmark_id,tag_id',
    'SELECT * FROM submission_tags ORDER BY submission_id,tag_id',
    "SELECT name,sql FROM sqlite_master WHERE type IN ('index','trigger') ORDER BY name",
  ]) {
    assert.deepEqual(await local.all(sql), migration.prepare(sql).all())
  }
})
