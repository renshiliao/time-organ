import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
