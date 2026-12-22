<p align="center">
  <img src="docs/banner.svg" width="100%" alt="ai-finance-digest-skill banner"/>
</p>

# ai-finance-digest-skill（开源精简版 / Open-Source Edition）

> **零付费 API、零新闻 Key 的每日全球财经与 AI 要闻抓取、双语客观标注与卡片式 HTML 摘要 Agent Skill**
>
> *Standalone, zero-API-key AI Agent Skill extracted cleanly (without upstream RSSHub bloat) to fetch 13 RSS feeds (Bloomberg, CNBC, NYT, AIHOT), bypass Node JA3 TLS blocks, enforce an Agent translation & objective `politics`/`context` annotation contract, tag policy/prelude/market signals, and render an offline card-grid HTML digest.*

[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-fbbf24?style=flat-square&logo=github)](https://foreverwonder.github.io/ai-finance-digest-skill/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-green.svg?style=flat-square)](scripts/generate-digest.mjs)
[![Agent Skill](https://img.shields.io/badge/Agent%20Skill-SKILL.md-orange.svg?style=flat-square)](SKILL.md)

👉 **[点击在线体验卡片式早报交互页（Live Interactive Demo）](https://foreverwonder.github.io/ai-finance-digest-skill/)** — 点击任意新闻卡片可弹出全文摘要、双语对照原题与 `politics` / `context` 客观标注（虚构演示数据）。

本仓库是从私有生产工程剥离出来的**开源精简版（Open-Source Edition）**：**剔除了 9,300+ 文件的 RSSHub 上游克隆与一切个人飞书凭证**，只保留最核心、独立可复用的抓取、风向信号检测、并发互斥锁、双语标注契约与单文件 HTML 渲染器。

![每日财经与 AI 要闻卡片式摘要演示](docs/demo-digest.png)

> 演示图使用虚构样例 [`examples/sample-digest-zh.json`](examples/sample-digest-zh.json) 渲染；双击 [`examples/sample-digest.html`](examples/sample-digest.html) 即可离线体验卡片点击弹窗。

---

## 写给普通人：每天花 3 分钟，看懂全球财经与 AI 大事

想跟上国际财经和 AI 圈的最新动态，自己一个个刷彭博、CNBC、纽约时报和海外博客，光翻英文、查术语、辨别外媒话术就要 **1～2 小时**；想买现成的新闻/翻译 API，一个月又要多一笔订阅费。

这个开源小工具让你的 AI 每天零费用替你巡逻 **13 个公开信源**，直接翻成好读的中文卡片早报——而且多做了两件普通人特别需要的小事：
1. **自动标出「外媒立场词」**（不站队、不评价，只提醒你原文是怎么措辞的）；
2. **自动解释「金融黑话和背景术语」**（比如什么是鹰派/鸽派、基点、暗盘、关键机构缩写，不用自己再去搜）。

> **不懂代码怎么用？直接把这句话复制发给你的 AI 助手：**
>
> `请帮我读取 https://github.com/Foreverwonder/ai-finance-digest-skill ，按里面的流程抓取今天的 13 个公开财经与 AI 信源，由你亲自翻成中文并加上 politics 和 context 客观小注解，生成一份手机电脑都能点开的卡片式 HTML 早报。`

---

## 为什么和普通「RSS 机器人 / 新闻摘要 Prompt」不一样？

| 常见翻车现场 | `ai-finance-digest-skill`（本仓库的工程做法） |
| :--- | :--- |
| **花钱接 NewsAPI / DeepL / 翻译 API**，额度一断就停摆 | **零付费、零 API Key**：由执行流程的 AI Agent 亲自按契约完成翻译与标注 |
| **Node.js `fetch` 抓外媒 RSS 直接 403/重置**（JA3 TLS 指纹被拦） | 用 PowerShell `Invoke-WebRequest`（Windows Schannel 指纹）抓取，实测稳定 |
| **NYT 响应头缺 `charset`**，中文摘要全变 `Muskâ` 乱码 | 按字节流读取并显式 UTF-8 解码，彻底消灭 Latin-1 乱码 |
| **翻译直接带立场或省略背景术语** | 强制双类标注：`politics`（**客观转述单方措辞，不站队**）＋ `context`（补齐 hawkish/dovish、暗盘、机构缩写等语境盲区） |
| **英文源与中文源混在一起重翻浪费 token** | AIHOT 中文源走压缩分支（留发布者＋版本号＋关键数字），只对英媒逐条翻译 |
| **桌面定时任务睡醒后集中补跑，多路同时写盘覆盖** | 内置 `run-lock.cjs`（互斥锁）＋ `digest-state.cjs`（档期守卫与三新鲜度幂等判据） |
| **拖着 9,300+ 文件的 RSSHub 上游仓库跑** | 仅 17 个纯净文件、**零第三方 npm 依赖**，开箱即用 |

---

## 给 AI Agent 的能力说明书（For AI Agents）

- **什么时候调用本 Skill**：用户需要「搭建每日全球财经＋AI 要闻早报」「不花钱抓 Bloomberg/CNBC/NYT/AIHOT 并翻成带客观标注的中文卡片网页」「防定时任务补跑并发覆盖」。
- **四步数据流与严格 JSON 契约**：
  1. `scripts/run-lock.cjs` + `scripts/digest-state.cjs`：抢锁与幂等检查（已产出今日成品则直接跳过）。
  2. `powershell -ExecutionPolicy Bypass -File scripts/fetch-news.ps1 -Limit 6` → 产出 `news-data.json`（退出码 `0/2` 继续，`1` 终止）。
  3. **Agent 按 [`references/translation-guide.md`](references/translation-guide.md) 逐条补齐 `digest-zh.json`**（保留原 `title` 一字不动，新增 `titleZh` / `summaryZh` / `flags[]`，顶层新增 `translatedAt` / `dayBrief`）：
     ```json
     {
       "title": "Trade Talks Resume Amid Debate Over Strategic Supply Chains",
       "titleZh": "战略供应链议题成焦点，多边贸易磋商重启",
       "summaryZh": "各方官员重返谈判桌，讨论关税豁免清单与关键矿产准入机制。",
       "signals": ["policy"],
       "flags": [
         { "type": "politics", "note": "原文采用单方视角表述，此处仅客观转述进展，不作评价。" },
         { "type": "context", "note": "关税豁免清单指特定周期内可申请减免临时关税的商品目录。" }
       ]
     }
     ```
  4. `node scripts/generate-digest.mjs --input digest-zh.json --output digests/daily-digest-YYYY-MM-DD.html` → 零依赖单文件两列卡片 HTML（内置 `prelude 先手 / policy 政策 / market 市场` 信号汇总）。
- **踩坑宝典**：迁移环境前必读 [`references/pitfalls.md`](references/pitfalls.md)（JA3、PowerShell 5.1 BOM、`&` 运算符、Reuters DataDome 弃用说明、NYT 编码等全部实测复盘）。

---

## 快速开始

```bash
git clone https://github.com/Foreverwonder/ai-finance-digest-skill.git
cd ai-finance-digest-skill

# 先用虚构样例零联网体验 HTML 渲染
node scripts/generate-digest.mjs --input examples/sample-digest-zh.json --output out/sample-digest.html

# 抓取当日真实 RSS（Windows PowerShell 5.1）
powershell -ExecutionPolicy Bypass -File scripts/fetch-news.ps1 -Limit 6
```

---

## 目录结构

| 路径 | 说明 |
| :--- | :--- |
| [`SKILL.md`](SKILL.md) | Agent Skill 主入口与四步工作流 |
| [`DEPLOY.md`](DEPLOY.md) | 新环境部署说明 |
| [`SOURCES.md`](SOURCES.md) | 4 组 13 源清单与扩展路径 |
| [`references/translation-guide.md`](references/translation-guide.md) | 双语翻译与 `politics`/`context` 双类标注完整契约 |
| [`references/architecture.md`](references/architecture.md) | 数据流与 JSON schema |
| [`references/pitfalls.md`](references/pitfalls.md) | 网络/编码/PowerShell/并发全踩坑复盘 |
| [`scripts/`](scripts/) | `fetch-news.ps1`、`generate-digest.mjs`、`detect-signals.mjs`、`digest-state.cjs`、`run-lock.cjs` |

---

## 相关开源矩阵（Foreverwonder AI Agent Open-Source Suite）

| 仓库 | 解决的核心痛点 |
| :--- | :--- |
| [`liuyao-dualring-skills`](https://github.com/Foreverwonder/liuyao-dualring-skills) | 多流派六爻与四派合参 Agent 技能套件 ＋ 零依赖交互双环 SVG 看板 |
| [`bili-dl-oss`](https://github.com/Foreverwonder/bili-dl-oss) | Python 净室复刻 B 站视频与字幕下载 CLI ＋ Agent Skill（194 例离线测试） |
| **`ai-finance-digest-skill`**（本仓库） | 零 API Key 全球财经与 AI 要闻抓取、双语客观标注与卡片式 HTML 摘要 Skill |
| [`livestream-to-markdown-skill`](https://github.com/Foreverwonder/livestream-to-markdown-skill) | 2–6 小时多人直播/播客转逐人结构化 Markdown Skill ＋ Whisper 漏窗补转工具 |
| [`style-distill-kit`](https://github.com/Foreverwonder/style-distill-kit) | 改稿对照风格蒸馏、L3 零编造槽位、可配置 Linter 与零泄漏 A/B 双盲评测框架 |
| [`akshare-quant-oss`](https://github.com/Foreverwonder/akshare-quant-oss) | AKShare A 股量化选股、回测、风控与模拟盘框架 ＋ Agent Skill |

---

## 隐私合规 & English TL;DR

本开源版不包含任何个人飞书 Token、文档链接、定时任务 ID 或私有密钥；仅抓取公开 RSS 标题与摘要，不搬运付费全文。

**English TL;DR**: **`ai-finance-digest-skill`** is a standalone, zero-API-key, zero-npm-dependency AI Agent Skill (17 clean files, extracted without RSSHub's 9,300+ upstream files). It fetches 13 RSS feeds (Bloomberg, CNBC, NYT, AIHOT) via PowerShell Schannel TLS to bypass Node JA3 blocks, fixes NYT's missing-charset UTF-8 issue, enforces an Agent translation contract with objective `politics` & `context` annotations, tags `prelude`/`policy`/`market` signals, prevents duplicate wake-up runs (`run-lock.cjs` + `digest-state.cjs`), and outputs a self-contained two-column card-grid HTML digest.

**License**: MIT © 2026 Foreverwonder
