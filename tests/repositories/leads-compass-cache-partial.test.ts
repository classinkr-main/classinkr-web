import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * MKT(Compass) 처리 결과를 리드 상태에 반영하는 저장소 함수.
 * 조건부 UPDATE 가 핵심이다 — 판정과 쓰기 사이에 사람이 상태를 바꿨으면(예: 전환) 그 행은 건드리지 않는다.
 * 호출 모양이 아니라 쓰기 뒤 테이블 상태를 본다: 필터를 흉내 내는 메모리 테이블을 세운다.
 */

interface FakeLeadRow {
  id: string
  phone: string | null
  status: "new" | "contacted" | "converted" | "closed"
  confirmed_at: string | null
  created_at: string
  /** 어드민 담당(CRM ownerKey) — Compass 담당 반영은 비어 있을 때만 채운다(2026-11-04) */
  assigned_to?: string | null
}

interface UpdateCall {
  values: Record<string, unknown>
  inFilters: Array<[string, unknown[]]>
  affected: number
}

function fakeLeadsTable(
  initial: FakeLeadRow[],
  options: { failUpdateCall?: number; failError?: { message: string; code?: string } } = {}
) {
  const rows = initial.map((row) => ({ ...row }))
  const updates: UpdateCall[] = []
  let updateCalls = 0

  const from = vi.fn(() => {
    let mode: "select" | "update" = "select"
    let values: Record<string, unknown> = {}
    let returning = false
    let count: string | undefined
    const filters: Array<(row: FakeLeadRow) => boolean> = []
    const inFilters: Array<[string, unknown[]]> = []

    const builder = {
      select(_columns: string, opts?: { count?: string }) {
        if (mode === "update") returning = true
        else count = opts?.count
        return builder
      },
      update(next: Record<string, unknown>) {
        mode = "update"
        values = next
        return builder
      },
      in(column: keyof FakeLeadRow, list: unknown[]) {
        inFilters.push([column, list])
        filters.push((row) => list.includes(row[column]))
        return builder
      },
      is(column: keyof FakeLeadRow, value: null) {
        filters.push((row) => (row[column] ?? null) === value)
        return builder
      },
      eq(column: keyof FakeLeadRow, value: unknown) {
        filters.push((row) => row[column] === value)
        return builder
      },
      order() {
        return builder
      },
      range(start: number, end: number) {
        return Promise.resolve({
          data: rows.slice(start, end + 1).map((row) => ({ ...row })),
          error: null,
          count: count === "exact" ? rows.length : null,
        })
      },
      then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
        updateCalls += 1
        if (options.failUpdateCall === updateCalls) {
          const error = options.failError ?? { message: "update denied" }
          return Promise.resolve({ data: null, error }).then(resolve, reject)
        }
        const matched = rows.filter((row) => filters.every((filter) => filter(row)))
        for (const row of matched) Object.assign(row, values)
        updates.push({ values, inFilters, affected: matched.length })
        return Promise.resolve({
          data: returning ? matched.map((row) => ({ id: row.id })) : null,
          error: null,
        }).then(resolve, reject)
      },
    }
    return builder
  })

  return { from, rows, updates }
}

function lead(partial: Partial<FakeLeadRow> & { id: string }): FakeLeadRow {
  return {
    phone: null,
    status: "new",
    confirmed_at: null,
    created_at: "2026-09-01T00:00:00.000Z",
    ...partial,
  }
}

const NOW = new Date("2026-09-14T10:00:00.000Z")
const revalidateTag = vi.fn()

async function loadRepository(table: ReturnType<typeof fakeLeadsTable>) {
  vi.doMock("@/lib/supabase/admin", () => ({
    createSupabaseAdminClient: vi.fn(() => ({ from: table.from })),
  }))
  vi.doMock("next/cache", () => ({ revalidateTag }))
  return import("@/lib/repositories/leads")
}

describe("Compass applied results survive cache errors", () => {
 beforeEach(()=>{vi.resetModules();revalidateTag.mockReset();vi.stubEnv("USE_SUPABASE_LEADS","true")})
 afterEach(()=>{vi.unstubAllEnvs();vi.resetModules();vi.resetAllMocks()})
 it.each([false,true])("status partial preserved with later write failure=%s",async(fail)=>{
  const table=fakeLeadsTable([lead({id:"a"}),lead({id:"b",confirmed_at:"2026-08-01T00:00:00.000Z"})],fail?{failUpdateCall:2}:{});
  const repo=await loadRepository(table);revalidateTag.mockImplementation(()=>{throw Error("synthetic cache private payload")});
  const error=await repo.applyCompassLeadStatusSync({contactedIds:["a","b"],closedIds:[]},{now:NOW}).catch(e=>e);
  expect(table.rows.map(row=>row.status)).toEqual(fail?["contacted","new"]:["contacted","contacted"]);expect(error).toBeInstanceOf(repo.CompassLeadStatusSyncError);expect(error.partial.contacted).toEqual(fail?["a"]:["a","b"]);expect(error.message).toContain("캐시 갱신 실패");expect(error.message).not.toContain("private payload");if(fail)expect(error.message).toContain("update denied");
 })
 it.each([false,true])("owner partial preserved with later write failure=%s",async(fail)=>{
  const table=fakeLeadsTable([lead({id:"a"}),lead({id:"b"})],fail?{failUpdateCall:2}:{});
  const repo=await loadRepository(table);revalidateTag.mockImplementation(()=>{throw Error("synthetic cache private payload")});
  const error=await repo.applyCompassLeadOwnerSync([{id:"a",to:"owner-a"},{id:"b",to:"owner-b"}]).catch(e=>e);
  expect(table.rows.map(row=>row.assigned_to)).toEqual(fail?["owner-a",undefined]:["owner-a","owner-b"]);expect(error).toBeInstanceOf(repo.CompassLeadOwnerSyncError);expect(error.partial.assigned).toEqual(fail?[{id:"a",to:"owner-a"}]:[{id:"a",to:"owner-a"},{id:"b",to:"owner-b"}]);expect(error.message).toContain("캐시 갱신 실패");expect(error.message).not.toContain("private payload");if(fail)expect(error.message).toContain("update denied");
 })
})
