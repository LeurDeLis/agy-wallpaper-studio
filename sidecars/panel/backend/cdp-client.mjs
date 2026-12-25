/**
 * @fileoverview 零依赖 Node.js RFC 6455 WebSocket + CDP 客户端 (`cdp-client.mjs`)。
 */

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { join } from 'node:path';

export function readCdpPort() {
  const appData = process.env.APPDATA || '';
  const candidates = [];
  if (process.platform === 'win32' && appData) {
    candidates.push(join(appData, 'Antigravity', 'DevToolsActivePort'));
  } else if (process.platform === 'darwin') {
    candidates.push(join(process.env.HOME || '', 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort'));
  } else {
    candidates.push(join(process.env.XDG_CONFIG_HOME || join(process.env.HOME || '', '.config'), 'Antigravity', 'DevToolsActivePort'));
  }
  for (const portFile of candidates) {
    if (!existsSync(portFile)) continue;
    const port = readFileSync(portFile, 'utf8').split(/\r?\n/, 1)[0].trim();
    if (/^\d+$/.test(port)) return port;
  }
  throw new Error('未检测到 Antigravity DevToolsActivePort，请确认桌面客户端正在运行');
}

function fetchJson(url, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { agent: false, headers: { Connection: 'close' } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`CDP HTTP ${res.statusCode}`));
      }
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(text)); } catch (err) { reject(err); }
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('CDP /json/list timeout')));
    req.on('error', reject);
  });
}

export async function listPageTargets() {
  const port = readCdpPort();
  const targets = await fetchJson(`http://127.0.0.1:${port}/json/list`, 3000);
  const pages = (Array.isArray(targets) ? targets : []).filter(
    (t) =>
      t &&
      t.type === 'page' &&
      typeof t.webSocketDebuggerUrl === 'string' &&
      /^https?:\/\/(?:127\.0\.0\.1|localhost):/i.test(String(t.url || ''))
  );
  return { port, pages };
}

class SimpleWs {
  constructor(wsUrl, timeoutMs = 15_000) {
    const parsed = new URL(wsUrl);
    this.host = parsed.hostname || '127.0.0.1';
    this.port = Number(parsed.port || 80);
    this.path = `${parsed.pathname}${parsed.search}`;
    this.timeoutMs = timeoutMs;
    this.socket = null;
    this.buf = Buffer.alloc(0);
    this.waiters = [];
    this.closed = false;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: this.host, port: this.port });
      this.socket = sock;
      let handshakeDone = false;
      let timer = setTimeout(() => {
        sock.destroy();
        reject(new Error('WebSocket 连接超时'));
      }, this.timeoutMs);

      sock.once('connect', () => {
        const key = randomBytes(16).toString('base64');
        sock.write(
          `GET ${this.path} HTTP/1.1\r\n` +
          `Host: ${this.host}:${this.port}\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${key}\r\n` +
          `Sec-WebSocket-Version: 13\r\n\r\n`
        );
      });

      sock.on('data', (chunk) => {
        this.buf = Buffer.concat([this.buf, chunk]);
        if (!handshakeDone) {
          const sep = this.buf.indexOf('\r\n\r\n');
          if (sep === -1) return;
          const header = this.buf.subarray(0, sep).toString('ascii');
          this.buf = this.buf.subarray(sep + 4);
          if (!header.split('\r\n', 1)[0].includes('101')) {
            clearTimeout(timer);
            sock.destroy();
            return reject(new Error(`WebSocket 握手失败: ${header.split('\r\n', 1)[0]}`));
          }
          handshakeDone = true;
          clearTimeout(timer);
          resolve();
        }
        this._drainFrames();
      });

      sock.on('error', (err) => {
        clearTimeout(timer);
        if (!handshakeDone) reject(err);
        this._failAll(err);
      });

      sock.on('close', () => {
        this.closed = true;
        clearTimeout(timer);
        this._failAll(new Error('WebSocket 已关闭'));
      });
    });
  }

  _failAll(err) {
    while (this.waiters.length > 0) {
      const w = this.waiters.shift();
      w.reject(err);
    }
  }

  _sendFrame(opcode, payloadBuf) {
    if (this.closed || !this.socket) throw new Error('WebSocket 未连接');
    const len = payloadBuf.length;
    let headerLen = 2;
    if (len >= 126 && len < 65536) headerLen = 4;
    else if (len >= 65536) headerLen = 10;

    const frame = Buffer.alloc(headerLen + 4 + len);
    frame[0] = 0x80 | opcode;
    let off = 2;
    if (len < 126) {
      frame[1] = 0x80 | len;
    } else if (len < 65536) {
      frame[1] = 0x80 | 126;
      frame.writeUInt16BE(len, 2);
      off = 4;
    } else {
      frame[1] = 0x80 | 127;
      frame.writeBigUInt64BE(BigInt(len), 2);
      off = 10;
    }
    const mask = randomBytes(4);
    mask.copy(frame, off);
    off += 4;
    for (let i = 0; i < len; i++) {
      frame[off + i] = payloadBuf[i] ^ mask[i & 3];
    }
    this.socket.write(frame);
  }

  _drainFrames() {
    while (true) {
      if (this.buf.length < 2) return;
      const b1 = this.buf[0];
      const b2 = this.buf[1];
      const fin = (b1 & 0x80) !== 0;
      const opcode = b1 & 0x0f;
      const masked = (b2 & 0x80) !== 0;
      let length = b2 & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (this.buf.length < 4) return;
        length = this.buf.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (this.buf.length < 10) return;
        const big = this.buf.readBigUInt64BE(2);
        length = Number(big);
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (this.buf.length < offset + maskLen + length) return;
      const mask = masked ? this.buf.subarray(offset, offset + 4) : null;
      const raw = this.buf.subarray(offset + maskLen, offset + maskLen + length);
      this.buf = this.buf.subarray(offset + maskLen + length);

      let payload = Buffer.from(raw);
      if (mask) {
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      }

      if (opcode === 0x8) {
        this.close();
        return;
      }
      if (opcode === 0x9) {
        try { this._sendFrame(0x0a, payload); } catch { /* ignore */ }
        continue;
      }
      if (opcode === 0x0a) continue;

      if (!this._chunks) this._chunks = [];
      this._chunks.push(payload);
      if (!fin) continue;
      const text = Buffer.concat(this._chunks).toString('utf8');
      this._chunks = [];

      let parsed = null;
      try { parsed = JSON.parse(text); } catch { continue; }
      const idx = this.waiters.findIndex((w) => w.id === parsed.id);
      if (idx !== -1) {
        const [waiter] = this.waiters.splice(idx, 1);
        if (parsed.error) waiter.reject(new Error(`CDP 错误: ${JSON.stringify(parsed.error)}`));
        else waiter.resolve(parsed.result || {});
      }
    }
  }

  call(id, method, params = {}) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.id === id);
        if (idx !== -1) this.waiters.splice(idx, 1);
        reject(new Error(`CDP 调用超时: ${method}`));
      }, this.timeoutMs);

      this.waiters.push({
        id,
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      try {
        this._sendFrame(0x1, Buffer.from(JSON.stringify({ id, method, params }), 'utf8'));
      } catch (err) {
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  close() {
    this.closed = true;
    try { this.socket?.end(); this.socket?.destroy(); } catch { /* ignore */ }
  }
}

export async function evaluateAll(jsExpression, { awaitPromise = true, timeoutMs = 15_000 } = {}) {
  const { port, pages } = await listPageTargets();
  if (pages.length === 0) {
    throw new Error('未找到可用的 Antigravity 聊天页面');
  }
  const results = [];
  for (let i = 0; i < pages.length; i++) {
    const target = pages[i];
    const ws = new SimpleWs(target.webSocketDebuggerUrl, timeoutMs);
    try {
      await ws.connect();
      const res = await ws.call(i + 1, 'Runtime.evaluate', {
        expression: jsExpression,
        returnByValue: true,
        awaitPromise,
      });
      if (res.exceptionDetails) {
        results.push({ id: target.id, url: target.url, ok: false, error: res.exceptionDetails });
      } else {
        results.push({ id: target.id, url: target.url, ok: true, value: res.result?.value });
      }
    } catch (err) {
      results.push({ id: target.id, url: target.url, ok: false, error: String(err?.message || err) });
    } finally {
      ws.close();
    }
  }
  return { port, results };
}
