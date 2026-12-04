import { generateKeyPairSync } from "node:crypto"
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest"
import { createDemoAuthVerifier, demoAuthChallenge, issueDemoAdminGrant, verifyDemoAdminGrant } from "@/lib/admin/demo-auth-grant"
import type { DemoAdminPrincipal } from "@/lib/admin/demo-auth-contract"

const principal: DemoAdminPrincipal = {
  sourceUserId: "23e3fa47-48aa-4465-95eb-49f4d873ba9c",
  displayName: "테스트 관리자",
  role: "ADMIN",
  navPreset: "standard",
  navOverrides: { "/admin/blog": "primary" },
  capabilities: ["blog.edit"],
}

beforeAll(() => {
  const sign = generateKeyPairSync("ed25519")
  const encrypt = generateKeyPairSync("rsa", { modulusLength: 2048 })
  vi.stubEnv("CLASSIN_DEMO_AUTH_SIGN_PRIVATE_KEY", Buffer.from(sign.privateKey.export({ type: "pkcs8", format: "pem" })).toString("base64"))
  vi.stubEnv("CLASSIN_DEMO_AUTH_SIGN_PUBLIC_KEY", Buffer.from(sign.publicKey.export({ type: "spki", format: "pem" })).toString("base64"))
  vi.stubEnv("CLASSIN_DEMO_AUTH_ENCRYPT_PUBLIC_KEY", Buffer.from(encrypt.publicKey.export({ type: "spki", format: "pem" })).toString("base64"))
  vi.stubEnv("CLASSIN_DEMO_AUTH_ENCRYPT_PRIVATE_KEY", Buffer.from(encrypt.privateKey.export({ type: "pkcs8", format: "pem" })).toString("base64"))
})

afterAll(() => vi.unstubAllEnvs())

describe("demo admin authentication grant", () => {
  it("keeps identity encrypted and restores the production role only for the bound browser", () => {
    const challenge = demoAuthChallenge(createDemoAuthVerifier())
    const grant = issueDemoAdminGrant(principal, challenge)
    expect(grant).not.toContain(principal.sourceUserId)
    expect(verifyDemoAdminGrant(grant, { challenge })).toMatchObject(principal)
    expect(verifyDemoAdminGrant(grant, { challenge: demoAuthChallenge(createDemoAuthVerifier()) })).toBeNull()
  })

  it("rejects ciphertext that was changed, oversized grants, and invalid profiles", () => {
    const challenge = demoAuthChallenge(createDemoAuthVerifier())
    const grant = issueDemoAdminGrant(principal, challenge)
    const parts = grant.split(".")
    parts[4] = (parts[4][0] === "A" ? "B" : "A") + parts[4].slice(1)
    expect(verifyDemoAdminGrant(parts.join("."), { challenge })).toBeNull()
    expect(verifyDemoAdminGrant("A".repeat(7510), { challenge })).toBeNull()
    expect(() => issueDemoAdminGrant({ ...principal, sourceUserId: "" }, challenge)).toThrow()
  })

  it("rejects expired grants", () => {
    vi.useFakeTimers()
    try {
      const challenge = demoAuthChallenge(createDemoAuthVerifier())
      const grant = issueDemoAdminGrant(principal, challenge)
      vi.advanceTimersByTime(61_000)
      expect(verifyDemoAdminGrant(grant, { challenge })).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})
