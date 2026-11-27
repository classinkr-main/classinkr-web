const times = {
  "예시 날짜 1": ["10:00", "14:30"],
  "예시 날짜 2": ["11:30", "16:00"],
  "예시 날짜 3": [],
}

export function mount(panel) {
  panel.innerHTML = `
    <h2>쇼룸 방문 신청 예시</h2>
    <form>
      <div class="control-row">
        <label>방문 날짜 <select name="day"><option>예시 날짜 1</option><option>예시 날짜 2</option><option>예시 날짜 3</option></select></label>
        <label>방문 시간 <select name="time" required></select></label>
      </div>
      <button type="submit">방문 시간 확인</button>
    </form>
    <p class="result" role="status" tabindex="-1"></p>
  `
  const form = panel.querySelector("form")
  const day = form.elements.namedItem("day")
  const time = form.elements.namedItem("time")
  const button = form.querySelector("button")
  const status = panel.querySelector('[role="status"]')

  function renderTimes() {
    const available = times[day.value]
    const options = available.length ? available : ["선택 가능한 시간 없음"]
    time.replaceChildren(...options.map((label) => new Option(label)))
    time.disabled = button.disabled = !available.length
    status.textContent = available.length ? "" : "이 날짜에 선택할 수 있는 시간이 없습니다."
  }

  day.addEventListener("change", renderTimes)
  time.addEventListener("change", () => { status.textContent = "" })
  form.addEventListener("submit", (event) => {
    event.preventDefault()
    if (time.disabled) return
    status.textContent = `방문 시간 선택 완료 · ${day.value} ${time.value}`
    status.focus()
  })
  renderTimes()
}
