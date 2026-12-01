// R-13 — scripts/run-branch-sync.ts 가 시트 고정을 무시하고 REV 를 다시 읽어 12/1 스냅샷 미러를 덮어썼다(실행 기록도 "all").
// 스크립트는 .env.local 을 읽고 바로 main() 을 돌려 불러올 수 없으므로 원문으로 배선을 본다 — 계획은 앱 runAll 과 같은
// planSyncParts(고정 중 REV 제외, --rev-snapshot-reread 만 예외)이고, 기록은 syncRunSourceFor(실제로 돌린 부분)다.
import { readFileSync } from "fs"
import { join } from "path"
import { describe, expect, it } from "vitest"

import { planSyncParts, syncRunSourceFor } from "@/lib/branch/sync/sync-parts"
import { resolveRevSheetLock } from "@/lib/branch/rev-sheet-lock"

const script = readFileSync(join(process.cwd(), "scripts/run-branch-sync.ts"), "utf8")

describe("scripts/run-branch-sync.ts — 시트 고정", () => {
  it("앱과 같은 계획(planSyncParts + currentRevSheetLock)으로 REV 읽기를 정하고, 예외는 --rev-snapshot-reread 뿐", () => {
    expect(script).toMatch(/planSyncParts\(\s*\["rev", "hw"\],\s*currentRevSheetLock\(\)/)
    expect(script).toContain('allowLockedRevRead: process.argv.includes("--rev-snapshot-reread")')
    // REV 읽기·교체는 계획에 rev 가 있을 때만
    expect(script).toMatch(/if \(readRev\) \{[\s\S]*replace_branch_rev_deals[\s\S]*\}/)
  })

  it("실행 기록은 실제로 돌린 부분 — 기록값을 글자로 박지 않는다", () => {
    expect(script).not.toContain('source: "all"')
    expect(script).toContain("syncRunSourceFor(")
  })

  it("계획 자체: 고정 중이면 rev 가 빠지고(hw 만 → 'hw'), 플래그를 주면 rev 를 읽는다(→ 'all')", () => {
    const lock = resolveRevSheetLock("2026-12-01", "2026-12-02")
    expect(planSyncParts(["rev", "hw"], lock).parts.includes("rev")).toBe(false)
    expect(planSyncParts(["rev", "hw"], lock, { allowLockedRevRead: true }).parts.includes("rev")).toBe(true)
    expect(syncRunSourceFor(["hw"])).toBe("hw")
    expect(syncRunSourceFor(["rev", "hw"])).toBe("all")
  })
})
