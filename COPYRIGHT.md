# 版权声明（Copyright Notice）—— time-organ（时间器官）

Copyright (C) 2026 任世燎。

## 一、许可条款

本仓库按 **BSD 3-Clause License** 授权使用、修改、分发。全文见 `LICENSE`
（BSD-3-Clause 标准文本，版权行已填：Copyright (c) 2026 任世燎）。

- 可自由再分发/修改，保留版权声明、许可文本与免责声明即可；
- 未经许可不得用本仓库名义为衍生品背书（BSD-3 第 3 条）；
- 本程序不带任何担保（适销性/特定用途适用性均不担保），详见 LICENSE。

## 二、开源边界（开源的是结构）

**开源（本仓库=结构白箱）**：机钟读取与机钟对账、NTP 校时探针、时序账
（JSONL、幂等、一天一册）、半衰期代谢、时间感知三口（时序标注/时机判断/
定时基准）、MCP Server 封装与插座条目、自测台与真跑示例。

**不开源（任何分发物不含以下内容）**：配套的内部工程件与家内数据件
（内部工法、过程账目、内部档案）——一概不随包。

## 三、第三方件

运行时**零第三方依赖**（Node ≥ 16 标准库）。协议面按 Model Context Protocol
规范手写实现，未使用官方 SDK。出网面仅 UDP/123 NTP（默认 cn.pool.ntp.org，
可 `TIME_ORGAN_NTP` 更换）。无遥测、无凭据持有。

## 四、署名与改动

改动件均带改动标注（源码头 SPDX 行 + `CHANGES.md`）。署名格式：

    time-organ
    Copyright (C) 2026 任世燎
    SPDX-License-Identifier: BSD-3-Clause

## 五、随包说明件

`README.md`（文书版＋人读版＋使用守则四条＋安装令）、`mcp-socket.json`
（插座条目 mcp-cha-zuo/1）、`examples/run-all.mjs`（真跑示例）、
`test/self-test.mjs`（自测台，含 MCP 真跑）。
