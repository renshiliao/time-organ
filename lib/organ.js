// SPDX-License-Identifier: BSD-3-Clause
// Copyright (C) 2026 任世燎
// 时间器官 · 总口（facade）—— 机钟读取 / NTP 校时 / 时序账 / 半衰期 / 时间感知 API
// schema: time-organ/1 —— 接口即契约：改面先改 README 契约表。
'use strict';
const clock = require('./clock.js');
const ntp = require('./ntp.js');
const halflife = require('./halflife.js');
const awareness = require('./awareness.js');
const { createLedger } = require('./ledger.js');

const VERSION = '0.1.0';

module.exports = {
  name: 'time-organ',
  schema: 'time-organ/1',
  version: VERSION,
  clock,
  ntp,
  halflife,
  awareness,
  createLedger,
  // 快捷口
  now: clock.nowIso,
  nowLocal: clock.nowLocalIso,
  annotate: awareness.annotate,
  shouldAct: awareness.shouldAct,
  nextRun: awareness.nextRun,
  weight: halflife.weight,
};
