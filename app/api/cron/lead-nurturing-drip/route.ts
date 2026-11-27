import { NextRequest, NextResponse } from "next/server"
import { checkCronAuth } from "@/lib/server/cron-auth"
import { processNurturingDrip } from "@/lib/server/lead-nurturing-drip"

export const runtime = "nodejs"

export async function GET(request: NextRequest) {
  const authResult = checkCronAuth(request)
  if (authResult === "missing_secret") {
    return NextResponse.json(
      { error: "CRON_SECRET 환경변수가 설정되지 않았습니다." },
      { status: 401 }
    )
  }
  if (authResult !== "ok") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const dryRun = request.nextUrl.searchParams.get("dry_run") === "1"

  try {
    const result = await processNurturingDrip({ dryRun })
    return NextResponse.json(result)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error("[cron/lead-nurturing-drip] execution failed:", message)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
