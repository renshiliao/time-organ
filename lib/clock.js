// SPDX-License-Identifier: BSD-3-Clause
// Copyright (C) 2026 任世燎
// 时间器官 · 机钟读取 —— 一切 ts 机械注入，禁手编（手编=红线事故）
// 输入：无（读 OS 机钟） → 输出：RFC3339 ts / date 口对账 → 判据：JS 机钟与 `date -Iseconds` 口对账 |Δ|≤1.5s
// 零依赖，Node ≥ 16。时间一律读 OS 机钟，任何函数不接受外部传入“当前时间”。
'use strict';
const { execSync } = require('child_process');

/** UTC RFC3339（机器注入，零手编） */
function nowIso() {
  return new Date().toISOString();
}

/** 本地时刻 RFC3339 带时区偏移（与 `date -Iseconds` 同款口径） */
function nowLocalIso(d = new Date()) {
  const off = -d.getTimezoneOffset(); // 分钟，东区为正
  const sign = off >= 0 ? '+' : '-';
  const pad = (n) => String(Math.abs(n)).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

/** OS 机钟 date 取时口（对账基准，拿不到如实报 null，禁编） */
function nowDateCli() {
  try {
    return execSync('date -Iseconds', { encoding: 'utf8', timeout: 3000 }).trim();
  } catch (e) {
    return null;
  }
}

/** ts 是否机器格式（RFC3339 可解析） */
function isMachineTs(ts) {
  return typeof ts === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(ts) && !Number.isNaN(Date.parse(ts));
}

/**
 * 机钟对账：JS 机钟 vs OS date 口
 * @returns {ok, js, cli, delta_s, tolerance_s} 拿不到 date 口 → ok:false + reason（如实，不编数）
 */
function crossCheck(toleranceS = 1.5) {
  const js = nowLocalIso();
  const cli = nowDateCli();
  if (!cli) return { ok: false, reason: 'date 口不可用（无 OS shell）', js, cli: null, delta_s: null, tolerance_s: toleranceS };
  const delta = (Date.parse(cli) - Date.parse(js)) / 1000;
  return {
    ok: Math.abs(delta) <= toleranceS,
    js, cli,
    delta_s: Number(delta.toFixed(3)),
    tolerance_s: toleranceS,
  };
}

module.exports = { nowIso, nowLocalIso, nowDateCli, isMachineTs, crossCheck };
