---
name: daily-finance-digest
description: 每日财经新闻摘要（Bloomberg + CNBC + 纽约时报 + AIHOT，四组 13 源）全流程 skill：抓取 → Agent 亲自翻译（禁止外部翻译 API）→ HTML 渲染 → 飞书信息流文档同步（多维表格归档已停用）。当用户要求"跑每日财经摘要"、"补跑今天的新闻摘要"、"给新闻补正文/原文"、"搭建类似的新RSS→中文摘要流水线"，或该定时任务（automation）触发时使用。包含 Windows/PowerShell 抓取绕 TLS 指纹封锁、PowerShell 5.1 编码坑、lark-cli 全套坑点、飞书文档网格卡片渲染与幂等同步、免费二手源补正文（含死路清单）的完整经验。
agent_created: true
---

# Daily Finance Digest（每日财经新闻摘要流水线）

## Overview

零付费、零 API Key 的每日财经新闻摘要系统：抓取四组共 13 个源（彭博官方 RSS 5 栏目、CNBC 官方 RSS 4 栏目、纽约时报官方 RSS 3 栏目、AIHOT 中文 AI 精选 1 档；路透的 Google News 通道 2026-11-13 起默认关闭）各 6 条/栏目 → Agent 逐条亲自翻译成中文（含政治/语境两类标注）→ 生成自包含 HTML 摘要页 → 同步为飞书"小红书式"信息流文档（多维表格归档 2026-11-13 起停用，脚本保留可手动补录）。已在生产环境每日稳定运行，本 skill 沉淀了全部流程、数据契约与踩坑经验。

适用两种场景：
1. **日常执行**：定时任务触发或用户要求补跑当日摘要。
2. **迁移/复刻**：在新的机器、新的目录、新的数据源上搭建同款流水线。

## 核心流程（四步，顺序执行；第 4 步多维表格已停用，脚本保留）

### 第 1 步：抓取
在项目根目录运行：
```
powershell -ExecutionPolicy Bypass -File <ROOT>/fetch-news.ps1
```
- 默认 `-Limit 6`（每栏目 6 条），13 个源约 1-3 分钟。Reuters 通道默认关闭（`$EnableReuters = $false`）：Google News 对我们 IP 限流 503，路透自家 RSS 端点 404、agency feed 连接被重置，2026-11-13 起由 CNBC 接管快讯位。
- **退出码是决策依据**：`0`=全部成功 / `2`=部分失败（继续流程）/ `1`=全部失败（**终止流程**，向用户报告 logs/ 当日日志要点，不要生成空页面）。
- 产物：`news-data.json`（UTF-8 无 BOM）+ `archive/news-data-YYYY-MM-DD.json`（按日归档）+ `logs/fetch-YYYY-MM-DD.log`。
- 当前源清单：Bloomberg 5 档（markets/business/technology/politics/economics）+ CNBC 4 档（Top News/Markets/Technology/World）+ 纽约时报 3 档（Business/Technology/World）+ AIHOT 1 档（aihot.news 中文精选）；Reuters 4 档代码保留但默认关闭。

### 第 2 步：翻译（必须 Agent 亲自完成）
- **硬性规则：禁止调用任何外部翻译 API/服务**，由执行本流程的 Agent 逐条翻译。
- 读取 `news-data.json`，在保持原结构不变的前提下给每个 item 加 `titleZh` / `summaryZh` / `flags`，顶层加 `translatedAt`（ISO 时间）与 `dayBrief`（3-5 句今日速览），另存为 `digest-zh.json`。
- 完整字段契约、两类标注（politics/context）判定标准、音视频条目处理规则见 **[references/translation-guide.md](references/translation-guide.md)**——翻译前必读。
- 实操建议：54 条逐条手写 JSON 易错，推荐写一个**临时合并脚本**（内嵌翻译键值表 + 按原结构合并），跑完即删。键必须带来源前缀（`b:` 彭博 / `c:` CNBC / `r:` 路透 / `n:` 纽时 / `a:` AIHOT），因为四组的栏目名（商业/市场/科技）会重名，不带前缀必然撞键、错配翻译。

### 第 3 步：渲染 HTML
```
node <ROOT>/generate-digest.mjs
```
- 产物 `digests/daily-digest-YYYY-MM-DD.html`（自包含、内联 CSS、零依赖、可离线打开）。
- 中文优先渲染（titleZh 为主 + 英文原题小字），politics 红标 / context 蓝标直接可见，顶部 dayBrief 速览卡。digest-zh.json 缺失时回退英文并标"未翻译"。

### 第 4 步：归档飞书多维表格（已停用，脚本保留）
```
node <ROOT>/sync-feishu.mjs   # 需 lark-cli 已认证
```
- **2026-11-13 起日常流程不再执行本步**（用户主入口是信息流文档），只在需要补录历史时手动跑 `node sync-feishu.mjs`。
- 写入"每日速览表"+"新闻明细表"两张表；判重键 = 日期+来源+中文标题，同日重跑不重复写入。
- 若报错（如认证失效），**不中断流程**，在最终总结中说明即可。

### 第 5 步：同步飞书信息流文档（可选渠道，用户主入口）
```
node <ROOT>/sync-feishu-doc.mjs
```
- 结构：1 篇信息流主页（最新日期插在最顶部，点日期跳转）+ 每天 1 篇详情文档；网格卡片式渲染（每栏目彩色色带 + 3 列网格表格，一行 3 张卡片）。
- 幂等由 `feishu-docs.json` 保证；文档链接**永久固定**，样式升级走原地 overwrite 刷新而非重建（STYLE 常量 +1 触发）。
- 全程 bot 身份，无需用户授权；建完文档必须把用户加为 full_access 协作者，否则用户打不开。

### 附：正文匹配层（实验性，**未接入日常流程**）
```
powershell -ExecutionPolicy Bypass -File <ROOT>/enrich-articles.ps1
```
- 现状（2026-11-13）：脚本可用但**没有挂进两条定时任务的提示词**。日常跑摘要不会执行它；需要补正文时单独手动跑，产物 `article-text.json` 供写摘要时参考。
- 用途：RSS 只给"标题 + 一句话描述"，本层从**免费公开的二手转载源**补回正文，让中文摘要能落到具体数字。
- 产物 `article-text.json`：每条含 `tier`（`auto` / `review`）、`matchTitle`、`matchUrl`、`dice`、`text`。
- **必须分档使用**：`auto`（Dice ≥ 0.62）可直接拿来写摘要；`review`（0.40~0.62）**必须先核对是否同一件事**再用；无匹配就只用标题+描述。
- 覆盖率参考值只有 **~8%**（彭博稿免费源基本不转载），别指望它覆盖全部。
- **禁止**把英文正文整段翻译或贴进飞书文档/公开仓库——正文只在本地用于生成中文摘要。
- 完整原理、可用源清单、死路清单见 **[references/pitfalls.md](references/pitfalls.md) 第 7 节**。

### 收尾
- 用 `present_files` 呈现 HTML，用中文总结今日 3-5 条要点，说明飞书渠道已更新。
- **报告末尾必须单独一行原样给出信息流主页链接**（用户回看主入口），任何分支（成功/部分失败/已跑过无需补跑）都要带。

## 幂等与兜底规则

- 抓取用 `when:1d` 查询、归档/渲染按日期命名、飞书两脚本自带判重 → 同一天重复运行整个流程是安全的。
- 检查当天是否已产出：看 `digests/daily-digest-YYYY-MM-DD.html` 是否存在或 `digest-zh.json` 的 `translatedAt` 是否为今天。已产出则一句话报告即可结束。
- **并发与跨日误跑（2026-09-13 加固）**：机器睡醒后错过的定时任务会被平台**集中补跑**（实测 7 路在 57 毫秒内同时启动），主任务 + 兜底重叠会同时写盘。主项目已加两道防线：`run-lock.cjs`（整轮互斥锁，任务开工抢锁/收工放锁）与 `digest-state.cjs`（档期守卫：早于当天主任务档期的触发一律视为跨日补跑直接收工；三新鲜度判据：当日 HTML + generatedAt + translatedAt 全落目标日才算跑过）。兜底任务的判定**必须交给这两个脚本**（看退出码），不要让 Agent 自己心算日期——兜底被补到次日凌晨时"今天"已是新一天，心算必错。
- **单一源头**：流水线脚本统一放在本仓库 `scripts/` 目录；若复制到 AI Agent 技能目录，建议以符号链接或版本化拷贝保持文档与脚本一致。

## 部署到新环境

本仓库 `scripts/` 目录即为完整离线流水线脚本（`fetch-news.ps1` / `generate-digest.mjs` / `detect-signals.mjs` / `run-lock.cjs` / `digest-state.cjs`）。部署与可选外部同步见 **[DEPLOY.md](DEPLOY.md)**。关键配置：
- `fetch-news.ps1`：源数组 `$bloombergFeeds` / `$cnbcFeeds` / `$reutersTopics`（默认关闭，`$EnableReuters` 控制）/ `$nytFeeds` / `$aihotFeeds`，增减栏目改这里；**文件必须存成 UTF-8 with BOM**（PS5.1 靠 BOM 识别 UTF-8，丢了 BOM 中文注释会被当 ANSI 直接报语法错）。
- `generate-digest.mjs`：`SOURCES` / `catMap` 中文栏目名；HTML 样式在 `generateHtml()`。

## 高频坑点速查（详情见 references/pitfalls.md）

1. **CN 网络下 Node.js 抓不了 Bloomberg/Google News/Reuters/NYT RSS**：TLS 指纹（JA3）被封锁，一律走 PowerShell `Invoke-WebRequest`（Schannel 指纹不同）。代理不一定救得了，别假设可用。
2. **PowerShell 5.1 三连坑**：`.ps1` 含中文必须 UTF-8 带 BOM（否则乱码甚至语法错）；`&` 在 `+` 后会被当调用运算符（用 `$amp = [char]38`）；不支持 `?.`。
3. **Reuters 全通道已弃用（2026-11-13）**：官方 API 被 DataDome 拦（401 → geo.captcha-delivery.com）、`arc/outboundfeeds` 404、agency feed 连接被重置；借道 Google News `site:reuters.com when:1d` 又被反爬限流（503 "automated queries"）。现由 CNBC 官方 RSS 接管，`$EnableReuters = $true` 可临时恢复旧通道。
4. **lark-cli**：Node spawn 下 `$0` 解析失效，需 `which` 定位真实 `run.js` 直跑；查记录必须 `--format ndjson --output <相对路径>`（`--format json` 返回无 record_id 的裸矩阵）；`--limit` ≤200（ndjson ≤2000）；删除需 `--yes`。
5. **多维表格平台限制（若自行接入飞书）**：看板视图不支持按 datetime 字段分组（只支持 select）；select 写入不存在的选项报 not_found 不自动创建，必须先读 options 再全量追加（新增源时需先补齐对应栏目与来源选项）。
6. **bot 建的文档用户默认看不到**：必须 `drive +member-add ... --perm full_access` 共享。
7. **样式升级别重建文档**：重建会产生孤儿文档和死链，用 `docs +update --command overwrite` 原地刷新。
8. **音视频条目**：中文写进 `titleZh`，**绝不改原 `title` 字段**（曾导致渲染器误判"未翻译"）。
9. **正文匹配层的三个坑**（详见 pitfalls 第 7 节）：Yahoo 搜索 API 已废、Google News 跳转链接的 ID 加密解不出（都不当搜索引擎用）；源 RSS 混入 WSJ/聚合站外链必须按域名白名单过滤；`$host` 是 PS 只读内置变量，脚本里不能当变量名。
10. **NYT 的响应头不带 charset**：PowerShell 5.1 会按 Latin-1 解码，摘要全变成 `Muskâ` 这种乱码。`Invoke-Fetch` 必须按字节读、显式按 UTF-8 重解，别退回 `$resp.Content`。
11. **AIHOT 条目本身是中文**：翻译环节只压缩摘要、不要重译；description 尾部带「🔗 阅读原文 via AIHOT · URL」，抓取端已按 `via AIHOT` 截断 + 句末标点兜底清洗，别让它污染摘要。

## References

- **[references/architecture.md](references/architecture.md)**：完整数据流、三个 JSON 数据契约（news-data / digest-zh / feishu-docs）、配置点清单、git 仓库注意事项。改动数据结构或排查渲染问题前读。
- **[references/translation-guide.md](references/translation-guide.md)**：翻译与标注完整契约 + 示例。每次执行第 2 步前读。
- **[references/pitfalls.md](references/pitfalls.md)**：全部踩坑复盘（网络/PowerShell/lark-cli/飞书平台/git/定时任务），排查故障或迁移环境前读。
