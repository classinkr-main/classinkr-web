/** Date-only calendar check, matching hardware API readOptionalDate without importing server code. */
export function isHardwareCalendarDate(value: string | null | undefined): value is string {
  if (typeof value !== "string") return false
  const text = value.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false
  const date = new Date(`${text}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text
}
