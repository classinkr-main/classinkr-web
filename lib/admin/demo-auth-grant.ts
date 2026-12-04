import "server-only"

import {
  constants, createCipheriv, createDecipheriv, createHash, createPrivateKey,
  createPublicKey, privateDecrypt, publicEncrypt, randomBytes, sign, verify,
} from "node:crypto"
import { DEMO_AUTH_CHALLENGE, TEST_ORIGIN, type DemoAdminGrant, type DemoAdminPrincipal } from "./demo-auth-contract"

const TTL_MS = 60_000
const SEAL = Buffer.from(TEST_ORIGIN + "/api/admin/demo-auth/callback/v1")
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const BASE64URL = /^[A-Za-z0-9_-]+$/

function readKey(name: string) {
  const key = process.env[name]
  return key ? Buffer.from(key, "base64").toString("utf8") : null
}

export function canIssueDemoAdminGrant() {
  return Boolean(readKey("CLASSIN_DEMO_AUTH_SIGN_PRIVATE_KEY") && readKey("CLASSIN_DEMO_AUTH_ENCRYPT_PUBLIC_KEY"))
}

export function canVerifyDemoAdminGrant() {
  return Boolean(readKey("CLASSIN_DEMO_AUTH_SIGN_PUBLIC_KEY") && readKey("CLASSIN_DEMO_AUTH_ENCRYPT_PRIVATE_KEY"))
}

export function createDemoAuthVerifier() {
  return randomBytes(32).toString("base64url")
}

export function demoAuthChallenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url")
}

function validPrincipal(p: DemoAdminPrincipal) {
  return (p.role === "ADMIN" || p.role === "SUPER_ADMIN") &&
    typeof p.sourceUserId === "string" && ID.test(p.sourceUserId) &&
    typeof p.displayName === "string" && p.displayName.length > 0 && p.displayName.length <= 150 &&
    (p.navPreset === null || (typeof p.navPreset === "string" && p.navPreset.length <= 80)) &&
    p.navOverrides && typeof p.navOverrides === "object" && !Array.isArray(p.navOverrides) &&
    Object.entries(p.navOverrides).length <= 100 &&
    Object.entries(p.navOverrides).every(([k, v]) => k.length <= 120 && typeof v === "string" && v.length <= 40) &&
    Array.isArray(p.capabilities) && p.capabilities.length <= 100 &&
    p.capabilities.every((v) => typeof v === "string" && v.length <= 100)
}

export function issueDemoAdminGrant(profile: DemoAdminPrincipal, challenge: string) {
  const signing = readKey("CLASSIN_DEMO_AUTH_SIGN_PRIVATE_KEY")
  const destination = readKey("CLASSIN_DEMO_AUTH_ENCRYPT_PUBLIC_KEY")
  if (!signing || !destination || !validPrincipal(profile) || !DEMO_AUTH_CHALLENGE.test(challenge)) {
    throw new Error("Demo login grant cannot be issued")
  }

  const payload = Buffer.from(JSON.stringify({ ...profile, challenge, jti: createDemoAuthVerifier(), expiresAt: Date.now() + TTL_MS }))
  const signature = sign(null, payload, createPrivateKey(signing))
  const key = randomBytes(32)
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(SEAL)
  const ct = Buffer.concat([cipher.update(payload), cipher.final()])
  const sealedKey = publicEncrypt({ key: createPublicKey(destination), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key)

  return [sealedKey, iv, cipher.getAuthTag(), signature, ct].map((part) => part.toString("base64url")).join(".")
}

export function verifyDemoAdminGrant(token: string, { challenge }: { challenge: string }): DemoAdminGrant | null {
  const signing = readKey("CLASSIN_DEMO_AUTH_SIGN_PUBLIC_KEY")
  const destination = readKey("CLASSIN_DEMO_AUTH_ENCRYPT_PRIVATE_KEY")
  if (!signing || !destination || token.length > 7500 || !DEMO_AUTH_CHALLENGE.test(challenge)) return null
  const parts = token.split(".")
  if (parts.length !== 5 || parts.some((part) => !BASE64URL.test(part))) return null

  try {
    const [sealedKey, iv, authTag, signature, ct] = parts.map((part) => Buffer.from(part, "base64url"))
    if (iv.length !== 12 || authTag.length !== 16 || signature.length !== 64) return null
    const key = privateDecrypt({ key: createPrivateKey(destination), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, sealedKey)
    const decipher = createDecipheriv("aes-256-gcm", key, iv).setAAD(SEAL).setAuthTag(authTag)
    const payload = Buffer.concat([decipher.update(ct), decipher.final()])
    if (!verify(null, payload, createPublicKey(signing), signature)) return null
    const grant = JSON.parse(payload.toString("utf8")) as DemoAdminGrant | null
    const now = Date.now()
    if (!grant || !validPrincipal(grant) || grant.challenge !== challenge ||
        !DEMO_AUTH_CHALLENGE.test(grant.jti) ||
        !Number.isSafeInteger(grant.expiresAt) || grant.expiresAt <= now || grant.expiresAt > now + TTL_MS + 5_000) return null
    return grant
  } catch {
    return null
  }
}
