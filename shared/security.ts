const examplePasswords = new Set(['bookmark-s-demo', 'change-me-before-deploy'])
const exampleSessionSecret = 'replace-with-a-random-secret-at-least-32-characters-long'

export function validProductionSecrets(password: string | undefined, secret: string | undefined) {
  return !!password && password.trim().length >= 10 && !examplePasswords.has(password.trim())
    && !!secret && secret.trim().length >= 32 && secret.trim() !== exampleSessionSecret
    && password.trim() !== secret.trim()
}

export const commonSecurityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
}

// Keep Cloudflare's public/_headers in sync with this production policy.
export const siteSecurityHeaders = {
  ...commonSecurityHeaders,
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
}
