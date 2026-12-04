import { afterEach, expect, it, vi } from "vitest"
import { HomeHeroVideo } from "@/components/home/HomeHeroVideo"
import { HeroVideoBackdrop } from "@/components/media/HeroVideoBackdrop"
import { findElements, renderHook } from "@/tests/branch/helpers/hook-runner"

vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  ...(await import("@/tests/branch/helpers/hook-runner")).hookImpls,
}))

afterEach(() => vi.unstubAllGlobals())

function renderVideo() {
  const view = renderHook(() => HomeHeroVideo({
    src: "/video/test.mp4", pauseLabel: "멈추기", playLabel: "재생", children: null, poster: null,
  }))
  return {
    view,
    backdrop: () => findElements(view.current, (el) => el.type === HeroVideoBackdrop)[0],
    button: () => findElements(view.current, (el) => el.type === "button")[0],
  }
}

it("데이터 절약 중에는 직접 재생해야 영상을 받고, 연결 속도만 바뀌면 재생을 유지한다", async () => {
  const connection = Object.assign(new EventTarget(), { saveData: true })
  vi.stubGlobal("navigator", { connection })
  const { view, backdrop, button } = renderVideo()
  expect(backdrop()).toBeUndefined()
  await view.settle()
  expect(backdrop()).toBeUndefined()
  expect(button().props["aria-label"]).toBe("재생")

  const play = button().props.onClick as () => void
  play()
  await view.settle()
  connection.dispatchEvent(new Event("change"))
  await view.settle()
  expect(backdrop().props).toMatchObject({ loadStrategy: "immediate", paused: false })

  connection.saveData = false
  connection.dispatchEvent(new Event("change"))
  await view.settle()
  expect(backdrop().props.loadStrategy).toBe("idle")
  connection.saveData = true
  connection.dispatchEvent(new Event("change"))
  await view.settle()
  expect(backdrop()).toBeUndefined()
  view.unmount()
})

it("연결 정보 API가 없는 브라우저는 기존 화면 폭·동작 설정과 idle 조건을 지킨다", async () => {
  vi.stubGlobal("navigator", {})
  const { view, backdrop } = renderVideo()
  expect(backdrop()).toBeUndefined()
  await view.settle()
  expect(backdrop().props).toMatchObject({
    loadStrategy: "idle",
    mediaQuery: "(min-width: 64rem) and (prefers-reduced-motion: no-preference)",
  })
  view.unmount()
})
