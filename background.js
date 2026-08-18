const USAGE_URL = (id) => "https://opencode.ai/workspace/" + id + "/usage"
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function waitTabComplete(tabId, timeoutMs = 30000) {
  return new Promise((resolve) => {
    const t0 = Date.now()
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === "complete") {
        chrome.tabs.onUpdated.removeListener(onUpdated)
        setTimeout(resolve, 600)
      } else if (Date.now() - t0 > timeoutMs) {
        chrome.tabs.onUpdated.removeListener(onUpdated)
        resolve()
      }
    }
    chrome.tabs.onUpdated.addListener(onUpdated)
    setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated)
      resolve()
    }, timeoutMs + 1000)
  })
}

async function ensureUsageTab(workspaceId) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (tab && /^https:\/\/opencode\.ai\//.test(tab.url || "") && tab.url.includes("/usage")) {
    return tab.id
  }
  let targetTab = tab
  if (!tab || !/^https:\/\/opencode\.ai\//.test(tab.url || "")) {
    targetTab = await chrome.tabs.create({ url: USAGE_URL(workspaceId) })
  } else {
    targetTab = await chrome.tabs.update(tab.id, { url: USAGE_URL(workspaceId) })
  }
  await waitTabComplete(targetTab.id)
  return targetTab.id
}

async function handleStart(workspaceId, maxPages) {
  const tabId = await ensureUsageTab(workspaceId)
  await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] }).catch(() => {})
  await sleep(200)
  await chrome.tabs.sendMessage(tabId, { type: "start", workspaceId, maxPages }).catch(() => {})
}

async function handleDone(data) {
  await chrome.storage.session.set({ goExportResult: data })
  await chrome.tabs.create({ url: chrome.runtime.getURL("results.html") })
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === "start") {
    handleStart(msg.workspaceId, msg.maxPages).catch((e) => {
      handleDone({ ok: false, error: "启动失败: " + (e && e.message ? e.message : e) })
    })
    return false
  }
  if (msg && msg.type === "done" && msg.data) {
    handleDone({ ok: true, data: msg.data }).catch(() => {})
    return false
  }
  if (msg && msg.type === "error") {
    handleDone({ ok: false, error: msg.error || "未知错误" }).catch(() => {})
    return false
  }
  return false
})
