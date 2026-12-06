> [English](README.md) | 中文

**统一术语：** Xinka=trusted knowledge atom（可信知识的最小单元）；信卡=Xinka card；时间器官=time organ；星轴=star-axis；意识体=consciousness core。

# time-organ · 时间器官

> 机钟读取 / NTP 校时 / 时序账 / 半衰期 / 时间感知 API —— **库 + MCP Server 双形态**。
> 零依赖（Node ≥ 16）、纯文本白箱、BSD-3-Clause、可直接发 GitHub。
> schema：`time-organ/1`｜MCP 插座契约：`mcp-cha-zuo/1`（stdio，标准 initialize → tools/list → tools/call）

**定位句（朴素版·候裁）**：给 AI 与自动化引擎一双「时间感」——时间只许机器注入，
忘掉走半衰期，时机有判断，定时有基准。

本文书两版并存：文书版给内行，人读版给所有人。

## 文书版

### 四块积木（每块独立可测）

| 积木 | 输入 | 输出 | 可测判据 |
|------|------|------|----------|
| **机钟读取** `lib/clock.js` | 无（读 OS 机钟） | RFC3339 ts（UTC/本地）＋ date 口对账 | JS 机钟与 `date -Iseconds` 口对账 \|Δ\|≤1.5s；手编 ts 进账必拒（红线） |
| **时序账** `lib/ledger.js` | 事件（任意字段） | JSONL 账行（ts/seq 机器注入，一天一册） | 幂等：同 `event_id` 重发不新增行；tag/时段可查 |
| **半衰期** `lib/halflife.js` | 年龄＋半衰期 | 权重 w=0.5^(age/halfLife)／代谢候选 | 已知值：age=halfLife → w=0.5；decay(100,2天,1天)=25 |
| **时间感知 API** `lib/awareness.js` | 事件／时机参数／定时规格 | 时序标注／时机判断／定时基准 | 标注带 seq/gap/时段；静默+间隔二道闸带理由；定点/间隔/每周算得出下一次 |

### 安装前请注意

请先关闭演绎，再装插件——免得它戏精上身、发力过猛。

### 使用守则（四条）

1. 关闭演绎：不演情绪、不演人设，按事实说话。
2. 保持理性：按证据下结论，不按情绪下结论。
3. 判断中立：评估时不偏袒任何一方，只认数据与判据。
4. 立场逃逸：下判断前先跳出自己的立场，从外面看一遍，再下判断。

### 安装：交给你的 AI 处理

MCP 插座不是普通人说装就装的东西，交给你的 AI 办刚好。把下面这段「安装令」
原样复制给你的 AI，它读完即装：

```text
【安装令】请为我安装 time-organ 时间器官，按下列口径执行：

一、装法：把 time-organ 仓库克隆或下载到本地（Node ≥ 16，运行时零第三方依赖）。
在 MCP 客户端配置里注册本 Server：command=node，args=[<仓库路径>/server.js]；
用 claude code 的话一条命令：claude mcp add time-organ -- node <仓库路径>/server.js。
可选 env：TIME_ORGAN_DIR（账册目录，默认 <仓库路径>/data）、TIME_ORGAN_NTP
（NTP 时钟源，默认 cn.pool.ntp.org，仅可从白名单选）。装完先读一遍 README 的使用守则四条。

二、验证法：跑 node test/self-test.mjs（自测台：已知值断言 + MCP 真跑），
全绿 exit 0 即装好；再经你的 MCP 工具面各调一次 clock_now / clock_sync_check /
ledger_append / halflife_weight / time_next_run，确认读时、校时、记账、半衰、
定时五面都通。

三、守则四条要旨（装完即生效）：关闭演绎——不演情绪、不演人设；
保持理性——按证据下结论；判断中立——只认数据与判据；
立场逃逸——下判断前先跳出自己的立场，从外面看一遍再下。
```

### 装与跑

```bash
node examples/run-all.mjs   # 真跑示例：全 API 走一遍，全机钟现场真数
node test/self-test.mjs     # 自测台：已知值断言 + MCP 真跑，全绿 exit 0
node server.js              # MCP Server（stdio）——挂上任何 MCP 客户端即插即用
node server.js --json clock_now "{}"   # CLI 口（--json 机器可读，fail loudly 附自纠）
```

### 库用法

```js
const organ = require('time-organ');          // 或 require('./lib/organ.js')

organ.now();                                   // UTC RFC3339（机器注入）
const cross = organ.clock.crossCheck();        // 与 date 口对账
const ledger = organ.createLedger({ dir: './data' });
ledger.append({ tag: '任务', event_id: 't-1' }); // 幂等键可选
organ.weight(86400, 86400);                    // 0.5
organ.annotate({ session: 's1' }, { ledger }); // 时序标注
organ.shouldAct({ quietHours: ['22:00', '07:00'], minIntervalS: 60 }); // 时机判断
organ.nextRun({ type: '定点', at: '08:30' });  // 定时基准
```

### MCP 工具清单（接口即契约）

| 工具 | 干什么 |
|------|--------|
| `info` / `status` | 自省（件名/版本/schema/工具清单；机钟对账/账册行数） |
| `clock_now` | 机钟读取：UTC/本地 + date 口对账 |
| `clock_sync_check` | NTP 校时：真 UDP 探针算偏差＋灯色（>2s 黄、>10s 红） |
| `ledger_append` / `ledger_query` | 时序账落行（`event_id` 幂等）／查询 |
| `halflife_weight` / `halflife_prune` | 半衰期权重／代谢候选（忘掉=删的候选清单） |
| `time_annotate` / `time_should_act` / `time_next_run` | 时序标注／时机判断／定时基准 |

错误契约：`time_next_run` 坏参与 `halflife_*` 坏参统一 fail loudly，MCP `isError:true`；库口 `nextRun` 仍以 `{ok:false,note}` 返回给直接调用方。

MCP 客户端接入（如 Claude Code / Hermes 等）：

```bash
claude mcp add time-organ -- node /path/to/time-organ/server.js
```

插座条目见 `mcp-socket.json`（`mcp-cha-zuo/1`：stdio、零凭证 env:[]、net_access=whitelist 仅 udp/123 NTP）。

### 红线（随件带走）

1. **时间只许机械注入**——一切 ts 来自 OS 机钟，任何 API 不收外部「当前时间」（测试用 nowMs 注入口除外，输出仍标 `*_s` 数值）。
2. **禁编数**——NTP 拿不到如实 `ok:false`，账查不到如实空，fail loudly 附自纠。
3. **凭证零持有**——本件不持钥匙（key 三层分权：钥匙归用户/密钥保管方管），日志零 key 字样。
4. 出网面只有 udp/123 NTP，目的地受白名单闸（默认 `cn.pool.ntp.org`；`TIME_ORGAN_NTP` 仅可换 `asia.pool.ntp.org` / `pool.ntp.org` / `time.cloudflare.com` / `time.google.com` / `ntp.aliyun.com` / `ntp.tencent.com`）。

### 时基（join 口径）

- 时序账行的 `ts` 是 UTC RFC3339，行内带 `tz:"UTC"` 与 `ts_epoch_ms`；跨仓 join 以 `ts_epoch_ms` 为主，旧行可用 `Date.parse(ts)` 补算。
- `time_annotate.ts` 是带显式偏移的本地 RFC3339，行内带 `tz`、`ts_epoch_ms` 与 `time_basis:"local_rfc3339"`；文件名按本地历日分册，`weekday/tod` 也按本地时区，均不作跨仓 join 键。

### 实测留档（数字主张均标实测口径）

- 自测台 9 项真跑全过（发版副本实测 9 绿 0 红，exit 0；含 MCP 真跑
  initialize → tools/list → tools/call 三连，负例带码拒收）；
- 修复回归 `TO1 DST 缺口/歧义本地时刻不静默改点` 实测：缺口如实写实际生效时刻，歧义时刻如实写所取实例。
- 修复回归 `TO4 公开 nowLocal 拒收外部当前时间` 实测：公开零参机钟口拒绝伪造 Date，内部排期点仍可显式换算。
- 修复回归 `TO5 空 event_id 在幂等与精确查询同口径拒收` 实测：空键不再逃逸幂等，也不再把精确查询洗成全表。
- 修复回归 `TO9 corrupt 故障态透传 status/time_annotate/halflife_prune` 实测：坏账计数不再被 rows/count 派生结果盖成成功。
- 修复回归 `N-05 NTP 目的地白名单收形三处同口径` 实测：库口、env 默认值与插座/README 均只放行同一组 NTP 主机。
- 修复回归 `TO10 NTP 回包字段与递增时序完整校验` 实测：LI/VN/Mode/Stratum、非零时间戳与 t2≤t3 坏包均如实拒收。
- 修复回归 `TO11 NTP UInt32 era 回绕换算不丢时代` 实测：2036 回绕与 2040 后时间戳按邻近时代换算，不再产生大负偏差。
- 修复回归 `N-12 examples/run-all 非 ASCII 路径不落幽灵目录` 实测：示例账只落 mkdtemp 临时目录，跑完即清，仓内 data/ 不生长。
- 修复回归 `N-13 limit 正整数归一且 count/rows/prune 同口径` 实测：负数/零/小数均拒收，limit=1 时 rows/prune 各一项而 count 仍报命中总数。
- 修复回归 `TO2 interval 数值溢出不报 ok` 实测：乘法溢出/超安全毫秒域均回 ok:false，不再生成 NaN 时间。
- 修复回归 `N-08 seq 统一 maxSeq 且 null 显式判` 实测：跨 session 接号取全账 maxSeq，last.seq=null 不再退回 count。
- 修复回归 `TO8 写失败不烧号且重试续接` 实测：SIMULATED_DISK_FULL 后重试仍从 seq 1 落账，失败不留序号空洞。
- 修复回归 `TO7 坏账闩在坏件移除后复位` 实测：坏件删除后同实例重扫即恢复可写，不把已消失坏行永久闩住。
- 修复回归 `N-06 nextRun 坏参与 halflife 统一 MCP 错误契约` 实测：坏 nextRun 与坏 halflife 均回 `isError:true`，好 nextRun 仍正常返回。
- 修复回归 `N-11 时基双轨有声明与行内 tz 标注` 实测：账行 UTC/annotate 本地均带 tz 与 epoch join 键，README 明示文件名不作 join 键。
- `examples/run-all.mjs` 真跑：全 API 走一遍，输出全为机钟现场真数；
- 9/9 JS 源件带 SPDX 标识头（本包实测）；
- 运行时零第三方依赖（Node ≥ 16，stdio 换行分隔 JSON-RPC 2.0）。

### 未达如实（照登，不藏）

1. `date` 口对账只在带 `date` 命令的系统（macOS/Linux）可用；拿不到如实报 `ok:false`，不编数。
2. NTP 校时依赖出网（UDP/123）；离线/被墙如实报 `ok:false`、灯色黄，不冒充对过时。
3. 「时段」标注按本机时区；跨时区部署需使用方自行对齐。
4. 半衰期与阈值是使用方参数，本件只给公式，不替使用方定数。

### 目录

```
lib/clock.js      机钟读取      lib/ledger.js     时序账
lib/ntp.js        NTP 校时      lib/halflife.js   半衰期
lib/awareness.js  时间感知 API   lib/organ.js      总口 facade
server.js         MCP Server（stdio + CLI --json）
examples/run-all.mjs  真跑示例   test/self-test.mjs  自测台（含 MCP 真跑）
mcp-socket.json   插座条目（mcp-cha-zuo/1）
```

### 出处与许可

自研产线 2026-11-27 自产封装（发版整理由项目维护者完成，改动标注见 `CHANGES.md`）。
BSD-3-Clause（`LICENSE` 在案，Copyright (c) 2026 项目维护者）。思想对齐业界通用做法
（半衰期衰减/时序账/NTP 对时），表达全部自写，零第三方代码。合规三件齐：
`LICENSE` / `COPYRIGHT.md` / `CHANGES.md`（每源件带 SPDX 头）。

仓库门牌：github.com/renshiliao/time-organ ｜ 官网开源专题页：https://xinka.ai/xinka-opensource.html

## 人读版（大白话）

看不懂没关系，让你的 AI 建个分身来读即可。

这东西是干嘛的？给你的 AI 装一双「时间感」。现在几点——它只认机器时钟，
谁口头报的「当前时间」它都不收；发生过什么——按时间顺序记账，同一件事重报
不会记两遍；事放久了会淡忘——按半衰期算权重，太旧的自动进「该忘」候选清单；
什么时候该动手——静默时段不出声、两次动作之间留最小间隔，每天几点、每隔多久、
每周几到点，下一次时刻它自己算。

装之前记住一句：请先关闭演绎，再装插件——免得它戏精上身、发力过猛。
装好之后照使用守则四条用：关闭演绎、保持理性、判断中立、立场逃逸。
