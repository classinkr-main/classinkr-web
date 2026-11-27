import { homeScenario, scenarios } from "./scenarios.mjs"

const content = document.querySelector("#content")
const openScenarios = scenarios.filter((scenario) => scenario.enabled)
const showGallery = new URLSearchParams(location.search).get("view") === "all"
const directSlug = content.dataset.scenario
const spotlight = showGallery ? null : openScenarios.find((scenario) => scenario.slug === homeScenario)

function element(tag, text, className) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (className) node.className = className
  return node
}

function link(label, href, className) {
  const anchor = element("a", label, className)
  anchor.href = href
  return anchor
}

function intro(title, description) {
  const heading = element("div", "", "intro")
  heading.append(element("h1", title), element("p", description))
  return heading
}

function addShareControls(scenario) {
  const url = new URL(`/tests/${scenario.slug}/`, location.origin).href
  const controls = element("div", "", "test-actions")
  const copy = element("button", "테스트 주소 복사", "secondary")
  copy.type = "button"
  const fallback = element("input")
  fallback.type = "text"
  fallback.readOnly = true
  fallback.value = url
  fallback.setAttribute("aria-label", "기능 테스트 주소")
  fallback.hidden = true
  const status = element("p", "", "result")
  status.setAttribute("role", "status")
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(url)
      status.textContent = "테스트 주소를 복사했습니다."
    } catch {
      fallback.hidden = false
      fallback.focus()
      fallback.select()
      status.textContent = "선택된 테스트 주소를 복사해 주세요."
    }
  })

  const reportUrl = new URL("https://classin.co.kr/admin/requests")
  reportUrl.searchParams.set("screen", scenario.screen)
  reportUrl.searchParams.set("testVersion", scenario.version)
  controls.append(copy, link("이 기능의 문제 신고", reportUrl, "report-link"))
  content.append(controls, status, fallback)
}

function showList() {
  content.append(intro("테스트할 기능을 선택하세요", "기능을 고르면 해당 화면만 열립니다. 각 테스트 주소를 팀에 바로 공유할 수 있습니다."))
  if (!openScenarios.length) {
    content.append(element("p", "현재 열려 있는 테스트가 없습니다.", "empty"))
    return
  }
  const list = element("ul", "", "scenario-list")
  for (const scenario of openScenarios) {
    const item = element("li")
    const route = link("", `/tests/${scenario.slug}/`, "scenario-link")
    const label = element("div", "", "scenario-title")
    label.append(element("h2", scenario.title), element("span", scenario.category, "category"))
    route.append(label, element("p", scenario.description))
    item.append(route)
    list.append(item)
  }
  content.append(list)
}

async function showScenario(scenario) {
  document.title = `${scenario.title} · ClassIn 팀 테스트`
  content.append(link("← 열린 테스트 목록", "/?view=all", "back"))
  content.append(intro(scenario.title, scenario.description))
  const details = element("div", "", "scenario-context")
  details.append(element("span", "샘플 데이터"), element("span", scenario.version))
  content.append(details)
  const panel = element("section")
  panel.setAttribute("aria-label", scenario.title + " 테스트")
  panel.setAttribute("aria-busy", "true")
  const pending = element("p", "테스트 화면을 불러오는 중…", "field-note")
  pending.setAttribute("role", "status")
  panel.append(pending)
  content.append(panel)
  addShareControls(scenario)

  try {
    const { mount } = await import(`/tests/${scenario.slug}/scenario.js`)
    await mount(panel)
    pending.remove()
  } catch {
    const alert = element("p", "테스트 화면을 불러오지 못했습니다.")
    alert.setAttribute("role", "alert")
    panel.replaceChildren(alert, link("다시 열기", location.href))
  } finally {
    panel.removeAttribute("aria-busy")
  }
}

const selected = directSlug ? openScenarios.find((scenario) => scenario.slug === directSlug) : spotlight
if (selected) {
  void showScenario(selected)
} else if (directSlug) {
  content.append(intro("이 테스트는 닫혔습니다", "현재 열려 있는 다른 기능을 선택할 수 있습니다."))
  content.append(link("열린 테스트 목록", "/?view=all", "back"))
} else {
  showList()
}
