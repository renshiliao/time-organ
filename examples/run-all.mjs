// SPDX-License-Identifier: BSD-3-Clause
// Copyright (C) 2026 任世燎
// 时间器官 · 真跑示例 —— 全 API 走一遍，每步打真数据（机器时钟，输出随手跑随变）
// 跑法：node examples/run-all.mjs
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const organ = require('../lib/organ.js');

const { clock, ntp, halflife, awareness, createLedger } = organ;
const examplePath = fileURLToPath(import.meta.url);
const ledgerDir = mkdtempSync(join(tmpdir(), `${basename(examplePath, '.mjs')}-`));

try {
console.log('═══ 时间器官 真跑示例 ═══\n');

// ① 机钟读取 + date 口对账
const now = clock.nowIso();
const local = clock.nowLocalIso();
const cross = clock.crossCheck();
console.log('① 机钟读取');
console.log('   UTC   :', now);
console.log('   本地  :', local);
console.log('   date口:', clock.nowDateCli());
console.log('   对账  :', cross.ok ? `一致（Δ=${cross.delta_s}s）` : `异常 Δ=${cross.delta_s}s`, '\n');

// ② NTP 校时（真 UDP 探针；离线如实报错，不编数）
console.log('② NTP 校时（4s 超时，离线会如实报 ok:false）');
const n = await ntp.probe();
const v = ntp.verdict(n.ok ? n.offset_s : null, n.ok);
console.log('   ', n.ok ? `偏差 ${v.offset_s}s 灯色 ${v.status}（往返 ${(n.roundtrip_s * 1000).toFixed(1)}ms @ ${n.server}）` : `NTP 不可达：${n.error}`, '\n');

// ③ 时序账：落两行 + 幂等重发 + 查询
console.log('③ 时序账（落账 → 幂等重发 → 查询）');
const ledger = createLedger({ dir: ledgerDir });
const a = ledger.append({ tag: '示例', session: 'run-all', note: '第一条' });
const b = ledger.append({ tag: '示例', session: 'run-all', event_id: 'demo-001', note: '带幂等键' });
const b2 = ledger.append({ tag: '示例', session: 'run-all', event_id: 'demo-001', note: '重发同键' });
console.log('   落账 seq', a.row.seq, '/ 幂等键落账 seq', b.row.seq, '/ 重发 idempotent =', b2.idempotent, '（行数不增）');
console.log('   查询 tag=示例 →', ledger.query({ tag: '示例' }).count, '行，全账', ledger.count(), '行\n');

// ④ 半衰期：已知值 + 代谢候选
console.log('④ 半衰期（w = 0.5^(age/halfLife)）');
console.log('   age=半衰期 → w =', halflife.weight(86400, 86400), '（应 0.5）');
console.log('   decay(100, 2天, 半衰期1天) =', halflife.decay(100, 172800, 86400), '（应 25）');
const cands = halflife.pruneCandidates([{ ts: '2026-11-20T00:00:00Z' }, { age_s: 10 }], { halfLifeSeconds: 86400, threshold: 0.1 });
console.log('   代谢候选（阈值 0.1）:', cands.map((c) => `w=${c.weight}`).join(' '), '\n');

// ⑤ 时间感知三口：时序标注 / 时机判断 / 定时基准
console.log('⑤ 时间感知');
console.log('   时序标注:', awareness.annotate({ session: 'run-all', text: '示例事件' }, { ledger }));
console.log('   时机判断（静默 22:00-07:00）:', awareness.shouldAct({ quietHours: ['22:00', '07:00'], minIntervalS: 60, lastAt: new Date(Date.now() - 5000).toISOString() }));
console.log('   定时基准·定点 08:30 →', awareness.nextRun({ type: '定点', at: '08:30' }).next_iso);
console.log('   定时基准·间隔 3600s →', awareness.nextRun({ type: '间隔', everyS: 3600 }).next_iso);
console.log('   定时基准·每周一 09:00 →', awareness.nextRun({ type: '每周', at: '09:00', dow: 1 }).next_iso);

console.log('\n═══ 示例跑完（以上全是机钟现场真数）═══');
} finally {
  rmSync(ledgerDir, { recursive: true, force: true });
}
