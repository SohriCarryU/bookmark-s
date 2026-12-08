export type BookmarkSnapshotResolver = (url: URL) => Promise<Uint8Array | undefined>

const maxBytes = 1024 * 1024
const cacheEntries = 16
const cacheLifetime = 60 * 60 * 1000
const missLifetime = 60 * 1000

export function cacheBookmarkImages<T>(load: (url: URL) => Promise<T | undefined>) {
  const cache = new Map<string, { image?: T; expires: number }>()
  const pending = new Map<string, Promise<T | undefined>>()
  return (url: URL): Promise<T | undefined> => {
    const key = url.href
    const cached = cache.get(key)
    if (cached) {
      cache.delete(key)
      if (cached.expires > Date.now()) {
        cache.set(key, cached)
        return Promise.resolve(cached.image)
      }
    }
    const inFlight = pending.get(key)
    if (inFlight) return inFlight
    if (pending.size >= 3) return Promise.resolve(undefined)
    const request = load(url).catch(() => undefined).then(image => {
      while (cache.size >= cacheEntries) cache.delete(cache.keys().next().value!)
      cache.set(key, { image, expires: Date.now() + (image ? cacheLifetime : missLifetime) })
      return image
    }).finally(() => pending.delete(key))
    pending.set(key, request)
    return request
  }
}

async function readJpeg(response: Response, signal: AbortSignal) {
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (!response.ok || type !== 'image/jpeg' || !response.body
    || Number(response.headers.get('content-length')) > maxBytes) {
    void response.body?.cancel().catch(() => {})
    return undefined
  }
  const reader = response.body.getReader()
  const cancel = () => { void reader.cancel().catch(() => {}) }
  const chunks: Uint8Array[] = []
  let length = 0
  signal.addEventListener('abort', cancel, { once: true })
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read()
      if (done) {
        const bytes = new Uint8Array(length)
        let offset = 0
        for (const chunk of chunks) {
          bytes.set(chunk, offset)
          offset += chunk.length
        }
        return length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8
          && bytes[length - 2] === 0xff && bytes[length - 1] === 0xd9 ? bytes : undefined
      }
      length += value.length
      if (length > maxBytes) return undefined
      chunks.push(value)
    }
    return undefined
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
  }
}

export function createBookmarkSnapshotResolver(
  accountId: string | undefined,
  token: string | undefined,
  fetcher: typeof fetch = fetch,
): BookmarkSnapshotResolver | undefined {
  if (!accountId || !/^[a-f0-9]{32}$/i.test(accountId) || !token?.trim()) return undefined
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/browser-rendering/screenshot`
  return cacheBookmarkImages(async url => {
    const signal = AbortSignal.timeout(10_000)
    const response = await fetcher(endpoint, {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      signal,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: url.href,
        viewport: { width: 1200, height: 750, deviceScaleFactor: 1 },
        gotoOptions: { waitUntil: 'domcontentloaded', timeout: 6500 },
        waitForTimeout: 750,
        screenshotOptions: { type: 'jpeg', quality: 72 },
      }),
    })
    return readJpeg(response, signal)
  })
}
