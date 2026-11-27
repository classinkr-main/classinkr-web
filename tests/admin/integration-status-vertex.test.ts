import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/repositories/settings", () => ({
  getResolvedSettings: vi.fn().mockResolvedValue({ notificationDigestEmailList: [] }),
  getWebhookConfigMeta: vi.fn().mockResolvedValue({}),
}))
import { getAdminIntegrationStatusResponse } from "@/lib/admin-integrations/status"

const envNames = ["GEMINI_API_KEY", "CHATBOT_GENERATION_PROVIDER", "DOC_DRAFT_GENERATION_PROVIDER", "CHATBOT_EVAL_GENERATION_PROVIDER", "ADMIN_MARKETING_GEMINI_PROVIDER", "INTERNAL_CS_GENERATION_PROVIDER", "ADMIN_BLOG_GEMINI_PROVIDER", "GOOGLE_CLOUD_PROJECT", "GOOGLE_CLOUD_LOCATION", "VERTEX_AUTH_MODE", "GCP_PROJECT_NUMBER", "GCP_WORKLOAD_IDENTITY_POOL_ID", "GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID", "GCP_SERVICE_ACCOUNT_EMAIL"]

describe("integration status for Gemini and Vertex", () => {
  beforeEach(() => { for (const name of envNames) vi.stubEnv(name, "") })
  afterEach(() => vi.unstubAllEnvs())

  it("keeps Gemini embeddings missing while Vertex configuration remains unverified", async () => {
    vi.stubEnv("CHATBOT_GENERATION_PROVIDER", "vertex")
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "test-project")
    vi.stubEnv("GOOGLE_CLOUD_LOCATION", "us-central1")
    const { items } = await getAdminIntegrationStatusResponse()
    expect(items.find((item) => item.key === "gemini")).toMatchObject({ configured: false, label: "Gemini Developer API" })
    expect(items.find((item) => item.key === "vertex_ai")).toMatchObject({ configured: true, health: "warning", description: expect.stringContaining("별도 확인") })
    expect(items.find((item) => item.key === "vertex_ai")?.lastSuccessAt).toBeUndefined()
  })

  it("shows missing OIDC settings and leaves disabled Vertex unknown", async () => {
    let items = (await getAdminIntegrationStatusResponse()).items
    expect(items.find((item) => item.key === "vertex_ai")).toMatchObject({ configured: false, health: "unknown" })
    vi.stubEnv("CHATBOT_GENERATION_PROVIDER", "vertex")
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "test-project")
    vi.stubEnv("GOOGLE_CLOUD_LOCATION", "us-central1")
    vi.stubEnv("VERTEX_AUTH_MODE", "vercel_oidc")
    items = (await getAdminIntegrationStatusResponse()).items
    expect(items.find((item) => item.key === "vertex_ai")).toMatchObject({ configured: false, health: "warning" })
  })

  it("recognizes Vertex when only the blog generation switch is enabled", async () => {
    vi.stubEnv("ADMIN_BLOG_GEMINI_PROVIDER", "vertex")
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "test-project")
    vi.stubEnv("GOOGLE_CLOUD_LOCATION", "global")
    const { items } = await getAdminIntegrationStatusResponse()
    expect(items.find((item) => item.key === "vertex_ai")).toMatchObject({ configured: true, health: "warning" })
  })
})
