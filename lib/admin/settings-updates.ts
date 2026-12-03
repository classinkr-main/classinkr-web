import type { PatchNote } from "@/lib/patch-notes-data"

export const SETTINGS_UPDATE_AREAS = {
  site: "홈·어드민",
  product: "ClassIn 제품",
} as const

export type SettingsUpdateArea = keyof typeof SETTINGS_UPDATE_AREAS

export type SettingsUpdate = Pick<PatchNote, "id" | "version" | "title" | "date" | "changes"> & {
  area: SettingsUpdateArea
}

export interface SettingsUpdatesResponse {
  entries: SettingsUpdate[]
  productUnavailable: boolean
}
