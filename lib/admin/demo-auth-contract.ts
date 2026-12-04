export const PROD_ORIGIN = "https://classin.co.kr"
export const TEST_ORIGIN = "https://test.classin.co.kr"
export const DEMO_AUTH_START_PATH = "/api/admin/demo-auth/start"
export const DEMO_AUTH_AUTHORIZE_PATH = "/api/admin/demo-auth/authorize"
export const DEMO_AUTH_CALLBACK_PATH = "/api/admin/demo-auth/callback"
export const DEMO_AUTH_CHALLENGE = /^[A-Za-z0-9_-]{43}$/

export interface DemoAdminPrincipal {
  sourceUserId: string
  displayName: string
  role: "ADMIN" | "SUPER_ADMIN"
  navPreset: string | null
  navOverrides: Record<string, string>
  capabilities: string[]
}

export interface DemoAdminGrant extends DemoAdminPrincipal {
  challenge: string
  jti: string
  expiresAt: number
}
