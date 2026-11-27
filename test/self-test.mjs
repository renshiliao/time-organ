// SPDX-License-Identifier: BSD-3-Clause
// Copyright (C) 2026 任世燎
// 时间器官 · 自测台 —— 已知值断言 + MCP 真跑（stdio JSON-RPC 真握手真调用）
// 跑法：node test/self-test.mjs（全绿 exit 0，有红 exit 1）
import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const organ = require('../lib/organ.js');

let pass = 0, fail = 0;
function T(name, fn) {
  return Promise.resolve().then(fn).then(() => { pass += 1; console.log('[PASS]', name); })
    .catch((e) => { fail += 1; console.log('[FAIL]', name, '→', String(e.message || e).slice(0, 200)); });
}

const dir = mkdtempSync(join(tmpdir(), 'time-organ-test-'));

await T('机钟：ts 机器格式与 date 口对账', () => {
  const cross = organ.clock.crossCheck();
  assert.ok(organ.clock.isMachineTs(organ.clock.nowIso()));
  if (cross.js && cross.cli) assert.ok(Math.abs(cross.delta_s) <= 1.5, `Δ=${cross.delta_s}`);
});

await T('机钟：手编 ts 进账必拒（红线）', () => {
  const l = organ.createLedger({ dir });
  assert.throws(() => l.append({ ts: '2020-01-01T00:00:00Z' }), /机钟注入/);
});

await T('半衰期：已知值 age=halfLife → 0.5', () => {
  assert.equal(organ.halflife.weight(86400, 86400), 0.5);
  assert.equal(organ.halflife.weight(172800, 86400), 0.25);
  assert.equal(organ.halflife.decay(100, 172800, 86400), 25);
  assert.throws(() => organ.halflife.weight(1, 0), /halfLifeSeconds/);
});

await T('时序账：落账/查询/幂等重发行数不增', () => {
  const l = organ.createLedger({ dir });
  const a = l.append({ tag: 't', note: 'x' });
  assert.equal(a.row.seq, 1);
  assert.ok(organ.clock.isMachineTs(a.row.ts));
  const b = l.append({ event_id: 'idem-1', tag: 't' });
  const b2 = l.append({ event_id: 'idem-1', tag: 't' });
  assert.equal(b2.idempotent, true);
  assert.equal(b2.row.seq, b.row.seq);
  assert.equal(l.query({ tag: 't' }).count, 2);
});

await T('时序账：时段过滤 from/to', () => {
  const l = organ.createLedger({ dir });
  const r = l.query({ from: '2000-01-01T00:00:00Z', to: '2000-01-02T00:00:00Z' });
  assert.equal(r.count, 0);
});

await T('时间感知·时序标注：seq/gap/时段机器算', () => {
  const l = organ.createLedger({ dir });
  l.append({ session: 's1' });
  const an = organ.annotate({ session: 's1' }, { ledger: l });
  assert.ok(an.seq >= 2);
  assert.ok(an.gap_s != null && an.gap_s >= 0);
  assert.ok(['上午', '中午', '下午', '晚上', '深夜'].includes(an.tod));
  assert.ok(an.ts && organ.clock.isMachineTs(an.ts));
});

await T('时间感知·时机判断：静默与间隔二道闸', () => {
  const night = new Date('2026-11-27T23:30:00').getTime();
  const q = organ.shouldAct({ quietHours: ['22:00', '07:00'], nowMs: night });
  assert.equal(q.act, false);
  const iv = organ.shouldAct({ lastAt: new Date(night - 5000).toISOString(), minIntervalS: 60, nowMs: night });
  assert.equal(iv.act, false);
  const ok = organ.shouldAct({ nowMs: new Date('2026-11-27T10:00:00').getTime() });
  assert.equal(ok.act, true);
});

await T('时间感知·定时基准：定点/间隔/每周算下一次', () => {
  const from = new Date('2026-11-27T10:00:00').getTime();
  const a = organ.nextRun({ type: '定点', at: '08:30' }, from);
  assert.ok(a.ok && a.next > from);
  const b = organ.nextRun({ type: '间隔', everyS: 3600 }, from);
  assert.ok(b.ok && Math.abs(b.next - from - 3600000) < 2000);
  const c = organ.nextRun({ type: '每周', at: '09:00', dow: 1 }, from); // 2026-11-27 是周五
  assert.ok(c.ok && c.next > from);
  assert.equal(organ.nextRun({ type: '定点' }, from).ok, false); // 缺参数 fail loudly
});

// ── MCP 真跑：stdio JSON-RPC 真握手 → 发现 → 调用 ──
await T('MCP 真跑：initialize → tools/list → tools/call 三连', async () => {
  const child = spawn(process.execPath, [join(ROOT, 'server.js')], {
    env: { ...process.env, TIME_ORGAN_DIR: dir }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const replies = new Map();
  let buf = '';
  child.stdout.on('data', (b) => {
    buf += b.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const m = JSON.parse(line);
      if (m.id !== undefined) replies.set(m.id, m);
    }
  });
  const rpc = (method, params, id) => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  };
  const wait = (id, ms = 8000) => new Promise((res, rej) => {
    const t0 = Date.now();
    const tick = setInterval(() => {
      if (replies.has(id)) { clearInterval(tick); res(replies.get(id)); }
      else if (Date.now() - t0 > ms) { clearInterval(tick); rej(new Error('RPC 超时 id=' + id)); }
    }, 25);
  });

  rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'self-test', version: '0' } }, 1);
  const init = await wait(1);
  assert.equal(init.result.serverInfo.name, 'time-organ');

  rpc('tools/list', {}, 2);
  const list = await wait(2);
  assert.ok(list.result.tools.length >= 10, '工具数 ' + list.result.tools.length);

  rpc('tools/call', { name: 'clock_now', arguments: {} }, 3);
  const now = await wait(3);
  assert.equal(now.result.isError, false);
  assert.ok(now.result.structuredContent.cross_ok !== undefined);

  rpc('tools/call', { name: 'halflife_weight', arguments: { age_s: 86400, half_life_s: 86400 } }, 4);
  const w = await wait(4);
  assert.equal(w.result.structuredContent.weight, 0.5);

  rpc('tools/call', { name: 'ledger_append', arguments: { event: { tag: 'mcp', event_id: 'mcp-1' } } }, 5);
  const ap = await wait(5);
  assert.equal(ap.result.structuredContent.idempotent, false);

  rpc('tools/call', { name: 'ledger_append', arguments: { event: { tag: 'mcp', event_id: 'mcp-1' } } }, 6);
  const ap2 = await wait(6);
  assert.equal(ap2.result.structuredContent.idempotent, true, '幂等重发');

  rpc('tools/call', { name: 'time_next_run', arguments: { type: '定点', at: '08:30' } }, 7);
  const nr = await wait(7);
  assert.equal(nr.result.structuredContent.ok, true);

  rpc('tools/call', { name: 'no_such_tool', arguments: {} }, 8);
  const bad = await wait(8);
  assert.equal(bad.result.isError, true, '未知工具 fail loudly');

  child.kill('SIGKILL');
});

rmSync(dir, { recursive: true, force: true });
console.log(`\n=== 时间器官自测：${pass} 绿 ${fail} 红 ===`);
process.exit(fail ? 1 : 0);
