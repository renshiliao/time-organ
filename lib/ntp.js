// SPDX-License-Identifier: BSD-3-Clause
// Copyright (C) 2026 任世燎
// 时间器官 · NTP 探针 —— 真 UDP 48 字节 NTPv3 报文直问时钟源，算机钟偏差
// 拿不到就如实报 ok:false（禁编数）。仅 UDP/123 出网（trust.net_access=whitelist 的唯一白名单项）。
'use strict';
const dgram = require('dgram');

const NTP_UNIX_OFFSET = 2208988800; // 1900→1970
const NTP_SERVER_WHITELIST = new Set([
  'cn.pool.ntp.org',
  'asia.pool.ntp.org',
  'pool.ntp.org',
  'time.cloudflare.com',
  'time.google.com',
  'ntp.aliyun.com',
  'ntp.tencent.com',
]);
const DEFAULT_SERVER = (process.env.TIME_ORGAN_NTP || 'cn.pool.ntp.org').trim().toLowerCase();

function isAllowedServer(server) {
  return typeof server === 'string' && NTP_SERVER_WHITELIST.has(server.trim().toLowerCase());
}

function readNtpTimestamp(msg, offset, referenceUnix) {
  const seconds = msg.readUInt32BE(offset);
  const fraction = msg.readUInt32BE(offset + 4) / 2 ** 32;
  const referenceNtp = referenceUnix + NTP_UNIX_OFFSET;
  const eraLength = 2 ** 32;
  const era = Math.floor(referenceNtp / eraLength);
  let ntpSeconds = era * eraLength + seconds;
  if (ntpSeconds - referenceNtp > eraLength / 2) ntpSeconds -= eraLength;
  else if (referenceNtp - ntpSeconds > eraLength / 2) ntpSeconds += eraLength;
  return ntpSeconds + fraction - NTP_UNIX_OFFSET;
}

function validateNtpResponse(msg, t1, t4) {
  if (!Buffer.isBuffer(msg) || msg.length < 48) return { ok: false, error: 'NTP 应答太短——自纠：至少回 48 字节 NTP 报文' };
  const li = msg[0] >>> 6;
  const vn = (msg[0] >>> 3) & 0x07;
  const mode = msg[0] & 0x07;
  const stratum = msg[1];
  if (li > 1) return { ok: false, error: `NTP LI 非法（${li}）——自纠：同步源 LI 仅收 0/1` };
  if (vn !== 3 && vn !== 4) return { ok: false, error: `NTP VN 非法（${vn}）——自纠：仅收 NTPv3/v4` };
  if (mode !== 4) return { ok: false, error: `NTP Mode 非法（${mode}）——自纠：应答 Mode 须为 4(server)` };
  if (stratum < 1 || stratum > 15) return { ok: false, error: `NTP Stratum 非法（${stratum}）——自纠：同步源须为 1-15` };
  const t2 = readNtpTimestamp(msg, 32, t1);
  const t3 = readNtpTimestamp(msg, 40, t1);
  if (!Number.isFinite(t2) || !Number.isFinite(t3) || t2 <= 0 || t3 <= 0) {
    return { ok: false, error: 'NTP 时间戳非法——自纠：t2/t3 不得为零或非有限数' };
  }
  if (t3 < t2) return { ok: false, error: 'NTP 时序倒挂——自纠：服务器收时 t2 不得晚于发时 t3' };
  const roundtrip = (t4 - t1) - (t3 - t2);
  if (!Number.isFinite(roundtrip) || roundtrip < 0) {
    return { ok: false, error: 'NTP 往返时序非法——自纠：收发时间差不得为负' };
  }
  return { ok: true, t2, t3, roundtrip_s: roundtrip };
}

/**
 * NTP 探针：往返对时
 * @returns {ok, server, offset_s, roundtrip_s, t1..t4} 或 {ok:false, error, server}
 */
function probe(server = DEFAULT_SERVER, timeoutMs = 4000) {
  const destination = typeof server === 'string' ? server.trim().toLowerCase() : server;
  if (!isAllowedServer(destination)) {
    return Promise.resolve({ ok: false, error: `NTP 目的地不在白名单——自纠：TIME_ORGAN_NTP/probe 仅收 ${[...NTP_SERVER_WHITELIST].join('、')}`, server: destination });
  }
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
      const parsed = validateNtpResponse(msg, t1, t4);
      if (!parsed.ok) return finish({ ok: false, error: parsed.error, server });
      const { t2, t3 } = parsed;
      const offset = ((t2 - t1) + (t3 - t4)) / 2;
      finish({ ok: true, server, offset_s: offset, roundtrip_s: parsed.roundtrip_s, t1, t2, t3, t4 });
    });
    setTimeout(() => finish({ ok: false, error: 'NTP 超时', server }), timeoutMs);
    sock.send(pkt, 123, destination, (e) => { if (e) finish({ ok: false, error: String(e.message || e), server: destination }); });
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
