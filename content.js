const APP_URL = "https://opencode.ai"
const PEAK_HOURS_UTC = new Set([1, 2, 3, 6, 7, 8, 9])

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const waitFor = async (fn, timeout = 3000) => {
  const t0 = Date.now()
  for (;;) {
    const v = fn()
    if (v) return v
    if (Date.now() - t0 > timeout) return null
    await sleep(50)
  }
}
const int = (v) => parseInt(String(v ?? "").replace(/[^\d-]/g, ""), 10) || 0

function buildRefResolver(html) {
  const objs = new Map()
  const aliases = new Map()
  let m
  const objRe = /\$R\[(\d+)\]=(\{(?:[^{}]|\{[^{}]*\})*\})/g
  while ((m = objRe.exec(html))) objs.set(+m[1], m[2])
  const aliasRe = /\$R\[(\d+)\]=(\$R\[\d+\])/g
  while ((m = aliasRe.exec(html))) aliases.set(+m[1], +m[2].match(/\d+/)[0])
  return (id) => {
    let n = id, g = 0
    while (aliases.has(n) && g++ < 50) n = aliases.get(n)
    return objs.get(n) ?? null
  }
}

function parseSerovalObject(raw) {
  if (!raw) return null
  const out = {}
  const re = /(\w+):(true|false|null|"[^"]*"|-?\d+(?:\.\d+)?)/g
  let m
  while ((m = re.exec(raw))) {
    let v = m[2]
    if (v === "true") v = true
    else if (v === "false") v = false
    else if (v === "null") v = null
    else if (v.startsWith('"')) v = v.slice(1, -1)
    else v = Number(v)
    out[m[1]] = v
  }
  return out
}

function pickStr(s, key) {
  const m = s.match(new RegExp(key + ':"([^"]*)"'))
  return m ? m[1] : null
}
function pickNum(s, key) {
  const m = s.match(new RegExp(key + ":(-?\\d+)"))
  return m ? +m[1] : null
}
function pickTime(s) {
  let m = s.match(/timeCreated:new Date\((\d+)\)/)
  if (m) return +m[1]
  m = s.match(/timeCreated:(\d+)/)
  if (m) return +m[1]
  m = s.match(/timeCreated:"([^"]+)"/)
  if (m) return Date.parse(m[1])
  return null
}
function pickPlan(s, resolve) {
  const m = s.match(/enrichment:(\$R\[\d+\]|\{[^{}]*\}|null)/)
  if (!m || m[1] === "null") return "other"
  let raw = m[1]
  if (m[1].startsWith("$R[")) {
    raw = resolve(+m[1].match(/\d+/)[0]) ?? ""
  }
  const p = raw.match(/plan:"(\w+)"/)
  return p ? p[1] : "other"
}

function extractUsageRecords(text) {
  const resolve = buildRefResolver(text)
  const recs = []
  const objRe = /\$R\[(\d+)\]=(\{(?:[^{}]|\{[^{}]*\})*\})/g
  let m
  while ((m = objRe.exec(text))) {
    const s = m[2]
    if (!s.includes("inputTokens") || !s.includes("timeCreated")) continue
    const timeCreated = pickTime(s)
    const model = pickStr(s, "model")
    const inputTokens = pickNum(s, "inputTokens")
    if (timeCreated === null || !model || inputTokens === null) continue
    recs.push({
      timeCreated,
      model,
      inputTokens,
      cacheReadTokens: pickNum(s, "cacheReadTokens") ?? 0,
      cacheWrite5mTokens: pickNum(s, "cacheWrite5mTokens") ?? 0,
      cacheWrite1hTokens: pickNum(s, "cacheWrite1hTokens") ?? 0,
      outputTokens: pickNum(s, "outputTokens") ?? 0,
      reasoningTokens: pickNum(s, "reasoningTokens") ?? 0,
      cost: pickNum(s, "cost") ?? 0,
      sessionID: pickStr(s, "sessionID") ?? "",
      plan: pickPlan(s, resolve),
    })
  }
  return recs
}

async function fetchQuota(workspaceId) {
  const res = await fetch(APP_URL + "/workspace/" + workspaceId + "/go", { headers: { accept: "text/html" } })
  if (!res.ok) throw new Error("/go 页面返回 " + res.status)
  const html = await res.text()
  const doc = new DOMParser().parseFromString(html, "text/html")

  const resolve = buildRefResolver(html)
  const windows = {}
  const labelRe = /(rollingUsage|weeklyUsage|monthlyUsage):\$R\[(\d+)\]/g
  let m
  while ((m = labelRe.exec(html))) {
    const obj = parseSerovalObject(resolve(+m[2]))
    if (obj && obj.usagePercent !== undefined) windows[m[1]] = obj
  }

  const domItems = [...doc.querySelectorAll('[data-slot="usage-item"]')].map((el) => ({
    percent: parseFloat((el.querySelector('[data-slot="usage-value"]')?.textContent ?? "").replace(/[^\d.]/g, "")),
    resetText: el.querySelector('[data-slot="reset-time"]')?.textContent.replace(/\s+/g, " ").trim() ?? "",
  }))

  let status = "subscribed"
  if (doc.querySelector('[data-slot="other-message"]')) status = "subscribed-by-other-member"
  else if (doc.querySelector('[data-slot="promo-description"]')) status = "not-subscribed"

  const order = ["rollingUsage", "weeklyUsage", "monthlyUsage"]
  const meta = [
    { window: "滚动 5 小时", limitUsd: 12 },
    { window: "每周", limitUsd: 30 },
    { window: "每月", limitUsd: 60 },
  ]
  const rows = order.map((k, i) => {
    const s = windows[k]
    const d = domItems[i]
    return {
      window: meta[i].window,
      limitUsd: meta[i].limitUsd,
      usagePercent: s?.usagePercent ?? (d && Number.isFinite(d.percent) ? d.percent : null),
      resetInSec: s?.resetInSec ?? null,
      resetText: d?.resetText ?? "",
    }
  })
  return { status, rows }
}

function parseCostCell(cell) {
  const text = (cell?.textContent ?? "").replace(/\s+/g, " ").trim()
  let plan = "other"
  if (/^Go\s*\(/.test(text)) plan = "lite"
  else if (/^Black\s*\(/.test(text)) plan = "sub"
  else if (/^BYOK\s*\(/i.test(text)) plan = "byok"
  const m = text.match(/\$(\d+(?:\.\d+)?)/)
  return { plan, costUsd: m ? parseFloat(m[1]) : null }
}

function parseTitleDate(s) {
  if (!s) return null
  let t = Date.parse(s)
  if (!isNaN(t)) return new Date(t)
  const y = s.match(/(20\d{2})/)
  if (!y) return null
  const year = +y[1]
  const names = []
  for (let i = 0; i < 12; i++) {
    const n = new Intl.DateTimeFormat(undefined, { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2020, i, 1)))
    names.push(n.replace(/\s+/g, "").toLowerCase())
  }
  const lower = s.toLowerCase().replace(/\s+/g, "")
  let month = null
  for (let i = 0; i < 12; i++) {
    if (lower.includes(names[i])) { month = i + 1; break }
  }
  if (!month) {
    const mm = s.match(/(\d{1,2})月/)
    if (mm) month = +mm[1]
  }
  if (!month) return null
  let day = null
  const dm = s.match(/(\d{1,2})日/)
  if (dm) day = +dm[1]
  else {
    const nums = [...s.matchAll(/(\d{1,2})(?!\d)/g)].map((x) => +x[0]).filter((n) => n >= 1 && n <= 31 && n !== year && n !== month)
    if (nums.length >= 1) day = nums[0]
  }
  if (!day) return null
  const tm = s.match(/(\d{1,2}):(\d{2}):(\d{2})/)
  if (!tm) return null
  let hour = +tm[1]
  if (/pm|下午|晚|午后/i.test(s) && hour < 12) hour += 12
  else if (/am|上午|午前/i.test(s) && hour === 12) hour = 0
  return new Date(Date.UTC(year, month - 1, day, hour, +tm[2], +tm[3]))
}

function readRow(row) {
  const dateTd = row.querySelector('[data-slot="usage-date"]')
  const modelTd = row.querySelector('[data-slot="usage-model"]')
  const tokenTds = row.querySelectorAll('td[data-slot="usage-tokens"]')
  const costTd = row.querySelector('[data-slot="usage-cost"]')
  const sessionTd = row.querySelector('[data-slot="usage-session"]')
  const totalOf = (td) => td?.querySelector('[data-slot="tokens-with-breakdown"] > span')?.textContent.trim() ?? ""
  return {
    dateUtc: dateTd?.getAttribute("title") ?? "",
    model: modelTd?.textContent.trim() ?? "",
    inputTotal: totalOf(tokenTds[0]),
    outputTotal: totalOf(tokenTds[1]),
    session: sessionTd?.textContent.trim() ?? "",
    ...parseCostCell(costTd),
  }
}

async function readBreakdown(cell) {
  let popup = cell.querySelector('[data-slot="breakdown-popup"]')
  if (!popup) {
    const btn = cell.querySelector('[data-slot="breakdown-button"]')
    if (!btn) return null
    btn.click()
    popup = await waitFor(() => cell.querySelector('[data-slot="breakdown-popup"]'), 2500)
  }
  if (!popup) return null
  const rows = [...popup.querySelectorAll('[data-slot="breakdown-row"]')].map((r) =>
    r.querySelector('[data-slot="breakdown-value"]')?.textContent.trim() ?? ""
  )
  const close = cell.querySelector('[data-slot="tokens-with-breakdown"] > span')
  if (close) close.click()
  await sleep(30)
  return rows
}

async function readRowDetailed(row) {
  const base = readRow(row)
  const tds = row.querySelectorAll('td[data-slot="usage-tokens"]')
  try {
    if (tds[0]) {
      const inp = await readBreakdown(tds[0])
      if (inp && inp.length) { base.input = inp[0]; base.cacheRead = inp[1]; base.cacheWrite = inp[2] }
    }
  } catch (e) { /* ignore */ }
  try {
    if (tds[1]) {
      const out = await readBreakdown(tds[1])
      if (out && out.length) base.output = out[0]
    }
  } catch (e) { /* ignore */ }
  return base
}

function toStatsRec(r) {
  const time = parseTitleDate(r.dateUtc)
  if (!time) return null
  return {
    time,
    model: r.model,
    input: r.input != null ? int(r.input) : Math.max(0, int(r.inputTotal) - int(r.cacheRead) - int(r.cacheWrite)),
    cacheRead: int(r.cacheRead),
    cacheWrite: int(r.cacheWrite),
    output: r.output != null ? int(r.output) : int(r.outputTotal),
    plan: r.plan || "other",
    costUsd: r.costUsd ?? null,
    session: r.session ?? "",
  }
}

function normalizeRaw(raw) {
  const time = new Date(raw.timeCreated)
  if (isNaN(time.getTime())) return null
  return {
    time,
    model: raw.model,
    input: raw.inputTokens ?? 0,
    cacheRead: raw.cacheReadTokens ?? 0,
    cacheWrite: raw.cacheWrite5mTokens ?? 0,
    output: raw.outputTokens ?? 0,
    plan: raw.plan || "other",
    costUsd: (raw.cost ?? 0) / 1e8,
    session: (raw.sessionID ?? "").slice(-8),
  }
}

function patchFetch(onBatch) {
  const orig = window.fetch.bind(window)
  window.fetch = async (...args) => {
    const res = await orig(...args)
    try {
      const ct = res.headers.get("content-type") || ""
      if (ct.includes("json")) {
        const clone = res.clone()
        const json = await clone.json()
        if (json && typeof json.serialized === "string") {
          const recs = extractUsageRecords(json.serialized)
          if (recs.length) onBatch(recs)
        }
      }
    } catch (e) { /* ignore */ }
    return res
  }
}

async function collectSsrUsage() {
  try {
    const res = await fetch(location.href, { headers: { accept: "text/html" }, cache: "no-store" })
    if (!res.ok) return []
    return extractUsageRecords(await res.text())
  } catch (e) { return [] }
}

async function scrape(maxPages) {
  const exact = []
  const fallback = []
  const exactSeen = new Set()
  const domSeen = new Set()
  const keyOf = (r) => r.time.getTime() + "|" + r.model + "|" + r.input + "|" + r.output

  const addExact = (rawRecs) => {
    for (const raw of rawRecs) {
      const rec = normalizeRaw(raw)
      if (!rec) continue
      const key = keyOf(rec)
      if (exactSeen.has(key)) continue
      exactSeen.add(key)
      exact.push(rec)
    }
  }
  const fallbackPage = async () => {
    const rows = [...document.querySelectorAll('[data-slot="usage-table-element"] tbody tr')]
    for (const row of rows) {
      const rec = toStatsRec(await readRowDetailed(row))
      if (!rec) continue
      const key = keyOf(rec)
      if (domSeen.has(key)) continue
      domSeen.add(key)
      fallback.push(rec)
    }
  }

  patchFetch((recs) => addExact(recs))

  const ssr = await collectSsrUsage()
  addExact(ssr)
  console.log("[opencode-go-export] SSR 解析到 " + ssr.length + " 条精确记录")

  let page = 0
  let exactCountBefore = 0
  for (;;) {
    if (exact.length <= exactCountBefore) await fallbackPage()
    console.log("[opencode-go-export] 第 " + (page + 1) + " 页: 精确 " + exact.length + " 条, DOM兜底 " + fallback.length + " 条")

    const next = document.querySelector('[data-slot="pagination"] button:last-child')
    if (!next || next.disabled) break
    if (page + 1 >= maxPages) { console.warn("[opencode-go-export] 达到最大页数 " + maxPages + ", 停止"); break }
    const before = document.querySelector('[data-slot="usage-table-element"] tbody tr:first-child')?.innerText ?? ""
    next.click()
    let changed = false
    for (let i = 0; i < 40; i++) {
      await sleep(200)
      const cur = document.querySelector('[data-slot="usage-table-element"] tbody tr:first-child')?.innerText ?? ""
      if (cur && cur !== before) { changed = true; break }
    }
    if (!changed) { console.warn("[opencode-go-export] 下一页未刷新, 停止分页"); break }
    await sleep(300)
    page++
    exactCountBefore = exact.length
  }

  const final = [...exact]
  const exactKeys = new Set(exact.map(keyOf))
  for (const r of fallback) {
    if (!exactKeys.has(keyOf(r))) final.push(r)
  }
  return final
}

function localDateKey(d) {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0")
}

function isFlashModel(model) {
  return typeof model === "string" && model.toLowerCase().includes("deepseek-v4-flash")
}

function aggregate(records) {
  const dayPeak = new Map()
  const day = new Map()
  const peak = new Map()
  const dayModelPeak = new Map()
  const modelMap = new Map()
  const totals = { records: 0, goRecords: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, costUsd: 0, goCostUsd: 0 }

  const bump = (map, key, r, input, cacheRead, cacheWrite, output) => {
    let b = map.get(key)
    if (!b) { b = { records: 0, goRecords: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, costUsd: 0 }; map.set(key, b) }
    b.records++
    if (r.plan === "lite") b.goRecords++
    b.input += input; b.cacheRead += cacheRead; b.cacheWrite += cacheWrite; b.output += output
    b.costUsd += r.costUsd ?? 0
  }

  for (const r of records) {
    if (!r.time || isNaN(r.time.getTime())) continue
    const input = r.input ?? 0
    const cacheRead = r.cacheRead ?? 0
    const cacheWrite = r.cacheWrite ?? 0
    const output = r.output ?? 0
    const isPeak = PEAK_HOURS_UTC.has(r.time.getUTCHours())
    const dayKey = localDateKey(r.time)
    const peakKey = isPeak ? "峰值" : "非峰值"
    const isFlash = isFlashModel(r.model)
    const dmPeakKey = isFlash ? dayKey + "|" + r.model + "|" + peakKey : dayKey + "|" + r.model
    const mKey = isFlash ? r.model + "|" + peakKey : r.model

    bump(dayPeak, dayKey + "|" + peakKey, r, input, cacheRead, cacheWrite, output)
    bump(day, dayKey, r, input, cacheRead, cacheWrite, output)
    bump(peak, peakKey, r, input, cacheRead, cacheWrite, output)
    bump(dayModelPeak, dmPeakKey, r, input, cacheRead, cacheWrite, output)
    bump(modelMap, mKey, r, input, cacheRead, cacheWrite, output)

    totals.records++
    if (r.plan === "lite") totals.goRecords++
    totals.input += input; totals.cacheRead += cacheRead; totals.cacheWrite += cacheWrite; totals.output += output
    totals.costUsd += r.costUsd ?? 0
    if (r.plan === "lite") totals.goCostUsd += r.costUsd ?? 0
  }

  const toRows = (map) => [...map.entries()].map(([key, b]) => {
    const totalInput = b.input + b.cacheRead + b.cacheWrite
    return { key, records: b.records, goRecords: b.goRecords, input: b.input, cacheRead: b.cacheRead,
             cacheWrite: b.cacheWrite, output: b.output, costUsd: b.costUsd, totalInput,
             hitRate: totalInput > 0 ? b.cacheRead / totalInput : 0 }
  })

  const tInput = totals.input + totals.cacheRead + totals.cacheWrite
  const sortDayModelPeak = (a, b) => {
    const pa = a.key.split("|")
    const pb = b.key.split("|")
    if (pa[0] !== pb[0]) return pa[0] < pb[0] ? -1 : 1
    if (pa[1] !== pb[1]) return pa[1] < pb[1] ? -1 : 1
    if ((pa[2] || "") !== (pb[2] || "")) {
      if (!pa[2]) return -1
      if (!pb[2]) return 1
      if (pa[2] === "峰值" && pb[2] !== "峰值") return -1
      if (pb[2] === "峰值" && pa[2] !== "峰值") return 1
      return pa[2] < pb[2] ? -1 : 1
    }
    return 0
  }
  const sortModel = (a, b) => {
    const pa = a.key.split("|")
    const pb = b.key.split("|")
    if (pa[0] !== pb[0]) return pa[0] < pb[0] ? -1 : 1
    if ((pa[1] || "") !== (pb[1] || "")) {
      if (!pa[1]) return -1
      if (!pb[1]) return 1
      if (pa[1] === "峰值") return -1
      if (pb[1] === "峰值") return 1
      return pa[1] < pb[1] ? -1 : 1
    }
    return 0
  }
  return {
    totals: { ...totals, totalInput: tInput, hitRate: tInput > 0 ? totals.cacheRead / tInput : 0 },
    dayModelPeak: toRows(dayModelPeak).sort(sortDayModelPeak),
    model: toRows(modelMap).sort(sortModel),
    dayPeak: toRows(dayPeak).sort((a, b) => a.key < b.key ? -1 : 1),
    day: toRows(day).sort((a, b) => a.key < b.key ? -1 : 1),
    peak: toRows(peak),
  }
}

async function run(config) {
  const { workspaceId, maxPages } = config
  console.log("[opencode-go-export] 开始抓取 workspace " + workspaceId + " (最多 " + maxPages + " 页, 每页 50 条)")
  if (!location.pathname.includes("/usage")) {
    sendError("请先打开 /workspace/" + workspaceId + "/usage 页面再开始抓取")
    return
  }
  await waitFor(
    () => document.querySelector('[data-slot="usage-table-element"] tbody tr') || document.querySelector('[data-slot="pagination"]'),
    15000
  )
  let quota = null
  try { quota = await fetchQuota(workspaceId) } catch (e) { console.warn("[opencode-go-export] 获取 Go 额度失败: " + e.message) }
  const records = await scrape(maxPages)
  const stats = aggregate(records)
  try { chrome.runtime.sendMessage({ type: "done", data: { quota, stats } }) } catch (e) { /* ignore */ }
  console.log("[opencode-go-export] 抓取完成: 共 " + records.length + " 条记录, 已发送到结果页")
  console.table(stats.dayPeak)
}

function sendError(message) {
  try { chrome.runtime.sendMessage({ type: "error", error: message }) } catch (e) { /* ignore */ }
}

if (!window.__goExportLoaded) {
  window.__goExportLoaded = true
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== "start") return
    if (window.__goExportBusy) {
      console.warn("[opencode-go-export] 已有抓取任务进行中，请等待完成")
      return
    }
    window.__goExportBusy = true
    run({ workspaceId: msg.workspaceId, maxPages: msg.maxPages })
      .catch((e) => { console.error(e); sendError(String((e && e.message) || e)) })
      .finally(() => { window.__goExportBusy = false })
  })
  console.log("[opencode-go-export] content script 已就绪")
}
