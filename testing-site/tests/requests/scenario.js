const accepted = ["image/png", "image/jpeg", "image/webp"]

export function mount(panel) {
  panel.innerHTML = `
    <h2>새 요청</h2>
    <form id="request">
      <label>분류 <select name="kind" required><option value="bug">오류</option><option value="idea">개선</option><option value="data">데이터</option><option value="question">질문</option></select></label>
      <label>제목 <input name="title" required maxlength="120" placeholder="예시: 저장 버튼을 눌러도 반응이 없어요"></label>
      <label>내용 <textarea name="description" required maxlength="4000" rows="3"></textarea></label>
      <label>관련 로그 <textarea name="logs" maxlength="8000" rows="3" placeholder="예시: 12:30 · 테스트 오류 QA-01"></textarea></label>
      <label>캡처 <input id="capture" type="file" accept="image/png,image/jpeg,image/webp" aria-describedby="capture-help"></label>
      <p id="capture-help">이 양식에 스크린샷을 붙여넣을 수 있습니다. PNG, JPG, WebP 1장 · 최대 2MB.</p>
      <img id="preview" hidden alt="첨부 캡처 미리보기">
      <button id="remove" class="secondary" type="button" hidden>첨부 제거</button>
      <p role="alert" class="form-error" id="error"></p>
      <button type="submit">테스트 접수</button>
    </form>
    <p id="result" class="result" role="status" tabindex="-1" hidden></p>
  `

  const form = panel.querySelector("form")
  const input = panel.querySelector("#capture")
  const preview = panel.querySelector("#preview")
  const remove = panel.querySelector("#remove")
  const error = panel.querySelector("#error")
  const result = panel.querySelector("#result")
  let previewUrl = null
  let captureInvalid = false

  function selectCapture(file) {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    previewUrl = null
    preview.removeAttribute("src")
    preview.hidden = true
    remove.hidden = true
    error.textContent = ""
    captureInvalid = false
    if (!file) return
    if (!accepted.includes(file.type) || !file.size || file.size > 2 * 1024 * 1024) {
      error.textContent = "2MB 이하의 PNG, JPG 또는 WebP 이미지를 선택해 주세요."
      captureInvalid = true
      input.value = ""
      remove.hidden = false
      return
    }
    previewUrl = URL.createObjectURL(file)
    preview.src = previewUrl
    preview.hidden = false
    remove.hidden = false
  }

  input.addEventListener("change", () => selectCapture(input.files[0]))
  form.addEventListener("paste", (event) => {
    const file = Array.from(event.clipboardData?.files ?? []).find((item) => item.type.startsWith("image/"))
    if (!file) return
    event.preventDefault()
    input.value = ""
    selectCapture(file)
  })
  remove.addEventListener("click", () => {
    input.value = ""
    selectCapture()
    input.focus()
  })
  form.addEventListener("submit", (event) => {
    event.preventDefault()
    if (captureInvalid) return
    const data = new FormData(form)
    const title = data.get("title").trim()
    if (!title || !data.get("description").trim()) {
      error.textContent = "제목과 내용을 입력해 주세요."
      return
    }
    error.textContent = ""
    result.textContent = `테스트 접수 완료 · ${title}${previewUrl ? " · 캡처 1장" : ""}${data.get("logs").trim() ? " · 로그 포함" : ""}`
    result.hidden = false
    result.focus()
  })
  form.addEventListener("input", () => {
    result.hidden = true
    if (!captureInvalid) error.textContent = ""
  })
}
