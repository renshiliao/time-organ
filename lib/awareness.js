// SPDX-License-Identifier: BSD-3-Clause
// Copyright (C) 2026 任世燎
// 时间器官 · 时间感知 API —— 三口：时序标注 / 时机判断 / 定时基准
// 判据：①时序标注带 seq/gap/时段（机器算） ②时机判断静默/间隔二道闸有理由 ③定时基准定点/间隔/每周算得出下一次（本地时刻）
'use strict';
const { nowLocalIso, isMachineTs } = require('./clock.js');

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function pad(n) { return String(n).padStart(2, '0'); }
function hhmmToMin(s) {
  const [h, m] = String(s).split(':').map(Number);
  return h * 60 + (m || 0);
}
/** 本地时刻（date -Iseconds 口径） */
function toLocalIso(ms) {
  return nowLocalIso(new Date(ms));
}

/**
 * 时序标注：给事件盖机器时序戳——序号/时刻/星期/时段/与上一事件的间隔
 * @param {object} event {text?, session?}
 * @param {object} opts {ledger?, lastTs?} 给 ledger 则 seq/gap 从账里接续；否则本进程自计
 */
const seqCounters = new Map(); // session → seq（无账本时的进程内序号）
function annotate(event = {}, { ledger, lastTs } = {}) {
  const nowMs = Date.now();
  const d = new Date(nowMs);
  const hour = d.getHours();
  const tod = hour < 5 ? '深夜' : hour < 11 ? '上午' : hour < 14 ? '中午' : hour < 18 ? '下午' : hour < 23 ? '晚上' : '深夜';
  let seq;
  let gap_s = null;
  let prevTs = lastTs || null;
  if (ledger) {
    const last = ledger.query({ session: event.session, limit: 1, order: 'desc' }).rows[0];
    seq = (last && last.seq ? last.seq : ledger.count()) + 1;
    if (last) prevTs = last.ts;
  } else {
    const key = event.session || '_';
    seq = (seqCounters.get(key) || 0) + 1;
    seqCounters.set(key, seq);
  }
  if (prevTs && isMachineTs(prevTs)) gap_s = Number(((nowMs - Date.parse(prevTs)) / 1000).toFixed(3));
  return {
    seq,
    ts: toLocalIso(nowMs),
    weekday: WEEKDAYS[d.getDay()],
    tod, hour,
    gap_s,
  };
}

/**
 * 时机判断：该不该现在动手（静默时段 + 最小间隔二道闸）
 * @param {object} opts {lastAt?, minIntervalS=0, quietHours=['22:00','07:00']|null, nowMs?}
 * @returns {act:boolean, reason:string, checked:{quiet, interval}}
 */
function shouldAct({ lastAt, minIntervalS = 0, quietHours = null, nowMs = Date.now() } = {}) {
  const checked = { quiet: true, interval: true };
  if (quietHours && quietHours.length === 2) {
    const [a, b] = quietHours.map(hhmmToMin);
    const cur = new Date(nowMs).getHours() * 60 + new Date(nowMs).getMinutes();
    // 跨零点静默（22:00-07:00）也认
    const inQuiet = a <= b ? (cur >= a && cur <= b) : (cur >= a || cur <= b);
    if (inQuiet) {
      checked.quiet = false;
      return { act: false, reason: `静默时段 ${quietHours[0]}-${quietHours[1]} 内=当没发生`, checked };
    }
  }
  if (lastAt && minIntervalS > 0) {
    const t = Date.parse(lastAt);
    if (!Number.isNaN(t)) {
      const gap = (nowMs - t) / 1000;
      if (gap < minIntervalS) {
        checked.interval = false;
        return { act: false, reason: `距上次 ${gap.toFixed(1)}s < 最小间隔 ${minIntervalS}s=当没发生`, checked };
      }
    }
  }
  return { act: true, reason: '时机到', checked };
}

/**
 * 定时基准：算下一次该动的时刻（本地时刻）
 * @param {object} spec {type:'定点'|'间隔'|'每周', at:'HH:MM', everyS, dow:0-6(0=周日), anchorMs?}
 * @param {number} fromMs 从哪一刻起算（默认现在）
 * @returns {ok, type, next, next_iso, note}
 */
function nextRun(spec = {}, fromMs = Date.now()) {
  const { type, at, everyS, dow, anchorMs } = spec;
  if (type === '定点') {
    if (!/^\d{1,2}:\d{2}$/.test(String(at || ''))) {
      return { ok: false, note: '定点须给 at="HH:MM"——自纠：例如 at:"08:30"' };
    }
    const target = hhmmToMin(at);
    const d = new Date(fromMs);
    const cand = new Date(fromMs);
    cand.setHours(Math.floor(target / 60), target % 60, 0, 0);
    if (cand.getTime() <= fromMs) cand.setDate(cand.getDate() + 1);
    return { ok: true, type, next: cand.getTime(), next_iso: toLocalIso(cand.getTime()), note: `每日 ${at}（本地时刻）` };
  }
  if (type === '间隔') {
    const every = Number(everyS);
    if (!Number.isFinite(every) || every <= 0) {
      return { ok: false, note: '间隔须给 everyS>0（秒）——自纠：例如 everyS:3600' };
    }
    const anchor = Number(anchorMs) || fromMs;
    const k = Math.floor((fromMs - anchor) / (every * 1000)) + 1;
    const next = anchor + k * every * 1000;
    return { ok: true, type, next, next_iso: toLocalIso(next), note: `每 ${every}s 一次` };
  }
  if (type === '每周') {
    const dd = Number(dow);
    if (!/^\d{1,2}:\d{2}$/.test(String(at || '')) || !Number.isInteger(dd) || dd < 0 || dd > 6) {
      return { ok: false, note: '每周须给 at="HH:MM" 与 dow:0-6（0=周日）——自纠：例如 at:"09:00", dow:1' };
    }
    const target = hhmmToMin(at);
    const cand = new Date(fromMs);
    cand.setHours(Math.floor(target / 60), target % 60, 0, 0);
    let delta = (dd - cand.getDay() + 7) % 7;
    if (delta === 0 && cand.getTime() <= fromMs) delta = 7;
    cand.setDate(cand.getDate() + delta);
    return { ok: true, type, next: cand.getTime(), next_iso: toLocalIso(cand.getTime()), note: `每${WEEKDAYS[dd]} ${at}` };
  }
  return { ok: false, note: 'type 须为 定点/间隔/每周——自纠：三选一' };
}

module.exports = { annotate, shouldAct, nextRun, toLocalIso, WEEKDAYS };
