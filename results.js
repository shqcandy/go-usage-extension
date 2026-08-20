const $ = (s) => document.querySelector(s)

function fmt(n, d) { return (d == null ? n : n.toFixed(d)).toLocaleString("en-US") }
function pct(r) { return (r * 100).toFixed(2) + "%" }
function hitClass(r) { return r >= 0.8 ? "hit-hi" : r >= 0.5 ? "hit-mid" : "hit-lo" }
function resetText(s) {
  if (s == null) return "—"
  const sec = Math.max(0, Math.round(s))
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60)
  return (d ? d + "天" : "") + (h ? h + "小时" : "") + (m ? m + "分" : "") || "即将重置"
}

function renderTable(el, cols, rows, cellRenderers) {
  const thead = "<thead><tr>" + cols.map((c) => "<th>" + c + "</th>").join("") + "</tr></thead>"
  const tbody = "<tbody>" + rows.map((r) =>
    "<tr>" + cols.map((c, i) => {
      const v = cellRenderers[i](r)
      return v instanceof HTMLElement ? "<td>" + v.outerHTML + "</td>" : "<td>" + (v ?? "") + "</td>"
    }).join("") + "</tr>"
  ).join("") + "</tbody>"
  el.innerHTML = thead + tbody
}

function statCard(k, v, cls) {
  return '<div class="stat"><div class="k">' + k + '</div><div class="v' + (cls ? " " + cls : "") + '">' + v + "</div></div>"
}

function costCell(v) { return "$" + fmt(v ?? 0, 4) }
function dayModelPeakPeakCell(key) {
  const parts = key.split("|")
  const peak = parts.length === 3 ? parts[2] : null
  if (!peak) return '<span style="color:var(--muted)">—</span>'
  return '<span class="pill ' + (peak === "峰值" ? "peak" : "off") + '">' + peak + "</span>"
}
function escCsv(v) {
  const s = String(v ?? "")
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}
function buildDayModelPeakCsv(rows) {
  const header = ["日期", "模型", "时段", "记录数", "输入 token", "缓存命中 token", "输出 token", "缓存命中率", "费用(USD)"]
  const lines = [header.map(escCsv).join(",")]
  for (const r of rows) {
    const parts = r.key.split("|")
    const date = parts[0] || ""
    const model = parts[1] || ""
    const peak = parts.length === 3 ? parts[2] : "全部"
    lines.push([
      date, model, peak,
      r.records,
      r.input,
      r.cacheRead,
      r.output,
      (r.hitRate * 100).toFixed(2) + "%",
      (r.costUsd ?? 0).toFixed(4),
    ].map(escCsv).join(","))
  }
  return "\uFEFF" + lines.join("\n")
}
function downloadCsv(filename, content) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
let _lastDayModelPeakRows = null

function renderResult(data) {
  const { quota, stats } = data
  const t = stats.totals
  $("#status").textContent = ""

  $("#summary").innerHTML =
    '<div class="cards">' +
    statCard("抓取记录数", fmt(t.records)) +
    statCard("其中 Go(lite)", fmt(t.goRecords)) +
    statCard("输入 token(未命中)", fmt(t.input)) +
    statCard("缓存命中 token", fmt(t.cacheRead)) +
    statCard("输出 token", fmt(t.output)) +
    statCard("缓存命中率", pct(t.hitRate), hitClass(t.hitRate)) +
    statCard("全部费用", "$" + fmt(t.costUsd, 4)) +
    statCard("Go 费用", "$" + fmt(t.goCostUsd, 4)) +
    "</div>"

  if (quota && quota.rows) {
    const rows = quota.rows
    const cards = rows.map((r) =>
      statCard(
        r.window + " (限额 $" + r.limitUsd + ")",
        (r.usagePercent ?? "—") + "%",
        (r.usagePercent ?? 0) >= 80 ? "hit-lo" : (r.usagePercent ?? 0) >= 50 ? "hit-mid" : "hit-hi"
      )
    ).join("")
    $("#quota").innerHTML =
      '<h2>Go 套餐额度</h2>' +
      '<div class="cards">' + cards + "</div>" +
      '<p class="sub">' +
      (quota.status === "subscribed-by-other-member" ? "套餐由工作区其他成员订阅。" :
       quota.status === "not-subscribed" ? "该工作区尚未订阅 Go 套餐。" :
       "重置时间: " + rows.map((r) => r.window + " " + resetText(r.resetInSec)).join("，")) +
      "</p>"
  }

  // 仅保留：按日 × 模型（deepseek-v4-flash 再分峰值/非峰值）+ 金额维度
  const rows = stats.dayModelPeak || []
  _lastDayModelPeakRows = rows
  const dmpCols = ["日期", "模型", "时段", "记录数", "输入 token", "缓存命中 token", "输出 token", "缓存命中率", "费用"]
  renderTable($("#tblDayModelPeak"), dmpCols, rows, [
    (r) => r.key.split("|")[0],
    (r) => r.key.split("|")[1] || "—",
    (r) => dayModelPeakPeakCell(r.key),
    (r) => fmt(r.records),
    (r) => fmt(r.input),
    (r) => fmt(r.cacheRead),
    (r) => fmt(r.output),
    (r) => '<span class="' + hitClass(r.hitRate) + '">' + pct(r.hitRate) + "</span>",
    (r) => costCell(r.costUsd),
  ])
  const btn = $("#btnDownload")
  if (btn) btn.disabled = rows.length === 0
}

function renderError(message) {
  $("#status").textContent = "抓取失败：" + message
}

function bindDownload() {
  const btn = document.getElementById("btnDownload")
  if (!btn || btn._bound) return
  btn._bound = true
  btn.addEventListener("click", () => {
    const rows = _lastDayModelPeakRows
    if (!rows || !rows.length) return
    const csv = buildDayModelPeakCsv(rows)
    const d = new Date().toISOString().slice(0, 10)
    downloadCsv("opencode-go-日模型-" + d + ".csv", csv)
  })
}
bindDownload()
document.addEventListener("DOMContentLoaded", bindDownload)

chrome.storage.session.get("goExportResult").then(({ goExportResult }) => {
  if (goExportResult && goExportResult.ok && goExportResult.data) {
    renderResult(goExportResult.data)
    chrome.storage.session.remove("goExportResult")
  } else if (goExportResult && !goExportResult.ok) {
    renderError(goExportResult.error || "未知错误")
    chrome.storage.session.remove("goExportResult")
  } else {
    $("#status").textContent = "未找到抓取结果。请回到 popup 点「开始抓取」。"
  }
})
