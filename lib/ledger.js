// SPDX-License-Identifier: BSD-3-Clause
// Copyright (C) 2026 任世燎
// 时间器官 · 时序账 —— 事件按机器时序落账（JSONL，一天一册），上翻可查
// 输入：事件（任意字段）→ 输出：落账行（ts/seq 机器注入）→ 判据：①ts 全机器注入 ②event_id 幂等重发不新增行 ③查询可按 tag/时段过滤
'use strict';
const fs = require('fs');
const path = require('path');
const { nowIso } = require('./clock.js');
const { normalizePositiveInteger } = require('./limits.js');

/**
 * 开一口时序账
 * @param {object} opts {dir: 账册目录, name: 账册名前缀, seqStart: 起始序号}
 */
function createLedger({ dir, name = '时序账', seqStart = 0 } = {}) {
  if (!dir) throw new Error('createLedger: 必须给 dir（账册目录）——自纠：传一个可写目录');
  const state = { seq: Number(seqStart) || 0, seqInited: false, bad: new Map() };

  function requireEventId(eventId, action) {
    if (typeof eventId !== 'string' || eventId.trim() === '') {
      throw new Error(`ledger.${action}: event_id 须为非空字符串——自纠：不带 event_id，或传 event_id:"真实键"`);
    }
    return eventId;
  }

  // seq 接续：新开账册口先看已有行的最大 seq（跨重启不重号；前提单写者——
  // 多进程并发写同一账册不保证不撞号，接号请走单写者或外加文件锁）
  function maxSeq() {
    let m = 0;
    for (const f of allFiles()) {
      for (const r of readRows(f)) {
        if (typeof r.seq === 'number' && r.seq > m) m = r.seq;
      }
    }
    return m;
  }

  function fileAt(tsIso) {
    const d = new Date(tsIso || Date.now());
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    return path.join(dir, `${name}-${ymd}.jsonl`);
  }

  function allFiles() {
    try {
      return fs.readdirSync(dir)
        .filter((f) => f.startsWith(name + '-') && f.endsWith('.jsonl'))
        .sort()
        .map((f) => path.join(dir, f));
    } catch (e) {
      // 文件级读障（2026-12-02 修件三批·②N-07）：只有「目录不存在」可当空账；
      // 权限/IO 故障一律 fail loud——读失降级空册会接号回零撞号、坏账闸自盲
      if (e && e.code === 'ENOENT') return [];
      throw new Error(`时序账目录读取失败（${dir}）：${e.code || e.message}——自纠：修复文件系统故障后重试，禁当空账续写`);
    }
  }

  function readRows(file) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
      // 同上：ENOENT 当缺册，其余读障 fail loud（禁降级空册）
      if (e && e.code === 'ENOENT') return [];
      throw new Error(`时序账册读取失败（${path.basename(file)}）：${e.code || e.message}——自纠：修复后重试，禁降级空册（防接号撞号）`);
    }
    const rows = [];
    let bad = 0;
    for (const l of text.split('\n').filter(Boolean)) {
      try { rows.push(JSON.parse(l)); } catch (e) { bad += 1; } // 坏行计数留痕，不静默丢
    }
    if (bad) state.bad.set(file, bad); else state.bad.delete(file);
    return rows;
  }

  // 坏账体检：坏行存在＝只读故障态（计数/接号/查询都要如实报，写口拒绝继续）
  function scanBad() {
    const files = allFiles();
    const seen = new Set(files);
    for (const file of state.bad.keys()) {
      if (!seen.has(file)) state.bad.delete(file);
    }
    for (const f of files) readRows(f);
    let n = 0;
    for (const v of state.bad.values()) n += v;
    return n;
  }

  /**
   * 落一行（ts/seq 机器注入，禁手编）。带 event_id 时幂等：同 event_id 重发不新增行。
   * @returns {row, idempotent}
   */
  function append(event = {}) {
    // 凡 ts/seq 键在场一律拒收（含 null/undefined 值——空值覆盖也算手编）
    if ('ts' in event) throw new Error('ledger.append: ts 由机钟注入，不收外部 ts 键（含 null 值）——自纠：把 ts 字段去掉');
    if ('seq' in event) throw new Error('ledger.append: seq 由账册编号，不收外部 seq 键（含 null 值）——自纠：把 seq 字段去掉');
    const hasEventId = 'event_id' in event;
    const eventId = hasEventId ? requireEventId(event.event_id, 'append') : null;
    const bad = scanBad();
    if (bad > 0) throw new Error(`账册有 ${bad} 行坏账（只读故障态）：拒绝写入，防坏行掩盖后接号重复——自纠：先修复/隔离坏行再写`);
    const ts = nowIso();
    // 幂等口：同 event_id 重发不新增行（幂等键口径）
    if (hasEventId) {
      const hit = query({ event_id: eventId, limit: 1 });
      if (hit.rows.length) return { row: hit.rows[0], idempotent: true };
    }
    if (!state.seqInited) { state.seq = Math.max(state.seq, maxSeq()); state.seqInited = true; }
    const nextSeq = state.seq + 1;
    const row = { ...event, ts, seq: nextSeq, tz: 'UTC', ts_epoch_ms: Date.parse(ts) };
    const file = fileAt(ts);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(file, JSON.stringify(row) + '\n');
    state.seq = nextSeq;
    return { row, idempotent: false };
  }

  /**
   * 查账：按 tag/session/event_id/时段过滤（from/to 一律 Date.parse 归一 epoch 比较，
   * Z 形与 +08:00 形同瞬同判；count=命中的总数，rows 才受 limit 截断）
   * @param {object} q {tag, session, event_id, from, to, limit=50, order='desc'}
   */
  function query(q = {}) {
    const { tag, session, event_id, from, to, limit = 50, order = 'desc' } = q;
    const hasEventId = Object.prototype.hasOwnProperty.call(q, 'event_id');
    if (hasEventId) requireEventId(event_id, 'query');
    const normalizedLimit = normalizePositiveInteger(limit, 50, 'ledger.query limit');
    const fromMs = from != null && from !== '' ? Date.parse(from) : null;
    const toMs = to != null && to !== '' ? Date.parse(to) : null;
    if (fromMs !== null && Number.isNaN(fromMs)) throw new Error('ledger.query: from 非法 RFC3339——自纠：如 from:"2026-12-02T00:00:00+08:00"');
    if (toMs !== null && Number.isNaN(toMs)) throw new Error('ledger.query: to 非法 RFC3339——自纠：如 to:"2026-12-03T00:00:00+08:00"');
    const rows = [];
    let matched = 0;
    const files = order === 'asc' ? allFiles() : allFiles().reverse();
    for (const f of files) {
      let rs = readRows(f);
      if (order === 'desc') rs = rs.reverse();
      for (const r of rs) {
        if (tag && r.tag !== tag) continue;
        if (session && r.session !== session) continue;
        if (hasEventId && r.event_id !== event_id) continue;
        const rMs = Date.parse(r.ts);
        if (fromMs !== null && !(rMs >= fromMs)) continue;
        if (toMs !== null && !(rMs <= toMs)) continue;
        matched += 1;
        if (rows.length < normalizedLimit) rows.push(r);
      }
    }
    return { rows, count: matched, corrupt: scanBad() };
  }

  function count() {
    return allFiles().reduce((s, f) => s + readRows(f).length, 0);
  }

  return { append, query, count, maxSeq, fileAt, allFiles, name, dir };
}

module.exports = { createLedger };
