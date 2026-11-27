import { afterEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

vi.mock("@/lib/admin-auth", () => ({ verifyAdmin: vi.fn().mockResolvedValue(null) }))
vi.mock("@/lib/chatbot/doc-gaps", () => ({ listDocGapBacklog: vi.fn() }))
import { GET } from "@/app/api/admin/docs/alpha-readiness/route"

afterEach(() => vi.unstubAllEnvs())

describe("Vertex readiness route configuration", () => {
  it("reports incomplete OIDC without claiming authentication succeeds", async () => {
    for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "GEMINI_API_KEY", "GCP_PROJECT_NUMBER", "GCP_WORKLOAD_IDENTITY_POOL_ID", "GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID", "GCP_SERVICE_ACCOUNT_EMAIL"]) vi.stubEnv(name, "")
    vi.stubEnv("CHATBOT_GENERATION_PROVIDER", "vertex")
    vi.stubEnv("DOC_DRAFT_GENERATION_PROVIDER", "vertex")
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "test-project")
    vi.stubEnv("GOOGLE_CLOUD_LOCATION", "us-central1")
    vi.stubEnv("VERTEX_AUTH_MODE", "vercel_oidc")
    const response = await GET(new NextRequest("http://localhost/api/admin/docs/alpha-readiness"))
    const report = await response.json()
    expect(report.checks.find((check: { key: string }) => check.key === "chatbot_generation").status).toBe("blocked")
    expect(report.checks.find((check: { key: string }) => check.key === "gemini_key").status).toBe("blocked")
    for (const name of ["GCP_PROJECT_NUMBER", "GCP_WORKLOAD_IDENTITY_POOL_ID", "GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID", "GCP_SERVICE_ACCOUNT_EMAIL"]) vi.stubEnv(name, "present")
    const configuredReport = await (await GET(new NextRequest("http://localhost/api/admin/docs/alpha-readiness"))).json()
    expect(configuredReport.checks.find((check: { key: string }) => check.key === "chatbot_generation").status).toBe("warning")
  })
})
