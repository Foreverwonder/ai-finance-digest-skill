# 新闻源核心资产清单

> 每日财经要闻系统（<LOCAL_RSSHUB_DIR>）的全部信息渠道与获取方式。
> 最后更新：2026-09-09

---

## 一、总览：两个渠道，9 个抓取端点

| 渠道 | 端点数 | 类型 | 是否官方 | 是否免费 | 是否需要 Key/账号 |
|---|---|---|---|---|---|
| 彭博社 Bloomberg | 5 | 官方 RSS 直连 | 是（feeds.bloomberg.com） | 完全免费 | 否 |
| 路透社 Reuters | 4 | Google News RSS 间接过滤 | 否（二手源） | 完全免费 | 否 |
| 合计 | 9 | — | — | **0 元** | **0 个** |

---

## 二、彭博社 Bloomberg（一手源，5 个 URL）

信息渠道：彭博社官方 RSS 输出（`feeds.bloomberg.com`），标准 RSS 2.0 XML，直接 HTTP GET 就能拿到。

| 栏目 id | 栏目名 | URL |
|---|---|---|
| markets | 市场 | https://feeds.bloomberg.com/markets/news.rss |
| business | 商业 | https://feeds.bloomberg.com/business/news.rss |
| technology | 科技 | https://feeds.bloomberg.com/technology/news.rss |
| politics | 政治 | https://feeds.bloomberg.com/politics/news.rss |
| economics | 经济 | https://feeds.bloomberg.com/economics/news.rss |

- **获取方式**：一条 `Invoke-WebRequest`（或浏览器/curl 直开）即可，返回 XML，无任何鉴权。
- **成本**：免费，无限额（正常频率下）。
- **内容**：标题 + 链接 + 发布时间 + 一到两句描述。**没有全文**——全文要另调 `bloomberg.com/article/api/story/slug/`，该接口有 PX3 反爬，本项目没做。
- **扩展**：想加栏目就改 `fetch-news.ps1` 的 `$bloombergFeeds` 数组，比如加上 `wealth`、`green`、`opinion`、`crypto` 等（先测 URL 是否返回 200）。

---

## 三、路透社 Reuters（二手源，4 个查询）

**为什么不是官方源**：路透社全站部署 DataDome 反爬，官方接口
`https://www.reuters.com/pf/api/v3/content/fetch/articles-by-section-alias-or-id-v1`
无 cookie 直接返回 401 并跳转到 `geo.captcha-delivery.com`。这是 RSSHub issue #19001 里记的已知问题，至今无解。

**替代方案**：Google News RSS + `site:` 语法过滤，同一个 URL 模板换不同关键词。

URL 模板：
```
https://news.google.com/rss/search?q={URL编码后的query}&hl=en-US&gl=US&ceid=US:en
```

当前 4 个 query：

| 分类 id | 分类名 | query |
|---|---|---|
| business | 商业 | `site:reuters.com business when:1d` |
| markets | 市场 | `site:reuters.com markets when:1d` |
| technology | 科技 | `site:reuters.com technology when:1d` |
| world | 国际 | `site:reuters.com world when:1d` |

完整示例（可直接粘贴到浏览器地址栏）：
```
https://news.google.com/rss/search?q=site%3Areuters.com%20business%20when%3A1d&hl=en-US&gl=US&ceid=US:en
```

- **获取方式**：一条 GET，返回 XML；脚本会从跳转链接里用正则 `url=([^&]+)` 还原出真正的路透社网址。
- **成本**：免费。
- **局限**：文章数量与时效取决于 Google 索引；`description` 常常只是标题复读；不是官方一手源。
- **扩展**：改 `fetch-news.ps1` 的 `$reutersTopics` 数组即可加分类（如 `finance`、`energy`）；把 `site:reuters.com` 换成 `site:ft.com`、`site:wsj.com`、`site:cnbc.com`、`site:nikkei.com` 就是另一家媒体。

---

## 四、GitHub 项目在这里扮演什么角色？

**结论：RSSHub 源码是"参考书"，不是"运行时"。**

- 目录里确实克隆了完整 RSSHub 仓库（`lib/routes/bloomberg/`、`lib/routes/reuters/` 等），但 `node_modules/` 不存在，服务从未跑起来。
- 没跑起来的两个原因：
  1. `npm install` 有 peer dependency 冲突（`eslint@10.8.1` vs `eslint-nibble@9.1.1`）；
  2. 更关键——**Node.js 抓不到这些站点**：Bloomberg/Google News 会按 TLS 指纹（JA3）识别并封锁 Node 的 `undici`/`fetch`，表现为 `ECONNRESET` 或超时。而 PowerShell 的 `Invoke-WebRequest` 走 Windows Schannel，指纹不同，能正常访问。
- 所以真正干活的是自己写的三个脚本，效果等价于 RSSHub 路由，但更稳：

| 文件 | 作用 |
|---|---|
| `fetch-news.ps1` | 抓取 9 个端点 → `news-data.json` + 按日归档 + 去重 + 日志 + 退出码 |
| `generate-digest.mjs` | 读 `digest-zh.json` → 渲染中文 HTML |
| `sync-feishu.mjs` / `sync-feishu-doc.mjs` | 归档飞书多维表格 / 同步飞书信息流文档 |

- **因此这套东西的"可复制性"极高**：不需要 GitHub 项目、不需要服务器、不需要账号，只需要 Windows + PowerShell + Node，复制三个脚本改改 URL 就能跑。

---

## 五、完整核心资产清单（可迁移清单）

### 5.1 信息源资产（9 个端点，见 §2 §3）
- 5 × Bloomberg 官方 RSS
- 4 × Google News RSS 查询（`site:reuters.com` 过滤）

### 5.2 代码资产
- `fetch-news.ps1` — 抓取引擎（PowerShell 5.1，纯 ASCII）
- `generate-digest.mjs` — 中文 HTML 渲染器（零依赖、自包含）
- `sync-feishu.mjs` — 飞书多维表格归档（带判重）
- `sync-feishu-doc.mjs` — 飞书信息流文档同步（bot 身份，无需授权，链接永久固定）
- `run-digest.bat` — 一键入口

### 5.3 数据资产
- `news-data.json` / `digest-zh.json` — 当日原始与中文数据
- `archive/news-data-YYYY-MM-DD.json` — 按日归档
- `digests/daily-digest-YYYY-MM-DD.html` — 每日成品页
- `logs/fetch-YYYY-MM-DD.log` — 抓取日志

### 5.4 分发资产（开源版仅保留本地 HTML 输出，可选自行接入外部平台）
- 默认产物：`digests/daily-digest-YYYY-MM-DD.html`（离线单文件，可直接浏览器打开或托管到静态站）
- 若需接入飞书/Notion/Slack 等推送渠道，请在本地自行通过环境变量配置凭证，切勿写入仓库。

---

## 六、想升级成一手源 / 加更多源，路径在这

| 目标 | 做法 | 难度 |
|---|---|---|
| 路透社恢复官方源 | 用浏览器拿 DataDome cookie 后带 cookie 请求；或部署到海外 VPS 跑 RSSHub `/reuters/*` 路由 | 高 |
| 彭博社拿全文 | PowerShell 试 `bloomberg.com/article/api/story/slug/`（有 PX3 风险） | 中 |
| 加新媒体 | `$reutersTopics` 里换 `site:ft.com` / `site:wsj.com` / `site:cnbc.com`；彭博社式官方 RSS 站点直接加到 `$bloombergFeeds` | 低 |
| 加中文源 | 同上，`site:caixin.com`、`site:yicai.com` 等 | 低 |
| 彻底摆脱本地电脑 | Docker 化 + 海外 VPS 定时跑 | 中 |

---

## 七、关于「为什么能免费拿到」的实测核验（2026-09-09）

### 7.1 官方性核验结果

| 渠道 | 是否官方 | 证据 |
|---|---|---|
| Bloomberg | **是，彭博社自己的服务器** | 域名 `feeds.bloomberg.com`；响应头 `X-Served-By: cache-iad/Fastly`、`X-Sigsci-RequestID`（彭博自有 WAF Signal Sciences）、`X-Powered-By: Express`；XML 内 `<generator>RSS for Node</generator>`、`<copyright>Bloomberg</copyright>`、`<atom:link href="https://www.bloomberg.com/feeds/markets/news.rss" rel="self">`。全程无第三方中转。 |
| Reuters | **否，Google News 索引（二手）** | 实测路透自有 RSS 端点全部不可用：`/rssFeed/businessNews` → 401、`/tools/rss` → 401、`/arc/outboundfeeds/rss/?outputType=xml` → 404、`reutersagency.com/feed/` → 连接被关闭。 |

### 7.2 付费墙 ≠ RSS

- **彭博社确实有硬付费墙**（bloomberg.com 每月只免费几篇），但付费墙管的是"点进去看全文"；RSS 是它自己保留的开放式分发通道，故意不设限——里面只有标题、链接、时间和一句描述，**全文从来不在里面**。
- **路透社网站文章本身大多是免费的**（广告支撑），它拦的是"机器人"不是"没付钱的人"：全站 DataDome 反爬，无 cookie 一律 401 弹验证码。所以问题不是付费，是反爬。
- 结论：我们拿到的是**目录（标题+链接+摘要）**，不是付费内容；中文摘要是 Agent 读标题与上下文现写的，不是抓来的全文。这不构成绕过付费墙。

### 7.3 背景：路透社官方 RSS 已关闭

路透社 2020 年 6 月正式关停公开 RSS，官方回复用户："we've already discontinued RSS Feed on Reuters.com. If you require the service, please contact our Sales Team"（要用去找销售买）。社区主流替代方案就是 Google News RSS 加 `site:` / `allinurl:` 过滤——与本项目做法一致。

### 7.4 风险与代价

- Bloomberg 哪天也可能收紧或关停 RSS（需留意退出码与日志）。
- Reuters 二手源：链接是 Google 跳转串、描述常是标题复读、条数与时效取决于 Google 索引。
- 若需一手路透源：走官方商业授权，或用浏览器拿 DataDome cookie / 海外 VPS 部署 RSSHub `/reuters/*` 路由。

---

## 八、正文怎么拿 + 正文到底有没有用（2026-09-09）

### 8.1 通用正文抽取工具（开源免费，GitHub 可拿）

> 注意：这些工具解决的是"从网页里抽出正文"，**不是**"破解付费墙"。正文本身免费时它们才好使。

| 工具 | 语言 | 说明 |
|---|---|---|
| trafilatura | Python | 开源评测 F1 最高，一行 `trafilatura -u "URL"` 出正文 |
| newspaper4k | Python | 新闻专用（newspaper3k 活跃分支），内置 Google News 集成 |
| mozilla/readability | Node | Firefox 阅读模式背后的算法，Apache 2.0 |
| postlight/parser | Node | mercury-parser 继任，Apache/MIT |
| morss | Python | 专门把"精简 RSS"补成"全文 RSS"，在线 morss.it 免费用 |
| Full-Text RSS (fivefilters) | PHP | 在线 ftr.fivefilters.org，把任意 feed 补全正文 |
| Diffbot / Zyte AutoExtract | 商业 | 付费，准确率最高 |

### 8.2 对 Bloomberg / Reuters 的落地

- **Reuters**：正文大多**免费**（广告支撑），只是 DataDome 反爬。方案 = 上面的抽取工具 + 一个能过反爬的环境（浏览器拿 cookie、海外 VPS、或 RSSHub 的 `/reuters/*` 路由）。
- **Bloomberg**：正文在**硬付费墙**后面，通用工具抓到的是付费墙提示页，没用。免费拿全文 = 绕过付费墙，属灰色地带，本项目不做、也不推荐。
- **历史正文**（比如 2022-11 的旧闻）：最容易合法获取——互联网档案馆 Wayback Machine（web.archive.org 能回到当年的页面快照）+ 中文官方通稿（新华社/人民网/政府网站本就全文公开）+ 维基百科词条引用。

### 8.3 正文的价值：看用途，不是越高越好

| 层级 | 内容 | 适合 |
|---|---|---|
| 标题 | 指针，知道"有这事" | 追踪信号、订阅雷达 |
| 摘要（我们做的） | 判断，"发生了什么+为什么重要" | 每日速览、决定要不要深挖 |
| 正文 | 证据，细节/因果/数字/原话 | 研究、写作、复盘、投资判断 |

一句话：**做雷达用标题+摘要就够，做研究/复盘才需要正文。**
