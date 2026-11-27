import { NextRequest, NextResponse } from "next/server"

import { verifyAdmin } from "@/lib/admin-auth"
import { buildChatbotAlphaReadiness } from "@/lib/chatbot/alpha-readiness"
import { ALPHA_DB_RPC_PROBES } from "@/lib/chatbot/alpha-db-contract"
import { listDocGapBacklog } from "@/lib/chatbot/doc-gaps"
import { createSupabaseAdminClient } from "@/lib/supabase/admin"

type CountQuery = PromiseLike<{
  count: number | null
  error: { message?: string } | null
}>

type SupabaseAdminClient = ReturnType<typeof createSupabaseAdminClient>

function hasSupabaseServerEnv() {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() &&
      (process.env.SUPABASE_SECRET_KEY?.trim() ||
        process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  )
}

function hasVertexSettings() {
  const has = (name: string) => Boolean(process.env[name]?.trim())
  const mode = process.env.VERTEX_AUTH_MODE?.trim() || "adc"
  if (!has("GOOGLE_CLOUD_PROJECT") || !has("GOOGLE_CLOUD_LOCATION")) return false
  if (mode === "adc") return true
  if (mode !== "vercel_oidc") return false
  return ["GCP_PROJECT_NUMBER", "GCP_WORKLOAD_IDENTITY_POOL_ID", "GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID", "GCP_SERVICE_ACCOUNT_EMAIL"].every(has)
}

async function readCount(label: string, query: CountQuery, warnings: string[]) {
  const result = await query
  if (result.error) {
    warnings.push(`${label}: ${result.error.message ?? "count query failed"}`)
    return 0
  }
  return result.count ?? 0
}

async function readRpcProbes(supabase: SupabaseAdminClient, warnings: string[]) {
  await Promise.all(
    ALPHA_DB_RPC_PROBES.map(async (probe) => {
      const { error } = await supabase.rpc(probe.functionName, probe.args)
      if (error) warnings.push(`${probe.functionName}: ${error.message ?? "rpc probe failed"}`)
    })
  )
}

export async function GET(req: NextRequest) {
  const authError = await verifyAdmin(req)
  if (authError) return authError

  const hasSupabaseEnv = hasSupabaseServerEnv()
  const hasGeminiApiKey = Boolean(process.env.GEMINI_API_KEY?.trim())
  const generationSettings = {
    chatbotGenerationProvider: process.env.CHATBOT_GENERATION_PROVIDER,
    docDraftGenerationProvider: process.env.DOC_DRAFT_GENERATION_PROVIDER,
    hasVertexSettings: hasVertexSettings(),
  }

  if (!hasSupabaseEnv) {
    return NextResponse.json(
      buildChatbotAlphaReadiness({
        hasSupabaseEnv,
        hasGeminiApiKey,
        ...generationSettings,
        docsArticleCount: 0,
        docsChunkCount: 0,
        embeddedChunkCount: 0,
        recommendedQuestionCount: 0,
        unresolvedGapCount: 0,
        zeroResultSearchCount: 0,
      })
    )
  }

  try {
    const supabase = createSupabaseAdminClient()
    const warnings: string[] = []

    const [
      docsArticleCount,
      docsChunkCount,
      embeddedChunkCount,
      recommendedQuestionCount,
      backlog,
    ] = await Promise.all([
      readCount(
        "docs_articles",
        supabase.from("docs_articles").select("id", { count: "exact", head: true }).eq("status", "published"),
        warnings
      ),
      readCount(
        "docs_ai_chunks",
        supabase.from("docs_ai_chunks").select("id", { count: "exact", head: true }),
        warnings
      ),
      readCount(
        "docs_ai_chunks.embedding",
        supabase
          .from("docs_ai_chunks")
          .select("id", { count: "exact", head: true })
          .not("embedding", "is", null),
        warnings
      ),
      readCount(
        "chatbot_recommended_questions",
        supabase
          .from("chatbot_recommended_questions")
          .select("id", { count: "exact", head: true })
          .eq("placement", "starter")
          .eq("status", "published"),
        warnings
      ),
      listDocGapBacklog({ limit: 100 }),
    ])

    if (backlog.warning) warnings.push(`doc_gaps: ${backlog.warning}`)
    await readRpcProbes(supabase, warnings)

    return NextResponse.json(
      buildChatbotAlphaReadiness({
        hasSupabaseEnv,
        hasGeminiApiKey,
        ...generationSettings,
        docsArticleCount,
        docsChunkCount,
        embeddedChunkCount,
        recommendedQuestionCount,
        unresolvedGapCount: backlog.gapClusters.length,
        zeroResultSearchCount: backlog.zeroResultSearches.length,
        warnings,
      })
    )
  } catch (error) {
    console.error("[GET /api/admin/docs/alpha-readiness] error:", error)
    return NextResponse.json({ error: "챗봇 알파 준비도를 조회하지 못했습니다." }, { status: 500 })
  }
}
