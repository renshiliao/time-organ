> [中文](README.zh-CN.md) | English

# time-organ · time organ

> Machine-clock reads / NTP synchronization / temporal ledger / half-life / time-awareness API — **library + MCP Server dual form**.
> Zero dependencies (Node ≥ 16), plain-text white box, BSD-3-Clause, ready to publish on GitHub.
> Schema: `time-organ/1` | MCP socket contract: `mcp-cha-zuo/1` (stdio, standard initialize → tools/list → tools/call)

**Positioning sentence (plain version · awaiting ruling)**: give AI and automation engines a “sense of time”—time may only be machine-injected, forgotten things decay by half-life, moments are judged, and schedules have a baseline.

This repository has two documents: the formal document for practitioners and the plain-language document for everyone.

**Shared terminology:** Xinka = trusted knowledge atom (the smallest unit of trustworthy knowledge); 信卡 = Xinka card; 时间器官 = time organ; 星轴 = star-axis; 意识体 = consciousness core.

## Formal document

### Four building blocks (each independently testable)

| Block | Input | Output | Testable criteria |
|------|------|----------|----------|
| **Machine-clock read** `lib/clock.js` | None (reads the OS clock) | RFC3339 `ts` (UTC/local) + `date` cross-check | JS clock and `date -Iseconds` cross-check with \|Δ\|≤1.5s; hand-edited `ts` is always rejected (red line) |
| **Temporal ledger** `lib/ledger.js` | Events (any fields) | JSONL ledger rows (`ts`/`seq` machine-injected, one book per day) | Idempotent: resending the same `event_id` adds no row; tags/time periods are searchable |
| **Half-life** `lib/halflife.js` | Age + half-life | Weight `w=0.5^(age/halfLife)` / metabolism candidates | Known values: age=halfLife → w=0.5; decay(100,2 days,1 day)=25 |
| **Time-awareness API** `lib/awareness.js` | Events / moment parameters / schedule specifications | Temporal annotations / moment judgment / schedule baseline | Annotations carry seq/gap/time period; quiet-hours + minimum-interval gates include reasons; fixed-time/interval/weekly schedules calculate the next run |

### Before installation

Turn off role-play before installing the plugin—otherwise it may become dramatic and overexert itself.

### Four usage rules

1. Turn off role-play: do not perform emotions or a persona; speak from facts.
2. Stay rational: draw conclusions from evidence, not emotion.
3. Judge neutrally: do not favor any side; recognize only data and criteria.
4. Escape your standpoint: step outside your own position and look once more before judging.

### Installation: hand it to your AI

An MCP socket is not something an ordinary person installs casually; hand it to your AI. Copy the following installation order verbatim to your AI and it will install after reading:

```text
【INSTALLATION ORDER】 Please install time-organ (time organ) using these rules:

1. Installation: clone or download the time-organ repository locally (Node ≥ 16, zero third-party runtime dependencies).
Register this Server in the MCP client configuration: command=node, args=[<repository path>/server.js];
with Claude Code, one command is: claude mcp add time-organ -- node <repository path>/server.js.
Optional env: TIME_ORGAN_DIR (ledger directory, default <repository path>/data), TIME_ORGAN_NTP (NTP time source, default cn.pool.ntp.org, whitelist only).
After installation, read the four usage rules in the README once.

2. Verification: run node test/self-test.mjs (self-test bench: known-value assertions + real MCP run);
all green with exit 0 means installation is complete. Then call each of these once through your MCP tools:
clock_now / clock_sync_check / ledger_append / halflife_weight / time_next_run, confirming clock reading, synchronization, ledger writing, half-life, and scheduling all work.

3. The four rules apply immediately after installation: turn off role-play—do not perform emotions or a persona; stay rational—draw conclusions from evidence; judge neutrally—recognize only data and criteria; escape your standpoint—step outside your position and look once more before judging.
```

### Install and run

```bash
node examples/run-all.mjs   # real-run example: walk the entire API with live machine-clock values
node test/self-test.mjs     # self-test bench: known-value assertions + real MCP run, all green exit 0
node server.js              # MCP Server (stdio) — plug into any MCP client
node server.js --json clock_now "{}"   # CLI port (--json machine-readable, fail loudly with self-correction)
```

### Library usage

```js
const organ = require('time-organ');          // or require('./lib/organ.js')

organ.now();                                   // UTC RFC3339 (machine-injected)
const cross = organ.clock.crossCheck();        // cross-check with the date interface
const ledger = organ.createLedger({ dir: './data' });
ledger.append({ tag: 'task', event_id: 't-1' }); // idempotency key optional
organ.weight(86400, 86400);                    // 0.5
organ.annotate({ session: 's1' }, { ledger }); // temporal annotation
organ.shouldAct({ quietHours: ['22:00', '07:00'], minIntervalS: 60 }); // moment judgment
organ.nextRun({ type: 'fixed', at: '08:30' });  // schedule baseline
```

### MCP tool list (interface is the contract)

| Tool | What it does |
|------|--------|
| `info` / `status` | Self-introspection (component name/version/schema/tool list; clock cross-check/ledger row count) |
| `clock_now` | Machine-clock read: UTC/local + `date` cross-check |
| `clock_sync_check` | NTP synchronization: real UDP probe calculates offset + light (>2s yellow, >10s red) |
| `ledger_append` / `ledger_query` | Write temporal-ledger rows (`event_id` idempotent) / query them |
| `halflife_weight` / `halflife_prune` | Half-life weight / metabolism candidates (forgetting = list of deletion candidates) |
| `time_annotate` / `time_should_act` / `time_next_run` | Temporal annotation / moment judgment / schedule baseline |

Error contract: invalid arguments to `time_next_run` and invalid arguments to `halflife_*` fail loudly and return MCP `isError:true`; the library `nextRun` still returns `{ok:false,note}` to direct callers.

MCP client integration (such as Claude Code / Hermes):

```bash
claude mcp add time-organ -- node /path/to/time-organ/server.js
```

Socket entry is in `mcp-socket.json` (`mcp-cha-zuo/1`: stdio, zero-credential `env:[]`, `net_access=whitelist` only UDP/123 NTP).

### Red lines (ship with the component)

1. **Time may only be machine-injected**—all `ts` values come from the OS clock; no API accepts an external “current time” (the test-only `nowMs` injection point is excepted, and its output is still labeled with `*_s` numeric values).
2. **Never invent numbers**—if NTP is unavailable, honestly return `ok:false`; if a ledger query has no result, honestly return empty; fail loudly with self-correction.
3. **Zero credential holding**—this component holds no keys (three-layer key separation: the user/key custodian manages keys); logs contain zero key text.
4. The only network surface is UDP/123 NTP, with a destination whitelist (default `cn.pool.ntp.org`; `TIME_ORGAN_NTP` may only switch to `asia.pool.ntp.org` / `pool.ntp.org` / `time.cloudflare.com` / `time.google.com` / `ntp.aliyun.com` / `ntp.tencent.com`).

### Time basis (join rules)

- Temporal-ledger row `ts` is UTC RFC3339, with `tz:"UTC"` and `ts_epoch_ms` in the row; cross-repository joins primarily use `ts_epoch_ms`, and old rows can be back-calculated with `Date.parse(ts)`.
- `time_annotate.ts` is a local RFC3339 with an explicit offset, carrying `tz`, `ts_epoch_ms`, and `time_basis:"local_rfc3339"`; files are split by local calendar day, and `weekday/tod` also use the local time zone. None of these are cross-repository join keys.

### Measured records (every number states its measurement basis)

- The self-test bench passed **9** real-run items (release copy measured 9 green, 0 red, exit 0; including the MCP real-run sequence initialize → tools/list → tools/call, with negative cases rejected with codes).
- Fix regression `TO1 DST gap/ambiguous local time does not silently change the point` measured: a gap is honestly written with its actual effective time, and an ambiguous time is honestly written with the selected instance.
- Fix regression `TO4 public nowLocal rejects external current time` measured: the public zero-argument clock interface rejects a forged `Date`; internal scheduling points can still be explicitly converted.
- Fix regression `TO5 empty event_id is rejected under the same idempotency and exact-query basis` measured: an empty key no longer escapes idempotency and no longer turns an exact query into a full-table query.
- Fix regression `TO9 corrupt fault state is passed through by status/time_annotate/halflife_prune` measured: a corrupt-ledger count is no longer overwritten into success by derived `rows/count` results.
- Fix regression `N-05 NTP destination whitelist accepts the same shape in three places` measured: the library interface, environment default, and socket/README allow only the same set of NTP hosts.
- Fix regression `TO10 NTP response fields and increasing sequence are fully validated` measured: LI/VN/Mode/Stratum, nonzero timestamps, and malformed t2≤t3 packets are honestly rejected.
- Fix regression `TO11 NTP UInt32 era rollover conversion does not lose the era` measured: the 2036 rollover and post-2040 timestamps are converted using a neighboring era and no longer produce large negative offsets.
- Fix regression `N-12 examples/run-all non-ASCII paths do not leave ghost directories` measured: example ledgers are written only to an `mkdtemp` temporary directory and cleaned after the run; repository `data/` does not grow.
- Fix regression `N-13 limit is normalized to positive integers and count/rows/prune use the same basis` measured: negatives/zero/decimals are rejected; with limit=1, `rows/prune` return one item each while `count` still reports the total matches.
- Fix regression `TO2 interval numeric overflow does not report ok` measured: multiplication overflow and unsafe millisecond ranges return `ok:false` instead of generating `NaN` times.
- Fix regression `N-08 seq consistently uses maxSeq and null is explicitly judged` measured: cross-session sequence numbers take the ledger maximum; `last.seq=null` no longer falls back to `count`.
- Fix regression `TO8 a failed write does not burn a number and retry continues` measured: after `SIMULATED_DISK_FULL`, retry still writes from seq 1; failure leaves no sequence gap.
- Fix regression `TO7 corrupt-ledger latch resets after the corrupt file is removed` measured: after deleting the corrupt file, the same instance rescans and becomes writable again; a vanished corrupt row does not permanently latch it.
- Fix regression `N-06 invalid nextRun and halflife use the unified MCP error contract` measured: invalid `nextRun` and invalid `halflife` both return `isError:true`; a good `nextRun` still returns normally.
- Fix regression `N-11 time-basis dual tracks are declared and row-local tz is labeled` measured: ledger-row UTC/annotate-local values carry `tz` and epoch join keys; the README explicitly says filenames are not join keys.
- `examples/run-all.mjs` real run: walks the entire API; outputs are all live machine-clock values.
- **9/9** JavaScript source files carry SPDX headers (measured in this package).
- Zero third-party runtime dependencies (Node ≥ 16, stdio newline-delimited JSON-RPC 2.0).

### Unmet items (recorded honestly, not hidden)

1. The `date` cross-check is available only on systems with the `date` command (macOS/Linux); if unavailable, honestly report `ok:false` rather than inventing a number.
2. NTP synchronization requires internet access (UDP/123); offline/blocked cases honestly return `ok:false` with a yellow light instead of pretending synchronization succeeded.
3. “Time period” annotations use the host time zone; cross-time-zone deployments must align them themselves.
4. Half-life and thresholds are user parameters; this component supplies formulas, not the user's chosen values.

### Directory

```
lib/clock.js      machine-clock read      lib/ledger.js     temporal ledger
lib/ntp.js        NTP synchronization      lib/halflife.js   half-life
lib/awareness.js  time-awareness API       lib/organ.js      facade
server.js         MCP Server (stdio + CLI --json)
examples/run-all.mjs real-run example      test/self-test.mjs self-test bench (including real MCP run)
mcp-socket.json   socket entry (mcp-cha-zuo/1)
```

### Origin and license

Self-produced in the project production line on 2026-11-27 (release organization by the project maintainers; changes are marked in `CHANGES.md`).
BSD-3-Clause (`LICENSE` is present, Copyright (c) 2026 project maintainers). The ideas align with common industry practice (half-life decay / temporal ledgers / NTP time synchronization); all expression is written here, with zero third-party code. Three compliance pieces are present: `LICENSE` / `COPYRIGHT.md` / `CHANGES.md` (every source file carries an SPDX header).

Repository: github.com/renshiliao/time-organ ｜ Website open-source topic: https://xinka.ai/xinka-opensource.html

## Plain-language document

If you cannot understand it, ask your AI to create a copy and read it.

What does it do? Give your AI a “sense of time.” What time is it now—it only trusts the machine clock and never accepts a verbally reported “current time.” What happened—it records events in time order, and the same event reported twice is not recorded twice. Things left too long fade—weights are calculated by half-life, and anything too old automatically enters the “should forget” candidate list. When should it act—it stays quiet during quiet hours, leaves a minimum interval between actions, and calculates the next time for daily, interval, and weekly schedules.

Before installation, remember: turn off role-play before installing the plugin—otherwise it may become dramatic and overexert itself. After installation, follow the four rules: turn off role-play, stay rational, judge neutrally, and escape your standpoint.
