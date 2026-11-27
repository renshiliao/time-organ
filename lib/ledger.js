// SPDX-License-Identifier: BSD-3-Clause
// Copyright (C) 2026 任世燎
// 时间器官 · 时序账 —— 事件按机器时序落账（JSONL，一天一册），上翻可查
// 输入：事件（任意字段）→ 输出：落账行（ts/seq 机器注入）→ 判据：①ts 全机器注入 ②event_id 幂等重发不新增行 ③查询可按 tag/时段过滤
'use strict';
const fs = require('fs');
const path = require('path');
const { nowIso } = require('./clock.js');

/**
 * 开一口时序账
 * @param {object} opts {dir: 账册目录, name: 账册名前缀, seqStart: 起始序号}
 */
function createLedger({ dir, name = '时序账', seqStart = 0 } = {}) {
  if (!dir) throw new Error('createLedger: 必须给 dir（账册目录）——自纠：传一个可写目录');
  const state = { seq: Number(seqStart) || 0, seqInited: false };

  // seq 接续：新开账册口先看已有行的最大 seq（跨进程/跨重启不重号）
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
      return [];
    }
  }

  function readRows(file) {
    try {
      return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => {
        try { return JSON.parse(l); } catch (e) { return null; }
      }).filter(Boolean);
    } catch (e) {
      return [];
    }
  }

  /**
   * 落一行（ts/seq 机器注入，禁手编）。带 event_id 时幂等：同 event_id 重发不新增行。
   * @returns {row, idempotent}
   */
  function append(event = {}) {
    if (event.ts != null) throw new Error('ledger.append: ts 由机钟注入，不收外部 ts——自纠：把 ts 字段去掉');
    if (event.seq != null) throw new Error('ledger.append: seq 由账册编号，不收外部 seq——自纠：把 seq 字段去掉');
    const ts = nowIso();
    // 幂等口：同 event_id 重发不新增行（幂等键口径）
    if (event.event_id) {
      const hit = query({ event_id: event.event_id, limit: 1 });
      if (hit.rows.length) return { row: hit.rows[0], idempotent: true };
    }
    if (!state.seqInited) { state.seq = Math.max(state.seq, maxSeq()); state.seqInited = true; }
    state.seq += 1;
    const row = { ts, seq: state.seq, ...event };
    const file = fileAt(ts);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(file, JSON.stringify(row) + '\n');
    return { row, idempotent: false };
  }

  /**
   * 查账：按 tag/session/event_id/时段过滤
   * @param {object} q {tag, session, event_id, from, to, limit=50, order='desc'}
   */
  function query({ tag, session, event_id, from, to, limit = 50, order = 'desc' } = {}) {
    const rows = [];
    const files = order === 'asc' ? allFiles() : allFiles().reverse();
    for (const f of files) {
      if (rows.length >= limit) break;
      let rs = readRows(f);
      if (order === 'desc') rs = rs.reverse();
      for (const r of rs) {
        if (rows.length >= limit) break;
        if (tag && r.tag !== tag) continue;
        if (session && r.session !== session) continue;
        if (event_id && r.event_id !== event_id) continue;
        if (from && r.ts < from) continue;
        if (to && r.ts > to) continue;
        rows.push(r);
      }
    }
    return { rows, count: rows.length };
  }

  function count() {
    return allFiles().reduce((s, f) => s + readRows(f).length, 0);
  }

  return { append, query, count, fileAt, allFiles, name, dir };
}

module.exports = { createLedger };
