#!/usr/bin/env node
// SPDX-License-Identifier: BSD-3-Clause
// Copyright (C) 2026 任世燎
// time-organ MCP Server —— 时间器官标准接口（mcp-cha-zuo/1 插座契约）
// 协议面照 MCP 标准不私造：initialize 握手 → tools/list 发现 → tools/call 调用（stdio，换行分隔 JSON-RPC 2.0）。
// 契约随身：info|status 自省必备、--json 机器可读（CLI 口）、fail loudly 附自纠、尽量幂等（event_id）、诚实预览。
// 凭证：零 key（env:[]，key 三层分权——本件不持钥匙）；出网仅 UDP/123 NTP（trust.net_access=whitelist）。
'use strict';
const path = require('path');
const organ = require('./lib/organ.js');
const { probe, verdict, DEFAULT_SERVER } = require('./lib/ntp.js');

const SERVER_INFO = { name: 'time-organ', version: organ.version, schema: 'time-organ/1' };
const LEDGER_DIR = process.env.TIME_ORGAN_DIR || path.join(__dirname, 'data');
const ledger = organ.createLedger({ dir: LEDGER_DIR, name: '时序账' });

// ── 工具目录（接口即契约：改面先改 README 契约表）──
const TOOLS = [
  {
    name: 'info', description: '自省：件名/版本/schema/工具清单（--json 同款口径）',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'status', description: '自省：机钟对账/账册行数/运行状态',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'clock_now', description: '机钟读取：UTC/本地 RFC3339 + date 口对账（ts 机器注入禁手编）',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'clock_sync_check', description: 'NTP 校时对账：真 UDP 探针算偏差＋灯色（>2s 黄 >10s 红）',
    inputSchema: {
      type: 'object',
      properties: {
        server: { type: 'string', description: 'NTP 服务器（默认 cn.pool.ntp.org）' },
        timeout_ms: { type: 'number', description: '超时毫秒（默认 4000）' },
      },
      required: [],
    },
  },
  {
    name: 'ledger_append', description: '时序账落一行（ts/seq 机器注入；带 event_id 则幂等重发不新增行）',
    inputSchema: {
      type: 'object',
      properties: {
        event: { type: 'object', description: '事件字段（不许带 ts/seq）' },
      },
      required: ['event'],
    },
  },
  {
    name: 'ledger_query', description: '时序账查询：按 tag/session/event_id/时段过滤',
    inputSchema: {
      type: 'object',
      properties: {
        tag: { type: 'string' }, session: { type: 'string' }, event_id: { type: 'string' },
        from: { type: 'string', description: '起始 RFC3339' }, to: { type: 'string', description: '截止 RFC3339' },
        limit: { type: 'number', description: '上限（默认 50）' }, order: { type: 'string', description: 'asc|desc（默认 desc）' },
      },
      required: [],
    },
  },
  {
    name: 'halflife_weight', description: '半衰期权重：w=0.5^(age/halfLife)；可带 value 算衰减值',
    inputSchema: {
      type: 'object',
      properties: {
        age_s: { type: 'number', description: '年龄（秒）' },
        ts: { type: 'string', description: '或给 RFC3339 时间戳算年龄（与 age_s 二选一）' },
        half_life_s: { type: 'number', description: '半衰期（秒）' },
        value: { type: 'number', description: '可选：要衰减的值' },
      },
      required: ['half_life_s'],
    },
  },
  {
    name: 'halflife_prune', description: '代谢候选：账内权重低于阈值的条目（忘掉=删的候选清单）',
    inputSchema: {
      type: 'object',
      properties: {
        half_life_s: { type: 'number' }, threshold: { type: 'number', description: '默认 0.05' },
        limit: { type: 'number', description: '默认 50' },
      },
      required: ['half_life_s'],
    },
  },
  {
    name: 'time_annotate', description: '时间感知·时序标注：给事件盖机器时序戳（seq/ts/星期/时段/间隔）',
    inputSchema: {
      type: 'object',
      properties: {
        event: { type: 'object', description: '事件（可带 session）' },
        use_ledger: { type: 'boolean', description: 'true=seq/gap 从时序账接续（默认）' },
      },
      required: [],
    },
  },
  {
    name: 'time_should_act', description: '时间感知·时机判断：静默时段＋最小间隔二道闸，给结论带理由',
    inputSchema: {
      type: 'object',
      properties: {
        last_at: { type: 'string', description: '上次动作时刻 RFC3339（可选）' },
        min_interval_s: { type: 'number', description: '最小间隔秒（默认 0）' },
        quiet_hours: { type: 'array', items: { type: 'string' }, description: '静默时段 ["22:00","07:00"]（可跨零点）' },
      },
      required: [],
    },
  },
  {
    name: 'time_next_run', description: '时间感知·定时基准：定点/间隔/每周 算下一次（本地时刻）',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', description: '定点|间隔|每周' },
        at: { type: 'string', description: 'HH:MM（定点/每周）' },
        every_s: { type: 'number', description: '间隔秒（间隔）' },
        dow: { type: 'number', description: '0-6（每周，0=周日）' },
      },
      required: ['type'],
    },
  },
];

// ── 工具执行（fail loudly 附自纠；错误不泄凭证）──
async function callTool(name, args = {}) {
  switch (name) {
    case 'info':
      return { ...SERVER_INFO, license: 'BSD-3-Clause', mcp_socket: 'mcp-cha-zuo/1', tools: TOOLS.map((t) => t.name), net_access: `udp/123 NTP whitelist only (${DEFAULT_SERVER})` };
    case 'status': {
      const c = organ.clock.crossCheck();
      const state = ledger.query({ limit: 1 });
      return { ok: state.corrupt === 0, corrupt: state.corrupt, server: SERVER_INFO, clock: organ.clock.nowLocalIso(), clock_crosscheck: c, ledger: { dir: LEDGER_DIR, rows: ledger.count(), corrupt: state.corrupt }, uptime_s: Number(process.uptime().toFixed(1)) };
    }
    case 'clock_now': {
      const c = organ.clock.crossCheck();
      return { iso: organ.clock.nowIso(), local: organ.clock.nowLocalIso(), epoch_ms: Date.now(), date_cli: organ.clock.nowDateCli(), cross_ok: c.ok, delta_s: c.delta_s };
    }
    case 'clock_sync_check': {
      const r = await probe(args.server || DEFAULT_SERVER, Number(args.timeout_ms) || 4000);
      const v = verdict(r.ok ? r.offset_s : null, r.ok);
      return { ok: r.ok, server: r.server, offset_s: v.offset_s, roundtrip_ms: r.roundtrip_s != null ? Number((r.roundtrip_s * 1000).toFixed(1)) : null, status: v.status, thresholds: { yellow: 2, red: 10 }, error: r.ok ? null : (r.error || null) };
    }
    case 'ledger_append': {
      const ev = args.event;
      if (!ev || typeof ev !== 'object') throw new Error('ledger_append: event 须为对象——自纠：传 {"event":{"tag":"…"}}');
      const { row, idempotent } = ledger.append(ev);
      return { ok: true, idempotent, row };
    }
    case 'ledger_query': {
      const query = { tag: args.tag, session: args.session, from: args.from, to: args.to, limit: args.limit, order: args.order === 'asc' ? 'asc' : 'desc' };
      if (args.event_id !== undefined) query.event_id = args.event_id;
      return { ok: true, ...ledger.query(query) };
    }
    case 'halflife_weight': {
      let age = args.age_s;
      if (age == null && args.ts) age = organ.halflife.ageOf(args.ts);
      if (age == null) throw new Error('halflife_weight: 给 age_s 或 ts 二选一——自纠：{"age_s":3600,"half_life_s":86400}');
      const w = organ.halflife.weight(age, args.half_life_s);
      return { ok: true, age_s: Number(Number(age).toFixed(1)), half_life_s: Number(args.half_life_s), weight: Number(w.toFixed(6)), decayed: args.value != null ? Number((Number(args.value) * w).toFixed(6)) : null };
    }
    case 'halflife_prune': {
      const state = ledger.query({ limit: 500 });
      return { ok: state.corrupt === 0, corrupt: state.corrupt, scanned: state.count, candidates: organ.halflife.pruneCandidates(state.rows, { halfLifeSeconds: Number(args.half_life_s), threshold: args.threshold != null ? Number(args.threshold) : 0.05, limit: args.limit }) };
    }
    case 'time_annotate': {
      const annotation = organ.annotate(args.event || {}, args.use_ledger === false ? {} : { ledger });
      return { ok: annotation.corrupt === 0, corrupt: annotation.corrupt, annotation };
    }
    case 'time_should_act':
      return { ok: true, ...organ.shouldAct({ lastAt: args.last_at, minIntervalS: args.min_interval_s, quietHours: args.quiet_hours || null }) }; // min_interval_s 原样交引擎校验（NaN 不再被 ||0 洗白）
    case 'time_next_run': {
      const result = organ.nextRun({ type: args.type, at: args.at, everyS: args.every_s, dow: args.dow });
      if (!result.ok) throw new Error(result.note || 'time_next_run 参数非法——自纠：检查 type/at/every_s/dow');
      return { ok: true, ...result };
    }
    default:
      throw new Error(`未知工具 ${name}——自纠：tools/list 查在册工具（本件不私加）`);
  }
}

// ── MCP stdio 面（换行分隔 JSON-RPC 2.0）──
function send(obj) { process.stdout.write(JSON.stringify(obj) + '\n'); }

async function handleRpc(msg) {
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;
  if (method === 'initialize') {
    return send({ jsonrpc: '2.0', id, result: { protocolVersion: (params && params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: SERVER_INFO.name, version: SERVER_INFO.version } } });
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return; // 通知不回
  if (isNotification) return;
  if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
  if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  if (method === 'tools/call') {
    const name = params && params.name;
    const args = (params && params.arguments) || {};
    try {
      const out = await callTool(name, args);
      return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out, isError: false } });
    } catch (e) {
      // fail loudly 附自纠（错误脱敏：不回凭证字样）
      return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: String(e.message || e).slice(0, 500) }], isError: true } });
    }
  }
  return send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}——自纠：本件只认 initialize/tools/list/tools/call/ping` } });
}

function main() {
  // CLI 口：node server.js --json <tool> '<json>'（--json 机器可读，工具方义务）
  const argv = process.argv.slice(2);
  if (argv.includes('--json')) {
    const tool = argv.filter((a) => a !== '--json')[0];
    let args = {};
    try { args = JSON.parse(argv.filter((a) => a !== '--json')[1] || '{}'); } catch (e) {
      console.error('参数不是合法 JSON——自纠：node server.js --json clock_now "{}"');
      process.exit(1);
    }
    callTool(tool, args).then((out) => {
      console.log(JSON.stringify({ ok: true, tool, out }, null, 2));
    }).catch((e) => {
      console.log(JSON.stringify({ ok: false, tool, error: String(e.message || e) }, null, 2));
      process.exit(1);
    });
    return;
  }
  // MCP stdio 面
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch (e) {
        // 坏报文回 -32700（Parse error），不再静默吞——客户端挂死比报错难调十倍
        send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error——自纠：每行一个合法 JSON-RPC 报文' } });
        continue;
      }
      // 消息形闸（2026-12-02 修件三批·②N-01）：合法 JSON 也须是 JSON-RPC 对象——
      // null/[]/裸值回 -32600，不进解构（旧码一发 null 裸报文崩服）
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
        send({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request：报文须为 JSON-RPC 对象——自纠：{"jsonrpc":"2.0","id":1,"method":"ping"}' } });
        continue;
      }
      // 安全网（2026-12-02 修件三批·②N-01）：async handler 的拒诺也要接住——旧码连 catch 都没有
      Promise.resolve(handleRpc(msg)).catch((e) => {
        send({ jsonrpc: '2.0', id: (msg.id !== undefined && msg.id !== null) ? msg.id : null,
               error: { code: -32603, message: String(e.message || e).slice(0, 300) } });
      });
    }
  });
  process.stdin.on('end', () => process.exit(0));
}

main();
