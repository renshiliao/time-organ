// SPDX-License-Identifier: BSD-3-Clause
// Copyright (C) 2026 任世燎
// 时间器官 · NTP 探针 —— 真 UDP 48 字节 NTPv3 报文直问时钟源，算机钟偏差
// 拿不到就如实报 ok:false（禁编数）。仅 UDP/123 出网（trust.net_access=whitelist 的唯一白名单项）。
'use strict';
const dgram = require('dgram');

const NTP_UNIX_OFFSET = 2208988800; // 1900→1970
const DEFAULT_SERVER = process.env.TIME_ORGAN_NTP || 'cn.pool.ntp.org';

/**
 * NTP 探针：往返对时
 * @returns {ok, server, offset_s, roundtrip_s, t1..t4} 或 {ok:false, error, server}
 */
function probe(server = DEFAULT_SERVER, timeoutMs = 4000) {
  return new Promise((resolve) => {
    const sock = dgram.createSocket('udp4');
    const pkt = Buffer.alloc(48);
    pkt[0] = 0x1b; // LI=0 VN=4 Mode=3(client)
    const t1 = Date.now() / 1000;
    let done = false;
    const finish = (r) => {
      if (done) return;
      done = true;
      try { sock.close(); } catch (e) { /* 关不上不拖垮 */ }
      resolve(r);
    };
    sock.on('error', (e) => finish({ ok: false, error: String(e.message || e), server }));
    sock.on('message', (msg) => {
      const t4 = Date.now() / 1000;
      if (msg.length < 48) return finish({ ok: false, error: 'NTP 应答太短', server });
      const readTs = (off) => msg.readUInt32BE(off) + msg.readUInt32BE(off + 4) / 2 ** 32 - NTP_UNIX_OFFSET;
      const t2 = readTs(32); // 服务器收
      const t3 = readTs(40); // 服务器发
      const offset = ((t2 - t1) + (t3 - t4)) / 2;
      finish({ ok: true, server, offset_s: offset, roundtrip_s: (t4 - t1) - (t3 - t2), t1, t2, t3, t4 });
    });
    setTimeout(() => finish({ ok: false, error: 'NTP 超时', server }), timeoutMs);
    sock.send(pkt, 123, server, (e) => { if (e) finish({ ok: false, error: String(e.message || e), server }); });
  });
}

/**
 * 偏差灯色（阈值定案：>2s 黄、>10s 红；失败=黄灯如实）
 * @returns {status:'green'|'yellow'|'red', offset_s}
 */
function verdict(offsetS, ok = true, thresholds = { yellow: 2, red: 10 }) {
  if (!ok || offsetS == null) return { status: 'yellow', offset_s: null };
  const abs = Math.abs(offsetS);
  let status = 'green';
  if (abs > thresholds.red) status = 'red';
  else if (abs > thresholds.yellow) status = 'yellow';
  return { status, offset_s: Number(offsetS.toFixed(4)) };
}

module.exports = { probe, verdict, DEFAULT_SERVER };
