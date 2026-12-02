// SPDX-License-Identifier: BSD-3-Clause
// Copyright (C) 2026 任世燎
// 时间器官 · 半衰期 —— 事件/记忆的时效代谢：w = 0.5^(age/halfLife)
// 输入：年龄＋半衰期 → 输出：权重/衰减值/代谢候选 → 判据：age=halfLife 时 w=0.5（已知值断言）
'use strict';
const { normalizePositiveInteger } = require('./limits.js');

/** 时效权重：ageSeconds 后还剩多少（0..1）。halfLife<=0 拒算（fail loudly） */
function weight(ageSeconds, halfLifeSeconds) {
  const age = Number(ageSeconds);
  const hl = Number(halfLifeSeconds);
  if (!Number.isFinite(age) || age < 0) throw new Error('halflife.weight: ageSeconds 须为非负数——自纠：传秒数（数字），别传时间戳');
  if (!Number.isFinite(hl) || hl <= 0) throw new Error('halflife.weight: halfLifeSeconds 须>0——自纠：半衰期用秒，比如 86400=一天');
  return 0.5 ** (age / hl);
}

/** 值按半衰期衰减：decay(100, 86400, 86400) === 50 */
function decay(value, ageSeconds, halfLifeSeconds) {
  return Number(value) * weight(ageSeconds, halfLifeSeconds);
}

/** 由时间戳算年龄（秒）。now 可注入（测试用），默认 OS 机钟 */
function ageOf(ts, nowMs = Date.now()) {
  const t = Date.parse(ts);
  if (Number.isNaN(t)) throw new Error('halflife.ageOf: ts 不可解析——自纠：传 RFC3339 字符串（机钟格式）');
  return (nowMs - t) / 1000;
}

/**
 * 代谢候选：权重低于 threshold 的条目（贴卡=记忆，忘掉=删的候选清单）
 * @param {Array<{ts:string}|{age_s:number}>} entries
 * @returns [{entry, age_s, weight}] 按权重升序（最该忘的在前）
 */
function pruneCandidates(entries, { halfLifeSeconds, threshold = 0.05, nowMs = Date.now(), limit = 50 } = {}) {
  const normalizedLimit = normalizePositiveInteger(limit, 50, 'halflife.pruneCandidates limit');
  const out = [];
  for (const e of entries || []) {
    const age = e.age_s != null ? Number(e.age_s) : ageOf(e.ts, nowMs);
    const w = weight(age, halfLifeSeconds);
    if (w < threshold) out.push({ entry: e, age_s: Number(age.toFixed(1)), weight: Number(w.toFixed(6)) });
  }
  out.sort((a, b) => a.weight - b.weight);
  return out.slice(0, normalizedLimit);
}

/** 新鲜度排序：权重高（新）在前 */
function freshnessRank(entries, { halfLifeSeconds, nowMs = Date.now() } = {}) {
  return (entries || [])
    .map((e) => {
      const age = e.age_s != null ? Number(e.age_s) : ageOf(e.ts, nowMs);
      return { entry: e, age_s: Number(age.toFixed(1)), weight: Number(weight(age, halfLifeSeconds).toFixed(6)) };
    })
    .sort((a, b) => b.weight - a.weight);
}

module.exports = { weight, decay, ageOf, pruneCandidates, freshnessRank };
