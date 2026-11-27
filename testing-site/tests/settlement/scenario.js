const won = new Intl.NumberFormat("ko-KR", { style: "currency", currency: "KRW" })
const entries = [
  { id: "A", gross: 900000, fee: 30000 },
  { id: "B", gross: 650000, fee: 20000 },
]

export function mount(panel) {
  panel.innerHTML = `
    <h2>정산 대기 목록</h2>
    <p class="result" role="status"></p>
    <ul class="settlements"></ul>
  `
  const list = panel.querySelector("ul")
  const status = panel.querySelector('[role="status"]')
  const settled = new Set()

  function updateSummary() {
    const remaining = entries.filter(({ id }) => !settled.has(id))
    const total = remaining.reduce((sum, row) => sum + row.gross - row.fee, 0)
    status.textContent = `정산 대기 ${remaining.length}건 · ${won.format(total)}`
  }

  for (const entry of entries) {
    const item = document.createElement("li")
    const info = document.createElement("div")
    const heading = document.createElement("strong")
    heading.textContent = `정산 ${entry.id} · ${won.format(entry.gross - entry.fee)}`
    const amount = document.createElement("p")
    amount.textContent = `매출 ${won.format(entry.gross)} · 차감 ${won.format(entry.fee)}`
    info.append(heading, amount)
    const button = document.createElement("button")
    button.type = "button"
    button.className = "secondary"
    button.textContent = "정산 완료 처리"
    button.setAttribute("aria-label", `정산 ${entry.id} 완료 처리`)
    const completion = document.createElement("span")
    completion.className = "completion"
    completion.textContent = "정산 완료"
    completion.hidden = true
    completion.tabIndex = -1
    button.addEventListener("click", () => {
      settled.add(entry.id)
      button.hidden = true
      completion.hidden = false
      updateSummary()
      completion.focus()
    })
    item.append(info, button, completion)
    list.append(item)
  }
  updateSummary()
}
