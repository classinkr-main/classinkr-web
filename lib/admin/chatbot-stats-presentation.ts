/** Read-only presentation: an HTTP success containing a source warning is not a measured zero. */
export function chatbotStatsAvailable(stats: { warning?: string } | null, state: string): boolean {
  return state === "loaded" && stats !== null && !stats.warning
}

export function chatbotStatsRangeLabel(range?: { from: string; to: string | null }): string {
  if (!range) return "집계 기간 확인 필요"
  return `${range.from} ~ ${range.to ?? "현재"} · API 조회 날짜 기준`
}
