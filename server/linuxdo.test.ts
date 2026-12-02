import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from './app.js'
import { createSqliteDatabase } from './sqlite.js'
import { externalLoginStartPath, linuxDoCallbackPath } from '../shared/linuxdo-login.js'

const origin = 'https://bookmarks.example.com'
const startPath = `${externalLoginStartPath}?provider=linuxdo`
const authConfig = { adminUsername: 'admin', adminPassword: 'local-admin-test-password', sessionSecret: 'linuxdo-test-secret-at-least-32-characters' }

function cookie(response: Response, name: string) {
  return response.headers.getSetCookie().find(value => value.startsWith(`${name}=`))?.split(';', 1)[0]
}

function setup(t: TestContext) {
  const db = createSqliteDatabase(':memory:')
  t.after(() => db.close())
  let upstreamCalls = 0
  let profile: Record<string, unknown> = { id: 4987, username: 'Reno_Dev', name: '论坛显示名', active: true, trust_level: 4, api_key: 'unused-fixture' }
  let unavailable = false
  const app = createApp(db, {
    ...authConfig, publicOrigin: origin,
    linuxDo: { clientId: 'fixture-client', clientSecret: 'fixture-secret', fetcher: async (url, init) => {
      upstreamCalls++
      assert.equal(init?.redirect, 'error')
      const headers = new Headers(init?.headers)
      if (url === 'https://connect.linux.do/oauth2/token') {
        assert.equal(init?.method, 'POST')
        assert.equal(headers.get('Authorization'), `Basic ${btoa('fixture-client:fixture-secret')}`)
        assert.ok(init.body instanceof URLSearchParams)
        assert.equal(init.body.get('grant_type'), 'authorization_code')
        assert.equal(init.body.get('redirect_uri'), `${origin}${linuxDoCallbackPath}`)
        assert.equal(init.body.get('code'), 'fixture-code')
        return unavailable ? new Response(null, { status: 503 }) : Response.json({ access_token: 'fixture-access-token' })
      }
      assert.equal(url, 'https://connect.linux.do/api/user')
      assert.equal(headers.get('Authorization'), 'Bearer fixture-access-token')
      return Response.json(profile)
    } },
  })
  const request = (path: string, init?: RequestInit) => app.request(`${origin}${path}`, init)
  async function begin(bookmark?: string) {
    const response = await request(startPath + (bookmark ? `&${new URLSearchParams({ bookmark })}` : ''))
    assert.equal(response.status, 302)
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    const authorize = new URL(response.headers.get('Location')!)
    assert.equal(authorize.origin + authorize.pathname, 'https://connect.linux.do/oauth2/authorize')
    assert.equal(authorize.searchParams.get('redirect_uri'), `${origin}${linuxDoCallbackPath}`)
    assert.equal(authorize.searchParams.get('scope'), 'user')
    const state = authorize.searchParams.get('state')!
    assert.match(state, /^[A-Za-z0-9_-]{43}$/)
    const stateCookie = cookie(response, '__Host-bookmark_s_linuxdo')!
    assert.ok(stateCookie)
    const attributes = response.headers.getSetCookie().find(value => value.startsWith(stateCookie))!.split('; ')
    for (const attribute of ['Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax']) assert.ok(attributes.includes(attribute))
    return { state, stateCookie }
  }
  function callback(flow: Awaited<ReturnType<typeof begin>>, result: Record<string, string> = { code: 'fixture-code' }, browserCookie = flow.stateCookie) {
    const params = new URLSearchParams({ state: flow.state, ...result })
    return request(`${linuxDoCallbackPath}?${params}`, { headers: { Cookie: browserCookie, 'Sec-Fetch-Site': 'cross-site' } })
  }
  async function loginOwner() {
    const response = await request('/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: authConfig.adminUsername, password: authConfig.adminPassword }),
    })
    assert.equal(response.status, 200)
    return cookie(response, 'bookmark_s_session')!
  }
  return { db, begin, callback, request, loginOwner, calls: () => upstreamCalls, failUpstream: () => { unavailable = true }, changeProfile: (value: typeof profile) => { profile = value } }
}

test('Linux DO advertises only with a configured client and HTTPS or loopback origin', async t => {
  const db = createSqliteDatabase(':memory:')
  t.after(() => db.close())
  for (const publicOrigin of [undefined, 'http://bookmarks.example.com']) {
    const app = createApp(db, { ...authConfig, publicOrigin, linuxDo: { clientId: 'fixture', clientSecret: 'fixture' } })
    const bootstrap = await app.request(`${origin}/api/bootstrap`)
    assert.equal((await bootstrap.json()).loginProviders, undefined)
    assert.equal((await app.request(`${origin}${startPath}`)).status, 404)
  }
})

test('Linux DO uses single-use browser-bound state and provisions a level-zero account with the forum username', async t => {
  const { db, request, begin, callback, calls, changeProfile } = setup(t)
  const bootstrap = await request('/api/bootstrap')
  assert.deepEqual((await bootstrap.json()).loginProviders, [{ id: 'linuxdo', name: 'Linux DO' }])
  assert.equal((await request(startPath, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403)
  const first = await begin('github')
  const other = await begin()
  assert.equal((await callback(first, undefined, other.stateCookie)).headers.get('Location'), '/?linuxdo=expired')
  assert.equal(calls(), 0)
  const result = await callback(first)
  assert.equal(result.status, 303)
  assert.equal(result.headers.get('Location'), '/?linuxdo=success&loginBookmark=github')
  const session = cookie(result, 'bookmark_s_session')!
  assert.ok(session)
  assert.equal((await callback(first)).headers.get('Location'), '/?linuxdo=expired')
  assert.equal(calls(), 2)
  const { user, levelProgress } = await (await request('/api/bootstrap', { headers: { Cookie: session } })).json()
  assert.equal(user.username, 'Reno_Dev')
  assert.equal(user.role, 'user')
  assert.equal(user.isOwner, false)
  assert.deepEqual(user.groups.map((group: { id: string }) => group.id), ['group-level-0'])
  assert.equal(levelProgress.level, 0)
  const record = await db.get<{ identity: string; password: string }>('SELECT linuxdo_id AS identity, password_hash AS password FROM users WHERE id = ?', [user.id])
  assert.deepEqual({ ...record }, { identity: '4987', password: '' })
  changeProfile({ id: '4987', username: 'renamed', active: true })
  const again = await callback(await begin())
  const next = cookie(again, 'bookmark_s_session')!
  const nextUser = (await (await request('/api/bootstrap', { headers: { Cookie: next } })).json()).user
  assert.equal(nextUser.id, user.id)
  assert.equal(nextUser.username, user.username)
  assert.equal((await db.get<{ count: number }>('SELECT COUNT(*) AS count FROM users'))?.count, 1)
})

test('Linux DO allows existing users in private mode and denies new, disabled and inactive accounts', async t => {
  const { db, request, begin, callback, changeProfile } = setup(t)
  await callback(await begin())
  await db.run("UPDATE settings SET value = 'private' WHERE key = 'site_mode'")
  const guest = await (await request('/api/bootstrap')).json()
  assert.equal(guest.canViewContent, false)
  assert.equal(guest.loginProviders[0].id, 'linuxdo')
  assert.equal((await callback(await begin())).headers.get('Location'), '/?linuxdo=success')
  changeProfile({ id: 4988, username: 'new-member', active: true })
  assert.equal((await callback(await begin())).headers.get('Location'), '/?linuxdo=signup-closed')
  await db.run("UPDATE settings SET value = 'public' WHERE key = 'site_mode'")
  await db.run("UPDATE users SET disabled_at = '2026-01-01' WHERE linuxdo_id = '4987'")
  changeProfile({ id: 4987, username: 'disabled', active: true })
  assert.equal((await callback(await begin())).headers.get('Location'), '/?linuxdo=denied')
  changeProfile({ id: 4988, username: 'inactive', active: false })
  assert.equal((await callback(await begin())).headers.get('Location'), '/?linuxdo=denied')
  assert.equal((await db.get<{ count: number }>('SELECT COUNT(*) AS count FROM users'))?.count, 1)
})

test('concurrent Linux DO signups for one identity establish one account and one group membership', async t => {
  const { db, begin, callback, changeProfile } = setup(t)
  changeProfile({ id: 4989, username: 'ordinary-member', active: true })
  const flows = await Promise.all([begin(), begin()])
  for (const result of await Promise.all(flows.map(flow => callback(flow)))) {
    assert.equal(result.headers.get('Location'), '/?linuxdo=success')
    assert.ok(cookie(result, 'bookmark_s_session'))
  }
  const stored = await db.all<{ username: string; linuxdo_id: string }>('SELECT username,linuxdo_id FROM users')
  assert.deepEqual(stored.map(record => ({ ...record })), [{ username: 'ordinary-member', linuxdo_id: '4989' }])
  assert.equal((await db.get<{ count: number }>("SELECT COUNT(*) AS count FROM effective_user_group_members WHERE group_id = 'group-level-0'"))?.count, 1)
  assert.equal((await db.get<{ count: number }>('SELECT COUNT(*) AS count FROM user_group_members'))?.count, 0)
})

test('Linux DO cancellation, expiry and upstream failures return safe retry results', async t => {
  const { db, begin, callback, calls, failUpstream } = setup(t)
  const cancelled = await callback(await begin(), { error: 'access_denied', error_description: 'sensitive details' })
  assert.equal(cancelled.headers.get('Location'), '/?linuxdo=cancelled')
  const expired = await begin()
  await db.run('UPDATE linuxdo_login_states SET expires_at = 0')
  assert.equal((await callback(expired)).headers.get('Location'), '/?linuxdo=expired')
  assert.equal(calls(), 0)
  failUpstream()
  assert.equal((await callback(await begin())).headers.get('Location'), '/?linuxdo=unavailable')
  assert.equal(calls(), 1)
  assert.equal((await db.get<{ count: number }>('SELECT COUNT(*) AS count FROM users'))?.count, 0)
})

test('Linux DO rejects forum usernames reserved by a password account or the site owner', async t => {
  const { db, begin, callback, changeProfile } = setup(t)
  await db.run("INSERT INTO users (id,username,username_key,password_hash) VALUES ('local','reno_dev','reno_dev','local-test-hash')")
  const result = await callback(await begin())
  assert.equal(result.headers.get('Location'), '/?linuxdo=name-conflict')
  assert.equal(cookie(result, 'bookmark_s_session'), undefined)
  const account = await db.get<{ linuxdo_id: string | null }>("SELECT linuxdo_id FROM users WHERE id = 'local'")
  assert.equal(account?.linuxdo_id, null)
  assert.equal((await db.get<{ count: number }>('SELECT COUNT(*) AS count FROM users'))?.count, 1)
  changeProfile({ id: 4988, username: 'ADMIN', active: true })
  assert.equal((await callback(await begin())).headers.get('Location'), '/?linuxdo=name-conflict')
})

test('Linux DO needs a usable forum username to register a new account', async t => {
  const { db, begin, callback, changeProfile } = setup(t)
  for (const username of [undefined, '@bad', 'two names']) {
    changeProfile({ id: 4987, username, active: true })
    const result = await callback(await begin())
    assert.equal(result.headers.get('Location'), '/?linuxdo=unavailable')
    assert.equal(cookie(result, 'bookmark_s_session'), undefined)
  }
  assert.equal((await db.get<{ count: number }>('SELECT COUNT(*) AS count FROM users'))?.count, 0)
})

test('only site settings managers can independently control Linux DO login and registration', async t => {
  const { begin, callback, request, loginOwner, calls, changeProfile } = setup(t)
  const owner = await loginOwner()
  const settingsPath = '/api/settings/auth'
  const patch = (body: object, actor?: string) => request(settingsPath, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', ...(actor ? { Cookie: actor } : {}) }, body: JSON.stringify(body),
  })
  assert.equal((await patch({ signupEnabled: false })).status, 401)
  assert.equal((await patch({ signupEnabled: '0' }, owner)).status, 400)
  assert.equal((await patch({ configured: false }, owner)).status, 400)
  const existing = await callback(await begin())
  const member = cookie(existing, 'bookmark_s_session')!
  assert.ok(member)
  assert.equal((await patch({ signupEnabled: false }, member)).status, 403)
  assert.equal((await request(settingsPath, { headers: { Cookie: member } })).status, 403)
  assert.equal((await (await request('/api/bootstrap')).json()).linuxDoSettings, undefined)

  const closed = await patch({ signupEnabled: false }, owner)
  assert.deepEqual(await closed.json(), { configured: true, loginEnabled: true, signupEnabled: false })
  assert.equal((await callback(await begin())).headers.get('Location'), '/?linuxdo=success')
  changeProfile({ id: 4988, username: 'new-member', active: true })
  assert.equal((await callback(await begin())).headers.get('Location'), '/?linuxdo=signup-closed')

  const pending = await begin('github')
  const before = calls()
  const disabled = await patch({ loginEnabled: false, signupEnabled: true }, owner)
  assert.deepEqual(await disabled.json(), { configured: true, loginEnabled: false, signupEnabled: true })
  assert.equal((await (await request('/api/bootstrap')).json()).loginProviders, undefined)
  assert.equal((await request(startPath)).status, 404)
  assert.equal((await callback(pending)).headers.get('Location'), '/?linuxdo=unavailable&loginBookmark=github')
  assert.equal(calls(), before)
  assert.equal((await patch({ loginEnabled: true }, owner)).status, 200)
  assert.equal((await callback(await begin())).headers.get('Location'), '/?linuxdo=success')
})

test('public registration lock overrides Linux DO signup and preserves existing logins and managed accounts', async t => {
  const { begin, callback, request, loginOwner, changeProfile } = setup(t)
  const owner = await loginOwner()
  const patch = (body: object, actor?: string) => request('/api/settings', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', ...(actor ? { Cookie: actor } : {}) }, body: JSON.stringify(body),
  })
  const existing = await callback(await begin())
  const user = cookie(existing, 'bookmark_s_session')!
  assert.ok(user)
  assert.equal((await patch({ registrationDisabled: true })).status, 401)
  assert.equal((await patch({ registrationDisabled: true }, user)).status, 403)
  assert.equal((await patch({ registrationDisabled: 'true' }, owner)).status, 400)

  const pending = await begin()
  const closed = await patch({ registrationDisabled: true }, owner)
  assert.deepEqual(await closed.json(), { siteMode: 'public', cacheSiteIcons: true, registrationDisabled: true })
  const guest = await (await request('/api/bootstrap')).json()
  assert.equal(guest.canViewContent, true)
  assert.equal(guest.loginProviders[0].id, 'linuxdo')
  assert.equal((await callback(await begin())).headers.get('Location'), '/?linuxdo=success')

  changeProfile({ id: 4988, username: 'new-member', active: true })
  const rejected = await callback(pending)
  assert.equal(rejected.headers.get('Location'), '/?linuxdo=signup-closed')
  assert.equal(cookie(rejected, 'bookmark_s_session'), undefined)
  const managed = await request('/api/users', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: owner },
    body: JSON.stringify({ username: 'managed-user', password: 'a-fixture-user-password' }),
  })
  assert.equal(managed.status, 201)

  assert.equal((await patch({ siteMode: 'private' }, owner)).status, 200)
  assert.equal((await (await patch({ siteMode: 'public' }, owner)).json()).registrationDisabled, true)
  assert.equal((await callback(await begin())).headers.get('Location'), '/?linuxdo=signup-closed')
  assert.equal((await patch({ registrationDisabled: false }, owner)).status, 200)
  assert.equal((await callback(await begin())).headers.get('Location'), '/?linuxdo=success')
})
