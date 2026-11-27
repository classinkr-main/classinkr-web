const won = new Intl.NumberFormat("ko-KR", { style: "currency", currency: "KRW" })
const storageKey = "classin-tests-quote-v2"
const sample = Object.freeze({
  title: "소프트웨어 라이선스 견적",
  quantity: 10,
  discount: 10,
  version: 1,
  shared: false,
  deleted: false,
})

function readQuote() {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey))
    if (typeof value?.title === "string" && value.title.trim() && value.title.length <= 80 &&
        Number.isInteger(value.quantity) && value.quantity >= 1 && value.quantity <= 1000 &&
        Number.isInteger(value.discount) && value.discount >= 0 && value.discount <= 100 &&
        Number.isSafeInteger(value.version) && value.version > 0 &&
        typeof value.shared === "boolean" && typeof value.deleted === "boolean") return value
  } catch {
    // A browser without storage can still run the test in memory.
  }
  return { ...sample }
}

export function mount(panel) {
  panel.innerHTML = `
    <nav class="quote-actions" aria-label="견적 보기">
      <button type="button" class="secondary" data-action="active" aria-pressed="true">견적 목록</button>
      <button type="button" class="secondary" data-action="trash" aria-pressed="false">삭제함</button>
    </nav>
    <p class="result" role="status" tabindex="-1"></p>
    <p class="quote-empty" hidden></p>
    <article data-document aria-label="샘플 견적">
      <div class="quote-heading">
        <h2 data-title></h2>
        <p class="field-note" data-state></p>
      </div>
      <form hidden>
        <label>견적 제목 <input name="title" maxlength="80" required></label>
        <div class="control-row">
          <label>라이선스 수량 <input type="number" name="quantity" min="1" max="1000" step="1" required></label>
          <label>할인율 (%) <input type="number" name="discount" min="0" max="100" step="1" required></label>
        </div>
        <div class="quote-actions">
          <button type="submit">변경 저장</button>
          <button type="button" class="secondary" data-action="cancel">편집 취소</button>
        </div>
      </form>
      <dl class="totals" aria-label="견적 요약">
        <div><dt>할인 전 금액</dt><dd data-amount="subtotal"></dd></div>
        <div><dt>할인 금액</dt><dd data-amount="discount"></dd></div>
        <div class="total"><dt>할인 적용 금액</dt><dd data-amount="total"></dd></div>
      </dl>
      <div class="quote-actions" data-document-actions>
        <button type="button" data-action="edit">이어서 편집</button>
        <button type="button" class="secondary" data-action="share">공유 상태로 전환</button>
        <button type="button" class="secondary" data-action="delete">견적 삭제</button>
        <button type="button" data-action="restore">복구</button>
      </div>
      <p class="field-note quote-share-state" data-share-state></p>
    </article>
    <button type="button" class="secondary quote-reset" data-action="reset">샘플 초기화</button>
    <dialog aria-labelledby="quote-delete-title" aria-describedby="quote-delete-description">
      <h2 id="quote-delete-title">견적서를 삭제할까요?</h2>
      <p id="quote-delete-description">견적을 삭제함으로 옮기고 공유 링크를 중지합니다.</p>
      <div class="quote-actions">
        <button type="button" class="secondary" data-action="keep" autofocus>취소</button>
        <button type="button" data-action="confirm-delete">삭제함으로 이동</button>
      </div>
    </dialog>
  `

  const action = (name) => panel.querySelector(`[data-action="${name}"]`)
  const form = panel.querySelector("form")
  const article = panel.querySelector("[data-document]")
  const summary = panel.querySelector('[role="status"]')
  const dialog = panel.querySelector("dialog")
  const input = (name) => form.elements.namedItem(name)
  let quote = readQuote()
  let trash = quote.deleted
  let editing = false

  function announce(message) {
    summary.textContent = message
    if (message) summary.focus()
  }

  function renderTotals(quantity, discount) {
    const subtotal = quantity * 30000
    const reduction = Math.round(subtotal * discount / 100)
    for (const [key, amount] of Object.entries({ subtotal, discount: reduction, total: subtotal - reduction })) {
      panel.querySelector(`[data-amount="${key}"]`).textContent = won.format(amount)
    }
  }

  function render() {
    action("active").setAttribute("aria-pressed", String(!trash))
    action("trash").setAttribute("aria-pressed", String(trash))
    const empty = panel.querySelector(".quote-empty")
    const visible = quote.deleted === trash
    empty.hidden = visible
    empty.textContent = trash ? "삭제된 견적서가 없습니다." : "저장된 견적서가 없습니다."
    article.hidden = !visible
    if (!visible) return

    panel.querySelector("[data-title]").textContent = quote.title
    panel.querySelector("[data-state]").textContent =
      `샘플 견적 · v${quote.version} · ${quote.deleted ? "삭제함" : quote.shared ? "공유됨" : "작성 중"}`
    form.hidden = !editing
    panel.querySelector("[data-document-actions]").hidden = editing
    action("edit").hidden = quote.shared || trash
    action("share").hidden = quote.shared || trash
    action("delete").hidden = trash
    action("restore").hidden = !trash
    panel.querySelector("[data-share-state]").textContent = trash
      ? "공유 링크가 중지된 상태입니다."
      : quote.shared ? "공유 중인 견적은 읽기 전용입니다." : ""
    renderTotals(quote.quantity, quote.discount)
  }

  function save(update) {
    quote = { ...quote, ...update }
    try { sessionStorage.setItem(storageKey, JSON.stringify(quote)) } catch { /* Keep the in-memory sample. */ }
    render()
  }

  function selectFolder(deleted) {
    trash = deleted
    editing = false
    announce("")
    render()
  }

  action("active").addEventListener("click", () => selectFolder(false))
  action("trash").addEventListener("click", () => selectFolder(true))
  action("edit").addEventListener("click", () => {
    if (quote.shared || quote.deleted) return
    editing = true
    input("title").value = quote.title
    input("title").setCustomValidity("")
    input("quantity").value = quote.quantity
    input("discount").value = quote.discount
    announce("")
    render()
    input("title").focus()
  })
  action("cancel").addEventListener("click", () => {
    editing = false
    render()
    action("edit").focus()
  })
  form.addEventListener("input", () => {
    input("title").setCustomValidity("")
    if (input("quantity").validity.valid && input("discount").validity.valid) {
      renderTotals(Number(input("quantity").value), Number(input("discount").value))
    }
  })
  form.addEventListener("submit", (event) => {
    event.preventDefault()
    if (!editing || quote.shared || quote.deleted) return
    const title = input("title").value.trim()
    if (!title) {
      input("title").setCustomValidity("견적 제목을 입력해 주세요.")
      input("title").reportValidity()
      return
    }
    const quantity = Number(input("quantity").value)
    const discount = Number(input("discount").value)
    const changed = title !== quote.title || quantity !== quote.quantity || discount !== quote.discount
    editing = false
    if (changed) save({ title, quantity, discount, version: quote.version + 1 })
    else render()
    announce(changed ? `변경을 저장했습니다. 견적 v${quote.version}` : "변경 내용이 없습니다.")
  })
  action("share").addEventListener("click", () => {
    if (quote.deleted || quote.shared) return
    save({ shared: true })
    announce("공유됨 상태로 전환했습니다.")
  })
  action("delete").addEventListener("click", () => dialog.showModal())
  action("keep").addEventListener("click", () => dialog.close())
  action("confirm-delete").addEventListener("click", () => {
    dialog.close()
    save({ deleted: true })
    announce("견적서를 삭제함으로 이동했습니다.")
  })
  action("restore").addEventListener("click", () => {
    trash = false
    save({ deleted: false })
    announce("견적서를 복구했습니다.")
  })
  action("reset").addEventListener("click", () => {
    editing = false
    trash = false
    save(sample)
    announce("샘플을 처음 상태로 돌렸습니다.")
  })
  render()
}
