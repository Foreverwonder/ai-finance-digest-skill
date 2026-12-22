#!/usr/bin/env node
/**
 * 风向信号检测器（MVP v1）
 * 输入: news-data.json 或 digest-zh.json（bloomberg/reuters 数组嵌套 items）
 * 输出: 原地给每个 item 加 signals: string[]（prelude/policy/market 之一或多个）
 * 零第三方依赖，仅用 node: 内置模块。
 *
 * 三类信号（针对外媒英文标题+描述做规则匹配）：
 *   prelude 先手信号 —— 匿名信源/据传/正在讨论/官员称，官宣前的预热，往往比正式公布早数天到数周
 *   policy  政策动作 —— 放松/收紧/取消/禁止/关税/降息等
 *   market  市场反应 —— 跳涨/暴跌/创新高/飙升等
 *
 * 用法: node detect-signals.mjs [数据文件路径]
 *   不传则默认 digest-zh.json（不存在则回退 news-data.json）
 */
import { readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ---------- 信号规则（动态化配置：增删关键词只改这里，不动逻辑） ----------
const SIGNAL_RULES = [
  {
    id: 'prelude',
    label: '先手信号',
    emoji: '🟠',
    hint: '匿名信源 / 据传 / 正在讨论 / 官员称 —— 官宣前的预热，往往比正式公布早数天到数周',
    patterns: [
      /\bsources?\s+(?:say|said|told|familiar)\b/i,
      /\bpeople\s+familiar\b/i,
      /\bofficials?\s+(?:say|said|told)\b/i,
      /\breportedly\b/i,
      /\bsaid\s+to\s+be\b/i,
      /\bin\s+talks\b/i,
      /\b(?:is|are)\s+(?:considering|discussing|weighing|mulling)\b/i,
      /\bmulls?\b/i,
      /\bweighs?\b/i,
      /\binsiders?\b/i,
      /\baccording\s+to\s+(?:sources|people|officials)\b/i,
      /\bplans?\s+to\b/i,
    ],
  },
  {
    id: 'policy',
    label: '政策动作',
    emoji: '🔴',
    hint: '放松 / 收紧 / 取消 / 禁止 / 关税 / 降息 等政策动作',
    patterns: [
      /\bease(?:s|d|ing)?\b/i,
      /\brelax(?:es|ed|ing)?\b/i,
      /\bloosen(?:s|ed|ing)?\b/i,
      /\bscrap(?:s|ped|ping)?\b/i,
      /\blift(?:s|ed|ing)?\b/i,
      /\bban(?:s|ned|ning)?\b/i,
      /\brestrict(?:s|ed|ions?)?\b/i,
      /\btighten(?:s|ed|ing)?\b/i,
      /\bcrack\s*down\b/i,
      /\bcrackdown\b/i,
      /\btariffs?\b/i,
      /\bsanctions?\b/i,
      /\bstimulus\b/i,
      /\bcut(?:s)?\s+rates?\b/i,
      /\bhike(?:s)?\s+rates?\b/i,
      /\brate\s+(?:cut|hike)\b/i,
      /\bimpose(?:s|d)?\b/i,
      /\bapprove(?:s|d)?\b/i,
      /\bblock(?:s|ed)?\b/i,
      /\breopen(?:ing)?\b/i,
    ],
  },
  {
    id: 'market',
    label: '市场反应',
    emoji: '🔵',
    hint: '跳涨 / 暴跌 / 创新高 / 飙升 等市场动作',
    patterns: [
      /\bjump(?:s|ed)?\b/i,
      /\bsurge(?:s|d)?\b/i,
      /\bplunge(?:s|d)?\b/i,
      /\bslump(?:s|ed)?\b/i,
      /\brall(?:y|ies|ied)\b/i,
      /\bsoar(?:s|ed)?\b/i,
      /\btumble(?:s|d)?\b/i,
      /\brecord\s+(?:high|low)\b/i,
      /\bextend(?:s|ed)?\s+(?:gains|losses)\b/i,
      /\bclimb(?:s|ed)?\b/i,
      /\bgain(?:s|ed)?\b/i,
      /\bdrop(?:s|ped)?\b/i,
      /\brose\b/i,
      /\bfell\b/i,
    ],
  },
];

function detectSignals(text) {
  const t = String(text ?? '');
  const hits = [];
  for (const rule of SIGNAL_RULES) {
    for (const re of rule.patterns) {
      if (re.test(t)) {
        hits.push(rule.id);
        break;
      }
    }
  }
  return hits;
}

// ---------- 确定输入文件 ----------
let inputPath = process.argv[2] ? process.argv[2] : null;
if (!inputPath) {
  const zh = join(__dirname, 'digest-zh.json');
  inputPath = existsSync(zh) ? zh : join(__dirname, 'news-data.json');
}
if (!existsSync(inputPath)) {
  console.error('[detect-signals] 找不到数据文件:', inputPath);
  process.exit(1);
}

// ---------- 读取 + 备份 + 处理 ----------
const raw = readFileSync(inputPath, 'utf-8').replace(/^\uFEFF/, '');
const data = JSON.parse(raw);

const bakPath = inputPath.replace(/\.json$/, '.signals-bak.json');
copyFileSync(inputPath, bakPath);

const stats = { prelude: 0, policy: 0, market: 0 };
const preludeTitles = [];
let total = 0;

for (const field of ['bloomberg', 'reuters']) {
  if (!Array.isArray(data[field])) continue;
  for (const feed of data[field]) {
    const items = Array.isArray(feed?.items) ? feed.items : [];
    for (const it of items) {
      if (!it || typeof it !== 'object') continue;
      total++;
      const text = `${it.title ?? ''} ${it.description ?? ''}`;
      const signals = detectSignals(text);
      it.signals = Array.from(new Set([...(Array.isArray(it.signals) ? it.signals : []), ...signals]));
      for (const s of signals) stats[s]++;
      if (signals.includes('prelude')) preludeTitles.push(String(it.title ?? ''));
    }
  }
}

writeFileSync(inputPath, JSON.stringify(data, null, 4), 'utf-8');

console.log('[detect-signals] 完成:', inputPath);
console.log(`共扫描 ${total} 条，命中统计: ${JSON.stringify(stats)}`);
console.log(`先手信号 ${preludeTitles.length} 条:`);
for (const t of preludeTitles) console.log('  🟠', t);
console.log('备份已存:', bakPath);
