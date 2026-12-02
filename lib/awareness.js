// SPDX-License-Identifier: BSD-3-Clause
// Copyright (C) 2026 任世燎
// 时间器官 · 时间感知 API —— 三口：时序标注 / 时机判断 / 定时基准
// 判据：①时序标注带 seq/gap/时段（机器算） ②时机判断静默/间隔二道闸有理由 ③定时基准定点/间隔/每周算得出下一次（本地时刻）
'use strict';
const { isMachineTs } = require('./clock.js');
const { formatLocalIso } = require('./local-time.js');

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function pad(n) { return String(n).padStart(2, '0'); }
/** HH:MM 严格解析：形与时/分边界都过（0-23 时、0-59 分）才返回分钟数，否则 null——禁 Date 溢出归一化偷改语义 */
function parseHHMM(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s == null ? '' : s));
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}
function hhmmToMin(s) {
  const v = parseHHMM(s);
  if (v === null) throw new Error(`时刻非法（须 HH:MM，0-23 时/0-59 分）——自纠：例如 "08:30"`);
  return v;
}
/** 本地时刻（date -Iseconds 口径） */
function toLocalIso(ms) {
  return formatLocalIso(ms);
}

function localOccurrence(fromMs, target, dayDelta) {
  const base = new Date(fromMs);
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + dayDelta, Math.floor(target / 60), target % 60, 0, 0);
}

function inspectOccurrence(ms, at) {
  const [requestedHour, requestedMinute] = at.split(':').map(Number);
  const actual = new Date(ms);
  const effective = `${pad(actual.getHours())}:${pad(actual.getMinutes())}`;
  const effectiveIso = toLocalIso(ms);
  if (actual.getHours() !== requestedHour || actual.getMinutes() !== requestedMinute) {
    return {
      status: 'nonexistent',
      requested_at: at,
      effective_at: effective,
      effective_iso: effectiveIso,
    };
  }
  const alternateMs = ms + 3600000;
  const alternate = new Date(alternateMs);
  const isAmbiguous = alternate.getHours() === requestedHour
    && alternate.getMinutes() === requestedMinute
    && alternate.getTimezoneOffset() !== actual.getTimezoneOffset();
  if (isAmbiguous) {
    return {
      status: 'ambiguous',
      requested_at: at,
      effective_at: effective,
      effective_iso: effectiveIso,
      alternate_iso: toLocalIso(alternateMs),
    };
  }
  return {
    status: 'normal',
    requested_at: at,
    effective_at: effective,
    effective_iso: effectiveIso,
  };
}

function occurrenceNote(baseNote, occurrence) {
  if (occurrence.status === 'nonexistent') {
    return `${baseNote}；${occurrence.effective_iso.slice(0, 10)} 本地缺口，实际生效 ${occurrence.effective_at}（${occurrence.effective_iso.slice(-6)}）`;
  }
  if (occurrence.status === 'ambiguous') {
    return `${baseNote}；${occurrence.effective_iso.slice(0, 10)} 有 2 个同名时刻，本回执取 ${occurrence.effective_at}（${occurrence.effective_iso.slice(-6)}）`;
  }
  return baseNote;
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
  let corrupt = 0;
  if (ledger) {
    const state = ledger.query({ session: event.session, limit: 1, order: 'desc' });
    const last = state.rows[0];
    corrupt = state.corrupt;
    const lastSeq = last && last.seq != null ? last.seq : null;
    if (lastSeq != null && (!Number.isSafeInteger(lastSeq) || lastSeq < 0)) {
      throw new Error('ledger seq 非法——自纠：已有行 seq 须为非负安全整数');
    }
    seq = (typeof ledger.maxSeq === 'function' ? ledger.maxSeq() : ledger.count()) + 1;
    if (last) prevTs = last.ts;
  } else {
    const key = event.session || '_';
    seq = (seqCounters.get(key) || 0) + 1;
    seqCounters.set(key, seq);
  }
  if (prevTs && isMachineTs(prevTs)) gap_s = Number(((nowMs - Date.parse(prevTs)) / 1000).toFixed(3));
  const ts = toLocalIso(nowMs);
  return {
    seq,
    ts,
    ts_epoch_ms: Date.parse(ts),
    tz: ts.slice(-6),
    time_basis: 'local_rfc3339',
    weekday: WEEKDAYS[d.getDay()],
    tod, hour,
    gap_s,
    corrupt,
  };
}

/**
 * 时机判断：该不该现在动手（静默时段 + 最小间隔二道闸）
 * @param {object} opts {lastAt?, minIntervalS=0, quietHours=['22:00','07:00']|null, nowMs?}
 * @returns {act:boolean, reason:string, checked:{quiet, interval}}
 */
function shouldAct({ lastAt, minIntervalS = 0, quietHours = null, nowMs = Date.now() } = {}) {
  const checked = { quiet: true, interval: true };
  // min_interval_s 只收非负有限数（NaN/负数/非数=输入错，拒绝放行不静默跳过）
  const mi = Number(minIntervalS == null ? 0 : minIntervalS);
  if (!Number.isFinite(mi) || mi < 0) {
    throw new Error('min_interval_s 须为非负有限数——自纠：{"min_interval_s":60}');
  }
  // 静默闸容器形（2026-12-02 修件三批·②N-10）：形错=报错拒放行，不许静默关闸
  //（旧码只认 length===2，['22:00']/三元组整体绕过静默闸且不报契约错）
  if (quietHours != null) {
    if (!Array.isArray(quietHours) || quietHours.length !== 2) {
      throw new Error('quiet_hours 须为 ["HH:MM","HH:MM"] 二元组——自纠：{"quiet_hours":["22:00","07:00"]}');
    }
    const [a, b] = quietHours.map(hhmmToMin); // 时刻非法即抛（fail loudly），不带病放行
    const cur = new Date(nowMs).getHours() * 60 + new Date(nowMs).getMinutes();
    // 跨零点静默（22:00-07:00）也认
    const inQuiet = a <= b ? (cur >= a && cur <= b) : (cur >= a || cur <= b);
    if (inQuiet) {
      checked.quiet = false;
      return { act: false, reason: `静默时段 ${quietHours[0]}-${quietHours[1]} 内=当没发生`, checked };
    }
  }
  if (lastAt != null && lastAt !== '') {
    const t = Date.parse(lastAt);
    if (Number.isNaN(t)) {
      // 坏时间戳=输入错，整体拒绝——禁「坏值悄悄关掉限频闸」放大成重复动作
      throw new Error('last_at 非法 RFC3339，限频闸拒绝放行——自纠：如 last_at:"2026-12-02T21:00:00+08:00"');
    }
    if (mi > 0) {
      const gap = (nowMs - t) / 1000;
      if (gap < mi) {
        checked.interval = false;
        return { act: false, reason: `距上次 ${gap.toFixed(1)}s < 最小间隔 ${mi}s=当没发生`, checked };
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
    const target = parseHHMM(at);
    if (target === null) {
      return { ok: false, note: '定点须给 at="HH:MM"（0-23 时/0-59 分）——自纠：例如 at:"08:30"' };
    }
    let cand = localOccurrence(fromMs, target, 0);
    if (cand.getTime() <= fromMs) cand = localOccurrence(fromMs, target, 1);
    const occurrence = inspectOccurrence(cand.getTime(), at);
    return {
      ok: true,
      type,
      next: cand.getTime(),
      next_iso: occurrence.effective_iso,
      requested_at: at,
      effective_at: occurrence.effective_at,
      dst: occurrence,
      note: occurrenceNote(`每日 ${at}（本地时刻）`, occurrence),
    };
  }
  if (type === '间隔') {
    const every = Number(everyS);
    if (!Number.isFinite(every) || every <= 0) {
      return { ok: false, note: '间隔须给 everyS>0（秒）——自纠：例如 everyS:3600' };
    }
    const everyMs = every * 1000;
    if (!Number.isSafeInteger(everyMs)) {
      return { ok: false, note: '间隔乘法溢出或超出安全毫秒域——自纠：everyS 须为可安全换算的正有限数' };
    }
    const anchor = anchorMs == null ? fromMs : Number(anchorMs);
    if (!Number.isFinite(anchor) || !Number.isSafeInteger(anchor)) {
      return { ok: false, note: '间隔 anchorMs 非法——自纠：传有限 epoch 毫秒整数' };
    }
    const k = Math.floor((fromMs - anchor) / (every * 1000)) + 1;
    const next = anchor + k * everyMs;
    if (!Number.isFinite(next) || !Number.isSafeInteger(next)) {
      return { ok: false, note: '间隔 next 乘法溢出或超出安全毫秒域——自纠：everyS 须为可安全换算的正有限数' };
    }
    return { ok: true, type, next, next_iso: toLocalIso(next), note: `每 ${every}s 一次` };
  }
  if (type === '每周') {
    const dd = Number(dow);
    const target = parseHHMM(at);
    if (target === null || !Number.isInteger(dd) || dd < 0 || dd > 6) {
      return { ok: false, note: '每周须给 at="HH:MM"（0-23 时/0-59 分）与 dow:0-6（0=周日）——自纠：例如 at:"09:00", dow:1' };
    }
    const base = new Date(fromMs);
    const sameDay = localOccurrence(fromMs, target, 0);
    let delta = (dd - base.getDay() + 7) % 7;
    if (delta === 0 && sameDay.getTime() <= fromMs) delta = 7;
    const cand = localOccurrence(fromMs, target, delta);
    const occurrence = inspectOccurrence(cand.getTime(), at);
    return {
      ok: true,
      type,
      next: cand.getTime(),
      next_iso: occurrence.effective_iso,
      requested_at: at,
      effective_at: occurrence.effective_at,
      dst: occurrence,
      note: occurrenceNote(`每${WEEKDAYS[dd]} ${at}`, occurrence),
    };
  }
  return { ok: false, note: 'type 须为 定点/间隔/每周——自纠：三选一' };
}

module.exports = { annotate, shouldAct, nextRun, toLocalIso, WEEKDAYS };
