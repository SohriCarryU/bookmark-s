import { linuxDoCallbackPath } from '../shared/linuxdo-login.js'
import { ApiError } from './errors.js'

const authorizeEndpoint = 'https://connect.linux.do/oauth2/authorize'
const tokenEndpoint = 'https://connect.linux.do/oauth2/token'
const userEndpoint = 'https://connect.linux.do/api/user'

export type LinuxDoIdentity = { id: string; username: string; trustLevel: number }

export interface LinuxDoConfig {
  clientId?: string
  clientSecret?: string
  fetcher?: typeof fetch
}

export function createLinuxDoClient(config: LinuxDoConfig | undefined, publicOrigin: string | undefined) {
  const clientId = config?.clientId?.trim()
  const clientSecret = config?.clientSecret?.trim()
  if (!clientId || !clientSecret || !publicOrigin) return undefined
  const origin = new URL(publicOrigin)
  if (origin.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)) return undefined
  const redirectUri = `${origin.origin}${linuxDoCallbackPath}`
  const request = config?.fetcher ?? fetch
  const credentials = btoa(String.fromCharCode(...new TextEncoder().encode(`${clientId}:${clientSecret}`)))

  async function json(url: string, init: RequestInit) {
    try {
      const response = await request(url, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(8_000),
      })
      if (response.ok) return await response.json() as Record<string, unknown> | null
    } catch { /* Upstream details may contain credentials. */ }
    throw new ApiError('暂时无法访问 Linux DO，请稍后重试', 502)
  }

  return {
    secure: origin.protocol === 'https:',
    authorize(state: string) {
      const params = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'user', state })
      return `${authorizeEndpoint}?${params}`
    },
    async identity(code: string): Promise<LinuxDoIdentity> {
      const token = await json(tokenEndpoint, {
        method: 'POST',
        headers: { Authorization: `Basic ${credentials}`, Accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
      })
      if (typeof token?.access_token !== 'string' || !/^[A-Za-z0-9._~+\/-]+=*$/.test(token.access_token) || token.access_token.length > 8192) {
        throw new ApiError('Linux DO 未返回可用的访问令牌', 502)
      }
      const user = await json(userEndpoint, {
        headers: { Authorization: `Bearer ${token.access_token}`, Accept: 'application/json' },
      })
      const rawId = user?.id
      const id = typeof rawId === 'string' ? rawId : Number.isSafeInteger(rawId) ? String(rawId) : ''
      if (!/^[1-9]\d{0,31}$/.test(id)) throw new ApiError('Linux DO 未返回可用的账号标识', 502)
      if (user?.active !== true) throw new ApiError('此 Linux DO 账号无法登录', 403)
      const trustLevel = user.trust_level
      return {
        id,
        username: typeof user.username === 'string' ? user.username : '',
        trustLevel: typeof trustLevel === 'number' && Number.isSafeInteger(trustLevel) && trustLevel >= 0 ? trustLevel : 0,
      }
    },
  }
}
