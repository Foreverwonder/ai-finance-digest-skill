#!/usr/bin/env node
/**
 * 每日财经要闻 HTML 生成器（v3：小红书式两列卡片布局）
 * 输入: digest-zh.json（上游翻译产物；不存在则回退 news-data.json）
 * 输出: digests/daily-digest-YYYY-MM-DD.html
 * 零第三方依赖，仅用 node: 内置模块。
 *
 * 布局：一页一行两个方块；卡片外层只显示简介（标题 2 行 + 摘要 3 行截断 +
 * 标注图标计数），点击卡片弹出详情（全文摘要 + 全部标注 + 英文原题 + 原文链接）。
 *
 * 用法: node generate-digest.mjs [--input <json>] [--output <html>]
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ---------- CLI 参数 ----------
let inputOverride = null;
let outputOverride = null;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
    if (args[i] === '--input' && args[i + 1]) inputOverride = args[++i];
    else if (args[i] === '--output' && args[i + 1]) outputOverride = args[++i];
}

function fail(msg) {
    console.error('[generate-digest] 错误:', msg);
    process.exit(1);
}

// ---------- 输入解析 ----------
function resolveInputPath() {
    if (inputOverride) return inputOverride;
    const zh = join(__dirname, 'digest-zh.json');
    if (existsSync(zh)) return zh;
    return join(__dirname, 'news-data.json');
}

const inputPath = resolveInputPath();
if (!existsSync(inputPath)) {
    fail(`找不到数据文件: ${inputPath}\n请先运行 fetch-news.ps1 抓取数据（及上游翻译步骤产出 digest-zh.json）。`);
}

let data;
try {
    const raw = readFileSync(inputPath, 'utf-8').replace(/^\uFEFF/, '');
    data = JSON.parse(raw);
} catch (e) {
    fail(`数据文件解析失败: ${inputPath}\n${e.message}`);
}
if (!data || typeof data !== 'object' || Array.isArray(data)) {
    fail(`数据文件格式不正确（顶层应为对象）: ${inputPath}`);
}

// ---------- 工具函数 ----------
function esc(text) {
    return String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// JSON 内嵌到 <script> 前的安全处理（防 </script> 提前闭合与 U+2028/2029）
function jsonForScript(obj) {
    return JSON.stringify(obj)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}

// 仅允许 http/https 链接，防止 javascript: 等协议注入
function safeHref(link) {
    const s = String(link ?? '').trim();
    return /^https?:\/\//i.test(s) ? s : null;
}

// 解析 "2026-08-31 14:38:00"（本地时间，无时区）或任意 Date 可识别字符串
function parseDate(s) {
    if (!s) return null;
    const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
    if (m) {
        const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
        return isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
}

function fmtDateCN(d) {
    if (!d) return '—';
    try {
        return d.toLocaleString('zh-CN', {
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai',
        });
    } catch { return '—'; }
}

// 相对时间，基准为数据里的 generatedAt（保证重跑结果稳定）
function relativeTime(date, base) {
    if (!date || !base) return '—';
    const diffMs = base.getTime() - date.getTime();
    if (diffMs < 0) return '刚刚';
    const min = Math.floor(diffMs / 60000);
    if (min < 1) return '刚刚';
    if (min < 60) return `${min} 分钟前`;
    const h = Math.floor(min / 60);
    if (h < 24) return `${h} 小时前`;
    if (h < 48) return '昨天';
    const days = Math.floor(h / 24);
    if (days < 30) return `${days} 天前`;
    try {
        return date.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' });
    } catch { return '—'; }
}

// ---------- 栏目映射（按源区分） ----------
const SOURCES = [
    {
        field: 'bloomberg',
        label: 'Bloomberg 彭博社',
        groupKey: 'feed',
        catMap: { Markets: '市场', Business: '商业', Technology: '科技', Politics: '政治', Economics: '经济' },
    },
    {
        field: 'reuters',
        label: 'Reuters 路透社',
        groupKey: 'section',
        catMap: { Business: '商业', Markets: '市场', Technology: '科技', World: '国际' },
    },
    {
        field: 'cnbc',
        label: 'CNBC',
        groupKey: 'feed',
        catMap: { 'Top News': '商业', Markets: '市场', Technology: '科技', World: '国际' },
    },
    {
        field: 'nytimes',
        label: 'New York Times 纽约时报',
        groupKey: 'feed',
        catMap: { Business: '商业', Technology: '科技', World: '国际' },
    },
    {
        field: 'aihot',
        label: 'AIHOT AI 情报',
        groupKey: 'feed',
        catMap: { 'AI 情报': 'AI' },
    },
];

function catName(source, rawName) {
    const n = String(rawName ?? '').trim();
    return source.catMap[n] || (n || '未命名栏目');
}

// ---------- 数据整形 ----------
const generatedAt = parseDate(data.generatedAt);
const dayBrief = typeof data.dayBrief === 'string' ? data.dayBrief.trim() : '';

let untranslatedCount = 0;
let totalCount = 0;
// 弹窗详情数据（卡片点击后由前端 JS 从这里取）
const modalItems = [];

function normalizeItem(item, base) {
    if (!item || typeof item !== 'object') return null;
    const titleZh = typeof item.titleZh === 'string' ? item.titleZh.trim() : '';
    const title = String(item.title ?? '').trim();
    const summaryZh = typeof item.summaryZh === 'string' ? item.summaryZh.trim() : '';
    const description = String(item.description ?? '').trim();
    if (!titleZh) untranslatedCount++;
    const pub = parseDate(item.pubDate);
    const flags = Array.isArray(item.flags)
        ? item.flags.filter(f => f && typeof f === 'object' && typeof f.note === 'string' && f.note.trim())
        : [];
    const signals = Array.isArray(item.signals)
        ? item.signals.filter(s => typeof s === 'string')
        : [];
    return {
        titleZh,
        title,
        summary: summaryZh || description,
        link: safeHref(item.link),
        flags,
        signals,
        pub,
        time: relativeTime(pub, base),
    };
}

// ---------- 风向信号元信息 ----------
const SIGNAL_META = {
    prelude: { label: '先手', emoji: '🟠', cls: 'sig-prelude', hint: '匿名信源/据传/正在讨论 —— 官宣前预热' },
    policy:  { label: '政策', emoji: '🔴', cls: 'sig-policy',  hint: '放松/收紧/取消/关税/降息 等政策动作' },
    market:  { label: '市场', emoji: '🔵', cls: 'sig-market',  hint: '跳涨/暴跌/创新高 等市场反应' },
};

// groups: [{ sourceLabel, rawName, name, items, error, empty }]
const groups = [];
const statusLines = [];

for (const source of SOURCES) {
    const feedsRaw = Array.isArray(data[source.field]) ? data[source.field] : [];
    if (feedsRaw.length === 0) {
        statusLines.push({ source: source.label, text: '无数据（源缺失或为空）' });
        continue;
    }
    for (const feed of feedsRaw) {
        const g = feed?.[source.groupKey];
        const rawName = String(g?.name ?? g?.id ?? '').trim();
        const itemsRaw = Array.isArray(feed?.items) ? feed.items : [];
        const items = itemsRaw.map(it => normalizeItem(it, generatedAt)).filter(Boolean);
        totalCount += items.length;
        items.sort((a, b) => (b.pub?.getTime() ?? 0) - (a.pub?.getTime() ?? 0));
        groups.push({
            sourceLabel: source.label,
            rawName,
            name: catName(source, rawName),
            items,
            error: feed?.error ? String(feed.error) : null,
            empty: items.length === 0,
        });
        if (feed?.error) {
            statusLines.push({ source: source.label, text: `${catName(source, rawName)}：抓取失败 — ${String(feed.error)}` });
        } else if (items.length === 0) {
            statusLines.push({ source: source.label, text: `${catName(source, rawName)}：内容为空` });
        }
    }
}

// ---------- 渲染 ----------
// 卡片上只露图标计数，完整标注进弹窗
function flagBadges(flags) {
    const p = flags.filter(f => f.type === 'politics').length;
    const c = flags.filter(f => f.type === 'context').length;
    let html = '';
    if (p) html += `<span class="fb fb-politics" title="含措辞提示 ${p} 条">⚠ ${p}</span>`;
    if (c) html += `<span class="fb fb-context" title="含背景标注 ${c} 条">📌 ${c}</span>`;
    return html ? `<div class="card-badges">${html}</div>` : '';
}

function signalBadges(signals) {
    if (!signals || !signals.length) return '';
    const badges = signals.map(s => {
        const m = SIGNAL_META[s];
        return m ? `<span class="fb ${m.cls}" title="${m.hint}">${m.emoji} ${m.label}</span>` : '';
    }).join('');
    return badges ? `<div class="card-sigs">${badges}</div>` : '';
}

function renderCard(it, idx) {
    let titleHtml;
    if (it.titleZh) {
        titleHtml = esc(it.titleZh);
    } else if (it.title) {
        titleHtml = `${esc(it.title)}<span class="badge-untranslated">未翻译</span>`;
    } else {
        titleHtml = `<span class="muted">（无标题）</span><span class="badge-untranslated">未翻译</span>`;
    }
    const summary = it.summary ? `<div class="card-summary">${esc(it.summary)}</div>` : '';
    return `<div class="card" data-idx="${idx}" role="button" tabindex="0" aria-label="查看详情">
  <div class="card-title">${titleHtml}</div>
  ${summary}
  <div class="card-foot"><span class="card-time">${esc(it.time)}</span>${signalBadges(it.signals)}${flagBadges(it.flags)}</div>
</div>`;
}

function renderGroup(g) {
    // 先给本组每条新闻注册弹窗数据，再渲染卡片
    const cards = g.items.map(it => {
        const idx = modalItems.length;
        modalItems.push({
            t: it.titleZh || it.title || '（无标题）',
            en: it.titleZh ? it.title : '',
            s: it.summary || '',
            f: it.flags.map(f => ({ y: f.type === 'politics' ? 'p' : 'c', n: f.note.trim() })),
            l: it.link || '',
            tm: it.time,
            g: `${g.name} · ${g.sourceLabel}`,
            sg: it.signals || [],
        });
        return renderCard(it, idx);
    }).join('\n');
    return `<section class="group">
  <h2 class="group-title">${esc(g.name)}<span class="group-count">${g.items.length} 条</span><span class="group-source">${esc(g.sourceLabel)}</span></h2>
  <div class="cards">${cards}</div>
</section>`;
}

function renderStatus() {
    if (statusLines.length === 0) return '';
    const lis = statusLines.map(s =>
        `<li><b>${esc(s.source)}</b> — ${esc(s.text)}</li>`).join('');
    return `<div class="status-warn" role="alert"><strong>⚠ 数据状态异常</strong><ul>${lis}</ul></div>`;
}

function renderBrief() {
    if (!dayBrief) return '';
    return `<div class="day-brief"><div class="day-brief-label">今日速览</div><p>${esc(dayBrief)}</p></div>`;
}

function renderSignalBox() {
    const all = groups.flatMap(g => g.items);
    const preludeItems = all.filter(it => it.signals?.includes('prelude'));
    const policyCount = all.filter(it => it.signals?.includes('policy')).length;
    const marketCount = all.filter(it => it.signals?.includes('market')).length;
    if (!preludeItems.length && !policyCount && !marketCount) return '';
    const stats = [];
    if (preludeItems.length) stats.push(`<span class="sig-prelude">🟠 先手 ${preludeItems.length}</span>`);
    if (policyCount) stats.push(`<span class="sig-policy">🔴 政策 ${policyCount}</span>`);
    if (marketCount) stats.push(`<span class="sig-market">🔵 市场 ${marketCount}</span>`);
    let preludeHtml = '';
    if (preludeItems.length) {
        const lis = preludeItems.map(it => `<li>${esc(it.titleZh || it.title)}</li>`).join('');
        preludeHtml = `<div class="sig-prelude-list"><b>先手信号（官宣前预热，比正式公布早数天到数周）${preludeItems.length} 条：</b><ul>${lis}</ul></div>`;
    }
    return `<div class="signal-box">
  <div class="signal-box-label">🔔 今日风向信号</div>
  <div class="signal-stats">${stats.join('')}</div>
  ${preludeHtml}
</div>`;
}

const MODAL_JS = `
(function(){
  var DATA;
  try { DATA = JSON.parse(document.getElementById('digest-data').textContent); }
  catch(e){ DATA = []; }
  var mask = document.getElementById('modal-mask');
  var box  = document.getElementById('modal-box');
  function esc(s){ var d=document.createElement('div'); d.textContent=s==null?'':String(s); return d.innerHTML; }
  function openModal(i){
    var it = DATA[i]; if(!it) return;
    var h = '';
    h += '<button class="modal-close" id="modal-close" aria-label="关闭">\\u00d7</button>';
    h += '<div class="modal-group">' + esc(it.g) + ' \\u00b7 ' + esc(it.tm) + '</div>';
    h += '<h2 class="modal-title">' + esc(it.t) + '</h2>';
    if (it.en) h += '<div class="modal-en">' + esc(it.en) + '</div>';
    if (it.sg && it.sg.length){
      var sm = { prelude: '\\ud83d\\udfe0 先手信号', policy: '\\ud83d\\udd34 政策动作', market: '\\ud83d\\udd35 市场反应' };
      var sigHtml = '';
      for (var k=0;k<it.sg.length;k++){ sigHtml += '<span class="modal-sig">' + (sm[it.sg[k]] || esc(it.sg[k])) + '</span>'; }
      h += '<div class="modal-sigs">' + sigHtml + '</div>';
    }
    if (it.f && it.f.length){
      h += '<div class="modal-flags">';
      for (var k=0;k<it.f.length;k++){
        var f = it.f[k];
        h += f.y === 'p'
          ? '<div class="flag flag-politics"><b>\\u26a0 措辞提示</b>' + esc(f.n) + '</div>'
          : '<div class="flag flag-context"><b>\\ud83d\\udccc 背景</b>' + esc(f.n) + '</div>';
      }
      h += '</div>';
    }
    if (it.s) h += '<p class="modal-summary">' + esc(it.s) + '</p>';
    if (it.l) h += '<a class="modal-link" href="' + esc(it.l) + '" target="_blank" rel="noopener">阅读原文 \\u2197</a>';
    box.innerHTML = h;
    mask.classList.add('open');
    document.body.style.overflow = 'hidden';
    document.getElementById('modal-close').addEventListener('click', closeModal);
  }
  function closeModal(){
    mask.classList.remove('open');
    document.body.style.overflow = '';
  }
  document.addEventListener('click', function(ev){
    var card = ev.target.closest ? ev.target.closest('.card') : null;
    if (card) { openModal(parseInt(card.getAttribute('data-idx'), 10)); return; }
    if (ev.target === mask) closeModal();
  });
  document.addEventListener('keydown', function(ev){
    if (ev.key === 'Escape') closeModal();
    if (ev.key === 'Enter' || ev.key === ' ') {
      var el = document.activeElement;
      if (el && el.classList && el.classList.contains('card')) {
        ev.preventDefault();
        openModal(parseInt(el.getAttribute('data-idx'), 10));
      }
    }
  });
})();
`;

function renderPage() {
    const dateStr = generatedAt ? fmtDateCN(generatedAt) : '未知时间';
    const briefHtml = renderBrief();
    const signalHtml = renderSignalBox();
    const statusHtml = renderStatus();
    const groupsHtml = groups.filter(g => g.items.length > 0).map(renderGroup).join('\n');
    const dataJson = jsonForScript(modalItems);
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>每日财经要闻 — ${esc(dateStr)}</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    background: #f6f7f9; color: #24292f; line-height: 1.6;
    font-size: 15px;
  }
  .container { max-width: 880px; margin: 0 auto; padding: 16px; }
  /* 页头 */
  .header { background: #fff; border: 1px solid #e4e7eb; border-radius: 12px; padding: 18px 22px; margin-bottom: 14px; }
  .header h1 { font-size: 22px; font-weight: 700; letter-spacing: 1px; }
  .header .meta { margin-top: 5px; font-size: 13px; color: #6a737d; }
  .header .meta b { color: #24292f; }
  /* 今日速览 */
  .day-brief { background: #f0f7ff; border: 1px solid #cfe3fb; border-left: 4px solid #2f6fb8; border-radius: 10px; padding: 13px 18px; margin-bottom: 14px; }
  .day-brief-label { font-size: 13px; font-weight: 700; color: #2f6fb8; letter-spacing: 2px; margin-bottom: 4px; }
  .day-brief p { font-size: 15.5px; color: #1d3b60; }
  /* 数据状态 */
  .status-warn { background: #fdf0f0; border: 1px solid #f2c4c4; border-radius: 10px; padding: 12px 16px; margin-bottom: 14px; font-size: 13px; color: #8a3030; }
  .status-warn ul { margin: 6px 0 0 18px; }
  .status-warn li { margin: 2px 0; }
  /* 栏目 */
  .group { margin-bottom: 18px; }
  .group-title { font-size: 16px; font-weight: 700; padding: 4px 2px 10px; display: flex; align-items: baseline; gap: 10px; }
  .group-count { font-size: 12px; font-weight: 400; color: #98a1ab; }
  .group-source { font-size: 12px; font-weight: 400; color: #b0b8c0; margin-left: auto; }
  /* 卡片网格：一行两个 */
  .cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .card {
    background: #fff; border: 1px solid #e8eaee; border-radius: 14px;
    padding: 14px 15px 12px; cursor: pointer; display: flex; flex-direction: column; gap: 8px;
    transition: box-shadow .15s ease, transform .15s ease, border-color .15s ease;
    min-height: 118px;
  }
  .card:hover { box-shadow: 0 6px 18px rgba(30,40,60,.10); transform: translateY(-2px); border-color: #d5d9df; }
  .card:focus-visible { outline: 2px solid #2f6fb8; outline-offset: 2px; }
  .card-title {
    font-size: 15.5px; font-weight: 600; line-height: 1.45; color: #24292f;
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  }
  .card-summary {
    font-size: 13.5px; color: #6a737d; line-height: 1.55;
    display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
  }
  .card-foot { margin-top: auto; padding-top: 6px; display: flex; align-items: center; gap: 8px; }
  .card-time { font-size: 12px; color: #a2abb4; }
  .card-badges { margin-left: auto; display: flex; gap: 6px; }
  .fb { font-size: 11.5px; padding: 1px 7px; border-radius: 999px; white-space: nowrap; }
  .fb-politics { background: #fdeaea; color: #a12626; border: 1px solid #f3b8b8; }
  .fb-context  { background: #eaf2fd; color: #22568a; border: 1px solid #b8d2f3; }
  /* 风向信号 badge */
  .card-sigs { margin-left: auto; display: flex; gap: 6px; }
  .fb.sig-prelude { background: #fdf3e2; color: #a15c0a; border: 1px solid #f0d3a0; }
  .fb.sig-policy  { background: #fdeaea; color: #a12626; border: 1px solid #f3b8b8; }
  .fb.sig-market  { background: #eaf2fd; color: #22568a; border: 1px solid #b8d2f3; }
  /* 顶部风向信号汇总 */
  .signal-box { background: #fffdf5; border: 1px solid #f0e3c0; border-left: 4px solid #d9a13a; border-radius: 10px; padding: 13px 18px; margin-bottom: 14px; }
  .signal-box-label { font-size: 13px; font-weight: 700; color: #a15c0a; letter-spacing: 2px; margin-bottom: 6px; }
  .signal-stats { display: flex; gap: 12px; flex-wrap: wrap; font-size: 13.5px; font-weight: 600; }
  .signal-stats .sig-prelude { color: #a15c0a; }
  .signal-stats .sig-policy { color: #a12626; }
  .signal-stats .sig-market { color: #22568a; }
  .sig-prelude-list { margin-top: 10px; font-size: 13.5px; color: #6a4a12; }
  .sig-prelude-list ul { margin: 6px 0 0 18px; }
  .sig-prelude-list li { margin: 3px 0; }
  .badge-untranslated { display: inline-block; margin-left: 6px; padding: 0 6px; font-size: 11px; font-weight: 400; color: #98a1ab; background: #f0f2f4; border-radius: 4px; vertical-align: 2px; }
  .muted { color: #98a1ab; font-weight: 400; }
  /* 弹窗 */
  .modal-mask {
    position: fixed; inset: 0; background: rgba(15,20,30,.45);
    display: none; align-items: flex-start; justify-content: center;
    padding: 5vh 14px 24px; overflow-y: auto; z-index: 50;
  }
  .modal-mask.open { display: flex; }
  .modal {
    background: #fff; border-radius: 16px; max-width: 640px; width: 100%;
    padding: 24px 24px 20px; position: relative;
    box-shadow: 0 12px 40px rgba(10,20,40,.22);
  }
  .modal-close {
    position: absolute; top: 10px; right: 12px; width: 32px; height: 32px;
    border: none; background: #f0f2f4; border-radius: 50%; font-size: 20px; line-height: 1;
    color: #6a737d; cursor: pointer;
  }
  .modal-close:hover { background: #e4e7eb; color: #24292f; }
  .modal-group { font-size: 12.5px; color: #98a1ab; margin-bottom: 8px; }
  .modal-title { font-size: 19px; font-weight: 700; line-height: 1.45; color: #1c2126; }
  .modal-en { margin-top: 8px; font-size: 12.5px; color: #8b949e; line-height: 1.55; overflow-wrap: anywhere; }
  .modal-sigs { margin-top: 10px; display: flex; gap: 8px; flex-wrap: wrap; }
  .modal-sig { font-size: 12px; padding: 2px 9px; border-radius: 999px; background: #f6f7f9; color: #57606a; border: 1px solid #e4e7eb; }
  .modal-flags { margin-top: 12px; display: flex; flex-direction: column; gap: 6px; }
  .flag { display: block; padding: 6px 10px; border-radius: 7px; font-size: 13px; line-height: 1.6; }
  .flag b { font-weight: 600; margin-right: 6px; }
  .flag-politics { background: #fdeaea; border: 1px solid #f3b8b8; color: #a12626; }
  .flag-context  { background: #eaf2fd; border: 1px solid #b8d2f3; color: #22568a; }
  .modal-summary { margin-top: 14px; font-size: 15px; color: #343b42; line-height: 1.75; white-space: pre-wrap; }
  .modal-link {
    display: inline-block; margin-top: 16px; padding: 7px 16px; border-radius: 999px;
    background: #2f6fb8; color: #fff; font-size: 13.5px; text-decoration: none; font-weight: 500;
  }
  .modal-link:hover { background: #28609f; }
  /* 页脚 */
  .footer { text-align: center; padding: 14px 0 24px; font-size: 12px; color: #98a1ab; }
  @media (max-width: 560px) {
    .container { padding: 10px; }
    .header { padding: 14px 16px; }
    .cards { gap: 9px; }
    .card { padding: 12px 12px 10px; min-height: 104px; }
    .card-title { font-size: 14.5px; }
    .card-summary { font-size: 12.5px; }
    .day-brief p { font-size: 14.5px; }
    .modal { padding: 20px 16px 16px; }
  }
</style>
</head>
<body>
<div class="container">
  <header class="header">
    <h1>每日财经要闻</h1>
    <div class="meta">数据时间 <b>${esc(dateStr)}</b> · 共 <b>${totalCount}</b> 条 · 点击卡片查看详情 · 来源 Bloomberg / Reuters（via Google News）</div>
  </header>
  ${briefHtml}
  ${signalHtml}
  ${statusHtml}
  ${groupsHtml || '<div class="group"><p style="padding:16px 2px;color:#98a1ab;">暂无新闻内容</p></div>'}
  <footer class="footer">由 RSSHub 每日新闻系统自动生成 · 文章版权归原作者所有</footer>
</div>

<div class="modal-mask" id="modal-mask">
  <div class="modal" id="modal-box" role="dialog" aria-modal="true"></div>
</div>

<script id="digest-data" type="application/json">${dataJson}</script>
<script>${MODAL_JS}</script>
</body>
</html>`;
}

// ---------- 输出 ----------
const html = renderPage();
let outputPath = outputOverride;
if (!outputPath) {
    let dateStr;
    if (generatedAt) {
        const p = n => String(n).padStart(2, '0');
        dateStr = `${generatedAt.getFullYear()}-${p(generatedAt.getMonth() + 1)}-${p(generatedAt.getDate())}`;
    } else {
        dateStr = new Date().toISOString().slice(0, 10);
    }
    outputPath = join(__dirname, 'digests', `daily-digest-${dateStr}.html`);
}
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, html, 'utf-8');

console.log('HTML 摘要已生成:', outputPath);
console.log(`共 ${totalCount} 条 | 未翻译 ${untranslatedCount} 条${dayBrief ? ' | 含今日速览' : ''}${statusLines.length ? ` | ${statusLines.length} 条数据状态警告` : ''}`);
