const won = new Intl.NumberFormat("ko-KR", { style: "currency", currency: "KRW" })
const sales = [
  { month: "11월", date: "11월 18일", category: "소프트웨어", amount: 420000 },
  { month: "11월", date: "11월 20일", category: "하드웨어", amount: 830000 },
  { month: "11월", date: "11월 24일", category: "소프트웨어", amount: 380000 },
  { month: "10월", date: "10월 11일", category: "소프트웨어", amount: 540000 },
  { month: "10월", date: "10월 26일", category: "하드웨어", amount: 650000 },
]

export function mount(panel) {
  panel.innerHTML = `
    <h2>기간별 매출</h2>
    <div class="control-row">
      <label>기간 <select name="month"><option>11월</option><option>10월</option></select></label>
      <label>매출 구분 <select name="category"><option>전체</option><option>소프트웨어</option><option>하드웨어</option></select></label>
    </div>
    <p class="result" role="status"></p>
    <table>
      <thead><tr><th scope="col">매출일</th><th scope="col">구분</th><th scope="col">금액</th></tr></thead>
      <tbody></tbody>
    </table>
  `
  const month = panel.querySelector('[name="month"]')
  const category = panel.querySelector('[name="category"]')
  const tbody = panel.querySelector("tbody")

  function render() {
    const matches = sales.filter((sale) => sale.month === month.value && (category.value === "전체" || sale.category === category.value))
    tbody.replaceChildren()
    for (const sale of matches) {
      const row = tbody.insertRow()
      for (const value of [sale.date, sale.category, won.format(sale.amount)]) row.insertCell().textContent = value
    }
    const total = matches.reduce((sum, sale) => sum + sale.amount, 0)
    panel.querySelector('[role="status"]').textContent = `${matches.length}건 · 합계 ${won.format(total)}`
  }

  month.addEventListener("change", render)
  category.addEventListener("change", render)
  render()
}
