import {readFileSync} from "node:fs"
import ts from "typescript"
import vm from "node:vm"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

// CS caller contract uses no clusterId: fake route dependencies only, NOT an idempotency test.
const mocks = vi.hoisted(() => ({
  verifyAdmin: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
  updateQuestionCluster: vi.fn(),
}))

vi.mock("@/lib/admin-auth", () => ({
  verifyAdmin: mocks.verifyAdmin,
}))

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: mocks.createSupabaseAdminClient,
}))

vi.mock("@/lib/chatbot/service", () => ({
  updateQuestionCluster: mocks.updateQuestionCluster,
}))

import { POST } from "@/app/api/admin/chatbot/recommended-questions/route"

const clusterId = "3f8e8b1c-2c3d-4e5f-8a9b-0c1d2e3f4a5b"

function insertedRow(metadata: Record<string, unknown> = { clusterId }) {
  return {
    id: "recommended-1",
    label: "녹화 방법",
    prompt: "수업 녹화는 어떻게 하나요?",
    placement: "starter",
    status: "draft",
    order_index: 100,
    category: null,
    mapped_article_id: null,
    metadata,
    created_at: "2026-07-16T00:00:00.000Z",
    updated_at: "2026-07-16T00:00:00.000Z",
  }
}

function makeSupabase({
  existingRows = [],
  winnerRows = [],
  insertResult = { data: insertedRow(), error: null },
  upsertResult = { data: insertedRow(), error: null },
}: {
  existingRows?: unknown[]
  winnerRows?: unknown[]
  insertResult?: { data: unknown; error: unknown }
  upsertResult?: { data: unknown; error: unknown }
} = {}) {
  const calls: {
    insertedRow: Record<string, unknown> | null
    upsertedRow: Record<string, unknown> | null
    upsertOptions: Record<string, unknown> | null
    dedupeQueried: boolean
    winnerQueried: boolean
  } = {
    insertedRow: null,
    upsertedRow: null,
    upsertOptions: null,
    dedupeQueried: false,
    winnerQueried: false,
  }
  const from = vi.fn(() => ({
    select: () => ({
      eq: (column: string) => {
        if (column === "cluster_id") {
          calls.winnerQueried = true
          return { limit: async () => ({ data: winnerRows, error: null }) }
        }
        calls.dedupeQueried = column === "metadata->>clusterId"
        return { limit: async () => ({ data: existingRows, error: null }) }
      },
    }),
    insert: (row: Record<string, unknown>) => {
      calls.insertedRow = row
      return { select: () => ({ single: async () => insertResult }) }
    },
    upsert: (row: Record<string, unknown>, options: Record<string, unknown>) => {
      calls.upsertedRow = row
      calls.upsertOptions = options
      return { select: () => ({ maybeSingle: async () => upsertResult }) }
    },
  }))
  mocks.createSupabaseAdminClient.mockReturnValue({ from })
  return { calls, from }
}

function postRequest(body: Record<string, unknown>) {
  return new NextRequest("https://classin.kr/api/admin/chatbot/recommended-questions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://classin.example.supabase.co")
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-publishable-key")
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-role-key")
  mocks.verifyAdmin.mockResolvedValue(undefined)
})

afterEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

function handler(){
 const sf=ts.createSourceFile('cs.tsx',readFileSync('components/admin/cs/CsInquiryDashboard.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let fn:ts.Node|undefined
 function walk(n:ts.Node){if(ts.isFunctionDeclaration(n)&&n.name?.text==='handlePromoteToFaq')fn=n;ts.forEachChild(n,walk)}walk(sf);if(!fn)throw Error('callback missing')
 const setPromotingId=vi.fn(),setPromotedMap=vi.fn(),alert=vi.fn();let status=0
 const adminFetchJson=vi.fn(async(_url:string,init:{body:string})=>{const response=await POST(postRequest(JSON.parse(init.body)));status=response.status;const body=await response.json();if(!response.ok)throw Error(body.error);return body})
 const run=vm.runInNewContext(ts.transpileModule(fn.getText(sf)+';handlePromoteToFaq',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText,{setPromotingIds:(f:(s:Set<string>)=>Set<string>)=>setPromotingId(f(new Set())),promotionClaimsRef:{current:new Set<string>()},setPromotedMap,alert,adminFetchJson,JSON,Error,Set})
 return {run,setPromotingId,setPromotedMap,alert,adminFetchJson,status:()=>status}
}
it('actual CS caller satisfies required label/prompt and stores draft without changing field meaning',async()=>{
 const db=makeSupabase();const h=handler();await h.run({id:'ct-synthetic',title:'  합성 질문  ',category:'general',sampleQuestions:['synthetic only']})
 expect(h.status()).toBe(201);expect(db.calls.insertedRow).toMatchObject({label:'합성 질문',prompt:'합성 질문',status:'draft',category:'general'});expect(db.calls.upsertedRow).toBeNull()
 expect(h.setPromotedMap).toHaveBeenCalledTimes(1);expect(h.alert).not.toHaveBeenCalled();expect(h.setPromotingId).toHaveBeenLastCalledWith(new Set())
})
it('empty title still rejects without success or insertion and releases pending state',async()=>{
 const db=makeSupabase();const h=handler();await h.run({id:'ct-synthetic',title:'  ',category:'general',sampleQuestions:[]})
 expect(h.status()).toBe(400);expect(db.calls.insertedRow).toBeNull();expect(h.setPromotedMap).not.toHaveBeenCalled();expect(h.alert).toHaveBeenCalled();expect(h.setPromotingId).toHaveBeenLastCalledWith(new Set())
})
