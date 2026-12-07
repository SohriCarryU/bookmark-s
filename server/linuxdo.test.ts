import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from './app.js'
import { createSqliteDatabase } from './sqlite.js'
import { externalLoginStartPath, linuxDoCallbackPath, linuxDoRegistrationPath } from '../shared/linuxdo-login.js'

const origin = 'https://bookmarks.example.com'
const startPath = `${externalLoginStartPath}?provider=linuxdo`
const authConfig = { adminUsername: 'admin', adminPassword: 'local-admin-test-password', sessionSecret: 'linuxdo-test-secret-at-least-32-characters' }
const registryCookie = '__Host-bookmark_s_linuxdo_register'
const accountPassword = 'new-site-password-for-fixture'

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
  async function complete(authorization: Response, body: object = { password: accountPassword }, extraHeaders: HeadersInit = {}) {
    const headers = new Headers(extraHeaders)
    headers.set('Content-Type', 'application/json')
    const ticket = cookie(authorization, registryCookie)
    if (ticket) headers.set('Cookie', ticket)
    const state = ticket ? await (await request('/api/bootstrap', { headers: { Cookie: ticket } })).json() : undefined
    return request(linuxDoRegistrationPath, { method: 'POST', headers,
      body: JSON.stringify({ registrationId: state?.linuxDoRegistration?.id, ...body }) })
  }
  async function register() {
    const authorization = await callback(await begin())
    assert.equal(authorization.headers.get('Location'), '/?linuxdo=register')
    const response = await complete(authorization)
    assert.equal(response.status, 201)
    return response
  }
  return { db, begin, callback, complete, register, request, loginOwner, calls: () => upstreamCalls,
    failUpstream: () => { unavailable = true }, changeProfile: (value: typeof profile) => { profile = value } }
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
  const { db, request, begin, callback, complete, calls, changeProfile, loginOwner } = setup(t)
  const bootstrap = await request('/api/bootstrap')
  assert.deepEqual((await bootstrap.json()).loginProviders, [{ id: 'linuxdo', name: 'Linux DO' }])
  assert.equal((await request(startPath, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403)
  const first = await begin('github')
  const other = await begin()
  assert.equal((await callback(first, undefined, other.stateCookie)).headers.get('Location'), '/?linuxdo=expired')
  assert.equal(calls(), 0)
  const result = await callback(first)
  assert.equal(result.status, 303)
  assert.equal(result.headers.get('Location'), '/?linuxdo=register&loginBookmark=github')
  assert.equal(cookie(result, 'bookmark_s_session'), undefined)
  assert.equal(await db.get('SELECT id FROM users'), undefined)
  const ticket = cookie(result, registryCookie)!
  assert.ok(ticket)
  assert.ok(result.headers.getSetCookie().some(value => value.startsWith(ticket) && /; HttpOnly/.test(value) && /; Secure/.test(value)))
  assert.equal((await (await request('/api/bootstrap')).json()).linuxDoRegistration, undefined)
  const pending = await (await request('/api/bootstrap', { headers: { Cookie: ticket } })).json()
  assert.match(pending.linuxDoRegistration.id, /^[A-Za-z0-9_-]{43}$/)
  assert.deepEqual(pending.linuxDoRegistration, { id: pending.linuxDoRegistration.id, username: 'Reno_Dev', bookmarkId: 'github' })
  assert.equal(pending.user, null)
  assert.equal((await complete(result, { username: 'someone-else', password: accountPassword })).status, 400)
  assert.equal((await complete(result, { password: 'short' })).status, 400)
  assert.equal((await complete(result, { password: accountPassword }, { Origin: 'https://other.invalid' })).status, 403)
  const completed = await complete(result)
  assert.equal(completed.status, 201)
  const session = cookie(completed, 'bookmark_s_session')!
  assert.ok(session)
  assert.equal((await complete(result)).status, 401)
  assert.equal((await callback(first)).headers.get('Location'), '/?linuxdo=expired')
  assert.equal(calls(), 2)
  const { user, levelProgress } = await (await request('/api/bootstrap', { headers: { Cookie: session } })).json()
  assert.equal(user.username, 'Reno_Dev')
  assert.equal(user.role, 'user')
  assert.equal(user.isOwner, false)
  assert.equal(user.registrationMethod, undefined)
  assert.deepEqual(user.groups.map((group: { id: string }) => group.id), ['group-level-0'])
  assert.equal(levelProgress.level, 0)
  const record = await db.get<{ identity: string; password: string; method: string }>(
    'SELECT linuxdo_id AS identity,password_hash AS password,registration_method AS method FROM users WHERE id = ?', [user.id],
  )
  assert.equal(record?.identity, '4987')
  assert.equal(record?.method, 'linuxdo')
  assert.match(record?.password ?? '', /^pbkdf2-sha256\$/)
  const passwordLogin = await request('/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'reno_dev', password: accountPassword }),
  })
  assert.equal(passwordLogin.status, 200)
  assert.equal((await passwordLogin.json()).user.id, user.id)
  changeProfile({ id: '4987', username: 'renamed', active: true })
  const again = await callback(await begin())
  const next = cookie(again, 'bookmark_s_session')!
  const nextUser = (await (await request('/api/bootstrap', { headers: { Cookie: next } })).json()).user
  assert.equal(nextUser.id, user.id)
  assert.equal(nextUser.username, user.username)
  assert.equal((await db.get<{ count: number }>('SELECT COUNT(*) AS count FROM users'))?.count, 1)
  const owner = await loginOwner()
  const directory = await request('/api/users/directory?registrationMethod=linuxdo', { headers: { Cookie: owner } })
  assert.equal(directory.status, 200)
  const filtered = await directory.json()
  assert.equal(filtered.total, 1)
  assert.equal(filtered.users[0].id, user.id)
  assert.equal(filtered.users[0].registrationMethod, 'linuxdo')
  assert.equal(filtered.users[0].linuxdo_id, undefined)
})

test('Linux DO allows existing users in private mode and denies new, disabled and inactive accounts', async t => {
  const { db, request, begin, callback, register, changeProfile } = setup(t)
  await register()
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

test('concurrent Linux DO signups for one identity establish one account and one initial level', async t => {
  const { db, begin, callback, complete, changeProfile, request, loginOwner } = setup(t)
  const owner = await loginOwner()
  assert.equal((await request('/api/settings/auth', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: owner },
    body: JSON.stringify({ initialLevelMode: 'match' }),
  })).status, 200)
  changeProfile({ id: 4989, username: 'ordinary-member', active: true, trust_level: 4 })
  const flows = await Promise.all([begin(), begin()])
  const authorized = await Promise.all(flows.map(flow => callback(flow)))
  for (const result of authorized) {
    assert.equal(result.headers.get('Location'), '/?linuxdo=register')
    assert.equal(cookie(result, 'bookmark_s_session'), undefined)
  }
  const finished = await Promise.all([complete(authorized[0]), complete(authorized[0]), complete(authorized[1])])
  assert.deepEqual(finished.map(response => response.status).sort(), [201, 401, 401])
  assert.equal(finished.filter(response => cookie(response, 'bookmark_s_session')).length, 1)
  const stored = await db.all<{ username: string; linuxdo_id: string }>('SELECT username,linuxdo_id FROM users')
  assert.deepEqual(stored.map(record => ({ ...record })), [{ username: 'ordinary-member', linuxdo_id: '4989' }])
  assert.equal((await db.get<{ count: number }>("SELECT COUNT(*) AS count FROM effective_user_group_members WHERE group_id = 'group-level-3'"))?.count, 1)
  assert.deepEqual((await db.all<{ level: number }>('SELECT level FROM user_levels')).map(row => row.level), [3])
  assert.equal((await db.get<{ count: number }>('SELECT COUNT(*) AS count FROM user_group_members'))?.count, 0)
})

for (const [mode, samples] of [
  ['match', [[0, 0], [1, 1], [2, 2], [3, 3], [4, 3], [undefined, 0], ['4', 0]]],
  ['minus-one', [[0, 0], [1, 0], [2, 1], [3, 2], [4, 3], [-1, 0], [2.5, 0]]],
] as const) {
  test(`Linux DO new account levels follow the ${mode} policy and the verified trust level`, async t => {
    const { request, register, loginOwner, changeProfile } = setup(t)
    const owner = await loginOwner()
    const saved = await request('/api/settings/auth', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: owner },
      body: JSON.stringify({ initialLevelMode: mode }),
    })
    assert.equal(saved.status, 200)
    assert.equal((await saved.json()).initialLevelMode, mode)
    for (const [index, [trustLevel, expected]] of samples.entries()) {
      changeProfile({ id: 6000 + index, username: `level-test-${index}`, active: true, trust_level: trustLevel })
      const completed = await register()
      const { user } = await completed.json()
      assert.deepEqual(user.groups.map((group: { id: string }) => group.id), [`group-level-${expected}`])
      assert.equal(user.role, 'user')
      const session = cookie(completed, 'bookmark_s_session')!
      const progress = await (await request('/api/me/level', { headers: { Cookie: session } })).json()
      assert.equal(progress.level, expected)
      assert.equal(progress.approvedSites, 0)
    }
  })
}

test('initial levels use the policy at registration completion and apply only to new accounts', async t => {
  const { begin, callback, complete, changeProfile, request, loginOwner } = setup(t)
  const owner = await loginOwner()
  const patchMode = (mode: string) => request('/api/settings/auth', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: owner },
    body: JSON.stringify({ initialLevelMode: mode }),
  })
  const authorization = await callback(await begin())
  assert.equal(authorization.headers.get('Location'), '/?linuxdo=register')
  assert.equal((await complete(authorization, { password: accountPassword, trust_level: 4 })).status, 400)
  assert.equal((await complete(authorization, { password: accountPassword, level: 4 })).status, 400)
  assert.equal((await patchMode('match')).status, 200)
  // The pending authorization retains the profile originally verified by the provider.
  changeProfile({ id: 4987, username: 'Reno_Dev', active: true, trust_level: 0 })
  const completed = await complete(authorization)
  assert.equal(completed.status, 201)
  const { user } = await completed.json()
  assert.equal(user.groups[0].id, 'group-level-3')
  assert.equal((await patchMode('zero')).status, 200)
  const login = await callback(await begin())
  assert.equal(login.headers.get('Location'), '/?linuxdo=success')
  const session = cookie(login, 'bookmark_s_session')!
  const result = await (await request('/api/bootstrap', { headers: { Cookie: session } })).json()
  assert.equal(result.user.id, user.id)
  assert.equal(result.levelProgress.level, 3)
})

test('a stale Linux DO form cannot configure another identity authorized in the same browser', async t => {
  const { db, begin, callback, complete, request, changeProfile } = setup(t)
  const first = await callback(await begin())
  const state = await (await request('/api/bootstrap', { headers: { Cookie: cookie(first, registryCookie)! } })).json()
  changeProfile({ id: 4989, username: 'other-reader', active: true })
  const next = await callback(await begin())
  assert.equal((await complete(next, { registrationId: state.linuxDoRegistration.id, password: accountPassword })).status, 409)
  assert.equal(await db.get('SELECT id FROM users'), undefined)
  assert.equal((await complete(next)).status, 201)
  assert.deepEqual({ ...await db.get<{ username: string }>('SELECT username FROM users') }, { username: 'other-reader' })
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

test('only administrators can independently control Linux DO login and registration', async t => {
  const { begin, callback, register, request, loginOwner, calls, changeProfile } = setup(t)
  const owner = await loginOwner()
  const settingsPath = '/api/settings/auth'
  const patch = (body: object, actor?: string) => request(settingsPath, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', ...(actor ? { Cookie: actor } : {}) }, body: JSON.stringify(body),
  })
  assert.equal((await patch({ signupEnabled: false })).status, 401)
  assert.equal((await patch({ signupEnabled: '0' }, owner)).status, 400)
  assert.equal((await patch({ initialLevelMode: 'level-four' }, owner)).status, 400)
  assert.equal((await patch({ initialLevelMode: false }, owner)).status, 400)
  assert.equal((await patch({ configured: false }, owner)).status, 400)
  const existing = await register()
  const member = cookie(existing, 'bookmark_s_session')!
  assert.ok(member)
  assert.equal((await patch({ signupEnabled: false }, member)).status, 403)
  assert.equal((await patch({ initialLevelMode: 'match' }, member)).status, 403)
  assert.equal((await request(settingsPath, { headers: { Cookie: member } })).status, 403)
  assert.equal((await (await request('/api/bootstrap')).json()).linuxDoSettings, undefined)

  const closed = await patch({ signupEnabled: false }, owner)
  assert.deepEqual(await closed.json(), { configured: true, loginEnabled: true, signupEnabled: false, initialLevelMode: 'zero' })
  assert.equal((await callback(await begin())).headers.get('Location'), '/?linuxdo=success')
  changeProfile({ id: 4988, username: 'new-member', active: true })
  assert.equal((await callback(await begin())).headers.get('Location'), '/?linuxdo=signup-closed')

  const pending = await begin('github')
  const before = calls()
  const disabled = await patch({ loginEnabled: false, signupEnabled: true }, owner)
  assert.deepEqual(await disabled.json(), { configured: true, loginEnabled: false, signupEnabled: true, initialLevelMode: 'zero' })
  assert.equal((await (await request('/api/bootstrap')).json()).loginProviders, undefined)
  assert.equal((await request(startPath)).status, 404)
  assert.equal((await callback(pending)).headers.get('Location'), '/?linuxdo=unavailable&loginBookmark=github')
  assert.equal(calls(), before)
  assert.equal((await patch({ loginEnabled: true }, owner)).status, 200)
  assert.equal((await callback(await begin())).headers.get('Location'), '/?linuxdo=register')
})

test('delegated site settings cannot reopen Linux DO registration', async t => {
  const { request, loginOwner, register } = setup(t)
  const owner = await loginOwner()
  const write = (path: string, method: 'POST' | 'PATCH', actor: string, body: object) => request(path, {
    method, headers: { 'Content-Type': 'application/json', Cookie: actor }, body: JSON.stringify(body),
  })
  const groupResponse = await write('/api/user-groups', 'POST', owner, { name: 'Site settings', permissions: ['manage_settings'] })
  assert.equal(groupResponse.status, 201)
  const { group } = await groupResponse.json()
  const session = cookie(await register(), 'bookmark_s_session')!
  const directory = await (await request('/api/users/directory', { headers: { Cookie: owner } })).json()
  const member = directory.users.find((user: { username: string }) => user.username === 'Reno_Dev')
  assert.equal((await write(`/api/users/${member.id}`, 'PATCH', owner, { groupIds: [group.id] })).status, 200)
  assert.equal((await write('/api/settings', 'PATCH', owner, { siteMode: 'private' })).status, 200)
  assert.equal((await write('/api/settings/auth', 'PATCH', session, { signupEnabled: false })).status, 403)
  assert.equal((await write('/api/settings', 'PATCH', session, { siteMode: 'public' })).status, 403)
  assert.equal((await write('/api/settings/auth', 'PATCH', owner, { signupEnabled: false })).status, 200)
  assert.equal((await write('/api/settings', 'PATCH', session, { siteMode: 'public' })).status, 200)
})

test('direct and Linux DO registration switches apply independently, including to pending authorizations', async t => {
  const { db, begin, callback, complete, register, request, loginOwner, changeProfile } = setup(t)
  const owner = await loginOwner()
  const patch = (path: string, body: object, actor?: string) => request(path, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', ...(actor ? { Cookie: actor } : {}) }, body: JSON.stringify(body),
  })
  const settings = '/api/settings'
  const authSettings = '/api/settings/auth'
  const existing = await register()
  const user = cookie(existing, 'bookmark_s_session')!
  assert.ok(user)
  assert.equal((await patch(settings, { registrationDisabled: false })).status, 401)
  assert.equal((await patch(settings, { registrationDisabled: false }, user)).status, 403)
  const guest = await (await request('/api/bootstrap')).json()
  assert.equal(guest.registrationDisabled, true)
  assert.equal(guest.loginProviders[0].id, 'linuxdo')

  changeProfile({ id: 4988, username: 'new-member', active: true })
  const pending = await callback(await begin())
  assert.equal(pending.headers.get('Location'), '/?linuxdo=register')
  assert.equal((await patch(authSettings, { signupEnabled: false }, owner)).status, 200)
  assert.equal((await complete(pending)).status, 403)
  assert.equal((await callback(await begin())).headers.get('Location'), '/?linuxdo=signup-closed')
  assert.equal((await patch(authSettings, { signupEnabled: true }, owner)).status, 200)
  assert.equal((await complete(pending)).status, 401)

  const beforePrivate = await callback(await begin())
  assert.equal(beforePrivate.headers.get('Location'), '/?linuxdo=register')
  assert.equal((await patch(settings, { siteMode: 'private' }, owner)).status, 200)
  assert.equal((await complete(beforePrivate)).status, 403)
  assert.equal((await callback(await begin())).headers.get('Location'), '/?linuxdo=signup-closed')
  assert.equal((await patch(settings, { siteMode: 'public' }, owner)).status, 200)
  assert.equal((await complete(beforePrivate)).status, 401)
  const after = await callback(await begin())
  assert.equal(after.headers.get('Location'), '/?linuxdo=register')
  await db.run('UPDATE linuxdo_registration_states SET expires_at = 0')
  assert.equal((await complete(after)).status, 401)
  assert.equal((await complete(new Response())).status, 401)
  await register()
})

test('direct registration is opt-in and admits one unprivileged account per normalized username', async t => {
  const { db, request, loginOwner, begin, callback } = setup(t)
  const owner = await loginOwner()
  const signup = (body: object, headers: HeadersInit = {}) => request('/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  })
  const payload = { username: 'New_Reader', password: accountPassword }
  const settings = (body: object) => request('/api/settings', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: owner }, body: JSON.stringify(body),
  })
  assert.equal((await signup(payload)).status, 403)
  assert.equal((await settings({ registrationDisabled: false })).status, 200)
  assert.equal((await signup(payload, { Origin: 'https://other.invalid' })).status, 403)
  assert.equal((await signup({ ...payload, role: 'admin', groupIds: ['group-admin'] })).status, 400)
  assert.equal((await signup({ ...payload, username: 'ＡＤＭＩＮ' })).status, 409)
  const pending = await callback(await begin())
  assert.equal(pending.headers.get('Location'), '/?linuxdo=register')
  assert.equal((await signup({ ...payload, username: 'reno_dev' })).status, 409)
  const results = await Promise.all([signup(payload), signup({ ...payload, username: 'new_reader' })])
  assert.deepEqual(results.map(response => response.status).sort(), [201, 409])
  const accepted = results.find(response => response.status === 201)!
  assert.ok(cookie(accepted, 'bookmark_s_session'))
  const { user } = await accepted.json()
  assert.equal(user.role, 'user')
  assert.deepEqual(user.groups.map((group: { id: string }) => group.id), ['group-level-0'])
  assert.deepEqual({ ...(await db.get<{ method: string }>('SELECT registration_method AS method FROM users WHERE id = ?', [user.id])) }, { method: 'direct' })
  assert.equal((await signup({ ...payload, username: 'rate-limited' })).status, 429)
  assert.equal((await settings({ siteMode: 'private' })).status, 200)
  assert.equal((await signup({ ...payload, username: 'private' })).status, 403)
  assert.equal((await settings({ siteMode: 'public', registrationDisabled: true })).status, 200)
  assert.equal((await signup({ ...payload, username: 'closed' })).status, 403)
})
