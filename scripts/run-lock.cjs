#!/usr/bin/env node
/* ============================================================================
   run-lock.cjs —— 每日财经摘要：整轮互斥锁

   为什么需要（2026-09-12 实测）：
     机器睡眠期间错过的定时任务，会在应用启动时被集中补跑。实测 MM-DD HH:MM:SS
     那一次，调度器在 57 毫秒内同时拉起 7 个迟到的任务。财经这条产线挂着一路
     主任务（11:15）+ 一路兜底（18:30），只要两路有重叠，就会同时抓取、同时
     翻译、同时写 news-data.json / digest-zh.json；飞书那两个同步脚本的判重
     都是「先查后写」，并发时会双双认为没写过 —— 结果是 Base 出重复记录、
     当天详情文档建两篇（孤儿）、主页插两个同日板块。

   用法（调用方开工前抢、收工时放）：
     node run-lock.cjs acquire news --date 2026-09-13 --pid 12345
     node run-lock.cjs release news --date 2026-09-13 --pid 12345
     node run-lock.cjs status  news --date 2026-09-13

   退出码：
     acquire  0 = 抢到，可以开工   1 = 已被别人占，直接收工，什么也别做
     release  0 = 正常放锁         3 = 锁已易主或另有活人持有，只警告不删
     status   恒为 0

   锁文件：<--dir 或本脚本目录>/.locks/<锁名>-<日期>.lock
   默认 TTL 90 分钟；超过 TTL 或持有进程已消失（崩了没放成）都算可接管的残留锁 ——
   避免一条死锁把后面所有补跑任务全挡在门外（算卦那边 2026-09-13 实际踩过）。
   ============================================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const TTL_DEFAULT_MIN = 90;
const argv = process.argv.slice(2);
const cmd = argv[0];
const name = argv[1] && !argv[1].startsWith('--') ? argv[1] : '';

function flag(key, def) {
  const i = argv.indexOf('--' + key);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def;
}
function pad(n) { return String(n).padStart(2, '0'); }
function localDate(d) {
  const t = d || new Date();
  return t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate());
}

const date = flag('date', localDate());
const ttl = parseInt(flag('ttl', String(TTL_DEFAULT_MIN)), 10);
const force = argv.includes('--force');
/* 两种调用场景，判定方式不同：
     A. 脚本内调用（PowerShell / 同一个 shell）：传 --pid <固定 pid>，pid 可靠，
        进程一死就能识别成残留锁并自动接管。
     B. 会话内跨步骤调用（定时任务里 Agent 分几步跑）：每一步都是新起的 shell，
        pid 每次都变、还立刻就没了 —— 这时候绝不能靠 pid 判死活，否则锁会被
        误判成残留而被自动接管，等于没锁。所以不传 --pid 时只按 TTL 判定。 */
const pidArg = flag('pid', '');
const pid = pidArg ? parseInt(pidArg, 10) : 0;
const dir = path.join(flag('dir', __dirname), '.locks');
const lock = path.join(dir, name + '-' + date + '.lock');

if (!cmd || !name) {
  console.error('用法：node run-lock.cjs acquire|release|status <锁名> [--date YYYY-MM-DD] [--pid N] [--ttl 分钟] [--force] [--dir 目录]');
  process.exit(2);
}
fs.mkdirSync(dir, { recursive: true });

function readLock() {
  try { return JSON.parse(fs.readFileSync(lock, 'utf8')); } catch (e) { return null; }
}
function ageMin(info) { return (Date.now() - new Date(info.at).getTime()) / 60000; }
function localStamp(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}
function desc(info) {
  const who = info.pid > 0 ? ('pid ' + info.pid + ' @ ' + info.host) : ('未登记 pid @ ' + info.host);
  return who + '，开始于 ' + localStamp(info.at) + '（' + ageMin(info).toFixed(0) + ' 分钟前）';
}
function pidAlive(p) {
  try { process.kill(p, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
/* 只有登记过 pid 的锁才做孤儿判定 —— 没登记 pid 的多半是会话场景，只认 TTL */
function isOrphan(info) {
  return !!(info && info.pid > 0 && info.host === os.hostname() && !pidAlive(info.pid));
}
function isStale(info) { return ageMin(info) > ttl; }
/* 原子创建：'wx' = O_CREAT|O_EXCL。抢不到说明别人刚好创建了，直接放弃，绝不覆盖。 */
function createExclusive(info) {
  try {
    const fd = fs.openSync(lock, 'wx');
    fs.writeSync(fd, JSON.stringify(info, null, 2));
    fs.closeSync(fd);
    return true;
  } catch (e) {
    if (e.code === 'EEXIST') return false;
    throw e;
  }
}

if (cmd === 'status') {
  const info = readLock();
  if (!info) { console.log(name + ' ' + date + '：没有锁，随时可以开工'); process.exit(0); }
  const tags = [];
  if (isStale(info)) tags.push('已超 TTL ' + ttl + ' 分钟，视为死锁');
  if (isOrphan(info)) tags.push('残留锁：持有进程已不存在');
  console.log(name + ' ' + date + '：被占用 —— ' + desc(info) + (tags.length ? '【' + tags.join('；') + '】' : ''));
  console.log('（acquire 会自动接管残留/超时的锁，无需手动删）');
  process.exit(0);
}

if (cmd === 'acquire') {
  const info = readLock();
  if (info) {
    const orphan = isOrphan(info);
    const over = isStale(info);
    if (!orphan && !over && !force) {
      console.log('LOCKED ' + name + ' ' + date + ' 已有一路在跑：' + desc(info));
      console.log('本路直接收工 —— 不要抓取、不要翻译、不要渲染、不要同步飞书，避免互相覆盖。');
      process.exit(1);
    }
    if (orphan) console.log('发现残留锁（pid ' + info.pid + ' 已不存在）→ 自动接管');
    else if (over) console.log('覆盖超时锁：' + desc(info));
    else console.log('--force 覆盖锁：' + desc(info));
    try { fs.unlinkSync(lock); } catch (e) { /* 已被别人接管，下面 createExclusive 会再判一次 */ }
  }
  const mine = { pid, host: os.hostname(), at: new Date().toISOString(), name, date };
  if (!createExclusive(mine)) {
    const now = readLock();
    console.log('LOCKED 竞态：另一路刚抢到了 ' + name + ' ' + date + (now ? '（' + desc(now) + '）' : ''));
    process.exit(1);
  }
  console.log('OK 已抢到 ' + name + ' ' + date + ' 的锁 -> ' + lock);
  process.exit(0);
}

if (cmd === 'release') {
  const info = readLock();
  if (!info) { console.log('本来就没有锁，无需释放'); process.exit(0); }
  if (pidArg) {
    /* 显式声明了身份：必须完全对得上才放，避免把别人强抢后的锁误删 */
    if (info.pid !== pid || info.host !== os.hostname()) {
      console.log('WARN 锁不属于本路，不释放：当前持有者 ' + desc(info) + '，本路 pid ' + pid);
      if (info.pid === 0) console.log('（这把锁 acquire 时没登记 pid，请不带 --pid 释放）');
      process.exit(3);
    }
  }
  /* 没声明身份 = 会话场景（跨步骤调用无法保持同一个 pid），按调用方声明释放 */
  fs.unlinkSync(lock);
  console.log('OK 已放锁 ' + name + ' ' + date + '（持有 ' + ageMin(info).toFixed(1) + ' 分钟）');
  process.exit(0);
}

console.error('未知命令：' + cmd);
process.exit(2);
