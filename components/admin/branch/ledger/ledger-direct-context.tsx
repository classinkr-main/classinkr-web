"use client"

// 바로 저장(T-D1) 칸 표시 문맥 — 칸 컴포넌트(RevMatrixWeekCell · RevMatrixMonthCell)가 행마다 props 를 더 받지 않고
// "그 칸의 바로 저장 상태"와 "시트에서 열기" 주소를 읽는다. 워크벤치가 바로 저장이 켜졌을 때만 값을 넣는다 —
// 기본값(꺼짐)이면 칸은 지금 그대로 그린다.

import { createContext, useContext } from "react"

import type { DirectCellStatus } from "./direct-save"
import { cellSavingKey } from "./ledger-cell-flight"

export interface LedgerDirectView {
  /** 행 id → 시트에서 그 행(A 열)을 여는 주소. 모르면 null. */
  sheetHrefOf: (rowId: string) => string | null
  /** 행 id → (cellSavingKey → 상태). */
  statusByRow: ReadonlyMap<string, ReadonlyMap<string, DirectCellStatus>>
}

const NONE: LedgerDirectView = {
  sheetHrefOf: () => null,
  statusByRow: new Map(),
}

export const LedgerDirectContext = createContext<LedgerDirectView>(NONE)

/** 그 칸의 바로 저장 상태와 행 주소. 행 id 가 없으면(합산 행) 둘 다 없음. */
export function useLedgerDirectCell(rowId: string | undefined, month: string | undefined, week: number | null): {
  status: DirectCellStatus | null
  sheetHref: string | null
} {
  const view = useContext(LedgerDirectContext)
  if (!rowId || !month) return { status: null, sheetHref: null }
  return {
    status: view.statusByRow.get(rowId)?.get(cellSavingKey(month, week)) ?? null,
    sheetHref: view.sheetHrefOf(rowId),
  }
}
