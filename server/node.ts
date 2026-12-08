import 'dotenv/config'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { getConnInfo } from '@hono/node-server/conninfo'
import { createApp } from './app.js'
import { createBookmarkSnapshotResolver } from './bookmark-snapshot.js'
import { createBookmarkPreviewResolver } from './bookmark-preview.js'
import { createSqliteDatabase } from './sqlite.js'
import { createClientIpResolver } from './client-ip.js'
import { createSiteIconResolver } from './site-icons.js'
import { createNodeIconFetcher } from './node-icon-fetch.js'
import { createWebDavBackupService } from './webdav-backup.js'
import { createNodeWebDavFetcher } from './node-webdav-fetch.js'
import { createS3BackupService } from './s3-backup.js'
import { createNodeS3Fetcher } from './node-s3-fetch.js'
import { siteSecurityHeaders, validProductionSecrets } from '../shared/security.js'

const production = process.env.NODE_ENV === 'production'
const hostname = process.env.HOST || '127.0.0.1'
const publicOrigin = process.env.PUBLIC_URL
const loopbackHosts = ['127.0.0.1', 'localhost', '::1', '[::1]']
const localDevelopment = !production && loopbackHosts.includes(hostname.toLowerCase()) &&
  (!publicOrigin || loopbackHosts.includes(new URL(publicOrigin).hostname))
const adminPassword = process.env.ADMIN_PASSWORD || (localDevelopment ? 'bookmark-s-demo' : '')
const sessionSecret = process.env.SESSION_SECRET || (production ? '' : randomBytes(48).toString('hex'))
const resolveClientIp = createClientIpResolver(process.env.TRUSTED_PROXIES)
if (!localDevelopment && !validProductionSecrets(adminPassword, sessionSecret)) {
  throw new Error('Production and non-loopback access require a unique ADMIN_PASSWORD (10+ characters) and SESSION_SECRET (32+ characters). Replace the example values.')
}
const databasePath = resolve(process.env.DB_PATH || 'data/bookmark-s.sqlite')
mkdirSync(dirname(databasePath), { recursive: true })
const db = createSqliteDatabase(databasePath)
const webdav = createWebDavBackupService({ db, sessionSecret, fetcher: createNodeWebDavFetcher() })
const s3 = createS3BackupService({ db, sessionSecret, fetcher: createNodeS3Fetcher() })
const fetchPublicResource = createNodeIconFetcher()
const app = createApp(db, {
  adminUsername: process.env.ADMIN_USERNAME || 'admin',
  adminPassword,
  sessionSecret,
  publicOrigin,
  linuxDo: { clientId: process.env.LINUXDO_CLIENT_ID, clientSecret: process.env.LINUXDO_CLIENT_SECRET },
  resolveBookmarkSnapshot: createBookmarkSnapshotResolver(process.env.CF_SCREENSHOT_ACCOUNT_ID, process.env.CF_SCREENSHOT_API_TOKEN),
  resolveBookmarkPreview: createBookmarkPreviewResolver(fetchPublicResource),
  secureCookies: process.env.SECURE_COOKIES !== 'false' && (production || process.env.SECURE_COOKIES === 'true'),
  resolveSiteIcon: createSiteIconResolver(fetchPublicResource),
  webdav,
  s3,
  clientIp: c => {
    try { return resolveClientIp(getConnInfo(c).remote.address, c.req.header('x-forwarded-for')) } catch { return 'local' }
  },
})

if (production) {
  app.use('*', async (c, next) => {
    for (const [name, value] of Object.entries(siteSecurityHeaders)) c.header(name, value)
    await next()
  })
  app.use('*', serveStatic({ root: './dist' }))
  app.get('*', serveStatic({ path: './dist/index.html' }))
}
const port = Number(process.env.PORT || 8787)
const server = serve({ fetch: app.fetch, port, hostname }, () => {
  console.log(`bookmark-s API ready at http://${hostname}:${port}`)
  if (localDevelopment && !process.env.ADMIN_PASSWORD) console.log('Development account: admin / bookmark-s-demo (set ADMIN_PASSWORD for your own instance).')
})
let closing = false
let scheduledBackup: Promise<void> | undefined
function checkBackups() {
  if (closing || scheduledBackup) return
  scheduledBackup = Promise.all([
    webdav.runScheduled().catch(() => console.error('[bookmark-s] Automatic WebDAV backup failed; see site settings for details.')),
    s3.runScheduled().catch(() => console.error('[bookmark-s] Automatic S3 backup failed; see site settings for details.')),
  ])
    .then(() => {})
    .finally(() => { scheduledBackup = undefined })
}
const backupTimer = setInterval(checkBackups, 60_000)
backupTimer.unref()
checkBackups()
function shutdown() {
  if (closing) return
  closing = true
  clearInterval(backupTimer)
  server.close(() => {
    void (async () => { await scheduledBackup; db.close(); process.exit(0) })()
  })
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
