export const linuxDoProvider = { id: 'linuxdo', name: 'Linux DO' }
export const externalLoginStartPath = '/api/auth/external/start'
export const linuxDoCallbackPath = '/api/auth/linuxdo/callback'
export const linuxDoRegistrationPath = '/api/auth/linuxdo/register'
export const linuxDoResultParam = 'linuxdo'
export const linuxDoBookmarkParam = 'loginBookmark'
export type LinuxDoLoginResult = 'success' | 'register' | 'cancelled' | 'expired' | 'denied' | 'unavailable' | 'signup-closed' | 'name-conflict'

export const linuxDoInitialLevelModes = ['zero', 'match', 'minus-one'] as const
export type LinuxDoInitialLevelMode = (typeof linuxDoInitialLevelModes)[number]

export function isLinuxDoInitialLevelMode(value: unknown): value is LinuxDoInitialLevelMode {
  return linuxDoInitialLevelModes.some(mode => mode === value)
}

export type LinuxDoSettings = {
  configured: boolean
  loginEnabled: boolean
  signupEnabled: boolean
  initialLevelMode: LinuxDoInitialLevelMode
}
export type LinuxDoRegistration = { id: string; username: string; bookmarkId: string | null }
