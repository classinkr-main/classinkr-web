import type { CompassNeoSupplement } from "@/lib/compass/neo-supplement"

export function CompassNeoSupplementPanel({ value }: { value?: CompassNeoSupplement | null }) {
  const available = value?.status === "available"
  const status = value?.status === "ambiguous" ? "연결이 여러 개여서 보류" : value?.status === "unlinked" ? "명시적 계정 연결 없음" : "보조 정보 미확인"
  return (
    <section aria-label="Compass 보조 정보" className="mt-3 rounded-lg border border-[#e8e8e4] bg-[#fafaf8] p-3 text-xs text-[#615D59]">
      <h4 className="font-semibold text-[#111110]">Compass 보조 정보 · 원천과 별도</h4>
      {available ? <>
        <p className="mt-1">학원: {value.academy ?? "미확인"} · Compass 담당: {value.owner ?? "미확인"}</p>
        <p>Compass 단계: {value.stage ?? "미확인"}</p>
        <p>Compass 레코드 수정 시각: {value.compassUpdatedAt ?? "미확인"}</p>
      </> : <p className="mt-1">{status}</p>}
      {value?.bridgeCheckedAt ? <p>보조 조회 시각: {value.bridgeCheckedAt} · 최대 60초 캐시</p> : null}
      <p className="mt-1">NEO 원천 갱신 시각은 미확인입니다. 잔액·만료·최근 수업·주문은 가져오지 않으며, 위 수정 시각은 해당 값의 최신성을 뜻하지 않습니다.</p>
    </section>
  )
}
