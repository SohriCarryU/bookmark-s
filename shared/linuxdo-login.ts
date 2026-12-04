export const linuxDoProvider = { id: 'linuxdo', name: 'Linux DO' }
export const externalLoginStartPath = '/api/auth/external/start'
export const linuxDoCallbackPath = '/api/auth/linuxdo/callback'
export const linuxDoRegistrationPath = '/api/auth/linuxdo/register'
export const linuxDoResultParam = 'linuxdo'
export const linuxDoBookmarkParam = 'loginBookmark'
export type LinuxDoLoginResult = 'success' | 'register' | 'cancelled' | 'expired' | 'denied' | 'unavailable' | 'signup-closed' | 'name-conflict'

export type LinuxDoSettings = { configured: boolean; loginEnabled: boolean; signupEnabled: boolean }
export type LinuxDoRegistration = { id: string; username: string; bookmarkId: string | null }
