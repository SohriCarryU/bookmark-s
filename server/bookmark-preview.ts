import type { DefaultTreeAdapterTypes } from 'parse5'
import { publicIconUrl } from '../shared/site-icons.js'
import { cacheBookmarkImages } from './bookmark-snapshot.js'
import { createPublicResourceFetcher, htmlParts, rasterImageType, type SiteIconFetcher } from './site-icons.js'

interface BookmarkPreview { bytes: Uint8Array; contentType: string }
export type BookmarkPreviewResolver = (url: URL) => Promise<BookmarkPreview | undefined>
type Element = DefaultTreeAdapterTypes.Element

function headComplete(html: string) {
  if (!/<\/head[\s>]|<body[\s>]/i.test(html)) return false
  const { head, body } = htmlParts(html, true)
  return Boolean(head?.sourceCodeLocation?.endTag || body?.sourceCodeLocation?.startTag)
}

function previewUrls(html: string, pageUrl: URL): URL[] {
  const elements = htmlParts(html).head?.childNodes.filter((node): node is Element => 'tagName' in node) ?? []
  const attribute = (node: Element, name: string) => node.attrs.find(attr => attr.name === name)?.value
  const base = elements.find(node => node.tagName === 'base' && attribute(node, 'href') !== undefined)
  const baseUrl = base ? publicIconUrl(attribute(base, 'href')!, pageUrl.href)?.href : pageUrl.href
  const openGraph = new Map<string, URL>()
  const twitter = new Map<string, URL>()
  for (const element of elements) {
    if (element.tagName !== 'meta') continue
    const key = (attribute(element, 'property') ?? attribute(element, 'name'))?.trim().toLowerCase()
    const candidates = key === 'twitter:image' || key === 'twitter:image:src' ? twitter
      : key === 'og:image' || key === 'og:image:url' || key === 'og:image:secure_url' ? openGraph : undefined
    if (!candidates || candidates.size >= 3) continue
    const content = attribute(element, 'content')
    const url = content && publicIconUrl(content, baseUrl)
    if (url) candidates.set(url.href, url)
  }
  return [...new Map([...openGraph, ...twitter]).values()].slice(0, 3)
}

const previewTypes = ['image/jpeg', 'image/png', 'image/webp']

export function createBookmarkPreviewResolver(fetcher: SiteIconFetcher): BookmarkPreviewResolver {
  const pageResource = createPublicResourceFetcher(fetcher, { htmlComplete: headComplete })
  const imageResource = createPublicResourceFetcher(fetcher, { maxBytes: 1024 * 1024, imageAccept: previewTypes.join(',') })
  const resolve = cacheBookmarkImages(async url => {
    const page = await pageResource(url, 'html', 3000)
    if (!page?.isHtml) return undefined
    const candidates = previewUrls(new TextDecoder().decode(page.bytes), page.url)
    const deadline = performance.now() + 3500
    for (let index = 0; index < candidates.length; index++) {
      const image = await imageResource(candidates[index], 'icon', (deadline - performance.now()) / (candidates.length - index))
      if (!image) continue
      const contentType = rasterImageType(image.bytes)
      if (contentType && previewTypes.includes(contentType)) return { bytes: image.bytes, contentType }
    }
    return undefined
  })
  return async url => {
    const publicUrl = publicIconUrl(url.href)
    return publicUrl ? resolve(publicUrl) : undefined
  }
}
