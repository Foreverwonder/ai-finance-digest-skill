# 架构与数据契约

## 1. 数据流总览

```
fetch-news.ps1 (PowerShell 抓取)
   │  exit 0=全成 / 2=部分失败(继续) / 1=全败(终止)
   ├─→ news-data.json                     中间数据（UTF-8 无 BOM）
   ├─→ archive/news-data-YYYY-MM-DD.json  按日归档（防覆盖丢失）
   └─→ logs/fetch-YYYY-MM-DD.log          纯 ASCII 日志
         │
         ▼
   [Agent 亲自翻译，禁止外部翻译 API]
         │  news-data.json + titleZh/summaryZh/flags/translatedAt/dayBrief
         ▼
   digest-zh.json
         │
         ├─→ generate-digest.mjs (Node.js) → digests/daily-digest-YYYY-MM-DD.html
         ├─→ sync-feishu-doc.mjs → 飞书文档（信息流主页 + 每日详情，网格卡片）   ← 日常主渠道
         └─→ sync-feishu.mjs    → 飞书多维表格（每日速览表 + 新闻明细表，2026-11-13 起停用，仅手动补录）
```

为什么是 PowerShell 抓取 + Node.js 渲染的混合架构：中国大陆网络下，Bloomberg / Google News 等站点按 TLS 指纹（JA3/JA4）封锁 Node.js `undici`/`fetch`（表现为 ECONNRESET 或超时），而 PowerShell `Invoke-WebRequest` 走 Windows Schannel 指纹不同可以正常访问。curl for Windows（Schannel 版）也失败，说明不是 UA 问题。RSSHub 服务本身（npm install 需 `--legacy-peer-deps`）反而绕不开这个问题，故不直接跑 RSSHub。

## 2. 数据契约

### 2.1 news-data.json（抓取产物，fetch-news.ps1 写出）

```jsonc
{
  "generatedAt": "ISO 时间",
  "bloomberg": [ { "feed": {"id","name","url"},    "error": null, "items": [ ... ] } ],
  "reuters":   [ { "section": {"id","name","query"}, "error": null, "items": [] } ],   // 默认关闭，恒为空数组
  "cnbc":      [ { "feed": {"id","name","url"},    "error": null, "items": [ ... ] } ],
  "nytimes":   [ { "feed": {"id","name","url"},    "error": null, "items": [ ... ] } ],
  "aihot":     [ { "feed": {"id","name","url"},    "error": null, "items": [ ... ] } ]
}
```

- Reuters 走 Google News RSS：`https://news.google.com/rss/search?q=site:reuters.com {分类} when:1d&hl=en-US&gl=US&ceid=US:en`，`link` 是 news.google.com 跳转串（脚本内正则解码），`description` 是标题复读。
- Bloomberg 走官方 RSS `https://feeds.bloomberg.com/{category}/news.rss`，有真摘要；音频节目 description 形如 `Source: Bloomberg, X:XX`，播客标题含 `(Podcast)`，视频条目链接含 `/video`。
- CNBC 走官方 RSS `https://www.cnbc.com/id/{100003114|20910258|19854910|100727362}/device/rss/rss.html`（Top News/Markets/Technology/World），免 Key、带真摘要；同样无 charset 头，复用 UTF-8 重解逻辑。
- New York Times 走官方 RSS `https://rss.nytimes.com/services/xml/rss/nyt/{Business|Technology|World}.xml`。**响应头不带 charset**，PowerShell 5.1 默认按 Latin-1 解码会产出 `Muskâ` 类乱码，脚本改为按字节读 + 显式 UTF-8 重解。
- AIHOT 走 `https://aihot.news/feed.xml`（中文 AI 情报精选，免 Key 直连）。条目本身是中文，description 尾部「🔗 阅读原文 via AIHOT · URL」在抓取端按 `via AIHOT` 截断 + 句末标点兜底清洗。
- 全局按 link 去重（先到先留）。

### 2.2 digest-zh.json（翻译产物，Agent 写出）

在 news-data.json 基础上：
- 每个 item 增加 `titleZh`（中文标题）、`summaryZh`（1-2 句摘要）、`flags`（数组，可为空）。
- 顶层增加 `translatedAt`（ISO 时间）、`dayBrief`（3-5 句中文今日速览，拼成一个字符串）。
- **除新增字段外不得改动任何原有字段**（尤其 `title`）。
- 契约细节与标注规范见 translation-guide.md。

### 2.3 feishu-docs.json（信息流文档状态，sync-feishu-doc.mjs 维护）

```jsonc
{
  "style": 3,                  // 样式版本，升级渲染样式时 +1，触发全量原地刷新
  "feedDoc": { "token", "url" },               // 信息流主页（链接永久固定）
  "days": { "2026-09-01": { "token", "url", "title", "brief", "total" } }
}
```

幂等逻辑：`days` 里有当天 → 跳过（或 style 变了则 overwrite 刷新）；没有 → 创建详情文档并在主页顶部 `block_insert_after block-id=0` 插入日期板块。

## 3. 飞书多维表格结构（sync-feishu.mjs 目标；2026-11-13 起日常流程不再写入）

- **每日速览表**：今日速览 / 日期（datetime）/ 新闻条数。
- **新闻明细表**：中文标题 / 日期 / 新闻日期（**select**，一天一选项）/ 来源（select） / 栏目（select） / 摘要 / 措辞提示 / 背景 / 原文链接（公式或文本超链接）/ 英文原题。
- 看板视图按「栏目」分组（平台不支持按 datetime 分组）；另有「按日期看」视图按「新闻日期」select 字段分组。
- `ensureNewsDateOption()`：每天写记录前先确认「新闻日期」select 字段有当日选项——**select 写入不存在的选项会报 not_found 且不会自动创建**，必须先 `+field-get` 读 options，再 `+field-update`（PUT 全量、带 `--yes`）追加，颜色按 HUES 数组轮换。
- 「来源」与「栏目」同样是 select，但**没有自动补选项逻辑**：新增来源（CNBC / New York Times / AIHOT）或新栏目（AI）时必须先在云端 `+field-update` 全量追加选项，否则整轮写入报 800030005 not_found。2026-11-12 就是连撞两次才补齐的。

## 4. 飞书信息流文档渲染规范（v3 网格卡片）

- 每栏目 = 一条彩色 callout 色带（市场 light-blue 📈 / 商业 light-green 💼 / 科技 light-purple 🤖 / 国际 light-orange 🌍 / 政治 light-red 🏛️ / 经济 light-yellow 🏦 / AI light-purple 🧠）+ 一张 `GRID_COLS=3` 列的表格（`<colgroup>` 可省，直接 `<td background-color="light-gray" vertical-align="top">` 每条一格）。
- 卡片内容：加粗中文标题 + 摘要 + 原文链接 + flags 内嵌（politics 用 light-red span、context 用 light-yellow span）。
- 顶部 dayBrief = light-blue callout；主页每个日期板块 = light-blue 大卡片，日期标题带详情文档超链接。
- 内容通过临时 XML 文件 + `--content @文件` 传递（大内容必用，避免命令行长度/转义问题）。
- 样式升级：改 `STYLE` 常量 +1 → 脚本自动对详情页与主页执行 `docs +update --command overwrite` 原地重写，**链接不变、不产生孤儿文档**。

## 5. git 与仓库卫生

- 数据产物（digests/ news-data.json digest-zh.json logs/ archive/ review/ feishu-docs.json *.ndjson *.manifest.json）全部 gitignore；只有代码和文档入库。
- 仓库是从 RSSHub 上游浅克隆来的（.git/shallow），直推新远端会报 "did not receive expected object"——解法是用 `commit-tree` 用上游快照树造新根再 cherry-pick 自定义提交。
- push 网络坑：环境代理 127.0.0.1:6403 常 502，用 `git -c http.proxy=socks5h://127.0.0.1:10808 push <remote> master`。
- MCP github token 无建仓权限（403），建仓用 `gh repo create`。

## 6. 定时任务（automation）配置要点

- 主任务 prompt 必须自包含（未来运行看不到当前对话）：写死项目绝对路径、四步流程、退出码决策、收尾链接。改动脚本路径后必须同步更新任务 prompt。
- 调度规则：recurring 用 rrule（如每天 11:15 = `FREQ=DAILY;BYHOUR=11;BYMINUTE=15`）；创建时 `cwds` 传数组会被双重编码，需用 update 修成纯字符串 `"<项目根目录>"`。
- 兜底任务（如每天 18:30）：先检查当天产物是否存在，已产出则一句话报告；未产出则执行完整流程。幂等性靠 fetch 的 when:1d + 飞书判重保证。
- **加数据源是三处联动**：脚本（仓库根目录）→ 定时任务 prompt（主任务 ACTIVE、兜底任务两条都要改）→ skill 文档（仓库 `skill/` 与本地安装目录）。漏 prompt 会让翻译环节只处理旧的两组、新源全部回退英文；漏文档会让下次复刻照旧说明书干活。
