#!/usr/bin/env node
/* ============================================================================
   digest-state.cjs —— 「今天到底跑过没有」的确定性判据

   为什么需要（2026-09-12 实测）：
     兜底任务原来靠「当天 HTML 是否存在」来判断，但它在被补跑时会落到次日凌晨
     （实测 09-12 01:25 补的是 09-11 18:30 的档）。那一刻「今天」已经是新的一天、
     主任务当然还没跑 —— 于是它义无反顾为新的一天多跑了整条全流程，09-12 一天
     跑了两次。日期这种事不该让模型心算，交给脚本判定。

   用法：
     node digest-state.cjs                    # 默认：检查今天，带 11:15 档期守卫
     node digest-state.cjs --date 2026-09-13  # 检查指定日期
     node digest-state.cjs --no-gate          # 跳过档期守卫（只判新鲜度）

   退出码：
     0 = 无需执行（已跑过，或者档期还没到 —— 都属于「本路收工」）
     1 = 需要执行完整流程
     2 = 用法/环境错误

   判据（三条全中才算「今天已跑过」）：
     1. digests/daily-digest-<日期>.html 存在
     2. digest-zh.json 的 generatedAt（抓取时间）落在目标日期
     3. digest-zh.json 的 translatedAt（翻译时间）落在目标日期
   ============================================================================ */
'use strict';
const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(2);
function flag(key, def) {
  const i = argv.indexOf('--' + key);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def;
}
function pad(n) { return String(n).padStart(2, '0'); }
function localDate(d) {
  const t = d || new Date();
  return t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate());
}
function localStamp(d) {
  const t = d || new Date();
  return localDate(t) + ' ' + pad(t.getHours()) + ':' + pad(t.getMinutes()) + ':' + pad(t.getSeconds());
}
/* 把两种时间写法（"2026-09-12 15:11:19" 与 "2026-09-12T15:35:00+08:00"）都归到本地日期 */
function toLocalDate(v) {
  if (!v || typeof v !== 'string') return '';
  const d = new Date(v);
  if (!isNaN(d.getTime())) return localDate(d);
  return v.slice(0, 10);
}
function kb(n) { return (n / 1024).toFixed(1) + ' KB'; }

const dir = flag('dir', __dirname);
const now = new Date();
const gate = flag('gate', '11:15');
const useGate = !argv.includes('--no-gate');
const target = flag('date', localDate(now));

const out = [];
out.push('[财经摘要状态检查]');
out.push('当前时间：' + localStamp(now));

/* ---- 档期守卫：早于主任务档期的触发一律视为跨日补跑，直接收工 ---- */
if (useGate) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(gate);
  if (!m) { console.error('--gate 格式应为 HH:MM，当前为 ' + gate); process.exit(2); }
  const gateMin = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  out.push('档期门槛：' + gate + '（主任务档期）');
  if (nowMin < gateMin) {
    out.push('');
    out.push('结论：档期未到 —— 今天 ' + gate + ' 的主任务还没到点，本次触发属于跨日补跑。');
    out.push('      跨日补跑抓到的仍是「当下」的新闻，补不回昨天，只会挤出一份和 11:15 档重复的东西。');
    out.push('      本路直接收工，不做任何操作。');
    out.push('');
    out.push('退出码 0 = 无需执行');
    console.log(out.join('\n'));
    process.exit(0);
  }
}

/* ---- 新鲜度判据 ---- */
out.push('目标日期：' + target);
out.push('');

const htmlPath = path.join(dir, 'digests', 'daily-digest-' + target + '.html');
let htmlOk = false, htmlNote = '文件不存在';
try {
  const st = fs.statSync(htmlPath);
  htmlOk = true;
  htmlNote = '存在，' + kb(st.size) + '，写于 ' + localStamp(st.mtime);
} catch (e) { /* 保持文件不存在 */ }
out.push('  [' + (htmlOk ? 'x' : ' ') + '] HTML      digests/daily-digest-' + target + '.html —— ' + htmlNote);

const zhPath = path.join(dir, 'digest-zh.json');
let genDate = '', trDate = '', genRaw = '(缺失)', trRaw = '(缺失)';
let zhOk = false;
if (fs.existsSync(zhPath)) {
  try {
    const d = JSON.parse(fs.readFileSync(zhPath, 'utf8'));
    zhOk = true;
    genRaw = d.generatedAt || '(缺失)';
    trRaw = d.translatedAt || '(缺失)';
    genDate = toLocalDate(d.generatedAt);
    trDate = toLocalDate(d.translatedAt);
  } catch (e) {
    out.push('  [ ] digest-zh.json 解析失败：' + e.message);
  }
} else {
  out.push('  [ ] digest-zh.json 不存在');
}
const genOk = genDate === target;
const trOk = trDate === target;
out.push('  [' + (genOk ? 'x' : ' ') + '] 抓取时间   generatedAt  = ' + genRaw + (zhOk ? (genOk ? '（落在目标日）' : '（不落在目标日）') : ''));
out.push('  [' + (trOk ? 'x' : ' ') + '] 翻译时间   translatedAt = ' + trRaw + (zhOk ? (trOk ? '（落在目标日）' : '（不落在目标日）') : ''));

const needRun = !(htmlOk && genOk && trOk);
out.push('');
if (needRun) {
  const miss = [];
  if (!htmlOk) miss.push('当日 HTML 缺失');
  if (!genOk) miss.push('抓取数据不是目标日的');
  if (!trOk) miss.push('翻译数据不是目标日的');
  out.push('结论：目标日期尚未跑过（' + miss.join('；') + '）→ 需要执行完整流程。');
  out.push('');
  out.push('退出码 1 = 需要执行');
} else {
  out.push('结论：' + target + ' 已经跑过（HTML + 抓取 + 翻译三项都落在目标日）→ 本路收工，不要重复执行。');
  out.push('');
  out.push('退出码 0 = 无需执行');
}
console.log(out.join('\n'));
process.exit(needRun ? 1 : 0);
