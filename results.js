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

function peakCell(key) {
  const peak = key.split("|")[1]
  return '<span class="pill ' + (peak === "峰值" ? "peak" : "off") + '">' + peak + "</span>"
}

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

  const dpCols = ["日期", "时段", "记录数", "输入 token", "缓存命中 token", "输出 token", "缓存命中率"]
  renderTable($("#tblDayPeak"), dpCols, stats.dayPeak, [
    (r) => r.key.split("|")[0],
    (r) => peakCell(r.key),
    (r) => fmt(r.records),
    (r) => fmt(r.input),
    (r) => fmt(r.cacheRead),
    (r) => fmt(r.output),
    (r) => '<span class="' + hitClass(r.hitRate) + '">' + pct(r.hitRate) + "</span>",
  ])

  const dayCols = ["日期", "记录数", "输入 token", "缓存命中 token", "输出 token", "缓存命中率"]
  renderTable($("#tblDay"), dayCols, stats.day, [
    (r) => r.key,
    (r) => fmt(r.records),
    (r) => fmt(r.input),
    (r) => fmt(r.cacheRead),
    (r) => fmt(r.output),
    (r) => '<span class="' + hitClass(r.hitRate) + '">' + pct(r.hitRate) + "</span>",
  ])

  const pkCols = ["时段", "记录数", "输入 token", "缓存命中 token", "输出 token", "缓存命中率"]
  renderTable($("#tblPeak"), pkCols, stats.peak, [
    (r) => '<span class="pill ' + (r.key === "峰值" ? "peak" : "off") + '">' + r.key + "</span>",
    (r) => fmt(r.records),
    (r) => fmt(r.input),
    (r) => fmt(r.cacheRead),
    (r) => fmt(r.output),
    (r) => '<span class="' + hitClass(r.hitRate) + '">' + pct(r.hitRate) + "</span>",
  ])
}

function renderError(message) {
  $("#status").textContent = "抓取失败：" + message
}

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
