# OpenCode Go 用量统计

一个 Chrome MV3 扩展：在 [opencode.ai](https://opencode.ai) 用量页一键抓取 Go 使用量，按「日 × 峰值/非峰值」统计输入 / 缓存命中 / 输出 token、缓存命中率与费用，并展示 Go 套餐各时段额度使用情况。

峰值时段按 DeepSeek 官方定义：**01:00–04:00 与 06:00–10:00（UTC）**。所有数据仅在本机统计，不上传任何内容。

## 功能

- 从 opencode.ai 用量页抓取 Go 使用记录（优先解析页面内嵌数据，失败时 DOM 兜底）
- 自动翻页抓取历史记录（每页 50 条，页数可配置）
- 按「日 × 峰值/非峰值」「按日」「峰值/非峰值」三组维度汇总
- 展示 Go 套餐额度：滚动 5 小时（$12）、每周（$30）、每月（$60）的使用百分比与重置时间
- 区分 Go(lite)、订阅与 BYOK 记录，单独统计 Go 费用

## 安装

1. 打开 Chrome 的 `chrome://extensions/`
2. 开启右上角「开发者模式」
3. 点击「加载已解压的扩展程序」，选择本目录 `go-usage-extension/`
4. 确保已登录 opencode.ai

## 使用

1. 打开任意 `https://opencode.ai/workspace/<id>/usage` 页面（扩展会自动识别 workspace ID）
2. 点击工具栏的扩展图标，确认 Workspace ID，设置最大抓取页数
3. 点击「开始抓取」，等待抓取完成
4. 结果会在新标签页中展示

## 目录结构

```
go-usage-extension/
├── manifest.json   # MV3 清单
├── background.js   # 后台脚本：创建/跳转用量页、转发消息
├── content.js      # 内容脚本：抓取记录、翻页、额度与汇总
├── popup.html/js   # 扩展弹窗：输入 workspace ID 与页数
└── results.html/js # 结果页：汇总表格与额度卡片
```

## 工作原理

- `content.js` 通过 `patchFetch` 拦截页面请求中的 `serialized` 数据（seroval 格式），解析出 token 明细；同时解析 SSR HTML 作为精确数据源，DOM 抓取作为兜底
- 自动点击分页按钮逐页收集，直到最后一页或达到最大页数
- 汇总结果与额度信息经 `chrome.storage.session` 传给 `results.html` 渲染
