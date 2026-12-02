import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const tests = [];

function regression(id, name, fn) {
  tests.push({ id, name, fn });
}

function runNode(source, env = {}) {
  const result = spawnSync(process.execPath, ['-e', source], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: 10000,
  });
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || result.stdout.trim() || `node exit ${result.status}`);
  }
  return JSON.parse(result.stdout);
}

function runServerTool(tool, args, env = {}) {
  const result = spawnSync(process.execPath, [join(ROOT, 'server.js'), '--json', tool, JSON.stringify(args)], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: 10000,
  });
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || result.stdout.trim() || `server exit ${result.status}`);
  }
  return JSON.parse(result.stdout).out;
}

function runServerRaw(tool, args, env = {}) {
  return spawnSync(process.execPath, [join(ROOT, 'server.js'), '--json', tool, JSON.stringify(args)], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: 10000,
  });
}

function callMcpTool(tool, args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(ROOT, 'server.js')], {
      cwd: ROOT,
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let buffer = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('MCP 调用超时'));
    }, 5000);
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString();
      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;
        const message = JSON.parse(line);
        if (message.id === 1) {
          clearTimeout(timer);
          child.kill('SIGKILL');
          resolve(message.result);
          return;
        }
      }
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }) + '\n');
  });
}

function ntpTimestamp(seconds) {
  const value = Math.floor(seconds);
  const buffer = Buffer.alloc(8);
  buffer.writeUInt32BE(value >>> 0, 0);
  buffer.writeUInt32BE(0, 4);
  return buffer;
}

function ntpPacket({ li = 0, vn = 3, mode = 4, stratum = 1, t2, t3 } = {}) {
  const packet = Buffer.alloc(48);
  packet[0] = ((li & 3) << 6) | ((vn & 7) << 3) | (mode & 7);
  packet[1] = stratum;
  if (t2 != null) ntpTimestamp(t2).copy(packet, 32);
  if (t3 != null) ntpTimestamp(t3).copy(packet, 40);
  return packet;
}

function probeNtpPacket(packet, nowMs = Date.now(), elapsedMs = 2000) {
  return runNode(`
    const dgram = require('node:dgram');
    const packet = Buffer.from('${packet.toString('base64')}', 'base64');
    const fixedNow = ${nowMs};
    const elapsedMs = ${elapsedMs};
    let clockCalls = 0;
    Date.now = () => fixedNow + (clockCalls++ > 0 ? elapsedMs : 0);
    dgram.createSocket = () => {
      const handlers = {};
      return {
        on(name, fn) { handlers[name] = fn; },
        send(_packet, _port, _server, callback) {
          setImmediate(() => {
            if (packet.length) handlers.message(packet);
            callback();
          });
        },
        close() {},
      };
    };
    require('./lib/ntp.js').probe('cn.pool.ntp.org', 1000)
      .then((result) => console.log(JSON.stringify(result)));
  `);
}

regression('TO1', 'DST 缺口/歧义本地时刻不静默改点', () => {
  const out = runNode(`
    const awareness = require('./lib/awareness.js');
    const daily = awareness.nextRun(
      { type: '定点', at: '02:30' },
      Date.parse('2026-03-07T12:00:00-05:00')
    );
    const weekly = awareness.nextRun(
      { type: '每周', at: '02:30', dow: 0 },
      Date.parse('2026-03-07T12:00:00-05:00')
    );
    const ambiguous = awareness.nextRun(
      { type: '定点', at: '01:30' },
      Date.parse('2026-11-01T00:00:00-04:00')
    );
    console.log(JSON.stringify({ daily, weekly, ambiguous }));
  `, { TZ: 'America/New_York' });

  assert.equal(out.daily.dst?.status, 'nonexistent');
  assert.equal(out.daily.dst?.requested_at, '02:30');
  assert.equal(out.daily.dst?.effective_at, '03:30');
  assert.match(out.daily.next_iso, /^2026-03-08T03:30:00-04:00$/);
  assert.match(out.daily.note, /实际生效 03:30/);
  assert.equal(out.weekly.dst?.status, 'nonexistent');
  assert.equal(out.weekly.dst?.effective_at, '03:30');
  assert.match(out.weekly.note, /实际生效 03:30/);
  assert.equal(out.ambiguous.dst?.status, 'ambiguous');
  assert.equal(out.ambiguous.dst?.effective_at, '01:30');
  assert.match(out.ambiguous.next_iso, /^2026-11-01T01:30:00-04:00$/);
  assert.match(out.ambiguous.note, /2 个同名时刻/);
});

regression('TO4', '公开 nowLocal 拒收外部当前时间', () => {
  const organ = require('../lib/organ.js');
  const forged = new Date('2001-02-03T04:05:06.000Z');
  assert.throws(() => organ.clock.nowLocalIso(forged), /不收外部当前时间/);
  assert.throws(() => organ.nowLocal(forged), /不收外部当前时间/);
  assert.ok(!organ.nowLocal().startsWith('2001-02-03T'));
  const scheduled = organ.nextRun(
    { type: '定点', at: '08:30' },
    Date.parse('2026-03-07T12:00:00-05:00')
  );
  assert.match(scheduled.next_iso, /^2026-03-08T08:30:00[+-]\d\d:\d\d$/);
});

regression('TO5', '空 event_id 在幂等与精确查询同口径拒收', () => {
  const organ = require('../lib/organ.js');
  const dir = mkdtempSync(join(tmpdir(), 'time-organ-to5-'));
  try {
    const ledger = organ.createLedger({ dir });
    assert.throws(() => ledger.append({ event_id: '', tag: 'empty' }), /event_id/);
    assert.equal(ledger.count(), 0);
    assert.throws(() => ledger.query({ event_id: '' }), /event_id/);
    ledger.append({ event_id: 'real-1', tag: 'real' });
    assert.equal(ledger.query({}).count, 1);
    assert.equal(ledger.query({ event_id: 'real-1' }).count, 1);
    assert.equal(ledger.query({ event_id: 'missing' }).count, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

regression('TO9', 'corrupt 故障态透传 status/time_annotate/halflife_prune', () => {
  const dir = mkdtempSync(join(tmpdir(), 'time-organ-to9-'));
  try {
    writeFileSync(join(dir, '时序账-20260101.jsonl'), '{bad\n');
    const env = { TIME_ORGAN_DIR: dir };
    const status = runServerTool('status', {}, env);
    assert.equal(status.ok, false);
    assert.equal(status.corrupt, 1);
    const annotated = runServerTool('time_annotate', { event: { session: 'bad' } }, env);
    assert.equal(annotated.ok, false);
    assert.equal(annotated.corrupt, 1);
    const pruned = runServerTool('halflife_prune', { half_life_s: 86400 }, env);
    assert.equal(pruned.ok, false);
    assert.equal(pruned.corrupt, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

regression('N-05', 'NTP 目的地白名单收形三处同口径', async () => {
  const ntp = require('../lib/ntp.js');
  const direct = await ntp.probe('https://evil.example', 10);
  assert.equal(direct.ok, false);
  assert.match(direct.error, /目的地不在白名单/);
  const configured = await ntp.probe('127.0.0.1', 10);
  assert.equal(configured.ok, false);
  assert.match(configured.error, /目的地不在白名单/);

  const envProbe = runNode(`
    require('./lib/ntp.js').probe().then((result) => console.log(JSON.stringify(result)));
  `, { TIME_ORGAN_NTP: 'file:///tmp/evil' });
  assert.equal(envProbe.ok, false);
  assert.match(envProbe.error, /目的地不在白名单/);

  const socket = JSON.parse(readFileSync(join(ROOT, 'mcp-socket.json'), 'utf8'));
  assert.match(JSON.stringify(socket.trust.net_whitelist), /目的地受闸/);
  assert.match(JSON.stringify(socket.trust.net_whitelist), /cn\.pool\.ntp\.org/);
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  assert.match(readme, /目的地受白名单闸/);
  assert.match(readme, /cn\.pool\.ntp\.org/);
});

regression('TO10', 'NTP 回包字段与递增时序完整校验', async () => {
  const nowNtp = Date.now() / 1000 + 2208988800;
  const valid = await probeNtpPacket(ntpPacket({ t2: nowNtp, t3: nowNtp + 0.01 }));
  assert.equal(valid.ok, true, valid.error);

  const zero = await probeNtpPacket(Buffer.alloc(48));
  assert.equal(zero.ok, false);
  assert.match(zero.error, /LI|VN|Mode|Stratum|时间戳/);

  const reverse = await probeNtpPacket(ntpPacket({ t2: nowNtp + 1, t3: nowNtp }));
  assert.equal(reverse.ok, false);
  assert.match(reverse.error, /时序/);

  for (const packet of [
    ntpPacket({ li: 3, t2: nowNtp, t3: nowNtp + 0.01 }),
    ntpPacket({ vn: 2, t2: nowNtp, t3: nowNtp + 0.01 }),
    ntpPacket({ mode: 3, t2: nowNtp, t3: nowNtp + 0.01 }),
    ntpPacket({ stratum: 0, t2: nowNtp, t3: nowNtp + 0.01 }),
    ntpPacket({ stratum: 16, t2: nowNtp, t3: nowNtp + 0.01 }),
  ]) {
    const bad = await probeNtpPacket(packet);
    assert.equal(bad.ok, false);
    assert.match(bad.error, /LI|VN|Mode|Stratum/);
  }
});

regression('TO11', 'NTP UInt32 era 回绕换算不丢时代', async () => {
  const unix2040 = Date.parse('2040-01-01T00:00:00Z') / 1000;
  const ntp2040 = unix2040 + 2208988800;
  const afterEra = await probeNtpPacket(ntpPacket({ t2: ntp2040, t3: ntp2040 + 1 }), unix2040 * 1000);
  assert.equal(afterEra.ok, true, afterEra.error);
  assert.ok(Math.abs(afterEra.t2 - unix2040) < 2, `t2=${afterEra.t2}`);
  assert.ok(Math.abs(afterEra.offset_s) < 2, `offset=${afterEra.offset_s}`);

  const eraBoundary = 2 ** 32;
  const wrapNowUnix = eraBoundary - 2208988800 + 1;
  const wrapped = await probeNtpPacket(
    ntpPacket({ t2: eraBoundary - 1, t3: eraBoundary }),
    wrapNowUnix * 1000
  );
  assert.equal(wrapped.ok, true, wrapped.error);
  assert.equal(Math.round(wrapped.t3 - wrapped.t2), 1);
  assert.ok(Math.abs(wrapped.offset_s) < 4, `offset=${wrapped.offset_s}`);
});

regression('N-12', 'examples/run-all 非 ASCII 路径不落幽灵目录', () => {
  const repoData = join(ROOT, 'data');
  const buggyPath = new URL('../data/', pathToFileURL(join(ROOT, 'examples', 'run-all.mjs'))).pathname;
  try {
    const result = spawnSync(process.execPath, [join(ROOT, 'examples', 'run-all.mjs')], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.equal(result.status, 0, result.stderr.trim() || result.stdout.trim());
    assert.equal(existsSync(buggyPath), false, `幽灵目录仍落盘：${buggyPath}`);
    assert.equal(existsSync(repoData), false, `示例账仍写仓：${repoData}`);
  } finally {
    rmSync(buggyPath, { recursive: true, force: true });
    rmSync(repoData, { recursive: true, force: true });
  }
});

regression('N-13', 'limit 正整数归一且 count/rows/prune 同口径', () => {
  const organ = require('../lib/organ.js');
  const dir = mkdtempSync(join(tmpdir(), 'time-organ-n13-'));
  try {
    const ledger = organ.createLedger({ dir });
    ledger.append({ tag: 'limit' });
    ledger.append({ tag: 'limit' });
    assert.throws(() => ledger.query({ limit: -1 }), /limit/);
    assert.throws(() => ledger.query({ limit: 1.5 }), /limit/);
    assert.throws(() => ledger.query({ limit: 0 }), /limit/);
    const query = ledger.query({ limit: 1 });
    assert.equal(query.rows.length, 1, JSON.stringify(query));
    assert.equal(query.count, 2, JSON.stringify(query));

    assert.throws(() => organ.halflife.pruneCandidates([{ age_s: 1 }, { age_s: 2 }], { halfLifeSeconds: 1, limit: -1 }), /limit/);
    assert.equal(organ.halflife.pruneCandidates([{ age_s: 1 }, { age_s: 2 }], { halfLifeSeconds: 1, threshold: 1, limit: 1 }).length, 1);

    const env = { TIME_ORGAN_DIR: dir };
    for (const tool of ['ledger_query', 'halflife_prune']) {
      const args = tool === 'ledger_query' ? { limit: -1 } : { half_life_s: 1, limit: 1.5 };
      const bad = runServerRaw(tool, args, env);
      assert.notEqual(bad.status, 0);
      const payload = JSON.parse(bad.stdout);
      assert.equal(payload.ok, false);
      assert.match(payload.error, /limit/);
    }
    const serverQuery = runServerTool('ledger_query', { limit: 1 }, env);
    assert.equal(serverQuery.rows.length, 1, JSON.stringify(serverQuery));
    assert.equal(serverQuery.count, 2, JSON.stringify(serverQuery));
    const serverPrune = runServerTool('halflife_prune', { half_life_s: 1, threshold: 1, limit: 1 }, env);
    assert.equal(serverPrune.candidates.length, 1, JSON.stringify(serverPrune));
    assert.equal(serverPrune.scanned, 2, JSON.stringify(serverPrune));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

regression('TO2', 'interval 数值溢出不报 ok', () => {
  const organ = require('../lib/organ.js');
  const from = Date.parse('2026-01-01T00:00:00Z');
  for (const everyS of [1e308, Number.MAX_VALUE, 1e20]) {
    const result = organ.nextRun({ type: '间隔', everyS }, from);
    assert.equal(result.ok, false, `everyS=${everyS}`);
    assert.ok(!('next_iso' in result) || !String(result.next_iso).includes('NaN'));
    assert.match(result.note, /有限|溢出|安全/);
  }
  const normal = organ.nextRun({ type: '间隔', everyS: 3600 }, from);
  assert.equal(normal.ok, true);
  assert.equal(normal.next, from + 3600000);
});

regression('N-08', 'seq 统一 maxSeq 且 null 显式判', () => {
  const organ = require('../lib/organ.js');
  const dir = mkdtempSync(join(tmpdir(), 'time-organ-n08-'));
  try {
    const ledger = organ.createLedger({ dir });
    ledger.append({ session: 'a' });
    ledger.append({ session: 'b' });
    assert.equal(ledger.maxSeq(), 2);
    assert.equal(organ.annotate({ session: 'a' }, { ledger }).seq, 3);

    const mock = {
      query: () => ({ rows: [{ ts: '2026-01-01T00:00:00Z', seq: null }], corrupt: 0 }),
      count: () => 2,
      maxSeq: () => 7,
    };
    assert.equal(organ.annotate({}, { ledger: mock }).seq, 8);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

regression('TO8', '写失败不烧号且重试续接', () => {
  const organ = require('../lib/organ.js');
  const dir = mkdtempSync(join(tmpdir(), 'time-organ-to8-'));
  const originalAppend = fs.appendFileSync;
  let calls = 0;
  try {
    fs.appendFileSync = (...args) => {
      calls += 1;
      if (calls === 1) throw new Error('SIMULATED_DISK_FULL');
      return originalAppend(...args);
    };
    const ledger = organ.createLedger({ dir });
    assert.throws(() => ledger.append({ tag: 'write' }), /SIMULATED_DISK_FULL/);
    const retry = ledger.append({ tag: 'write' });
    assert.equal(retry.row.seq, 1);
    assert.equal(ledger.count(), 1);
  } finally {
    fs.appendFileSync = originalAppend;
    rmSync(dir, { recursive: true, force: true });
  }
});

regression('TO7', '坏账闩在坏件移除后复位', () => {
  const organ = require('../lib/organ.js');
  const dir = mkdtempSync(join(tmpdir(), 'time-organ-to7-'));
  const badFile = join(dir, '时序账-20260101.jsonl');
  try {
    writeFileSync(badFile, '{bad\n');
    const ledger = organ.createLedger({ dir });
    assert.throws(() => ledger.append({ tag: 'blocked' }), /坏账/);
    rmSync(badFile, { force: true });
    const retry = ledger.append({ tag: 'recovered' });
    assert.equal(retry.row.seq, 1);
    assert.equal(ledger.count(), 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

regression('N-06', 'nextRun 坏参与 halflife 统一 MCP 错误契约', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'time-organ-n06-'));
  try {
    const env = { TIME_ORGAN_DIR: dir };
    const badNext = await callMcpTool('time_next_run', { type: '定点' }, env);
    assert.equal(badNext.isError, true);
    assert.match(badNext.content[0].text, /定点/);
    const badHalf = await callMcpTool('halflife_weight', { half_life_s: 0 }, env);
    assert.equal(badHalf.isError, true);
    const goodNext = await callMcpTool('time_next_run', { type: '定点', at: '08:30' }, env);
    assert.equal(goodNext.isError, false);
    assert.equal(goodNext.structuredContent.ok, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

regression('N-11', '时基双轨有声明与行内 tz 标注', () => {
  const organ = require('../lib/organ.js');
  const dir = mkdtempSync(join(tmpdir(), 'time-organ-n11-'));
  try {
    const ledger = organ.createLedger({ dir });
    const row = ledger.append({ tag: 'basis' }).row;
    assert.equal(row.tz, 'UTC');
    assert.equal(row.ts_epoch_ms, Date.parse(row.ts));

    const annotation = organ.annotate({ session: 'basis' }, { ledger });
    assert.equal(annotation.tz, annotation.ts.slice(-6));
    assert.equal(annotation.ts_epoch_ms, Date.parse(annotation.ts));
    assert.equal(annotation.time_basis, 'local_rfc3339');

    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
    assert.match(readme, /### 时基/);
    assert.match(readme, /ts_epoch_ms/);
    assert.match(readme, /文件名.*本地|本地.*文件名/);
    assert.match(readme, /Date\.parse\(ts\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const only = process.argv.includes('--only')
  ? process.argv[process.argv.indexOf('--only') + 1]
  : null;
const selected = only ? tests.filter((test) => test.id === only) : tests;
let pass = 0;
let fail = 0;

for (const test of selected) {
  try {
    await test.fn();
    pass += 1;
    console.log(`[PASS] ${test.id} ${test.name}`);
  } catch (error) {
    fail += 1;
    console.log(`[FAIL] ${test.id} ${test.name} → ${String(error.message || error).slice(0, 300)}`);
  }
}

console.log(`\n=== 修复回归：${pass} 绿 ${fail} 红 ===`);
process.exit(fail ? 1 : 0);
