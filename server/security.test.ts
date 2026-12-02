import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { siteSecurityHeaders, validProductionSecrets } from '../shared/security.js'

test('production configuration rejects known example credentials and shared secrets', () => {
  const password = 'a-fixture-admin-password'
  const secret = 'a-fixture-session-secret-for-this-test'
  assert.equal(validProductionSecrets(password, secret), true)
  assert.equal(validProductionSecrets('bookmark-s-demo', secret), false)
  assert.equal(validProductionSecrets(' change-me-before-deploy ', secret), false)
  assert.equal(validProductionSecrets(password, 'replace-with-a-random-secret-at-least-32-characters-long'), false)
  assert.equal(validProductionSecrets(secret, secret), false)
})

test('Cloudflare static assets and the Node frontend use the same security headers', () => {
  const [route, ...lines] = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8').trimEnd().split(/\r?\n/)
  assert.equal(route, '/*')
  const headers = Object.fromEntries(lines.map(line => {
    const split = line.indexOf(':')
    return [line.slice(0, split).trim(), line.slice(split + 1).trim()]
  }))
  assert.deepEqual(headers, siteSecurityHeaders)
})
