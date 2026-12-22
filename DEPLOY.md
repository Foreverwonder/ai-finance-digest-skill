# pipeline 部署指南

流水线脚本就在本仓库根目录（与 skill 文档同仓，无副本）。把下面清单中的脚本拷到你的项目根目录（下称 `<ROOT>`），然后按下面初始化。

## 脚本清单

| 文件 | 运行环境 | 作用 |
|---|---|---|
| `fetch-news.ps1` | PowerShell 5.1+ | 抓取 Bloomberg（5 栏目）+ CNBC（4 栏目）+ 纽约时报（3 栏目）+ AIHOT（1 档），共 13 源；Reuters 通道代码保留但默认关闭，输出 news-data.json + 按日归档 + 日志。**文件必须保持 UTF-8 with BOM** |
| `detect-signals.mjs` | Node.js ≥18 | 给每条新闻打 prelude/policy/market 三类风向信号（关键词规则在脚本顶部 SIGNAL_RULES） |
| `run-lock.cjs` | Node.js ≥18 | 整轮互斥锁（集中补跑防重复），定时任务开工抢锁/收工放锁 |
| `digest-state.cjs` | Node.js ≥18 | 「今天跑过没有」确定性判据（档期守卫 + 三新鲜度），定时任务第 0 步 |
| `generate-digest.mjs` | Node.js ≥18 | 读 digest-zh.json 生成自包含 HTML（中文优先 + 两类标注 + 风向信号 + 今日速览 + 卡片弹窗） |
| `enrich-articles.ps1` | PowerShell 5.1+ | 可选：从免费二手源匹配正文，补足摘要具体数字（分 auto/review 两档） |
| `sync-feishu.mjs` | Node.js + lark-cli | 归档到飞书多维表格（已停用，仅手动补录时用） |
| `sync-feishu-doc.mjs` | Node.js + lark-cli | 同步为飞书信息流文档（主页 + 每日详情，网格卡片，幂等） |
| `run-digest.bat` | Windows cmd | 一键跑前两步（按退出码传播错误） |

## 第一步：目录初始化

```
mkdir digests archive logs
```

## 第二步：试跑抓取 + 渲染（不需要飞书）

```
powershell -ExecutionPolicy Bypass -File fetch-news.ps1 -Limit 6
node generate-digest.mjs
```

- `fetch-news.ps1` 退出码：0=全成 / 2=部分失败 / 1=全败。
- 此时 digest-zh.json 不存在，`generate-digest.mjs` 会回退渲染英文并标"未翻译"——正常，说明链路通了。真正的 digest-zh.json 由 AI Agent 按 `references/translation-guide.md` 的契约生成。

## 第三步：飞书多维表格（可选，2026-11-13 起日常流程不再执行）

1. 在飞书建一个多维表格，加两张数据表：
   - **每日速览表**：今日速览（文本）/ 日期（日期）/ 新闻条数（数字）
   - **新闻明细表**：中文标题 / 日期（日期）/ 新闻日期（**单选 select**）/ 来源（单选）/ 栏目（单选）/ 摘要 / 措辞提示 / 背景 / 原文链接 / 英文原题
   - **两个 select 字段的选项要建全**：来源 = Bloomberg / CNBC / New York Times / AIHOT（历史数据里还有 Reuters）；栏目 = 市场 / 商业 / 科技 / 国际 / 政治 / 经济 / AI。select 写入不存在的选项会直接报 800030005，脚本不会自动创建。
2. 复制 Base token（URL 里 base/ 后那串）和两个表的 table_id（tbl 开头），「新闻日期」字段的 field_id（fld 开头）。
3. 配置环境变量后运行：
   - `DFD_BASE_TOKEN` / `DFD_TABLE_BRIEF` / `DFD_TABLE_NEWS` / `DFD_NEWS_DATE_FIELD`
4. 依赖本机 `lark-cli` 已认证。

## 第四步：飞书信息流文档（可选）

1. 配置环境变量 `DFD_USER_OPEN_ID`（你的飞书 open_id，ou_ 开头；用于 bot 把文档共享给你）。
2. 运行 `node sync-feishu-doc.mjs`。首次运行会创建信息流主页 + 当日详情文档并自动共享，`feishu-docs.json` 记录映射。
3. 之后每次运行幂等：同日跳过，新日期自动插到主页顶部。升级渲染样式时把脚本里 `STYLE` 常量 +1，会自动原地刷新全部文档（链接不变）。

## 第五步：接入定时任务

- 调度触发时按四步执行：抓取（看退出码）→ Agent 翻译 → 渲染 → `sync-feishu-doc.mjs` → present HTML + 中文总结 + 附信息流主页链接。**不要再跑 `sync-feishu.mjs`**（多维表格归档 2026-11-13 起停用，只在补录历史时手动执行）。
- 建议：主任务每天上午 1 次 + 兜底任务傍晚检查补跑；两个 prompt 都必须自包含（写死绝对路径与流程）。

## 常用自定义点

| 需求 | 位置 |
|---|---|
| 每栏目抓取条数 | `run-digest.bat` 的 `-Limit` 或 `fetch-news.ps1` 的 `$Limit` |
| Bloomberg 栏目 | `fetch-news.ps1` 的 `$bloombergFeeds` |
| CNBC 栏目 | `fetch-news.ps1` 的 `$cnbcFeeds` |
| Reuters 分类（默认关闭） | `fetch-news.ps1` 的 `$reutersTopics` + `$EnableReuters` |
| 纽约时报栏目 | `fetch-news.ps1` 的 `$nytFeeds` |
| AIHOT 档位 | `fetch-news.ps1` 的 `$aihotFeeds` |
| 栏目中文名/卡片配色 | `generate-digest.mjs` 的 `CATEGORY_MAP`；`sync-feishu-doc.mjs` 的 `CAT_COLOR`/`CAT_EMOJI` |
| 信息流每行卡片数 | `sync-feishu-doc.mjs` 的 `GRID_COLS`（建议 3-4） |
| HTML 样式 | `generate-digest.mjs` 的 `generateHtml()` |
