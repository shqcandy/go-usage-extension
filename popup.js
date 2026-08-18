const $ = (s) => document.querySelector(s)
const wsId = $("#wsId")
const maxPagesEl = $("#maxPages")
const startBtn = $("#start")
const statusEl = $("#status")

chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
  const m = /\/workspace\/(wrk_[^/]+)/.exec((tab && tab.url) || "")
  if (m) wsId.value = m[1]
})

function setStatus(text, isError) {
  statusEl.textContent = text
  statusEl.className = isError ? "error" : ""
}

startBtn.addEventListener("click", () => {
  const workspaceId = wsId.value.trim()
  const maxPages = Math.min(1000, Math.max(1, parseInt(maxPagesEl.value, 10) || 20))
  if (!/^wrk_[A-Za-z0-9_-]+$/.test(workspaceId)) {
    setStatus("workspace ID 格式不正确，应为 wrk_ 开头", true)
    return
  }
  startBtn.disabled = true
  setStatus("已开始，请在 opencode.ai 页面等待抓取… 完成后会自动打开结果页。")
  chrome.runtime.sendMessage({ type: "start", workspaceId, maxPages }).catch(() => {
    setStatus("发送失败，请刷新扩展后重试", true)
    startBtn.disabled = false
  })
})
