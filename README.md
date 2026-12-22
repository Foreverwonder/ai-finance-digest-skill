# ai-finance-digest-skill（开源精简版 / Open-Source Edition）

> **零付费 API、零新闻 Key 的每日全球财经与 AI 要闻抓取、双语客观标注与卡片式 HTML 摘要 Agent Skill**
>
> *Standalone, zero-API-key AI Agent Skill extracted cleanly (without upstream RSSHub bloat) to fetch Bloomberg / CNBC / NYT / AIHOT RSS feeds, translate with objective `politics` & `context` annotations, detect market/policy signals, and render an offline card-grid HTML digest.*

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-green.svg)](scripts/generate-digest.mjs)
[![Agent Skill](https://img.shields.io/badge/Agent%20Skill-SKILL.md-orange.svg)](SKILL.md)

本仓库是从私有工程中剥离出来的**开源精简版（Open-Source Edition）**：移除了 9,300+ 文件的 RSSHub 上游克隆与个人飞书同步凭证，只保留最核心、可独立复用的抓取、信号检测、并发锁、翻译标注契约与单文件 HTML 卡片渲染器。

![每日财经与 AI 要闻卡片式摘要演示](docs/demo-digest.png)

> 演示图使用 `examples/sample-digest-zh.json` 中的虚构样例数据渲染；双击 [examples/sample-digest.html](examples/sample-digest.html) 即可离线查看交互弹窗效果。

---

## 核心特性

- **四组 13 源（零 API Key）**：Bloomberg（5 栏目）、CNBC（4 栏目）、New York Times（3 栏目）、AIHOT（中文 AI 情报 1 档），支持按日归档、全局去重与退出码控制。
- **Agent 亲自翻译＋两类客观标注**：不依赖 DeepL / Google Translate 等外部 API，严格按 [references/translation-guide.md](references/translation-guide.md) 产出 `titleZh` / `summaryZh` / `flags`：
  - `politics`：客观标注原文单方/立场性表述，不评价、不站队
  - `context`：解释中文读者语境盲区（hawkish/dovish、暗盘、机构缩写等）
- **风向信号打标**：`scripts/detect-signals.mjs` 自动识别「先手 / 政策 / 市场」三类信号。
- **并发互斥与档期守卫**：内置 `run-lock.cjs` 与 `digest-state.cjs`，防止桌面定时任务睡眠补跑时多路覆盖写盘。
- **零依赖自包含 HTML**：`generate-digest.mjs` 仅使用 Node 内置模块，输出两列卡片网格＋详情弹窗的单文件离线报告。

## 快速开始

```bash
git clone https://github.com/Foreverwonder/ai-finance-digest-skill.git
cd ai-finance-digest-skill

# 1. 抓取当日新闻（Windows PowerShell 5.1，使用 Schannel TLS 指纹绕开 Node JA3 拦截）
powershell -ExecutionPolicy Bypass -File scripts/fetch-news.ps1 -Limit 6

# 2. 让 AI Agent 按 references/translation-guide.md 读取 news-data.json 并生成 digest-zh.json

# 3. 渲染零依赖卡片式 HTML（可先用样例数据直接体验）
node scripts/generate-digest.mjs --input examples/sample-digest-zh.json --output out/sample-digest.html
```

## 目录结构

```text
ai-finance-digest-skill/
├── SKILL.md                           # Agent Skill 主入口与四步工作流
├── DEPLOY.md                          # 新环境部署说明
├── SOURCES.md                         # 数据源清单与升级路径
├── references/
│   ├── architecture.md                # 数据流与 JSON 契约
│   ├── translation-guide.md           # 翻译与双类标注完整规范
│   └── pitfalls.md                    # 网络/JA3/PowerShell/并发踩坑复盘
├── scripts/
│   ├── fetch-news.ps1                 # 多源 RSS 抓取器
│   ├── generate-digest.mjs            # 零依赖两列卡片 HTML 生成器
│   ├── detect-signals.mjs             # 政策/先手/市场信号打标
│   ├── digest-state.cjs               # 档期守卫与新鲜度判据
│   └── run-lock.cjs                   # 并发互斥锁
├── examples/
│   ├── sample-digest-zh.json          # 虚构演示数据
│   └── sample-digest.html             # 已渲染离线演示页
└── docs/demo-digest.png               # 界面演示截图
```

## 隐私与合规声明

- 本开源版不包含任何个人飞书 token、文档链接、定时任务 ID 或私有机密。
- 仅抓取公开 RSS 标题与摘要用于学习与个人资讯整理，请勿整段搬运受版权保护的付费全文。

## English TL;DR

**`ai-finance-digest-skill`** is a standalone, zero-API-key AI Agent Skill extracted from a production daily digest workflow. It fetches 13 RSS feeds (Bloomberg, CNBC, NYT, AIHOT) using PowerShell Schannel TLS (avoiding Node.js JA3 blocking), enforces an Agent translation & objective annotation contract (`politics` / `context` flags), tags market/policy signals, guards against overlapping scheduled runs (`run-lock.cjs` + `digest-state.cjs`), and renders a zero-dependency offline card-grid HTML digest.

**License**: MIT © 2026 Foreverwonder
