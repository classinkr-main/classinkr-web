import { NextRequest, NextResponse } from "next/server"
import { verifyAdmin } from "@/lib/admin-auth"
import { adminCachedJson } from "@/lib/admin-api-response"
import { unstable_cache } from "next/cache"
import { readBranchTab, readRangeWithFormat, envSheetId } from "@/lib/branch/google-sheets"
import { parseDsh } from "@/lib/branch/parsers/dsh"
import { parseSeg, SEG_MISSING_MESSAGE, SEG_RANGE, type SegRow } from "@/lib/branch/parsers/seg"
import { parseKpi } from "@/lib/branch/parsers/kpi"
import { listBranchRevDealsFresh } from "@/lib/repositories/branch-deals"
import { listHwInbound, listHwOutbound, listHwStock } from "@/lib/repositories/branch-hw"
import { DATA_QUALITY_RULE_COUNT, runDataQuality } from "@/lib/branch/computations/data-quality"
import { fyOf } from "@/lib/branch/fiscal"
import { readCompassKrTeam } from "@/lib/compass/kr-team"
import { getBusinessDateParts } from "@/lib/business-time"
import { listHardwareItems } from "@/lib/repositories/hardware-inventory"
import { parseRev } from "@/lib/branch/parsers/rev"
import { currentRevSheetLock, isRevSheetLockActive } from "@/lib/branch/rev-sheet-lock"

// ── 시트 QC 레인 ──────────────────────────────────────────────────────────────
// 이 라우트의 점검(DQ-2/3/4/10: REV 색·월 헤더 추출, DQ-7/13: DSH/KPI 구조)은
// "시트 동기화 산출물"의 품질 검사다. DQ-9는 운영 제품 카탈로그, DQ-10은 라이브 REV
// 색상·행과 미러를 대조한다. summary/kpi처럼 DB 액티브 임포트를 우선하면
// 다음 캡처의 원천이 될 시트 미러를 검사할 수 없으므로 의도적으로 시트만 파싱한다.
// 캐시 키를 summary/kpi의 DB-우선 readDsh(키 ["branch-dsh"] 등)와 공유하면 먼저
// 워밍한 쪽의 데이터셋이 서빙될 수 있어 시트 QC 전용 키로 분리한다.
// 태그는 sync 라우트의 무효화(["branch-dsh","branch-seg","branch-kpi"])를 그대로 받도록 유지.
// TTL 60→300초(품질 웨이브3): DQ 이슈는 시트 편집을 즉시 반영해야 하는 정본 수치가
// 아니라 후행 QC 지표(위 주석)라 정확성에 영향이 없다 — sync 라우트가 동기화 직후
// 이 태그들을 무효화하므로(app/api/admin/branch/sync/route.ts:20 cacheTags) "방금 동기화"
// 직후에는 여전히 즉시 갱신되고, TTL은 동기화 없이 유휴 상태로 재요청될 때만 체감된다.
// DSH·KPI·REV 탭은 이름이 아니라 gid 로 찾는다(lib/branch/sheet-tabs.ts — 2026-12-04 탭 이름 변경).
const readDsh = unstable_cache(
  async () => parseDsh((await readBranchTab(envSheetId("dashboard"), "dsh")).grid, fyOf(new Date())),
  ["branch-dsh-sheet-qc"], { revalidate: 300, tags: ["branch-dsh"] },
)
// v2 시트(FY26-27 Sales Ledger)에는 '4. 지역 매출' 탭이 없다. SEG 탭이 없어도 나머지 QC 규칙은 살아 있어야 하므로
// 실패를 빈 배열로 강등하되, "원천 없음"을 응답에 밝힌다(checkSources.seg·warnings) — 빈 데이터를 정상처럼 보이지 않게.
// 탭이 없음(범위 해석 실패) = "missing", 그 밖의 읽기 실패 = "unavailable".
type SegRead = { rows: SegRow[]; state: "ready" | "missing" | "unavailable" }
const readSeg = unstable_cache(
  async (): Promise<SegRead> => {
    try {
      return { rows: parseSeg(await readRangeWithFormat(envSheetId("dashboard"), SEG_RANGE)), state: "ready" }
    } catch (e) {
      return { rows: [], state: /Unable to parse range/i.test(String(e)) ? "missing" : "unavailable" }
    }
  },
  // 반환 모양이 배열 → { rows, state } 로 바뀌어 키에 v2 를 붙인다 — 이전 배포의 캐시 배열을 새 모양으로 읽지 않게.
  ["branch-seg-sheet-qc-v2"], { revalidate: 300, tags: ["branch-seg"] },
)
const readKpi = unstable_cache(
  async () => parseKpi((await readBranchTab(envSheetId("dashboard"), "kpi")).grid),
  ["branch-kpi-sheet-qc"], { revalidate: 300, tags: ["branch-kpi"] },
)
// 갓 동기화한 미러와 캐시에 남은 이전 시트 색상을 비교해 오탐하지 않도록 직접 읽는다.
async function readRevColors(fy: number, today: string) {
  return parseRev((await readBranchTab(envSheetId("dashboard"), "rev")).grid, { refFy: fy, today })
}

export async function GET(req: NextRequest) {
  const err = await verifyAdmin(req); if (err) return err
  try {
    // deals도 시트 미러(branch_rev_deals)를 직접 읽는다 — REV 매출 집계용이 아니라
    // 시트 추출 품질(색 데이터·월 헤더) 검사 대상이기 때문. 매출 수치가 필요해지면
    // lib/branch/read-rev-deals.ts의 readRevDealsPreferActive를 써야 한다.
    const now = new Date()
    const today = getBusinessDateParts(now).date
    const month = today.slice(0, 7)
    // 시트 고정(12/1) 중에는 REV 가 얼어 있다 — 얼린 미러를 오늘 날짜의 라이브 파싱과 비교하면 DQ-10 이 영영 남는다(R-11).
    // 라이브 REV 를 읽지 않고(undefined = DQ-10 건너뜀) checkSources 에 frozen 으로 알린다.
    const revFrozen = isRevSheetLockActive(currentRevSheetLock(now))
    const [dsh, segRead, kpi, deals, hwInbound, hwOutbound, hwStock, compass, hardwareCatalog, revColors] = await Promise.all([
      readDsh(), readSeg(), readKpi(), listBranchRevDealsFresh(), listHwInbound(), listHwOutbound(), listHwStock(),
      readCompassKrTeam(month),
      listHardwareItems().catch(() => null),
      revFrozen ? undefined : readRevColors(fyOf(now), today).catch(() => null),
    ])
    const seg = segRead.rows
    // 원본이 비었는데 기존 미러의 색상 검사가 성공한 것처럼 보이지 않게 한다.
    const revColorSource = revColors?.length === 0 && deals.length > 0 ? null : revColors
    const issues = runDataQuality({ deals, dsh, kpi, seg, hwInbound, hwOutbound, hwStock,
      currentKpiMembers: compass.state === "ready" ? compass.snapshot.roster.map((p) => p.name) : undefined,
      hardwareCatalog, revColorSource,
    })
    return adminCachedJson({
      issues,
      checkedAt: new Date().toISOString(),
      ruleCount: DATA_QUALITY_RULE_COUNT,
      // 검사값은 시트 레인이며 현재 대상 여부만 Compass 명부와 대조한다.
      lane: "sheet-qc",
      currentRosterState: compass.state,
      checkSources: {
        hardwareCatalog: hardwareCatalog ? "ready" : "unavailable",
        revColors: revFrozen ? "frozen" : revColorSource ? "ready" : "unavailable",
        // 지역(SEG) 원천 — "missing" 이면 탭이 없어 DQ-11 을 건너뛴 것이다(0행이 아니다).
        seg: segRead.state,
      },
      ...(segRead.state !== "ready" ? { warnings: [segRead.state === "missing" ? SEG_MISSING_MESSAGE : `지역(SEG) 탭을 읽지 못해 지역 점검(DQ-11)을 건너뜁니다.`] } : {}),
      sourceCounts: {
        deals: deals.length,
        dshRows: dsh.rows.length,
        dshMembers: Object.keys(dsh.members).length,
        kpiRows: kpi.length,
        // 원천이 없으면 0행이 아니라 칸을 뺀다 — "SEG 행 0"을 정상 수치처럼 보이지 않게(checkSources.seg 참고).
        ...(segRead.state === "ready" ? { segRows: seg.length } : {}),
        hwInbound: hwInbound.length,
        hwOutbound: hwOutbound.length,
        hwStock: hwStock.length,
      },
    })
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 })
  }
}
